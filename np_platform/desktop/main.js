import { app, BrowserWindow, dialog, ipcMain, protocol, session } from 'electron'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { formatLambda } from '../script.js'
import { readJSON } from '../packages/project/index.js'
import { gameController } from './game.js'
import { desktopDialogs, portrait } from './files.js'
import { documentActions } from './documents.js'
import { diagnostic, inspect, parse } from './inspect.js'
import { tryAction } from './try-action.js'
import { home, page } from './protocol.js'

const testing = process.argv.includes('--smoke')
const base = fileURLToPath(new URL('.', import.meta.url))
const testPath = testing ? mkdtempSync(join(tmpdir(), 'NP-smoke-')) : null
if (testing) {
  app.setPath('userData', testPath)
  app.commandLine.appendSwitch('force-device-scale-factor', '1')
  app.commandLine.appendSwitch('disable-background-timer-throttling')
}
app.setName('NP')
if (process.platform === 'win32') app.setAppUserModelId('NP.Platform.Desktop')
protocol.registerSchemesAsPrivileged([{
  scheme: 'np', privileges: { standard: true, secure: true, supportFetchAPI: true },
}])

async function start() {
  await app.whenReady()
  protocol.handle('np', page)
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  session.defaultSession.setPermissionCheckHandler(() => false)
  const win = new BrowserWindow({
    title: 'NP', width: 1440, height: 900, minWidth: 1024, minHeight: 680,
    icon: join(base, '../examples/art/panel.png'), useContentSize: true,
    show: false, backgroundColor: '#0d1b1c', autoHideMenuBar: true,
    webPreferences: {
      preload: join(base, 'preload.cjs'), nodeIntegration: false, sandbox: true,
      contextIsolation: true, webSecurity: true, webviewTag: false,
      backgroundThrottling: !testing,
    },
  })
  win.removeMenu()
  const web = win.webContents
  web.setWindowOpenHandler(() => ({ action: 'deny' }))
  web.on('will-navigate', event => event.preventDefault())
  const game = gameController({ onChange(status) {
    if (!web.isDestroyed() && !web.isLoading()) web.send('np:status', status)
  } })
  let modified = false
  let closing = false
  const qa = testing ? await import('./smoke.js') : null
  const dialogs = qa ? qa.testDialogs(testPath) : desktopDialogs(win)
  const commands = new Map(Object.entries({
    ...documentActions(dialogs, game, portrait), inspect, parse, readJSON, format: formatLambda, tryAction,
    discard: () => dialogs.confirm('Открыть другой проект?', 'Несохранённые изменения в NP Maker будут потеряны.', 'Открыть'),
  }))
  for (const name of ['status', 'dispatch', 'check', 'host', 'join', 'reconnect', 'sendChat', 'leave'])
    commands.set(name, (...args) => game.table[name](...args))
  const authorized = e => e.sender === web && e.senderFrame === web.mainFrame && e.senderFrame.url === home
  ipcMain.handle('np:call', async (event, name, args) => {
    try {
      if (!authorized(event) || !commands.has(name) || !Array.isArray(args) || args.length > 3)
        throw Error('Запрос отклонён.')
      return { success: true, value: await commands.get(name)(...args) }
    } catch (error) {
      return { success: false, error: diagnostic(error) }
    }
  })
  ipcMain.on('np:modified', (event, flag) => { if (authorized(event)) modified = !!flag })
  win.on('close', event => {
    if (testing || closing) return
    const reasons = []
    if (modified) reasons.push('В редакторе есть несохранённые изменения.')
    if (game.dirty) reasons.push('В партии есть несохранённые действия.')
    if (game.table.status().connection === 'host') reasons.push('Комната ведущего будет закрыта.')
    if (reasons.length && dialog.showMessageBoxSync(win, {
      type: 'question', buttons: ['Вернуться', 'Выйти'], defaultId: 0, cancelId: 0,
      title: 'NP', message: 'Выйти из приложения?', detail: reasons.join('\n'),
    }) !== 1) {
      event.preventDefault()
      return
    }
    closing = true
  })
  win.on('closed', () => game.close())
  if (qa) {
    const issues = []
    web.on('console-message', event => {
      if (event.level === 'error') issues.push(event.message)
    })
    await win.loadURL(home)
    console.log('NP smoke · renderer ' + web.getOSProcessId() + ' · ' + new Date().toISOString())
    await qa.run(win, testPath, issues)
    // Let the renderer and the private room close via the normal application lifecycle.
    console.log('NP smoke · closing renderer ' + web.getOSProcessId() + ' · ' + new Date().toISOString())
    win.close()
  } else {
    await win.loadURL(home)
    win.show()
  }
}

app.on('window-all-closed', () => app.quit())
start().catch(error => {
  console.error(error)
  if (testing) writeFileSync(join(testPath, 'result.json'), JSON.stringify({ ok: false, error: String(error.stack || error) }))
  if (!testing) dialog.showErrorBox('Не удалось запустить NP', error.message)
  app.exit(1)
})
