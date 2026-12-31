// Standalone headless check. See ../CAMERA.md. The same driver can measure
// another local checkout without writing to that checkout.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { measure } from './camera-input.mjs'

const checkout = fileURLToPath(new URL('../../../', import.meta.url))
const moduleAt = (root, path) => import(pathToFileURL(join(root, path)).href)

export async function fixture({ root, grid, art, blank, cols = 128, rows = 96, background }, portrait) {
  const { example, emptyProject } = await moduleAt(root, 'desktop/examples.js')
  const { inspect } = await moduleAt(root, 'desktop/inspect.js')
  const source = blank ? emptyProject('plain') : await example('expedition', portrait)
  const { scene } = source.campaign
  if (blank) {
    scene.map = { x: 'x', y: 'y', terrain: Array.from({ length: rows }, () => Array(cols).fill(1)), pieces: [] }
    if (background) {
      source.assets ??= {}
      source.assets.riverArt = (await example('tidegate')).assets.riverArt
      scene.map.background = 'riverArt'
    }
  }
  if (grid !== 'square') {
    source.rules.grid = 'both'
    scene.map.grid = grid
  }
  if (art) {
    source.assets.riverArt = (await example('tidegate')).assets.riverArt
    scene.map.background = 'riverArt'
    scene.zones.push({ id: 'moss', label: 'Мох',
      cells: Array.from({ length: 4096 }, (_, i) => ({ x: 32 + i % 64, y: 16 + Math.floor(i / 64) })),
      visual: { color: '#487040', opacity: 0.48, texture: 'panel' } })
  }
  assert.deepEqual(inspect(source).errors, [])
  return { inspect, open: () => source, example: () => source, startupReview: () => null, draftName: () => null }
}

export async function edgePage(chromium, config, api) {
  const { width, height, dpr, root } = config
  const { platformPage } = await moduleAt(root, 'desktop/protocol.js')
  api ??= await fixture(config, (name, data) => ({ name, data: data.toString('base64'), mime: 'image/png' }))
  const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_PATH || undefined })
  try {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: dpr })
    const page = await context.newPage()
    await page.route('**/*', async route => {
      const url = new URL(route.request().url())
      if (url.origin !== 'https://np.test') return route.abort()
      const res = await platformPage({ url: 'np://desktop' + url.pathname, method: 'GET' })
      await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers),
        body: Buffer.from(await res.arrayBuffer()) })
    })
    await page.exposeFunction('bridge', (key, ...args) => api[key](...args))
    await page.addInitScript(keys => {
      const ignore = () => {}
      window.np = { onShow: ignore, onQuestion: ignore, onFullscreen: ignore, platform: ignore, modified: ignore }
      for (const key of keys) window.np[key] = (...args) => window.bridge(key, ...args)
    }, Object.keys(api))
    return { page, version: browser.version(), url: 'https://np.test/desktop/maker.html', close: () => browser.close() }
  } catch (error) {
    await browser.close()
    throw error
  }
}

async function nativePage(electron, config) {
  const profile = await mkdtemp(join(tmpdir(), 'np-camera-'))
  let app
  async function close() {
    try { await app?.close() }
    finally { await rm(profile, { recursive: true, force: true, maxRetries: 5 }) }
  }
  try {
    app = await electron.launch({
      args: [fileURLToPath(new URL('./camera-electron.cjs', import.meta.url)),
        '--user-data-dir=' + profile, '--force-device-scale-factor=' + config.dpr],
      executablePath: process.env.ELECTRON_PATH || join(checkout, 'node_modules/electron/dist/electron.exe'),
      env: { ...process.env, NP_CAMERA_CHECK: JSON.stringify({ ...config, profile }) },
    })
    const page = await app.firstWindow()
    const version = await app.evaluate(({ BrowserWindow }) => {
      if (BrowserWindow.getAllWindows().some(w => w.isVisible())) throw Error('Expected a hidden window')
      return process.versions.electron
    })
    // At fractional Windows scaling the native frame can round the initial
    // content bounds up. Adjust the still empty window, then measure the real
    // viewport again on the loaded map. Do not silently relax the assertion.
    if (!Number.isInteger(config.dpr)) {
      // Windows rounds both ends of a native rectangle. Try neighboring
      // origins at quarter steps as well as neighboring sizes before load.
      for (let attempt = 0; attempt < 8; attempt++) {
        const [w, h] = await page.evaluate(() => [innerWidth, innerHeight])
        if (w === config.width && h === config.height) break
        const x = 16 + attempt % 4, inset = 1 + Math.floor(attempt / 4)
        const bounds = { x, y: x + 2, width: config.width - inset, height: config.height - inset }
        await app.evaluate(({ BrowserWindow }, rect) => BrowserWindow.getAllWindows()[0].setContentBounds(rect), bounds)
        await settle(page)
      }
    }
    return { page, version, url: 'np://desktop/desktop/maker.html', close,
      paints: () => app.evaluate(() => globalThis.cameraPaints) }
  } catch (error) {
    await close()
    throw error
  }
}

