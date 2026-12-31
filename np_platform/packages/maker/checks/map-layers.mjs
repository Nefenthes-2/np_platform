// Headless desktop Maker with its real controls and in-memory open/save.
import assert from 'node:assert/strict'
import { once, EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { example, emptyProject } from '../../../desktop/examples.js'
import { inspect } from '../../../desktop/inspect.js'
import { edgePage } from './camera-pan.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const root = fileURLToPath(new URL('../../../', import.meta.url))
const portrait = (name, data) => ({ name, data: data.toString('base64'), mime: 'image/png' })
const events = new EventEmitter()
let project
const { page, url, close } = await edgePage(chromium, { root, width: 1366, height: 768, dpr: 1 }, {
  inspect, open: () => project, startupReview: () => null, draftName: () => null,
  saveDraft: value => { events.emit('snapshot', JSON.stringify(value)); return null },
})
page.setDefaultTimeout(10000)
const $ = selector => page.locator(selector)
const trigger = $('[data-maker=map-layers]')
const panel = $('dialog.mk-map-layers')
const check = key => panel.locator('[data-map-layer="' + key + '"]')
const chart = $('[data-maker=map-viewport]')
const cell = key => chart.locator('[data-cell="' + key + '"]')
const errors = []
page.on('pageerror', e => errors.push(e.message))
page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + new URL(r.url()).pathname) })
const tick = () => page.evaluate(() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(() => ok()))))
const layers = () => page.evaluate(() => JSON.parse(localStorage.getItem('np.maker.mapLayers.v1')))
const camera = () => chart.evaluate(n => [n.dataset.left, n.dataset.top, n.dataset.step])
const storage = 'np.runner.preferences.v1'

async function open(doc, language = 'ru') {
  project = doc
  assert.deepEqual(inspect(project).errors, [])
  await page.evaluate(locale => localStorage.setItem('np.runner.language.v1', locale), language)
  await page.goto(url)
  await page.waitForSelector('body[data-ready=true]', { state: 'attached' })
  await $('[data-operation=open]').click()
  await chart.waitFor()
  await page.waitForFunction(() => !document.querySelector('[data-maker=inspect]').textContent.includes('…'))
  await tick()
}

async function snapshot() {
  assert.ok(await $('#draft-dot').isHidden())
  const saved = once(events, 'snapshot', { signal: AbortSignal.timeout(10000) })
  await page.keyboard.press('Control+s')
  const [value] = await saved
  await tick()
  return value
}

async function openPanel() {
  await trigger.click()
  await panel.waitFor()
  assert.equal(await check('image').evaluate(n => n === document.activeElement), true)
  assert.equal(await trigger.getAttribute('aria-expanded'), 'true')
  assert.equal(await panel.locator('input[type=checkbox]').count(), 7)
  const overflow = await page.evaluate(() => [...document.querySelectorAll('.mk-map-head,.mk-map-panel,.mk-map-layers')]
    .filter(n => n.scrollWidth > n.clientWidth + 1 || n.getBoundingClientRect().right > innerWidth + 1 ||
      n.getBoundingClientRect().bottom > innerHeight + 1).map(n => n.className))
  assert.deepEqual(overflow, [])
}

async function finish() {
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  assert.equal(await trigger.evaluate(n => document.activeElement === n && n.getAttribute('aria-expanded') === 'false'), true)
  await tick()
}

async function switchLayer(name, on) {
  await check(name).setChecked(on)
  await tick()
  assert.equal(await check(name).isChecked(), on)
  assert.equal(await check(name).evaluate(n => document.activeElement === n), true)
  assert.equal((await layers() ?? []).includes(name), !on)
}

async function ready() {
  await $('.mk-chart[data-background=ready]').waitFor()
  await tick()
}

// Sample the rendered image, not just preference values or CSS class names.
async function pixel(x, y) {
  return chart.evaluate(async (host, point) => {
    const { cellCenter } = await import('/packages/engine/grid.js')
    const canvas = host.querySelector('.mk-ground'), rect = canvas.getBoundingClientRect()
    const { grid, left, top, step } = host.dataset
    const p = cellCenter({ grid }, point, +step), port = host.getBoundingClientRect()
    return [...canvas.getContext('2d').getImageData(
      Math.floor((port.left + +left + p.x - rect.left) * canvas.width / rect.width),
      Math.floor((port.top + +top + p.y - rect.top) * canvas.height / rect.height), 1, 1).data]
  }, { x, y })
}

