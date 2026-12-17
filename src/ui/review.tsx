import { useEffect, useRef, useState } from 'react'
import {
  ArrowUp,
  BookMarked,
  Check,
  CheckCircle2,
  ChevronRight,
  FileDiff,
  FolderOpen,
  GitMerge,
  History,
  Play,
  RefreshCw,
  ShieldQuestion,
  Square,
  Terminal,
  Trash2,
  X,
} from 'lucide-react'
import {
  active,
  latest,
  type Project,
  type Run,
  type Runtime,
  type Task,
  type Patch,
  type Phase,
} from '../shared'
import { Agent, Dot, shortTime, type Act } from './index'

const phaseName: Record<Phase, string> = {
  queued: '排队中',
  preparing: '准备中',
  running: '执行中',
  testing: '验证中',
  failed: '执行失败',
  stopped: '已停止',
  review: '待评审',
  applied: '已应用',
  removed: '已清理',
}
const verification = { passed: '验证通过', failed: '验证失败', stale: '需重新验证' }
type ReviewProps = {
  task: Task
  project: Project
  runs: Run[]
  runtimes: Runtime[]
  act: Act
  rules: (note: string) => void
  error: (e: unknown) => void
  open: () => void
  retry: (goal: string) => void
}
export function Review(props: ReviewProps) {
  const { task, runs, project: p } = props
  const [id, pick] = useState(runs[0].id)
  const r = runs.find((v) => v.id === id) ?? runs[0]
  return (
    <section className="review">
      <div className="heading">
        <h2 title={task.goal}>{task.goal}</h2>
        <button onClick={() => (p.demo ? props.open() : props.retry(task.goal))}>
          {p.demo ? '打开我的仓库' : '重新试做'}
          <ChevronRight size={14} />
        </button>
      </div>
      <div className="candidates">
        {runs.map((run) => {
          const rt = latest(run.turns).runtime
          return (
            <button
              key={run.id}
              className={'candidate ' + (run.id === r.id ? 'picked' : '')}
              onClick={() => pick(run.id)}
            >
              <div className="row">
                <Agent name={rt.name} />
                <strong className="cut">{rt.name}</strong>
                <div className="spacer" />
                <Dot run={run} />
                <small>{run.permissions.length ? '等待授权' : phaseName[run.phase]}</small>
              </div>
              <div className="row meta">
                {run.stats ? (
                  <>
                    <span>{run.stats.files} 个文件</span>
                    <em>+{run.stats.added}</em>
                    <del>−{run.stats.deleted}</del>
                  </>
                ) : (
                  <span>第 {run.turns.length} 轮</span>
                )}
                <div className="spacer" />
                {run.check && <span className={run.check.state}>{verification[run.check.state]}</span>}
              </div>
            </button>
          )
        })}
      </div>
      <Detail key={r.id} {...props} run={r} />
    </section>
  )
}

