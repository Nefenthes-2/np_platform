import assert from 'node:assert/strict'
import { example } from '../../../desktop/examples.js'
import { inspect } from '../../../desktop/inspect.js'
import { buildProject } from '../../project/index.js'
import { createSession } from '../../engine/index.js'
import { cellCenter, hexDistance } from '../../engine/grid.js'

// Real pointer input at physical coordinates, including the space outside
// a tapered tip. A rectangular DOM hit target would paint the wrong tile.
export async function checkFrontier({ page, $, press, field, modal, button, source, tick,
  submit, dirty, load, viewportCheck, exports, library }) {
  const view = $('[data-maker="map-viewport"]')
  const board = $('[data-maker="board-picker"]')
  const cell = (x, y) => $('[data-cell="' + x + ',' + y + '"]')
  const property = text => page.getByLabel(text, { exact: true })
  const tool = id => $('[data-tool="' + id + '"]').click()
  const cancel = async () => { await page.keyboard.press('Escape'); await tick() }
  const undo = async () => { await press('undo'); await tick() }
  const mapDialog = () => button('Сетка').click()
  const apply = () => modal().locator('button[type=submit]').click()
  const policy = async id => {
    await press('rules')
    await press('common-rules')
    await press('grid-rules')
    await field('Разрешённые сетки').selectOption(id)
  }
  const donePolicy = async () => {
    await apply()
    await page.waitForFunction(() => document.querySelectorAll('dialog[open]').length === 1)
    await cancel()
    await press('map')
    await tick()
  }
  const choose = async key => { await board.selectOption(key); await tick(); assert.equal(await board.inputValue(), key) }
  const frames = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
  const frame = async () => {
    await frames()
    return view.evaluate(n => {
      const b = n.getBoundingClientRect()
      return { x: b.left + +n.dataset.left, y: b.top + +n.dataset.top, size: +n.dataset.step, grid: n.dataset.grid }
    })
  }
  const physical = (frame, x, y) => {
    const p = cellCenter(frame, { x, y }, frame.size)
    return [frame.x + p.x, frame.y + p.y]
  }
  const click = async (x, y) => {
    await page.mouse.click(...physical(await frame(), x, y))
    await tick()
  }
  const prices = async () => inspect(await source()).entities.shore.fields.настил
  const scene = async () => (await source()).campaign.scene
  const boardMap = async () => (await scene()).atlas.boards.camp.map
  const ready = async () => { await $('.mk-chart[data-background=ready]').waitFor(); await frames() }
  const actualImage = async () => {
    await button('Выбрать файл', modal()).click()
    await page.waitForFunction(() => document.querySelector('[data-maker=map-background]')?.value === 'image1')
    await $('[data-maker=grid-fit][data-ready=true]').waitFor()
    await page.keyboard.press('Escape')
    await $('[data-maker=grid-fit]').waitFor({state: 'detached'})
    await modal().locator('.mk-backdrop img').waitFor()
  }
  await page.setViewportSize({ width: 1024, height: 680 })
  const crossing = await example('crossing')
  delete crossing.rules.grid
  delete crossing.campaign.scene.map.grid
  delete crossing.assets
  await load(crossing)
  await tick()
  await mapDialog()
  assert.equal(await field('Форма клеток').isVisible(), false)
  await submit()
  assert.equal(await dirty(), false)
  assert.deepEqual(await source(), crossing)
  await policy('hex')
  await page.keyboard.press('Escape')
  await cancel()
  assert.deepEqual(await source(), crossing)
  await policy('hex')
  await donePolicy()
  assert.equal((await frame()).grid, 'hex')
  assert.equal((await scene()).map.grid, undefined)
  await policy('both')
  await donePolicy()
  const mixed = await source()
  assert.equal(mixed.campaign.scene.map.grid, 'hex')
  assert.equal(mixed.rules.grid, 'both')
  assert.deepEqual(inspect(mixed).errors, [])
  await policy('square')
  await apply()
  await modal().getByRole('alert').filter({ hasText: /Подтвердите смену формы/ }).waitFor()
  assert.deepEqual(await source(), mixed)
  await field('Изменить форму клеток на перечисленных картах').check()
  await donePolicy()
  assert.equal((await frame()).grid, 'square')
  await undo()
  assert.deepEqual(await source(), mixed)
  await press('file')
  await press('script')
  await modal().locator('input[type=file]').setInputFiles({ name: 'rules.npscript', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(crossing.rules)) })
  await page.waitForFunction(() => !document.querySelector('dialog[open] textarea')?.value.includes('"grid"'))
  await submit()
  assert.deepEqual(await source(), mixed)
  await press('map')
  await tick()
  console.log('Legacy no-op, project policy, confirmed conversion, undo and standalone NP Script import passed')

  const f = await frame()
  const first = await cell(0, 0).boundingBox(), second = await cell(0, 1).boundingBox()
  assert.ok(Math.abs(second.x - first.x - f.size / 2) < 1)
  assert.ok(Math.abs(second.y - first.y - f.size * Math.sqrt(3) / 2) < 1)
  assert.ok(await cell(1, 2).locator('.mk-portrait').count())
  await viewportCheck('hex-compact')
  await tool('waves')
  await property('Цена кисти').fill('7')
  await page.mouse.click(f.x + 2, f.y + 2)
  await tick()
  assert.deepEqual(await source(), mixed)
  // Top left of (3, 3) lies inside (3, 2).
  const box = await cell(3, 3).boundingBox()
  await page.mouse.click(box.x + 2, box.y + 2)
  await tick()
  assert.equal((await prices())[2][3], 7)
  assert.notEqual((await prices())[3][3], 7)
  await undo()
  await tool('waves')
  await property('Цена кисти').fill('7')
  await property('Размер кисти').selectOption('3')
  await click(5, 3)
  const changed = await prices()
  for (const [y, row] of changed.entries()) for (const [x, n] of row.entries()) {
    assert.equal(n === 7, hexDistance({ x: 5, y: 3 }, { x, y }) <= 1)
  }
  await undo()
  await tool('waves')
  await property('Размер кисти').selectOption('1')
  await property('Цена кисти').fill('7')
  await cell(3, 2).focus()
  await page.keyboard.press('ArrowDown')
  assert.equal(await page.evaluate(() => document.activeElement.dataset.cell), '3,3')
  await page.keyboard.press('Enter')
  await tick()
  assert.equal((await prices())[3][3], 7)
  await undo()
  await tool('select')
  await click(1, 2)
  await tool('place')
  await click(2, 3)
  assert.deepEqual((await source()).campaign.entities.ira.fields, { ...crossing.campaign.entities.ira.fields, x: 2, y: 3 })
  await undo()
  assert.deepEqual(await source(), mixed)
  console.log('Odd-row DOM, true polygon hits, radius one, keyboard brush and placement passed')

  await tool('select')
  await mapDialog()
  await button('Карты мира', modal()).click()
  await field('ID карты').fill('camp')
  await field('Название карты').fill('Лагерь')
  assert.equal(await field('Форма клеток').inputValue(), 'square')
  await field('Основа').selectOption('copy')
  assert.equal(await field('Форма клеток').inputValue(), 'hex')
  await field('Копировать зоны перехода').check()
  await submit()
  assert.equal(await board.inputValue(), 'camp')
  assert.equal((await frame()).grid, 'hex')
  const noAssets = await source()
  assert.equal(noAssets.assets, undefined)
  assert.deepEqual((await scene()).atlas.boards.camp.zones, mixed.campaign.scene.zones)
  await page.evaluate(() => {
    window.picked = []
    const pick = api.pickImage
    api.pickImage = (...args) => { window.picked.push(args); return pick(...args) }
  })
  const colors = async () => {
    await frames()
    return $('.mk-ground').evaluate(canvas => {
      const { width, height } = canvas
      const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data
      const sample = []
      for (let i = 0; i < pixels.length; i += 4 * 281) sample.push(...pixels.subarray(i, i + 4))
      return sample
    })
  }
  const bare = await colors()
  await mapDialog()
  await actualImage()
  await viewportCheck('hex-choose-background')
  await cancel()
  assert.deepEqual(await source(), noAssets, 'cancel must discard the imported image')
  await mapDialog()
  await actualImage()
  await submit()
  await ready()
  const decorated = await source()
  assert.equal((await boardMap()).background, 'image1')
  assert.ok(decorated.assets.image1.data)
  assert.equal(decorated.campaign.scene.map.background, undefined)
  assert.deepEqual(await page.evaluate(() => window.picked), [['background'], ['background']])
  const pictured = await colors()
  assert.notDeepEqual(pictured, bare)
  await undo()
  assert.deepEqual(await source(), noAssets)
  assert.deepEqual(await colors(), bare)
  await press('redo')
  await tick()
  await ready()
  assert.deepEqual(await source(), decorated)
  await mapDialog()
  await field('Подложка карты').selectOption('')
  await submit()
  assert.equal(Object.hasOwn(await boardMap(), 'background'), false)
  assert.deepEqual((await source()).assets, decorated.assets)
  assert.deepEqual(await colors(), bare)
  await mapDialog()
  await field('Подложка карты').selectOption('image1')
  await submit()
  await ready()
  assert.deepEqual(await colors(), pictured)
  await press('campaign')
  await $('[data-campaign="assets"]').click()
  await page.getByText('Подложка · Лагерь', { exact: true }).waitFor()
  assert.equal(await button('Удалить изображение').count(), 0)
  await press('map')
  await choose('camp')
  await ready()
  await viewportCheck('hex-with-background')
  console.log('Atlas copy, background import and cancellation, shared assets, real canvas draw, detach, redo and deletion guard passed')

  await button('Туман').click()
  await field('Включить туман для игроков').check()
  await field('Радиус зрения').fill('1')
  await submit()
  await tool('select')
  await ready()
  await property('Обзор от фигуры').selectOption('ira')
  await tick()
  assert.equal(await view.getAttribute('data-background'), null)
  assert.equal(await cell(0, 1).getAttribute('data-visible'), 'true')
  assert.equal(await cell(2, 1).getAttribute('data-visible'), 'false')
  assert.equal(await $('[data-visible=true]').count(), 7)
  await property('Обзор от фигуры').selectOption('')
  await tick()
  await ready()
  await tool('zone')
  await property('Режим зоны').selectOption('Travel')
  await click(8, 3)
  assert.ok((await scene()).atlas.boards.camp.zones.some(z =>
    z.mode === 'Travel' && z.cells.some(({ x, y }) => x === 8 && y === 3)))
  assert.ok(await cell(8, 3).getAttribute('data-zone-cell'))
  await tool('land')
  await property('Покрытие').selectOption('m')
  await click(3, 3)
  assert.equal((await boardMap()).landscape.rows[3][3], 'm')
  await tool('sight')
  await property('Прохождение взгляда').selectOption('block')
  await click(3, 1)
  const painted = await boardMap()
  assert.equal(painted.landscape.legend[painted.landscape.rows[1][3]].opaque, true)
  assert.equal(painted.background, 'image1')
  assert.deepEqual((await scene()).map, mixed.campaign.scene.map)
  await choose('')
  await mapDialog()
  await field('Форма клеток').selectOption('square')
  await field('Подложка карты').selectOption('image1')
  await submit()
  await ready()
  assert.equal((await frame()).grid, 'square')
  assert.equal((await scene()).map.grid, undefined)
  assert.equal((await scene()).map.background, 'image1')
  await choose('camp')
  await ready()
  assert.equal((await frame()).grid, 'hex')
  assert.deepEqual(await boardMap(), painted)
  console.log('Hex sight radius, fog masks the image, secondary zones, sight brush and independent square and hex boards passed')

  await press('campaign')
  await $('[data-campaign="modes"]').click()
  const events = async id => {
    await $('[data-mode="' + id + '"] .mk-item').click()
    await button('События', modal()).click()
  }
  await events('Fight')
  assert.equal(await modal().locator('[data-event=stepEnd]').isVisible(), false)
  await cancel()
  const beforeEvents = await source()
  await events('Travel')
  await field('После шага').selectOption('custom')
  await field('Имя события после шага').fill('')
  await apply()
  await modal().getByRole('alert').filter({ hasText: /Укажите имя события/ }).waitFor()
  await field('Имя события после шага').fill('движение')
  await cancel()
  assert.deepEqual(await source(), beforeEvents)
  await events('Travel')
  await field('После шага').selectOption('none')
  await submit()
  assert.equal((await scene()).modes.Travel.stepEnd, null)
  await events('Travel')
  await field('После шага').selectOption('auto')
  await submit()
  assert.equal(Object.hasOwn((await scene()).modes.Travel, 'stepEnd'), false)
  await events('Travel')
  await field('После шага').selectOption('custom')
  await field('Имя события после шага').fill('дорога')
  await viewportCheck('hex-step-end')
  await submit()
  assert.equal((await scene()).modes.Travel.stepEnd, 'дорога')
  assert.equal((await scene()).modes.Travel.stepStart, beforeEvents.campaign.scene.modes.Travel.stepStart)
  const saved = await source()
  assert.deepEqual(inspect(saved).errors, [])
  await press('save')
  await page.waitForFunction(() => !maker.dirty())
  await load(library)
  await press('file')
  await press('open')
  await page.waitForFunction(() => !!maker.source().campaign.scene.atlas)
  await tick()
  assert.deepEqual(await source(), saved)
  await ready()
  assert.equal((await frame()).grid, 'square')
  await choose('camp')
  await ready()
  assert.equal((await frame()).grid, 'hex')
  await mapDialog()
  assert.equal(await field('Подложка карты').inputValue(), 'image1')
  assert.equal(await field('Форма клеток').inputValue(), 'hex')
  await submit()
  assert.equal(await dirty(), false)
  await press('export')
  await $('.mk-toast').filter({ hasText: 'frontier.npprj' }).waitFor({ state: 'visible' })
  assert.deepEqual(exports.at(-1), saved)
  const game = createSession(buildProject(exports.at(-1)))
  const firstView = game.view('gm')
  const assigned = game.dispatch('gm', { kind: 'assign', actor: 'ira', player: 'guest',
    sessionId: firstView.sessionId, revision: firstView.revision, requestId: 1 })
  assert.equal(assigned.ok, true, assigned.message)
  assert.equal(game.view('guest').map.background, 'image1')
  const home = assigned.view
  const { id, field: selector } = saved.campaign.scene.atlas
  const visit = game.dispatch('gm', { actor: id, field: selector, kind: 'set', value: 'camp',
    sessionId: home.sessionId, revision: home.revision, requestId: 2 })
  assert.equal(visit.ok, true, visit.message)
  assert.equal(visit.view.map.grid, 'hex')
  assert.equal(visit.view.map.background, 'image1')
  const guest = game.view('guest')
  assert.equal(guest.map.grid, 'hex')
  assert.deepEqual(guest.entities.ira.position, { x: 1, y: 2 })
  assert.equal(Object.hasOwn(guest.map, 'background'), false)
  console.log('Free step event, cancellation, draft, export, Engine map switch and player background restriction passed')

  // An invalid draft should lead directly to the affected secondary board.
  const broken = structuredClone(saved)
  broken.rules.grid = 'square'
  broken.campaign.scene.atlas.boards.camp.map.background = 'missing'
  await load(broken)
  await tick()
  await $('.mk-log-entries .mk-error').filter({ hasText: /Форма клеток/ }).first().click()
  assert.equal(await field('Форма клеток').inputValue(), 'hex')
  await apply()
  await modal().getByRole('alert').filter({ hasText: /не разрешена/ }).waitFor()
  assert.deepEqual(await source(), broken)
  await field('Форма клеток').selectOption('square')
  await field('Подложка карты').selectOption('image1')
  await submit()
  assert.deepEqual(inspect(await source()).errors, [])
  assert.deepEqual((await scene()).map, saved.campaign.scene.map)
  await undo()
  assert.deepEqual(await source(), broken)

  const large = await example('expedition')
  large.rules.grid = 'hex'
  delete large.campaign.scene.map.grid
  await page.setViewportSize({ width: 1366, height: 768 })
  await load(large)
  await tick()
  const fit = await frame()
  assert.equal(fit.grid, 'hex')
  assert.ok(fit.size < 10)
  assert.ok(await $('[data-cell]').count() < 150)
  assert.ok(await $('.mk-minimap').isVisible())
  await viewportCheck('hex-expedition')
  const [px, py] = physical(fit, 70, 37)
  await page.mouse.move(px, py)
  await page.mouse.wheel(0, -235)
  await page.waitForFunction(before => +document.querySelector('.mk-chart').dataset.step > before, fit.size)
  const [x, y] = physical(await frame(), 70, 37)
  assert.ok(Math.hypot(x - px, y - py) < 2)
  await button('Вписать карту').click()
  const mini = await $('.mk-minimap').boundingBox()
  await page.mouse.click(mini.x + mini.width * 0.94, mini.y + mini.height * 0.91)
  const zoom = await frame()
  assert.ok(zoom.size >= 32)
  await tool('waves')
  await property('Цена кисти').fill('31')
  await click(120, 87)
  const { terrain } = (await scene()).map
  assert.equal(inspect(await source()).entities[terrain.id].fields[terrain.field][87][120], 31)
  await undo()
  assert.deepEqual(await source(), large)
  const pos = await frame()
  await page.mouse.move(...physical(pos, 120, 87))
  await page.mouse.down()
  await page.mouse.move(...physical(pos, 122, 90), { steps: 6 })
  await page.keyboard.press('Escape')
  await page.mouse.up()
  assert.deepEqual(await source(), large)
  assert.equal(await dirty(), false)
  console.log('Expedition 128×96 hex overview, pointer zoom, navigator, true brush target, undo and Escape passed')

  // Both of these boards carry real assets from the desktop library. The
  // editor must not overwrite those images with a repeated floor texture.
  const gate = await example('tidegate', (name, data) => ({ name, data: data.toString('base64'), mime: 'image/png' }))
  await load(gate)
  for (const [width, height] of [[1366, 768], [1024, 680]]) {
    await page.setViewportSize({ width, height })
    await choose('')
    await ready()
    const river = await imageDelta(page, [15, 8], [15, 5])
    assert.ok(river.floor < 2 && river.blocked > 2, JSON.stringify(river))
    await viewportCheck('tidegate-river-' + width)
    await choose('court')
    await ready()
    const court = () => imageDelta(page, [7, 4], [5, 3])
    const plain = await court()
    assert.ok(plain.floor < 2 && plain.blocked > 2, JSON.stringify(plain))
    assert.ok(await cell(3, 8).locator('.mk-portrait img').isVisible())
    await viewportCheck('tidegate-court-' + width)
    await cell(7, 4).focus()
    await page.keyboard.press('8')
    await ready()
    assert.equal(await $('[data-tool=land]').getAttribute('aria-pressed'), 'true')
    assert.ok((await court()).floor > 5, 'landscape tool must show the terrain')
    await page.keyboard.press('1')
    await ready()
    assert.ok((await court()).floor < 2)
    await tool('wall')
    await ready()
    assert.ok((await court()).floor < 2)
    await viewportCheck('tidegate-wall-' + width)
  }
  assert.equal(await dirty(), false)
  assert.deepEqual(await source(), gate)

  const missing = structuredClone(gate)
  delete missing.assets.courtArt
  await load(missing)
  await choose('court')
  await $('.mk-chart[data-background=error]').waitFor()
  assert.ok(await $('.mk-background-status').isVisible())
  const fallback = await colors()
  delete missing.campaign.scene.atlas.boards.court.map.background
  await load(missing)
  await choose('court')
  assert.deepEqual(await colors(), fallback)
  assert.equal(await dirty(), false)
  console.log('Tidegate PNG and JPEG, unobscured floor, wall shading, 8/1, missing image fallback and no changes passed')
}

