import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { basename, join, isAbsolute } from 'node:path'
import { z } from 'zod'
import {
  active,
  latest,
  type Action,
  type Data,
  type Runtime,
  type Permission,
  type Run,
  type State,
  type Patch,
} from '../shared'
import { discover } from './paths'
import { capture, checkout, head, integrate, rootFor, git } from './git'
import { execute, verification } from './runtime'
import { createSample, sampleRun, samples, seed } from './demo'

const text = z
  .string()
  .trim()
  .min(1)
  .max(32000)
  .refine((v) => !v.includes('\0'))
const profileSchema = z.object({
  name: text.pipe(z.string().max(48)),
  command: text.refine((v) => isAbsolute(v) || /^[\w.+-]+$/.test(v), '需要可执行文件名或绝对路径'),
  args: z
    .array(
      z
        .string()
        .max(8192)
        .refine((s) => !s.includes('\0')),
    )
    .max(100),
  driver: z.enum(['cli', 'acp']),
})
type Job = { run: Run; test: boolean }
const logLimit = 200000
const idleError = '此操作需要已结束的方案。'
export class Engine {
  private data: Data
  private runtimes: Runtime[]
  private stateFile: string
  private jobs: Job[] = []
  private workers = new Map<string, AbortController>()
  private answers = new Map<string, (id?: string) => void>()
  private locks = new Set<string>()
  private buffers = new Map<string, string>()
  private closing = false
  private flushing?: NodeJS.Timeout
  constructor(
    private store: string,
    private notify: () => void,
    private version = 'dev',
    private concurrency = 3,
  ) {
    mkdirSync(join(store, 'trees'), { recursive: true, mode: 0o700 })
    this.stateFile = join(store, 'state.json')
    this.data = existsSync(this.stateFile)
      ? JSON.parse(readFileSync(this.stateFile, 'utf8'))
      : { schema: 1, projects: [], profiles: [], tasks: [], runs: [] }
    if (this.data.schema !== 1) throw Error('无法读取此版本的数据。')
    for (const run of this.data.runs) {
      if (active(run.phase)) {
        run.phase = 'stopped'
        run.error = '上次会话意外中断。请在工作目录确认进程已退出，再继续。'
        run.permissions = []
        delete run.pending
      }
    }
    this.runtimes = discover(this.data.profiles)
    this.save()
  }
  state(): State {
    return { ...this.data, runtimes: this.runtimes, version: this.version }
  }
  private save() {
    const temp = this.stateFile + '.tmp'
    writeFileSync(temp, JSON.stringify(this.data), { mode: 0o600, flush: true })
    renameSync(temp, this.stateFile)
    this.notify()
  }
  private flush() {
    clearTimeout(this.flushing)
    this.flushing = undefined
    for (const [id, value] of this.buffers)
      writeFileSync(join(this.store, id + '.log'), value, { mode: 0o600 })
    this.buffers.clear()
    this.notify()
  }
  log(id: string) {
    this.run(id)
    const path = join(this.store, id + '.log')
    return this.buffers.get(id) ?? (existsSync(path) ? readFileSync(path, 'utf8') : '')
  }
  private append(id: string, chunk: string) {
    const value = this.log(id) + chunk
    this.buffers.set(
      id,
      value.length > logLimit ? '… 仅保留最近输出 …\n' + value.slice(-logLimit) : value,
    )
    this.flushing ??= setTimeout(() => this.flush(), 180)
  }
  private project(id: string) {
    const p = this.data.projects.find((p) => p.id === id)
    if (!p) throw Error('找不到项目。')
    return p
  }
  private task(id: string) {
    const t = this.data.tasks.find((t) => t.id === id)
    if (!t) throw Error('找不到任务。')
    return t
  }
  private run(id: string) {
    const r = this.data.runs.find((r) => r.id === id)
    if (!r) throw Error('找不到方案。')
    return r
  }
  private runtime(id: string) {
    const rt = this.runtimes.find((r) => r.id === id)
    if (!rt?.path) throw Error('未找到可用运行时，请检查路径。')
    return rt
  }
  path(id: string) {
    return join(this.store, 'trees', this.run(id).id)
  }
  head(id: string) {
    return head(this.project(id).root)
  }
  async open(folder: string, demo = false) {
    const root = await rootFor(folder)
    const old = this.data.projects.find((p) => p.root === root)
    if (old) return old.id
    const id = randomUUID()
    this.data.projects.unshift({
      id,
      root,
      demo,
      name: demo ? '初次体验' : basename(root),
      revisions: [
        {
          text: demo ? '界面用语应简明，并提到「打开仓库」按钮。' : '',
          check: demo ? '检查按钮名称' : '',
          time: Date.now(),
        },
      ],
    })
    this.save()
    return id
  }
  private async start(project: string, goal: string, engines: Runtime[]) {
    const p = this.project(project)
    const { hash, branch } = await head(p.root)
    const task = {
      id: randomUUID(),
      project,
      goal: text.parse(goal),
      created: Date.now(),
      base: hash,
      branch,
    }
    this.data.tasks.unshift(task)
    for (const runtime of engines) {
      const run: Run = {
        id: randomUUID(),
        task: task.id,
        turns: [{ time: Date.now(), instruction: '', runtime, revision: p.revisions.length }],
        permissions: [],
        phase: 'queued',
      }
      this.data.runs.push(run)
      this.jobs.push({ run, test: false })
    }
    this.save()
    this.pump()
    return task.id
  }
  private pump() {
    while (!this.closing && this.jobs.length && this.workers.size < this.concurrency) {
      const job = this.jobs.shift()!
      const controller = new AbortController()
      this.workers.set(job.run.id, controller)
      void this.work(job, controller.signal).finally(() => {
        this.workers.delete(job.run.id)
        this.pump()
      })
    }
  }
  private permission(run: Run, permission: Permission, signal: AbortSignal) {
    return new Promise<string | undefined>((resolve) => {
      if (signal.aborted) return resolve(undefined)
      const cancel = () => answer()
      const answer = (id?: string) => {
        signal.removeEventListener('abort', cancel)
        this.answers.delete(permission.id)
        run.permissions = run.permissions.filter((p) => p.id !== permission.id)
        this.save()
        resolve(id)
      }
      this.answers.set(permission.id, answer)
      signal.addEventListener('abort', cancel, { once: true })
      run.permissions.push(permission)
      this.save()
    })
  }
  private async snapshot(run: Run) {
    const task = this.task(run.task)
    const p = this.project(task.project)
    const frozen = p.revisions[latest(run.turns).revision - 1]
    const protectedPaths = [frozen.protectedPaths, latest(p.revisions).protectedPaths]
      .filter(Boolean)
      .join('\n')
    const value = await capture(this.path(run.id), task.base, this.store, protectedPaths)
    const { files, added, deleted, digest } = value.patch
    run.stats = { files, added, deleted, digest }
    if (run.check && run.check.digest !== digest) run.check.state = 'stale'
    return value
  }
  async patch(id: string): Promise<Patch> {
    const r = this.run(id)
    if (active(r.phase) || r.phase === 'removed') throw Error(idleError)
    const old = r.stats?.digest
    const { patch } = await this.snapshot(r)
    if (old !== patch.digest) this.save()
    return patch
  }
  private prompt(run: Run) {
    const task = this.task(run.task)
    const p = this.project(task.project)
    const turn = latest(run.turns)
    const rule = p.revisions[turn.revision - 1]
    const history = run.turns
      .slice(1)
      .map((t) => t.instruction)
      .join('\n\n')
    return [
      'Work only in the current Git worktree. Leave edits for review. Do not commit, push or touch other checkouts. Explain changes and unverified assumptions in the user’s language.',
      rule.text && 'Project instructions (v' + turn.revision + ')\n' + rule.text,
      rule.protectedPaths && 'Do not change these files or directories\n' + rule.protectedPaths,
      'Task\n' + task.goal,
      history && 'Continue from the current files. Follow-up instructions in order\n' + history,
      rule.check && 'Acceptance check run separately by the user\n' + rule.check,
    ]
      .filter(Boolean)
      .join('\n\n')
  }
  private next(run: Run, instruction: string, runtime: Runtime) {
    const p = this.project(this.task(run.task).project)
    run.turns.push({ instruction, runtime, time: Date.now(), revision: p.revisions.length })
    run.phase = 'queued'
    delete run.error
    delete run.check
    this.jobs.push({ run, test: false })
  }
  private async work({ run, test }: Job, signal: AbortSignal) {
    const task = this.task(run.task)
    const p = this.project(task.project)
    const turn = latest(run.turns)
    const rule = p.revisions[turn.revision - 1]
    const cwd = this.path(run.id)
    const write = (chunk: string) => this.append(run.id, chunk)
    const io = {
      cwd,
      write,
      signal,
      ask: (q: Permission, s: AbortSignal) => this.permission(run, q, s),
    }
    let before = ''
    let passed = false
    try {
      run.phase = 'preparing'
      this.save()
      if (!existsSync(cwd)) {
        if (test || run.stats) throw Error('工作目录已移走，请重新创建任务。')
        await checkout(p.root, cwd, task.base)
      }
      signal.throwIfAborted()
      if (test) {
        run.phase = 'testing'
        this.save()
        before = (await this.snapshot(run)).patch.digest
        write('\n\n$ ' + rule.check + '\n')
        await execute(verification(rule.check), '', io)
        passed = true
      } else {
        run.phase = 'running'
        this.save()
        write(
          '\n── ' +
            turn.runtime.name +
            ' · v' +
            turn.revision +
            ' ──\n' +
            (turn.instruction || task.goal) +
            '\n\n',
        )
        if (p.demo) {
          passed = await sampleRun(cwd, turn.runtime.id, write)
          before = (await this.snapshot(run)).patch.digest
        } else await execute(turn.runtime, this.prompt(run), io)
      }
    } catch (e) {
      run.error = signal.aborted ? '已停止。' : (e as Error).message
      write('\n' + run.error + '\n')
    } finally {
      for (const q of [...run.permissions]) this.answers.get(q.id)?.()
      try {
        const { patch } = await this.snapshot(run)
        if (test || p.demo)
          run.check = {
            state: !passed ? 'failed' : before === patch.digest ? 'passed' : 'stale',
            command: rule.check,
            digest: patch.digest,
          }
      } catch (e) {
        run.error ??= (e as Error).message
        delete run.stats
      }
      if (!test) turn.finished = Date.now()
      run.phase = signal.aborted ? 'stopped' : run.error && !test ? 'failed' : 'review'
      const pending = run.pending
      delete run.pending
      if (pending && !signal.aborted && !this.closing)
        this.next(run, pending.instruction, pending.runtime)
      this.flush()
      this.save()
    }
  }
  async act(a: Action): Promise<string | void> {
    switch (a.type) {
      case 'demo': {
        const path = join(this.store, 'example-' + randomUUID())
        await createSample(path)
        return this.start(await this.open(path, true), seed, samples)
      }
      case 'rules': {
        const p = this.project(a.project)
        if (p.demo) throw Error('示例项目只读。')
        if (this.locks.has(p.id)) throw Error('项目正在应用改动。')
        const protectedPaths = z
          .string()
          .max(8192)
          .parse(a.protectedPaths ?? '')
          .trim()
        for (const line of protectedPaths.split('\n')) {
          if (
            line.trim() &&
            (/^(?:\/|[a-z]:)/i.test(line.trim()) ||
              /[\\*?\0]/.test(line) ||
              line
                .trim()
                .replace(/\/+$/, '')
                .split('/')
                .some((s) => s === '.' || s === '..' || !s))
          )
            throw Error('保护路径请填写仓库内相对路径，使用 / 分隔，无需通配符。')
        }
        p.revisions.push({
          protectedPaths,
          text: z.string().max(32000).parse(a.text.trim()),
          check: z
            .string()
            .max(2048)
            .refine((v) => !v.includes('\0'))
            .parse(a.check.trim()),
          time: Date.now(),
          source: a.source,
        })
        this.save()
        return String(p.revisions.length)
      }
      case 'profile': {
        const profile = profileSchema.parse(a.profile)
        const id = this.data.profiles.find((v) => v.id === a.profile.id)?.id ?? randomUUID()
        this.data.profiles = [...this.data.profiles.filter((v) => v.id !== id), { ...profile, id }]
        this.runtimes = discover(this.data.profiles)
        this.save()
        return id
      }
      case 'forget':
        this.data.profiles = this.data.profiles.filter((p) => p.id !== a.profile)
        this.runtimes = discover(this.data.profiles)
        this.save()
        return
      case 'scan':
        this.runtimes = discover(this.data.profiles)
        this.save()
        return
      case 'start': {
        const ids = [...new Set(a.runtimes)]
        if (!ids.length || ids.length > 6 || this.project(a.project).demo)
          throw Error('请选择 1 至 6 个运行时。')
        return this.start(
          a.project,
          a.goal,
          ids.map((id) => this.runtime(id)),
        )
      }
      case 'archive': {
        const t = this.task(a.task)
        if (this.data.runs.some((r) => r.task === t.id && active(r.phase)))
          throw Error('请先结束运行。')
        t.archived = a.archived
        this.save()
        return
      }
    }
    if (!('run' in a)) throw Error('不支持的操作。')
    const r = this.run(a.run)
    if (this.locks.has(r.id)) throw Error('操作进行中。')
    const task = this.task(r.task)
    const p = this.project(task.project)
    if (a.type === 'stop') {
      this.jobs = this.jobs.filter((j) => j.run !== r)
      delete r.pending
      if (r.phase === 'queued') r.phase = 'stopped'
      this.workers.get(r.id)?.abort()
    } else if (a.type === 'allow') {
      const permission = r.permissions.find((q) => q.id === a.permission)
      if (!permission || (a.option && !permission.options.some((o) => o.id === a.option)))
        throw Error('授权已过期。')
      this.answers.get(a.permission)?.(a.option || undefined)
    } else if (a.type === 'unqueue') delete r.pending
    else if (a.type === 'follow') {
      if (p.demo || r.phase === 'removed' || r.phase === 'applied' || r.pending)
        throw Error('无法追加指令。')
      const instruction = text.parse(a.instruction)
      const runtime = this.runtime(a.runtime)
      if (active(r.phase)) r.pending = { instruction, runtime }
      else this.next(r, instruction, runtime)
      this.save()
      this.pump()
      return r.id
    } else {
      if (active(r.phase) || r.phase === 'removed') throw Error(idleError)
      const rule = p.revisions[latest(r.turns).revision - 1]
      if (a.type === 'test') {
        if (!rule.check || p.demo || r.phase === 'applied') throw Error('当前版本未配置可执行验证。')
        delete r.check
        delete r.error
        r.phase = 'queued'
        this.jobs.push({ run: r, test: true })
      } else if (a.type === 'apply' || a.type === 'remove') {
        if (this.locks.has(p.id)) throw Error('项目正在更新。')
        this.locks.add(r.id)
        this.locks.add(p.id)
        try {
          const diff = await this.snapshot(r)
          if (a.digest !== diff.patch.digest) throw Error('差异已变化，请刷新。')
          if (a.type === 'apply') {
            if (r.phase !== 'review') throw Error(idleError)
            if (latest(p.revisions).check !== rule.check)
              throw Error('验证命令已更新，请补充指令按新规则再运行一轮。')
            if (rule.check && r.check?.state !== 'passed') throw Error('请先通过当前差异的验证。')
            await integrate(p.root, task.base, task.branch, diff, a.digest)
            r.phase = 'applied'
          } else {
            await git(p.root, ['worktree', 'remove', '--force', '--', this.path(r.id)])
            r.phase = 'removed'
          }
        } finally {
          this.locks.delete(p.id)
          this.locks.delete(r.id)
          this.save()
        }
      } else throw Error('不支持的操作。')
    }
    this.save()
    this.pump()
  }
  busy() {
    return this.workers.size > 0 || this.locks.size > 0
  }
  shutdown() {
    this.closing = true
    for (const c of this.workers.values()) c.abort()
    this.flush()
  }
}
