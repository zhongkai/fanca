import { createRoot } from 'react-dom/client'
import { useEffect, useRef, useState } from 'react'
import {
  Archive,
  ArrowUp,
  BookOpen,
  Box,
  ChevronDown,
  ChevronRight,
  Command,
  FolderGit2,
  FolderOpen,
  GitBranch,
  GitFork,
  Layers,
  Monitor,
  Moon,
  Plus,
  Search,
  Settings2,
  SlidersHorizontal,
  Sun,
  Waypoints,
  X,
  ExternalLink,
} from 'lucide-react'
import {
  active,
  latest,
  type State,
  type Task,
  type Action,
  type Project,
  type Head,
  type Runtime,
  type Run,
} from '../shared'
import { Rules, Profiles } from './settings'
import { Review } from './review'
import './style.css'

const api = window.fanca
const mac = navigator.userAgent.includes('Macintosh')
const mod = mac ? '⌘' : 'Ctrl '
const get = (key: string) => localStorage.getItem(key) || ''
const remember = (key: string, value: string) => localStorage.setItem(key, value)
type Panel = 'projects' | 'rules' | 'profiles' | 'search' | ''
export type Act = (action: Action) => Promise<string | void>
export const shortTime = (time: number) =>
  new Date(time).toLocaleString('zh-CN', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
export function Dot({ run }: { run: Run }) {
  const color = run.permissions.length
    ? 'ask'
    : active(run.phase)
      ? 'live'
      : run.phase === 'applied'
        ? 'ok'
        : run.phase === 'failed' || run.check?.state === 'failed'
          ? 'bad'
          : run.phase === 'review'
            ? 'ready'
            : ''
  return <i className={'dot ' + color} />
}
export function Agent({ name }: { name: string }) {
  return (
    <span className={'avatar ' + (name.toLowerCase().split(' ')[0].replace(/\W/g, '') || 'custom')}>
      {name.slice(0, 1).toUpperCase()}
    </span>
  )
}
function Branches() {
  return (
    <svg className="branches" viewBox="0 0 330 105" fill="none" aria-hidden="true">
      <g stroke="currentColor" strokeWidth="1.7">
        <path d="M5 52h320" strokeDasharray="2 5" opacity=".4" />
        <path d="M53 52C108 52 86 14 145 14H189C244 14 220 52 277 52" opacity=".5" />
        <path d="M53 52C108 52 86 90 145 90H189C244 90 220 52 277 52" opacity=".5" />
        <path d="M53 52H277" strokeWidth="2.5" />
        {[53, 277].map((x) => (
          <circle key={x} cx={x} cy="52" r="6" fill="var(--paper)" strokeWidth="3" />
        ))}
        <rect x="149" y="36" width="32" height="32" rx="10" fill="var(--accent)" />
        <path
          d="m158 52 5 5 9-10"
          stroke="#fff"
          strokeWidth="2.7"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {[14, 90].map((y) => (
          <circle key={y} cx="165" cy={y} r="6" fill="var(--paper)" />
        ))}
      </g>
    </svg>
  )
}

function App() {
  const [state, set] = useState<State>()
  const [project, setProject] = useState(get('project'))
  const [selected, select] = useState(get('task'))
  const [panel, show] = useState<Panel>('')
  const [ruleNote, note] = useState('')
  const [query, search] = useState('')
  const [archived, archive] = useState(false)
  const [error, report] = useState('')
  const [theme, choose] = useState(get('theme') || 'system')
  const [serial, bump] = useState(0)
  const refresh = async () => set(await api.state())
  const fail = (e: unknown) =>
    report(
      String(e)
        .replace(/^.*?Error: (?:Error: )?/, '')
        .replace(/^.*?Error: /, ''),
    )
  useEffect(() => {
    void refresh().catch(fail)
    return api.subscribe(() => void refresh().catch(fail))
  }, [])
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    remember('theme', theme)
  }, [theme])
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        show('')
        report('')
      }
      if (e.metaKey || e.ctrlKey) {
        if (e.key === 'k') {
          e.preventDefault()
          search('')
          show('search')
        }
        if (e.key === 'n') {
          e.preventDefault()
          newTask()
        }
        if (e.key === 'o') {
          e.preventDefault()
          void open()
        }
        if (e.key === ',') {
          e.preventDefault()
          show('profiles')
        }
      }
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  })
  const act: Act = async (a) => {
    report('')
    try {
      const answer = await api.act(a)
      await refresh()
      return answer
    } catch (e) {
      fail(e)
    }
  }
  const jump = (id: string, task = '') => {
    setProject(id)
    remember('project', id)
    select(task)
    remember('task', task)
    show('')
    archive(false)
  }
  const goTask = async (id: string) => {
    const data = await api.state()
    const task = data.tasks.find((t) => t.id === id)
    if (task) {
      set(data)
      jump(task.project, id)
      archive(!!task.archived)
    }
  }
  const open = async () => {
    const id = await act({ type: 'open' })
    if (id) jump(id)
  }
  const demo = async () => {
    const id = await act({ type: 'demo' })
    if (id) await goTask(id)
  }
  const rules = (draft = '') => {
    note(draft)
    show('rules')
  }
  const p = state?.projects.find((p) => p.id === project) ?? state?.projects[0]
  const task = state?.tasks.find((t) => t.id === selected && t.project === p?.id)
  const newTask = () => {
    if (!p || p.demo) {
      void open()
      return
    }
    jump(p.id)
    bump((n) => n + 1)
  }
  if (!state) return <div className="loading">{error || '正在打开 Fanca…'}</div>
  const tasks = state.tasks.filter((t) => t.project === p?.id && !!t.archived === archived)
  const found = state.tasks.filter((t) => t.goal.toLowerCase().includes(query.toLowerCase()))
  const rt = state.runtimes.filter((r) => r.path)
  const row = (t: Task) => {
    const runs = state.runs.filter((r) => r.task === t.id)
    const main =
      runs.find((r) => r.permissions.length) ||
      runs.find((r) => active(r.phase)) ||
      runs.find((r) => r.phase === 'applied') ||
      runs.find((r) => r.phase === 'review' && r.check?.state !== 'failed') ||
      runs[0]
    return (
      <button
        title={t.goal}
        className={'task ' + (t.id === selected ? 'selected' : '')}
        key={t.id}
        onClick={() => void goTask(t.id)}
      >
        <Dot run={main} />
        <span className="cut">{t.goal}</span>
        {runs.length > 1 && <small>{runs.length}</small>}
      </button>
    )
  }
  const close = () => show('')
  const themes = ['system', 'light', 'dark']
  const Icon = theme === 'light' ? Sun : theme === 'dark' ? Moon : Monitor
  return (
    <div className={'shell ' + (mac ? 'mac' : '')}>
      <aside>
        <div className="brand drag">
          <img src="icon.png" />
          Fanca
        </div>
        <button className="project" onClick={() => show('projects')}>
          <FolderGit2 />
          <strong className="cut">{p?.name || '选择项目'}</strong>
          <ChevronDown size={14} />
        </button>
        <button className="create" onClick={newTask}>
          <Plus />
          新任务<kbd>{mod}N</kbd>
        </button>
        <button
          onClick={() => {
            search('')
            show('search')
          }}
        >
          <Search />
          搜索任务<kbd>{mod}K</kbd>
        </button>
        <div className="sideLabel">
          <span>{archived ? '已归档' : '最近任务'}</span>
          <button
            aria-label="切换归档"
            title="切换归档"
            className={archived ? 'on' : ''}
            onClick={() => archive(!archived)}
          >
            <Archive size={14} />
          </button>
        </div>
        <div className="list">
          {tasks.length ? (
            tasks.map(row)
          ) : (
            <div className="blank">{archived ? '暂无归档' : '还没有任务'}</div>
          )}
        </div>
        <footer>
          {p && !p.demo && (
            <button onClick={() => rules()}>
              <BookOpen />
              项目规则<small>v{p.revisions.length}</small>
            </button>
          )}
          <button onClick={() => show('profiles')}>
            <Waypoints />
            运行时<small>{rt.length} 可用</small>
          </button>
          <div className="foot">
            <button onClick={() => void act({ type: 'releases' })} title="查看新版本">
              v{state.version}
              <ExternalLink size={12} />
            </button>
            <button title="切换外观" onClick={() => choose(themes[(themes.indexOf(theme) + 1) % 3])}>
              <Icon size={16} />
            </button>
          </div>
        </footer>
      </aside>
      <main>
        <header className="drag">
          <FolderGit2 />
          <span className="cut">{p?.name || '工作台'}</span>
          <ChevronRight size={14} />
          <b>{task ? '方案评审' : p && !p.demo ? '新任务' : '开始'}</b>
          <span className="spacer" />
          {task ? (
            <>
              <span className="mono">
                <GitBranch size={14} />
                {task.branch} · {task.base.slice(0, 7)}
              </span>
              <button
                title={task.archived ? '恢复任务' : '归档任务'}
                onClick={async () => {
                  await act({ type: 'archive', task: task.id, archived: !task.archived })
                  const updated = await api.state()
                  if (updated.tasks.find((t) => t.id === task.id)?.archived !== task.archived)
                    jump(task.project)
                }}
              >
                <Archive />
              </button>
            </>
          ) : (
            <button onClick={() => show('profiles')}>
              <Settings2 />
              运行时
            </button>
          )}
        </header>
        {task && p ? (
          <Review
            key={task.id}
            task={task}
            project={p}
            runs={state.runs.filter((r) => r.task === task.id)}
            runtimes={rt}
            act={act}
            rules={rules}
            error={fail}
            open={open}
            retry={(goal) => {
              remember('draft:' + p.id, goal)
              newTask()
            }}
          />
        ) : p && !p.demo ? (
          <Compose
            key={p.id + serial}
            project={p}
            runtimes={rt}
            act={act}
            goTask={goTask}
            rules={() => rules()}
            profiles={() => show('profiles')}
          />
        ) : (
          <section className="welcome">
            <Branches />
            <h1>从一个本地仓库开始</h1>
            <p>
              给出目标，让不同的 Agent 各自试做。
              <br />
              比较代码和验证结果，再选择要保留的改动。
            </p>
            <div className="row">
              <button className="primary large" onClick={open}>
                <FolderOpen />
                打开仓库
              </button>
              <button className="outline large" onClick={demo}>
                <GitFork />
                体验并行评审
              </button>
            </div>
            <div className="caption">示例使用本地文件，无需登录或调用模型</div>
          </section>
        )}
      </main>
      {panel && (
        <div
          className="overlay"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) close()
          }}
        >
          <div role="dialog" aria-modal="true" className="modal">
            <div className="modalTitle">
              <h2>
                {
                  { projects: '项目', rules: '项目规则', profiles: '运行时', search: '搜索全部任务' }[
                    panel
                  ]
                }
              </h2>
              <button aria-label="关闭" onClick={close}>
                <X />
              </button>
            </div>
            {panel === 'projects' && (
              <div className="scroll">
                {state.projects.map((pr) => (
                  <button
                    key={pr.id}
                    className="entry"
                    onClick={() =>
                      jump(pr.id, state.tasks.find((t) => t.project === pr.id && !t.archived)?.id)
                    }
                  >
                    <FolderGit2 />
                    <div>
                      <b>{pr.name}</b>
                      <span className="path">{pr.root}</span>
                    </div>
                  </button>
                ))}
                <button className="entry accent" onClick={open}>
                  <Plus />
                  打开仓库<kbd>{mod}O</kbd>
                </button>
                <button className="entry" onClick={demo}>
                  <Layers />
                  体验并行评审
                </button>
              </div>
            )}
            {panel === 'search' && (
              <div className="scroll">
                <input
                  autoFocus
                  placeholder="输入目标关键词…"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && found[0]) void goTask(found[0].id)
                  }}
                />
                {found.map((t) => (
                  <div key={t.id} className="result">
                    {row(t)}
                    <small>
                      {state.projects.find((pr) => pr.id === t.project)?.name} · {shortTime(t.created)}
                    </small>
                  </div>
                ))}
                {!found.length && <p>没有匹配的任务</p>}
              </div>
            )}
            {panel === 'rules' && p && (
              <Rules
                project={p}
                draft={ruleNote}
                source={ruleNote ? task?.id : undefined}
                act={act}
                close={close}
              />
            )}
            {panel === 'profiles' && <Profiles runtimes={state.runtimes} act={act} close={close} />}
          </div>
        </div>
      )}
      {error && (
        <div className="toast" role="alert">
          {error}
          <button onClick={() => report('')}>
            <X />
          </button>
        </div>
      )}
    </div>
  )
}

