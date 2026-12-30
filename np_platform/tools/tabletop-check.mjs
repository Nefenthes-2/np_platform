// Run from np_platform. Each check gets an independent browser context and
// an ephemeral port. No access to existing profiles or live sessions.
import { strict as assert } from 'node:assert'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { gameController } from '../desktop/game.js'
import { importProject } from '../packages/project/index.js'

const { values } = parseArgs({ options: { desktop: { type: 'boolean' }, web: { type: 'string' }, only: { type: 'string' } } })
const { serveRunner } = await import(values.web
  ? pathToFileURL(resolve(values.web, 'web/server.js'))
  : new URL('../web/server.js', import.meta.url))
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const shots = process.env.NP_SCREENSHOTS
if (shots) await mkdir(shots, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_PATH || undefined })
const service = await serveRunner({ port: 0 })
const errors = [], retiredImages = []
const control = id => '[data-runner="' + id + '"]'
const tab = id => '.rn-side [data-tab="' + id + '"]'
const cell = xy => '[data-cell="' + xy + '"]'
const swatch = id => '[data-ink="' + id + '"]'
const panel = id => '[data-layout-panel="' + id + '"]'
const frame = id => '[data-window="' + id + '"]'
const dock = id => '[data-window-dock="' + id + '"]'
const arrows = '.rn-ink-layer [data-ink-id]'
const visible = 'visible'
const hidden = 'hidden'
const middle = r => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 })
const close = (x, y, d = 2) => assert.ok(Math.abs(x - y) <= d, x + ' expected near ' + y)
const idle = p => p.evaluate(() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(() => ok()))))

async function client() {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, locale: 'ru-RU' })
  page.setDefaultTimeout(7500)
  const commands = []
  const checkConnection = async () => assert.equal(
    await page.locator('#np-note:not([data-info]):visible, #transport[open]').count(), 0)
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message) })
  page.on('response', r => {
    if (r.status() < 400) return
    const path = new URL(r.url()).pathname
    // A newer projection revokes in-flight reads. Only the explicit obsolete
    // image list is expected here. A missing grant or expired tab still fails.
    if (r.status() === 410 && path === '/api/image') {
      retiredImages.push(r.json().then(({ error }) => error, () => 'Unreadable response'))
      return
    }
    errors.push(r.status() + ' ' + path)
  })
  page.on('request', r => { if (r.url().endsWith('/api/dispatch')) commands.push(r.postDataJSON()) })
  const at = s => page.locator(s).first()
  const click = s => at(s).click()
  const key = value => page.keyboard.press(value)
  const see = s => at(s).waitFor({ state: visible })
  const gone = s => at(s).waitFor({ state: hidden })
  const bounds = async s => { await see(s); return at(s).boundingBox() }
  const has = (s, text) => page.locator(s).filter({ hasText: text }).first().waitFor({ state: visible })
  const response = method => page.waitForResponse(r => r.url().endsWith('/api/' + method))
  const shot = async (name, ...selectors) => {
    if (!shots) return
    await idle(page)
    const points = []
    const { width, height } = page.viewportSize()
    for (const selector of selectors) {
      const r = await bounds(selector)
      assert.ok(r && r.x >= 0 && r.y >= 0 && r.x + r.width <= width + 1 &&
        r.y + r.height <= height + 1, selector + ' outside ' + name)
      points.push(r)
    }
    await page.screenshot({ path: join(shots, name + '.png') })
    if (points.length) await writeFile(join(shots, name + '.json'), JSON.stringify(points))
  }
  async function drag(from, to, button = 'left') {
    const start = typeof from === 'string' ? middle(await bounds(from)) : from
    const end = typeof to === 'string' ? middle(await bounds(to)) : to
    await page.mouse.move(start.x, start.y)
    await page.mouse.down({ button })
    await page.mouse.move(end.x, end.y, { steps: 9 })
    await page.mouse.up({ button })
    await idle(page)
  }
  async function practice(key = 'outpost', op = 'practice') {
    await page.goto(service.url)
    await click('[data-story="' + key + '"]')
    const launch = response(op === 'play' ? 'example' : 'practice')
    await click('[data-operation="' + op + '"]')
    const data = await (await launch).json()
    assert.equal(data.status.view.role, op === 'play' ? 'gm' : 'player')
    await see('.rn-sheet .rn-profile')
    await idle(page)
    return data.status
  }
  async function submit(fn) {
    const [r] = await Promise.all([response('dispatch'), fn()])
    const { result, status } = await r.json()
    assert.ok(result.ok, JSON.stringify(result))
    if (status.view.role === 'player') assert.doesNotMatch(JSON.stringify(status), /receipts|seed|password/)
    await gone('.rn-game[aria-busy]')
    await idle(page)
    return status
  }
  async function mark(shape, from, to) {
    await click(swatch(shape))
    return submit(() => drag(cell(from), cell(to)))
  }
  return { page, checkConnection, at, click, key, see, gone, bounds, has, response, shot, drag, practice, submit, commands, mark }
}

