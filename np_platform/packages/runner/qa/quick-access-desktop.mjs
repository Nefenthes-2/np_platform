// Run with Node. The separate Electron process has no access to a user's session.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

function fail(error) {
  console.error(error?.stack || error)
  process.exit(1)
}

async function desktop({ BrowserWindow, protocol }) {
  const { home, page } = await import('../../../desktop/protocol.js')
  const { componentCommands } = await import('../../../desktop/components.js')
  const { documentActions } = await import('../../../desktop/documents.js')
  const { gameController } = await import('../../../desktop/game.js')
  const { portrait } = await import('../../../desktop/files.js')
  const { pictureStream } = await import('../src/pictures.js')
  protocol.handle('np', page)
  const win = new BrowserWindow({ show: false, width: 1024, height: 680, useContentSize: true,
    webPreferences: { offscreen: true, sandbox: true, webSecurity: true, backgroundThrottling: false,
      contextIsolation: true, nodeIntegration: false, additionalArguments: ['--np-component=runner'],
      preload: fileURLToPath(new URL('../../../desktop/preload.cjs', import.meta.url)) } })
  const web = win.webContents, errors = [], sent = [], stream = pictureStream()
  web.setWindowOpenHandler(() => ({ action: 'deny' }))
  web.on('will-navigate', event => event.preventDefault())
  web.on('console-message', event => { if (event.level === 'error') errors.push(event.message) })
  const game = gameController({ onChange(status) {
    if (!web.isDestroyed() && !web.isLoading()) web.send('np:status', stream.frame(status))
  } })
  const commands = componentCommands('runner', documentActions({}, game, portrait), game)
  web.ipc.handle('np:call', async (event, name, args) => {
    try {
      assert.ok(event.sender === web && event.senderFrame === web.mainFrame && event.senderFrame.url === home)
      assert.ok(['status', 'example', 'check', 'dispatch'].includes(name) && Array.isArray(args))
      if (name === 'dispatch') sent.push(args[0])
      return { success: true, value: await commands.get(name)(...args) }
    } catch (error) {
      errors.push(error.message)
      return { success: false, error: { message: error.message } }
    }
  })
  const read = code => web.executeJavaScript(code, true)
  const node = selector => 'document.querySelector(' + JSON.stringify(selector) + ')'
  async function until(code) {
    const end = Date.now() + 5500
    while (!await read('Boolean(' + code + ')')) {
      assert.deepEqual(errors, [])
      if (Date.now() > end) throw new Error('Timed out waiting for ' + code)
      await wait(25)
    }
  }
  async function click(selector) {
    const element = node(selector)
    await until(element + '?.getClientRects().length && !' + element + '.disabled')
    await read(element + '.click()')
  }
  function key(keyCode, modifiers = []) {
    for (const type of ['keyDown', 'keyUp']) web.sendInputEvent({ type, keyCode, modifiers })
  }
  const dialog = node('dialog.rn-command-search[open]')
  const raw = node('.rn-find-open')
  try {
    await win.loadURL(home)
    await click('[data-story=lighthouse]')
    await click('[data-operation=play]')
    await click('[data-tab=actions]')
    const before = game.table.status().view.revision
    await click('.rn-actions [data-pin="Шаг"]')
    await click('.rn-fav-all')
    assert.equal(await read(raw + '.innerText.split("\\n")[0]'), 'Шаг')
    assert.equal(await read(dialog + '.querySelector("input")===document.activeElement'), true)
    key('Escape')
    await until('!' + dialog)
    await read('localStorage.setItem("np.runner.language.v1","en");' +
      'localStorage.setItem("np.runner.preferences.v1",JSON.stringify({theme:"daylight"}))')
    await win.loadURL(home)
    await click('[data-tab=actions]')
    await until(node('[data-favorite="Шаг"]') + '?.isConnected')
    key('K', ['control'])
    await until(dialog)
    assert.equal(await read(dialog + '.querySelector("h2").textContent'), 'Table search')
    assert.equal(await read('document.documentElement.dataset.npTheme'), 'daylight')
    assert.equal(await read(dialog + '.scrollWidth === ' + dialog + '.clientWidth'), true)
    if (process.env.QUICK_ACCESS_QA) {
      const file = join(process.env.QUICK_ACCESS_QA, 'electron-en.png')
      writeFileSync(file, (await web.capturePage()).toPNG())
    }
    key('Enter')
    await until('!' + dialog)
    await until(node('[data-action="Шаг"][aria-pressed=true]'))
    assert.equal(sent.length, 0)
    await click('[data-cell="1,1"]')
    await click('[data-runner=confirm]')
    await until(node('.rn-game:not([aria-busy=true])'))
    assert.equal(sent.length, 1)
    assert.deepEqual(sent[0].args, { x: 1, y: 1 })
    assert.equal(sent[0].actor, 'ira')
    assert.equal(sent[0].action, 'Шаг')
    const view = game.table.status().view
    assert.equal(view.revision, before + 1)
    assert.equal(view.entities.ira.fields.силы, 2)
    assert.equal(win.isVisible(), false)
    assert.deepEqual(errors, [])
    console.log('Desktop RU/EN · favorites, reload, Ctrl+K, Escape, cost and confirmation OK')
  } finally {
    win.destroy()
    game.close()
  }
}

async function run() {
  if (process.versions.electron) {
    const electron = await import('electron')
    electron.dialog.showErrorBox = (title, message) => fail(new Error(title + ' ' + message))
    electron.app.setPath('userData', process.env.NP_QUICK_ACCESS_PROFILE)
    electron.app.disableHardwareAcceleration()
    electron.app.commandLine.appendSwitch('disable-background-networking')
    electron.app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND')
    electron.protocol.registerSchemesAsPrivileged([{
      scheme: 'np', privileges: { standard: true, secure: true, supportFetchAPI: true },
    }])
    // Resolve the entry module before Electron emits its ready event.
    electron.app.whenReady().then(() => desktop(electron)).then(() => electron.app.exit(0), fail)
    return
  }
  const bundled = fileURLToPath(new URL('../../../node_modules/electron/dist/electron.exe', import.meta.url))
  const executable = existsSync(bundled) ? bundled : createRequire(import.meta.url)('electron')
  const base = process.env.QUICK_ACCESS_QA || tmpdir()
  mkdirSync(base, { recursive: true })
  const root = realpathSync(base)
  const profile = mkdtempSync(join(root, 'np-quick-access-'))
  try {
    const child = spawnSync(executable, [fileURLToPath(import.meta.url)], {
      windowsHide: true, stdio: 'pipe', timeout: 35000, encoding: 'utf8',
      env: { ...process.env, NP_QUICK_ACCESS_PROFILE: profile },
    })
    if (child.error) throw child.error
    if (child.status !== 0) throw new Error(child.stderr || child.stdout || 'Electron failed')
    console.log(child.stdout.trim())
  } finally {
    const target = realpathSync(profile)
    assert.equal(dirname(target), root)
    assert.equal(target, profile)
    assert.match(basename(target), /^np-quick-access-[A-Za-z0-9]{6}$/)
    rmSync(target, { recursive: true, force: true, maxRetries: 4 })
  }
}

process.on('uncaughtException', fail)
process.on('unhandledRejection', fail)
await run().catch(fail)
