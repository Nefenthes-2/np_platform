// Headless desktop Maker with its real controls and in-memory open/save.
import assert from 'node:assert/strict'
import { once, EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { blankProject, buildProject, decodeProject, encodeProject } from '../../project/index.js'
import { createBlank } from '../entity-library.js'
import { inspect } from '../../../desktop/inspect.js'
import { edgePage } from './camera-pan.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const root = fileURLToPath(new URL('../../../', import.meta.url))
const file = process.argv.find(arg => arg.startsWith('--screens='))?.slice(10)
const take = name => file && page.screenshot({path: file + '/align-' + name + '.png'})
const events = new EventEmitter()
let project, nextAsset
const { page, url, close } = await edgePage(chromium, { root, width: 1366, height: 768, dpr: 1 }, {
  inspect, pickImage: () => nextAsset, open: () => project, startupReview: () => null, draftName: () => null,
  saveDraft: value => { events.emit('snapshot', JSON.stringify(value)); return null },
})
page.setDefaultTimeout(10000)
const $ = selector => page.locator(selector)
const chart = $('[data-maker=map-viewport]')
const errors = []
page.on('pageerror', e => errors.push(e.message))
page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + new URL(r.url()).pathname) })
const tick = () => page.evaluate(() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(() => ok()))))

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
  await tick()
  const saved = once(events, 'snapshot', { signal: AbortSignal.timeout(10000) })
  await page.keyboard.press('Control+s')
  const [value] = await saved
  await tick()
  const source = JSON.parse(value)
  assert.deepEqual(inspect(source).errors, [])
  return source
}

const align = $('[data-maker=grid-fit]')
const field = key => align.locator('[data-fit="' + key + '"]')
const press = key => page.keyboard.press(key)
async function settings() {
  await page.locator('.mk-map-head button').filter({ hasText: /Сетка|Grid/ }).last().click()
  await $('[data-maker=align-grid]').waitFor()
}
async function fromDisk() {
  await settings()
  await $('dialog.mk-dialog button').filter({hasText: /Выбрать файл|Choose file|Pick file/}).click()
  await $('[data-maker=grid-fit][data-ready=true]').waitFor()
  await tick()
}
async function sample(a, b, repeat) {
  const box = await field('canvas').boundingBox()
  const t = await field('canvas').evaluate(n => ({...n.dataset, width: n.clientWidth, height: n.clientHeight}))
  const local = ([x, y]) => [box.x + (+t.left + x * t.scale) * box.width / t.width,
    box.y + (+t.top + y * t.scale) * box.height / t.height]
  await field('sample').click()
  await page.mouse.move(...local(a))
  await page.mouse.down()
  if (repeat) await page.mouse.up()
  await page.mouse.move(...local(b), { steps: 10 })
  if (repeat) await page.mouse.down()
  await page.mouse.up()
  await tick()
}
function doc(width = 16, height = 16) {
  const source = blankProject(undefined, { width, height })
  const { scene } = source.campaign
  scene.map.pieces.push(createBlank(source, 'Боец', { x: 3, y: 3 }))
  scene.zones = [{ id: 'mist', label: 'Дымка', cells: [{ x: 4, y: 5 }],
    logic: { cost: 2 }, visual: { color: '#6633cc', opacity: .4 } }]
  return source
}
async function data() {
  return align.evaluate(d => Object.fromEntries([...d.querySelectorAll('input[data-fit],select[data-fit]')].map(n =>
    [n.dataset.fit, n.type === 'checkbox' ? n.checked : n.value])))
}

async function artwork() {
  const data = await page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = 750
    c.height = 600
    const g = c.getContext('2d')
    g.fillStyle = '#dbbd91'
    g.fillRect(0, 0, c.width, c.height)
    g.fillStyle = '#744239'
    for (let x = 10; x < c.width; x += 30) g.fillRect(x, 0, 1, c.height)
    for (let y = 8; y < c.height; y += 30) g.fillRect(0, y, c.width, 1)
    return c.toDataURL('image/png').split(',')[1]
  })
  return { name: 'Board.png', mime: 'image/png', data }
}

async function closeParent() {
  await press('Escape')
  await $('[data-maker=align-grid]').waitFor({state: 'detached'})
}
async function submitted() {
  await align.waitFor({state: 'detached'})
  await $('[data-maker=align-grid]').waitFor({state: 'detached'})
  await chart.waitFor()
  await tick()
}
async function launch() {
  await settings()
  await $('[data-maker=align-grid]').click()
  await $('[data-maker=grid-fit][data-ready=true]').waitFor()
  await tick()
}