async function layout(c) {
  const { page, click, bounds, see, shot, drag, practice, commands, at, gone, key } = c
  await practice()
  const s = '.rn-sea', party = '.rn-party', quick = '.rn-quick', right = '.rn-right'
  const original = await bounds(s)
  assert.ok((await bounds(party)).x < original.x && (await bounds(quick)).y > original.y + original.height)
  await shot('desk', '[data-grab=party]', '[data-grab=quick]', control('layout'))
  const grip = '[data-grab=quick]'
  await drag(grip, { x: 544, y: 170 })
  await see(frame('quick'))
  const q = await bounds(frame('quick'))
  close(q.x + q.width / 2, 544)
  assert.ok((await bounds(s)).height > original.height)
  const corner = frame('quick') + ' .rn-window-grip'
  const initial = middle(await bounds(corner))
  await drag(corner, { x: initial.x + 82, y: initial.y + 43 })
  const resized = await bounds(frame('quick'))
  close(resized.width, q.width + 82)
  close(resized.height, q.height + 43)
  await shot('quick-float', frame('quick') + ' .rn-window-handle', corner, dock('quick'))
  const edge = '[data-resize=right]'
  const a = middle(await bounds(edge))
  const old = await bounds(right)
  await drag(edge, { x: a.x - 42, y: a.y })
  close((await bounds(right)).width, old.width + 42)
  await click('[data-detach=sheet]')
  await see(frame('sheet'))
  await drag(frame('sheet') + ' .rn-window-handle', { x: 731, y: 335 })
  await click(tab('actions'))
  await see('.rn-actions')
  await see(frame('sheet'))
  await shot('two-panels', frame('sheet') + ' .rn-window-handle', tab('actions'), control('layout'))
  const saved = await bounds(frame('sheet'))
  await page.reload()
  await see(frame('quick'))
  await idle(page)
  assert.deepEqual(await bounds(frame('quick')), resized)
  assert.deepEqual(await bounds(frame('sheet')), saved)
  close((await bounds(right)).width, old.width + 42)
  await click(dock('sheet'))
  await click(dock('quick'))
  await gone(frame('quick'))
  const mode = control('layout')
  await click(mode)
  await shot('layout-menu', panel('turn'), '[data-layout=swap]', '[data-layout=reset]')
  await click(panel('turn'))
  await see(frame('turn'))
  await click('[data-layout=swap]')
  await click('[data-layout=mirror]')
  await click('[data-layout=done]')
  assert.ok((await bounds(party)).y > (await bounds(s)).y && (await bounds(quick)).x > (await bounds(s)).x)
  assert.ok((await bounds(right)).x < (await bounds(s)).x)
  await shot('mirrored', frame('turn') + ' .rn-window-handle', mode)
  await click(mode)
  await click('[data-layout=reset]')
  await gone(frame('turn'))
  await idle(page)
  assert.deepEqual(await bounds(s), original)
  for (const name of ['right','toolbar','actions','party','turn','quick']) {
    await click(mode)
    await click(panel(name))
    if (await at('.rn-layout-menu').isVisible()) await key('Escape')
    await see(frame(name))
    await click(dock(name))
    await gone(frame(name))
  }
  // The two communication tools use their existing windows and editors.
  await click(mode)
  await click(panel('chat'))
  await click(panel('journal'))
  await click('[data-layout=done]')
  await see('.rn-floats .rn-chat')
  await see('.rn-floats .rn-log')
  await page.reload()
  await see('.rn-floats .rn-chat')
  await see('.rn-floats .rn-log')
  assert.equal(await page.evaluate(() => document.activeElement.matches('input,textarea')), false)
  await click(mode)
  await click('[data-layout=reset]')
  await gone(frame('journal'))
  await gone(frame('chat'))
  await click(mode)
  await click(panel('right'))
  await click('[data-layout=done]')
  await click(frame('right') + ' [data-detach=sheet]')
  await see(frame('sheet'))
  await click(mode)
  await click('[data-layout=reset]')
  await at('.rn-hero').hover()
  await see('.rn-peek')
  const peek = await bounds('.rn-peek')
  const portrait = await bounds('.rn-hero')
  assert.ok(peek.x >= portrait.x + portrait.width && peek.x < portrait.x + portrait.width + 12)
  close(peek.y, portrait.y)
  await page.mouse.move(8, 8)
  await gone('.rn-peek')
  await click(control('help'))
  const heading = '.rn-dialog-title'
  const start = middle(await bounds(heading))
  await drag(heading, { x: 341, y: start.y })
  const moved = await bounds(heading)
  assert.ok(moved.x < 140)
  await shot('drag-dialog', heading)
  await key('Escape')
  await click(control('help'))
  close((await bounds(heading)).x, moved.x)
  await at(heading).dblclick()
  close(middle(await bounds(heading)).x, start.x)
  await key('Escape')
  assert.equal(commands.length, 0)
  console.log('Layout · drag, resize, reload, swap, mirror, nine floats, nested detach, preview, reset, modal persistence OK')
}