async function imageDelta(page, open, wall) {
  return page.evaluate(async ({ open, wall }) => {
    const { gridSize, cellCenter } = await import('/packages/engine/grid.js')
    const source = maker.source()
    const { scene } = source.campaign
    const key = document.querySelector('[data-maker=board-picker]').value
    const { map } = key ? scene.atlas.boards[key] : scene
    const { data, mime } = source.assets[map.background]
    const img = new Image()
    img.src = 'data:' + mime + ';base64,' + data
    await img.decode()
    const actual = document.querySelector('.mk-ground')
    const { step, left, top } = actual.parentElement.dataset
    const reference = document.createElement('canvas')
    reference.width = actual.width
    reference.height = actual.height
    const g = reference.getContext('2d')
    // Compare the image at its displayed size. Integer bitmap dimensions
    // need not be the same multiple of the CSS width and the CSS height.
    const box = actual.getBoundingClientRect()
    const zoom = actual.currentCSSZoom || 1
    const sx = actual.width * zoom / box.width, sy = actual.height * zoom / box.height
    g.scale(sx, sy)
    g.translate(+left, +top)
    g.scale(+step, +step)
    const extent = gridSize(map, map.terrain[0].length, map.terrain.length)
    g.drawImage(img, 0, 0, extent.width, extent.height)
    // Only measure the interior so neither grid lines nor wall outlines
    // are mistaken for an overlay on the background image.
    function sample([x, y]) {
      const c = cellCenter(map, { x, y }, +step)
      const r = Math.floor(+step * 0.26 * Math.min(sx, sy))
      const patch = [Math.round((+left + c.x) * sx) - r, Math.round((+top + c.y) * sy) - r, 2 * r, 2 * r]
      const a = actual.getContext('2d').getImageData(...patch).data
      const b = g.getImageData(...patch).data
      let total = 0
      for (let i = 0; i < a.length; i++) total += Math.abs(a[i] - b[i])
      return total / a.length
    }
    return { floor: sample(open), blocked: sample(wall) }
  }, { open, wall })
}
