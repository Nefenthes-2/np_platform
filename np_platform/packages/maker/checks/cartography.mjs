// Large-map exercise in a real browser. The bridge under test uses the same
// project writer, validation and game session as the desktop application.
import assert from 'node:assert/strict'
import { newProject } from '../model.js'
import { grid } from '../board.js'
import { inspect } from '../../../desktop/inspect.js'
import { example } from '../../../desktop/examples.js'
import { buildProject } from '../../project/index.js'
import { createSession } from '../../engine/index.js'
import { checkMapDrag } from './map-drag.mjs'

function largeMap() {
  const draft = newProject('Перевал', 'pass')
  draft.rules.types.Следопыт = { fields: { x: 0, y: 0, обзор: 6 } }
  draft.campaign.entities = {
    лиса: { type: 'Следопыт', fields: { x: 64, y: 48 } },
    сова: { type: 'Следопыт', fields: { x: 122, y: 91 } },
  }
  const scene = draft.campaign.scene
  scene.participants = ['лиса', 'сова']
  scene.map = { x: 'x', y: 'y', terrain: grid(128, 96), pieces: [...scene.participants] }
  return draft
}

function testView(game, remember) {
  let seq = 0
  function send(command) {
    const { sessionId, revision } = game.view('gm')
    const result = game.dispatch('gm', { actor: 'лиса', sessionId, revision, requestId: ++seq, ...command })
    assert.equal(result.ok, true, result.message || JSON.stringify(command))
    return game.view('guest')
  }
  const player = send({ kind: 'assign', player: 'guest' })
  assert.equal(player.map.fog.rows[48][65], '2', 'edge of the forest is visible')
  assert.equal(player.map.fog.rows[48][66], '0', 'a walkable forest blocks sight')
  assert.equal(player.map.fog.rows[48][62], '2', 'can see across impassable transparent water')
  assert.equal(player.map.fog.rows[48][58], '2', 'radius from the actor')
  assert.equal(player.map.fog.rows[48][57], '0')
  assert.equal(player.map.tiles[91][122], null)
  assert.equal(player.map.landscape.rows[91][122], ' ')
  assert.equal(player.entities.сова, undefined)
  assert.equal(game.view('gm').map.tiles[91][122], 1)
  const moved = send({ kind: 'place', x: 120, y: 90 })
  assert.equal(moved.map.fog.rows[91][122], '2')
  assert.equal(moved.map.fog.rows[48][64], remember ? '1' : '0')
}