async function teams(c) {
  const { click, see, gone, has, shot, practice, submit, commands, key, page } = c
  const first = await practice()
  assert.equal(first.view.turns.team.nextActor, 'lev')
  await shot('two-choices', control('endTurn'), control('endTeam'))
  await click(control('endTeam'))
  await has('.rn-finish-team', 'Лев')
  await shot('team-question', '.rn-finish-team .rn-note', control('confirmTeam'))
  await key('Enter')
  await gone('.rn-finish-team')
  assert.equal(commands.length, 0)
  await click(control('endTeam'))
  const waiting = await submit(() => click(control('confirmTeam')))
  assert.equal(waiting.view.turns.current, 'opposition')
  assert.equal(waiting.view.revision, first.view.revision + 1)
  assert.equal(waiting.view.journal.at(-1).kind, 'endTeam')
  await see('.rn-waiting')
  await shot('team-response', '.rn-wait-message', '.rn-waiting')
  await has('.rn-turn-cue', '14 → 8')
  await click(tab('journal'))
  await has('.rn-log', 'команд')
  await shot('team-story', '.rn-answered', control('endTurn'))
  const next = await submit(() => key('t'))
  assert.equal(next.view.turns.current, 'lev')
  assert.equal(next.view.turns.team.nextActor, null)
  await gone(control('endTeam'))
  await has(control('endTurn'), 'команды')
  assert.equal(commands.length, 2)
  await page.waitForTimeout(380)
  const second = await submit(() => key('t'))
  assert.equal(second.view.turns.current, 'opposition')
  assert.equal(second.view.turns.round, 2)
  console.log('Teams · safe cancellation, whole team, separate handover, second defensive cycle OK')
}

async function drawing(c) {
  const { page, see, gone, practice, shot, mark, drag, click, submit, commands, key, at, bounds } = c
  const start = await practice()
  await shot('pencil', control('draw'))
  await click(control('draw'))
  await see(frame('ink'))
  await shot('palette', swatch('arrow'), '[data-ink-color="#62D9FF"]', swatch('color'))
  await click('[data-ink-color="#62D9FF"]')
  const one = await mark('arrow', '2,2', '5,2')
  assert.equal(one.view.revision, start.view.revision)
  assert.equal(one.sketches.length, 1)
  assert.equal(one.sketches[0].color.toUpperCase(), '#62D9FF')
  close(one.sketches[0].from.x, 2.5, .04)
  close(one.sketches[0].to.y, 2.5, .04)
  await shot('attack-arrow', cell('2,2'), cell('5,2'))
  await click('[data-ink-color="#FFD166"]')
  const two = await mark('inward', '3,5', '7,5')
  assert.equal(two.sketches.length, 2)
  await at(swatch('color')).fill('#83ed99')
  const three = await mark('line', '1,4', '3,4')
  assert.deepEqual(three.sketches.map(l => l.shape), ['arrow','inward','line'])
  assert.equal(three.sketches.at(-1).color.toUpperCase(), '#83ED99')
  assert.equal(three.view.turns.current, 'ira')
  assert.deepEqual(three.view.entities.ira.position, start.view.entities.ira.position)
  assert.deepEqual(three.view.journal, start.view.journal)
  await shot('ink-map', swatch('inward'), swatch('line'), swatch('undo'))
  const checkScale = async () => {
    const grid = await bounds('.rn-grid'), layer = await bounds('.rn-ink-layer')
    close(layer.width, grid.width)
    close(layer.height, grid.height)
    close(layer.x, grid.x)
    close(layer.y, grid.y)
  }
  await checkScale()
  await click(control('zoomIn'))
  await click(control('zoomIn'))
  await idle(page)
  await checkScale()
  const origin = middle(await bounds('.rn-sea'))
  await drag(origin, { x: origin.x - 100, y: origin.y - 115 }, 'middle')
  await checkScale()
  await click(control('zoomFit'))
  await idle(page)
  await checkScale()
  assert.equal(commands.length, 3)
  await submit(() => click(swatch('undo')))
  await click(swatch('eraser'))
  const hit = middle(await bounds(cell('4,2')))
  const left = await submit(() => page.mouse.click(hit.x, hit.y))
  assert.equal(left.sketches.length, 1)
  assert.equal(left.sketches[0].shape, 'inward')
  await click(swatch('clear'))
  await shot('ink-clear', swatch('cancel'), swatch('confirm'))
  await click(swatch('cancel'))
  assert.equal(commands.length, 5)
  await click(swatch('clear'))
  const empty = await submit(() => click(swatch('confirm')))
  assert.equal(empty.sketches.length, 0)
  assert.equal(empty.view.revision, start.view.revision)
  await mark('line', '1,1', '3,2')
  await key('Escape')
  await gone(frame('ink'))
  await see(arrows)
  await at(cell('5,2')).click({ button: 'right' })
  await see('[data-context-action="Залп"]')
  await key('Escape')
  const next = await submit(() => key('t'))
  assert.equal(next.view.turns.current, 'lev')
  await page.reload()
  await see(arrows)
  await click(control('draw'))
  await page.mouse.click(hit.x, hit.y, { button: 'right' })
  await gone(frame('ink'))
  await gone('.rn-target-menu')
  console.log('Draw · 3 shapes, 3 colors, undo, erase, cancel, clear, pan, scale and reload without changing the world OK')
}

