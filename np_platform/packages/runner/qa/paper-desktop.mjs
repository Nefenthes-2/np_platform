// Launch with Node. Validate imports before the isolated, always hidden Electron process.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

function fail(error) {
  console.error('Sketchbook Electron QA', error?.stack || error)
  process.exit(1)
}
process.on('uncaughtException', fail)
process.on('unhandledRejection', fail)

async function modules() {
  const { home, page } = await import('../../../desktop/protocol.js')
  const { gameController } = await import('../../../desktop/game.js')
  const { componentCommands } = await import('../../../desktop/components.js')
  const { documentActions } = await import('../../../desktop/documents.js')
  const { pictureStream } = await import('../src/pictures.js')
  await import('../ui/paper.js')
  return { home, page, gameController, componentCommands, documentActions, pictureStream }
}

async function run({ app, BrowserWindow, protocol }) {
  const { home, page, gameController, componentCommands, documentActions, pictureStream } = await modules()
  const { portrait } = await import('../../../desktop/files.js')
  protocol.handle('np', page)
  const win = new BrowserWindow({ show: false, width: 1024, height: 680, useContentSize: true,
    webPreferences: { nodeIntegration: false, sandbox: true, contextIsolation: true, webSecurity: true,
      offscreen: true, backgroundThrottling: false, additionalArguments: ['--np-component=runner'],
      preload: fileURLToPath(new URL('../../../desktop/preload.cjs', import.meta.url)) } })
  const web = win.webContents, errors = [], sent = []
  web.setWindowOpenHandler(() => ({ action: 'deny' }))
  web.on('will-navigate', e => e.preventDefault())
  web.on('console-message', e => { if (e.level === 'error') errors.push(e.message) })
  const frames = pictureStream()
  const game = gameController({ onChange(status) {
    if (!web.isDestroyed() && !web.isLoading()) web.send('np:status', frames.frame(status))
  } })
  const operations = documentActions({}, game, portrait)
  const commands = componentCommands('runner', operations, game)
  web.ipc.handle('np:call', async (e, name, args) => {
    try {
      assert.ok(e.sender === web && e.senderFrame === web.mainFrame && e.senderFrame.url === home)
      assert.ok(['status', 'example', 'check', 'dispatch'].includes(name) && Array.isArray(args))
      if (name === 'dispatch') sent.push(args[0])
      return { success: true, value: await commands.get(name)(...args) }
    } catch (error) {
      errors.push(error.message)
      return { success: false, error: { message: error.message } }
    }
  })
  const js = code => web.executeJavaScript(code, true)
  const selector = s => 'document.querySelector(' + JSON.stringify(s) + ')'
  async function until(code) {
    const end = Date.now() + 8000
    while (!await js('Boolean(' + code + ')')) {
      assert.deepEqual(errors, [])
      if (Date.now() > end) throw Error('Timed out waiting for ' + code)
      await pause(25)
    }
  }
  async function click(s) {
    await until(selector(s) + '?.getClientRects().length')
    await js(selector(s) + '.click()')
  }
  const canvas = selector('[data-paper=canvas]')
  const count = n => until(canvas + '?.dataset.ready==="true" && ' + canvas +
    '.getAttribute("aria-busy")==="false" && ' + selector('[data-paper=count]') +
    '.textContent.endsWith("· ' + n + '")')
  try {
    await win.loadURL(home)
    await click('[data-story=lighthouse]')
    await click('[data-operation=play]')
    await until(selector('[data-runner=paper]') + '?.getClientRects().length')
    const before = game.table.status().view.revision
    assert.equal(await js(selector('[data-paper=window]') + '===null'), true)
    await click('[data-runner=paper]')
    await count(0)
    await click('[data-paper-page=personal]')
    await count(0)
    const { x, y } = await js('(() => {const r=' + canvas +
      '.getBoundingClientRect();return {x:Math.round(r.left+r.width*.3), y:Math.round(r.top+r.height*.4)}})()')
    web.sendInputEvent({ type: 'mouseDown', button: 'left', x, y, clickCount: 1 })
    web.sendInputEvent({ type: 'mouseMove', x: x + 110, y: y + 26, modifiers: ['leftButtonDown'] })
    web.sendInputEvent({ type: 'mouseUp', button: 'left', x: x + 135, y: y + 35, clickCount: 1 })
    await count(1)
    assert.equal(sent.length, 1)
    assert.equal(sent[0].kind, 'paper')
    assert.equal(sent[0].page, 'personal')
    assert.ok(sent[0].line.points.length >= 4)
    await click('[data-paper=close]')
    await click('[data-runner=paper]')
    await count(0)
    await click('[data-paper-page=personal]')
    await count(1)
    await click('[data-paper=undo]')
    await count(0)
    assert.equal(sent[1].op, 'undo')
    assert.equal(game.table.status().view.revision, before)
    assert.equal(win.isVisible(), false)
    assert.deepEqual(errors, [])
    console.log('Sketchbook Desktop OK: production np: routes, preload, IPC, mouse, private page and undo')
  } finally {
    win.destroy()
    game.close()
  }
  app.exit(0)
}

async function main() {
  if (process.versions.electron) {
    const electron = await import('electron')
    electron.dialog.showErrorBox = (title, message) => fail(Error(title + ' ' + message))
    electron.app.setPath('userData', process.env.NP_PAPER_QA_DIR)
    electron.app.disableHardwareAcceleration()
    electron.app.commandLine.appendSwitch('disable-background-networking')
    electron.app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND')
    electron.protocol.registerSchemesAsPrivileged([{
      scheme: 'np', privileges: { standard: true, secure: true, supportFetchAPI: true },
    }])
    electron.app.whenReady().then(() => run(electron)).catch(fail)
    return
  }
  await modules()
  if (process.argv.includes('--preflight')) return
  const bundled = fileURLToPath(new URL('../../../node_modules/electron/dist/electron.exe', import.meta.url))
  const path = process.platform === 'win32' && existsSync(bundled)
    ? bundled : createRequire(import.meta.url)('electron')
  const root = realpathSync(tmpdir())
  const dir = mkdtempSync(join(root, 'np-paper-desktop-'))
  try {
    const child = spawnSync(path, [fileURLToPath(import.meta.url)], {
      windowsHide: true, stdio: 'inherit', timeout: 35000, env: { ...process.env, NP_PAPER_QA_DIR: dir },
    })
    if (child.error) throw child.error
    process.exitCode = child.status ?? 1
  } finally {
    const target = realpathSync(dir)
    assert.equal(dirname(target), root)
    assert.equal(target, dir)
    assert.match(basename(target), /^np-paper-desktop-[A-Za-z0-9]{6}$/)
    rmSync(target, { recursive: true, force: true, maxRetries: 4 })
  }
}
await main().catch(fail)
