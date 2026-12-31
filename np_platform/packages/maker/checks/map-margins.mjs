// Desktop Maker, real image decoding and composited pixels, in-memory project and save.
// node --preserve-symlinks packages/maker/checks/map-margins.mjs [--screens=directory]
import assert from 'node:assert/strict'
import { once, EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { inspect } from '../../../desktop/inspect.js'
import { newProject } from '../model.js'
import { createBlank } from '../entity-library.js'
import { gridSize, cellCenter } from '../../engine/grid.js'
import { decodeProject, encodeProject } from '../../project/index.js'
import { edgePage } from './camera-pan.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const root = fileURLToPath(new URL('../../../', import.meta.url))
const screens = process.argv.find(arg => arg.startsWith('--screens='))?.slice(10)
const events = new EventEmitter()
let project
const { page, url, close } = await edgePage(chromium, { root, width: 1366, height: 768, dpr: 1 }, {
  inspect, open: () => project, startupReview: () => null, draftName: () => null,
  saveDraft: value => { events.emit('snapshot', JSON.stringify(value)); return null },
})
page.setDefaultTimeout(10000)
const $ = selector => page.locator(selector)
const chart = $('[data-maker=map-viewport]')
const margin = chart.locator('.mk-map-margin img')
const cell = key => chart.locator('[data-cell="' + key + '"]')
const errors = []
page.on('pageerror', e => errors.push(e.message))
page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + new URL(r.url()).pathname) })
const tick = () => page.evaluate(() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(() => ok()))))
const press = key => page.keyboard.press(key)

const cols = 6, rows = 7
const crop = { x: .2, y: .2, width: .6, height: .6, angle: 0 }
// Rotate the same crop around the centre of an 800 x 600 image. Keep the
// probes independent of the transformation and clipping code under test.
const angle = 18 * Math.PI / 180
const rotated = { ...crop, angle: 18,
  x: .5 - .3 * Math.cos(angle) + .225 * Math.sin(angle),
  y: .5 - .3 * Math.cos(angle) - .4 * Math.sin(angle) }

function room(grid, data, fit) {
  const source = newProject('Поля рисунка')
  source.rules.grid = 'both'
  const { scene } = source.campaign
  const terrain = Array.from({ length: rows }, () => Array(cols).fill(1))
  const map = scene.map = { grid, terrain, pieces: [], x: 'x', y: 'y', fog: { radius: 1 }, background: 'probe' }
  if (fit) map.backgroundFit = fit
  map.pieces.push(createBlank(source, 'Дозор', { x: 2, y: 2 }), createBlank(source, 'Страж', { x: 2, y: 3 }))
  scene.participants = [...map.pieces]
  source.assets = { probe: { name: 'probe.png', mime: 'image/png', data } }
  return source
}

async function pattern() {
  return page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 800
    canvas.height = 600
    const g = canvas.getContext('2d')
    for (const [color, x, y] of [['#fa3014', 0, 0], ['#14faff', 400, 0], ['#fff024', 0, 300], ['#e32fff', 400, 300]]) {
      g.fillStyle = color
      g.fillRect(x, y, 400, 300)
    }
    // A small mark outside the crop reveals a stale translation or scale.
    g.fillStyle = '#30ff24'
    g.fillRect(44, 222, 32, 24)
    // The lower-right probe stays on this translucent patch in all three
    // poses. A second copy behind the playable area would change its RGB.
    g.clearRect(472, 372, 156, 102)
    g.fillStyle = 'rgba(190, 130, 248, .5)'
    g.fillRect(472, 372, 156, 102)
    return canvas.toDataURL('image/png').split(',')[1]
  })
}

async function open(doc) {
  project = doc
  assert.deepEqual(inspect(project).errors, [])
  await page.goto(url)
  await page.waitForSelector('body[data-ready=true]', { state: 'attached' })
  await $('[data-operation=open]').click()
  await chart.waitFor()
  await settled()
  await ready()
}

async function settled() {
  await tick()
  await page.waitForFunction(() => !document.querySelector('[data-maker=map-viewport][aria-busy=true]') &&
    !document.querySelector('[data-maker=inspect]').textContent.includes('…'))
}