export async function checkCartography({ page, $, press, button, field, source, dirty, load, tick,
  submit, viewportCheck, previews, exports, library }) {
  await checkMapDrag({ page, $, source, dirty, load, tick, viewportCheck })
  const view = $('[data-maker="map-viewport"]')
  const prop = name => page.getByLabel(name, { exact: true })
  const tool = key => $('[data-tool="' + key + '"]').click()
  const frame = async () => {
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
    return view.evaluate(n => {
      const { x, y, width, height } = n.getBoundingClientRect()
      return { x, y, width, height, step: +n.dataset.step, left: +n.dataset.left, top: +n.dataset.top }
    })
  }
  const at = (f, x, y) => {
    const px = f.left + (x + .5) * f.step, py = f.top + (y + .5) * f.step
    assert.ok(px > 0 && py > 0 && px < f.width && py < f.height, 'target outside viewport ' + [x, y])
    return [f.x + px, f.y + py]
  }
  async function click(x, y) {
    await page.mouse.click(...at(await frame(), x, y))
    await tick()
  }
  async function drag(from, to, { modifier, button = 'left', steps = 1, beforeUp } = {}) {
    const f = await frame()
    await page.mouse.move(...at(f, ...from))
    if (modifier) await page.keyboard.down(modifier)
    await page.mouse.down({ button })
    await page.mouse.move(...at(f, ...to), { steps })
    if (beforeUp) await beforeUp()
    await page.mouse.up({ button })
    if (modifier) await page.keyboard.up(modifier)
    await tick()
  }
  async function jump(x, y) {
    await button('Перейти к клетке · G').click()
    await field('X').fill(String(x))
    await field('Y').fill(String(y))
    await submit()
    assert.equal(await page.evaluate(() => document.activeElement.dataset.cell), x + ',' + y)
  }
  async function count() {
    return page.evaluate(() => [window.changed, window.inspectCount])
  }
  async function key(shortcut) {
    await page.keyboard.press(shortcut)
    await tick()
  }
  const draft = largeMap()
  assert.deepEqual(inspect(draft).errors, [])
  await page.evaluate(() => {
    const previous = api.inspect
    window.inspectCount = 0
    api.inspect = (...args) => { window.inspectCount++; return previous(...args) }
  })
  await load(draft)
  const before = await count()
  for (const [width, height] of [[1440, 900], [1024, 680]]) {
    await page.setViewportSize({ width, height })
    const f = await frame()
    assert.ok(f.left >= 20 && f.top >= 20 && f.left + 128 * f.step <= f.width - 20 &&
      f.top + 96 * f.step <= f.height - 20, 'fit all corners')
    assert.ok(await view.locator('[data-cell]').count() <= 2)
    await viewportCheck('large-' + width)
  }
  const f = await frame()
  const [px, py] = at(f, 80, 36)
  const old = await view.elementHandle()
  await page.mouse.move(px, py)
  await page.mouse.wheel(0, -235)
  await page.waitForFunction(step => +document.querySelector('.mk-chart').dataset.step > step, f.step)
  const close = await frame()
  const [afterX, afterY] = at(close, 80, 36)
  assert.ok(Math.hypot(afterX - px, afterY - py) < 2, 'zoom at pointer')
  // Check real drag work instead of timing a particular graphics driver.
  await view.evaluate(n => {
    window.terrainPasses = 0
    const g = n.querySelector('.mk-ground').getContext('2d')
    const clear = g.clearRect
    g.clearRect = function (...args) { window.terrainPasses++; return clear.apply(this, args) }
  })
  // Start on empty terrain. The fox at (64,48) now moves with the pointer.
  await drag([63, 48], [71, 50], { steps: 10 })
  assert.ok((await frame()).left > close.left + 20)
  const passes = await view.evaluate(n => {
    const canvas = n.querySelector('.mk-ground')
    delete canvas.getContext('2d').clearRect
    return { count: window.terrainPasses, transform: canvas.style.transform, size: canvas.clientWidth }
  })
  assert.ok(passes.count > 0 && passes.count <= 3, 'short pan reuses terrain, got ' + passes.count)
  assert.equal(passes.transform, '')
  assert.equal(passes.size, close.width)
  assert.ok(await old.evaluate(n => n.isConnected), 'pan and zoom reuse the same viewport')
  await key('0')
  assert.deepEqual(await frame(), f)
  await click(64, 48)
  assert.ok((await frame()).step >= 32)
  await button('Вписать карту').click()
  const mini = await $('.mk-minimap').boundingBox()
  await page.mouse.click(mini.x + mini.width * .92, mini.y + mini.height * .91)
  const nearOwl = await frame()
  assert.ok(nearOwl.step >= 32)
  at(nearOwl, 122, 91)
  await key('Home')
  assert.equal(await page.evaluate(() => document.activeElement.dataset.cell), '64,48')
  await key('m')
  assert.equal(await $('.mk-minimap').count(), 0)
  await key('m')
  assert.equal(await $('.mk-minimap').count(), 1)
  await key('8')
  assert.equal(await page.evaluate(() => document.activeElement.dataset.cell), '64,48')
  assert.equal(await $('[data-tool="land"]').getAttribute('aria-pressed'), 'true')
  await key('Escape')
  assert.equal(await $('[data-tool="select"]').getAttribute('aria-pressed'), 'true')
  assert.equal(await page.evaluate(() => document.activeElement.dataset.cell), '64,48')
  await jump(127, 95)
  await key('Shift+ArrowLeft')
  assert.equal(await page.evaluate(() => document.activeElement.dataset.cell), '117,95')
  await page.keyboard.press('g')
  await field('X').fill('64')
  await field('Y').fill('48')
  await submit()
  await tool('land')
  await prop('Покрытие').selectOption('r')
  for (const gesture of [{ modifier: 'Space' }, { button: 'middle' }, { button: 'right' }]) {
    const start = await frame()
    await drag([64, 48], [66, 49], gesture)
    assert.ok((await frame()).left > start.left + 50)
    await jump(64, 48)
  }
  await drag([59, 45], [69, 45], { steps: 12, beforeUp: () => page.keyboard.press('Escape') })
  await drag([60, 45], [67, 45], { steps: 4, beforeUp: async () => {
    await page.evaluate(() => { document.querySelector('#maker').hidden = true })
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  } })
  await page.evaluate(() => { document.querySelector('#maker').hidden = false })
  await frame()
  assert.deepEqual(await count(), before, 'camera and cancelled strokes have no history and no inspection')
  assert.deepEqual(await source(), draft)
  assert.equal(await dirty(), false)
  console.log('128×96 fits both layouts, wheel anchor, pan, navigator, focus and stroke cancellation passed')

  await prop('Покрытие').selectOption('t')
  await button('Изменить покрытие').click()
  assert.equal(await field('Подпись на клетке').inputValue(), '')
  await submit()
  assert.deepEqual(await source(), draft, 'accepting an unchanged preset must not create a landscape')
  assert.equal(await dirty(), false)
  await prop('Также менять цену').check()
  await prop('Цена покрытия').fill('3')
  await viewportCheck('large-palette')
  await drag([59, 45], [69, 45], { beforeUp: async () => assert.deepEqual(await count(), before) })
  assert.deepEqual(await count(), before.map(n => n + 1), 'one edit and inspection for the entire stroke')
  const map = async () => (await source()).campaign.scene.map
  assert.deepEqual((await map()).terrain[45].slice(59, 70), Array(11).fill(3))
  assert.equal((await map()).landscape.rows[45].slice(59, 70), 't'.repeat(11))
  await key('Control+z')
  assert.deepEqual(await source(), draft)
  await key('Control+y')
  await drag([65, 48], [67, 50], { modifier: 'Shift' })
  assert.equal((await map()).landscape.rows[49].slice(64, 69), 'gtttg')
  await prop('Способ рисования').selectOption('fill')
  await prop('Также менять цену').uncheck()
  await prop('Покрытие').selectOption('s')
  await click(66, 49)
  assert.equal((await map()).landscape.rows[49].slice(64, 69), 'gsssg')
  assert.equal((await map()).terrain[49][66], 3)
  await key('Control+z')
  await prop('Способ рисования').selectOption('brush')
  await prop('Покрытие').selectOption('w')
  await prop('Также менять цену').check()
  await prop('Цена покрытия').fill('0')
  await click(63, 48)
  assert.equal((await map()).terrain[48][63], 0)
  await tool('sight')
  await click(65, 48)
  await prop('Прохождение взгляда').selectOption('clear')
  await click(63, 48)
  const { legend, rows } = (await map()).landscape
  assert.equal(legend[rows[48][65]].opaque, true)
  assert.equal(legend[rows[48][66]].opaque, undefined)
  assert.equal(legend[rows[48][63]].opaque, false)
  assert.equal((await map()).terrain[48][65], 3)
  await button('Туман').click()
  await field('Включить туман для игроков').check()
  await field('Радиус зрения').fill('10')
  await field('Поле зрения фигуры').selectOption('обзор')
  await submit()
  assert.deepEqual((await map()).fog, { radius: 10, field: 'обзор' })
  await prop('Обзор от фигуры').selectOption('лиса')
  await key('ArrowRight')
  assert.equal(await $('[data-cell="65,48"]').getAttribute('data-visible'), 'true')
  await key('ArrowRight')
  assert.equal(await $('[data-cell="66,48"]').getAttribute('data-visible'), 'false')
  await viewportCheck('large-sight')
  await prop('Обзор от фигуры').selectOption('')
  await tool('select')
  await prop('Фигура').selectOption('сова')
  await button('Переместить').click()
  await drag([122, 91], [121, 90])
  assert.equal((await source()).campaign.entities.сова.fields.x, 122, 'dragging in placement mode only pans')
  await click(121, 91)
  assert.equal((await source()).campaign.entities.сова.fields.x, 121)
  await key('Control+z')
  await page.setViewportSize({ width: 1440, height: 900 })
  await jump(64, 48)
  await viewportCheck('large-detail')
  const saved = await source()
  assert.deepEqual(inspect(saved).errors, [])
  await key('Control+s')
  await page.waitForFunction(() => !maker.dirty())
  await load(library)
  await press('file')
  await press('open')
  await page.waitForFunction(() => maker.source().id === 'pass')
  await tick()
  assert.deepEqual(await source(), saved)
  await press('preview')
  await page.locator('.mk-quick-test[open] [data-quick=close]').click()
  await page.locator('.mk-quick-test').waitFor({ state: 'detached' })
  testView(previews.at(-1), true)
  await press('export')
  await page.waitForFunction(() => document.querySelector('.mk-toast')?.textContent.includes('pass.npprj'))
  assert.deepEqual(exports.at(-1), saved)
  await button('Туман').click()
  await field('Запоминать разведанную местность').uncheck()
  await submit()
  assert.equal((await map()).fog.memory, false)
  testView(createSession(buildProject(await source())), false)
  await button('Туман').click()
  await field('Включить туман для игроков').uncheck()
  await submit()
  assert.equal((await map()).fog, undefined)
  assert.deepEqual((await map()).landscape, saved.campaign.scene.map.landscape)
  console.log('128×96 painting, fill, rectangle, undo/redo, sight, placement, disk and live fog with/without memory passed')

  // The other supported form of terrain is a reference into a script entity.
  // Resize the shipped game, then let an asynchronous inspection return in the
  // middle of the stroke. It mustn't steal capture or lose the first points.
  await load(library)
  await button('Сетка').click()
  await field('Ширина').fill('128')
  await field('Высота').fill('96')
  await submit()
  assert.deepEqual((await map()).terrain, library.campaign.scene.map.terrain)
  await jump(121, 92)
  await tool('waves')
  await prop('Цена кисти').fill('4')
  await page.evaluate(() => {
    const original = api.inspect
    api.inspect = async (...args) => {
      api.inspect = original
      const result = original(...args)
      await new Promise(done => { window.finishCheck = done })
      return result
    }
  })
  await press('inspect')
  const board = await view.elementHandle()
  await drag([114, 94], [127, 94], { steps: 20, beforeUp: async () => {
    await page.evaluate(() => window.finishCheck())
    await frame()
    assert.ok(await board.evaluate(n => n.isConnected))
  } })
  const enlarged = await source()
  assert.deepEqual(enlarged.campaign.entities.station.fields.настил[94].slice(114), Array(14).fill(4))
  assert.deepEqual(enlarged.campaign.ui, library.campaign.ui)
  assert.deepEqual(inspect(enlarged).errors, [])
  assert.equal((await map()).landscape, undefined)
  await tool('land')
  await button('Новое покрытие').click()
  await field('Название покрытия').fill('Камыши')
  await field('Подпись на клетке').fill('Кам.')
  await field('Вид местности').selectOption('marsh')
  await field('Препятствие для взгляда').selectOption('block')
  await field('Свой цвет').check()
  await field('Цвет покрытия').fill('#A54209')
  await submit()
  const code = await prop('Покрытие').inputValue()
  await prop('Размер кисти').selectOption('5')
  await click(127, 95)
  const marsh = (await map()).landscape
  assert.deepEqual(marsh.legend[code], { kind: 'marsh', label: 'Камыши', badge: 'Кам.', opaque: true, color: '#A54209' })
  assert.equal(marsh.rows[95].slice(124), 'g' + code.repeat(3))
  assert.equal(marsh.rows[92][127], 'g')
  await button('Сетка').click()
  await field('Ширина').fill('132')
  // Keep the existing cells anchored to the upper left and extend the edge.
  await page.locator('[data-maker=map-reposition]').uncheck()
  await submit()
  assert.equal((await map()).landscape.rows[94].slice(125), code.repeat(3) + 'gggg')
  assert.deepEqual((await map()).terrain, library.campaign.scene.map.terrain)
  await key('Control+z')
  assert.deepEqual((await map()).landscape, marsh)
  await key('Control+z')
  await key('Control+z')
  assert.deepEqual(await source(), enlarged)
  await key('Control+z')
  await key('Control+z')
  assert.deepEqual(await source(), library)
  console.log('Resized Lighthouse, linked matrix, asynchronous inspection during capture and custom terrain passed')

  const computed = structuredClone(library)
  computed.rules.types.Станция.fields.схема = { type: 'List<List<Number>>', calc: 'self.настил' }
  computed.campaign.scene.map.terrain = { field: 'схема', id: 'station' }
  await load(computed)
  await button('Сетка').click()
  assert.equal(await field('Ширина').isEditable(), false)
  await submit()
  assert.equal(await dirty(), false)
  assert.equal(JSON.stringify(await source()), JSON.stringify(computed))
  await button('Сетка').click()
  await field('Источник цен').selectOption('-1')
  assert.equal(await field('Ширина').isEditable(), true)
  await submit()
  assert.deepEqual((await map()).terrain, inspect(computed).entities.station.fields.схема)
  await key('Control+z')
  assert.equal(await dirty(), false)
  assert.deepEqual(await source(), computed)
  console.log('Computed terrain reference preserved, explicit conversion to static prices and undo passed')

  const expedition = await example('expedition')
  assert.deepEqual(inspect(expedition).errors, [])
  await load(expedition)
  assert.deepEqual(await source(), expedition)
  assert.ok(await view.locator('[data-cell]').count() <= 2)
  assert.ok(await $('.mk-party').evaluate(n => n.scrollWidth > n.clientWidth &&
    getComputedStyle(n).overflowX === 'auto'))
  for (const [width, height] of [[1440, 900], [1024, 680]]) {
    await page.setViewportSize({ width, height })
    await frame()
    await viewportCheck('expedition-' + width)
  }
  await button('Туман').click()
  await submit()
  await button('Сетка').click()
  await submit()
  assert.deepEqual(await source(), expedition)
  await $('[data-party="ira"]').click()
  await prop('Обзор от фигуры').selectOption('ira')
  await key('ArrowRight')
  assert.equal(await $('[data-cell="13,47"]').getAttribute('data-visible'), 'true')
  await viewportCheck('expedition-vision')
  await prop('Обзор от фигуры').selectOption('')
  await tool('waves')
  await prop('Цена кисти').fill('7')
  await click(13, 47)
  const priced = await source()
  const ref = expedition.campaign.scene.map.terrain
  assert.equal(inspect(priced).entities[ref.id].fields[ref.field][47][13], 7)
  assert.deepEqual(priced.campaign.ui, expedition.campaign.ui)
  assert.deepEqual(priced.campaign.scene, expedition.campaign.scene)
  await key('Control+z')
  assert.deepEqual(await source(), expedition)
  assert.equal(buildProject(await source()).id, buildProject(expedition).id)
  assert.equal(await dirty(), false)
  console.log('Expedition 128×96, real field of view, linked prices and exact source and build after undo passed')

  await tool('wall')
  await button('Расставить преграды').click()
  await field('Количество преград').fill('256')
  await field('Seed').fill('4821')
  const preview = await $('.mk-obstacles').evaluate(canvas => canvas.toDataURL())
  await button('Следующий вариант').click()
  assert.notEqual(await $('.mk-obstacles').evaluate(canvas => canvas.toDataURL()), preview)
  await field('Seed').fill('4821')
  assert.equal(await $('.mk-obstacles').evaluate(canvas => canvas.toDataURL()), preview)
  await viewportCheck('expedition-walls')
  await page.keyboard.press('Escape')
  await tick()
  assert.deepEqual(await source(), expedition)
  assert.equal(await dirty(), false)
  const initial = inspect(expedition).entities[ref.id].fields[ref.field]
  let first
  for (let i = 0; i < 2; i++) {
    await tool('wall')
    await button('Расставить преграды').click()
    await field('Количество преград').fill('256')
    await field('Seed').fill('4821')
    await submit()
    const result = await source()
    assert.deepEqual(result.campaign.scene, expedition.campaign.scene)
    const inspected = inspect(result)
    assert.deepEqual(inspected.errors, [])
    const after = inspected.entities[ref.id].fields[ref.field]
    assert.equal(after.flat().filter(cost => !cost).length - initial.flat().filter(cost => !cost).length, 256)
    if (i) assert.deepEqual(after, first)
    first = after
    await key('Control+z')
    assert.deepEqual(await source(), expedition)
  }
  console.log('Expedition 256 protected obstacles, seed preview, cancellation and reproducible one-step undo passed')
}
