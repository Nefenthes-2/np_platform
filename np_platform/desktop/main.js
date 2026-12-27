import { app, BrowserWindow, dialog, ipcMain, protocol, session } from 'electron'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { formatLambda } from '../script.js'
import { readJSON } from '../packages/project/index.js'
import { gameController } from './game.js'
import { pictureStream } from '../packages/runner/src/pictures.js'
import { desktopDialogs, portrait } from './files.js'
import { confirmExit, exitState, questionBridge } from './question-bridge.js'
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

// A local error surface must work without the renderer bridge or np: protocol.
async function startupError(message) {
  const win = new BrowserWindow({
    width: 500, height: 262, minWidth: 340, minHeight: 234, useContentSize: true,
    title: 'NP', show: false, frame: false, backgroundColor: '#0d1b1c',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  })
  win.removeMenu()
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', event => event.preventDefault())
  try {
    await win.loadFile(join(base, 'unavailable.html'), {
      hash: new URLSearchParams({ message: String(message || '').slice(0, 4096) }).toString(),
    })
    return win
  } catch (error) {
    win.destroy()
    throw error
  }
}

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
  const pictures = pictureStream()
  web.on('did-start-loading', pictures.reset)
  const game = gameController({ onChange(status) {
    if (!web.isDestroyed() && !web.isLoading()) web.send('np:status', pictures.frame(status))
  } })
  let modified = false
  let closing = false, deciding = false
  const qa = testing ? await import('./smoke.js') : null
  const questions = questionBridge((id, question) => {
    if (web.isDestroyed() || web.isLoadingMainFrame() || web.isCrashed()) throw Error('Окно закрыто.')
    web.send('np:question', id, question)
  })
  web.on('destroyed', questions.cancel)
  web.on('render-process-gone', questions.cancel)
  web.on('did-start-loading', questions.cancel)
  const dialogs = { ...(qa ? qa.testDialogs(testPath) : desktopDialogs(win)), confirm: questions.confirm }
  const commands = new Map(Object.entries({
    ...documentActions(dialogs, game, portrait), inspect, parse, readJSON, format: formatLambda, tryAction,
    discard: () => dialogs.confirm('Открыть другой проект?', 'Несохранённые изменения в NP Maker будут потеряны.',
      'Открыть', { section: 'NP Maker' }),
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
  ipcMain.on('np:answer', (event, id, accepted) => {
    if (authorized(event)) questions.answer(id, accepted)
  })
  win.on('close', event => {
    if (closing || web.isDestroyed() || web.isCrashed()) return
    const read = () => exitState(game, modified)
    if (!questions.active && !deciding && !read().detail) return
    event.preventDefault()
    if (deciding || questions.active) return
    deciding = true
    confirmExit(read, questions.confirm).then(accepted => {
      if (!accepted || win.isDestroyed()) return
      closing = true
      win.close()
    }).catch(error => console.error(error)).finally(() => { deciding = false })
  })
  win.on('closed', () => game.close())
  if (qa) {
    const issues = []
    web.on('console-message', event => {
      if (event.level === 'error') issues.push(event.message)
    })
    await win.loadURL(home)
    console.log('NP smoke · renderer ' + web.getOSProcessId() + ' · ' + new Date().toISOString())
    await qa.run(win, testPath, issues, startupError)
    // Let the renderer and the private room close via the normal application lifecycle.
    console.log('NP smoke · closing renderer ' + web.getOSProcessId() + ' · ' + new Date().toISOString())
    closing = true
    win.close()
  } else {
    await win.loadURL(home)
    win.show()
  }
}

app.on('window-all-closed', () => app.quit())
start().catch(async error => {
  console.error(error)
  if (testing) writeFileSync(join(testPath, 'result.json'), JSON.stringify({ ok: false, error: String(error.stack || error) }))
  if (!testing) {
    try {
      const notice = await startupError(error.message)
      notice.once('closed', () => app.exit(1))
      notice.show()
      return
    } catch (startupFailure) {
      // Only a missing package or an unusable Chromium renderer can reach this.
      console.error(startupFailure)
      dialog.showErrorBox('Не удалось запустить NP', error.message)
    }
  }
  app.exit(1)
})
