// Headless desktop Maker with its real controls and in-memory open/save.
import assert from 'node:assert/strict'
import { once, EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { example } from '../../../desktop/examples.js'
import { inspect } from '../../../desktop/inspect.js'
import { newProject } from '../model.js'
import { createBlank } from '../entity-library.js'
import { makeLandscape } from '../landscape.js'
import { cellCenter } from '../../engine/grid.js'
import { encodeProject, decodeProject, buildProject } from '../../project/index.js'
import { layerChoices } from './fragment-layers.mjs'
import { edgePage } from './camera-pan.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const root = fileURLToPath(new URL('../../../', import.meta.url))
const file = process.argv.find(arg => arg.startsWith('--screens='))?.slice(10)
const events = new EventEmitter()
let project, holding
const { page, url, close } = await edgePage(chromium, { root, width: 1366, height: 768, dpr: 1 }, {
  inspect: async source => {
    if (holding) { events.emit('check'); await holding }
    return inspect(source)
  }, open: () => project, startupReview: () => null, draftName: () => null,
  saveDraft: value => { events.emit('snapshot', JSON.stringify(value)); return null },
})
page.setDefaultTimeout(10000)
const $ = selector => page.locator(selector)
const chart = $('[data-maker=map-viewport]')
const cell = key => chart.locator('[data-cell="' + key + '"]')
const errors = []
page.on('pageerror', e => errors.push(e.message))
page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + new URL(r.url()).pathname) })
const tick = () => page.evaluate(() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(() => ok()))))
const camera = () => chart.evaluate(n => [n.dataset.left, n.dataset.top, n.dataset.step])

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
  await ready()
  const saved = once(events, 'snapshot', { signal: AbortSignal.timeout(10000) })
  await page.keyboard.press('Control+s')
  const [value] = await saved
  await tick()
  const source = JSON.parse(value)
  assert.deepEqual(inspect(source).errors, [])
  return source
}

const point = (x, y) => ({ x, y })
function room(hex = false) {
  const source = newProject('Зал')
  source.rules.grid = 'both'
  const terrain = Array.from({ length: 10 }, () => Array(14).fill(1))
  const { scene } = source.campaign
  const map = scene.map = { grid: hex ? 'hex' : 'square', terrain, pieces: [], x: 'x', y: 'y' }
  map.pieces.push(createBlank(source, 'Боец', point(2, 2)), createBlank(source, 'Боец', point(2, 3)))
  terrain[2][1] = 0
  terrain[3][3] = 4
  map.landscape = makeLandscape(terrain)
  map.landscape.legend.t.opaque = true
  map.landscape.rows[3] = 'gggt' + 'g'.repeat(10)
  scene.zones = [
    { id: 'mist', label: 'Дымка', cells: [point(0, 3), point(1, 3), point(2, 3)],
      logic: { cost: 2, properties: { сила: 1 } }, visual: { color: '#6633cc', opacity: .4 } },
    { id: 'light', label: 'Свет', hidden: true, logic: { visibility: 'show' }, cells: [point(2, 3)] },
  ]
  return source
}

const press = key => page.keyboard.press(key)
const panel = $('[data-inspector=fragment]')
const copy = $('[data-maker=fragment-copy]')
const key = k => $('[data-fragment="' + k + '"]')
const act = k => $('[data-fragment-action="' + k + '"]')
const shot = name => file && page.screenshot({ path: file + '/fragments-' + name + '.png' })
async function ready() {
  await tick()
  await page.waitForFunction(() => !document.querySelector('[data-maker=map-viewport][aria-busy=true]') &&
    !document.querySelector('[data-maker=inspect]').textContent.includes('…'))
  await tick()
}
async function position(x, y) {
  const box = await chart.boundingBox()
  const [left, top, size] = (await camera()).map(Number)
  const p = cellCenter({ grid: await chart.getAttribute('data-grid') }, { x, y }, size)
  return [box.x + left + p.x, box.y + top + p.y]
}
async function drag(a, b, shift = false, midway) {
  const start = await position(...a), end = await position(...b)
  await page.mouse.move(...start)
  if (shift) await page.keyboard.down('Shift')
  await page.mouse.down()
  await page.mouse.move(...end, { steps: 6 })
  await tick()
  if (midway) await midway()
  await page.mouse.up()
  if (shift) await page.keyboard.up('Shift')
  await ready()
}