async function small(c) {
  const { page, practice, click, key, shot, see, at } = c
  await practice()
  for (const [width,height] of [[320,568],[390,844],[546,460],[800,440],[821,620],[1024,680],[1152,720],[1366,768]]) {
    if (values.desktop && width < 1024) continue
    await page.setViewportSize({ width, height })
    await idle(page)
    for (const id of ['sheet','actions','journal','chat']) {
      await click(tab(id))
      await see('.rn-page-' + id)
    }
    await click(tab('sheet'))
    await click(control('layout'))
    await click('[data-layout=done]')
    await click(control('draw'))
    await see(frame('ink'))
    await click(swatch('arrow'))
    await key('Escape')
    const invalid = await page.evaluate(() => Array.from(document.querySelectorAll(
      '.rn-hero,.rn-end,.rn-side-tabs,.rn-menu,.rn-captionbar,.rn-toolbar,.rn-quick,.rn-side-page,.rn-handover,.rn-strip,.rn-party,.rn-game'))
      .filter(el => el.getClientRects().length && el.scrollWidth > el.clientWidth + 2 && !['auto','scroll'].includes(getComputedStyle(el).overflowX))
      .map(el => [el.className,el.clientWidth,el.scrollWidth]))
    assert.deepEqual(invalid, [], width + ' ' + JSON.stringify(invalid))
    const rect = await at(control('endTeam')).boundingBox()
    assert.ok(rect.y >= 0 && rect.y + rect.height <= height + 1)
    await shot('layout-' + width)
  }
  console.log('Layout · all tabs, edit, handover and drawing available at the selected sizes OK')
}

// Coordinates are map units, deliberately away from the cell centres.
// The same helper drives a browser on the network and a practice table.
async function trace(c, shape, points, { shift = false } = {}) {
  await c.click(swatch(shape))
  const origin = await c.bounds(cell('0,0'))
  const mouse = c.page.mouse
  const screen = ([x,y]) => [origin.x + origin.width * x, origin.y + origin.height * y]
  if (shift) await c.page.keyboard.down('Shift')
  try {
    return await c.submit(async () => {
      await mouse.move(...screen(points[0]))
      await mouse.down()
      for (const p of points.slice(1)) await mouse.move(...screen(p), { steps: 2 })
      await c.see('[data-ink-preview]')
      await mouse.up()
    })
  } finally { if (shift) await c.page.keyboard.up('Shift') }
}

async function freehand(c) {
  const { practice, click, shot, at, see, key, page, bounds, commands, submit } = c
  const start = await practice('relay')
  await click(control('draw'))
  await see(swatch('freehand') + '[aria-pressed=true]')
  const initial = await at(swatch('mine')).getAttribute('data-ink-default')
  await shot('free-mode', swatch('freehand'), swatch('arrow'), swatch('mine'))
  const arc = [[1.79,1.3],[1.94,1.05],[2.28,.8],[2.72,.65],[3.14,.6],[3.61,.64],[4.02,.82],[4.35,1.19]]
  const first = await trace(c, 'arrow', arc)
  assert.equal(first.sketches.length, 1)
  const [arrow] = first.sketches
  assert.ok(arrow.via.length > 4)
  assert.equal(arrow.color, initial)
  close(arrow.from.x, arc[0][0], .04)
  close(arrow.to.y, arc.at(-1)[1], .04)
  await click('[data-ink-color="#FFD166"]')
  const loop = Array.from({length: 28}, (_,i) => {
    const t = Math.PI * 2 * i / 27
    return [5.5 + 1.26 * Math.cos(t), 3.5 + .68 * Math.sin(t)]
  })
  const second = await trace(c, 'line', loop)
  assert.ok(second.sketches[1].via.length >= 12)
  await click('[data-ink-color="#FF786E"]')
  const third = await trace(c, 'inward', [[8.9,1.86],[8.46,2],[8.12,2.38],[7.95,2.87],[7.94,3.54],[8.05,4.27],[8.36,4.76],[8.87,5.08]])
  assert.equal(third.sketches.length, 3)
  assert.ok(third.sketches[2].via.length >= 3)
  await shot('free-paths', swatch('line'), swatch('inward'), swatch('straight'))
  await click(swatch('mine'))
  await click(swatch('straight'))
  const fourth = await trace(c,'arrow', [[1.69,5.56],[2.8,4.5],[4.15,5.56]])
  assert.equal(fourth.sketches[3].via, undefined)
  assert.equal(fourth.sketches[3].color, initial)
  await click(swatch('freehand'))
  const fifth = await trace(c, 'line', [[6.2,.36],[7.4,1.33],[8.7,.45]], { shift: true })
  assert.equal(fifth.sketches[4].via, undefined)
  assert.deepEqual(fifth.view, start.view)
  await click(swatch('eraser'))
  const grid = await bounds(cell('0,0'))
  const aim = (x,y) => page.mouse.click(grid.x + x * grid.width, grid.y + y * grid.height)
  await aim(5.5, 3.5) // Inside the loop, far from the stroke.
  assert.equal(commands.length, 5)
  const erased = await submit(() => aim(5.5, 2.82))
  assert.equal(erased.sketches.length, 4)
  assert.ok(!erased.sketches.some(s => s.id === second.sketches[1].id))
  await key('Escape')
  const before = await at(arrows + ' path').getAttribute('d')
  await page.reload()
  await see(arrows)
  assert.equal(await at(arrows + ' path').getAttribute('d'), before)
  console.log('Freehand · off-centre arrow, loop, inward curve, straight switch, Shift, seat color, eraser and reload OK')
}