async function raster(canvas = '.mk-ground') {
  return $(canvas).evaluate(c => {
    const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data
    let sum = 0
    for (const byte of data) sum = (Math.imul(sum, 31) + byte) >>> 0
    return sum
  })
}

// The same overlay also contains the antialiased edge of the selected
// hexagon. Sample only the labels outside the fitted board, not the marker.
async function coordinates() {
  return chart.evaluate(host => {
    const layer = host.querySelector('.mk-stroke')
    const margin = Math.floor((+host.dataset.top - 3) * layer.height / host.clientHeight)
    const data = layer.getContext('2d').getImageData(0, 0, layer.width, margin).data
    return data.some((byte, i) => (i & 3) === 3 && byte > 128)
  })
}

// Brightness across the common edge of two grass cells, away from glyphs,
// labels and corners. A fainter grid must cover less of the background.
async function edgeBrightness() {
  return chart.evaluate(async host => {
    const { cellCenter } = await import('/packages/engine/grid.js')
    const canvas = host.querySelector('.mk-ground'), rect = canvas.getBoundingClientRect()
    const { grid, left, top, step } = host.dataset
    const p = cellCenter({ grid }, { x: 0, y: 0 }, +step), port = host.getBoundingClientRect()
    const x = Math.round((port.left + +left + p.x + step / 2 - rect.left) * canvas.width / rect.width)
    const y = Math.round((port.top + +top + p.y - rect.top) * canvas.height / rect.height)
    return [...canvas.getContext('2d').getImageData(x - 2, y - 2, 5, 5).data]
      .reduce((sum, value, i) => sum + (i % 4 === 3 ? 0 : value), 0)
  })
}

async function crossing(grid) {
  const doc = await example('crossing', portrait)
  doc.rules.grid = 'both'
  const { scene, ui } = doc.campaign
  scene.map.grid = grid
  scene.map.fog = { radius: 1 }
  scene.hidden = ['lev']
  ui.entities.ira.label = 'Рельеф'
  ui.entities.lev.label = 'Сетка'
  ui.entities.goblin.label = 'Дальний пост'
  doc.assets.riverArt = (await example('tidegate')).assets.riverArt
  scene.map.background = 'riverArt'
  scene.zones.push(
    { id: 'mist', label: 'Дальняя дымка', cells: [{ x: 6, y: 2 }],
      visual: { color: '#cb0000', opacity: 1 } },
    { id: 'close', label: 'Слои карты', cells: [{ x: 2, y: 2 }],
      visual: { color: '#fc118a', opacity: 1 } },
    { id: 'shade', label: 'Секрет', hidden: true, cells: [{ x: 2, y: 2 }],
      visual: { color: '#0000ff', opacity: .8 } },
    { id: 'bank', label: 'Берег', cells: [{ x: 0, y: 2 }],
      visual: { color: '#3afc00', opacity: 1, texture: 'riverArt' } })
  return doc
}

