// Standalone Runner check. Uses a new in-memory project, a private browser
// profile and two dynamically allocated loopback ports. No running table.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { serveRunner } from '../../../web/server.js'
import { buildProject } from '../../project/index.js'
import { createSession } from '../../engine/index.js'
import { cellCenter, gridSize, hexHeight, neighbors, rowStep } from '../../engine/grid.js'
import { createRunnerService } from '../index.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const hex = { grid: 'hex' }
const xy = (x, y) => ({ x, y })
const cell = (x, y) => '[data-cell="' + x + ',' + y + '"]'
const tool = name => '[data-runner="' + name + '"]'
const close = (x, y, delta = .08) => assert.ok(Math.abs(x - y) < delta, x + ' ≠ ' + y)
const frame = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
const errors = []

async function project() {
  const source = JSON.parse(await readFile(new URL('../../../examples/travel-five.json', import.meta.url), 'utf8'))
  source.rules.grid = 'both'
  source.description = 'Проверьте переход между двумя картами.'
  const { scene, ui } = source.campaign
  const actor = source.rules.types.Walker
  actor.fields.room = { type: 'String', default: scene.id }
  actor.actions.Door = { do: ["self.room = self.room == 'plaza' ? 'bay' : 'plaza'"] }
  actor.actions.Signal.params = { x: 'Number', y: 'Number' }
  ui.actions.Signal.input = { kind: 'cell', x: 'x', y: 'y', area: { shape: 'circle', radius: 1 } }
  ui.actions.Door = { label: 'Перейти на другую карту' }
  scene.modes.Travel.actions.push('Door')
  const bytes = await readFile(new URL('../../../web/portraits/panel.png', import.meta.url))
  source.assets.art = { name: 'art.png', mime: 'image/png', data: bytes.toString('base64') }
  scene.map.grid = 'hex'
  scene.map.background = 'art'
  scene.map.terrain = Array.from({ length: 96 }, () => Array(128).fill(1))
  scene.map.terrain[1][5] = 0
  scene.map.terrain[1][6] = 2
  scene.map.landscape = {
    legend: { D: { kind: 'floor', label: 'Палуба' }, A: { kind: 'road', label: 'Тракт' } },
    rows: Array.from({ length: 96 }, (_, y) => (y === 2 ? 'A' : 'D').repeat(128)),
  }
  const squareTiles = Array.from({ length: 18 }, () => Array(32).fill(1))
  squareTiles[1][5] = 0
  squareTiles[1][6] = 2
  scene.atlas = { id: 'p1', field: 'room', home: scene.id, boards: { bay: {
    label: 'Причал', map: { x: 'x', y: 'y', grid: 'square', pieces: scene.map.pieces,
      background: 'art', terrain: squareTiles },
  } } }
  return source
}

async function table(browser, server, viewport, density = 1) {
  const page = await browser.newPage({ locale: 'ru-RU', viewport, deviceScaleFactor: density, serviceWorkers: 'block' })
  const commands = [], checks = []
  page.setDefaultTimeout(7500)
  await page.route(url => url.origin !== new URL(server.url).origin, route => route.abort())
  page.on('pageerror', e => errors.push(e.message))
  page.on('response', r => { if (!r.ok()) errors.push(r.status() + ' ' + new URL(r.url()).pathname) })
  page.on('request', r => {
    if (r.url().endsWith('/api/dispatch')) commands.push(r.postDataJSON())
    if (r.url().endsWith('/api/check')) checks.push(r.postDataJSON())
  })
  const at = selector => page.locator(selector).first()
  const see = selector => at(selector).waitFor({ state: 'visible' })
  const gone = selector => at(selector).waitFor({ state: 'hidden' })
  const click = selector => at(selector).click()
  const key = name => page.keyboard.press(name)
  const point = async (x, y) => {
    const rect = await at(cell(x, y)).boundingBox()
    assert.ok(rect, 'За пределами окна ' + x + ',' + y)
    return [rect.x + rect.width / 2, rect.y + rect.height / 2]
  }
  async function drag(from, to, { middle = false, cancel = false } = {}) {
    const button = middle ? 'middle' : 'left'
    await page.mouse.move(...from)
    await page.mouse.down({ button })
    await page.mouse.move(...to, { steps: 6 })
    if (cancel) await key('Escape')
    await page.mouse.up({ button })
    await frame(page)
  }
  async function response(method, run) {
    const [res] = await Promise.all([page.waitForResponse(r => r.url().endsWith('/api/' + method)), run()])
    const packet = await res.json()
    assert.ok(!packet.error, packet.error)
    return packet
  }
  async function dispatch(run) {
    const { result, status } = await response('dispatch', run)
    assert.ok(result.ok, result.message)
    assert.ok(!result.duplicate)
    await gone('.rn-game[aria-busy=true]')
    await frame(page)
    return status.view
  }
  const confirm = async () => {
    await see(tool('confirm') + ':enabled')
    return dispatch(() => click(tool('confirm')))
  }
  return { page, at, see, gone, click, key, point, drag, response, dispatch, confirm, commands, checks }
}