// Two independent browser contexts join a real desktop host over TLS.
// A team belongs to the campaign and need not be owned by one person.
async function guests(west) {
  const east = await client()
  const host = gameController()
  const password = 'relay-ui-local'
  const source = values.web ? await importProject(resolve(values.web, 'relay.npprj'))
    : JSON.parse(await readFile(new URL('../examples/relay.json', import.meta.url), 'utf8'))
  host.play(source, { seed: 1 })
  const { endpoint: { port } } = await host.table.host({ host: '127.0.0.1', name: 'Ведущий', password, port: 0 })
  const web = await serveRunner({ desktopPort: port, port: 0 })
  const dispatch = body => {
    const reply = host.table.dispatch(body)
    assert.ok(reply.ok, reply.message)
  }
  async function seat(c, label, actors) {
    await c.page.goto(web.url + '?join=' + port)
    await c.at('.rn-overlay input[name="name"]').fill(label)
    await c.at('.rn-overlay input[name="password"]').fill(password)
    const joining = c.response('join')
    await c.click(control('join'))
    const { status } = await (await joining).json()
    assert.equal(status.view.role, 'player')
    for (const actor of actors) dispatch({ kind: 'assign', actor, player: status.me })
    await c.see('.rn-sheet[data-actor-id=' + actors[0] + ']')
    // Both editions of Relay use vector emblems, including the packaged
    // .npprj. Waiting for an image here would require a non-existent asset.
    for (const id of actors) {
      await c.see('[data-actor="' + id + '"] .rn-portrait .rn-emblem svg')
      assert.equal(await c.page.locator('[data-actor="' + id + '"] .rn-portrait img').count(), 0)
    }
    await c.checkConnection()
    return status.me
  }
  const lines = (c, n) => c.page.waitForFunction(([selector, size]) =>
    document.querySelectorAll(selector).length === size, [arrows, n])
  try {
    const first = await seat(west, 'Первый', ['ira','lev'])
    const second = await seat(east, 'Второй', ['nina','boris'])
    await east.has('.rn-waiting', 'Ира')
    await west.see(control('endTeam') + ':enabled')
    // An open confirmation may not survive a change of ownership.
    await west.click(control('endTeam'))
    await west.see(control('confirmTeam'))
    dispatch({ kind: 'assign', actor: 'lev', player: second })
    await west.gone(control('confirmTeam'))
    await west.see(control('endTeam') + ':disabled')
    await west.shot('relay-rights', control('endTurn'), control('endTeam'))
    dispatch({ kind: 'assign', actor: 'lev', player: first })
    await west.see(control('endTeam') + ':enabled')
    const before = host.table.save()
    await east.click(control('draw'))
    const eastColor = await east.at(swatch('mine')).getAttribute('data-ink-default')
    await trace(east, 'inward', [[7.2,1.25],[7.74,1.84],[8.18,2.51],[8.21,3.33],[8.02,4.15],[7.67,4.8],[7.18,5.39]])
    await east.key('Escape')
    await lines(west, 1)
    await west.click(control('draw'))
    const westColor = await west.at(swatch('mine')).getAttribute('data-ink-default')
    assert.notEqual(westColor, eastColor)
    await trace(west,'arrow', [[1.85,1.34],[2.33,.81],[2.78,.53],[3.42,.51],[4.07,.75],[4.46,1.26]])
    await lines(east, 2)
    await west.key('Escape')
    await east.click(control('draw'))
    const marker = await east.bounds(cell('0,0'))
    await east.page.mouse.move(marker.x + 2.78 * marker.width, marker.y + .53 * marker.height)
    await east.has('.rn-ink-author', 'Первый')
    await east.shot('relay-ink', '.rn-waiting', '.rn-ink-author', swatch('mine'))
    await east.key('Escape')
    assert.deepEqual(host.table.status().sketches.map(s => s.color), [eastColor, westColor])
    assert.ok(host.table.status().sketches.every(s => s.via?.length))
    for (const c of [east, west]) {
      const palette = await c.page.locator(arrows + ' path[stroke]').evaluateAll(nodes => nodes.map(n => n.getAttribute('stroke')))
      assert.deepEqual(palette, [eastColor, westColor])
    }
    assert.deepEqual(host.table.status().sketches.map(s => s.shape), ['inward','arrow'])
    assert.deepEqual(host.table.save(), before)
    await west.click(control('draw'))
    await west.submit(() => west.click(swatch('undo')))
    await lines(east, 1)
    assert.equal(host.table.status().sketches[0].shape, 'inward')
    await west.key('Escape')
    dispatch({ kind: 'sketch', board: 'relay', op: 'clearAll' })
    await Promise.all([lines(west, 0), lines(east, 0)])
    assert.deepEqual(host.table.save(), before)
    await west.submit(() => west.click(control('endTurn')))
    await east.has('.rn-waiting', 'Лев')
    await west.has(control('endTurn'), 'команды')
    await west.page.waitForTimeout(380)
    await west.submit(() => west.click(control('endTurn')))
    await east.has(control('endTurn'), 'Борис')
    await west.has('.rn-waiting', 'Нина')
    await east.click(control('endTeam'))
    await east.has('.rn-finish-team', 'Борис')
    await east.shot('relay-east', '.rn-finish-team .rn-note', control('confirmTeam'))
    const result = await east.submit(() => east.click(control('confirmTeam')))
    assert.equal(result.view.turns.current, 'ira')
    assert.equal(result.view.turns.round, 2)
    await west.has(control('endTurn'), 'Лев')
    assert.equal(host.table.status().view.revision, before.revision + 3)
    await Promise.all([west.checkConnection(), east.checkConnection()])
    console.log('Relay · two browsers, TLS, split rights, guest drawing out of turn, GM clear, team commands OK')
  } finally {
    await east.page.close()
    await web.close()
    host.close()
  }
}