async function applyLayers(mode, expected) {
  const modal = $('[data-maker=fragment-' + mode + ']')
  const toggles = modal.locator('[data-transfer-layer]')
  await toggles.first().waitFor()
  if (expected) assert.deepEqual(await toggles.evaluateAll(nodes => nodes.filter(n => n.checked)
    .map(n => n.dataset.transferLayer)), expected)
  assert.ok(await modal.locator('button[type=submit]').isEnabled(), await modal.innerText())
  await press('Control+Enter')
  await modal.waitFor({ state: 'detached' })
  await ready()
}

async function rooms() {
  await open(room())
  const original = await snapshot()
  await drag([1, 2], [3, 3], true)
  await panel.waitFor()
  assert.equal(await panel.locator('input:checked').count(), 6)
  assert.equal(await chart.locator('.mk-selected').count(), 2)
  await shot('box')
  await cell('2,2').click({ modifiers: ['Control'] })
  assert.equal(await chart.locator('.mk-selected').count(), 1)
  assert.equal(await panel.locator('input:checked').count(), 6)
  await drag([1, 2], [6, 2], true)
  await applyLayers('copy', ['pieces', 'zone:mist', 'zone:light', 'landscape', 'walls', 'prices', 'sight'])
  const partial = await snapshot()
  assert.equal(partial.campaign.scene.map.terrain[2][6], 0)
  assert.equal(partial.campaign.scene.map.terrain[3][8], 4)
  assert.equal(partial.campaign.scene.map.landscape.rows[3][8], 't')
  assert.equal(partial.campaign.scene.zones.length, 4)
  assert.deepEqual(partial.campaign.scene.map.pieces, ['empty_0', 'empty_1', 'empty_1-2'])
  assert.deepEqual(partial.campaign.entities['empty_1-2'].fields, point(7, 3))
  await press('Control+z')
  assert.deepEqual(await snapshot(), original)
  await drag([1, 2], [3, 3], true)
  await panel.waitFor()
  await cell('2,2').click({ modifiers: ['Control'] })
  await cell('2,2').click({ modifiers: ['Control'] })
  assert.equal(await chart.locator('.mk-selected').count(), 2)
  await drag([1, 2], [6, 2], false, () => shot('move'))
  await applyLayers('move')
  const moved = await snapshot()
  assert.equal(moved.campaign.scene.map.terrain[2][6], 0)
  assert.equal(moved.campaign.scene.map.terrain[2][1], 1)
  assert.equal(moved.campaign.entities.empty_0.fields.x, 7)
  assert.equal(moved.campaign.entities.empty_1.fields.x, 7)
  await press('Control+z')
  assert.deepEqual(await snapshot(), original)
  await press('Control+y')
  assert.deepEqual(await snapshot(), moved)
  await key('box').click()
  await cell('6,2').click()
  await cell('8,3').click()
  await panel.waitFor()
  await press('Control+c')
  await press('Control+v')
  await page.mouse.move(...await position(13, 9))
  assert.equal(await chart.getAttribute('data-fragment-invalid'), '')
  await press('Escape')
  assert.deepEqual(await snapshot(), moved)
  await press('Control+v')
  await page.mouse.move(...await position(5, 6))
  await tick()
  await shot('preview')
  await press('Enter')
  await applyLayers('copy')
  const pasted = await snapshot()
  assert.equal(pasted.campaign.scene.zones.length, 4)
  assert.equal(pasted.campaign.scene.map.terrain[6][5], 0)
  assert.equal(pasted.campaign.entities['empty_0-2'].fields.y, 6)
  await drag([6, 6], [2, 6], true)
  await applyLayers('copy')
  const second = await snapshot()
  assert.equal(second.campaign.entities['empty_0-3'].fields.x, 2)
  assert.equal(second.campaign.scene.map.pieces.length, 6)
  await press('Delete')
  await $('[data-maker=fragment-delete]').waitFor()
  await press('Escape')
  assert.deepEqual(await snapshot(), second)
  await act('delete').click()
  await $('[data-maker=fragment-delete] button[type=submit]').click()
  const cleared = await snapshot()
  assert.equal(cleared.campaign.scene.map.pieces.length, 4)
  assert.equal(cleared.campaign.entities['empty_0-3'].fields.x, 2)
  await press('Control+z')
  assert.deepEqual(await snapshot(), second)
  assert.equal(buildProject(decodeProject(encodeProject(second))).id, buildProject(second).id)
  console.log('Box, Ctrl-click, overlap, preview, blocked bounds, duplicate, delete, undo, archive OK')
}

