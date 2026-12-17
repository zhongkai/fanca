import { _electron as electron } from 'playwright-core'
import { mkdtemp, rm, writeFile, readFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'

const dir = await mkdtemp(join(tmpdir(), 'fanca-ui-'))
const project = join(dir, 'notes')
const env = { ...process.env, FANCA_TEST_HOME: dir }
delete env.ELECTRON_RUN_AS_NODE
await mkdir(project)
const git = (...args) => execFileSync('git', args, { cwd: project, stdio: 'pipe' })
git('init', '-b', 'main')
await writeFile(join(project, 'greeting.txt'), 'hello\n')
git('add', '.')
git(
  '-c',
  'user.name=Fixture',
  '-c',
  'user.email=test@localhost',
  '-c',
  'commit.gpgsign=false',
  'commit',
  '-m',
  'start',
)

const app = await electron.launch({
  args: ['.', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])],
  env,
  timeout: 30000,
})
try {
  const page = await app.firstWindow()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.error(msg.text())
  })
  page.setDefaultTimeout(14000)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const shot = async (name) => {
    if (process.env.FANCA_SHOTS)
      await page.screenshot({ scale: 'css', path: join(process.env.FANCA_SHOTS, name + '.png') })
  }
  try {
    await button('打开仓库').waitFor()
    await shot('welcome')
    await click('体验并行评审')
    await page.locator('.candidate .passed').waitFor()
    await page.locator('.candidate').nth(1).click()
    await page.locator('.line.plus').first().waitFor()
    await shot('comparison')
    await click('应用改动')
    await click('确认应用')
    await page.getByText('已暂存到原仓库').waitFor()
    await app.evaluate(({ dialog }, root) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [root] })
    }, project)
    await click('打开我的仓库')
    await page.locator('.compose').waitFor()
    await page.locator('header button').click()
    await page.getByRole('dialog').getByRole('button', { name: '添加运行时', exact: true }).click()
    await page.getByPlaceholder('My Agent').fill('Local Writer')
    await page.getByPlaceholder('程序名或绝对路径').fill(process.execPath)
    await page
      .locator('label')
      .filter({ hasText: '参数数组' })
      .locator('input')
      .fill(JSON.stringify(['-e', "require('fs').writeFileSync('greeting.txt','Hello team!\\n')"]))
    await click('保存')
    await click('完成')
    await page.locator('.writer button').first().click()
    await page.locator('label textarea').first().fill('Keep the greeting short.')
    await page.getByPlaceholder('npm test').fill('git diff --check')
    await click('保存为 v2')
    await page.locator('.writer button').first().click()
    await page.locator('.modal select').selectOption('1')
    await click('保存为 v3')
    await page.locator('.writer button').first().click()
    await page.locator('.modal select').selectOption('2')
    await click('保存为 v4')
    for (const el of await page.locator('.chip.chosen').all())
      if (!(await el.innerText()).includes('Local Writer')) await el.click()
    const writer = page.locator('.chip').filter({ hasText: 'Local Writer' })
    if (!(await writer.getAttribute('class')).includes('chosen')) await writer.click()
    await page.locator('.writer textarea').fill('Improve the welcome message')
    await shot('compose')
    await click('启动')
    await page.locator('.line.plus').first().click()
    assert.match(await page.locator('.follow textarea').inputValue(), /Hello team/)
    await shot('feedback')
    assert.ok(await button('应用改动').isDisabled())
    await click('运行验证')
    await page.locator('.candidate .passed').waitFor()
    await click('应用改动')
    await click('确认应用')
    await page.getByText('已暂存到原仓库').waitFor()
    assert.equal(await readFile(join(project, 'greeting.txt'), 'utf8'), 'Hello team!\n')
    assert.deepEqual(errors, [])
    console.log('Desktop smoke passed')
  } catch (e) {
    console.error((await page.locator('body').innerText()).slice(-1800), errors)
    await shot('failure')
    throw e
  }
} finally {
  await app.close()
  await rm(dir, { force: true, recursive: true })
}