async function snapshot() {
  await settled()
  const saved = once(events, 'snapshot', { signal: AbortSignal.timeout(10000) })
  await press('Control+s')
  const [value] = await saved
  await tick()
  assert.deepEqual(inspect(JSON.parse(value)).errors, [])
  return value
}

async function ready() {
  await $('.mk-chart[data-background=ready]').waitFor()
  await tick()
}

async function layer(key, on) {
  await $('[data-maker=map-layers]').click()
  const panel = $('dialog.mk-map-layers')
  const box = panel.locator('[data-map-layer="' + key + '"]')
  await box.setChecked(on)
  assert.equal(await box.isChecked(), on)
  await press('Escape')
  await panel.waitFor({ state: 'detached' })
  await tick()
}

async function frame() {
  const { left, top, step, grid } = await chart.evaluate(n => ({ ...n.dataset }))
  const { width, height } = gridSize({ grid }, cols, rows, +step)
  return { grid, left: +left, top: +top, step: +step, width, height }
}

const position = (f, u, v) => [f.left + u * f.width, f.top + v * f.height]

// The inner bitmap and the outer image can live in different layers.
// Read the pixels of the composited viewport, including the CSS clip.
async function pixels(name, probes) {
  const f = await frame()
  const points = probes.map(([u, v]) => position(f, u, v))
  const path = screens && name ? screens + '/' + name + '.png' : undefined
  const png = await chart.screenshot({ path, scale: 'css' })
  return page.evaluate(async ({ bytes, points }) => {
    const png = Uint8Array.from(atob(bytes), c => c.charCodeAt(0))
    const bitmap = await createImageBitmap(new Blob([png], { type: 'image/png' }))
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const g = canvas.getContext('2d', { willReadFrequently: true })
    g.drawImage(bitmap, 0, 0)
    bitmap.close()
    return points.map(([x, y]) => {
      if (!(x > 0 && x < canvas.width - 1 && y > 0 && y < canvas.height - 1)) throw Error('Probe off screen ' + [x, y])
      return Array.from(g.getImageData(Math.round(x), Math.round(y), 1, 1).data).slice(0, 3)
    })
  }, { bytes: png.toString('base64'), points })
}

const red = [250, 48, 20], cyan = [20, 250, 255], yellow = [255, 240, 36], magenta = [227, 47, 255]
const inside = [[.24, .23], [.76, .23], [.24, .77], [.76, .77]]
const beyond = [[-.43, .65], [1.43, .35]]

// Map the mark's centre (60, 234) relative to (400, 300) in a 480 x 360 crop.
function mark(degrees) {
  const turn = degrees * Math.PI / 180
  const x = -340 * Math.cos(turn) - 66 * Math.sin(turn)
  const y = 340 * Math.sin(turn) - 66 * Math.cos(turn)
  return [.5 + x / 480, .5 + y / 360, [48, 255, 36]]
}

function sides(grid, turned) {
  const points = [
    [-.12, .17, red], [1.12, .17, cyan], [-.12, .83, yellow], [1.12, .83, magenta],
    // These two samples must cross a colour boundary when the crop turns.
    [-.12, .65, turned ? red : yellow], [1.12, .35, turned ? magenta : cyan],
  ]
  if (grid === 'hex') {
    // Inside the rectangle but outside a real hex on an odd and an even row,
    // and in the notch between the two topmost cells.
    points.push([.035, .23, red], [.965, .36, turned ? magenta : cyan], [1 / 6.5, .015, red])
  }
  return points
}

// The gradient behind the board can round by one channel level between frames.
function samePixels(actual, expected) {
  assert.equal(actual.length, expected.length)
  actual.forEach((value, i) => assert.ok(value.every((n, k) => Math.abs(n - expected[i][k]) <= 2),
    'RGB probe ' + i + ': ' + value + ' vs ' + expected[i]))
}

async function dimmed(name, probes) {
  const values = await pixels(name, probes)
  for (const [i, [u, v, color]] of probes.entries()) {
    const actual = values[i]
    const fraction = Math.max(...actual) / Math.max(...color)
    const dim = fraction > .15 && fraction < .8
    const hue = color.every((c, channel) => Math.abs(actual[channel] - fraction * c) < 10)
    assert.ok(dim && hue, [name, u, v, 'expected dimmed', color, 'got', actual].join(' '))
  }
  return values
}

