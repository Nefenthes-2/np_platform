// Real Maker input on a copy of the library example. The printed plan and
// the download offered to the reader come from the same original PNG.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { gridSample } from './calibration-sample.js'
import { buildProject, readProject } from '../packages/project/index.js'
import { createSession } from '../packages/engine/index.js'

const query = key => 'document.querySelector(' + JSON.stringify(key) + ')'
const tool = key => '[data-maker="' + key + '"]'
const fit = key => '[data-fit="' + key + '"]'
const layer = key => '.mk-map-layers [data-map-layer="' + key + '"]'
const grid = '.mk-map-head button:last-child'
const file = 'dialog.mk-dialog[open] .mk-backdrop ~ button'
const align = tool('align-grid')
const windowFit = tool('grid-fit') + '[data-ready=true]'
const canvas = fit('canvas')
const circles = [[220.5, 128.5], [370.5, 278.5]]

// Only mark controls the reader can actually hit at the centre of an arrow.
async function marked(screen, id, ...selectors) {
  assert.doesNotMatch(await screen.js('document.body.innerText'), /NP-smoke-|[a-z]:[\\/]Users[\\/]|127\.0\.0\.1/i)
  const hidden = await screen.js(`${JSON.stringify(selectors)}.filter(key => {
    const n = document.querySelector(key)
    if (!n || n.disabled || n.closest('[inert]')) return true
    const r = n.getBoundingClientRect()
    return !n.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
  })`)
  assert.deepEqual(hidden, [], id + ' · ' + hidden.join(', '))
  await screen.point('ca61-' + id, ...selectors)
}

