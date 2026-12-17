import { build } from 'esbuild'
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises'
import { Resvg } from '@resvg/resvg-js'
await mkdir('dist', { recursive: true })
const svg = await readFile('assets/mark.svg')
await writeFile('dist/icon.png', new Resvg(svg).render().asPng())
await copyFile('src/index.html', 'dist/index.html')
const shared = {
  bundle: true,
  legalComments: 'eof',
  define: { 'process.env.NODE_ENV': '"production"' },
}
await Promise.all([
  build({
    ...shared,
    entryPoints: ['src/main.ts', 'src/preload.ts'],
    outdir: 'dist',
    outExtension: { '.js': '.cjs' },
    platform: 'node',
    target: 'node22',
    external: ['electron'],
  }),
  build({
    ...shared,
    entryPoints: ['src/ui/index.tsx'],
    outfile: 'dist/ui.js',
    target: 'chrome130',
    minify: true,
  }),
])

const libraries = ['react', 'react-dom', 'scheduler', 'lucide-react', '@agentclientprotocol/sdk', 'zod']
const notices = await Promise.all(
  libraries.map(async (name) => {
    const root = 'node_modules/' + name + '/'
    const info = JSON.parse(await readFile(root + 'package.json', 'utf8'))
    return name + ' ' + info.version + '\n\n' + (await readFile(root + 'LICENSE', 'utf8'))
  }),
)
await writeFile('dist/NOTICE.txt', notices.join('\n\n'))