async function reference(grid, data) {
  await open(room(grid, data))
  assert.equal(await margin.count(), 0)
  const inner = await pixels(grid + '-original', inside)
  assert.deepEqual(inner.slice(0, 3), [red, cyan, yellow])
  const outside = [...sides(grid), ...beyond]
  const plain = await pixels(null, outside)
  await layer('image', false)
  samePixels(await pixels(null, outside), plain)
  await layer('image', true)
  await ready()
  return { inner, plain }
}

async function artwork(name, probes, ref, fit) {
  await margin.waitFor()
  assert.equal(await margin.count(), 1)
  assert.equal(await margin.evaluate(e => getComputedStyle(e).pointerEvents), 'none')
  const values = await dimmed(name, [...probes, mark(fit.angle)])
  samePixels(await pixels(null, inside), ref.inner)
  samePixels(await pixels(null, beyond), ref.plain.slice(-2))
  console.log(name, 'left/right RGB', values[0], values[1], 'inside', ref.inner[0], ref.inner[1])
}

async function sight(name, probes, ref) {
  const plain = ref.plain.slice(0, probes.length)
  await layer('image', false)
  assert.equal(await margin.count(), 0)
  assert.equal(await chart.getAttribute('data-background'), null)
  const off = await pixels(name + '-off', [...probes, ...inside])
  samePixels(off.slice(0, probes.length), plain)
  assert.ok(off[probes.length][0] < red[0] / 2)
  await layer('image', true)
  await ready()
  await dimmed(null, probes)
  const vision = page.getByLabel('Обзор от фигуры', { exact: true })
  await vision.selectOption(project.campaign.scene.map.pieces[0])
  await tick()
  const unknown = cell('4,1')
  for (const fog of [true, false]) {
    if (!fog) await layer('fog', false)
    const visible = await pixels(fog ? name + '-sight' : null, [...probes, ...inside])
    samePixels(visible.slice(0, probes.length), plain)
    await layer('image', false)
    samePixels(await pixels(null, [...probes, ...inside]), visible)
    await layer('image', true)
    assert.equal(await chart.getAttribute('data-background'), null)
    assert.equal(await margin.count(), 0)
    assert.equal(await unknown.getAttribute('data-visible'), 'false')
    assert.match(await unknown.getAttribute('aria-label'), /Вне обзора/)
    samePixels(await pixels(null, [...probes, ...inside]), visible)
  }
  await layer('fog', true)
  await vision.selectOption('')
  await ready()
  await dimmed(null, probes)
  samePixels(await pixels(null, inside), ref.inner)
}

async function viewportPoint(f, u, v) {
  const box = await chart.boundingBox()
  const [x, y] = position(f, u, v)
  return [box.x + x, box.y + y]
}

async function drag(from, to, button = 'left', held) {
  await page.mouse.move(...from)
  await page.mouse.down({ button })
  try {
    await page.mouse.move(...to, { steps: 6 })
    if (held) {
      await tick()
      await held()
    }
  } finally { await page.mouse.up({ button }) }
  await tick()
}

async function camera(name, probes) {
  const before = await frame()
  const [x, y] = await viewportPoint(before, -.12, .5)
  // Start the pan in the margin. Bring both initially clipped edges on screen.
  const anchor = mark(rotated.angle)
  await drag([x, y], [x + 36, y + 105], 'middle', () => dimmed(null, [anchor]))
  const down = await frame()
  assert.ok(Math.abs(down.left - before.left - 36) < 1 && Math.abs(down.top - before.top - 105) < 1)
  await dimmed(name + '-pan', [[.24, -.12, red], [.76, -.12, cyan], ...probes.slice(4, 6), anchor])
  await drag([x + 36, y + 105], [x - 36, y - 105], 'middle')
  const up = await frame()
  assert.ok(Math.abs(up.left - before.left + 36) < 1 && Math.abs(up.top - before.top + 105) < 1)
  await dimmed(null, [[.24, 1.12, yellow], [.76, 1.12, magenta], ...probes.slice(4, 6), anchor])
  await press('0')
  await tick()
  assert.deepEqual(await frame(), before)

  await page.mouse.move(...await viewportPoint(before, .5, .5))
  await page.mouse.wheel(0, -95)
  await page.waitForFunction(step => +document.querySelector('[data-maker=map-viewport]').dataset.step > step, before.step)
  await tick()
  // The notch above the first row is off screen after zooming.
  await dimmed(name + '-zoom', [...probes.slice(0, 8), anchor])
  assert.deepEqual(await pixels(null, inside.slice(0, 3)), [red, cyan, yellow])
  await press('0')
  await tick()
  assert.deepEqual(await frame(), before)
}

