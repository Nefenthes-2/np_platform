// node --preserve-symlinks tools/qa/table-presence.mjs [--guide-screens=<new directory> | --en]
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { serveRunner } from './web-target.mjs'
import { roomPort } from '../../test/web-client.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const viewport = { width: 1366, height: 768 }
const password = randomUUID()
const run = key => '[data-runner="' + key + '"]'
const info = key => '[data-table="' + key + '"]'
const cell = xy => '.rn-game [data-cell="' + xy + '"]'
const pin = xy => '.rn-ping-pin[data-ping="' + xy + '"]'
const row = id => '[data-assign="' + id + '"]'
const errors = [], sent = [], signals = []
const english = process.argv.includes('--en')
const caption = (ru, en) => english ? en : ru
const banner = run('intermission'), trigger = run('tableStatus')
const send = run('send'), draft = '.rn-chat input'
const tableDialog = '[data-table-status][open]'
const absent = '.rn-status-away'
const label = '.rn-ping-caption'
const hostName = 'Мира', first = 'Вера', second = 'Олег'
const message = 'Пять минут на чай'
let service, browser

async function request(page, method, perform, op) {
  const [reply] = await Promise.all([page.waitForResponse(r => r.url() === service.url + 'api/' + method &&
    (!op || r.request().postDataJSON().op === op)), perform()])
  assert.equal(reply.status(), 200, op ?? method)
  const packet = await reply.json()
  if (op || method === 'dispatch') assert.ok(packet.result?.ok, op ?? method)
  return packet
}

function watch(page, predicate) {
  return page.waitForResponse(async r => r.url() === service.url + 'api/sync' &&
    r.ok() && predicate((await r.json()).status)).then(async r => (await r.json()).status)
}

async function invite(host, name) {
  await host.bringToFront()
  const [page] = await Promise.all([host.context().waitForEvent('page'), host.locator(run('invite')).click()])
  await page.bringToFront()
  await page.locator('.rn-overlay input[name=name]').fill(name)
  await page.locator('.rn-overlay input[name=password]').fill(password)
  const { status } = await request(page, 'join', () => page.locator(run('join')).click())
  assert.equal(status.view.role, 'player')
  assert.equal(status.diagnostics.canPing, false)
  assert.ok(status.view.map.fog.rows.every(line => /^0+$/.test(line)))
  await page.locator(run('tableStatus')).waitFor()
  return { page, id: status.me }
}

async function setup(context) {
  const host = await context.newPage()
  await host.goto(service.url)
  const card = '[data-story=expedition]', play = '[data-operation=play]'
  await host.locator(card).click()
  await frame(host, 'start', card, play)
  const { status } = await request(host, 'example', () => host.locator(play).click())
  assert.equal(status.view.role, 'gm')
  assert.deepEqual(status.view.entities.ira.position, { x: 12, y: 47 })
  assert.deepEqual(status.view.entities.lev.position, { x: 12, y: 48 })
  await host.locator(cell('12,47') + ' .rn-portrait').waitFor()
  await frame(host, 'room', run('room'))
  await host.locator(run('room')).click()
  const port = await roomPort()
  await host.locator('.rn-overlay input[name=name]').fill(hostName)
  await host.locator('.rn-overlay input[name=port]').fill(String(port))
  await host.locator('.rn-overlay input[name=password]').fill(password)
  await request(host, 'host', () => host.locator(run('host')).click())
  assert.equal(await host.locator(run('invite')).getAttribute('href'), '/?join=' + port)
  await frame(host, 'invite', run('invite'))
  const a = await invite(host, first)
  const b = await invite(host, second)
  return { host, a, b }
}

