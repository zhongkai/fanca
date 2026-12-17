import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Runtime } from '../shared'
import { git } from './git'

export const samples: Runtime[] = ['简洁版', '引导版'].map((name, i) => ({
  id: 'example-' + i,
  name,
  command: 'local',
  args: [],
  driver: 'cli',
}))
export const seed = '把空白页的提示改成中文，告诉用户如何打开第一个项目。'
export async function createSample(path: string) {
  await mkdir(path, { recursive: true })
  await git(path, ['init', '-b', 'main'])
  await writeFile(join(path, 'empty.txt'), 'No project selected.\n')
  await git(path, ['add', 'empty.txt'])
  await git(path, [
    '-c',
    'user.name=Fanca Example',
    '-c',
    'user.email=example@localhost',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-m',
    'Add empty state',
  ])
}
export async function sampleRun(path: string, id: string, write: (s: string) => void) {
  const text =
    id === 'example-0'
      ? '选择项目文件夹，开始工作。'
      : '还没有打开项目。\n点击「打开仓库」，选择一个 Git 项目。'
  await writeFile(join(path, 'empty.txt'), text + '\n')
  write('本地示例 · 已写入 empty.txt\n' + text + '\n')
  const result = (await readFile(join(path, 'empty.txt'), 'utf8')).includes('打开仓库')
  write('检查是否提到「打开仓库」按钮 · ' + (result ? '通过' : '失败') + '\n')
  return result
}