async function interaction(name, probes, original) {
  const f = await frame()
  const at = async (x, y) => {
    const p = cellCenter(f, { x, y }, f.step)
    return viewportPoint(f, p.x / f.width, p.y / f.height)
  }
  const left = await viewportPoint(f, ...probes[0])
  const right = await viewportPoint(f, ...probes[1])
  const outer = [left, right]
  if (f.grid === 'hex') outer.push(await viewportPoint(f, ...probes[6]))
  assert.equal(await chart.locator('[data-cell]').count(), cols * rows)
  for (const point of outer) {
    await page.mouse.click(...point)
    await page.mouse.click(...point, { button: 'right' })
    assert.equal(await $('dialog[open],[data-maker=cell-menu]').count(), 0)
    assert.equal(await $('.mk-coordinate').innerText(), 'X, Y')
  }
  await cell('0,1').click({ button: 'right' })
  await $('[data-maker=cell-menu]').waitFor()
  await press('Escape')

  await drag(await at(2, 2), left)
  await cell('2,2').click()
  await cell('2,3').click({ modifiers: ['Control'] })
  assert.equal(await chart.locator('.mk-selected').count(), 2)
  await drag(await at(2, 2), right, 'left', async () => {
    assert.equal(await chart.getAttribute('data-fragment'), 'move')
  })
  assert.equal(await chart.getAttribute('data-fragment'), null)
  assert.equal(await $('dialog[open]').count(), 0)
  await press('Escape')
  await $('[data-tool=wall]').click()
  for (const point of outer) await page.mouse.click(...point)
  assert.ok(await $('[data-maker=undo]').isDisabled())
  assert.ok(await snapshot() === original, name + ' off-board clicks and drops must not edit the document')

  // A real brush stroke must still reach a playable cell next to the margin.
  await page.mouse.click(...await at(0, 1))
  const painted = JSON.parse(await snapshot())
  const expected = JSON.parse(original)
  expected.campaign.scene.map.terrain[1][0] = 0
  assert.deepEqual(painted.campaign.scene.map, expected.campaign.scene.map)
  await press('Control+z')
  await $('[data-tool=select]').click()
  const restored = await snapshot()
  assert.ok(restored === original, name + ' undo')
  const reopened = decodeProject(encodeProject(JSON.parse(restored)))
  await open(reopened)
  await dimmed(name + '-reopened', probes)
  const saved = JSON.parse(await snapshot())
  const start = JSON.parse(original)
  assert.deepEqual(saved.campaign, start.campaign)
  assert.ok(saved.assets.probe.data === start.assets.probe.data)
}

try {
  await page.goto(url)
  const data = await pattern()
  for (const grid of ['square', 'hex']) {
    const ref = await reference(grid, data)
    for (const fit of [crop, rotated]) {
      const name = grid + (fit.angle ? '-turned' : '-crop')
      await open(room(grid, data, fit))
      const probes = sides(grid, fit.angle)
      await artwork(name, probes, ref, fit)
      if (!fit.angle) continue
      const original = await snapshot()
      await camera(name, probes)
      await sight(name, probes, ref)
      assert.ok(await snapshot() === original, name + ' camera and layers must stay local')
      await interaction(name, probes, original)
      console.log(grid, 'rotation, pan, zoom, layers, sight, hit testing, brush, undo and archive round trip passed')
    }
  }
  assert.deepEqual(errors, [])
} finally { await close() }
