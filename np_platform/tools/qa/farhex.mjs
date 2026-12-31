// Real browser input. Only the Runner UI can change this table or its camera.
// Set PLAYWRIGHT_PATH and BROWSER_PATH. NP_WEB_DIR may point to a staged Runner Web.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { serveRunner } from './web-target.mjs'
import { measurePan } from '../../packages/runner/qa/map-pan.mjs'
import { cell, frame, point, table, tool } from '../../packages/runner/qa/map-table.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const folder = process.argv.find(arg => arg.startsWith('--guide-screens='))?.slice('--guide-screens='.length)
const roles = folder || process.argv.includes('--player') ? ['player']
  : process.argv.includes('--gm') ? ['gm'] : ['player', 'gm']
const actor = 'ada', walk = 'Шаг'
const entry = '[data-story="farhex"]'
const action = name => '[data-action="' + name + '"]:visible'
const xy = (x, y) => ({ x, y })
const nameOf = ({ x, y }) => x + ',' + y
const matches = (a, b) => a.x === b.x && a.y === b.y
const columns = 128, rows = 96
const home = xy(4, 4), corner = xy(0, 0), end = xy(127, 95)
const clip = (n, low, high) => Math.min(high, Math.max(low, n))
const stepY = Math.sqrt(3) / 2

// Independent odd-r oracle. Neither the renderer nor Engine supplies these coordinates.
function center(rect, { x, y }) {
  return [rect.left + (x + .5 + (y % 2) / 2) * rect.unit,
    rect.top + (y * stepY + 1 / Math.sqrt(3)) * rect.unit]
}
function distance(a, b) {
  const x = a.x - Math.floor(a.y / 2) - b.x + Math.floor(b.y / 2)
  const y = a.y - b.y
  return (Math.abs(x) + Math.abs(y) + Math.abs(x + y)) / 2
}
const geometry = t => t.at('.rn-scroll').evaluate(el => {
  const grid = el.querySelector('.rn-grid')
  const rect = grid.getBoundingClientRect()
  const box = el.getBoundingClientRect()
  return { left: rect.x, top: rect.y, unit: grid.querySelector('.rn-cell').offsetWidth,
    x: el.scrollLeft, y: el.scrollTop, maxX: el.scrollWidth - el.clientWidth, maxY: el.scrollHeight - el.clientHeight,
    cx: box.left + el.clientWidth / 2, cy: box.top + el.clientHeight / 2, w: el.clientWidth, h: el.clientHeight }
})

async function capture(t, id, ...targets) {
  if (!t.record) return
  const { page } = t
  await page.mouse.move(2, 1)
  await frame(page)
  const content = await page.locator('body').innerText()
  assert.doesNotMatch(content, /127\.0\.0\.1|localhost:\d+|file:\/\/\/|[A-Z]:\\Users\\/i)
  const boxes = []
  for (const selector of targets) {
    const target = t.at(selector)
    await target.waitFor()
    const box = await target.boundingBox()
    assert.ok(box && box.width > 0 && box.height > 0 && box.x >= 0 && box.y >= 0 &&
      box.x + box.width <= 1367 && box.y + box.height <= 769, id + ' · ' + selector + ' ' + JSON.stringify(box))
    assert.ok(await target.evaluate(node => {
      const rect = node.getBoundingClientRect()
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
      return node.contains(hit)
    }), id + ' · ' + selector)
    boxes.push(box)
  }
  const bytes = await page.screenshot()
  assert.equal(bytes.readUInt32BE(16), 1366)
  assert.equal(bytes.readUInt32BE(20), 768)
  const path = join(folder, 'fh51-' + id)
  await writeFile(path + '.png', bytes, { flag: 'wx' })
  await writeFile(path + '.json', JSON.stringify(boxes), { flag: 'wx' })
}

// Middle-button drags never start on a floating window. Check movement in both
// axes against the actual scroll limits, including a deliberate overshoot.
async function pan(t, dx, dy, steps = 8, held) {
  const { page } = t
  const r = await geometry(t)
  assert.ok(Math.abs(dx) <= r.w * .84 && Math.abs(dy) <= r.h * .84)
  await page.mouse.move(r.cx + dx / 2, r.cy + dy / 2)
  await page.mouse.down({ button: 'middle' })
  try {
    await page.mouse.move(r.cx - dx / 2, r.cy - dy / 2, { steps })
    await frame(page)
    const next = await geometry(t)
    for (const [pos, value] of [['x', clip(r.x + dx, 0, r.maxX)], ['y', clip(r.y + dy, 0, r.maxY)]])
      assert.ok(Math.abs(next[pos] - value) < 2, 'СКМ ' + pos + ' · ' + next[pos] + ' / ' + value)
    if (held) await held(next)
  } finally { await page.mouse.up({ button: 'middle' }) }
}

