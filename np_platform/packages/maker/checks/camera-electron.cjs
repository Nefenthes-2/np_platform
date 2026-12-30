// Isolated native Maker renderer for camera-pan.mjs. Only the read-only
// example and inspection calls are exposed through the real desktop preload.
const { app, BrowserWindow, protocol, session } = require('electron')
const { join } = require('node:path')
const { pathToFileURL } = require('node:url')

function fail(error) {
  console.error(error)
  app.exit(1)
}
process.on('uncaughtException', fail)
process.on('unhandledRejection', fail)

const config = JSON.parse(process.env.NP_CAMERA_CHECK)
app.setPath('userData', config.profile)
protocol.registerSchemesAsPrivileged([{
  scheme: 'np', privileges: { standard: true, secure: true, supportFetchAPI: true },
}])
let win
app.whenReady().then(async () => {
  const local = file => import(pathToFileURL(join(config.root, 'desktop', file)).href)
  const { platformPage, makerHome } = await local('protocol.js')
  const { portrait } = await local('files.js')
  const { fixture } = await import('./camera-pan.mjs')
  const api = await fixture(config, portrait)
  protocol.handle('np', platformPage)
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  win = new BrowserWindow({
    show: false, useContentSize: true, width: config.width, height: config.height,
    webPreferences: {
      preload: join(config.root, 'desktop', 'preload.cjs'),
      additionalArguments: ['--np-component=maker', '--np-platform'],
      nodeIntegration: false, sandbox: true, contextIsolation: true, webSecurity: true,
      offscreen: true, backgroundThrottling: false,
    },
  })
  win.removeMenu()
  const web = win.webContents
  // Electron's offscreen target has no display swap chain. Count the
  // completed paints rather than treating JS callbacks as visible frames.
  globalThis.cameraPaints = []
  web.on('paint', () => globalThis.cameraPaints.push(performance.timeOrigin + performance.now()))
  web.setWindowOpenHandler(() => ({ action: 'deny' }))
  web.ipc.handle('np:call', async (event, name, args) => {
    if (event.senderFrame !== web.mainFrame || event.senderFrame.url !== makerHome || !Object.hasOwn(api, name))
      throw Error('Unsupported request')
    return { success: true, value: await api[name](...args) }
  })
  await win.loadURL('about:blank')
})
app.on('window-all-closed', () => app.quit())
