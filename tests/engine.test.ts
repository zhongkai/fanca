import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile, rm, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { Engine } from '../src/core/engine'
import { git } from '../src/core/git'
import { active, latest, type Driver } from '../src/shared'

async function until(ready: () => boolean) {
  const end = Date.now() + 12000
  while (!ready()) {
    if (Date.now() > end) throw Error('Timed out waiting for a state transition')
    await wait(20)
  }
}
async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'fanca-'))
  const store = join(dir, 'data')
  const root = join(dir, 'project with spaces')
  await mkdir(root)
  const engine = new Engine(store, () => {}, 'test', 1)
  t.after(async () => {
    engine.shutdown()
    await until(() => !engine.busy())
    await rm(dir, { recursive: true, force: true })
  })
  const g = (...args: string[]) => git(root, args)
  await g('init', '-b', 'main')
  await g('config', 'user.name', 'Fixture')
  await g('config', 'user.email', 'test@localhost')
  await g('config', 'commit.gpgsign', 'false')
  await writeFile(join(root, 'a.txt'), 'first\n')
  await g('add', '.')
  await g('commit', '-m', 'Initial')
  const project = await engine.open(root)
  const profile = async (code: string, driver: Driver = 'cli', ...args: string[]) => {
    const id = await engine.act({
      type: 'profile',
      profile: { id: '', name: 'node', command: process.execPath, args: ['-e', code, ...args], driver },
    })
    assert.ok(id)
    return id
  }
  const start = async (...runtimes: string[]) => {
    const id = await engine.act({ type: 'start', project, goal: 'Make it work', runtimes })
    return engine.state().runs.filter((r) => r.task === id)
  }
  const idle = () => until(() => !engine.busy())
  return { engine, project, root, g, start, profile, idle, store }
}
const write = "require('fs').writeFileSync('a.txt','second\\n')"

test('parallel proposals isolate edits, queue follow-ups and preserve instruction snapshots', async (t) => {
  const { engine, project, profile, start, root, idle, store } = await fixture(t)
  const a = await profile(write)
  const b = await profile("require('fs').writeFileSync('b.txt',process.argv[1])", 'cli', '{prompt}')
  await engine.act({ type: 'rules', project, text: 'No dependencies', check: '' })
  const [first, second] = await start(a, b)
  assert.equal(second.phase, 'queued')
  await engine.act({ type: 'rules', project, text: 'Only JS', check: '' })
  await engine.act({
    type: 'follow',
    run: first.id,
    runtime: b,
    instruction: 'add a file; $(no shell)',
  })
  await idle()
  assert.equal(first.phase, 'review', first.error)
  assert.equal(second.phase, 'review', second.error)
  const diff = await engine.patch(first.id)
  assert.equal(diff.files, 2)
  assert.match(diff.body, /Only JS/)
  assert.match(diff.body, /\$\(no shell\)/)
  assert.match((await engine.patch(second.id)).body, /No dependencies/)
  assert.equal(await readFile(join(root, 'a.txt'), 'utf8'), 'first\n')
  const restored = new Engine(store, () => {})
  assert.equal(latest(restored.state().runs[0].turns).revision, 3)
})
test('review binds verification and application to the bytes, branch and clean base', async (t) => {
  const { engine, project, profile, start, root, idle, g } = await fixture(t)
  await engine.act({ type: 'rules', project, text: '', check: 'git diff --check' })
  const [r] = await start(await profile(write))
  await idle()
  const run = r.id
  const first = await engine.patch(run)
  const apply = (digest = first.digest) => engine.act({ type: 'apply', run, digest })
  await assert.rejects(apply(), /验证/)
  await engine.act({ type: 'test', run })
  await idle()
  assert.equal(r.check?.state, 'passed', engine.log(run))
  await writeFile(join(engine.path(run), 'new.txt'), 'new\n')
  await assert.rejects(apply(), /变化/)
  const updated = await engine.patch(run)
  await assert.rejects(apply(updated.digest), /验证/)
  await engine.act({ type: 'test', run })
  await idle()
  await writeFile(join(root, 'a.txt'), 'local\n')
  await assert.rejects(apply(updated.digest), /未提交/)
  await writeFile(join(root, 'a.txt'), 'first\n')
  await g('switch', '-c', 'other')
  await assert.rejects(apply(updated.digest), /分支/)
  await g('switch', 'main')
  await apply(updated.digest)
  assert.equal(await readFile(join(root, 'new.txt'), 'utf8'), 'new\n')
  assert.match((await g('diff', '--cached')).toString(), /second/)
  await engine.act({ type: 'remove', run, digest: updated.digest })
  assert.equal(r.phase, 'removed')
})
test('agent commits, staged files, binary files and deletions are reviewed together', async (t) => {
  const { engine, start, profile, idle, root } = await fixture(t)
  const [r] = await start(await profile(write))
  await idle()
  const cwd = engine.path(r.id)
  await git(cwd, ['commit', '-am', 'agent'])
  await writeFile(join(cwd, 'sample.bin'), Buffer.from([0, 8, 255]))
  await git(cwd, ['add', 'sample.bin'])
  await rm(join(cwd, 'a.txt'))
  const diff = await engine.patch(r.id)
  assert.match(diff.body, /二进制文件/)
  assert.equal(diff.files, 2)
  await engine.act({ type: 'apply', run: r.id, digest: diff.digest })
  assert.deepEqual(await readFile(join(root, 'sample.bin')), Buffer.from([0, 8, 255]))
})
test('interruption, queue cancellation and error recovery', async (t) => {
  const { engine, start, profile, idle } = await fixture(t)
  const [one, two] = await start(await profile('setInterval(()=>{},1000)'), await profile(write))
  await until(() => one.phase === 'running')
  await engine.act({ type: 'stop', run: two.id })
  await engine.act({ type: 'stop', run: one.id })
  await idle()
  assert.equal(one.phase, 'stopped')
  assert.equal(two.phase, 'stopped')
  await engine.act({
    type: 'follow',
    run: two.id,
    instruction: 'recover',
    runtime: await profile('process.exit(2)'),
  })
  await idle()
  assert.equal(two.phase, 'failed')
  assert.match(two.error!, /2/)
})
test('ACP v1 client negotiates, streams, and asks for a single-use decision', async (t) => {
  const { engine, start, profile, idle } = await fixture(t)
  const server = String.raw`
 const send=msg=>console.log(JSON.stringify({jsonrpc:'2.0',...msg}))
 const ok=(id,result)=>send({id,result})
 let turn
 require('readline').createInterface({input:process.stdin}).on('line',line=>{
 const {method,id,result}=JSON.parse(line)
 if(method==='initialize')ok(id,{protocolVersion:1,agentCapabilities:{}})
 if(method==='session/new')ok(id,{sessionId:'s'})
 if(method==='session/prompt'){
 turn=id
 send({method:'session/update',params:{sessionId:'s',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'Ready'}}}})
 send({id:55,method:'session/request_permission',params:{sessionId:'s',toolCall:{toolCallId:'tool',title:'Write file'},options:[{kind:'allow_once',optionId:'yes',name:'Allow once'},{kind:'allow_always',optionId:'always',name:'Always'}]}})
 }
 if(id===55&&result.outcome.optionId==='yes')ok(turn,{stopReason:'end_turn'})
 })
 `
  const [r] = await start(await profile(server, 'acp'))
  await until(() => r.permissions.length > 0 || !active(r.phase))
  assert.equal(r.permissions.length, 1, engine.log(r.id))
  const [ask] = r.permissions
  assert.equal(ask.options.length, 1)
  await engine.act({ type: 'allow', run: r.id, permission: ask.id, option: 'yes' })
  await idle()
  assert.equal(r.phase, 'review', engine.log(r.id))
  assert.match(engine.log(r.id), /Ready/)
})
test('offline walkthrough exercises both acceptance outcomes', async (t) => {
  const { engine, idle } = await fixture(t)
  await engine.act({ type: 'demo' })
  await idle()
  assert.deepEqual(
    engine.state().runs.map((r) => r.check?.state),
    ['failed', 'passed'],
  )
})