async function inventory() {
  const doc = await example('expedition')
  doc.campaign.entities.ira.fields.сила = 4
  await page.setViewportSize({ width: 1024, height: 680 })
  await open(doc, 'en')
  await $('[data-party=ira]').click()
  await press('Home')
  await ready()
  await press('Control+c')
  await press('Control+v')
  await page.mouse.click(...await position(15, 47))
  await copy.waitFor()
  assert.equal(await copy.locator('[data-clone=inventory]').isChecked(), false)
  assert.equal(await copy.locator('[data-clone=state]').isChecked(), false)
  assert.equal(await copy.locator('[data-clone-id=ira]').inputValue(), 'ira-2')
  await copy.locator('[data-clone-id=ira]').fill('ira')
  await press('Control+Enter')
  assert.equal(await copy.locator('[data-clone-id=ira]').getAttribute('aria-invalid'), 'true')
  await copy.locator('[data-clone-id=ira]').fill('hero-copy')
  await shot('copy-default')
  await copy.locator('button[type=submit]').click()
  await copy.waitFor({ state: 'detached' })
  const fresh = await snapshot()
  const freshHeroes = inspect(fresh).entities
  assert.equal(freshHeroes['hero-copy'].fields.сила, 3)
  assert.equal(freshHeroes['hero-copy'].fields.надето, null)
  assert.equal(freshHeroes.ira.fields.сила, 4)
  assert.equal(freshHeroes['sabre-2'], undefined)
  await press('Control+v')
  await page.mouse.click(...await position(17, 47))
  await copy.waitFor()
  const roster = copy.locator('[data-clone=members]')
  assert.ok(!await roster.isChecked() && await roster.isEnabled())
  await copy.locator('[data-clone=inventory]').check()
  assert.ok(await roster.isChecked() && await roster.isDisabled())
  await copy.locator('[data-clone=inventory]').uncheck()
  assert.ok(!await roster.isChecked() && await roster.isEnabled())
  await copy.locator('[data-clone=inventory]').check()
  await copy.locator('[data-clone=state]').check()
  assert.ok(await copy.locator('[data-clone-id=sabre]').isVisible())
  await copy.locator('[data-clone-id=sabre]').fill('ira-2')
  await press('Control+Enter')
  assert.ok(await copy.locator('[aria-invalid=true]').count() >= 2)
  await copy.locator('[data-clone-id=sabre]').fill('spare')
  await copy.locator('[data-clone-id=ira]').focus()
  await shot('gear')
  await press('Control+Enter')
  await copy.waitFor({ state: 'detached' })
  const twin = await snapshot()
  const heroes = inspect(twin).entities
  assert.equal(heroes['ira-2'].fields.сила, 4)
  assert.equal(heroes['ira-2'].fields.надето, 'spare')
  assert.equal(heroes.spare.fields.хозяин, 'ira-2')
  assert.equal(heroes.sabre.fields.хозяин, 'ira')
  assert.deepEqual(twin.campaign.entities.ira, doc.campaign.entities.ira)
  assert.equal(buildProject(decodeProject(encodeProject(twin))).id, buildProject(twin).id)
  await press('Control+z')
  assert.ok(JSON.stringify((await snapshot()).campaign) === JSON.stringify(fresh.campaign))
  console.log('Copy validation, new defaults, different inventory owners, preserved equipment and one undo OK')
}