function Compose({
  project: p,
  runtimes,
  act,
  goTask,
  rules,
  profiles,
}: {
  project: Project
  runtimes: Runtime[]
  act: Act
  goTask: (id: string) => void
  rules: () => void
  profiles: () => void
}) {
  const [goal, draft] = useState(get('draft:' + p.id))
  const [ids, pick] = useState<string[]>(() =>
    get('agents:' + p.id)
      .split(',')
      .filter(Boolean),
  )
  const [base, set] = useState<Head>()
  const [issue, error] = useState('')
  const [busy, working] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const selected = runtimes.filter((r) => ids.includes(r.id))
  useEffect(() => {
    const load = () =>
      void api
        .head(p.id)
        .then((h) => {
          set(h)
          error('')
        })
        .catch((e) => error(String(e)))
    load()
    window.addEventListener('focus', load)
    return () => window.removeEventListener('focus', load)
  }, [p.id])
  useEffect(() => {
    if (!ids.length && runtimes.length) pick([runtimes[0].id])
  }, [runtimes.length])
  const ready = !!goal.trim() && selected.length > 0 && !!base && !issue && !busy
  async function start() {
    if (!ready) return
    working(true)
    const task = await act({ type: 'start', project: p.id, goal, runtimes: selected.map((r) => r.id) })
    working(false)
    if (task) {
      remember('agents:' + p.id, ids.join(','))
      remember('draft:' + p.id, '')
      goTask(task)
    }
  }
  return (
    <section className="compose">
      <div className="composeBody">
        <div className="row muted">
          <GitBranch />
          {base?.branch || p.name}
          <span className="mono">{base?.hash.slice(0, 7)}</span>
        </div>
        <h1>这次要交付什么？</h1>
        <div className="writer">
          <textarea
            autoFocus
            ref={input}
            maxLength={32000}
            placeholder="描述目标、边界和验收条件…"
            value={goal}
            onChange={(e) => {
              draft(e.target.value)
              remember('draft:' + p.id, e.target.value)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void start()
            }}
          />
          <div className="row">
            <button onClick={rules}>
              <BookOpen />
              规则 v{p.revisions.length}
            </button>
            <span className="muted">{latest(p.revisions).check ? '已设验证命令' : ''}</span>
            <div className="spacer" />
            <kbd>{mod}↵</kbd>
            <button className="primary" disabled={!ready} onClick={start}>
              {selected.length > 1 ? '并行启动 × ' + selected.length : '启动'}
              <ArrowUp />
            </button>
          </div>
        </div>
        {issue && <p className="warn">{issue}</p>}
        {base?.dirty && <p className="warn">原仓库有未提交改动。新方案只读取已提交版本。</p>}
        <div className="label">
          选择运行时<span>多选即可并行</span>
        </div>
        <div className="row wrap">
          {runtimes.map((r) => (
            <button
              className={'chip ' + (ids.includes(r.id) ? 'chosen' : '')}
              key={r.id}
              title={r.path}
              onClick={() =>
                pick(ids.includes(r.id) ? ids.filter((v) => v !== r.id) : [...ids, r.id].slice(0, 6))
              }
            >
              <Agent name={r.name} />
              {r.name}
            </button>
          ))}
          <button className="outline" onClick={profiles}>
            <SlidersHorizontal />
            {runtimes.length ? '配置' : '添加运行时'}
          </button>
        </div>
        <p className="fine">
          <Box size={15} />
          各方案使用独立的 Git 工作目录，共享本机权限。仅运行可信的项目和工具。
        </p>
      </div>
    </section>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
