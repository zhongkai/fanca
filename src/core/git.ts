import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { realpath, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Head, Patch } from '../shared'
import { environment } from './paths'

const limit = 8 * 1024 * 1024

export function git(cwd: string, args: string[], input?: Buffer, index?: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const env = environment()
    if (index) env.GIT_INDEX_FILE = index
    const child = execFile(
      'git',
      ['-c', 'core.quotePath=false', '-c', 'diff.noprefix=false', ...args],
      { cwd, env, windowsHide: true, timeout: 90000, maxBuffer: limit, encoding: 'buffer' },
      (err, out, stderr) => {
        if (err)
          reject(
            new Error(
              err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
                ? '差异超过 8 MiB，请在工作目录中检查大文件。'
                : stderr.toString().trim().slice(-1500) || err.message.slice(0, 400),
            ),
          )
        else resolve(out)
      },
    )
    child.stdin?.on('error', () => {}).end(input)
  })
}
export async function rootFor(folder: string) {
  const root = await realpath(
    (await git(folder, ['rev-parse', '--show-toplevel'])).toString().trimEnd(),
  )
  await git(root, ['rev-parse', '--verify', 'HEAD']).catch(() => {
    throw Error('仓库还没有提交。请先完成第一次 Git 提交。')
  })
  return root
}
export async function head(root: string): Promise<Head> {
  const [commit, branch, status] = await Promise.all([
    git(root, ['rev-parse', 'HEAD']),
    git(root, ['rev-parse', '--abbrev-ref', 'HEAD']),
    git(root, ['status', '--porcelain=v1', '-unormal']),
  ])
  return { hash: commit.toString().trim(), branch: branch.toString().trim(), dirty: status.length > 0 }
}
export async function checkout(root: string, path: string, base: string) {
  await git(root, ['worktree', 'add', '--detach', '--', path, base])
}

// A temporary index includes new files and agent commits without changing the agent's staging area.
export async function capture(path: string, base: string, store: string, protectedPaths = '') {
  const index = join(store, 'index-' + randomUUID())
  try {
    await git(path, ['read-tree', 'HEAD'], undefined, index)
    await git(path, ['add', '-A', '--', '.'], undefined, index)
    const args = [
      'diff',
      '--cached',
      '--no-ext-diff',
      '--no-textconv',
      '--no-color',
      '--no-renames',
      '--submodule=short',
    ]
    const bytes = await git(
      path,
      [...args, '--binary', '--full-index', '--src-prefix=a/', '--dst-prefix=b/', base, '--'],
      undefined,
      index,
    )
    const numstat = await git(path, [...args, '--numstat', '-z', base, '--'], undefined, index)
    const rows = numstat.toString().split('\0').filter(Boolean)
    let added = 0,
      deleted = 0
    for (const row of rows) {
      const [a, d] = row.split('\t')
      added += Number(a) || 0
      deleted += Number(d) || 0
    }
    const digest = createHash('sha256').update(bytes).digest('hex')
    const body = bytes
      .toString()
      .replace(/GIT binary patch\n[\s\S]*?(?=\ndiff --git |$)/g, '[二进制文件 · 请在工作目录中检查]\n')
    const paths = protectedPaths
      .split('\n')
      .map((p) =>
        p
          .trim()
          .replace(/^(\.\/)+|\/+$/g, '')
          .normalize('NFC')
          .toLowerCase(),
      )
      .filter(Boolean)
    const blocked = rows
      .map((row) => row.slice(row.indexOf('\t', row.indexOf('\t') + 1) + 1))
      .filter((name) => {
        const file = name.normalize('NFC').toLowerCase()
        return paths.some((p) => file === p || file.startsWith(p + '/'))
      })
    const patch: Patch = { files: rows.length, added, deleted, digest, body, blocked }
    return { patch, bytes }
  } finally {
    await rm(index, { force: true })
    await rm(index + '.lock', { force: true })
  }
}
export async function integrate(
  root: string,
  base: string,
  branch: string,
  snapshot: Awaited<ReturnType<typeof capture>>,
  digest: string,
) {
  if (snapshot.patch.blocked.length) throw Error('受保护路径 · ' + snapshot.patch.blocked.join('、'))
  if (!snapshot.bytes.length || digest !== snapshot.patch.digest)
    throw Error('差异有变化，请刷新后重新评审。')
  const current = await head(root)
  if (current.dirty) throw Error('原仓库有未提交或未跟踪的文件。请先提交或暂存到 stash。')
  if (current.hash !== base || current.branch !== branch)
    throw Error('原分支或基线已变化。请切回原版本，或从新基线重新试做。')
  const args = ['apply', '--index', '--whitespace=nowarn']
  await git(root, [...args, '--check', '-'], snapshot.bytes)
  await git(root, [...args, '-'], snapshot.bytes)
}