async function hexbands() {
  await page.setViewportSize({ width: 1366, height: 768 })
  await open(room(true))
  await drag([1, 2], [3, 3], true)
  for (const layer of ['pieces', 'zones', 'landscape', 'sight']) {
    await panel.locator('[data-fragment-layer=' + layer + ']').uncheck()
  }
  assert.equal(await panel.locator(':checked').count(), 2)
  await act('copy').click()
  await key('paste').click()
  await page.mouse.click(...await position(7, 5))
  await applyLayers('copy', ['walls', 'prices'])
  const pasted = await snapshot()
  const map = pasted.campaign.scene.map
  assert.equal(map.terrain[5][7], 0)
  assert.equal(map.terrain[6][10], 4)
  assert.equal(map.terrain[6][9], 1)
  assert.equal(map.pieces.length, 2)
  assert.equal(pasted.campaign.scene.zones.length, 2)
  await press('Escape')
  await cell('2,2').click()
  await cell('2,3').click({ modifiers: ['Control'] })
  await drag([2, 2], [4, 5])
  const moved = await snapshot()
  assert.deepEqual(moved.campaign.entities.empty_0.fields, point(4, 5))
  assert.deepEqual(moved.campaign.entities.empty_1.fields, point(5, 6))
  await press('Control+d')
  await press('ArrowRight')
  assert.equal(await chart.getAttribute('data-fragment'), 'copy')
  await press('Escape')
  assert.deepEqual(await snapshot(), moved)
  await drag([4, 5], [6, 2], true)
  await applyLayers('copy', ['pieces'])
  const clones = await snapshot()
  assert.deepEqual(clones.campaign.entities['empty_0-2'].fields, point(6, 2))
  assert.deepEqual(clones.campaign.entities['empty_1-2'].fields, point(6, 3))
  await shot('group-hex')
  await press('Escape')
  await cell('10,3').click()
  await press('Control+d')
  await press('Escape')
  await $('[data-tool=wall]').click()
  await drag([9, 7], [11, 8], true)
  const terrain = (await snapshot()).campaign.scene.map.terrain
  for (const y of [7, 8]) assert.deepEqual(terrain[y].slice(9, 12), [0, 0, 0])
  console.log('Layer filters, hex neighbourhood, group move, cancel, Shift-drag copies and rectangle brush OK')
}

async function pendingEdit() {
  await open(room())
  const original = await snapshot()
  await drag([1, 2], [3, 3], true)
  let resume
  const started = once(events, 'check', { signal: AbortSignal.timeout(10000) })
  holding = new Promise(done => { resume = done })
  await drag([1, 2], [5, 2])
  const dragTask = press('Control+Enter')
  await started
  await press('Escape')
  holding = null
  resume()
  await dragTask
  assert.deepEqual(await snapshot(), original)
  await act('copy').click()
  await press('Control+v')
  await page.mouse.move(...await position(7, 5))
  await press('ArrowRight')
  await press('ArrowDown')
  await press('Enter')
  await applyLayers('copy')
  const inserted = await snapshot()
  assert.equal(inserted.campaign.scene.map.terrain[6][8], 0)
  assert.deepEqual(inserted.campaign.entities['empty_0-2'].fields, point(9, 6))
  await open(room(true))
  assert.equal(await key('paste').count(), 0)
  await cell('2,2').click()
  const text = $('[data-maker=figure-query]')
  await $('[data-maker=map-catalog] summary').click()
  await text.fill('abcd')
  await press('Home')
  await press('Delete')
  assert.equal(await text.inputValue(), 'bcd')
  await press('Control+a')
  const nativeCopy = await text.evaluate(e => e.dispatchEvent(new KeyboardEvent('keydown', {
    code: 'KeyC', ctrlKey: true, bubbles: true, cancelable: true })))
  assert.equal(nativeCopy, true)
  assert.equal(await key('paste').count(), 0)
  console.log('Late inspection discarded, keyboard paste, new project isolation and editable field shortcuts OK')
}

