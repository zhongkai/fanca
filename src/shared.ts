export type Driver = 'cli' | 'acp'
export interface Profile {
  id: string
  name: string
  command: string
  args: string[]
  driver: Driver
}
export interface Runtime extends Profile {
  path?: string
  builtin?: boolean
}
export type Revision = {
  protectedPaths?: string
  text: string
  check: string
  time: number
  source?: string
}
export interface Project {
  id: string
  root: string
  name: string
  revisions: Revision[]
  demo?: boolean
}
export type Phase =
  | 'queued'
  | 'preparing'
  | 'running'
  | 'testing'
  | 'review'
  | 'failed'
  | 'stopped'
  | 'applied'
  | 'removed'
export type Permission = {
  id: string
  title: string
  detail: string
  options: { id: string; name: string }[]
}
export type Stats = { files: number; added: number; deleted: number; digest: string }
export type Patch = Stats & { body: string; blocked: string[] }
export type Turn = {
  time: number
  runtime: Runtime
  instruction: string
  revision: number
  finished?: number
}
export interface Run {
  id: string
  task: string
  turns: Turn[]
  phase: Phase
  stats?: Stats
  check?: { state: 'passed' | 'failed' | 'stale'; digest: string; command: string }
  error?: string
  pending?: { instruction: string; runtime: Runtime }
  permissions: Permission[]
}
export type Task = {
  id: string
  project: string
  goal: string
  created: number
  base: string
  branch: string
  archived?: boolean
}
export interface Data {
  schema: 1
  projects: Project[]
  profiles: Profile[]
  tasks: Task[]
  runs: Run[]
}
export interface State extends Data {
  runtimes: Runtime[]
  version: string
}
export const active = (phase: Phase) => ['queued', 'preparing', 'running', 'testing'].includes(phase)
export const latest = <T>(values: T[]) => values[values.length - 1]
export type Action =
  | { type: 'open' | 'demo' | 'scan' | 'releases' }
  | {
      type: 'rules'
      project: string
      protectedPaths?: string
      text: string
      check: string
      source?: string
    }
  | { type: 'profile'; profile: Profile }
  | { type: 'forget'; profile: string }
  | { type: 'start'; project: string; goal: string; runtimes: string[] }
  | { type: 'archive'; task: string; archived: boolean }
  | { type: 'follow'; run: string; instruction: string; runtime: string }
  | { type: 'allow'; run: string; permission: string; option: string }
  | { type: 'stop' | 'unqueue' | 'test' | 'reveal'; run: string }
  | { type: 'apply' | 'remove'; run: string; digest: string }
export type Head = { hash: string; branch: string; dirty: boolean }
export type Bridge = {
  state(): Promise<State>
  head(project: string): Promise<Head>
  act(action: Action): Promise<string | void>
  patch(run: string): Promise<Patch>
  log(run: string): Promise<string>
  subscribe(callback: () => void): () => void
}
declare global {
  interface Window {
    fanca: Bridge
  }
}
