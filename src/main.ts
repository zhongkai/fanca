import { app, BrowserWindow, dialog, ipcMain, session, shell, nativeTheme } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { existsSync } from 'node:fs'
import { Engine } from './core/engine'
import type { Action } from './shared'

app.setName('Fanca')
if (!app.isPackaged && process.env.FANCA_TEST_HOME) app.setPath('userData', process.env.FANCA_TEST_HOME)
if (!app.requestSingleInstanceLock()) app.quit()
else
  void app
    .whenReady()
    .then(launch)
    .catch((err) => {
      dialog.showErrorBox('Fanca', String(err))
      app.quit()
    })

function launch() {
  const html = join(__dirname, 'index.html')
  const mac = process.platform === 'darwin'
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 940,
    minHeight: 640,
    show: false,
    title: 'Fanca',
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#17181b' : '#fcfcfd',
    icon: join(__dirname, 'icon.png'),
    ...(mac ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 19, y: 19 } } : {}),
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
    },
  })
  session.defaultSession.setPermissionRequestHandler((_web, _permission, cb) => cb(false))
  session.defaultSession.setPermissionCheckHandler(() => false)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.once('ready-to-show', () => win.show())
  app.on('second-instance', () => {
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })
  app.on('activate', () => win.show())
  let engine: Engine
  const changed = () => {
    if (!win.isDestroyed()) win.webContents.send('changed')
  }
  engine = new Engine(join(app.getPath('userData'), 'workspace'), changed, app.getVersion())
  const handle = <T>(name: string, fn: (arg: T) => unknown) =>
    ipcMain.handle(name, (event, arg: T) => {
      if (
        event.sender !== win.webContents ||
        event.senderFrame !== win.webContents.mainFrame ||
        event.senderFrame.url !== pathToFileURL(html).href
      )
        throw Error('Unknown sender')
      return fn(arg)
    })
  handle('state', () => engine.state())
  handle('head', (id: string) => engine.head(id))
  handle('patch', (id: string) => engine.patch(id))
  handle('log', (id: string) => engine.log(id))
  handle('act', async (action: Action) => {
    if (action.type === 'open') {
      const picked = await dialog.showOpenDialog(win, {
        title: '打开受信任的本地 Git 仓库',
        properties: ['openDirectory'],
      })
      if (!picked.canceled) return engine.open(picked.filePaths[0])
      return
    }
    if (action.type === 'releases')
      return shell.openExternal('https://github.com/zhongkai/fanca/releases/latest')
    if (action.type === 'reveal') {
      const path = engine.path(action.run)
      if (!existsSync(path)) throw Error('工作目录尚未就绪。')
      shell.showItemInFolder(path)
      return
    }
    return engine.act(action)
  })
  let closing = false
  win.on('close', (e) => {
    if (closing) return
    if (engine.busy()) {
      const choice = dialog.showMessageBoxSync(win, {
        type: 'question',
        message: '仍有任务在执行',
        buttons: ['继续运行', '停止并退出'],
        cancelId: 0,
        defaultId: 0,
      })
      e.preventDefault()
      if (choice === 0) return
      closing = true
      engine.shutdown()
      const timer = setInterval(() => {
        if (!engine.busy()) {
          clearInterval(timer)
          win.close()
        }
      }, 100)
    } else engine.shutdown()
  })
  win.on('closed', () => app.quit())
  void win.loadFile(html)
}
