// Run against the actual Web UI, with an isolated room and no pre-set browser profile.
// Pass --shots=folder to keep screenshots of the walkthrough.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { spanishSample } from './language-samples.mjs'
import { example } from '../desktop/examples.js'
import { encodeProject } from '../packages/project/index.js'
import { autosaves } from '../web/autosave.js'

const option = key => process.argv.find(item => item.startsWith('--' + key + '='))?.slice(key.length + 3)
const shots = option('shots'), dist = option('dist')
if (shots) await mkdir(shots, { recursive: true })
const { serveRunner } = await import(dist ? pathToFileURL(resolve(dist, 'web/server.js')) : '../web/server.js')
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const browser = await chromium.launch({
  headless: true, executablePath: process.env.BROWSER_PATH,
  args: ['--disable-background-networking', '--disable-sync', '--disable-component-update',
    '--disable-extensions', '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
})
const copies = []
const backups = autosaves({ store: {
  write: async data => copies.push(data),
  list: async () => [],
} })
const server = await serveRunner({ port: 0, returnWindowMs: 1800, background: true, backups })
const errors = [], delayed = new WeakSet()
const menu = name => '[data-runner="' + name + '"]'
const tool = (id, value) => '[data-world="' + id + '"]' + (value == null ? '' : '[data-id="' + value + '"]')
const cell = (x, y) => '[data-cell="' + x + ',' + y + '"]'
const click = (p, selector) => p.locator(selector).first().click()
const visible = (p, selector) => p.locator(selector).first().waitFor({ state: 'visible' })
const hidden = (p, selector) => p.locator(selector).first().waitFor({ state: 'hidden' })
const press = (p, key) => p.keyboard.press(key)
const wait = (p, method) => p.waitForResponse(r => r.url().endsWith('/api/' + method))
const idle = p => hidden(p, '.rn-game[aria-busy=true]')
async function packet(p, method, operation) {
  const [response] = await Promise.all([wait(p, method), operation()])
  assert.ok(response.ok(), method + ' HTTP ' + response.status())
  const data = await response.json()
  if (method === 'dispatch') {
    assert.ok(data.result.ok, data.result.message)
    await idle(p)
  }
  return data
}
async function shot(p, file, ...selectors) {
  if (!shots) return
  if (file !== 'error') await p.evaluate(() => document.fonts.ready.then(() => true))
  const path = join(shots, file)
  await p.screenshot({ path: path + '.png', animations: 'disabled' })
  if (!selectors.length) return
  const rectangles = []
  for (const selector of selectors) {
    const control = p.locator(selector).first()
    const r = await control.boundingBox()
    assert.ok(r && r.x >= 0 && r.y >= 0 && r.width && r.height &&
      r.x + r.width <= 1367 && r.y + r.height <= 769, file + ' ' + selector + ' ' + JSON.stringify(r))
    rectangles.push(r)
  }
  await writeFile(path + '.json', JSON.stringify(rectangles))
}
async function open(url, width = 1366, height = 768) {
  const p = await browser.newPage({ viewport: { width, height }, locale: 'ru-RU', serviceWorkers: 'block' })
  p.setDefaultTimeout(11000)
  p.on('pageerror', e => { errors.push(e.message); console.error(e.message) })
  p.on('response', r => {
    if (r.status() >= 400 && r.status() !== 410 && !delayed.has(r.request())) errors.push(r.status() + ' ' + r.url())
  })
  await p.goto(url)
  await visible(p, 'body[data-ready=true]')
  return p
}
async function campaign(p, key) {
  await click(p, '[data-story="' + key + '"]')
  const result = await packet(p, 'example', () => click(p, '[data-operation="play"]'))
  assert.equal(result.status.view.role, 'gm')
  await visible(p, tool('paint'))
  return result.status
}
async function xy(p, x, y) {
  const loc = p.locator(cell(x, y))
  await loc.waitFor()
  const b = await loc.boundingBox()
  return [b.x + b.width / 2, b.y + b.height / 2]
}
async function stroke(p, from, to = from) {
  const start = await xy(p, ...from), end = await xy(p, ...to)
  await p.mouse.move(...start)
  await p.mouse.down()
  await p.mouse.move(...end)
  await visible(p, '.rn-world-stroke')
}
const dispatch = (p, selector) => packet(p, 'dispatch', () => click(p, selector)).then(reply => reply.status.view)
const drop = p => packet(p, 'dispatch', () => p.mouse.up()).then(reply => reply.status.view)

async function paint(p) {
  await click(p, '[data-story="crossing"]')
  await shot(p, '00-play', '[data-story="crossing"]', '[data-operation="play"]')
  const origin = await campaign(p, 'crossing')
  const { map } = origin.view
  const requests = []
  p.on('request', r => { if (r.url().endsWith('/api/dispatch')) requests.push(r.postDataJSON()) })
  await shot(p, '01-table', tool('paint'))
  await click(p, tool('paint'))
  await click(p, tool('material', 'b'))
  await p.locator(tool('change-cost')).check()
  await p.locator(tool('cost')).fill('1')
  await shot(p, '02-bridge', tool('material', 'b'), tool('change-cost'), tool('cost'), tool('arm'))
  await click(p, tool('arm'))
  await stroke(p, [3, 0], [6, 0])
  await shot(p, '03-stroke', cell(3, 0), cell(6, 0))
  await press(p, 'Escape')
  await p.mouse.up()
  assert.equal(requests.length, 0, 'Escape submitted a stroke')
  await hidden(p, '.rn-world-stroke')
  await stroke(p, [3, 0], [6, 0])
  let view = await drop(p)
  assert.equal(view.revision, 1)
  assert.equal(requests.length, 1)
  assert.deepEqual(view.map.tiles[0].slice(3, 7), [1, 1, 1, 1])
  assert.equal(view.map.landscape.rows[0].slice(3, 7), 'bbbb')
  await shot(p, '04-new-bridge', tool('undo'), tool('stamp'))
  view = await dispatch(p, tool('undo'))
  assert.deepEqual(view.map.tiles, map.tiles)
  assert.deepEqual(view.map.landscape, map.landscape)
  await click(p, tool('stamp'))
  await p.locator(tool('source')).selectOption('ira')
  await p.locator(tool('visibility')).selectOption('hidden')
  await shot(p, '05-stamp', tool('source'), tool('visibility'), tool('arm'))
  await click(p, tool('arm'))
  await stroke(p, [2, 3], [4, 3])
  view = await drop(p)
  await shot(p, '05a-placed', cell(2, 3), cell(4, 3), tool('pieces'))
  const copies = view.worldTools.created
  assert.equal(copies.length, 3)
  for (const [i, id] of copies.entries()) {
    assert.ok(view.entities[id].hidden)
    assert.deepEqual(view.entities[id].position, { x: 2 + i, y: 3 })
  }
  await press(p, 'Escape')
  await click(p, tool('pieces'))
  await p.locator(tool('operation')).selectOption('show')
  await shot(p, '05b-reveal', tool('operation'), tool('arm'))
  await click(p, tool('arm'))
  await stroke(p, [4, 3], [2, 3])
  view = await drop(p)
  for (const id of copies) assert.ok(!view.entities[id].hidden)
  await click(p, tool('stamp'))
  await click(p, tool('outside'))
  await p.locator(tool('count')).fill('4')
  await shot(p, '06-outside', tool('outside'), tool('count'), tool('create'))
  view = await dispatch(p, tool('create'))
  assert.equal(view.worldTools.created.length, 7)
  const outside = view.worldTools.created.filter(id => !view.entities[id].position)
  assert.equal(outside.length, 4)
  await click(p, tool('list'))
  await p.locator(tool('filter')).selectOption('copies')
  await shot(p, '06a-select', tool('list'), tool('filter'), tool('all'))
  await click(p, tool('all'))
  await p.locator(tool('operation')).selectOption('set')
  const option = p.locator(tool('field') + ' option').filter({ hasText: /силы/i }).first()
  await p.locator(tool('field')).selectOption(await option.getAttribute('value'))
  await p.locator(tool('value')).fill('2')
  await shot(p, '07-list', tool('operation'), tool('field'), tool('value'), tool('batch'))
  view = await dispatch(p, tool('batch'))
  for (const id of view.worldTools.created) assert.equal(view.entities[id].fields.силы, 2)
  await click(p, tool('pieces'))
  await p.locator(tool('operation')).selectOption('erase')
  await shot(p, '07a-erase', tool('pieces'), tool('operation'), tool('arm'))
  await click(p, tool('arm'))
  await stroke(p, [2, 3], [4, 3])
  await p.mouse.up()
  await visible(p, tool('confirm'))
  await shot(p, '08-erase', tool('confirm'), tool('undo'))
  view = await dispatch(p, tool('confirm'))
  assert.deepEqual(view.worldTools.created, outside)
  view = await dispatch(p, tool('undo'))
  assert.equal(view.worldTools.created.length, 7)
  assert.equal(view.revision, 8)
  await press(p, 'Escape')
  assert.equal(requests.length, 8)
  console.log('OK · wall brush, cancel, undo, stamp, hide and reveal, off-map, batch, erase, undo')
}

// A real file opened in Runner, with a square project adapted only in memory.
// Use different rows and a clipped corner to check odd-row hit testing.
async function hexBrush(p) {
  const source = JSON.parse(await readFile(new URL('../examples/crossing.json', import.meta.url), 'utf8'))
  source.rules.grid = 'hex'
  const picker = p.waitForEvent('filechooser')
  await click(p, '[data-operation="local"]')
  const file = await picker
  const loaded = await packet(p, 'npprj', () => file.setFiles({
    name: 'Шесть соседей.npprj', mimeType: 'application/octet-stream', buffer: encodeProject(source),
  }))
  const initial = loaded.status.view
  assert.equal(initial.map.grid, 'hex')
  await click(p, tool('paint'))
  await p.locator(tool('change-cost')).check()
  await p.locator(tool('cost')).fill('7')
  await click(p, tool('radius', '1'))
  await click(p, tool('arm'))
  for (const [x, y] of [[5, 2], [6, 3], [0, 0]]) {
    const expected = []
    for (const [j, row] of initial.map.tiles.entries()) {
      for (let i = 0; i < row.length; i++) {
        const d = j === y ? Math.abs(i - x) : Math.abs(i - x - (y % 2 ? .5 : -.5)) + .5
        if (Math.abs(j - y) <= 1 && d <= 1) expected.push([i, j])
      }
    }
    assert.equal(expected.length, x ? 7 : 3)
    await stroke(p, [x, y])
    await p.waitForFunction(count =>
      document.querySelector('.rn-world-stroke path')?.getAttribute('d')?.split('M').length === count + 1,
      expected.length)
    const result = await drop(p)
    const actual = result.map.tiles.flatMap((row, j) => row.flatMap((value, i) => value === 7 ? [[i,j]] : []))
    assert.deepEqual(actual, expected)
    const reverted = await dispatch(p, tool('undo'))
    assert.deepEqual(reverted.map, initial.map)
  }
  await press(p, 'Escape')
  console.log('OK · real hex gestures, even row, odd row, corner clipping and undo')
}

async function host(p, illustrate = true) {
  const local = createServer().listen(0, '127.0.0.1')
  await once(local, 'listening')
  const port = String(local.address().port)
  await new Promise(done => local.close(done))
  await click(p, menu('room'))
  await p.locator('.rn-overlay input[name="port"]').fill(port)
  await p.locator('.rn-overlay input[name="password"]').fill('Demo-3460')
  if (illustrate) await shot(p, '08a-host', '.rn-overlay input[name="port"]', '.rn-overlay input[name="password"]', menu('host'))
  await packet(p, 'host', () => click(p, menu('host')))
  const link = await p.locator(menu('invite')).getAttribute('href')
  assert.equal(link, '/?join=' + port)
  return new URL(link, server.url).href
}

async function joinRoom(url, name) {
  const guest = await open(url, shots ? 1366 : 1152, shots ? 768 : 720)
  await visible(guest, menu('join'))
  await guest.locator('.rn-overlay input[name=name]').fill(name)
  await guest.locator('.rn-overlay input[name=password]').fill('Demo-3460')
  if (name === 'Лада') await shot(guest, '08c-join', '.rn-overlay input[name=name]', '.rn-overlay input[name=password]', menu('join'))
  const reply = await packet(guest, 'join', () => click(guest, menu('join')))
  assert.equal(reply.status.view.role, 'player')
  await hidden(guest, tool('paint'))
  return [guest, reply.status.me]
}

async function pass(p, id) {
  await click(p, id ? '[data-delegate="' + id + '"]' : '[data-delegate]')
  await visible(p, menu('confirmDelegate'))
  const reply = await packet(p, 'dispatch', () => click(p, menu('confirmDelegate')))
  return reply.status
}

async function leadership(p) {
  await campaign(p, 'lighthouse')
  const link = await host(p)
  await shot(p, '08b-invite', menu('invite'))
  const [gm, first] = await joinRoom(link, 'Лада')
  const [observer, second] = await joinRoom(link, 'Тихон')
  assert.notEqual(first, second)
  const target = '[data-delegate="' + first + '"]'
  await visible(p, target)
  await shot(p, '09-room', target)
  await click(p, target)
  await shot(p, '10-pass', menu('confirmDelegate'))
  await click(p, menu('cancelDelegate'))
  await visible(p, target)
  const origin = await pass(p, first)
  assert.equal(origin.view.role, 'player')
  assert.equal(origin.me, origin.hostId)
  assert.equal(origin.gmId, first)
  assert.equal(origin.view.worldTools, undefined)
  await hidden(p, tool('paint'))
  await visible(p, menu('save'))
  await visible(gm, tool('paint'))
  await hidden(gm, menu('save'))
  await hidden(gm, '#np-server')
  await hidden(observer, tool('paint'))
  // Large portraits follow the role update in a second frame at the same
  // revision. They must appear without another command or loss of focus.
  await gm.waitForFunction(() => ['[data-cell="0,1"]', '[data-actor="ira"]', '.rn-profile'].every(s => {
    const img = document.querySelector(s + ' .rn-portrait img')
    return img?.complete && img.naturalWidth > 0
  }))
  await shot(gm, '11-guest-leading', tool('paint'), menu('room'))
  await click(gm, menu('room'))
  const form = gm.locator('.rn-lobby form').first()
  const seats = form.locator('select')
  assert.deepEqual(await seats.locator('option').allTextContents(), ['Ведущий', 'Ведущий · владелец комнаты', 'Тихон'])
  await seats.selectOption({ label: 'Ведущий · владелец комнаты' })
  assert.equal(await seats.inputValue(), origin.hostId)
  await shot(gm, '11a-assign', '.rn-lobby form select', '.rn-lobby form button:has-text("Назначить")')
  await packet(gm, 'dispatch', () => form.getByRole('button', { name: 'Назначить', exact: true }).click())
  await press(gm, 'Escape')
  await visible(p, menu('endTurn'))
  const count = copies.length
  const player = await dispatch(p, menu('endTurn'))
  assert.equal(player.turns.current, 'lev')
  await backups.drain()
  assert.equal(copies.length, count + 1)
  assert.equal(copies.at(-1).reason, 'turn')
  assert.equal(copies.at(-1).revision, player.revision)
  assert.ok(copies.at(-1).room)
  await visible(gm, menu('endTurn'))
  const leader = await dispatch(gm, menu('endTurn'))
  assert.equal(leader.turns.current, 'ira')
  await backups.drain()
  assert.equal(copies.length, count + 2)
  assert.equal(copies.at(-1).revision, leader.revision)
  await click(gm, tool('stamp'))
  await click(gm, tool('outside'))
  await gm.locator(tool('count')).fill('3')
  await gm.locator(tool('visibility')).selectOption('hidden')
  const edited = await dispatch(gm, tool('create'))
  assert.equal(edited.worldTools.created.length, 3)
  await press(gm, 'Escape')
  await click(gm, menu('room'))
  const back = await pass(gm, second)
  assert.equal(back.view.role, 'player')
  assert.ok(!back.view.worldTools)
  await hidden(gm, tool('paint'))
  await visible(observer, tool('paint'))
  await click(p, menu('room'))
  await visible(p, '[data-delegate]')
  await shot(p, '12-reclaim', '[data-delegate]')
  const restored = await pass(p)
  assert.equal(restored.view.role, 'gm')
  assert.equal(restored.me, restored.gmId)
  assert.deepEqual(restored.view.worldTools.created, edited.worldTools.created)
  await hidden(observer, tool('paint'))
  await click(p, menu('room'))
  await pass(p, first)
  await visible(gm, tool('paint'))
  await gm.close()
  await visible(p, tool('paint'))
  await hidden(observer, tool('paint'))
  await observer.close()
  console.log('OK · host → 1 → 2 → host, guest GM disconnect, owner controls, both turn autosaves')
}

// Hold a genuine browser request while a different participant becomes GM.
// Both tabs have seen the new GM when the Web adapter receives the old whisper.
async function delayedWhisper(p) {
  await campaign(p, 'lighthouse')
  const link = await host(p, false)
  const [next, id] = await joinRoom(link, 'Лидия')
  const [player] = await joinRoom(link, 'Павел')
  const draft = player.locator('.rn-chat input')
  const message = 'Черновик только для первого ведущего'
  await click(player, menu('chat'))
  await click(player, menu('replyGM'))
  await draft.fill(message)
  let release
  const gate = new Promise(resolve => { release = resolve })
  await player.route('**/api/sendChat', async route => {
    delayed.add(route.request())
    await gate
    await route.continue()
  }, { times: 1 })
  const attempt = player.waitForRequest('**/api/sendChat')
  try {
    await draft.press('Enter')
    assert.equal((await attempt).postDataJSON(), '/gm ' + message)
    await pass(p, id)
    await visible(next, tool('paint'))
    await hidden(player, '.rn-chat input')
  } finally { release() }
  const rejected = await wait(player, 'sendChat')
  assert.equal(rejected.status(), 400)
  assert.match((await rejected.json()).error, /адресата/)
  await click(player, menu('chat'))
  assert.equal(await draft.inputValue(), '')
  await click(player, menu('replyGM'))
  assert.equal(await draft.inputValue(), message)
  assert.equal(await next.locator('.rn-message').filter({ hasText: message }).count(), 0)
  assert.equal(await p.locator('.rn-message').filter({ hasText: message }).count(), 0)
  await draft.fill('Новый адресат')
  await packet(player, 'sendChat', () => draft.press('Enter'))
  await next.locator('.rn-message').filter({ hasText: 'Новый адресат' }).waitFor({ state: 'attached' })
  assert.equal(await p.locator('.rn-message').filter({ hasText: 'Новый адресат' }).count(), 0)
  await player.close()
  await next.close()
  console.log('OK · cross-handoff whisper rejected, original private draft recoverable, new message reaches only the new GM')
}

// Large private artwork must arrive with a delegated role and leave the DOM
// on return. A background behind fog is always hidden from a normal player.
async function largeArt(p) {
  const project = await example('tidegate')
  project.campaign.scene.map.fog = { radius: 2, memory: true }
  project.campaign.scene.map.background = 'courtArt' // 4096 px, streamed in multiple packets
  const picker = p.waitForEvent('filechooser')
  await click(p, '[data-operation="local"]')
  const file = await picker
  const loaded = await packet(p, 'npprj', () => file.setFiles({
    name: 'Берег в тумане.npprj', mimeType: 'application/octet-stream', buffer: encodeProject(project),
  }))
  const initial = loaded.status.view
  const backdrop = '.rn-map-background'
  assert.equal(initial.map.background, 'courtArt')
  const decoded = page => page.waitForFunction(selector => {
    const art = document.querySelector(selector)
    return art?.complete && art.naturalWidth === 4096
  }, backdrop, { timeout: 24000 })
  await decoded(p)
  const [guest, id] = await joinRoom(await host(p, false), 'Марина')
  assert.equal(await guest.locator(backdrop).count(), 0)
  const owner = await pass(p, id)
  assert.equal(owner.view.map.background, undefined)
  await hidden(p, backdrop)
  await visible(guest, tool('paint'))
  await decoded(guest)
  await click(p, menu('room'))
  const again = await pass(p)
  assert.equal(again.view.revision, initial.revision)
  await hidden(guest, tool('paint'))
  assert.equal(await guest.locator(backdrop).count(), 0)
  await decoded(p)
  await guest.close()
  console.log('OK · private high-resolution artwork appears and disappears on handoff without a turn')
}

async function preferences(p) {
  const ui = field => p.locator('[data-pref="' + field + '"]')
  const change = value => click(p, '[data-pref-option="' + value + '"]')
  const act = id => click(p, '[data-pref-action="' + id + '"]')
  const { view } = await campaign(p, 'crossing')
  const face = p.locator(cell(1, 2) + ' .rn-portrait')
  const style = () => face.evaluate(el => {
    const css = getComputedStyle(el)
    return [css.borderRadius, css.borderTopWidth, css.clipPath.includes('polygon'), css.outlineStyle]
  })
  assert.deepEqual(await style(), ['0px', '0px', false, 'none'])
  await click(p, '#np-preferences')
  await change('circle')
  assert.equal((await style())[0], '50%')
  await change('night')
  await act('cancel')
  assert.equal(await p.locator('html').getAttribute('data-np-theme'), 'emerald')
  assert.deepEqual(await style(), ['0px', '0px', false, 'none'])
  await click(p, '#np-preferences')
  await change('hex')
  await change('garnet')
  await ui('brightness').focus()
  await press(p, 'ArrowLeft')
  await ui('volume').focus()
  await press(p, 'Home')
  for (let i = 0; i < 6; i++) await press(p, 'ArrowRight')
  const volume = await ui('volume').inputValue()
  const brightness = await ui('brightness').inputValue()
  assert.ok(+brightness < 100 && +volume > 0)
  assert.deepEqual(await style(), ['0px', '0px', true, 'none'])
  await ui('language').selectOption('en')
  await shot(p, '13a-levels', '[data-pref=brightness]', '[data-pref=volume]', '[data-pref=muted]')
  await shot(p, '13-settings', '[data-pref-option=hex]', '[data-pref-option=garnet]', '[data-pref=language]', '[data-pref-action=apply]')
  const fresh = await packet(p, 'start', () => act('apply'))
  assert.equal(fresh.status.view.sessionId, view.sessionId)
  assert.equal(fresh.status.view.revision, view.revision)
  await visible(p, 'html[lang=en] body[data-ready=true]')
  await visible(p, tool('paint'))
  assert.deepEqual(await style(), ['0px', '0px', true, 'none'])
  assert.equal(await p.locator('html').getAttribute('data-np-brightness'), brightness)
  assert.equal(await p.locator('html').getAttribute('data-np-theme'), 'garnet')
  assert.equal(await p.locator(menu('save')).innerText(), 'Save')
  assert.equal(await p.locator('#context').innerText(), view.name)
  await click(p, tool('paint'))
  await shot(p, '14-en', tool('paint'), menu('save'), '#np-preferences')
  await press(p, 'Escape')
  await click(p, '#np-preferences')
  assert.equal(await ui('volume').inputValue(), volume)
  assert.equal(await ui('language').inputValue(), 'en')
  await shot(p, '15-settings-en', '[data-pref-action=reset]', '[data-pref-action=apply]')
  await act('reset')
  const restored = await packet(p, 'start', () => act('apply'))
  assert.equal(restored.status.view.sessionId, view.sessionId)
  await visible(p, 'html[lang=ru] body[data-ready=true]')
  await visible(p, tool('paint'))
  assert.deepEqual(await style(), ['0px', '0px', false, 'none'])
  console.log('OK · local shapes, themes, brightness, volume, cancel, EN, RU, same session and revision')
}

async function importLanguage(p) {
  const language = p.locator('[data-pref=language]')
  const submit = () => click(p, '[data-pref-action=apply]')
  const choose = async data => {
    const file = p.waitForEvent('filechooser')
    await click(p, '[data-pref-action=import-language]')
    await (await file).setFiles({ name: 'Español.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(data)) })
  }
  const translations = dist
    ? JSON.parse(await readFile(join(dist, 'languages', 'Español-demo.json'), 'utf8')) : spanishSample
  assert.deepEqual(translations, spanishSample)
  const { view } = await campaign(p, 'crossing')
  const settings = async () => {
    await click(p, '#np-preferences')
    await click(p, '.np-pref-languages summary')
  }
  await settings()
  await choose({ ...translations, strings: { 'Радиус {n}': 'Radio' } })
  await p.locator('.np-pref-languages [role=status]').filter({ hasText: 'Радиус {n}' }).waitFor()
  assert.equal(await language.inputValue(), 'ru')
  await choose(translations)
  await p.waitForFunction(() => document.querySelector('[data-pref=language]').value === 'es')
  await click(p, '[data-pref-action=cancel]')
  await settings()
  assert.equal(await language.inputValue(), 'ru')
  assert.equal(await language.locator('option[value=es]').count(), 0)
  await choose(translations)
  await p.waitForFunction(() => document.querySelector('[data-pref=language]').value === 'es')
  await shot(p, '16-language-file', '[data-pref-action=import-language]', '[data-pref=language]', '[data-pref-action=apply]')
  const status = (await packet(p, 'start', submit)).status
  assert.deepEqual(status.view, view)
  await visible(p, 'html[lang=es] body[data-ready=true]')
  await visible(p, menu('save'))
  assert.equal(await p.locator(menu('save')).innerText(), 'Guardar')
  assert.equal(await p.locator(menu('room')).innerText(), 'Sala')
  assert.equal(await p.locator(menu('open')).innerText(), 'Abrir')
  assert.equal(await p.locator('#context').innerText(), view.name)
  await settings()
  assert.equal(await p.locator('#np-preferences-title').innerText(), 'Preferencias de NP Runner')
  await shot(p, '17-remove', '[data-pref-action=remove-language]', '[data-pref-action=apply]')
  await choose({ ...translations, strings: { 'Сохранить': 'Guardar partida' } })
  await p.locator('.np-pref-languages [role=status]').filter({ hasText: 'Español' }).waitFor()
  await packet(p, 'start', submit)
  await visible(p, menu('save'))
  assert.equal(await p.locator(menu('save')).innerText(), 'Guardar partida')
  assert.equal(await p.locator(menu('open')).innerText(), 'Open')
  await settings()
  await click(p, '[data-pref-action=remove-language]')
  await packet(p, 'start', submit)
  await visible(p, 'html[lang=ru] body[data-ready=true]')
  await visible(p, menu('save'))
  assert.equal(await p.locator(menu('save')).innerText(), 'Сохранить')
  console.log('OK · local JSON translation, invalid placeholders, cancel, install, replace, base language and removal')
}

let p
try {
  p = await open(server.ownerURL())
  const group = option('only')
  if (!group || group === 'paint') await paint(p)
  if (!group || group === 'hex') {
    if (!group) p = await open(server.ownerURL())
    await hexBrush(p)
  }
  if (!group || group === 'roles') {
    if (!group) p = await open(server.ownerURL())
    await leadership(p)
  }
  if (!group || group === 'chat') {
    if (!group) p = await open(server.ownerURL())
    await delayedWhisper(p)
  }
  if (!group || group === 'art') {
    if (!group) p = await open(server.ownerURL())
    await largeArt(p)
  }
  if (!group || group === 'preferences') {
    if (!group) p = await open(server.ownerURL())
    await preferences(p)
  }
  if (!group || group === 'language') {
    if (!group) p = await open(server.ownerURL())
    await importLanguage(p)
  }
  assert.deepEqual(errors, [])
} catch (error) {
  if (p && !p.isClosed()) {
    await shot(p, 'error')
    console.error(await p.locator('.rn-world-panel:visible, .rn-toast:visible, #np-note:visible').allTextContents())
  }
  throw error
} finally {
  await browser.close()
  await server.close()
  await backups.drain()
}