test('protected paths apply across rule revisions and match whole directory names', async (t) => {
  const { engine, project, start, profile, idle } = await fixture(t)
  const rt = await profile(
    "const fs=require('fs');fs.mkdirSync('src',{recursive:true});fs.writeFileSync('src/api.js','export {}');fs.writeFileSync('src-old','ok')",
  )
  const [r] = await start(rt)
  await idle()
  const original = await engine.patch(r.id)
  await engine.act({ type: 'rules', project, text: '', check: '', protectedPaths: 'src/' })
  const patch = await engine.patch(r.id)
  assert.deepEqual(patch.blocked, ['src/api.js'])
  await assert.rejects(engine.act({ type: 'apply', run: r.id, digest: original.digest }), /受保护/)
  await engine.act({ type: 'follow', run: r.id, instruction: 'try again', runtime: rt })
  await idle()
  await engine.act({ type: 'rules', project, text: '', check: '', protectedPaths: '' })
  await assert.rejects(engine.act({ type: 'apply', run: r.id, digest: original.digest }), /受保护/)
  await assert.rejects(
    engine.act({ type: 'rules', project, text: '', check: '', protectedPaths: '../secret' }),
  )
})

test('changing a check or letting the check write source invalidates approval', async (t) => {
  const { engine, project, start, profile, idle } = await fixture(t)
  const rt = await profile(write)
  const [r] = await start(rt)
  await idle()
  await engine.act({ type: 'rules', project, text: '', check: 'echo changed > a.txt' })
  await assert.rejects(engine.act({ type: 'apply', run: r.id, digest: r.stats!.digest }), /验证命令/)
  await engine.act({ type: 'follow', run: r.id, runtime: rt, instruction: 'adopt new check' })
  await idle()
  await engine.act({ type: 'test', run: r.id })
  await idle()
  assert.equal(r.check?.state, 'stale')
  await assert.rejects(engine.act({ type: 'apply', run: r.id, digest: r.stats!.digest }), /验证/)
})