async function openLocal(t, server, source) {
  const { page, click, see, response } = t
  await page.goto(server.url)
  await see('body[data-ready=true]')
  const [dialog] = await Promise.all([page.waitForEvent('filechooser'), click('[data-operation=local]')])
  const { status } = await response('json', () => dialog.setFiles({
    name: 'frontier.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(source)),
  }))
  assert.equal(status.view.role, 'gm')
  await see(cell(2, 2) + '.rn-mark')
  await frame(page)
}

async function projection(t) {
  const { page, at, see } = t
  await see('.rn-grid[data-grid=hex]')
  const grid = await at('.rn-grid').boundingBox(), first = await at(cell(0, 0)).boundingBox()
  const unit = first.width
  const extent = gridSize(hex, 128, 96, unit)
  close(grid.width, extent.width)
  close(grid.height, extent.height)
  close(first.height, unit * hexHeight)
  for (const [x, y] of [[0, 0], [1, 1], [2, 2], [2, 3], [4, 4]]) {
    const { x: cx, y: cy } = cellCenter(hex, xy(x, y), unit)
    const actual = await t.point(x, y)
    close(actual[0], grid.x + cx)
    close(actual[1], grid.y + cy)
  }
  // Sample both sides of each of the six edges. The outer triangle
  // of the board is not part of cell 0,0.
  const tests = [[grid.x + 2, grid.y + 2, null]]
  for (const row of [2, 3]) {
    const c = xy(2, row), a = cellCenter(hex, c, unit)
    for (const n of neighbors(hex, c)) {
      const b = cellCenter(hex, n, unit)
      for (const [k, item] of [[.42, c], [.58, n]]) tests.push([
        grid.x + a.x + k * (b.x - a.x), grid.y + a.y + k * (b.y - a.y), item.x + ',' + item.y,
      ])
    }
  }
  const hit = await page.evaluate(tests => tests.map(([x, y]) =>
    document.elementFromPoint(x, y)?.closest('[data-cell]')?.dataset.cell ?? null), tests)
  assert.deepEqual(hit, tests.map(t => t[2]))
  assert.equal(await page.locator('.rn-grid button[tabindex="0"]').count(), 1)
  assert.ok(await page.locator('.rn-cell').count() < 2200)
  assert.ok(await page.locator('.rn-grid > canvas').count() < 60)
  return unit
}