async function reach(t, pos, centered = false) {
  for (let i = 0; i < 12; i++) {
    const r = await geometry(t)
    const [x, y] = center(r, pos)
    const dx = clip(x - r.cx, -r.x, r.maxX - r.x)
    const dy = clip(y - r.cy, -r.y, r.maxY - r.y)
    const visible = Math.abs(x - r.cx) < r.w / 2 - r.unit && Math.abs(y - r.cy) < r.h / 2 - r.unit
    if ((!centered && visible) || Math.hypot(dx, dy) < 7) {
      const selector = cell(pos.x, pos.y)
      await t.at(selector).waitFor()
      const [u, v] = await point(t.page, selector)
      assert.ok(Math.abs(x - u) < 1 && Math.abs(y - v) < 1, 'Геометрия ' + nameOf(pos))
      return [x, y]
    }
    await pan(t, clip(dx, -.7 * r.w, .7 * r.w), clip(dy, -.7 * r.h, .7 * r.h))
  }
  assert.fail('Не удалось показать ' + nameOf(pos))
}

async function wheel(t, pos, direction) {
  const r = await geometry(t)
  const [x, y] = center(r, pos)
  await t.page.mouse.move(x, y)
  await t.page.mouse.wheel(0, direction * 120)
  await frame(t.page)
  const next = await geometry(t)
  const [u, v] = center(next, pos)
  if (next.x > 1 && next.x < next.maxX - 1) assert.ok(Math.abs(x - u) < 2, 'Горизонтальный якорь')
  if (next.y > 1 && next.y < next.maxY - 1) assert.ok(Math.abs(y - v) < 2, 'Вертикальный якорь')
  return next.unit
}

async function menu(t, pos, coords) {
  await t.page.mouse.click(...coords, { button: 'right' })
  const box = t.at('.rn-target-menu')
  await box.waitFor()
  assert.equal(await box.getAttribute('aria-label'), 'Клетка ' + pos.x + ', ' + pos.y)
  await t.page.keyboard.press('Escape')
  await t.at(cell(pos.x, pos.y) + ':focus').waitFor()
}

async function camera(t, phase, direction) {
  const { page, commands } = t
  const before = commands.length
  const r = await geometry(t)
  assert.equal(r.unit, 24)
  const dx = direction * Math.floor(r.w * .68), dy = direction * Math.floor(r.h * .62)
  const metrics = await measurePan(page, async () => {
    await pan(t, dx, dy, 28)
    await pan(t, -dx, -dy, 28)
  })
  const { start, ...stats } = metrics
  assert.ok(Math.abs(start.x - stats.x) < 2 && Math.abs(start.y - stats.y) < 2)
  assert.ok(stats.scrolls > 10 && stats.cells < 2500)
  assert.ok(Number.isInteger(stats.longTasks), 'Браузер должен поддерживать PerformanceObserver longtask')
  assert.equal(commands.length, before)
  console.log(JSON.stringify({ role: t.role, viewport: page.viewportSize().width, phase, unit: r.unit, ...stats }))
}