async function relay(c) {
  const { page, see, at, click, submit, shot, response, has } = c
  await page.goto(service.url)
  await click('[data-story="relay"]')
  await page.evaluate(async () => document.querySelector('#scene-art').decode())
  await shot('relay-shelf', '[data-story="relay"]', '[data-operation="practice"]')
  const launch = response('practice')
  await click('[data-operation="practice"]')
  const status = (await (await launch).json()).status
  assert.equal(status.view.turns.team.label, 'Запад')
  await see(control('endTeam') + ':enabled')
  const step = '[data-context-action="Шаг"]'
  const flag = '.rn-quick [data-action="Флаг"]'
  const confirm = control('confirmTarget')
  async function march(id, x, y) {
    await at(cell(x + ',' + y)).click({ button: 'right' })
    await see(step + ':enabled')
    if (id === 'ira') await shot('relay-post', cell('4,1'), step)
    await click(step)
    await see(confirm + ':enabled')
    if (id === 'ira') await shot('relay-path', confirm)
    const result = await submit(() => click(confirm))
    assert.deepEqual(result.view.entities[id].position, { x,y })
    assert.equal(result.view.entities[id].fields.силы, 0)
  }
  async function pass(id) {
    const status = await submit(() => click(control('endTurn')))
    assert.equal(status.view.turns.current, id)
  }
  async function plant(id) {
    await click(flag)
    const accept = '.rn-picker .rn-primary'
    await see(accept + ':enabled')
    if (id === 'ira') await shot('relay-flag', flag, accept)
    const status = await submit(() => click(accept))
    assert.equal(status.view.entities[id].fields.готов, true)
  }
  await march('ira', 4, 1)
  await shot('relay-lev', control('endTurn'), cell('4,5'))
  await pass('lev')
  await march('lev', 4, 5)
  await shot('relay-rotate', control('endTurn'), cell('6,1'), cell('6,5'))
  await pass('nina')
  await march('nina', 6, 1)
  await pass('boris')
  await march('boris', 6, 5)
  await pass('ira')
  await plant('ira')
  await pass('lev')
  await plant('lev')
  await click(tab('sheet'))
  await has('.rn-sheet', 'Ваш отряд победил')
  await shot('relay-win', '.rn-sheet .rn-profile', tab('journal'))
  console.log('Relay · open from the shelf, four routes, four handovers, two flags and victory OK')
}

