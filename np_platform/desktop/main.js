import { app, BrowserWindow, dialog, protocol, session, shell } from 'electron'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { componentCommands } from './components.js'
import { desktopDialogs, portrait } from './files.js'
import { confirmExit, exitState, questionBridge } from './question-bridge.js'
import { documentActions } from './documents.js'
import { diagnostic } from './diagnostic.js'
import { home as tableHome, page, makerHome, makerPage, platformPage } from './protocol.js'

// A distributed app has a fixed component, even when passed a foreign
// command-line flag. Development can start either app from the checkout.
const config = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const testing = process.argv.includes('--smoke')
const component = config.npComponent ?? (process.argv.includes('--maker') ? 'maker' :
  process.argv.includes('--runner') || testing && !process.argv.includes('--smoke-platform') ? 'runner' : 'platform')
const author = component === 'maker'
const product = author ? 'NP Maker' : component === 'runner' ? 'NP Runner' : 'NP Platform'
const base = fileURLToPath(new URL('.', import.meta.url))
const testPath = testing ? mkdtempSync(join(tmpdir(), 'NP-smoke-')) : null
if (testing) {
  // A Windows console can close before the hidden test renderer exits.
  // Never show a native error dialog just because its output pipe closed.
  // The actual test result is also written to the isolated profile.
  for (const stream of [process.stdout, process.stderr]) {
    stream?.on('error', error => {
      if (error.code !== 'EPIPE') throw error
    })
  }
  app.setPath('userData', testPath)
  app.commandLine.appendSwitch('force-device-scale-factor', '1')
  app.commandLine.appendSwitch('disable-background-timer-throttling')
}
app.setName(product)
if (!testing) app.setPath('userData', join(app.getPath('appData'), product))
if (process.platform === 'win32') app.setAppUserModelId('NP.Platform.' + component)
protocol.registerSchemesAsPrivileged([{
  scheme: 'np', privileges: { standard: true, secure: true, supportFetchAPI: true },
}])