async function camera(t) {
  const { page, at, see, click, point, commands, drag } = t
  const before = commands.length
  await see('.rn-grid.rn-raster > canvas')
  await projection(t)
  const grid = await at('.rn-grid').boundingBox()
  await page.mouse.click(grid.x + 2, grid.y + 2)
  assert.equal(await page.locator('.rn-picker').count(), 0)
  const minimap = at(tool('minimap'))
  await minimap.click({ position: { x: 1, y: 1 } })
  await frame(page)
  const mini = await minimap.boundingBox()
  await page.mouse.click(mini.x + mini.width * .55, mini.y + mini.height * .55)
  await frame(page)
  await see(cell(70, 52))
  const middle = await point(70, 52)
  const left = await at('.rn-scroll').evaluate(e => e.scrollLeft)
  await drag(middle, [middle[0] - 50, middle[1] - 30], { middle: true })
  assert.ok(await at('.rn-scroll').evaluate(e => e.scrollLeft) > left + 40)
  const origin = await point(70, 52)
  await page.mouse.move(...origin)
  await page.mouse.wheel(0, -120)
  await page.waitForFunction(() => document.querySelector('.rn-cell').offsetWidth > 52)
  await frame(page)
  const enlarged = await point(70, 52)
  close(origin[0], enlarged[0], 1.5)
  close(origin[1], enlarged[1], 1.5)
  const edge = await minimap.boundingBox()
  await page.mouse.click(edge.x + edge.width - 1, edge.y + edge.height - 1)
  await frame(page)
  await see(cell(127, 95))
  const last = await point(127, 95)
  assert.equal(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('[data-cell]')?.dataset.cell, last), '127,95')
  await click(tool('zoomFit'))
  await see(cell(2, 2))
  await click(tool('zoomIn'))
  await click(tool('zoomIn'))
  await see('.rn-grid:not(.rn-raster)')
  await click(tool('center'))
  await backdrop(t)
  await frame(page)
  await projection(t)
  await click(tool('zoomFit'))
  await see('.rn-grid.rn-raster')
  assert.equal(commands.length, before)
}