export async function calibrationTutorial({ maker, frames, testPath, win, home, at }) {
  for (const flag of ['--smoke', '--smoke-platform', '--smoke-platform-calibration'])
    assert.ok(process.argv.includes(flag))
  assert.match(basename(testPath), /^NP-smoke-[A-Za-z0-9]{6}$/)
  assert.equal(win.isVisible(), false)
  const { web } = frames.get('maker')
  const { js, until, click } = maker
  const demo = new URL('../examples/crossing.json', import.meta.url)
  const original = await readFile(demo, 'utf8')
  const sample = gridSample()
  assert.equal(sample.name, 'field-grid.png')
  await writeFile(join(testPath, sample.name), sample.bytes, { flag: 'wx' })

  const dom = (fn, ...args) => js('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')')
  const exists = key => until(query(key) + '?.getClientRects().length', key)
  const value = key => js(query(key) + '.value')
  const checked = key => js(query(key) + '.checked')
  const text = key => js(query(key) + '.innerText')
  const box = key => js(query(key) + '.getBoundingClientRect().toJSON()')
  const ready = () => until('document.body.dataset.section === "maker" && ' +
    '!document.querySelector("dialog[open], .mk-chart[aria-busy=true]") && ' +
    query(tool('inspect')) + '?.textContent === "Проверить"', 'Проверка карты')
  const pointer = (type, x, y, extra = {}) => web.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), ...extra })
  async function key(code) {
    web.focus()
    web.sendInputEvent({ type: 'keyDown', keyCode: code })
    web.sendInputEvent({ type: 'keyUp', keyCode: code })
    await pause(80)
  }
  async function frame(id, ...selectors) {
    for (const selector of selectors) await exists(selector)
    pointer('mouseMove', 3, 3)
    await pause(125)
    await marked(maker, id, ...selectors)
  }
  async function drag(from, to) {
    const [x, y] = from
    web.focus()
    pointer('mouseMove', x, y)
    pointer('mouseDown', x, y, { button: 'left', clickCount: 1 })
    for (let i = 1; i <= 12; i++) {
      pointer('mouseMove', x + (to[0] - x) * i / 12, y + (to[1] - y) * i / 12,
        { modifiers: ['leftButtonDown'] })
      await pause(15)
    }
    pointer('mouseUp', ...to, { button: 'left', clickCount: 1 })
    await pause(135)
  }

  await ready()
  await click('[data-quick=library]')
  const search = '.np-shelf-search input', story = '[data-story=crossing]', edit = '[data-operation=edit]'
  await exists(search)
  await dom(key => {
    const field = document.querySelector(key)
    field.focus()
    field.value = 'Мост в тумане'
    field.dispatchEvent(new Event('input', { bubbles: true }))
  }, search)
  await click(story)
  await frame('open', search, story, edit)
  await click(edit)
  await ready()
  assert.equal(await text('#context'), 'Мост в тумане')
  const layers = tool('map-layers'), opacity = '[data-grid-opacity]', reset = '[data-layers-reset]'
  await frame('layers', layers)
  await click(layers)
  await exists(opacity)
  assert.equal(await value(opacity), '100')
  assert.ok(await checked(layer('coordinates')))
  await frame('axes', layer('grid'))
  await click(layer('grid'))
  assert.ok(await js(query(opacity) + '.disabled'))
  assert.ok(await checked(layer('coordinates')))
  await frame('lines', layer('grid'), layer('coordinates'))
  await click(layer('grid'))
  await click(layer('coordinates'))
  await frame('opacity', opacity)
  await js(query(opacity) + '.focus()')
  for (const code of ['Home', 'PageUp', 'PageUp', 'PageUp', 'PageUp']) await key(code)
  assert.equal(await value(opacity), '40')
  assert.equal(await checked(layer('coordinates')), false)
  await frame('reset', reset)
  await click(reset)
  assert.equal(await value(opacity), '100')
  assert.ok(await checked(layer('grid')) && await checked(layer('coordinates')))
  await key('Escape')
  await ready()
  assert.ok(await js(query('#draft-dot') + '.hidden && ' + query(tool('undo')) + '.disabled'))

  await frame('grid', grid)
  await click(grid)
  await exists(align)
  assert.equal(await text(file), 'Выбрать файл')
  await frame('file', file)
  await click(file)
  await exists(windowFit)
  await until(query(canvas) + '.dataset.scale', 'Исходный масштаб')
  const handle = '.mk-fit-handle'
  const originalPanel = await box(handle)
  await frame('panel', handle + ' strong')
  await drag([originalPanel.x + 45, originalPanel.y + 21], [125, originalPanel.y + 21])
  assert.ok((await box(handle)).x < 140)
  await frame('dock', fit('dock'))
  await click(fit('dock'))
  assert.ok(Math.abs((await box(handle)).x - originalPanel.x) < 1)
  await frame('zoom', fit('content'), fit('plus'))
  await click(fit('content'))
  const zoom = () => js('Number(' + query(canvas) + '.dataset.scale)')
  const start = await zoom()
  await click(fit('plus'))
  await until('Number(' + query(canvas) + '.dataset.scale) > ' + start, 'Увеличение просмотра')
  assert.equal(await value(fit('width')), '11')
  assert.equal(await value(fit('height')), '6')
  await frame('full', fit('full'))
  await click(fit('full'))
  await until('Number(' + query(canvas) + '.dataset.scale) === ' + start, 'Рисунок целиком')

  // Rings are printed in the PNG. Record their true screen positions under
  // the current zoom without adding artificial targets to the DOM or pixels.
  async function measure(illustrate) {
    await exists(windowFit)
    await until(query(canvas) + '.dataset.scale', 'Рисунок загружен')
    assert.equal(await value(fit('grid')), 'square')
    for (const axis of ['sample-width', 'sample-height']) assert.equal(await value(fit(axis)), '5')
    for (const option of ['auto', 'refine']) assert.equal(await checked(fit(option)), true)
    if (illustrate) await frame('sample', fit('sample-width'), fit('sample-height'), fit('sample'))
    await click(fit('sample'))
    await until(query(canvas) + '.dataset.mode === "measure"')
    const marks = await dom((key, circles) => {
      const field = document.querySelector(key), rect = field.getBoundingClientRect()
      const { left, top, scale } = field.dataset
      return circles.map(([u, v]) => {
        const x = rect.x + (+left + u * scale) * rect.width / field.clientWidth
        const y = rect.y + (+top + v * scale) * rect.height / field.clientHeight
        if (document.elementFromPoint(x, y) !== field) throw Error('A reference point is covered')
        return [Math.round(x), Math.round(y)]
      })
    }, canvas, circles)
    if (illustrate) {
      // The first click and pointer motion leave Maker's own measuring
      // rectangle visible. The second click completes the 5 × 5 sample.
      web.focus()
      const tap = point => {
        pointer('mouseDown', ...point, { button: 'left', clickCount: 1 })
        pointer('mouseUp', ...point, { button: 'left', clickCount: 1 })
      }
      pointer('mouseMove', ...marks[0])
      tap(marks[0])
      pointer('mouseMove', ...marks[1])
      await pause(125)
      await maker.shot('ca61-points')
      const areas = marks.map(([x, y]) => ({ x: x - 16, y: y - 16, width: 32, height: 32 }))
      await writeFile(join(testPath, 'ca61-points.json'), JSON.stringify(areas))
      tap(marks[1])
    } else await drag(...marks)
    await until(query(canvas) + '.dataset.mode === "move" && !' + query(fit('apply')) + '.disabled', 'Замер')
    assert.match(await text(fit('message')), /Замер уточнён по линиям/)
    const inputs = ['pitch-x', 'pitch-y', 'x', 'y', 'width', 'height']
    const measured = await Promise.all(inputs.map(key => value(fit(key)).then(Number)))
    const [sx, sy, x, y, width, height] = measured
    assert.deepEqual([width, height], [24, 14])
    checkCorners(x, y, sx * width, sy * height)
    assert.equal(await checked(fit('reposition')), true)
    assert.equal(await js(query(windowFit) + '.dataset.updated'), '4')
    return measured
  }
  const [sx, sy] = await measure(true)
  await frame('pitch', fit('pitch-x'), fit('pitch-y'), fit('scale'))
  await js(query(fit('scale')) + '.focus()')
  await key('PageUp')
  assert.equal(await value(fit('scale')), '129')
  assert.ok(Math.abs(Number(await value(fit('pitch-x'))) - 1.29 * sx) < .002)
  assert.equal(await value(fit('width')), '19')
  assert.equal(await value(fit('height')), '11')
  await frame('scale', fit('scale'))
  await key('PageDown')
  assert.equal(await value(fit('scale')), '100')
  assert.equal(await value(fit('width')), '24')
  assert.equal(await value(fit('height')), '14')
  assert.equal(Number(await value(fit('pitch-x'))), sx)
  assert.equal(Number(await value(fit('pitch-y'))), sy)
  await frame('result', fit('content'), fit('result'))
  await click(fit('content'))
  await click(fit('result'))
  await until(query(canvas) + '.dataset.mode === "pan"')
  await frame('fixed', fit('reposition'))
  await click(fit('reposition'))
  await until(query(windowFit) + '.dataset.updated === "0"')
  assert.doesNotMatch(await text(fit('summary')), /Позиции/)
  await frame('spread', fit('reposition'))
  await click(fit('reposition'))
  await until(query(windowFit) + '.dataset.updated === "4"')
  const review = '.mk-fit-notes summary'
  await frame('review', review)
  await click(review)
  const scrollNotes = () => js(query('.mk-fit-notes') + '.scrollIntoView({block:"end"})')
  await scrollNotes()
  assert.match(await text('.mk-fit-notes'), /Ира\s+\(1, 2\) → \(3, 5\)/)
  assert.match(await text(fit('summary')), /11 × 6 → 24 × 14 · Позиции 4 · Зоны 1/)
  await frame('cancel', fit('cancel'))
  await click(fit('cancel'))
  await until('!' + query(windowFit) + ' && ' + query(align) + '?.getClientRects().length')
  assert.equal(await js(query(tool('map-background')) + '.selectedOptions[0].textContent'), sample.name)
  assert.ok(await js(query('#draft-dot') + '.hidden && ' + query(tool('undo')) + '.disabled'))
  await frame('retry', align)
  await click(align)
  await measure(false)
  await click(fit('result'))
  await click(review)
  await scrollNotes()
  await frame('apply', fit('apply'))
  await click(fit('apply'))
  await ready()
  await exists('.mk-chart[data-background=ready]')
  await until(query('.mk-map-margin img') + '?.naturalWidth === 740', 'Затемнённый край плана')
  const undo = tool('undo'), redo = tool('redo')
  await frame('undo', '.mk-chart [data-cell="3,5"]', '.mk-chart [data-cell="9,5"]', undo)
  await click(undo)
  await ready()
  assert.equal(await js(query(undo) + '.disabled'), true)
  assert.match(await text('.mk-map-head'), /11 × 6/)
  assert.equal(await js('!!' + query('.mk-chart[data-background=ready]')), false)
  assert.equal(await js('!!' + query('.mk-map-margin')), false)
  await frame('redo', redo)
  await click(redo)
  await ready()
  await exists('.mk-chart[data-background=ready]')
  await until(query('.mk-map-margin img') + '?.naturalWidth === 740', 'Затемнённый край плана')
  assert.match(await text('.mk-map-head'), /24 × 14/)
  await frame('save', tool('inspect'), '[data-quick=save]', tool('export'))
  await click(tool('inspect'))
  await until('document.querySelector(".mk-toast:not([hidden])")?.innerText.includes("Проверка пройдена")')
  await click('[data-quick=save]')
  await until(query('#draft-dot') + '.hidden', 'Черновик сохранён')
  const draft = await readProject(join(testPath, 'Черновик'))
  await click(tool('export'))
  await until('document.querySelector(".mk-toast:not([hidden])")?.innerText.includes(".npprj")', 'Экспорт проекта')
  const archive = await readProject(join(testPath, 'Партия.npprj'))
  const build = buildProject(archive)
  assert.equal(buildProject(draft).id, build.id)
  assert.equal(await readFile(demo, 'utf8'), original)
  const before = JSON.parse(original)
  assert.deepEqual(archive.rules, before.rules)
  checkResize(build, sample, before.campaign)
  if (home && at) await playArchive({ maker, home, at, build })
  console.log('Maker · map layers, alignment, preview, undo, folder, archive and entry into combat passed')
}

