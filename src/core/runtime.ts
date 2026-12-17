import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { Readable, Writable } from 'node:stream'
import { stripVTControlCharacters } from 'node:util'
import { client, ndJsonStream, PROTOCOL_VERSION } from '@agentclientprotocol/sdk'
import type { Permission, Runtime } from '../shared'
import { environment } from './paths'

type IO = {
  cwd: string
  signal: AbortSignal
  write: (text: string) => void
  ask: (permission: Permission, signal: AbortSignal) => Promise<string | undefined>
}

async function conversation(proc: ChildProcessWithoutNullStreams, prompt: string, io: IO) {
  const app = client({ name: 'Fanca' })
  app.onNotification('session/update', ({ params: { update } }) => {
    if (update.sessionUpdate === 'agent_message_chunk' && update.content.type === 'text')
      io.write(update.content.text)
    if (update.sessionUpdate === 'tool_call') io.write('\n› ' + update.title + '\n')
  })
  app.onRequest('session/request_permission', async ({ params, signal }) => {
    const options = params.options
      .filter((o) => o.kind === 'allow_once' || o.kind === 'reject_once')
      .map((o) => ({ id: o.optionId, name: o.name }))
    const tool = params.toolCall
    const optionId = await io.ask(
      {
        id: randomUUID(),
        title: tool.title || tool.toolCallId,
        detail: JSON.stringify(tool.rawInput ?? tool.locations ?? [], null, 2),
        options,
      },
      AbortSignal.any([io.signal, signal]),
    )
    return { outcome: optionId ? { outcome: 'selected', optionId } : { outcome: 'cancelled' } }
  })
  const transport = ndJsonStream(
    Writable.toWeb(proc.stdin),
    Readable.toWeb(proc.stdout) as ReadableStream<Uint8Array>,
  )
  const connection = app.connect(transport)
  const agent = connection.agent
  const abort = () => connection.close()
  io.signal.addEventListener('abort', abort, { once: true })
  try {
    const init = await agent.request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: {},
    })
    if (init.protocolVersion !== PROTOCOL_VERSION) throw Error('需要 ACP v1')
    const { sessionId } = await agent.request('session/new', { cwd: io.cwd, mcpServers: [] })
    const result = await agent.request('session/prompt', {
      sessionId,
      prompt: [{ type: 'text', text: prompt }],
    })
    if (result.stopReason !== 'end_turn') throw Error('ACP · ' + result.stopReason)
  } finally {
    io.signal.removeEventListener('abort', abort)
    connection.close()
  }
}

function terminate(proc: ChildProcessWithoutNullStreams) {
  if (!proc.pid || proc.exitCode !== null || proc.signalCode !== null) return
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true }).on('error', () =>
      proc.kill(),
    )
  } else {
    const pid = proc.pid
    try {
      process.kill(-pid, 'SIGTERM')
    } catch {}
    setTimeout(() => {
      try {
        process.kill(-pid, 'SIGKILL')
      } catch {}
    }, 1800).unref()
  }
}
export async function execute(runtime: Runtime, prompt: string, io: IO) {
  io.signal.throwIfAborted()
  if (!runtime.path) throw Error('找不到 ' + runtime.command)
  const useArgument = runtime.args.includes('{prompt}')
  const args = runtime.args.map((arg) => (arg === '{prompt}' ? prompt : arg))
  const proc = spawn(runtime.path, args, {
    cwd: io.cwd,
    env: environment(runtime.path),
    windowsHide: true,
    detached: process.platform !== 'win32',
    stdio: 'pipe',
  })
  const exit = new Promise<void>((resolve, reject) => {
    proc.on('error', reject)
    proc.on('close', (code, signal) =>
      code === 0 ? resolve() : reject(Error('进程退出 · ' + (signal || code))),
    )
  })
  const abort = () => terminate(proc)
  io.signal.addEventListener('abort', abort, { once: true })
  const write = (s: string) => io.write(stripVTControlCharacters(s))
  proc.stdin.on('error', () => {})
  proc.stderr.setEncoding('utf8').on('data', write)
  try {
    if (runtime.driver === 'acp') {
      await Promise.race([
        conversation(proc, prompt, io),
        exit.then(() => {
          throw Error('ACP 连接已关闭')
        }),
      ])
      terminate(proc)
      await exit.catch(() => {})
    } else {
      proc.stdout.setEncoding('utf8').on('data', write)
      proc.stdin.end(useArgument ? undefined : prompt)
      await exit
    }
    io.signal.throwIfAborted()
  } finally {
    io.signal.removeEventListener('abort', abort)
    terminate(proc)
  }
}

export function verification(command: string): Runtime {
  const win = process.platform === 'win32'
  const path = win ? process.env.ComSpec || 'cmd.exe' : '/bin/sh'
  return {
    id: 'verify',
    name: 'Verify',
    command: path,
    path,
    driver: 'cli',
    args: win ? ['/d', '/s', '/c', command] : ['-c', command],
  }
}