async function seams(t) {
  const { page, at, commands } = t
  const r = await geometry(t)
  await camera(t, 'start', 1)
  // Move the previous hit window out of range; the gesture back resolves an
  // exposed cell before deferred buttons can be populated.
  const dx = Math.floor(r.w * .7), dy = Math.floor(r.h * .64)
  await pan(t, dx, dy)
  const near = xy(5, 4)
  await at(cell(5, 4)).waitFor({ state: 'detached' })
  let exposed
  await pan(t, -dx, -dy, 10, async current => {
    assert.equal(await at(cell(5, 4)).count(), 0)
    exposed = center(current, near)
  })
  await menu(t, near, exposed)
  await pan(t, -48, -42)
  const edge = await geometry(t)
  assert.ok(edge.x === 0 && edge.y === 0)
  const top = center(edge, corner)
  await menu(t, corner, top)
  // In the clipped tip outside the first hex a right click cannot snap to (0,0).
  await page.mouse.click(edge.left + 1, edge.top + 1, { button: 'right' })
  assert.equal(await page.locator('.rn-target-menu').count(), 0)
  // Raster block boundaries at multiples of 16. Test both sides of the
  // vertical and oblique edges without relying on the renderer's hit test.
  const light = p => t.view.map.tiles[p.y][p.x] > 0
  for (const pair of [i => [xy(15, i), xy(16, i)], i => [xy(i, 15), xy(i + 1, 16)]]) {
    const seam = Array.from({ length: 10 }, (_, n) => pair(n + 2)).find(ps => ps.every(light))
    assert.ok(seam, 'Нет видимых соседей у границы блока')
    const [a, b] = seam
    const p = await reach(t, a, true)
    const q = center(await geometry(t), b)
    for (const [pos, f] of [[a, .37], [b, .63]]) {
      await menu(t, pos, p.map((c, i) => c * (1 - f) + q[i] * f))
    }
    assert.equal(await wheel(t, a, -1), 30)
    assert.equal(await wheel(t, a, 1), 24)
  }
  await at(tool('center')).click()
  assert.equal(commands.length, 0)
}

async function loadTable(t) {
  const { page, at, role } = t
  if (page.viewportSize().width === 1366) await page.emulateMedia({ reducedMotion: 'no-preference' })
  const search = '.np-shelf-search [type=search]'
  if (t.record || page.viewportSize().width === 1024) await at(search).fill('0.9.51')
  await at(entry).click()
  assert.equal(await at('#story-title').innerText(), 'Сад солёного ветра')
  const launch = role === 'player' ? '[data-operation=practice]' : '[data-operation=play]'
  await capture(t, 'start', search, entry, launch)
  const { status } = await t.response(role === 'player' ? 'practice' : 'example', () => at(launch).click())
  assert.equal(status.view.role, role)
  if (role === 'player') {
    assert.equal(status.practice, true)
    assert.equal(status.connection, 'client')
    assert.ok(status.view.entities[actor].controlled)
  } else assert.equal(status.connection, 'local')
  return status.view
}

function checkFog(t) {
  if (t.role !== 'player') return
  const { map, entities } = t.view
  const pos = entities[actor].position
  let horizon = 0
  for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
    const level = map.fog.rows[y][x]
    assert.equal(map.tiles[y][x] == null, level === '0')
    if (level === '2') horizon = Math.max(horizon, distance(pos, xy(x, y)))
  }
  assert.equal(horizon, 18)
  assert.equal(map.fog.rows[pos.y][pos.x], '2')
  if (distance(pos, home) > 18) assert.equal(map.fog.rows[4][4], '1')
}

async function fogBoundary(t) {
  if (t.role !== 'player') return
  const { map } = t.view
  assert.equal(map.fog.rows[4].slice(22, 24), '20')
  assert.deepEqual(map.zones.map(z => z.id), ['cleft'])
  const hidden = xy(23, 4)
  const target = await reach(t, hidden)
  const node = t.at(cell(23, 4) + '.rn-unknown')
  await node.waitFor()
  for (const attr of ['data-terrain', 'data-zone-count', 'data-mark']) assert.equal(await node.getAttribute(attr), null)
  assert.equal(await node.locator('img').count(), 0)
  await t.page.mouse.click(...target, { button: 'right' })
  assert.equal(await t.page.locator('.rn-target-menu').count(), 0)
  await t.at(tool('center')).click()
}

async function trail(t, waypoint) {
  const count = t.commands.length
  await t.at('[data-panel="trail"]:visible').click()
  const guide = t.at('dialog[open][data-character-panel="ada"]')
  await guide.waitFor()
  assert.ok((await guide.innerText()).includes(waypoint), waypoint)
  await t.page.keyboard.press('Escape')
  await guide.waitFor({ state: 'hidden' })
  assert.equal(t.commands.length, count)
}