async function assign(host, actor, guest) {
  await host.bringToFront()
  const grant = host.locator(row(actor))
  await grant.locator('select').selectOption(guest.id)
  await grant.evaluate(n => n.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await frame(host, actor, row(actor) + ' select', row(actor) + ' button[type=submit]')
  const [next, result] = await Promise.all([
    watch(guest.page, s => s?.view.entities[actor]?.assigned),
    request(host, 'dispatch', () => grant.locator('button[type=submit]').click()),
  ])
  assert.equal(result.status.view.assignments[actor], guest.id)
  assert.equal(next.view.revision, result.status.view.revision)
  assert.ok(next.diagnostics.canPing)
  return next
}


const output = process.argv.find(arg => arg.startsWith('--guide-screens='))?.slice('--guide-screens='.length)
assert.ok(!output || !english, 'Capture the Russian guide without --en')
const guide = JSON.parse(await readFile(new URL('../guide/platform-presence.json', import.meta.url), 'utf8'))
const order = guide.flatMap(section => section.steps.map(([id, , actions]) => [id, actions.length]))
const screenshots = []

// Only the port and invitation input need redaction. Playwright covers
// them at capture time. Never capture the connection or password forms.
async function frame(page, name, ...targets) {
  const id = 'tp7-' + name
  assert.deepEqual(order.shift(), [id, targets.length], id)
  assert.ok(targets.length > 0 && targets.length <= 3)
  await page.bringToFront()
  await page.mouse.move(2, 1)
  await page.locator('.rn-moving').first().waitFor({ state: 'hidden' })
  for (const selector of targets) await page.locator(selector).waitFor()
  await page.evaluate(async () => {
    await document.fonts.ready
    await Promise.all([...document.images].filter(el => el.src && el.offsetWidth).map(el => el.decode()))
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  const secrets = '.rn-address, .rn-invitation input'
  const safe = await page.evaluate(({ secrets, password }) => {
    const values = [...document.querySelectorAll('input, textarea')].filter(el =>
      el.offsetWidth && !el.matches(secrets)).map(el => el.value)
    const source = [document.body.innerText, ...values].join('\n')
    return !source.includes(password) && !/127\.0\.0\.1|localhost:|file:\/\/|[a-z]:[\\/]|[?]join=|#owner=|https?:\/\//i.test(source)
  }, { secrets, password })
  assert.ok(safe, id + ' contains private data')
  assert.equal(await page.locator('input[type=password]:visible, #transport[open]').count(), 0)
  const boxes = await page.evaluate(keys => keys.map(selector => {
    const node = document.querySelector(selector)
    const r = node.getBoundingClientRect()
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
    const marker = node.matches('.rn-ping-pin, .rn-ping-caption') && getComputedStyle(node).pointerEvents === 'none'
    if (node.disabled || (!marker && !node.contains(hit)) || (marker && !hit?.closest('.rn-game')))
      throw Error('Unreachable guide target ' + selector)
    return r.toJSON()
  }), targets)
  for (const box of boxes) {
    assert.ok(box.width > 0 && box.height > 0 && box.left >= 0 && box.top >= 0 &&
      box.right <= viewport.width && box.bottom <= viewport.height, id)
  }
  if (!output) return
  const png = await page.screenshot({ animations: 'disabled', mask: [page.locator(secrets)], maskColor: '#112526' })
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [viewport.width, viewport.height])
  screenshots.push({ id, png, boxes })
}

async function finish() {
  assert.deepEqual(order, [])
  if (!output) return
  await mkdir(output)
  for (const { id, png, boxes } of screenshots) {
    await writeFile(join(output, id + '.png'), png, { flag: 'wx' })
    await writeFile(join(output, id + '.json'), JSON.stringify(boxes), { flag: 'wx' })
  }
  console.log('Guide · ' + screenshots.length + ' frames')
}

async function openInfo(page, key = trigger) {
  await page.bringToFront()
  await page.locator(key).click()
  await page.locator(tableDialog).waitFor()
}

async function change(page, key, op, payload) {
  const button = page.locator(info(key))
  const result = await request(page, 'exchange', () => button.click(), 'room.' + op)
  assert.ok(result.result.ok)
  if (op === 'away') {
    await page.locator(info(key) + '[aria-pressed="' + payload.away + '"]:enabled').waitFor()
    assert.equal(result.status.members.find(m => m.id === result.status.me).away, payload.away)
  } else {
    await page.locator(tableDialog).waitFor({ state: 'hidden' })
    assert.equal(result.status.intermission?.text ?? null, payload.active ? payload.text : null)
  }
  return result.status
}

const focus = page => page.locator('.rn-game .rn-scroll').evaluate(el => [el.scrollLeft, el.scrollTop])
const alt = (page, xy) => page.locator(cell(xy)).click({ modifiers: ['Alt'] })
const ping = (page, send) => request(page, 'exchange', send, 'room.ping')
const sees = xy => s => s?.pings?.some(p => p.x + ',' + p.y === xy)

async function received(page, xy, name) {
  await page.bringToFront()
  const pulse = page.locator(pin(xy))
  await pulse.waitFor()
  const caption = await page.locator(label).innerText()
  assert.ok(caption.includes(name) && caption.includes('(' + xy.replace(',', ', ') + ')'))
  const [dot, tile] = await Promise.all([pulse.boundingBox(), page.locator(cell(xy)).boundingBox()])
  for (const [pos, size] of [['x', 'width'], ['y', 'height']])
    assert.ok(Math.abs((dot[pos] + dot[size] / 2) - (tile[pos] + tile[size] / 2)) < 1, xy)
}

async function exercise({ host, a, b }) {
  const one = a.page, two = b.page
  await frame(one, 'guest', trigger)
  await openInfo(one)
  await frame(one, 'waiting', '[data-reason=unassigned]', info('close'))
  assert.ok(await one.locator(info('break')).isHidden())
  await one.locator(info('close')).click()
  const vera = await assign(host, 'ira', a)
  const oleg = await assign(host, 'lev', b)
  await host.keyboard.press('Escape')
  const everyone = [host, one, two]
  for (const page of everyone) {
    for (const xy of ['12,47', '12,48']) {
      const portrait = page.locator(cell(xy) + ' img')
      await portrait.waitFor()
      await portrait.evaluate(img => img.decode())
    }
  }
  assert.equal(vera.view.map.fog.rows[47][13], '2')
  assert.equal(oleg.view.map.fog.rows[47][13], '2')
  const camera = await Promise.all(everyone.map(focus))
  const revision = oleg.view.revision

  await frame(one, 'alt', cell('13,47'))
  const [gm, other] = await Promise.all([
    watch(host, sees('13,47')), watch(two, sees('13,47')), ping(one, () => alt(one, '13,47')),
  ])
  assert.equal(gm.pings[0].from, a.id)
  assert.deepEqual(other.view.journal, oleg.view.journal)
  assert.deepEqual(other.view.entities.ira.position, { x: 12, y: 47 })
  assert.equal(other.view.revision, revision)
  await received(two, '13,47', first)
  await frame(two, 'notice', pin('13,47'), label, cell('14,48'))
  await two.locator(cell('14,48')).click({ button: 'right' })
  const menu = two.locator('[data-context-ping]')
  await menu.waitFor()
  assert.equal(await menu.innerText(), caption('Показать клетку', 'Ping cell'))
  // Wait for the first signal to fade, as a reader may do before replying.
  await Promise.all(everyone.map(p => p.locator(pin('13,47')).waitFor({ state: 'detached' })))
  await frame(two, 'menu', '[data-context-ping]')
  const [reply] = await Promise.all([watch(one, sees('14,48')), ping(two, () => menu.click())])
  assert.equal(reply.pings[0].from, b.id)
  assert.deepEqual(await Promise.all(everyone.map(focus)), camera)
  assert.deepEqual(sent, ['assign', 'assign'])
  await received(one, '14,48', second)
  await frame(one, 'answer', pin('14,48'), trigger)
  await openInfo(one)
  await frame(one, 'away', '.rn-status-heroes', info('away'))
  assert.equal(await one.locator(info('away')).innerText(), caption('Отошёл', 'Away'))
  const away = value => s => s?.members.some(m => m.id === a.id && m.away === value)
  const [checked, player] = await Promise.all([
    watch(host, away(true)), watch(two, away(true)), change(one, 'away', 'away', { away: true }),
  ])
  assert.equal(checked.view.assignments.ira, a.id)
  assert.equal(checked.view.turns.current, gm.view.turns.current)
  assert.equal(player.view.revision, revision)
  await host.locator(trigger + '.rn-away').waitFor()
  await host.locator(pin('14,48')).waitFor({ state: 'detached' })
  await frame(host, 'check', trigger)
  await openInfo(host)
  assert.ok((await host.locator(absent).innerText()).includes(first))
  await host.locator(info('message')).fill(message)
  assert.equal(await host.locator(info('break')).innerText(), caption('Начать перерыв', 'Start a break'))
  await frame(host, 'break', absent, info('message'), info('break'))
  const paused = s => s?.intermission?.text === message
  const [held, guest] = await Promise.all([
    watch(one, paused), watch(two, paused), change(host, 'break', 'break', { active: true, text: message }),
  ])
  assert.equal(held.intermission.from, gm.me)
  assert.equal(held.view.paused, gm.view.paused)
  assert.equal(held.view.entities.ira.controlled, true)
  assert.equal(guest.view.revision, revision)
  await one.locator('[data-reason=break]').waitFor()
  assert.ok(await one.locator(info('resume')).isHidden())
  await two.bringToFront()
  await two.locator(banner).waitFor()
  assert.ok((await two.locator(banner).innerText()).includes(message))
  await two.keyboard.press('ArrowRight')
  await frame(two, 'chat', banner, run('chat'))
  await two.locator(run('chat')).click()
  const text = 'Я на связи'
  await two.locator(draft).fill(text)
  await frame(two, 'send', draft, send)
  const [chat] = await Promise.all([
    watch(host, s => s?.chat.at(-1)?.text === text),
    request(two, 'sendChat', () => two.locator(send).click()),
  ])
  assert.equal(chat.chat.at(-1).from, b.id)
  assert.equal(chat.intermission.text, message)
  assert.equal(chat.view.revision, revision)

  await frame(one, 'back', info('away'), info('close'))
  assert.equal(await one.locator(info('away')).innerText(), caption('Я на месте', "I'm back"))
  await Promise.all([watch(host, away(false)), change(one, 'away', 'away', { away: false })])
  await one.locator(absent).filter({ hasText: caption('Участники на месте', 'Everyone is here') }).waitFor()
  await one.locator(info('close')).click()
  await one.locator(banner).waitFor()
  await frame(host, 'open', banner)
  await openInfo(host, banner)
  await frame(host, 'resume', info('resume'))
  assert.equal(await host.locator(info('resume')).innerText(), caption('Продолжить игру', 'Resume play'))
  const running = s => s?.intermission === null
  const [playing, resumed] = await Promise.all([
    watch(one, running), watch(two, running), change(host, 'resume', 'break', { active: false }),
  ])
  assert.equal(playing.view.revision, revision)
  assert.equal(resumed.view.revision, revision)
  assert.deepEqual(playing.view.entities.ira.position, { x: 12, y: 47 })
  assert.deepEqual(sent, ['assign', 'assign'])
  for (const p of everyone) await p.locator(banner).waitFor({ state: 'hidden' })
  console.log('Room · two assignments, Alt+click, context ping, expiry, camera, away, break, chat, resume')
  await visibility(host, one, two, playing, resumed)
}


// Distinct sight lines on the original map. The receiver must not learn
// these coordinates, even in a Web response which the UI would filter out.
async function visibility(host, one, two, vera, oleg) {
  const privateCell = '15,44'
  assert.equal(vera.view.map.fog.rows[44][15], '2')
  assert.equal(oleg.view.map.fog.rows[44][15], '0')
  await Promise.all([one, two].map(p => p.locator(label).waitFor({ state: 'detached' })))
  assert.equal(signals.length, 2)
  await two.bringToFront()
  await two.locator(run('chat')).click()
  await two.locator(draft).waitFor({ state: 'hidden' })
  await alt(two, privateCell)
  await two.locator(cell(privateCell)).click({ button: 'right' })
  assert.ok(await two.locator('[data-context-ping]').isHidden())
  if (await two.locator('.rn-target-menu').isVisible()) await two.keyboard.press('Escape')
  const observed = []
  const monitor = response => {
    if (response.url() === service.url + 'api/sync') observed.push(response.json())
  }
  two.on('response', monitor)
  await one.bringToFront()
  const [visible] = await Promise.all([
    watch(host, sees(privateCell)), ping(one, () => alt(one, privateCell)),
  ])
  const marker = visible.pings.find(p => p.x === 15 && p.y === 44)
  assert.equal(marker.from, vera.me)
  await host.bringToFront()
  await host.locator(pin(privateCell)).waitFor()
  await host.locator(run('room')).click()
  const grant = host.locator(row('ira'))
  await grant.locator('select').selectOption('')
  const changed = s => s?.view?.revision === vera.view.revision + 1
  const [without, other, reply] = await Promise.all([
    watch(one, changed), watch(two, changed),
    request(host, 'dispatch', () => grant.locator('button[type=submit]').click()),
  ])
  two.off('response', monitor)
  assert.ok(observed.length)
  for (const packet of await Promise.all(observed)) {
    assert.ok(!packet.status?.pings.some(p => p.id === marker.id || p.x === 15 && p.y === 44))
  }
  assert.ok(Date.now() < marker.expiresAt, 'The signal expired before control was revoked')
  assert.equal(without.diagnostics.canPing, false)
  assert.ok(other.diagnostics.canPing)
  for (const status of [without, other, reply.status]) assert.deepEqual(status.pings, [])
  for (const page of [one, two, host]) await page.locator(pin(privateCell)).waitFor({ state: 'detached' })
  assert.equal(signals.length, 3)
  await host.keyboard.press('Escape')
  await two.bringToFront()
  await two.locator('.rn-hero[data-actor=lev]').click()
  const step = await request(two, 'dispatch', () => two.keyboard.press('ArrowRight'))
  assert.ok(step.result.ok)
  assert.equal(step.status.view.revision, other.view.revision + 1)
  assert.deepEqual(step.status.view.entities.lev.position, { x: 13, y: 48 })
  console.log('Fog · hidden cell not transmitted, revocation removed ping, movement resumed')
}

try {
  service = await serveRunner({ port: 0 })
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
  const storageState = english ? { cookies: [], origins: [{ origin: new URL(service.url).origin,
    localStorage: [{ name: 'np.runner.language.v1', value: 'en' }] }] } : undefined
  const context = await browser.newContext({ viewport, locale: english ? 'en-US' : 'ru-RU', storageState,
    serviceWorkers: 'block' })
  context.setDefaultTimeout(10000)
  context.on('page', page => {
    page.on('pageerror', e => errors.push(e.message))
    page.on('response', r => {
      // A newer portrait batch retires an in-flight image request.
      const path = new URL(r.url()).pathname
      if (path === '/api/image' && r.status() === 410) return
      if (r.status() >= 400) errors.push([path, r.status()])
    })
    page.on('request', r => {
      if (r.url() === service.url + 'api/dispatch') sent.push(r.postDataJSON().kind)
      if (r.url() === service.url + 'api/exchange' && r.postDataJSON()?.op === 'room.ping')
        signals.push(r.postDataJSON().payload)
    })
  })
  const table = await setup(context)
  await exercise(table)
  assert.deepEqual(errors, [])
  await finish()
} finally {
  await browser?.close()
  await service?.close()
}