async function visual(grid, language) {
  const en = language === 'en'
  await open(await crossing(grid), language)
  await ready()
  const original = await snapshot()
  await page.keyboard.press('0')
  await tick()
  const cameraStart = await camera()
  assert.equal(await cell('1,2').locator('.mk-tile-name').innerText(), 'Рельеф')
  assert.equal(await cell('1,3').locator('.mk-tile-name').innerText(), 'Сетка')
  const mixed = await pixel(2, 2)
  // The author sees a translucent blue layer over the opaque pink tile.
  assert.ok(mixed[0] > 140 && mixed[0] < 190 && mixed[1] < 20 && mixed[2] > 160)
  await openPanel()
  assert.equal(await panel.locator('h2').innerText(), en ? 'Map layers' : 'Слои карты')
  assert.equal(await check('terrain').evaluate(n => n.parentElement.innerText.trim()), en ? 'Terrain' : 'Рельеф')
  await switchLayer('zones', false)
  await ready()
  assert.notDeepEqual(await pixel(2, 2), mixed)
  assert.match(await cell('2,2').getAttribute('aria-label'), /Слои карты/)
  await switchLayer('image', false)
  assert.equal(await chart.getAttribute('data-background'), null)
  const slider = panel.locator('[data-grid-opacity]')
  const withGrid = await raster(), dark = await edgeBrightness(), withAxes = await coordinates()
  assert.equal(withAxes, true)
  await switchLayer('coordinates', false)
  const bare = await coordinates()
  assert.notEqual(bare, withAxes)
  assert.ok(Math.abs(await edgeBrightness() - dark) <= 75)
  await slider.fill('37')
  await tick()
  const faint = await raster(), mid = await edgeBrightness()
  assert.notEqual(faint, withGrid)
  assert.equal(await coordinates(), bare)
  assert.equal(await slider.getAttribute('aria-valuetext'), '37%')
  await slider.press('Home')
  await tick()
  const noGrid = await edgeBrightness()
  assert.ok(dark < mid && mid < noGrid)
  await slider.fill('37')
  await tick()
  await switchLayer('grid', false)
  assert.ok(await slider.isDisabled())
  await switchLayer('coordinates', true)
  assert.equal(await coordinates(), withAxes)
  const withNames = await raster()
  // At most one brightness unit per RGB channel across the 5 × 5 sample.
  assert.ok(Math.abs(await edgeBrightness() - noGrid) <= 75)
  assert.ok(await cell('1,2').evaluate(tile => tile.classList.contains('mk-selected')))
  assert.notEqual(withGrid, withNames)
  await switchLayer('labels', false)
  assert.notEqual(withNames, await raster())
  assert.ok(await $('[data-maker=show-unit-cost]').isDisabled())
  const withTerrain = await pixel(2, 2)
  await switchLayer('terrain', false)
  assert.notDeepEqual(await pixel(2, 2), withTerrain)
  assert.deepEqual(await pixel(2, 2), await pixel(3, 0), 'Neutral tile and a wall with labels off')
  assert.equal(await trigger.getAttribute('data-hidden-count'), '5')
  assert.equal(await cell('1,2').locator('.mk-tile-name').innerText(), 'Рельеф')
  assert.deepEqual(await camera(), cameraStart)
  await finish()
  assert.ok(await snapshot() === original)
  await open(project, language)
  await openPanel()
  assert.equal(await panel.locator('input[type=checkbox]:not(:checked)').count(), 5)
  assert.equal(await slider.inputValue(), '37')
  await panel.locator('[data-layers-reset]').click()
  assert.equal(await slider.inputValue(), '100')
  assert.ok(await slider.isEnabled())
  assert.equal(await layers(), null)
  await finish()
  await ready()
  assert.ok(await $('[data-maker=show-unit-cost]').isEnabled())

  const vision = page.getByLabel(en ? 'View as piece' : 'Обзор от фигуры', { exact: true })
  await vision.selectOption('ira')
  await tick()
  const unknown = cell('6,2')
  assert.equal(await chart.getAttribute('data-background'), null)
  assert.equal(await unknown.getAttribute('data-visible'), 'false')
  assert.equal(await unknown.getAttribute('data-layers'), null)
  assert.equal(await cell('1,3').getAttribute('data-visible'), 'true')
  assert.equal(await cell('1,3').locator('.mk-portrait,.mk-secret,.mk-tile-name').count(), 0)
  assert.doesNotMatch(await cell('1,3').getAttribute('aria-label'), /Сетка/)
  // A hidden piece on visible ground must not be exposed by the drop hint.
  const source = await cell('1,2').boundingBox(), target = await cell('1,3').boundingBox()
  await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2)
  await page.mouse.down()
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 6 })
  assert.doesNotMatch(await $('.mk-coordinate').innerText(), /Сетка/)
  await page.mouse.up()
  assert.ok(await $('#draft-dot').isHidden())
  assert.equal(await cell('1,2').locator('.mk-tile-name').innerText(), 'Рельеф')
  // One zone uses the map image as its texture. A sight preview only sees its fallback color.
  assert.deepEqual(await pixel(0, 2), [58, 252, 0, 255])
  assert.deepEqual(await pixel(2, 2), [252, 17, 138, 255])
  assert.deepEqual(JSON.parse(await cell('2,2').getAttribute('data-layers')), ['close'])
  assert.doesNotMatch(await cell('2,2').getAttribute('aria-label'), /Секрет/)
  const fog = await pixel(6, 2)
  assert.deepEqual(fog, await pixel(4, 0))
  await openPanel()
  await switchLayer('fog', false)
  await switchLayer('image', false)
  await switchLayer('image', true)
  await finish()
  assert.equal(await chart.getAttribute('data-background'), null)
  assert.notDeepEqual(await pixel(6, 2), fog)
  assert.deepEqual(await pixel(6, 2), await pixel(4, 0))
  const safe = '6, 2 · ' + (en ? 'Out of sight' : 'Вне обзора')
  assert.equal(await unknown.getAttribute('aria-label'), safe)
  assert.equal(await unknown.getAttribute('data-np-hint'), safe)
  assert.equal(await unknown.innerText(), '')
  await unknown.hover()
  assert.equal(await $('.mk-coordinate').innerText(), safe)
  await unknown.click({ button: 'right' })
  assert.equal(await $('dialog[open]').count(), 0)
  await unknown.dblclick()
  assert.equal(await $('dialog[open]').count(), 0)
  const panelText = await $('.mk-selection').innerText()
  assert.match(panelText, en ? /Out of sight/ : /Вне обзора/)
  assert.doesNotMatch(panelText, /Дальний пост|Дальняя дымка|Цена|Cost|Настил моста|Секрет/)
  assert.equal(await $('.mk-selection [data-maker=cell-actions]').count(), 0)
  await unknown.focus()
  await page.keyboard.press('Shift+F10')
  assert.equal(await $('dialog[open]').count(), 0)
  await page.keyboard.press('Escape')
  await ready()
  assert.equal(await vision.inputValue(), '')
  assert.match(await unknown.getAttribute('aria-label'), /Дальний пост/)
  assert.equal(await unknown.locator('.mk-tile-name').innerText(), 'Дальний пост')
  await unknown.click({ button: 'right' })
  await $('[data-maker=cell-menu]').waitFor()
  await page.keyboard.press('Escape')
  await openPanel()
  await panel.locator('[data-layers-reset]').click()
  await finish()
  assert.ok(await snapshot() === original)
  console.log(grid, language, 'layers, local reload, labels, fog safety, menu and return passed')
}