const settle = page => page.evaluate(() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(() => ok()))))

async function openMap(page, url, config) {
  await page.addInitScript(({ language, theme, shape }) => {
    localStorage.setItem('np.runner.language.v1', language)
    localStorage.setItem('np.runner.preferences.v1', JSON.stringify({ theme, shape }))
    const pattern = CanvasRenderingContext2D.prototype.createPattern
    window.textures = 0
    CanvasRenderingContext2D.prototype.createPattern = function (...args) {
      const result = pattern.apply(this, args)
      if (result && this.canvas.classList?.contains('mk-ground')) window.textures++
      return result
    }
  }, config)
  await page.goto(url)
  await page.waitForSelector('body[data-ready=true]', { state: 'attached' })
  if (config.blank) await page.click('[data-operation=open]')
  else {
    await page.click('[data-story=expedition]')
    await page.click('[data-operation=edit]')
  }
  const chart = page.locator('[data-maker=map-viewport]')
  await chart.waitFor()
  await page.waitForFunction(() => !document.querySelector('[data-maker=inspect]').textContent.includes('…'))
  if (!config.blank) await page.click('[data-party=ira]')
  if (config.brush) await page.click('[data-tool=wall]')
  if (config.shape) await page.waitForFunction(shape => document.documentElement.dataset.npShape === shape, config.shape)
  if (config.hide.length) {
    const opener = page.locator('[data-maker=map-layers]')
    await opener.click()
    for (const key of config.hide) await page.locator('[data-map-layer="' + key + '"]').uncheck()
    await page.keyboard.press('Escape')
    await page.locator('.mk-map-layers').waitFor({ state: 'detached' })
    assert.equal(+await opener.getAttribute('data-hidden-count'), config.hide.length)
    await chart.locator('[data-cell][tabindex="0"]').focus()
  }
  await page.keyboard.press('0')
  await settle(page)
  if (config.background) await page.waitForSelector('.mk-chart[data-background=ready]')
  if (config.art) {
    assert.ok(+(await chart.getAttribute('data-step')) >= 6, 'Use a larger window to exercise real textures')
    await page.waitForSelector('.mk-chart[data-background=ready]')
    await page.waitForFunction(() => window.textures > 0)
  }
  await settle(page)
  const screen = await chart.evaluate(node => {
    const { x, y, width, height } = node.getBoundingClientRect()
    const { left, top, grid, step } = node.dataset
    const inspector = document.querySelector('[data-pane=inspector]')
    return { x, y, width, height, grid,
      step: +step, left: +left, top: +top, inspector: !!inspector?.getClientRects().length,
      selected: !!document.querySelector('[data-party=ira][aria-pressed=true]'),
      tool: document.querySelector('[data-tool][aria-pressed=true]')?.dataset.tool, art: node.dataset.background,
      language: document.documentElement.lang, dpr: devicePixelRatio, viewport: [innerWidth, innerHeight] }
  })
  assert.ok(screen.inspector, 'inspector must be open')
  assert.equal(screen.grid, config.grid)
  assert.deepEqual(screen.viewport, [config.width, config.height])
  const { gridSize } = await moduleAt(config.root, 'packages/engine/grid.js')
  const extent = gridSize({ grid: screen.grid }, config.cols, config.rows, screen.step)
  assert.ok(Math.abs(screen.width - 2 * screen.left - extent.width) < 0.1)
  assert.ok(Math.abs(screen.height - 2 * screen.top - extent.height) < 0.1)
  assert.equal(screen.tool, config.brush ? 'wall' : 'select')
  assert.ok(config.blank || screen.selected, 'Ира must stay selected')
  assert.equal(screen.language, config.language)
  assert.ok(Math.abs(screen.dpr - config.dpr) < 0.01)
  if (screen.step < 164) assert.ok(Math.abs(Math.min(screen.left, screen.top) - 25) < 0.1, 'expected fit zoom')
  return { chart, screen }
}