// A local error surface must work without the renderer bridge or np: protocol.
async function startupError(message) {
  const win = new BrowserWindow({
    width: 500, height: 262, minWidth: 340, minHeight: 234, useContentSize: true,
    title: product, show: false, frame: false, backgroundColor: '#0d1b1c',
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

function toggleFull(win, requested) {
  const full = typeof requested === 'boolean' ? requested : !win.isFullScreen()
  win.setFullScreen(full)
  return full
}

function askFrame(web) {
  const questions = questionBridge((id, question) => {
    if (web.isDestroyed() || web.isLoadingMainFrame() || web.isCrashed()) throw Error('Окно закрыто.')
    web.send('np:question', id, question)
  })
  web.on('destroyed', questions.cancel)
  web.on('render-process-gone', questions.cancel)
  web.on('did-start-loading', questions.cancel)
  web.ipc.on('np:answer', (event, id, accepted) => {
    if (event.sender === web && event.senderFrame === web.mainFrame) questions.answer(id, accepted)
  })
  return questions
}

function frameOptions(component, suite) {
  return {
    preload: join(base, component === 'platform' ? 'platform-preload.cjs' : 'preload.cjs'),
    additionalArguments: ['--np-component=' + component, ...(suite ? ['--np-platform'] : [])],
    nodeIntegration: false, sandbox: true, contextIsolation: true, webSecurity: true,
    webviewTag: false, backgroundThrottling: !testing && !suite,
    ...(testing && suite && { offscreen: true }),
  }
}

function protect(win, web, allowReload) {
  web.setWindowOpenHandler(() => ({ action: 'deny' }))
  const update = full => {
    if (!web.isDestroyed() && !win.isDestroyed()) web.send('np:full', full)
  }
  // The Windows event may precede the update to isFullScreen().
  const entered = () => update(true), left = () => update(false)
  web.on('did-finish-load', () => update(win.isFullScreen()))
  win.on('enter-full-screen', entered)
  win.on('leave-full-screen', left)
  web.once('destroyed', () => {
    win.off('enter-full-screen', entered)
    win.off('leave-full-screen', left)
  })
  web.on('will-navigate', event => {
    if (!allowReload || event.url !== allowReload || web.getURL() !== allowReload) event.preventDefault()
  })
  web.on('before-input-event', (event, input) => {
    if (input.key !== 'F11' || input.meta || input.control || input.alt) return
    event.preventDefault()
    if (input.type === 'keyDown' && !input.isAutoRepeat) toggleFull(win)
  })
}

async function setup(win, web, component, qa, suite) {
  const author = component === 'maker'
  const home = author ? makerHome : tableHome
  protect(win, web, author ? null : home)
  let game
  if (!author) {
    const { gameController } = await import('./game.js')
    const { pictureStream } = await import('../packages/runner/src/pictures.js')
    const pictures = pictureStream()
    web.on('did-start-loading', pictures.reset)
    const storage = { root: app.getPath('userData'), openPath: testing ? null : file => shell.openPath(file) }
    game = gameController({ storage, onChange(status) {
      if (!web.isDestroyed() && !web.isLoading()) web.send('np:status', pictures.frame(status))
    } })
  }
  let modified = false
  const questions = askFrame(web)
  const dialogs = { ...(qa ? qa.testDialogs(testPath) : desktopDialogs(win)), confirm: questions.confirm }
  const operations = documentActions(dialogs, game, portrait, {
    recent: suite?.recent,
    async blankSource(options, currentSource) {
      const { desktopBlank } = await import('./blank-source.js')
      return desktopBlank(options, author ? currentSource : null, {
        dialogs, portrait, root: author ? null : app.getPath('userData'),
      })
    },
  })
  if (author) {
    const { inspect, parse } = await import('./inspect.js')
    const { authorPacks } = await import('./pack-inspector.js')
    const { makePack } = await import('../packages/project/src/make-pack.js')
    const { tryAction } = await import('./try-action.js')
    const { formatLambda } = await import('../script.js')
    const { readJSON } = await import('../packages/project/index.js')
    Object.assign(operations, {
      ...authorPacks(app.getPath('userData'), testing ? null : file => shell.openPath(file)), makePack,
      async startupReview() {
        if (!process.argv.some(arg => arg.startsWith('--np-review='))) return null
        const { readMakerReview } = await import('./maker-review.js')
        return readMakerReview({ root: testing ? testPath : join(app.getPath('appData'), 'NP Runner'), argv: process.argv })
      },
      inspect, parse, readJSON, format: formatLambda, tryAction,
      discard: () => dialogs.confirm('Открыть другой проект?', 'Несохранённые изменения в NP Maker будут потеряны.',
        'Открыть', { section: 'NP Maker' }),
    })
  } else {
    const { materialActions } = await import('./material-dialogs.js')
    operations.exchange = materialActions(game, dialogs, async data => {
      if (suite) {
        const { reviewSource } = await import('./maker-review.js')
        const source = reviewSource(data)
        if (!await dialogs.confirm('Открыть копию в NP Maker?', 'Партия останется открытой. В редакторе появится отдельный черновик с выбранным пакетом.', 'Открыть')) return { ok: false }
        if (!data.valid()) throw Error('Партия изменилась. Выберите правки заново.')
        await suite.review(source, data.valid)
        return { ok: true }
      }
      const { openMakerReview } = await import('./maker-review.js')
      return openMakerReview({
        ...data, root: app.getPath('userData'), version: config.version, exe: process.execPath,
        development: app.isPackaged ? undefined : app.getAppPath(),
        choose: () => dialogs.choose('Укажите NP Maker той же версии', [{ name: 'NP Maker.exe', extensions: ['exe'] }]),
        async launch(executable, args) {
          if (testing) return false
          if (!await dialogs.confirm('Открыть копию в NP Maker?',
            'Будет открыт отдельный черновик с выбранным пакетом. Исполняемый файл\n' + executable, 'Открыть')) return false
          if (!data.valid()) throw Error('Партия изменилась. Выберите правки заново.')
          return new Promise((resolve, reject) => {
            const child = spawn(executable, args, { stdio: 'ignore', windowsHide: true, detached: true })
            child.once('error', () => reject(Error('Не удалось запустить NP Maker. Экспортируйте пакет в файл.')))
            child.once('spawn', () => { child.unref(); resolve(true) })
          })
        },
      })
    })
  }
  const commands = componentCommands(component, operations, game)
  let draftName = ''
  if (suite) {
    if (author) {
      commands.set('recentDocument', operations.recentDocument)
      commands.set('draftName', name => { if (typeof name === 'string') draftName = name.slice(0, 256) })
    } else commands.set('recentGame', operations.recentGame)
    commands.set('platform', action => suite.navigate(component, action))
  }
  commands.set('fullscreen', requested => toggleFull(win, requested))
  const authorized = e => e.sender === web && e.senderFrame === web.mainFrame && e.senderFrame.url === home
  web.ipc.handle('np:call', async (event, name, args) => {
    try {
      if (!authorized(event) || !commands.has(name) || !Array.isArray(args) || args.length > 3)
        throw Error('Запрос отклонён.')
      return { success: true, value: await commands.get(name)(...args) }
    } catch (error) {
      return { success: false, error: diagnostic(error) }
    }
  })
  web.ipc.on('np:modified', (event, flag) => { if (author && authorized(event)) modified = !!flag })
  return { web, home, questions, game, get modified() { return modified }, get draftName() { return draftName } }
}

function protectWork(win, current, work, busy) {
  let closing = false, deciding = false
  win.on('close', event => {
    if (closing) return
    const active = current()
    if (!active || active.web.isDestroyed() || active.web.isCrashed()) return
    const read = () => exitState(work().game, work().modified)
    const game = work().game
    if (!busy() && !deciding && !read().detail && !game?.hasSaveCheck) return
    event.preventDefault()
    if (deciding || busy()) return
    deciding = true
    Promise.resolve(game?.verifySave()).then(() => confirmExit(read, current().questions.confirm)).then(async accepted => {
      if (!accepted || win.isDestroyed()) return
      await work().game?.flush()
      if (win.isDestroyed()) return
      closing = true
      win.close()
    }).catch(error => console.error(error)).finally(() => { deciding = false })
  })
  return () => { closing = true; win.close() }
}

async function start() {
  await app.whenReady()
  protocol.handle('np', component === 'platform' ? platformPage : author ? makerPage : page)
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  session.defaultSession.setPermissionCheckHandler(() => false)
  const win = new BrowserWindow({
    title: product, width: 1440, height: 900, minWidth: 1024, minHeight: 680,
    icon: join(base, '../examples/art/panel.png'), useContentSize: true,
    show: false, backgroundColor: '#0d1b1c', autoHideMenuBar: true,
    webPreferences: frameOptions(component, false),
  })
  win.removeMenu()
  const web = win.webContents
  const qa = testing ? await import('./smoke.js') : null
  if (component === 'platform') {
    const { runPlatform } = await import('./platform-host.js')
    return runPlatform({ win, config, protect, askFrame, frameOptions, protectWork, toggleFull, testPath,
      setup: (web, component, suite) => setup(win, web, component, qa, suite) })
  }
  const frame = await setup(win, web, component, qa)
  const finish = protectWork(win, () => frame, () => frame, () => frame.questions.active)
  win.on('closed', () => frame.game?.close())
  if (qa) {
    const issues = []
    web.on('console-message', event => {
      if (event.level === 'error') issues.push(event.message)
    })
    await win.loadURL(frame.home)
    console.log('NP smoke · renderer ' + web.getOSProcessId() + ' · ' + new Date().toISOString())
    await qa.run(win, testPath, issues, startupError, component)
    // Let the renderer and the private room close via the normal application lifecycle.
    console.log('NP smoke · closing renderer ' + web.getOSProcessId() + ' · ' + new Date().toISOString())
    finish()
  } else {
    await win.loadURL(frame.home)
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