async function groupAndShape() {
  const doc = await example('expedition', portrait)
  await page.setViewportSize({ width: 1920, height: 1080 })
  await open(doc)
  const before = await snapshot()
  await $('[data-party=ira]').click()
  await $('[data-party=lev]').click({ modifiers: ['Control'] })
  const chosen = () => $('.mk-chart .mk-selected').evaluateAll(nodes => nodes.map(n => n.dataset.cell).sort())
  const group = ['12,47', '12,48']
  assert.deepEqual(await chosen(), group)
  const pos = await camera()
  await openPanel()
  await switchLayer('grid', false)
  await switchLayer('labels', false)
  await finish()
  assert.deepEqual(await chosen(), group)
  assert.deepEqual(await camera(), pos)
  assert.equal(await $('.mk-chart .mk-selected .mk-tile-name:visible').count(), 2)
  const face = cell('12,47').locator('.mk-portrait')
  const box = await cell('12,47').boundingBox()
  const profile = await page.context().newPage()
  await profile.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
  await profile.goto('https://np.test/settings')
  async function change(shape) {
    await profile.evaluate(([key, shape]) => localStorage.setItem(key, JSON.stringify({ shape })), [storage, shape])
    await page.waitForFunction(value => document.documentElement.dataset.npShape === value, shape)
    await tick()
  }
  for (const shape of ['hex', 'circle', 'square']) {
    await change(shape)
    const style = await face.evaluate(n => {
      const css = getComputedStyle(n)
      return [css.clipPath, css.borderRadius, css.borderTopWidth, css.boxShadow]
    })
    assert.equal(style[0].startsWith('polygon('), shape === 'hex')
    assert.equal(style[1], shape === 'circle' ? '50%' : '0px')
    if (shape !== 'circle') assert.deepEqual(style.slice(2), ['0px', 'none'])
    assert.deepEqual(await cell('12,47').boundingBox(), box)
    assert.deepEqual(await chosen(), group)
  }
  await page.keyboard.press('0')
  await tick()
  assert.deepEqual(await pixel(12, 47), [255, 208, 99, 255])
  assert.deepEqual(await pixel(12, 48), [255, 208, 99, 255])
  const square = await raster(), mini = await raster('.mk-minimap')
  await change('hex')
  assert.notEqual(await raster(), square)
  assert.notEqual(await raster('.mk-minimap'), mini)
  await profile.close()
  await page.getByLabel('Обзор от фигуры', { exact: true }).selectOption('ira')
  await page.keyboard.press('0')
  await tick()
  const miniPixels = () => $('.mk-minimap').evaluate(c => [[33, 46], [38, 53]].map(([x, y]) =>
    [...c.getContext('2d').getImageData(Math.floor((x + .5) * c.width / 128),
      Math.floor((y + .5) * c.height / 96), 1, 1).data]))
  const masked = await miniPixels()
  assert.deepEqual(masked[0], masked[1], 'A distant piece must not appear on the miniature')
  assert.deepEqual(await pixel(33, 46), await pixel(38, 53))
  await openPanel()
  await switchLayer('fog', false)
  const plain = await miniPixels()
  assert.deepEqual(plain[0], plain[1])
  assert.notDeepEqual(plain, masked)
  await finish()
  assert.equal(await page.getByLabel('Обзор от фигуры', { exact: true }).inputValue(), 'ira')
  await page.keyboard.press('Escape')
  await tick()
  assert.notDeepEqual(await pixel(33, 46), await pixel(38, 53))
  await openPanel()
  await panel.locator('[data-layers-reset]').click()
  await finish()
  assert.equal(await $('[data-party][aria-pressed=true]').count(), 2)
  assert.ok(await snapshot() === before)
  console.log('Live portrait shape, hitboxes, two selected pieces at both scales, minimap and untouched project passed')
}