async function labels(c) {
  const { page, click, key, see, gone, bounds, at, shot, practice, commands } = c
  const tool = control('tileLabels')
  const option = mode => '[data-cell-labels="' + mode + '"]'
  const table = mode => '.rn-grid[data-labels="' + mode + '"]'
  const select = async mode => {
    await click(tool)
    await click(option(mode))
    await gone('.rn-cell-labels')
    await see(table(mode))
    await idle(page)
  }
  const size = () => at('.rn-cell').evaluate(e => e.offsetWidth)
  const pan = async (x, y) => {
    await at('.rn-scroll').evaluate((s, { x, y }) => {
      const px = parseInt(s.querySelector('.rn-grid').style.getPropertyValue('--rn-unit'))
      s.scrollTo((x + .5) * px - s.clientWidth / 2 + 36, (y + .5) * px - s.clientHeight / 2 + 32)
    }, { x, y })
    await idle(page)
    await see(cell(x + ',' + y))
  }
  const pixels = (x, y) => at('.rn-grid').evaluate((g, { x, y }) => {
    const unit = parseInt(g.style.getPropertyValue('--rn-unit'))
    const left = x * unit, top = y * unit
    const hit = [...g.querySelectorAll(':scope > canvas')].find(a => a.offsetLeft <= left && a.offsetTop <= top &&
      a.offsetLeft + a.offsetWidth > left && a.offsetTop + a.offsetHeight > top)
    if (!hit) throw Error('missing terrain at ' + x + ',' + y)
    const ratio = hit.width / hit.offsetWidth
    const data = hit.getContext('2d').getImageData((left - hit.offsetLeft) * ratio, (top - hit.offsetTop) * ratio, unit * ratio, unit * ratio).data
    return data.reduce((n, d) => (Math.imul(n, 31) + d) >>> 0, 0)
  }, { x, y })

  const status = await practice('expedition', 'play')
  // Check real decoded art on a board that supplies a bitmap portrait.
  assert.ok(status.view.entities.ira.portrait)
  await page.waitForFunction(() => {
    const current = document.querySelector('[data-actor="ira"] .rn-portrait img')
    return current?.complete && current.naturalWidth > 0
  })
  await see('.rn-grid.rn-raster')
  assert.equal(await size(), 52)
  await pan(16, 51)
  assert.ok(status.view.map.tiles[51][16] > 1)
  await see(table('auto'))
  const cost = await pixels(16, 51)
  await shot('map-north', cell('16,51'), tool)
  await click(tool)
  await see('.rn-cell-labels')
  assert.equal(await at(option('auto')).getAttribute('aria-pressed'), 'true')
  await shot('map-choice', option('price'), option('terrain'), option('off'))
  await click(option('off'))
  await see(table('off'))
  const plain = await pixels(16, 51)
  assert.notEqual(cost, plain, 'automatic price on expensive terrain')
  await at(cell('16,51')).hover()
  assert.match(await at('.rn-map-label').innerText(), /Болото.*×/)
  await shot('map-hidden', '.rn-map-label', tool)
  await select('price')
  assert.equal(await pixels(16, 51), cost)
  await select('badge')
  assert.equal(await pixels(16, 51), plain)
  await select('terrain')
  assert.notEqual(await pixels(16, 51), plain)
  await select('coords')
  await shot('map-coords', cell('16,51'), control('zoomOut'))
  await page.reload()
  await see(table('coords'))
  await select('auto')
  for (let n = 0; n < 4; n++) await click(control('zoomOut'))
  await pan(16, 51)
  assert.ok(await size() < 40)
  const tiny = await pixels(16, 51)
  await shot('map-far', control('zoomIn'), tool)
  await select('off')
  assert.equal(await pixels(16, 51), tiny, 'small scale stays uncluttered')
  await select('price')
  assert.notEqual(await pixels(16, 51), tiny, 'forced price')
  // In Travel an unmodified arrow moves the hero. Select the GM pointer first.
  await click(control('mark'))
  // Recycle cells over several screens. Check both the data and the hit targets.
  for (const [x, y] of [[85, 65], [12, 14], [105, 75], [26, 48], [16, 51]]) {
    await pan(x, y)
    const r = await bounds(cell(x + ',' + y))
    const { x: cx, y: cy } = middle(r)
    await page.mouse.move(cx, cy)
    const current = await page.evaluate(({ cx, cy }) => document.elementFromPoint(cx, cy)?.closest('[data-cell]')?.dataset.cell, { cx, cy })
    assert.equal(current, x + ',' + y)
    await at(cell(current)).focus()
    await key('ArrowRight')
    await page.waitForFunction(id => document.activeElement?.dataset.cell === id, (x + 1) + ',' + y)
    assert.equal(await page.locator('.rn-grid [tabindex="0"]').count(), 1)
  }
  await key('Escape')
  await select('terrain')
  await click(control('zoomFit'))
  await click(control('zoomIn'))
  await click(control('zoomIn'))
  await gone('.rn-grid.rn-raster')
  assert.equal(await page.locator('.rn-grid > canvas').count(), 0)
  await see('.rn-price')
  await click(control('zoomFit'))
  await see('.rn-grid.rn-raster')
  await select('off')
  await click(tool)
  await key('Escape')
  await gone('.rn-cell-labels')
  await see(table('off'))
  assert.equal(commands.length, 0)
  console.log('Map · north, automatic/detail scale, six local label modes, pixel output, hover, focus and reload OK')
}

async function badges(c) {
  const { practice, click, at, see, shot, page } = c
  await practice('relay')
  const west = cell('4,1') + ' .rn-price', east = cell('6,1') + ' .rn-price'
  await see(west)
  assert.equal(await at(west).textContent(), 'З')
  assert.equal(await at(east).textContent(), 'В')
  await shot('map-badges', west, east, control('tileLabels'))
  await click(control('tileLabels'))
  await click('[data-cell-labels=badge]')
  assert.equal(await page.locator('.rn-price').count(), 4)
  await click(control('tileLabels'))
  await click('[data-cell-labels=off]')
  assert.equal(await page.locator('.rn-price').count(), 0)
  await click(control('tileLabels'))
  await click('[data-cell-labels=price]')
  await see(west)
  assert.equal(await at(west).textContent(), '1')
  console.log('Map · author badges in relay, on/off and price override OK')
}