async function backdrop(t) {
  const { page, at, see } = t
  await see('.rn-grid.rn-has-background > .rn-map-background')
  const image = at('.rn-map-background')
  await image.evaluate(img => img.decode())
  const box = await image.boundingBox(), map = await at('.rn-grid').boundingBox()
  close(box.width, map.width)
  close(box.height, map.height)
  const hex = await at('.rn-grid').getAttribute('data-grid') === 'hex'
  assert.equal(await image.evaluate(img => getComputedStyle(img).clipPath.startsWith('polygon(')), hex)
  const raster = await page.locator('.rn-grid > canvas').count()
  if (raster) {
    const alpha = await page.locator('.rn-grid > canvas').first().evaluate(canvas => {
      const ctx = canvas.getContext('2d')
      function sample(x, y) {
        const rect = document.querySelector('[data-cell="' + x + ',' + y + '"]').getBoundingClientRect()
        const block = canvas.getBoundingClientRect()
        const left = Math.round((rect.x + rect.width * .28 - block.x) / block.width * canvas.width)
        const top = Math.round((rect.y + rect.height * .28 - block.y) / block.height * canvas.height)
        const size = Math.round(rect.width * .44 / block.width * canvas.width)
        const data = ctx.getImageData(left, top, size, size).data
        const values = data.filter((_, n) => n % 4 === 3)
        return { min: Math.min(...values), max: Math.max(...values) }
      }
      // Count pixels of one shared square edge away from hatching and labels.
      const unit = Math.round(canvas.width * document.querySelector('[data-cell]').offsetWidth /
        canvas.getBoundingClientRect().width)
      const scan = ctx.getImageData(unit - 4, Math.floor(unit / 2), 8, 1).data
      const border = scan.filter((v, i) => i % 4 === 3 && v > 32).length
      return { clear: sample(0, 0), wall: sample(5, 1), border }
    })
    if (!hex) assert.equal(alpha.border, Math.max(1, Math.round(await page.evaluate(() => devicePixelRatio))),
      'По общему ребру квадратов должна проходить одна линия')
    assert.ok(alpha.clear.max < 20, 'Сплошной настил закрыл картинку')
    assert.ok(alpha.wall.max < 130 && alpha.wall.max > alpha.wall.min, 'Нужна лёгкая штриховка преграды')
  } else {
    const color = await at(cell(0, 0)).evaluate(el => getComputedStyle(el).backgroundColor)
    assert.match(color, /rgba\(|color\(/)
    assert.equal(await page.locator('.rn-grid .rn-cell > svg').count(), 0, 'Значок покрытия над картинкой')
    if (hex) {
      assert.match(await at(cell(5, 1)).evaluate(el => getComputedStyle(el).backgroundImage), /repeating-linear-gradient/)
      assert.match(await at(cell(1, 1)).evaluate(el => getComputedStyle(el, '::after').backgroundImage), /linear-gradient/)
      assert.equal(await at(cell(6, 1)).locator('.rn-price').count(), 0)
    } else {
      const border = await at(cell(0, 0)).evaluate(el => {
        const css = getComputedStyle(el)
        return [css.borderLeftColor, css.borderRightColor]
      })
      assert.notEqual(border[0], border[1])
    }
  }
}

async function notes(t) {
  const { page, at, click, dispatch, point, drag, see, key } = t
  await click(tool('mark'))
  await at(cell(3, 3)).focus()
  await key('ArrowUp')
  await see(cell(3, 2) + ':focus')
  await key('ArrowDown')
  await see(cell(3, 3) + ':focus')
  await key('Enter')
  await at(tool('markText')).fill('Обход справа')
  const marked = await dispatch(() => click(tool('saveMark')))
  assert.deepEqual(marked.map.marks, [{ x: 3, y: 3, text: 'Обход справа', shared: false }])
  await see(cell(3, 3) + ' .rn-pin')
  await click(cell(3, 3) + ' .rn-pin')
  assert.equal(await at(tool('markText')).inputValue(), 'Обход справа')
  await key('Escape')
  const start = await point(2, 2), end = await point(4, 3)
  await click(tool('place'))
  const placed = await dispatch(() => drag(start, end))
  assert.deepEqual(placed.entities.p1.position, xy(4, 3))
  await see(cell(4, 3) + '.rn-mark')
  await key('Escape')
  const before = t.commands.length
  await drag(end, start, { cancel: true })
  assert.equal(t.commands.length, before)
  assert.equal(await page.locator('.rn-drag-ghost').count(), 0)
}

async function ink(t) {
  const { page, click, dispatch, drag, see, key, point, commands } = t
  await click(tool('draw'))
  await click('[data-ink=arrow]')
  await click('[data-ink=straight]')
  const from = await point(1, 1), to = await point(3, 2)
  const count = commands.length, checked = t.checks.length
  await drag(from, to, { cancel: true })
  assert.equal(commands.length, count)
  assert.equal(t.checks.length, checked, 'Отмена рисунка не должна проверять шаг на клетку отпускания')
  assert.equal(await page.locator('.rn-picker').count(), 0)
  assert.deepEqual(errors, [])
  await click(tool('draw'))
  await dispatch(() => drag(from, to))
  const cmd = commands.at(-1)
  assert.equal(cmd.kind, 'sketch')
  assert.equal(cmd.line.shape, 'arrow')
  for (const [name, target] of [['from', xy(1, 1)], ['to', xy(3, 2)]]) {
    const real = cmd.line[name], expected = cellCenter(hex, target)
    close(real.x, expected.x, .025)
    close(real.y, expected.y, .025)
  }
  await see('.rn-ink-layer [data-ink-id]')
  await key('Escape')
  await click(tool('zoomIn'))
  await frame(page)
  const svg = await page.locator('.rn-ink-layer [data-ink-id] path').first().evaluate(node => {
    const pt = node.getPointAtLength(0).matrixTransform(node.getScreenCTM())
    return [pt.x, pt.y]
  })
  const at = await point(1, 1)
  close(svg[0], at[0], 1.8)
  close(svg[1], at[1], 1.8)
  await click(tool('draw'))
  await click('[data-ink=eraser]')
  await dispatch(() => page.mouse.click(...at))
  assert.equal(commands.at(-1).op, 'remove')
  await t.gone('[data-ink-id]')
  await key('Escape')
  await click(tool('zoomFit'))
}

async function steps(t) {
  const { page, at, click, point, see, key, drag, checks, confirm } = t
  await click('[data-action=Walk]')
  await page.waitForFunction(() => document.querySelectorAll('.rn-cell.rn-allowed').length === 6)
  assert.deepEqual(new Set(await page.locator('.rn-cell.rn-allowed').evaluateAll(nodes => nodes.map(n => n.dataset.cell))),
    new Set(['1,1', '2,1', '3,2', '2,3', '1,3', '1,2']))
  assert.ok(checks.some(c => c.kind === 'cells' && c.cells.length === 6))
  await key('Escape')
  await click('[data-action=Signal]')
  await at(cell(3, 3)).hover()
  await page.waitForFunction(() => document.querySelectorAll('.rn-area').length === 7)
  await key('Escape')
  await drag(await point(2, 2), await point(3, 3))
  await see(tool('confirm') + ':enabled')
  assert.match(await at(tool('confirm')).innerText(), /Пройти маршрут/)
  assert.equal(await page.locator('.rn-cell.rn-trail').count(), 2)
  assert.match(await at('.rn-preview').innerText(), /Шагов 2 · Цена пути · Энергия 2/)
  assert.match(await at('.rn-move-hint').innerText(), /после шага/)
  const button = await at(tool('confirm')).boundingBox()
  assert.ok(button.y >= 0 && button.y + button.height <= page.viewportSize().height)
  const moved = await confirm()
  assert.equal(t.commands.at(-1).kind, 'route')
  assert.deepEqual(moved.entities.p1.position, xy(3, 3))
  assert.equal(moved.entities.p1.fields.steps, 2)
  assert.equal(moved.entities.p1.fields.energy, 1000)
  await t.gone('.rn-moving')
  await click(cell(4, 2))
  await see(tool('confirm') + ':enabled')
  assert.equal(t.commands.at(-1).kind, 'route')
  assert.match(await at('.rn-preview').innerText(), /Цена пути · Энергия 1/)
  const next = await confirm()
  assert.equal(t.commands.at(-1).kind, 'action')
  assert.deepEqual(next.entities.p1.position, xy(4, 2))
  assert.equal(next.entities.p1.fields.steps, 3)
  assert.equal(next.entities.p1.fields.energy, 1000)
  await t.gone('.rn-moving')
}

async function atlas(t) {
  const { page, click, confirm, see, gone, key } = t
  const change = async () => { await click('[data-action=Door]'); return confirm() }
  const square = await change()
  assert.equal(square.map.grid, undefined)
  assert.equal(square.map.board.id, 'bay')
  await gone('.rn-grid[data-grid=hex]')
  await see('.rn-grid.rn-raster')
  await frame(page)
  await backdrop(t)
  for (let i = 0; i < 7 && await page.locator('.rn-grid.rn-raster').count(); i++) {
    await click(tool('zoomIn'))
    await frame(page)
  }
  await see('.rn-grid:not(.rn-raster)')
  await click(tool('center'))
  await frame(page)
  await backdrop(t)
  const b = await t.at(cell(1, 1)).boundingBox()
  close(b.width, b.height)
  const before = t.commands.length, checked = t.checks.length
  await click(tool('center'))
  await key('q')
  await frame(page)
  assert.equal(t.commands.length, before)
  assert.equal(t.checks.length, checked)
  assert.equal(await page.locator('.rn-toast.rn-error:visible').count(), 0)
  const previous = await change()
  assert.equal(previous.map.board.id, 'plaza')
  assert.equal(previous.map.grid, 'hex')
  await see('.rn-grid[data-grid=hex].rn-raster')
  if (previous.role === 'player') {
    await gone('.rn-map-background')
    assert.equal(await page.locator('.rn-grid.rn-has-background').count(), 0)
    assert.equal(await page.locator('.rn-cell.rn-unknown :is(.rn-portrait,.rn-price,.rn-pin)').count(), 0)
  } else await backdrop(t)
}

// Delay a real request before it reaches the loopback host. The server
// position must stay unchanged, even after the portrait finishes moving.
async function prediction(t, host) {
  const { page, point, click, dispatch, key, see, gone } = t
  await click(tool('center'))
  const from = await point(4, 2), to = await point(4, 1)
  let release
  const gate = new Promise(resolve => { release = resolve })
  await page.route('**/api/dispatch', async route => {
    await gate
    await route.continue()
  }, { times: 1 })
  const pending = dispatch(() => key('ArrowUp'))
  try {
    await see(cell(4, 2) + '[data-predicted="4,1"]')
    await page.locator('[data-predicted] .rn-portrait').evaluate(async el => {
      await Promise.all(el.getAnimations().map(anim => anim.finished))
    })
    for (const zoom of [false, true]) {
      if (zoom) { await click(tool('zoomIn')); await frame(page) }
      const center = await point(4, 1)
      // Since 0.9.4 the face is lifted inside its cell to make room for a
      // name. Check translation of the full footprint with the same 1px tolerance.
      const face = await page.locator('[data-predicted] .rn-portrait').evaluate(el => {
        const { x, y, width, height } = el.getBoundingClientRect()
        const style = getComputedStyle(el)
        const lift = (parseFloat(style.marginBottom) - parseFloat(style.marginTop)) / 2
        return { x: x + width / 2, y: y + height / 2 + lift, lift }
      })
      close(face.x, center[0], 1)
      close(face.y, center[1], 1)
      assert.ok(Math.abs(face.lift) < (await page.locator(cell(4, 1)).boundingBox()).height * .15)
      assert.deepEqual(host.status().view.entities.p1.position, xy(4, 2))
      const here = await point(4, 2)
      const hit = await page.evaluate(points => points.map(([x, y]) =>
        document.elementFromPoint(x, y)?.closest('[data-cell]')?.dataset.cell), [here, center])
      assert.deepEqual(hit, ['4,2', '4,1'])
    }
    assert.ok(to[0] > from[0] && to[1] < from[1])
  } finally {
    release()
    await pending
  }
  await gone('[data-predicted]')
  await gone('.rn-moving')
  assert.deepEqual(host.status().view.entities.p1.position, xy(4, 1))
  await click(tool('zoomFit'))
  await click(tool('center'))
  const down = await dispatch(() => key('ArrowDown'))
  assert.deepEqual(down.entities.p1.position, xy(4, 2))
  await gone('.rn-moving')
}

async function bindings(t) {
  const { page, at, key, click, see, gone, dispatch } = t
  const step = async (code, x, y) => {
    const next = await dispatch(() => key(code))
    assert.deepEqual(next.entities.p1.position, xy(x, y))
    await gone('.rn-moving')
  }
  await click(tool('center'))
  // The implicit diagonals have to work on a fresh profile before a save.
  await step('q', 3, 1)
  await step('c', 4, 2)
  const count = t.commands.length
  await key('F1')
  await see('.rn-dialog')
  assert.match(await at('.rn-dialog').innerText(), /↖ Q\s+↗ E\s+↙ Z\s+↘ C/)
  await key('q')
  await key('Escape')
  await gone('.rn-dialog')
  await key('Control+Enter')
  await see('.rn-chat input')
  await page.keyboard.type('qezc')
  assert.equal(await at('.rn-chat input').inputValue(), 'qezc')
  await key('Escape')
  await click(tool('center'))
  await key('k')
  const nw = '[data-bind=northwest]', ne = '[data-bind=northeast]'
  await see(nw)
  for (const [id, code] of Object.entries({ northwest: 'Q', northeast: 'E', southwest: 'Z', southeast: 'C' })) {
    assert.ok((await at('[data-bind=' + id + ']').innerText()).includes(code))
  }
  await click(nw)
  await key('e')
  await see(tool('swapKeys'))
  assert.equal(await at(tool('saveKeys')).isEnabled(), false)
  await click(tool('swapKeys'))
  assert.match(await at(ne).innerText(), /Q/)
  await click(tool('resetKeys'))
  await click(nw)
  await key('x')
  await click(tool('saveKeys'))
  await gone('.rn-keymap')
  await click(tool('center'))
  await key('q')
  await frame(page)
  assert.equal(t.commands.length, count)
  await step('x', 3, 1)
  await step('c', 4, 2)
  await step('e', 4, 1)
  await step('z', 4, 2)
  await key('k')
  await see(nw)
  assert.match(await at(nw).innerText(), /X/)
  await click(tool('resetKeys'))
  await click(tool('saveKeys'))
  await gone('.rn-keymap')
  await click(tool('center'))
  await step('q', 3, 1)
  await step('c', 4, 2)
}

async function fight(t, host) {
  const { page, at, click, key, dispatch, see } = t
  const started = await host.dispatch({ kind: 'mode', mode: 'Fight', participants: ['p1'] })
  assert.ok(started.ok, started.message)
  await see(tool('endTurn'))
  await click(tool('center'))
  const before = t.commands.length
  const actor = host.status().view.entities.p1
  await key('q')
  await see(tool('confirm') + ':enabled')
  await see(cell(3, 1) + '.rn-target')
  assert.equal(await page.locator('[data-predicted]').count(), 0)
  assert.equal(t.commands.length, before)
  assert.deepEqual(host.status().view.entities.p1.position, xy(4, 2))
  assert.match(await at('.rn-preview').innerText(), /Энергия −1/)
  assert.equal(await page.locator('.rn-move-hint').count(), 0)
  assert.equal(actor.fields.energy, 1000)
  const after = await dispatch(() => key('Enter'))
  assert.equal(after.turns.mode, 'turns')
  assert.deepEqual(after.entities.p1.position, xy(3, 1))
  assert.equal(after.entities.p1.fields.energy, 999)
  assert.equal(after.entities.p1.fields.steps, actor.fields.steps + 1)
  assert.equal(t.commands.length, before + 1)
}

const host = createRunnerService()
let browser, server
try {
  const source = await project()
  const build = buildProject(source)
  host.open(createSession(build, { seed: 903 }), build)
  const password = randomUUID()
  const { endpoint } = await host.host({ host: '127.0.0.1', port: 0, name: 'Мастер', password })
  server = await serveRunner({ port: 0, desktopPort: endpoint.port })
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true, args: [
    '--disable-background-networking', '--disable-sync', '--disable-component-update', '--disable-extensions',
    '--no-default-browser-check', '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ] })
  const gm = await table(browser, server, { width: 1366, height: 768 }, 1.25)
  await openLocal(gm, server, source)
  await backdrop(gm)
  await camera(gm)
  console.log('Камера, проекция, край карты, масштаб DOM и Canvas')
  await notes(gm)
  await atlas(gm)
  console.log('Ведущий, подложка, отметка, расстановка, смена доски')
  await gm.page.close()

  const player = await table(browser, server, { width: 1024, height: 600 })
  const { page, at, response, click, see, gone } = player
  await page.goto(server.url + '?join=' + endpoint.port)
  await at('.rn-overlay input[name=name]').fill('Путник')
  await at('.rn-overlay input[name=password]').fill(password)
  const { status } = await response('join', () => click(tool('join')))
  assert.equal(status.view.role, 'player')
  assert.equal(status.view.map.background, undefined)
  assert.equal(status.portraits?.art, undefined)
  await see('.rn-cell.rn-unknown')
  assert.equal(await page.locator('.rn-map-background,.rn-piece').count(), 0)
  const assigned = await host.dispatch({ kind: 'assign', actor: 'p1', player: status.me })
  assert.ok(assigned.ok, assigned.message)
  await see(cell(2, 2) + '.rn-mine')
  await gone('.rn-map-background')
  await projection(player)
  await ink(player)
  console.log('Гость TLS, туман, отмена, штрих и ластик после зума')
  await steps(player)
  await prediction(player, host)
  console.log('Шесть соседей, область, маршрут, прогноз и масштаб при задержке ответа')
  await bindings(player)
  await atlas(player)
  console.log('Диагонали, чат, переназначение, смена сетки и видимости фона')
  await fight(player, host)
  console.log('В бою цена подтверждается отдельно, нет прогнозного движения')
  assert.deepEqual(errors, [])
} catch (error) {
  console.error('Ошибки страницы', errors)
  throw error
} finally {
  await browser?.close()
  await server?.close()
  host.close()
}