async function start(t) {
  const { page, at } = t
  const view = t.view = await loadTable(t)
  const { map } = view
  assert.equal(map.grid, 'hex')
  assert.equal(map.tiles.length, rows)
  assert.ok(map.tiles.every(row => row.length === columns))
  assert.deepEqual(view.entities[actor].position, home)
  assert.equal(view.turns.mode, 'free')
  assert.equal(map.tiles[4][5], 1)
  assert.equal(map.tiles[4][7], 0)
  if (t.role === 'player') {
    assert.equal(map.tiles[95][127], null)
    assert.equal(map.fog.rows[95][127], '0')
    assert.equal(map.fog.rows[4][4], '2')
  }
  checkFog(t)
  await at(cell(4, 4) + '.rn-mark').waitFor()
  await at('.rn-grid.rn-raster').waitFor()
  assert.equal(await at('.rn-grid').getAttribute('data-labels'), 'auto')
  const mini = at(tool('overview'))
  if (await mini.getAttribute('aria-pressed') === 'true') await mini.click()
  await at('.rn-overview').waitFor({ state: 'hidden' })
  await page.waitForFunction(() => document.querySelector('.rn-grid .rn-mark .rn-portrait img')?.naturalWidth > 0)
  await trail(t, '(14, 4)')
  await capture(t, 'scale', cell(4, 4), tool('zoomOut'), action(walk))
  await wheel(t, home, 1)
  for (let i = 0; i < 7 && (await geometry(t)).unit > 24; i++) await at(tool('zoomOut')).click()
  assert.equal(await wheel(t, home, 1), 24)
  await at(tool('center')).click()
  await frame(page)
  await seams(t)
  await fogBoundary(t)
  const [checked] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/api/check') && r.request().postDataJSON().kind === 'cells'),
    at(action(walk)).click(),
  ])
  await page.waitForFunction(() => document.querySelectorAll('.rn-cell.rn-allowed').length === 6)
  const neighbors = await page.locator('.rn-cell.rn-allowed').evaluateAll(nodes => nodes.map(n => n.dataset.cell))
  assert.deepEqual(neighbors.sort(), ['3,3', '3,4', '3,5', '4,3', '4,5', '5,4'])
  const hints = (await checked.json()).result.cells
  assert.equal(hints.length, 6)
  assert.equal(hints.find(p => matches(p, xy(5, 4))).costs[0].amount, 1)
  await capture(t, 'near', cell(5, 4), cell(7, 4))
  await at(cell(5, 4)).click()
  await at(tool('confirm') + ':enabled').waitFor()
  assert.match(await at('.rn-preview').innerText(), /Цена пути/)
  assert.equal(t.commands.length, 0)
  await at(cell(7, 4)).click()
  await at('.rn-picker .rn-negative').waitFor()
  assert.ok(await at(tool('confirm')).isDisabled())
  await page.keyboard.press('Escape')
  await at('.rn-picker').waitFor({ state: 'detached' })
  assert.equal(t.commands.length, 0)
}

async function send(t, perform) {
  const before = t.commands.length, revision = t.view.revision
  t.view = await t.command(perform)
  await t.at('.rn-picker').waitFor({ state: 'detached' })
  await t.at('.rn-grid .rn-moving').waitFor({ state: 'hidden' })
  await frame(t.page)
  assert.equal(t.commands.length, before + 1)
  assert.equal(t.view.revision, revision + 1)
  assert.equal(t.commands.at(-1).actor, actor)
  return t.commands.at(-1)
}