// Real pointer capture and a renderer capability failure on a disposable page.
async function mapGuards(c) {
  const { page, practice, at, click, see, key, gone, bounds, commands, drag } = c
  await practice('expedition', 'play')
  const board = '.rn-grid', first = cell('12,47')
  await see(first + '.rn-piece')
  const session = await page.context().newCDPSession(page)
  // Headless Chromium delivers the resolution media-query change on a viewport resize.
  const { width, height } = page.viewportSize()
  for (const deviceScaleFactor of [2, 1]) {
    await session.send('Emulation.setDeviceMetricsOverride', {
      width: width - (deviceScaleFactor - 1), height, mobile: false, deviceScaleFactor,
    })
    await page.waitForFunction(value => {
      const strip = document.querySelector('.rn-grid > canvas')
      return strip && strip.width === strip.offsetWidth * value
    }, deviceScaleFactor)
  }
  await session.detach()
  await click(control('layout'))
  await click(panel('chat'))
  await click('[data-layout=done]')
  const game = await bounds('.rn-scroll'), handle = frame('chat') + ' .rn-window-handle'
  await drag(handle, { x: game.x + game.width * .78, y: game.y + game.height * .36 })
  const rect = await bounds(frame('chat'))
  const end = { x: Math.max(rect.x + 15, game.x + 50), y: Math.max(rect.y + 52, game.y + 50) }
  assert.ok(end.x < game.x + game.width && end.y < game.y + game.height)
  assert.ok(await at(frame('chat')).evaluate((chat, p) => chat.contains(document.elementFromPoint(p.x, p.y)), end))
  await page.keyboard.down('Shift')
  try { await drag(first, end) } finally { await page.keyboard.up('Shift') }
  await see(first + '.rn-piece')
  await click(control('draw'))
  await click(swatch('arrow'))
  const start = middle(await bounds(cell('11,46')))
  await drag(start, end)
  await idle(page)
  assert.equal(commands.length, 0, 'a floating panel must not place pieces or finish strokes')
  assert.equal(await page.locator(arrows).count(), 0)
  await key('Escape')
  await click(control('layout'))
  await click('[data-layout=reset]')
  await gone(frame('chat'))
  const mini = '[data-runner=minimap]'
  await see(mini)
  const miniature = await bounds(mini)
  const grip = await bounds('.rn-mini-grip')
  assert.ok(grip.y + grip.height <= miniature.y + .5)
  await drag(middle(grip), { x: grip.x - 90, y: grip.y - 85 })
  assert.ok((await bounds(mini)).x < miniature.x - 20)
  await at('.rn-mini-grip').dblclick()
  close((await bounds(mini)).x, miniature.x)
  // After jumping away from the focused figure there must still be one Tab stop.
  await at('.rn-scroll').evaluate(s => s.scrollTo(3400, 2050))
  await idle(page)
  await at('.rn-grid [tabindex="0"]').focus()
  await click(control('mark'))
  await at(cell('75,42')).focus()
  assert.equal(await page.locator(board + ' [tabindex="0"]').count(), 1)
  await key('ArrowRight')
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.cell), '76,42')
  await key('Escape')
  assert.equal(commands.length, 0)
  console.log('Map · DPR, chat over drag/ink, fixed minimap corners and keyboard focus OK')
}

async function mapFallback(c) {
  const { page, practice, at, click, see, key, gone, commands, response } = c
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function(type, ...args) {
      return window.failCanvas && type === '2d' ? null : original.call(this, type, ...args)
    }
  })
  await practice('expedition')
  await see('.rn-grid.rn-raster > canvas')
  await click(control('zoomIn'))
  await see('[data-cell="12,47"].rn-piece')
  let release
  const pause = new Promise(resolve => { release = resolve })
  await page.route('**/api/dispatch', async route => { await pause; await route.continue() }, { times: 1 })
  const result = response('dispatch')
  try {
    await key('ArrowRight')
    const predicted = '[data-cell="12,47"][data-predicted="13,47"] .rn-portrait'
    await see(predicted)
    const portrait = await at(predicted).elementHandle()
    await click(control('zoomIn'))
    await gone('.rn-grid.rn-raster')
    assert.ok(await portrait.evaluate(p => p.isConnected && p.closest('button').hasAttribute('data-predicted')))
    await click(control('zoomOut'))
    await see('.rn-grid.rn-raster')
    assert.ok(await portrait.evaluate(p => p.isConnected))
    await page.evaluate(() => { window.failCanvas = true })
  } finally { release() }
  const answer = await (await result).json()
  assert.ok(answer.result.ok)
  await see('[data-cell="13,47"].rn-piece')
  await gone('[data-runner=minimap]')
  await click(control('zoomOut'))
  await gone('.rn-grid.rn-raster')
  assert.equal(await page.locator('.rn-grid > canvas').count(), 0)
  await see('[data-cell="14,47"] svg')
  assert.match(await at(cell('14,47')).getAttribute('aria-label'), /Тракт/)
  assert.equal(await page.locator('.rn-unknown[data-terrain]').count(), 0)
  assert.equal(commands.length, 1)
  console.log('Map · no repeated walk at 65/81 px, canvas fallback on guest view OK')
}

const tests = { layout, teams, drawing, freehand, guests, relay, labels, badges, mapGuards, mapFallback, small }
try {
  if (values.only) assert.ok(Object.hasOwn(tests, values.only))
  for (const [key, run] of Object.entries(tests)) {
    if (values.only && key !== values.only) continue
    const c = await client()
    try {
      await run(c)
      if (run !== guests) await c.checkConnection() // guests stops its own server before returning
      for (const reason of await Promise.all(retiredImages.splice(0)))
        assert.equal(reason, 'Список изображений уже обновлён.', key + ' · image read · ' + reason)
    } catch (e) {
      console.error(e.message)
      if (errors.length) console.error(errors)
      console.error(await c.page.locator('body').innerText().then(x => x.slice(-700)))
      await c.shot('fail-' + key)
      throw e
    } finally { await c.page.close() }
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await service.close()
}
