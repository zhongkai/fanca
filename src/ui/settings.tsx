import { useState } from 'react'
import { Check, History, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { latest, type Project, type Runtime, type Profile } from '../shared'
import { Agent, shortTime, type Act } from './index'

type Props = { act: Act; close: () => void }
export function Rules({
  project: p,
  draft,
  source,
  act,
  close,
}: Props & { project: Project; draft: string; source?: string }) {
  const current = latest(p.revisions)
  const [text, edit] = useState([current.text, draft].filter(Boolean).join('\n'))
  const [check, command] = useState(current.check)
  const [protectedPaths, guard] = useState(current.protectedPaths || '')
  const [from, restore] = useState(p.revisions.length)
  const changed =
    protectedPaths.trim() !== (current.protectedPaths || '') ||
    text.trim() !== current.text ||
    check.trim() !== current.check
  const save = async () => {
    const id = await act({ type: 'rules', project: p.id, text, check, source, protectedPaths })
    if (id) close()
  }
  return (
    <div className="scroll">
      <div className="row">
        <History />
        <b>{p.name}</b>
        <span className="spacer" />
        <select
          value={from}
          onChange={(e) => {
            const i = Number(e.target.value)
            restore(i)
            edit(p.revisions[i - 1].text)
            command(p.revisions[i - 1].check)
            guard(p.revisions[i - 1].protectedPaths || '')
          }}
        >
          {p.revisions
            .map((r, i) => (
              <option key={i} value={i + 1}>
                v{i + 1} · {shortTime(r.time)}
                {r.source ? ' · 来自评审' : ''}
              </option>
            ))
            .reverse()}
        </select>
      </div>
      <p className="hint">
        规则随每轮指令发给运行时。选择旧版本后保存，即可恢复为新版。已开始的轮次保持原样。
      </p>
      <label>
        长期指令
        <textarea
          autoFocus
          rows={7}
          value={text}
          maxLength={32000}
          onChange={(e) => edit(e.target.value)}
          placeholder="例如：复用已有组件。修复缺陷时先写复现测试。"
        />
      </label>
      <label>
        禁止应用的路径 · 每行一个文件或目录
        <textarea
          className="mono"
          rows={2}
          value={protectedPaths}
          maxLength={8192}
          onChange={(e) => guard(e.target.value)}
          placeholder={'.github/workflows\nconfig/production.json'}
        />
      </label>
      <p className="hint">
        使用相对路径，无需通配符。应用时同时检查本轮和最新版的保护范围。此规则不能限制进程访问本机文件。
      </p>
      <label>
        验证命令 · 可选
        <input
          className="mono"
          value={check}
          maxLength={2048}
          onChange={(e) => command(e.target.value)}
          placeholder="npm test"
        />
      </label>
      <p className="hint">
        点击「运行验证」时，系统 Shell
        会在方案目录执行该命令。配置后，只有通过验证的同一份改动才能应用。请勿填入密钥。
      </p>
      <div className="row end">
        <button onClick={close}>取消</button>
        <button disabled={!changed} className="primary" onClick={save}>
          <Check />
          保存为 v{p.revisions.length + 1}
        </button>
      </div>
    </div>
  )
}

const initial: Profile = { id: '', name: '', command: '', args: [], driver: 'cli' }
export function Profiles({ runtimes, act, close }: Props & { runtimes: Runtime[] }) {
  const [profile, set] = useState<Profile>()
  const [args, edit] = useState('[]')
  const [err, error] = useState('')
  const begin = (r?: Runtime) => {
    set(
      !r
        ? initial
        : r.builtin
          ? { ...r, id: '', name: r.name + ' · 自定义', command: r.path || r.command }
          : r,
    )
    edit(JSON.stringify(r?.args || []))
    error('')
  }
  const save = async () => {
    if (!profile) return
    let arr
    try {
      arr = JSON.parse(args)
      if (!Array.isArray(arr) || arr.some((a) => typeof a !== 'string')) throw Error()
    } catch {
      return error('参数必须是 JSON 字符串数组。')
    }
    if (profile.driver === 'acp' && arr.includes('{prompt}'))
      return error('ACP 通过协议发送指令，请去掉 {prompt}。')
    if (await act({ type: 'profile', profile: { ...profile, args: arr } })) set(undefined)
  }
  if (profile)
    return (
      <div className="scroll">
        <label>
          名称
          <input
            autoFocus
            value={profile.name}
            placeholder="My Agent"
            onChange={(e) => set({ ...profile, name: e.target.value })}
          />
        </label>
        <label>
          接入方式
          <select
            value={profile.driver}
            onChange={(e) => set({ ...profile, driver: e.target.value as Profile['driver'] })}
          >
            <option value="cli">CLI · 非交互进程</option>
            <option value="acp">ACP v1 · stdio</option>
          </select>
        </label>
        <label>
          可执行文件
          <input
            className="mono"
            value={profile.command}
            onChange={(e) => set({ ...profile, command: e.target.value })}
            placeholder="程序名或绝对路径"
          />
        </label>
        <label>
          参数数组
          <input
            className="mono"
            value={args}
            onChange={(e) => edit(e.target.value)}
            placeholder='["run", "{prompt}"]'
          />
        </label>
        <p className="hint">
          {profile.driver === 'cli'
            ? '默认通过标准输入传递指令。若程序需要命令行参数，请在数组中把 {prompt} 作为单独一项。参数可能出现在系统进程列表中。'
            : '程序需使用标准输入输出实现 ACP v1。请先在外部完成登录。工具请求会在任务内显示。'}{' '}
          只添加可信程序，勿填入密钥。
        </p>
        {err && <p className="warn">{err}</p>}
        <div className="row">
          {profile.id && (
            <button
              className="danger"
              onClick={async () => {
                await act({ type: 'forget', profile: profile.id })
                set(undefined)
              }}
            >
              <Trash2 />
              移除
            </button>
          )}
          <span className="spacer" />
          <button onClick={() => set(undefined)}>返回</button>
          <button
            className="primary"
            disabled={!profile.name.trim() || !profile.command.trim()}
            onClick={save}
          >
            保存
          </button>
        </div>
      </div>
    )
  return (
    <div className="scroll">
      <div className="row">
        <button className="outline" onClick={() => void act({ type: 'scan' })}>
          <RefreshCw />
          重新检测
        </button>
        <span className="spacer" />
        <button className="primary" onClick={() => begin()}>
          <Plus />
          添加运行时
        </button>
      </div>
      <p className="hint">
        检测本机可执行文件。请先在终端完成登录。点击内置项可复制配置并指定另一条路径。
      </p>
      {runtimes.map((r) => (
        <button key={r.id} className="entry" onClick={() => begin(r)}>
          <Agent name={r.name} />
          <div>
            <b>{r.name}</b> <small>{r.driver.toUpperCase()}</small>
            <span className="path">{r.path || r.command}</span>
            <span className="path">{JSON.stringify(r.args)}</span>
          </div>
          <span className={'status ' + (r.path ? 'pass' : '')}>{r.path ? '已检测' : '未找到'}</span>
        </button>
      ))}
      <div className="row end">
        <button onClick={close}>完成</button>
      </div>
    </div>
  )
}