async function square() {
  await open(doc())
  const original = await snapshot()
  nextAsset = await artwork()
  await fromDisk()
  assert.equal(await $('dialog.mk-fit-parent').isVisible(), false)
  const handle = $('.mk-fit-handle')
  const box = await handle.boundingBox()
  await page.mouse.move(box.x + 19, box.y + 19)
  await page.mouse.down()
  await page.mouse.move(box.x - 214, box.y + 61, {steps: 10})
  await page.mouse.up()
  assert.ok((await handle.boundingBox()).x < box.x - 218)
  await handle.focus()
  await press('ArrowRight')
  assert.ok((await handle.boundingBox()).x > box.x - 216)
  await field('dock').click()
  assert.ok(Math.abs((await handle.boundingBox()).x - box.x) < 1)
  await field('sample').click()
  await press('Escape')
  assert.equal(await field('canvas').getAttribute('data-mode'), 'move')
  await field('refine').uncheck()
  await sample([104, 96], [248, 249])
  assert.equal((await data())['pitch-x'], '28.8')
  await field('refine').check()
  await sample([104, 96], [248, 249], true)
  const measured = await data()
  assert.equal(measured['pitch-x'], '30')
  assert.equal(measured['pitch-y'], '30')
  assert.equal(measured.width, '25')
  assert.equal(measured.height, '20')
  assert.equal(measured.x, '10.5')
  assert.equal(measured.y, '8.5')
  assert.equal(await align.getAttribute('data-updated'), '1')
  await take('test-measured')
  await field('result').click()
  await field('content').click()
  await field('content').click()
  await field('reposition').uncheck()
  await tick()
  assert.equal(await align.getAttribute('data-updated'), '0')
  await field('reposition').check()
  await tick()
  await take('test-result')
  await field('cancel').click()
  await align.waitFor({state:'detached'})
  await closeParent()
  assert.deepEqual(await snapshot(), original)
  await fromDisk()
  await sample([104, 96], [248, 249])
  await field('apply').click()
  await submitted()
  const changed = await snapshot()
  const {map, zones} = changed.campaign.scene
  assert.deepEqual(changed.assets.image1, nextAsset)
  assert.equal(map.terrain.length, 20)
  assert.equal(map.terrain[0].length, 25)
  assert.equal(map.backgroundFit.x, .014)
  assert.equal(changed.campaign.entities.empty_0.fields.x, 5)
  assert.equal(changed.campaign.entities.empty_0.fields.y, 4)
  assert.deepEqual(zones[0].cells, [{x:6, y:6}, {x:7, y:6}])
  await press('Control+z')
  assert.deepEqual(await snapshot(), original)
  await press('Control+y')
  assert.deepEqual(await snapshot(), changed)
  const reopened = decodeProject(encodeProject(changed))
  assert.equal(buildProject(reopened).id, buildProject(changed).id)
  console.log('Movable panel, 5×5 drag, two clicks, snapping, resize preview, cancel, undo and archive OK')
  return reopened
}

async function hex(reopened) {
  await page.setViewportSize({width:1024, height:680})
  await open(reopened, 'en')
  await launch()
  assert.equal(await align.getAttribute('aria-label'), 'Align grid')
  assert.equal((await data()).x, '10.5')
  const canvas = field('canvas')
  const zoom = await canvas.getAttribute('data-scale')
  await page.mouse.move(390, 385)
  await page.mouse.wheel(0, -180)
  await page.waitForFunction(k => +document.querySelector('[data-fit=canvas]').dataset.scale > +k, zoom)
  const before = await canvas.getAttribute('data-left')
  await page.mouse.down({button:'middle'})
  await page.mouse.move(415, 410, {steps: 8})
  await page.mouse.up({button:'middle'})
  await tick()
  assert.ok(Math.abs(+await canvas.getAttribute('data-left') - before - 25) < 1)
  assert.equal((await data()).x, '10.5')
  await page.mouse.down()
  await page.mouse.move(380, 398, {steps: 5})
  await page.mouse.up()
  assert.ok(Number((await data()).x) < 0)
  await field('scale').fill('125')
  assert.equal((await data())['pitch-x'], '37.5')
  const scaled = await data()
  assert.equal(Number(scaled.width), Math.round((750 - Number(scaled.x)) / 37.5))
  await field('reset').click()
  assert.equal((await data()).x, '10.5')
  await field('grid').selectOption('hex')
  await tick()
  assert.ok(!await field('refine').isVisible())
  await sample([117, 103], [237, 191])
  assert.equal((await data())['pitch-x'], '30')
  assert.equal((await data())['pitch-y'], '22')
  assert.equal((await data()).x, '12')
  await field('width').fill('20')
  await field('height').fill('16')
  assert.equal((await data()).auto, false)
  await field('pitch-x').fill('29.25')
  await field('pitch-y').fill('23')
  await field('opacity').fill('22')
  await field('rotate').fill('1.5')
  assert.equal((await data()).angle, '1.5')
  await field('angle').fill('-3')
  assert.equal((await data()).rotate, '-3')
  await field('x').fill('2000')
  await tick()
  assert.equal(await field('apply').isDisabled(), true)
  assert.match(await field('error').innerText(), /outside/)
  await field('x').fill('28.3')
  await field('y').fill('48')
  await canvas.focus()
  await press('Alt+ArrowLeft')
  assert.equal((await data()).x, '28.2')
  await take('test-hex')
  await field('result').click()
  await tick()
  await take('test-hex-result')
  await press('Control+Enter')
  await submitted()
  const changed = await snapshot()
  const {map} = changed.campaign.scene
  assert.equal(map.terrain.length, 16)
  assert.equal(map.terrain[0].length, 20)
  assert.equal(map.grid, 'hex')
  assert.equal(map.backgroundFit.angle, -3)
  assert.equal(map.backgroundFit.x, .0376)
  assert.equal(map.backgroundFit.y, .08)
  assert.equal(changed.rules.grid, 'both')
  assert.equal(buildProject(decodeProject(encodeProject(changed))).id, buildProject(changed).id)
  await launch()
  const previous = await data()
  assert.equal(previous.angle, '-3')
  assert.equal(previous['pitch-x'], '29.25')
  assert.equal(previous['pitch-y'], '23')
  await press('Escape')
  await align.waitFor({state: 'detached'})
  await closeParent()
  await press('Control+z')
  assert.deepEqual(await snapshot(), reopened)
  console.log('Smaller EN window, pan, zoom, exact offsets and pitches, hex conversion, rotation and reopening OK')
}