async function catalogueCopies() {
  const doc = await example('expedition')
  doc.campaign.entities.ira.fields.сила = 4
  await page.setViewportSize({width:1024, height:680})
  await open(doc)
  const base = await snapshot()
  await $('[data-maker=entities]').click()
  await $('[data-entity=ira]').click()
  await $('button[aria-label="Дублировать"]').click()
  const modal = $('[data-maker=entity-copy]')
  const field = name => modal.locator('[data-clone=' + name + ']')
  assert.equal(await field('state').isChecked(), false)
  const next = modal.locator('[data-clone-id=ira]')
  assert.equal(await next.inputValue(), 'ira-2')
  await next.fill('ira')
  await press('Control+Enter')
  assert.equal(await next.getAttribute('aria-invalid'), 'true')
  await next.fill('scout')
  await field('inventory').check()
  assert.equal(await modal.getByLabel('Добавить в состав участников').isDisabled(), true)
  await shot('individual')
  await press('Control+Enter')
  await modal.waitFor({state:'detached'})
  const result = await snapshot()
  const separate = inspect(result).entities
  assert.equal(separate.scout.fields.сила, 3)
  assert.equal(separate['sabre-2'].fields.хозяин, 'scout')
  assert.equal(separate.sabre.fields.хозяин, 'ira')
  assert.ok(result.campaign.scene.participants.includes('scout'))
  await press('Control+z')
  assert.deepEqual(await snapshot(), base)
  await $('[data-maker=entity-library]').click()
  await $('[data-library-tab=entities]').click()
  await $('[data-library-entry=ira]').click()
  await $('[data-maker=use-sample]').click()
  const instance = $('dialog.mk-instance')
  const takeGear = instance.locator('[data-clone=inventory]')
  const useLink = name => instance.locator('[data-initial="' + name + '"] input[type=checkbox]').first()
  assert.ok(!await useLink('вещи').isChecked())
  await takeGear.check()
  assert.ok(await useLink('вещи').isChecked())
  assert.ok(await useLink('надето').isChecked())
  assert.ok(!await useLink('сила').isChecked())
  await takeGear.uncheck()
  assert.ok(!await useLink('вещи').isChecked())
  await takeGear.check()
  const freshId = await instance.locator('[data-clone-id=ira]').inputValue()
  assert.ok(freshId && !Object.hasOwn(base.campaign.entities, freshId))
  await press('Control+Enter')
  await instance.waitFor({state:'detached'})
  const gearOnly = inspect(await snapshot()).entities[freshId].fields
  assert.deepEqual(gearOnly.вещи, ['scope-2', 'sabre-2'])
  assert.equal(gearOnly.надето, 'sabre-2')
  assert.equal(gearOnly.сила, 3)
  await press('Control+z')
  assert.deepEqual(await snapshot(), base)
  await $('[data-maker=entity-library]').click()
  await $('[data-library-tab=entities]').click()
  await $('[data-library-entry=ira]').click()
  await $('[data-maker=use-sample]').click()
  await instance.locator('[data-clone-id=ira]').fill('scout')
  await takeGear.check()
  await useLink('надето').uncheck()
  await takeGear.uncheck()
  await takeGear.check()
  assert.ok(!await useLink('надето').isChecked())
  await useLink('надето').check()
  await instance.locator('[data-clone=state]').check()
  await instance.locator('[data-clone-id=sabre]').fill('sword')
  await shot('instance')
  await press('Control+Enter')
  await instance.waitFor({state:'detached'})
  const copy = await snapshot()
  const inherited = inspect(copy).entities
  assert.equal(inherited.scout.fields.сила, 4)
  assert.equal(inherited.scout.fields.надето, 'sword')
  assert.equal(inherited.sword.fields.хозяин, 'scout')
  assert.deepEqual(copy.campaign.entities.ira, doc.campaign.entities.ira)
  assert.deepEqual(copy.campaign.entities.sabre, doc.campaign.entities.sabre)
  assert.equal(buildProject(decodeProject(encodeProject(copy))).id, buildProject(copy).id)
  console.log('Standalone and catalogue copies, exact ID conflicts, separate owners and edited links OK')
}

try {
  await page.goto(url)
  await layerChoices({ page, open, room, ready, position, drag, snapshot, applyLayers, shot })
  await catalogueCopies()
  await rooms()
  await inventory()
  await hexbands()
  await pendingEdit()
  assert.deepEqual(errors, [])
} catch (error) {
  await shot('problem')
  console.error(errors, (await $('.mk-toast').allTextContents()).slice(-1))
  throw error
} finally {
  await close()
}