// Outside the timed window, park the keyboard cell behind the clipped edge.
// Releasing must restore an accessible anchor. Arrows and Fit must still work.
async function controls(page, chart, { x, y, dx, dy }, screen, cols) {
  const snapshot = () => chart.evaluate(node => {
    const button = node.querySelector('[data-cell][tabindex="0"]')
    const bounds = node.getBoundingClientRect(), tile = button?.getBoundingClientRect()
    const canvas = node.querySelector('.mk-ground').getBoundingClientRect()
    const hit = document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
    return { cell: button?.dataset.cell, focused: button === document.activeElement, cursor: hit && getComputedStyle(hit).cursor,
      visible: !!tile && tile.right > bounds.left && tile.left < bounds.right &&
        tile.top < bounds.bottom && tile.bottom > bounds.top,
      left: +node.dataset.left, top: +node.dataset.top, x: canvas.x - bounds.x, y: canvas.y - bounds.y }
  })
  const before = await snapshot()
  await page.mouse.down({ button: 'middle' })
  await page.mouse.move(x - dx, y - dy, { steps: 6 })
  await settle(page)
  const held = await snapshot()
  await page.mouse.up({ button: 'middle' })
  await settle(page)
  const after = await snapshot()
  const [col, row] = after.cell.split(',').map(Number)
  await page.keyboard.press(col === cols - 1 ? 'ArrowLeft' : 'ArrowRight')
  const arrow = await snapshot()
  await page.keyboard.press('0')
  await settle(page)
  const fit = await snapshot()
  // Pointer capture must survive leaving the viewport and be released
  // outside as well. A subsequent move must no longer pan the board.
  await page.mouse.move(x, y)
  await page.mouse.down({ button: 'middle' })
  await page.mouse.move(screen.x - 4, screen.y - 4, { steps: 4 })
  await page.mouse.up({ button: 'middle' })
  await settle(page)
  const outside = await snapshot()
  await page.mouse.move(x, y)
  await settle(page)
  const back = await snapshot()
  const released = !await chart.evaluate(n => n.classList.contains('mk-dragging'))
  await page.keyboard.press('0')
  await settle(page)
  const aligned = p => Math.abs(p.x + screen.left - p.left) < 0.1 && Math.abs(p.y + screen.top - p.top) < 0.1
  return { cursor: held.cursor === 'grabbing' && after.cursor === before.cursor,
    held: held.cell === before.cell && held.focused, released: after.visible && after.focused,
    geometry: aligned(held) && aligned(after) && Math.abs(held.x + dx) < 0.1 && Math.abs(held.y + dy) < 0.1,
    outside: released && outside.visible && outside.focused && outside.left === back.left && outside.top === back.top,
    keyboard: arrow.focused && arrow.visible && arrow.cell === [col + (col === cols - 1 ? -1 : 1), row].join(','),
    reset: fit.left === screen.left && fit.top === screen.top,
    clean: await page.locator('#draft-dot').isHidden() }
}