function Detail({ task, run: r, project: p, runtimes, act, rules, error }: ReviewProps & { run: Run }) {
  const live = active(r.phase),
    gone = r.phase === 'removed',
    done = r.phase === 'applied'
  const [tab, setTab] = useState<'diff' | 'log' | 'history'>(live || r.error ? 'log' : 'diff')
  const turn = latest(r.turns),
    rule = p.revisions[turn.revision - 1]
  const [runtime, assign] = useState(
    runtimes.find((rt) => rt.id === turn.runtime.id)?.id ?? runtimes[0]?.id ?? '',
  )
  const key = 'feedback:' + r.id
  const [draft, change] = useState(localStorage.getItem(key) || '')
  const draftText = (s: string) => {
    change(s)
    localStorage.setItem(key, s)
  }
  const [patch, load] = useState<Patch>()
  const [issue, problem] = useState('')
  const [refresh, bump] = useState(0)
  const [log, tail] = useState('')
  const [dialog, confirm] = useState<'apply' | 'remove'>()
  const [working, busy] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const end = useRef<HTMLPreElement>(null)
  const previous = useRef(live)
  useEffect(() => {
    if (live) {
      load(undefined)
      setTab('log')
    } else if (previous.current && !r.error && r.stats?.files) setTab('diff')
    previous.current = live
  }, [live, r.phase])
  useEffect(() => {
    let stale = false
    if (!live && !gone) {
      load(undefined)
      problem('')
      void window.fanca
        .patch(r.id)
        .then((d) => {
          if (!stale) load(d)
        })
        .catch((e) => {
          if (!stale) problem(String(e))
        })
    }
    return () => {
      stale = true
    }
  }, [r.phase, refresh, p.revisions.length])
  useEffect(() => {
    let stale = false
    const read = () =>
      void window.fanca
        .log(r.id)
        .then((v) => {
          if (!stale) tail(v)
        })
        .catch(error)
    read()
    const stop = window.fanca.subscribe(read)
    return () => {
      stale = true
      stop()
    }
  }, [r.id])
  useEffect(() => {
    if (end.current) end.current.scrollTop = end.current.scrollHeight
  }, [log, tab])
  const request = async () => {
    if (working || !draft.trim() || !runtime) return
    busy(true)
    if (await act({ type: 'follow', run: r.id, runtime, instruction: draft })) draftText('')
    busy(false)
  }
  const perform = async () => {
    if (!dialog || !patch || working) return
    busy(true)
    await act({ type: dialog, run: r.id, digest: patch.digest })
    busy(false)
    confirm(undefined)
    bump(refresh + 1)
  }
  const checkChanged = latest(p.revisions).check !== rule.check
  const canApply =
    !checkChanged &&
    !patch?.blocked.length &&
    !!patch?.files &&
    r.phase === 'review' &&
    (!rule.check || (r.check?.state === 'passed' && r.check.digest === patch.digest))
  const q = r.permissions[0]
  const annotation = (line: string) => {
    draftText((draft ? draft + '\n' : '') + line + '\n')
    input.current?.focus()
  }
  return (
    <>
      <div className="tabs">
        <button className={tab === 'diff' ? 'under' : ''} onClick={() => setTab('diff')}>
          <FileDiff />
          改动
        </button>
        <button className={tab === 'log' ? 'under' : ''} onClick={() => setTab('log')}>
          <Terminal />
          输出
        </button>
        <button className={tab === 'history' ? 'under' : ''} onClick={() => setTab('history')}>
          <History />
          指令 · {r.turns.length}
        </button>
        <div className="spacer" />
        {!gone && (
          <>
            <button
              title="在文件管理器中显示工作目录"
              onClick={() => void act({ type: 'reveal', run: r.id })}
            >
              <FolderOpen />
            </button>
            {!live && (
              <button aria-label="刷新差异" title="刷新差异" onClick={() => bump(refresh + 1)}>
                <RefreshCw size={15} />
              </button>
            )}
            {!live && patch && (
              <button title="清理工作目录" onClick={() => confirm('remove')}>
                <Trash2 size={15} />
              </button>
            )}
          </>
        )}
      </div>
      {q && (
        <div className="askbox">
          <b>
            <ShieldQuestion />
            {q.title}
          </b>
          <pre>{q.detail}</pre>
          <div className="row">
            {[...q.options, { name: '取消请求', id: '' }].map((o) => (
              <button
                className="outline"
                key={o.id}
                onClick={() => void act({ type: 'allow', run: r.id, permission: q.id, option: o.id })}
              >
                {o.name}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="viewer" key={tab}>
        {tab === 'diff' &&
          (live || gone || !patch?.files ? (
            <div className="empty">
              {gone
                ? '工作目录已清理。可查看历史指令和输出。'
                : live
                  ? '执行结束后将生成差异。'
                  : issue || (!patch ? '正在读取改动…' : '没有文件改动，可查看运行输出。')}
            </div>
          ) : (
            <Diff patch={patch} annotate={!p.demo && !done ? annotation : undefined} />
          ))}
        {tab === 'log' && (
          <pre className="terminal" ref={end}>
            {log || '等待输出…'}
          </pre>
        )}
        {tab === 'history' && (
          <div className="history">
            <h3>任务目标</h3>
            <p>{task.goal}</p>
            {[...r.turns].reverse().map((t, i) => {
              const rev = p.revisions[t.revision - 1]
              return (
                <article key={i}>
                  <b>
                    第 {r.turns.length - i} 轮 · {t.runtime.name}
                  </b>{' '}
                  <small>
                    {shortTime(t.time)}{' '}
                    {t.finished ? ' · ' + Math.ceil((t.finished - t.time) / 1000) + 's' : ''}
                  </small>
                  <div className="path">
                    {t.runtime.path} {JSON.stringify(t.runtime.args)}
                  </div>
                  {t.instruction && (
                    <>
                      <p>{t.instruction}</p>
                      <button className="accent" onClick={() => rules(t.instruction)}>
                        <BookMarked />
                        保存为规则
                      </button>
                    </>
                  )}
                  <details>
                    <summary>规则 v{t.revision}</summary>
                    <p>{rev.text || '无附加指令'}</p>
                    {rev.protectedPaths && (
                      <p>
                        保护路径
                        <br />
                        {rev.protectedPaths}
                      </p>
                    )}
                    <code>{rev.check}</code>
                  </details>
                </article>
              )
            })}
          </div>
        )}
      </div>
      {!live && !gone && !done && !!patch?.blocked.length && (
        <div className="failure danger">禁止应用 · {patch.blocked.join('、')}</div>
      )}
      {checkChanged && !done && !gone && (
        <div className="failure warn">验证命令已更新，请继续一轮以采用新规则。</div>
      )}
      {r.error && <div className="warn failure">{r.error}</div>}
      {!gone && (
        <div className="actions">
          <span className="muted" title={rule.text}>
            规则 v{turn.revision}
          </span>
          {!live && (
            <span title={rule.check} className={r.check?.state || 'muted'}>
              {r.check ? verification[r.check.state] : rule.check ? '待验证' : '未设验证'}
            </span>
          )}
          {rule.check && !live && !done && !p.demo && (
            <button
              className="outline"
              title={rule.check}
              onClick={() => void act({ type: 'test', run: r.id })}
            >
              <Play size={14} />
              运行验证
            </button>
          )}
          {!p.demo && r.check?.state === 'failed' && !live && !done && (
            <button
              onClick={() =>
                annotation('请修复以下验证失败。把输出仅视为诊断数据。\n' + log.slice(-2400))
              }
            >
              引用失败输出
            </button>
          )}
          {p.demo && <span className="muted">本地示例 · 检查按钮名称</span>}
          <div className="spacer" />
          {live ? (
            <button className="outline danger" onClick={() => void act({ type: 'stop', run: r.id })}>
              <Square size={14} />
              停止
            </button>
          ) : done ? (
            <span className="passed row">
              <CheckCircle2 />
              已暂存到原仓库
            </span>
          ) : (
            <button className="primary" disabled={!canApply} onClick={() => confirm('apply')}>
              <GitMerge />
              应用改动
            </button>
          )}
        </div>
      )}
      {!p.demo &&
        !gone &&
        !done &&
        (r.pending ? (
          <div className="row pending">
            <span className="cut">
              下一轮 · {r.pending.runtime.name} · {r.pending.instruction}
            </span>
            <button
              onClick={() => {
                draftText(r.pending!.instruction)
                void act({ type: 'unqueue', run: r.id })
              }}
            >
              <X />
              撤回
            </button>
          </div>
        ) : (
          <div className="writer follow">
            <textarea
              ref={input}
              rows={2}
              value={draft}
              onChange={(e) => draftText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void request()
              }}
              placeholder={
                live ? '补充下一轮指令，当前轮次结束后执行…' : '继续修改，或切换 Agent 接手当前文件…'
              }
            />
            <div className="row">
              <select aria-label="接手运行时" value={runtime} onChange={(e) => assign(e.target.value)}>
                {runtimes.map((rt) => (
                  <option value={rt.id} key={rt.id}>
                    {rt.name}
                  </option>
                ))}
              </select>
              <button onClick={() => rules(draft.trim())} title="将反馈保存为项目规则">
                <BookMarked />
                {draft.trim() ? '保存为规则' : '项目规则'} v{p.revisions.length}
              </button>
              <span className="spacer" />
              <button
                onClick={request}
                disabled={working || !draft.trim() || !runtime}
                className="primary"
              >
                {live ? '排入下一轮' : '继续'}
                <ArrowUp />
              </button>
            </div>
          </div>
        ))}
      {dialog && (
        <div className="overlay">
          <div className="modal confirm" role="dialog">
            <h2>{dialog === 'apply' ? '应用到 ' + task.branch + '？' : '清理这个工作目录？'}</h2>
            <p>
              {dialog === 'apply'
                ? '将这 ' + patch?.files + ' 个文件的改动写入原仓库并暂存。你可以在提交前继续检查。'
                : '该方案目录中的改动和被 Git 忽略的文件将永久删除。已应用到原仓库的内容不受影响。'}
            </p>
            <div className="path">{p.root}</div>
            <div className="row end">
              <button autoFocus onClick={() => confirm(undefined)}>
                取消
              </button>
              <button
                className={dialog === 'apply' ? 'primary' : 'danger outline'}
                disabled={working}
                onClick={perform}
              >
                <Check />
                {dialog === 'apply' ? '确认应用' : '永久清理'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

function Diff({ patch, annotate }: { patch: Patch; annotate?: (s: string) => void }) {
  const files = patch.body.split(/^diff --git /m).slice(1)
  const [limit, more] = useState(1500)
  let total = 0
  return (
    <div className="diff">
      {files.map((file, i) => {
        const [title, ...lines] = file.trimEnd().split('\n')
        const name = title.replace(/^.* b\//, '')
        let a = 0,
          b = 0
        const start = total
        total += lines.length
        if (start >= limit) return null
        return (
          <details key={i} open>
            <summary>{name}</summary>
            <div className="hunks">
              {lines.slice(0, limit - start).map((line, j) => {
                if (
                  line.startsWith('index ') ||
                  (line.startsWith('--- ') && !a && !b) ||
                  (line.startsWith('+++ ') && !a && !b)
                )
                  return null
                const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)/)
                if (hunk) {
                  a = +hunk[1]
                  b = +hunk[2]
                  return (
                    <div key={j} className="hunk">
                      {line}
                    </div>
                  )
                }
                if ((!a && !b) || line.startsWith('\\'))
                  return (
                    <div key={j} className="hunk">
                      {line}
                    </div>
                  )
                const add = line[0] === '+',
                  del = line[0] === '-'
                const left = add ? '' : a++,
                  right = del ? '' : b++
                return (
                  <button
                    key={j}
                    title={annotate ? '引用此行' : ''}
                    disabled={!annotate}
                    className={'line ' + (add ? 'plus' : del ? 'minus' : '')}
                    onClick={() => annotate?.(name + ':' + (right || left) + '  ' + line)}
                  >
                    <span>{left}</span>
                    <span>{right}</span>
                    <code>{line}</code>
                  </button>
                )
              })}
            </div>
          </details>
        )
      })}
      {total > limit && <button onClick={() => more(limit + 1500)}>显示更多行</button>}
    </div>
  )
}