async function travel(t, dest, image) {
  const { page, at, view } = t
  const old = view.entities[actor].position
  const target = await reach(t, dest)
  const hit = await page.evaluate(([x, y]) => {
    const node = document.elementFromPoint(x, y)
    return node?.closest('[data-cell]')?.dataset.cell ??
      [node?.className, node?.dataset.runner, node?.getAttribute('aria-label'), node?.parentNode.className, x, y].join(' ')
  }, target)
  assert.equal(hit, nameOf(dest), 'Проверка точки до движения · ' + nameOf(dest) + ' · ' + hit)
  const first = image === 'bend'
  if (image && !first) await capture(t, image, cell(dest.x, dest.y))
  async function perform() {
    if (!first) return send(t, () => page.mouse.dblclick(...target))
    await page.mouse.click(...target)
    await at(tool('confirm') + ':enabled').waitFor()
    const preview = await at('.rn-preview').innerText()
    assert.match(preview, /Шагов 12/)
    assert.match(preview, /Силы 14/)
    await capture(t, image, cell(7, 4), cell(14, 4), tool('confirm'))
    return send(t, () => at(tool('confirm')).click())
  }
  const [response, sent] = await Promise.all([
    page.waitForResponse(response => {
      if (!response.url().endsWith('/api/check')) return false
      const cmd = response.request().postDataJSON()
      return cmd.actor === actor && cmd.kind === 'route' && matches(cmd.args, dest)
    }),
    perform(),
  ])
  const { result } = await response.json()
  assert.deepEqual(sent, response.request().postDataJSON())
  assert.ok(result.ok)
  assert.equal(result.revision, view.revision)
  assert.ok(result.path.length >= distance(old, dest))
  let previous = old, cost = 0
  for (const step of result.path) {
    assert.equal(distance(previous, step), 1)
    assert.ok(view.map.tiles[step.y][step.x] > 0, 'Недоступный гекс ' + nameOf(step))
    cost += view.map.tiles[step.y][step.x]
    previous = step
  }
  assert.deepEqual(previous, dest)
  assert.deepEqual(t.view.entities[actor].position, dest)
  assert.deepEqual(result.costs, [{ id: actor, field: 'силы', amount: cost }])
  const before = view.entities[actor].fields, after = t.view.entities[actor].fields
  assert.equal(after.шаги - before.шаги, result.path.length)
  assert.equal(before.силы - after.силы, cost)
  assert.equal(after.расход - before.расход, cost)
  if (first) {
    assert.ok(!result.path.some(step => step.y === 4 && step.x === 7))
    assert.ok(result.path.some(step => step.y % 2 === 1))
    assert.ok(result.path.length > 10)
  }
  await at(cell(dest.x, dest.y) + '.rn-mark').waitFor()
  checkFog(t)
  assert.equal(after.обзор, 18)
}

async function performAction(t, name, image) {
  const { at, view } = t
  const selector = action(name)
  await at(selector).click()
  await at(tool('confirm') + ':enabled').waitFor()
  if (image) await capture(t, image, selector, tool('confirm'))
  const sent = await send(t, () => at(tool('confirm')).click())
  assert.equal(sent.kind, 'action')
  assert.equal(sent.action, name)
  const before = view.entities[actor], after = t.view.entities[actor]
  assert.deepEqual(after.position, before.position)
  assert.equal(after.fields.шаги, before.fields.шаги)
  assert.equal(after.fields.расход, before.fields.расход)
  checkFog(t)
  return after.fields
}

async function edgeTrip(t) {
  await travel(t, corner)
  assert.equal(t.view.map.tiles[0][0], 2)
  if (t.role === 'player') {
    assert.equal(t.view.map.fog.rows[4][22], '1')
    assert.ok(t.view.map.tiles[4][22] > 0)
  }
  await t.at(action(walk)).click()
  await t.at('.rn-picker').waitFor()
  await t.page.waitForFunction(() => document.querySelectorAll('.rn-cell.rn-allowed').length === 2)
  const ids = await t.page.locator('.rn-allowed.rn-cell').evaluateAll(nodes => nodes.map(n => n.dataset.cell))
  assert.deepEqual(ids.sort(), ['0,1', '1,0'])
  await t.page.keyboard.press('Escape')
  await travel(t, home)
  if (t.role === 'player') assert.equal(t.view.map.fog.rows[4][22], '2')
}

async function lastCorner(t) {
  // The card should stay interactive without blocking the last hex.
  const { page, at, commands } = t
  const before = commands.length
  // With reduced motion the last double-click can leave the pointer on Ada.
  // Leave the cell before testing a new pointerenter.
  await page.mouse.move(2, 1)
  await at(cell(125, 88)).hover()
  await at('.rn-peek').waitFor()
  const pos = center(await geometry(t), end)
  const target = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.closest('.rn-cell')?.dataset.cell, pos)
  assert.equal(target, nameOf(end))
  await at('.rn-peek button').hover()
  if (t.role === 'gm') await page.keyboard.press('Escape')
  else await page.mouse.move(2, 1)
  await at('.rn-peek').waitFor({ state: 'hidden' })
  const selected = at(cell(125, 88) + '.rn-mark')
  const restore = !(await selected.count())
  if (t.role === 'player') assert.equal(restore, false)
  if (restore) await at('.rn-hero[data-actor="ada"]').click()
  await selected.waitFor()
  console.log(t.role, 'preview', { target, restore })
  await reach(t, end)
  assert.equal(await wheel(t, end, -1), 30)
  assert.equal(await wheel(t, end, 1), 24)
  assert.equal(commands.length, before)
}