async function playArchive({ maker, home, at, build }) {
  await maker.click('[data-quick=np]')
  await at('home')
  for (const action of ['runner', 'new', 'local', 'open'])
    await home.click('[data-action=' + action + ']')
  const table = await at('runner')
  const act = '#runner [data-action="Идти"]', target = '#runner [data-cell="9,5"]'
  const picture = '.rn-map-background > img'
  await table.until('document.body.dataset.section === "runner" && ' + query(picture) + '?.style.visibility === "visible" && ' +
    query(picture) + '.getBoundingClientRect().width > 0 && ' + query(target) + '?.getClientRects().length')
  await table.until(query('.rn-map-margin img') + '?.naturalWidth === 740', 'Край подложки у ведущего')
  // The outside art and the clipped interior must use the same transform.
  const delta = await table.js(`(() => {
    const rim = document.querySelector('.rn-map-margin img')
    const image = document.querySelector('.rn-map-background > img').getBoundingClientRect()
    const frame = rim.getBoundingClientRect()
    return Math.max(...['left', 'top', 'width', 'height'].map(k => Math.abs(image[k] - frame[k])))
  })()`)
  assert.ok(delta < .05, 'Background alignment error: ' + delta)
  const edges = await table.js(`(() => {
    const node = document.querySelector('.rn-map-background > img')
    const layer = node.parentElement.getBoundingClientRect()
    const image = node.getBoundingClientRect()
    const dx = node.naturalWidth / image.width, dy = node.naturalHeight / image.height
    return [(layer.x - image.x) * dx, (layer.y - image.y) * dy, layer.width * dx, layer.height * dy]
  })()`)
  checkCorners(...edges)
  const { view } = await table.invoke('status')
  assert.equal(view.role, 'gm')
  assert.deepEqual(view.map.backgroundFit, build.scene.map.backgroundFit)
  assert.deepEqual(view.entities.ira.position, { x: 3, y: 5 })
  assert.equal(view.mode.id, 'Travel')
  await marked(table, 'play', act, target)
  await table.click(act)
  await table.click(target)
  const confirm = '#runner [data-runner=confirm]'
  await table.until(query(confirm) + '?.getClientRects().length && !' + query(confirm) + '.disabled')
  assert.equal(await table.js(query(confirm) + '.innerText.trim()'), 'Пройти маршрут')
  await marked(table, 'route', confirm)
  await table.click(confirm)
  await table.until('document.querySelector("#runner [data-mode=Fight]")')
  const after = (await table.invoke('status')).view
  assert.equal(after.revision, view.revision + 1)
  assert.equal(after.mode.id, 'Fight')
  assert.deepEqual(after.entities.ira.position, { x: 9, y: 5 })
}