async function movePrices() {
  const source = blankProject(undefined, { width: 2, height: 2 })
  const matrix = { type: 'List<List<Number>>' }
  source.rules.types.Board = { fields: { price: matrix, other: matrix, depth: matrix } }
  const input = { price: [[1, 0], [1, 3]], other: [[2, 2], [2, 2]], depth: [[0, 7], [8, 1]] }
  source.campaign.entities.floor = { type: 'Board', fields: input }
  source.campaign.scene.map.terrain = { id: 'floor', field: 'price' }
  await open(source)
  await settings()
  const parent = $('dialog.mk-dialog[open]')
  const selector = parent.getByLabel('Источник цен', { exact: true })
  const change = await selector.locator('option').filter({ hasText: 'other' }).getAttribute('value')
  await selector.selectOption(change)
  await parent.getByLabel('Перенести текущие цены в выбранную сетку').check()
  await parent.getByLabel('Ширина', { exact: true }).fill('4')
  await parent.getByLabel('Высота', { exact: true }).fill('4')
  await parent.locator('[data-maker=map-resize-numbers]').waitFor()
  await parent.locator('button[type=submit]').click()
  await submitted()
  const target = await snapshot()
  const { price, other, depth } = target.campaign.entities.floor.fields
  assert.deepEqual(target.campaign.scene.map.terrain, { id: 'floor', field: 'other' })
  assert.deepEqual(price, input.price)
  assert.deepEqual(other[0], [1, 1, 0, 0])
  assert.deepEqual(other[3], [1, 1, 3, 3])
  assert.deepEqual(depth[0], [0, 0, 7, 7])
  await press('Control+z')
  assert.deepEqual((await snapshot()).campaign.entities.floor.fields, input)
  console.log('Switching the price field while resizing preserves walls and independent rule layers OK')
}

async function plain() {
  await open(doc(9, 8))
  const old = await snapshot()
  await launch()
  assert.equal(await field('sample').count(), 0)
  await field('width').fill('900')
  await field('height').fill('900')
  await tick()
  assert.ok(await field('apply').isDisabled())
  await field('width').fill('3')
  await field('height').fill('3')
  await tick()
  await field('reposition').uncheck()
  await tick()
  assert.match(await field('error').innerText(), /кра/)
  await field('reposition').check()
  await tick()
  assert.ok(await field('apply').isEnabled())
  await field('apply').click()
  await submitted()
  const smaller = await snapshot()
  assert.equal(smaller.campaign.entities.empty_0.fields.x, 1)
  assert.equal(smaller.campaign.entities.empty_0.fields.y, 1)
  assert.equal(smaller.campaign.scene.map.terrain.length, 3)
  assert.ok(!smaller.campaign.scene.map.backgroundFit)
  assert.ok(smaller.campaign.scene.zones[0].cells.length >= 1)
  await press('Control+z')
  assert.deepEqual(await snapshot(), old)
  await settings()
  const parent = $('dialog.mk-dialog[open]')
  await parent.getByLabel('Ширина', { exact: true }).fill('27')
  await parent.locator('.mk-fit-preview').waitFor()
  await $('[data-maker=map-reposition]').uncheck()
  await take('test-parent')
  await $('[data-maker=align-grid]').click()
  await tick()
  assert.ok(!await field('reposition').isChecked())
  await press('Escape')
  await align.waitFor({state:'detached'})
  await parent.locator('button[type=submit]').click()
  await submitted()
  const larger = await snapshot()
  assert.equal(larger.campaign.scene.map.terrain[0].length, 27)
  assert.deepEqual(old.campaign.entities, larger.campaign.entities)
  assert.deepEqual(old.campaign.scene.zones, larger.campaign.scene.zones)
  console.log('Resizing without artwork, rejected limits, retained zone and upper-left anchoring OK')
}

try {
  await page.goto(url)
  await hex(await square())
  await plain()
  await movePrices()
  assert.deepEqual(errors, [])
} catch (e) {
  console.error(errors, await $('.mk-fit-error,.mk-alert').allTextContents())
  await take('problem')
  throw e
} finally { await close() }