async function rest(t) {
  const { page, at, commands } = t
  const target = await reach(t, end)
  assert.equal(t.view.entities[actor].fields.силы, 3)
  const before = commands.length
  await page.mouse.click(...target)
  await at('.rn-picker .rn-negative').waitFor()
  assert.ok(await at(tool('confirm')).isDisabled())
  await page.keyboard.press('Escape')
  assert.equal(commands.length, before)
  const fields = await performAction(t, 'Привал')
  assert.equal(fields.ночи, 1)
  assert.equal(fields.силы, 86)
}

async function journey(t) {
  await start(t)
  const silver = t.page.viewportSize().width === 1024
  if (silver) await edgeTrip(t)
  await travel(t, xy(14, 4), 'bend')
  await travel(t, xy(24, 12), 'ford')
  if (t.role === 'player') {
    await reach(t, home)
    await t.at(cell(4, 4) + '.rn-memory').waitFor()
    await t.at(tool('center')).click()
  }
  await travel(t, xy(36, 20))
  const spring = await performAction(t, 'Набрать', 'spring')
  assert.equal(spring.вода, true)
  assert.equal(spring.силы, 86)
  await trail(t, '(72, 42)')
  await travel(t, xy(48, 28), 'aqueduct')
  await travel(t, xy(60, 38))
  await camera(t, 'middle', 1)
  await travel(t, xy(72, 42))
  const loom = await performAction(t, 'Поймать', 'loom')
  assert.equal(loom.ветер, true)
  assert.equal(loom.силы, 86)
  await trail(t, '(90, 46)')
  await travel(t, xy(84, 52), 'fork')
  if (silver) {
    await travel(t, xy(90, 46))
    const pollen = await performAction(t, 'Собрать')
    assert.equal(pollen.пыльца, true)
    assert.equal(pollen.силы, 60)
  }
  await travel(t, xy(96, 60))
  await travel(t, xy(108, 68), 'dam')
  await travel(t, xy(118, 78))
  // Let the hover delay expire while the pointer stays at the end of the
  // route. Arriving under the pointer must not cover the next destination.
  await t.page.waitForTimeout(420)
  assert.equal(await t.at('.rn-peek:not([hidden])').count(), 0)
  await travel(t, xy(125, 88))
  await lastCorner(t)
  if (silver) await rest(t)
  await travel(t, end, 'garden')
  await camera(t, 'garden', -1)
  const result = await performAction(t, 'Посеять', 'seed')
  const finale = silver ? 'Серебряный сад цветёт!' : 'Янтарный сад цветёт!'
  assert.equal(result.цель, finale)
  assert.equal(result.победа, true)
  assert.equal(result.пыльца, silver)
  assert.equal(result.шаги, silver ? 191 : 172)
  assert.equal(result.расход, silver ? 198 : 174)
  assert.equal(result.силы, silver ? 79 : 3)
  assert.equal(result.ночи, silver ? 1 : 0)
  assert.equal(t.commands.length, silver ? 20 : 15)
  await t.page.getByText(finale, { exact: true }).first().waitFor()
  await trail(t, 'Путь окончен')
  console.log(t.role, t.page.viewportSize().width, finale, result.шаги, result.расход, result.силы, t.commands.length)
}

let service, browser
try {
  if (folder) await mkdir(folder, { recursive: true })
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true, args: [
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ] })
  for (const role of roles) {
    for (const [width, height] of (folder ? [[1366, 768]] : [[1366, 768], [1024, 680]])) {
      service = await serveRunner({ port: 0 })
      const t = await table(browser, service, { viewport: { width, height } })
      Object.assign(t, { role, record: !!folder })
      try {
        await journey(t)
      } catch (error) {
        console.error(role, width, height, t.view?.entities[actor]?.position, t.commands.length,
          await t.page.locator('.rn-preview,.rn-toast,.rn-world-feedback').allInnerTexts(),
          t.checks.slice(-4).map(({ kind, action, args }) => ({ kind, action, args })))
        throw error
      } finally { await t.close(); await service.close(); service = null }
    }
  }
} finally {
  await browser?.close()
  await service?.close()
}