// Printed edges can shift the fitted centres by a fraction of a pixel.
// Check both ends of each axis, where pitch drift would be most visible.
function checkCorners(x, y, width, height) {
  for (const [actual, expected] of [[x, 10.5], [y, 8.5], [x + width, 730.5], [y + height, 428.5]])
    assert.ok(Math.abs(actual - expected) < 1, 'Expected a grid line at ' + expected + ', got ' + actual)
}

function checkResize(build, sample, previous) {
  const { map, zones } = build.scene
  const image = build.assets[map.background]
  assert.equal(image.name, sample.name)
  assert.ok(Buffer.from(image.data, 'base64').equals(sample.bytes))
  const fit = map.backgroundFit
  checkCorners(fit.x * 740, fit.y * 436, fit.width * 740, fit.height * 436)
  assert.equal(fit.angle, 0)
  assert.deepEqual(map.terrain, { id: 'shore', field: 'настил' })
  assert.equal(zones.length, 1)
  assert.equal(zones[0].mode, 'Fight')
  const bridge = [5, 6, 7, 8].flatMap(y => [9, 10].map(x => ({ x, y })))
  assert.deepEqual(zones[0].cells, bridge)
  const game = createSession(build)
  const view = game.view('gm')
  assert.deepEqual([view.map.tiles[0].length, view.map.tiles.length], [24, 14])
  // The rules read this same writable matrix. The new artwork must not
  // replace walls or swamp costs with a flat, walkable board.
  const prices = previous.entities.shore.fields.настил
  const rows = previous.scene.map.landscape.rows
  for (let y = 0; y < 14; y++) for (let x = 0; x < 24; x++) {
    const u = Math.floor((x + .5) * 11 / 24), v = Math.floor((y + .5) * 6 / 14)
    assert.equal(view.map.tiles[y][x], prices[v][u])
    assert.equal(map.landscape.rows[y][x], rows[v][u])
  }
  assert.deepEqual(view.map.backgroundFit, fit)
  assert.equal(view.mode.id, 'Travel')
  const positions = { ira: [3, 5], lev: [3, 8], goblin: [14, 5], panel: [20, 5] }
  for (const [id, [x, y]] of Object.entries(positions))
    assert.deepEqual(view.entities[id].position, { x, y })
  // The road before the new zone remains free. Crossing into it starts combat.
  for (let x = 4; x <= 9; x++) {
    const { sessionId, revision } = game.view('gm')
    const step = game.dispatch('gm', { kind: 'action', actor: 'ira', action: 'Идти', args: { x, y: 5 },
      sessionId, revision, requestId: 'ca61-walk-' + x })
    assert.ok(step.ok, step.message)
    assert.equal(game.view('gm').mode.id, x < 9 ? 'Travel' : 'Fight')
  }
}