async function blank() {
  const doc = emptyProject('plain')
  const terrain = Array.from({ length: 7 }, () => Array(9).fill(1))
  terrain[2][4] = 3
  terrain[3][4] = 0
  doc.campaign.scene.map = { x: 'x', y: 'y', terrain, pieces: [] }
  await page.setViewportSize({ width: 1024, height: 680 })
  await open(doc)
  const before = await snapshot()
  assert.equal(await $('.mk-cost').count(), 2)
  const unit = $('[data-maker=show-unit-cost]')
  await unit.click()
  assert.equal(await $('.mk-cost').count(), 63)
  await trigger.focus()
  await page.keyboard.press('Enter')
  await panel.waitFor()
  await page.keyboard.press('Space')
  assert.equal(await check('image').isChecked(), false)
  const slider = panel.locator('[data-grid-opacity]')
  const standard = await raster(), marks = await coordinates()
  assert.ok(marks)
  await slider.fill('0')
  await tick()
  const undecorated = await raster()
  assert.notEqual(undecorated, standard)
  await switchLayer('grid', false)
  assert.equal(await raster(), undecorated)
  assert.equal(await coordinates(), marks)
  assert.equal(await $('.mk-cost').count(), 63)
  await switchLayer('coordinates', false)
  assert.notEqual(await coordinates(), marks)
  assert.equal(await raster(), undecorated)
  await switchLayer('labels', false)
  assert.equal(await $('.mk-cost').count(), 0)
  assert.ok(await unit.isDisabled())
  await switchLayer('labels', true)
  assert.equal(await $('.mk-cost').count(), 63)
  await panel.locator('[data-layers-reset]').click()
  await page.mouse.click(20, 200)
  await panel.waitFor({ state: 'detached' })
  assert.equal(await $('[data-tool=select]').getAttribute('aria-pressed'), 'true')
  assert.equal(await unit.getAttribute('aria-pressed'), 'true')
  assert.equal(await layers(), null)
  assert.ok(await snapshot() === before)
  console.log('Blank table, unit price, keyboard activation, outside click and local reset passed')
}

try {
  await page.goto(url)
  await visual('square', 'ru')
  await page.setViewportSize({ width: 1024, height: 680 })
  await visual('hex', 'en')
  await groupAndShape()
  await blank()
  assert.deepEqual(errors, [])
} finally { await close() }
