import { accessSync, constants, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, isAbsolute, join, dirname } from 'node:path'
import type { Profile, Runtime } from '../shared'

const home = homedir()
function searchPath() {
  const nvm = join(home, '.nvm/versions/node')
  let versions: string[] = []
  try {
    versions = readdirSync(nvm)
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
      .map((v) => join(nvm, v, 'bin'))
  } catch {}
  const dirs = [
    join(home, '.local/bin'),
    join(home, '.opencode/bin'),
    join(home, '.bun/bin'),
    ...(process.env.PATH || '').split(delimiter),
    ...versions,
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/Applications/Codex.app/Contents/Resources',
    '/usr/bin',
    '/bin',
  ]
  return [...new Set(dirs.filter(isAbsolute))]
}
export function environment(exe?: string): NodeJS.ProcessEnv {
  const env = { ...process.env }
  for (const key of Object.keys(env))
    if (
      /^(GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|OBJECT_DIRECTORY|CONFIG.*)|ELECTRON_.*|NODE_OPTIONS|FANCA_.*|GH_TOKEN|GITHUB_TOKEN)$/i.test(
        key,
      )
    )
      delete env[key]
  const dirs = searchPath()
  if (exe && isAbsolute(exe)) dirs.unshift(dirname(exe))
  env.PATH = dirs.join(delimiter)
  env.GIT_TERMINAL_PROMPT = '0'
  env.NO_COLOR = '1'
  return env
}
export function locate(command: string) {
  const paths = isAbsolute(command) ? [command] : searchPath().map((d) => join(d, command))
  for (const path of paths)
    for (const ext of process.platform === 'win32' ? ['', '.exe', '.com'] : ['']) {
      try {
        const file = path + ext
        accessSync(file, constants.X_OK)
        if (statSync(file).isFile() && !/\.(bat|cmd)$/i.test(file)) return file
      } catch {}
    }
}
const builtins: Profile[] = [
  {
    id: 'codex',
    name: 'Codex',
    command: 'codex',
    args: ['exec', '--sandbox', 'workspace-write', '-'],
    driver: 'cli',
  },
  {
    id: 'claude',
    name: 'Claude Code',
    command: 'claude',
    args: ['-p', '--permission-mode', 'acceptEdits'],
    driver: 'cli',
  },
  { id: 'opencode', name: 'OpenCode', command: 'opencode', args: ['run', '{prompt}'], driver: 'cli' },
  {
    id: 'gemini',
    name: 'Gemini CLI',
    command: 'gemini',
    args: ['--approval-mode', 'auto_edit', '-p', '{prompt}'],
    driver: 'cli',
  },
  { id: 'pi', name: 'Pi', command: 'pi', args: ['-p', '{prompt}'], driver: 'cli' },
]
export function discover(custom: Profile[]): Runtime[] {
  return [...builtins, ...custom].map((p) => ({
    ...p,
    builtin: builtins.includes(p),
    path: locate(p.command),
  }))
}