async function run() {
  const string = { type: 'string' }, flag = { type: 'boolean' }
  const { values } = parseArgs({ options: {
    root: string, grid: string, width: string, height: string, dpr: string, language: string, theme: string,
    duration: string, electron: flag, brush: flag, blank: flag, art: flag, space: flag, out: string, shots: string,
    profile: flag, shape: string, hide: string, cols: string, rows: string, background: flag,
  } })
  const { root = checkout, width = 1920, height = 1080, grid = 'square', dpr = 1, duration = 10200,
    language = 'ru', theme = 'emerald', brush = false, art = false, blank = false, space = false } = values
  const shape = values.shape, hide = values.hide?.split(',') ?? []
  assert.ok(!shape || ['square', 'circle', 'hex'].includes(shape))
  assert.ok(hide.every(name => ['image', 'terrain', 'zones', 'grid', 'coordinates', 'labels', 'fog'].includes(name)))
  assert.ok(!art || !hide.some(name => name === 'image' || name === 'zones'), 'The texture test needs both image layers')
  const cols = Number(values.cols ?? 128), rows = Number(values.rows ?? 96)
  const background = !!values.background
  assert.ok(blank || !(values.cols || values.rows || background), 'Only override geometry on a blank board')
  assert.ok([cols, rows].every(n => Number.isInteger(n) && n > 1 && n <= 256))
  const config = { cols, rows, background, root: resolve(root), width: +width, height: +height, dpr: +dpr, grid, language, theme, brush, art, blank,
    shape, hide }
  assert.ok(+duration >= 10000 && +duration <= 120000 && ['square', 'hex'].includes(grid))
  assert.ok(+width >= 1024 && +height >= 680 && +dpr >= 1 && +dpr <= 3)
  assert.ok(!art || (!blank && !brush), 'Background and texture require the normal selection tool')
  const { chromium, _electron } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
  const ui = values.electron ? await nativePage(_electron, config) : await edgePage(chromium, config)
  const { page } = ui
  const errors = []
  page.setDefaultTimeout(20000)
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message) })
  page.on('response', r => {
    if (r.status() < 400) return
    const issue = r.status() + ' ' + new URL(r.url()).pathname
    errors.push(issue)
    console.error(issue)
  })
  page.on('console', e => { if (e.type() === 'error') console.error(e.text().slice(0, 256)) })
  try {
    const { chart, screen } = await openMap(page, ui.url, config)
    const { x, y, width, height, left, top } = screen
    const gesture = { x: Math.round(x + width / 2), y: Math.round(y + height / 2),
      dx: Math.floor((width - 2 * left) * 0.43), dy: Math.floor((height - 2 * top) * 0.43),
      duration: +duration, button: space ? 'left' : 'middle' }
    await page.mouse.move(gesture.x, gesture.y)
    if (values.shots) await page.screenshot({ path: values.shots + '-start.png' })
    if (space) await page.keyboard.down('Space')
    const result = await measure(page, chart, gesture, ui.paints, values.profile)
    if (space) await page.keyboard.up('Space')
    if (values.shots) await page.screenshot({ path: values.shots + '-end.png' })
    const checks = await controls(page, chart, gesture, screen, cols)
    const runtime = values.electron ? 'Electron' :
      await page.evaluate(() => navigator.userAgent.includes('Edg/') ? 'Edge' : 'Chromium')
    const report = { runtime, version: ui.version, example: blank ? 'blank' : 'expedition',
      board: [cols, rows], grid, background, art, brush, space, theme, shape, hide, screen, gesture, ...result, checks, errors }
    const json = JSON.stringify(report)
    if (values.out) await writeFile(values.out, json + '\n')
    console.log(json)
    assert.deepEqual(errors, [])
    assert.ok(result.duration >= 10000 && result.moves > 0)
    assert.ok(result.travel[0] > gesture.dx * 1.8 && result.travel[1] > gesture.dy * 1.8 && result.crossings === 7)
    assert.ok(result.same && !result.dirty && !result.zoomed && !result.dragging, 'selection, stroke or zoom changed')
    assert.ok(result.offset.every(d => Math.abs(d) < 0.01), 'pointer returned but the map did not')
    assert.equal(result.focus.length, 0, 'focus moved while dragging')
    assert.equal(result.mounts + result.removals, 0, 'fitted tiles replaced during a pan')
    assert.ok(Object.values(checks).every(Boolean), 'focus, geometry or keyboard navigation failed')
    assert.equal(result.passes.length, 0, 'full terrain repainted while moving at fit zoom')
    assert.ok(!result.presentation.over50 && !result.raf.over50 && !result.camera.over50 &&
      result.presentation.firstMoveMs <= 50,
      'Frame or camera gap above 50 ms. See the saved timing data.')
  } finally { await ui.close() }
}

if (!process.versions.electron && process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await run()
