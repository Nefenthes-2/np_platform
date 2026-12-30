import { app, BrowserWindow, WebContentsView } from 'electron'
import { join, dirname } from 'node:path'
import { access } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { platformHome } from './protocol.js'
import { diagnostic } from './diagnostic.js'
import { recentStore } from './recent.js'
import { library } from './catalog.js'

const destinations = {
  runner: ['resume', 'library', 'recent', 'load', 'join', 'room', 'blank', 'open'],
  maker: ['resume', 'recent'],
}

function intent(request) {
  const { target, action, id, online, classic } = request ?? {}
  if (!Object.hasOwn(destinations, target) || !destinations[target].includes(action)) throw Error('Выберите раздел NP.')
  if (action === 'recent' && (typeof id !== 'string' || !id || id.length > 128))
    throw Error('Обновите список недавних.')
  return { target, action, ...(action === 'recent' && { id }), online: online === true, classic: classic === true }
}

// A frame gets only the operations of its own component. The menu underneath
// knows which titles can be resumed, but never sees file paths or live data.
export async function runPlatform({ win, config, protect, askFrame, frameOptions, protectWork, toggleFull, setup, testPath }) {
  const menu = { web: win.webContents, questions: askFrame(win.webContents) }
  protect(win, menu.web, platformHome)
  const recent = recentStore(app.getPath('userData'), { examples: [...library.map(row => row.key), 'guard'] })
  const frames = new Map(), issues = []
  let current = menu, last, opening = false, guide
  // Guides have their own storage partition. Pass only a validated palette
  // name to that window. Detached views must not override the active view.
  function syncTheme() {
    if (guide && !guide.isDestroyed()) guide.webContents.send('np:guide-theme', current.theme ?? 'emerald')
  }
  function followTheme(frame, address) {
    frame.web.ipc.on('np:guide-theme', (event, name) => {
      if (event.senderFrame !== frame.web.mainFrame || event.senderFrame.url !== address ||
          !['emerald', 'night', 'garnet', 'daylight'].includes(name)) return
      frame.theme = name
      if (frame === current) syncTheme()
    })
  }
  followTheme(menu, platformHome)
  function logErrors(web) {
    if (!testPath) return
    web.on('console-message', event => {
      if (event.level === 'error') issues.push(event.sourceId + ' ' + event.lineNumber + ' ' + event.message)
    })
    web.on('render-process-gone', (_event, info) => issues.push('Renderer ' + info.reason))
  }
  logErrors(menu.web)
  function busy() {
    return opening || current.questions.active
  }
  function size() {
    if (!current.view || win.isDestroyed()) return
    const [width, height] = win.getContentSize()
    current.view.setBounds({ x: 0, y: 0, width, height })
  }
  function attach(next, data) {
    if (win.isDestroyed() || next.web.isDestroyed()) throw Error('Окно закрыто.')
    if (current !== next) {
      if (current.view) {
        current.web.setAudioMuted(true)
        win.contentView.removeChildView(current.view)
      }
      current = next
      if (next.view) {
        last = next.name
        win.contentView.addChildView(next.view)
        next.web.setAudioMuted(false)
        size()
      }
    }
    const title = current.name === 'runner' ? 'NP Runner' : current.name === 'maker' ? 'NP Maker' : 'NP Platform'
    win.setTitle(title)
    syncTheme()
    current.web.focus()
    current.web.send('np:show', { ...data, full: win.isFullScreen() })
  }

  async function display(data, valid) {
    if (busy()) throw Error('Сначала завершите открытый диалог.')
    opening = true
    try {
      const component = data.target
      let frame = frames.get(component)
      if (!frame) {
        const view = new WebContentsView({ webPreferences: frameOptions(component, true) })
        const web = view.webContents
        logErrors(web)
        try {
          const binding = await setup(web, component, suite)
          frame = Object.assign(binding, { view, name: component })
          const [width, height] = win.getContentSize()
          view.setBounds({ x: 0, y: 0, width, height })
          followTheme(frame, frame.home)
          await web.loadURL(frame.home)
          frames.set(component, frame)
        } catch (error) {
          if (!web.isDestroyed()) web.close()
          throw error
        }
      }
      if (valid && !valid()) throw Error('Партия изменилась. Выберите правки заново.')
      attach(frame, data)
      return true
    } finally { opening = false }
  }

  function resumeTitles() {
    return { last, game: frames.get('runner')?.game?.table.status().view?.name,
      project: frames.get('maker')?.draftName || undefined }
  }
  const suite = {
    recent,
    review: (source, valid) => display({ target: 'maker', action: 'review', source }, valid),
    navigate(component, action) {
      if (frames.get(component) !== current || busy()) throw Error('Сначала вернитесь к открытому окну.')
      if (action === 'guide') return guides()
      if (action === 'home' || action === 'settings') {
        attach(menu, { menu: true, ...resumeTitles(), settings: action === 'settings' })
        return true
      }
      if (action === 'maker' || action === 'runner') return display({ target: action, action: 'resume', classic: true })
      throw Error('Выберите действие в меню NP.')
    },
  }
  async function guides() {
    if (guide && !guide.isDestroyed()) {
      if (!testPath) guide.show()
      return true
    }
    const root = app.isPackaged ? dirname(process.execPath) : join(app.getAppPath(), 'out')
    const file = join(root, 'guides', 'index.html')
    try { await access(file) }
    catch { throw Error('Рядом с приложением нет сборника. Положите папку guides рядом с NP Platform.exe.') }
    const url = pathToFileURL(file)
    url.searchParams.set('theme', current.theme ?? 'emerald')
    const address = url.href
    const next = new BrowserWindow({
      parent: win, width: 1260, height: 830, minWidth: 700, minHeight: 540,
      show: false, title: 'NP · Руководства', backgroundColor: '#0d1b1c',
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false,
        preload: fileURLToPath(new URL('./guide-preload.cjs', import.meta.url)),
        webSecurity: true, partition: 'persist:np-guides' },
    })
    next.removeMenu()
    next.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    next.webContents.session.setPermissionCheckHandler(() => false)
    next.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    next.webContents.on('will-navigate', event => {
      if (event.url.split('#')[0] !== address) event.preventDefault()
    })
    try {
      await next.loadURL(address)
      guide = next
      syncTheme()
      if (!testPath) next.show()
      return true
    } catch (error) {
      if (!next.isDestroyed()) next.destroy()
      throw error
    }
  }

  const actions = new Map([
    ['state', async () => {
      const [play, edit] = await Promise.all(['play', 'edit'].map(section => recent.list(section)))
      return { play, edit, full: win.isFullScreen(), version: config.version, ...resumeTitles() }
    }],
    ['open', request => {
      const next = intent(request)
      // The menu might still be reading file modification times after returning
      // from an editor. The actual last visible frame wins over a stale title.
      if (next.classic && next.action === 'resume' && last) next.target = last
      return display(next)
    }],
    ['forget', (section, id) => recent.forget(section, id)],
    ['clear', section => recent.clear(section)],
    ['guide', guides],
    ['fullscreen', requested => toggleFull(win, requested)],
    ['quit', () => { win.close() }],
  ])
  menu.web.ipc.handle('np:menu', async (event, name, args) => {
    try {
      if (event.sender !== menu.web || event.senderFrame !== menu.web.mainFrame || event.senderFrame.url !== platformHome ||
        (current !== menu && name !== 'state') || !actions.has(name) || !Array.isArray(args) || args.length > 2)
        throw Error('Запрос отклонён.')
      return { success: true, value: await actions.get(name)(...args) }
    } catch (error) {
      return { success: false, error: diagnostic(error) }
    }
  })
  const finish = protectWork(win, () => current, () => ({
    game: frames.get('runner')?.game, modified: frames.get('maker')?.modified,
  }), busy)
  win.on('resize', size)
  win.on('enter-full-screen', size)
  win.on('leave-full-screen', size)
  win.on('closed', () => {
    for (const { game, web } of frames.values()) {
      game?.close()
      if (!web.isDestroyed()) web.close()
    }
    frames.clear()
  })
  await menu.web.loadURL(platformHome)
  if (testPath) {
    const { smokePlatform } = await import('./smoke-platform.js')
    console.log('NP smoke · ' + testPath)
    try {
      await smokePlatform({ win, menu, frames, current: () => current, guide: () => guide, issues, testPath })
    } finally { finish() }
  } else win.show()
}
