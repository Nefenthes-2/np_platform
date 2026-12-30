// Real browser guests, an isolated loopback host and unmodified campaigns.
// node --preserve-symlinks tools/travel-ui-check.mjs [--shots] [case ...]
// PLAYWRIGHT_PATH and BROWSER_PATH select the installed Playwright and Edge.
import { strict as assert } from 'node:assert'
import { randomBytes } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { example } from '../desktop/examples.js'
import { gameController } from '../desktop/game.js'
import { serveRunner } from '../web/server.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const shots = process.argv.includes('--shots') && (process.env.NP_SCREENSHOTS || fileURLToPath(new URL('../dist/travel-qa/', import.meta.url)))
const requested = process.argv.slice(2).filter(name => name !== '--shots')
const timeout = 6500
const at = (x, y) => '[data-cell="' + x + ',' + y + '"]'
const confirm = '[data-runner="confirm"]:enabled'
const right = 'ArrowRight'

async function until(read, description, ms = timeout) {
  const end = Date.now() + ms
  do {
    const value = await read()
    if (value) return value
    await pause(20)
  } while (Date.now() < end)
  assert.fail(description)
}

// Pause actual HTTP traffic in Edge. No route.fulfill, synthetic state, timers in
// the game or second dispatch. A long poll may already be open when a gate is set.
async function observe(page, url, errors) {
  const session = await page.context().newCDPSession(page)
  const checks = [], commands = [], gates = new Set(), pending = new Map()
  let closing = false
  function delay(method, phase, match = () => true) {
    let release
    const wait = new Promise(resolve => { release = resolve })
    const gate = { method, phase, match, hits: 0, wait, open() { gates.delete(gate); release() } }
    gates.add(gate)
    return gate
  }
  session.on('Fetch.requestPaused', async event => {
    const { requestId, request, responseStatusCode, responseErrorReason } = event
    const method = new URL(request.url).pathname.split('/').pop()
    const phase = responseStatusCode || responseErrorReason ? 'response' : 'request'
    let item = pending.get(requestId)
    try {
      if (phase === 'request' && method !== 'sync') {
        item = { cmd: JSON.parse(request.postData) }
        pending.set(requestId, item)
        const records = method === 'dispatch' ? commands : checks
        records.push(item)
      }
      if (phase === 'response' && method !== 'sync') {
        assert.ok(item, 'Missing command envelope')
        assert.equal(responseStatusCode, 200, method + ' HTTP status')
        const { body, base64Encoded } = await session.send('Fetch.getResponseBody', { requestId })
        const packet = JSON.parse(base64Encoded ? Buffer.from(body, 'base64').toString('utf8') : body)
        item.result = packet.result
        pending.delete(requestId)
      }
      for (const gate of [...gates]) {
        if (gate.method === method && gate.phase === phase && gate.match(item?.cmd)) {
          gate.hits++
          await gate.wait
        }
      }
    } catch (error) {
      if (!closing) errors.push(method + ' ' + phase + ' ' + error.message.split('\n')[0])
    } finally {
      try {
        await session.send('Fetch.continueRequest', { requestId })
        if (item && phase === 'response') item.delivered = true
      } catch {
        if (!closing) errors.push('Interrupted HTTP ' + method)
      }
    }
  })
  await session.send('Fetch.enable', { patterns: ['check', 'dispatch', 'sync'].flatMap(method =>
    (method === 'sync' ? ['Response'] : ['Request', 'Response'])
      .map(requestStage => ({ urlPattern: url + 'api/' + method, requestStage }))) })
  return { checks, commands, delay, stop() {
    closing = true
    for (const gate of gates) gate.open()
  } }
}

async function revision(page) {
  const title = await page.locator('.rn-footer').getAttribute('data-np-hint')
  return Number(title?.match(/\d+$/)?.[0])
}

async function synced(guest, expected) {
  await until(async () => await revision(guest.page) === expected, guest.id + ' did not render revision ' + expected)
  await guest.page.locator('.rn-game[aria-busy="true"]').waitFor({ state: 'hidden' })
}

async function piece(guest, id, x, y) {
  const tile = guest.page.locator(at(x, y) + '.rn-piece')
  await tile.waitFor({ state: 'visible' })
  assert.equal(await tile.locator('.rn-tag').textContent(), id === 'ira' ? 'Ира' : 'Лев')
}

function expectMove(item, id, old, x, y, kind = 'action') {
  const { cmd } = item
  assert.ok(cmd.sessionId && cmd.requestId, 'Missing session or request ID')
  assert.deepEqual(Object.keys(cmd).sort(), ['action', 'actor', 'args', 'kind', 'requestId', 'revision', 'sessionId'])
  assert.equal(cmd.revision, old, id + ' lost original revision')
  assert.equal(cmd.actor, id)
  assert.equal(cmd.kind, kind)
  assert.equal(cmd.action, 'Идти')
  assert.deepEqual(cmd.args, { x, y })
}

function sameIntent(check, dispatch) {
  assert.ok(check.cmd.sessionId === dispatch.cmd.sessionId, 'Session changed after check')
  assert.ok(check.cmd.requestId === dispatch.cmd.requestId, 'Request ID changed after check')
}

function accepted(item) {
  assert.ok(item.result?.ok, 'Movement refused (' + (item.result?.code ?? 'no receipt') + ')')
  assert.ok(!item.result.duplicate, 'Duplicate movement')
}

function position(view, id, x, y, spent) {
  const hero = view.entities[id]
  assert.deepEqual(hero.position, { x, y }, id + ' host position')
  if (spent != null) {
    assert.equal(hero.fields.шаги, spent, id + ' step count')
    assert.equal(hero.fields.расход, spent, id + ' road cost')
  }
}

class StartupError extends Error {}

async function guestAt(browser, service, port, gm, assigned, password, guests, errors) {
  const [id] = assigned
  const page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1366, height: 768 },
    serviceWorkers: 'block', deviceScaleFactor: 1, reducedMotion: 'no-preference' })
  page.setDefaultTimeout(timeout)
  page.on('pageerror', error => errors.push(error.message.split('\n')[0]))
  page.on('response', response => {
    const path = new URL(response.url()).pathname
    if (!response.ok() && /\.(js|css)$/.test(path)) errors.push(path + ' HTTP ' + response.status())
  })
  const guest = { page, id }
  guests.push(guest)
  Object.assign(guest, await observe(page, service.url, errors))
  await page.goto(service.url + '?join=' + port)
  if (errors.length) throw new StartupError(errors.join(', '))
  await page.locator('.rn-overlay input[name="name"]').fill(id === 'ira' ? 'Север' : 'Юг')
  await page.locator('.rn-overlay input[name="password"]').fill(password)
  const [entering] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/api/join')),
    page.locator('[data-runner="join"]').first().click(),
  ])
  const { status } = await entering.json()
  assert.equal(status.view.role, 'player')
  for (const actor of assigned) assert.ok(gm.table.dispatch({ kind: 'assign', actor, player: status.me }).ok)
  await page.locator('[data-actor="' + id + '"].rn-mine').click()
  await page.mouse.move(2, 2)
  await page.locator('[data-action="Идти"]:enabled').first().waitFor({ state: 'visible' })
  const hero = gm.table.status().view.entities[id]
  assert.equal(hero.actions.find(a => a.name === 'Идти')?.input?.movement, true)
  await piece(guest, id, hero.position.x, hero.position.y)
}

async function room(browser, campaign, party, run) {
  const gm = gameController(), guests = [], errors = []
  let service
  try {
    gm.play(await example(campaign, (name, buf) => ({ name, mime: 'image/png', data: buf.toString('base64') }),
      new URL('../web/portraits/', import.meta.url)), { seed: 7 })
    const password = randomBytes(18).toString('hex')
    const { endpoint: { port } } = await gm.table.host({ host: '127.0.0.1', name: 'Ведущий', password, port: 0 })
    service = await serveRunner({ desktopPort: port, port: 0, returnWindowMs: 800 })
    const assignments = { solo: [['ira']], separate: [['ira'], ['lev']], both: [['ira', 'lev']] }
    for (const ids of assignments[party]) await guestAt(browser, service, port, gm, ids, password, guests, errors)
    const view = () => gm.table.status().view
    const start = view().revision
    assert.equal(view().mode.flow, 'free')
    await Promise.all(guests.map(g => synced(g, start)))
    await run({ a: guests[0], b: guests[1], view, start, host: cmd => gm.table.dispatch(cmd) })
    assert.deepEqual(errors, [], 'Browser or HTTP failures')
  } finally {
    for (const guest of guests) guest.stop?.()
    try {
      await Promise.all(guests.map(g => g.page.context().close()))
    } finally {
      try { await service?.close() } finally { gm.close() }
    }
  }
}

async function press(guest, key = right) {
  const index = guest.commands.length
  await guest.page.keyboard.press(key)
  return until(() => guest.commands[index]?.delivered && guest.commands[index], guest.id + ' did not complete ' + key)
}

async function choose(guest, x, y) {
  await guest.page.locator('[data-action="Идти"]:enabled').first().click()
  await guest.page.locator(at(x, y)).click()
  await guest.page.locator(confirm).waitFor({ state: 'visible' })
}

// Require the actual portrait to be visible over the target cell. This also
// covers an animated overlay whose DOM parent is still the authoritative cell.
async function portraitOn(guest, x, y) {
  return guest.page.evaluate(({ id, target }) => {
    const cell = document.querySelector(target)?.getBoundingClientRect()
    const own = document.querySelector('[data-actor="' + id + '"] .rn-portrait')
    if (!cell || !own) return false
    const src = own.querySelector('img')?.src
    return [...document.querySelectorAll('.rn-sea .rn-portrait')].some(node => {
      if (src ? node.querySelector('img')?.src !== src : node.textContent !== own.textContent) return false
      if (!node.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false
      const box = node.getBoundingClientRect()
      const cx = box.x + box.width / 2, cy = box.y + box.height / 2
      return box.width >= 12 && box.height >= 12 &&
        cx > cell.left && cx < cell.right && cy > cell.top && cy < cell.bottom
    })
  }, { id: guest.id, target: at(x, y) })
}

async function shot(guest, name, targets = []) {
  if (!shots) return
  const rects = []
  for (const selector of targets) {
    const rect = await guest.page.locator(selector).first().boundingBox()
    assert.ok(rect && rect.x >= 0 && rect.x + rect.width <= 1367 && rect.y >= 0 && rect.y + rect.height <= 769, selector)
    rects.push(rect)
  }
  await guest.page.screenshot({ path: join(shots, name + '.jpg'), quality: 91 })
  await writeFile(join(shots, name + '.json'), JSON.stringify(rects))
}

async function forecast(browser) {
  await room(browser, 'expedition', 'solo', async ({ a, view, start }) => {
    assert.ok(await portraitOn(a, 12, 47), 'Initial portrait unavailable')
    const ack = a.delay('dispatch', 'response'), sync = a.delay('sync', 'response')
    await a.page.keyboard.press(right)
    await until(() => ack.hits && sync.hits, 'Missing dispatch or sync reply')
    expectMove(a.commands[0], a.id, start, 13, 47)
    accepted(a.commands[0])
    position(view(), 'ira', 13, 47, 1)
    await pause(380)
    const shown = await portraitOn(a, 13, 47)
    await shot(a, 'before-ack')
    assert.equal(await revision(a.page), start, 'The view already received the new revision')
    assert.equal(a.commands[0].delivered, undefined)
    assert.equal(await a.page.locator(at(12, 47)).getAttribute('data-predicted'), '13,47')
    ack.open()
    await synced(a, start + 1)
    sync.open()
    await piece(a, 'ira', 13, 47)
    await pause(300)
    assert.ok(await portraitOn(a, 13, 47), 'Missing confirmed portrait')
    assert.equal(await a.page.locator('[data-predicted]').count(), 0)
    assert.equal(a.commands.length, 1)
    assert.equal(view().revision, start + 1)
    assert.ok(shown, 'No visible prediction before dispatch and sync replies')
  })
}

async function occupied(browser) {
  await room(browser, 'expedition', 'separate', async ({ a, b, view, start }) => {
    accepted(await press(b))
    await synced(a, start + 1)
    await piece(a, 'lev', 13, 48)
    const energy = view().entities.ira.fields.силы
    const send = a.delay('dispatch', 'request'), sync = a.delay('sync', 'response')
    await a.page.keyboard.down(right)
    try {
      await until(() => send.hits, 'Contested step not sent')
      await pause(400)
      position(view(), 'ira', 12, 47, 0)
      const predicted = await portraitOn(a, 13, 47)
      await shot(a, 'contest', [at(12, 47), at(13, 47), at(13, 48)])
      const winner = await press(b, 'ArrowUp')
      expectMove(winner, b.id, start + 1, 13, 47)
      accepted(winner)
      position(view(), 'lev', 13, 47, 2)
      await until(() => sync.hits, 'Missing competing move')
      assert.equal(await revision(a.page), start + 1)
      send.open()
      await until(() => a.commands[0]?.delivered, 'Contested step got no reply')
      await synced(a, start + 2)
      sync.open()
      await pause(600)
      expectMove(a.commands[0], a.id, start + 1, 13, 47)
      const { result } = a.commands[0]
      await shot(a, 'occupied', [at(12, 47), at(13, 47), '.rn-toast:visible'])
      assert.equal(result.ok, false)
      assert.equal(a.commands.length, 1, 'Held key repeated the rejected step')
      assert.equal(view().revision, start + 2)
      position(view(), 'ira', 12, 47, 0)
      assert.equal(view().entities.ira.fields.силы, energy, 'Rejected step spent energy')
      await piece(a, 'ira', 12, 47)
      await piece(a, 'lev', 13, 47)
      assert.ok(await portraitOn(a, 12, 47) && !await portraitOn(a, 13, 47), 'Predicted portrait did not return')
      assert.equal(await a.page.locator('[data-predicted]').count(), 0)
      assert.equal(result.code, 'OCCUPIED', 'Visible conflict returned ' + result.code)
      const message = a.page.locator('.rn-toast:visible')
      assert.match(await message.innerText(), /занят/i)
      assert.ok(predicted, 'There was no visible position to roll back')
    } finally { await a.page.keyboard.up(right) }
  })
}

async function intent(browser) {
  await room(browser, 'expedition', 'separate', async ({ a, b, view, start }) => {
    await choose(a, 15, 47)
    const check = a.checks.find(c => c.cmd.kind === 'route' && c.cmd.args.x === 15)
    assert.ok(check?.result?.ok)
    expectMove(check, a.id, start, 15, 47, 'route')
    accepted(await press(b))
    await synced(a, start + 1)
    await piece(a, 'lev', 13, 48)
    const request = a.delay('dispatch', 'request')
    await a.page.locator(confirm).click()
    await until(() => request.hits, 'Selected route lost after peer update')
    expectMove(a.commands[0], a.id, start, 15, 47, 'route')
    sameIntent(check, a.commands[0])
    await until(() => portraitOn(a, 15, 47), 'No visible route prediction', 1800)
    position(view(), 'ira', 12, 47, 0)
    assert.equal(view().revision, start + 1)
    request.open()
    await until(() => a.commands[0]?.delivered, 'Route not delivered')
    accepted(a.commands[0])
    await synced(a, start + 2)
    await synced(b, start + 2)
    position(view(), 'ira', 15, 47, 3)
    position(view(), 'lev', 13, 48, 1)
    assert.equal(a.commands.length, 1)
    assert.equal(view().revision, start + 2)
  })
}

async function changedMode(browser) {
  await room(browser, 'crossing', 'separate', async ({ a, b, view, start }) => {
    const send = a.delay('dispatch', 'request')
    await a.page.keyboard.down(right)
    try {
      await until(() => send.hits, 'Missing pending Travel movement')
      await choose(b, 5, 3)
      await b.page.locator(confirm).click()
      await until(() => b.commands[0]?.delivered, 'Other guest did not enter Fight')
      accepted(b.commands[0])
      await until(async () => await revision(a.page) === start + 1, 'Fight not visible to first guest')
      assert.equal(view().mode.id, 'Fight')
      send.open()
      await until(() => a.commands[0]?.delivered, 'Missing stale refusal')
      await synced(a, start + 1)
      await pause(550)
      expectMove(a.commands[0], a.id, start, 2, 2)
      assert.equal(a.commands[0].result.code, 'STALE')
      assert.equal(a.commands.length, 1, 'Travel key sent another move in Fight')
      assert.equal(view().revision, start + 1)
      position(view(), 'ira', 1, 2)
      position(view(), 'lev', 4, 3)
      await piece(a, 'ira', 1, 2)
      await piece(a, 'lev', 4, 3)
    } finally { await a.page.keyboard.up(right) }
  })
}

// The first peer move lands between the key press and the end of check.
// The second lands between dispatch and execution of the next held step.
async function heldTogether(browser) {
  await room(browser, 'expedition', 'separate', async ({ a, b, view, start }) => {
    const first = a.delay('check', 'response', cmd => cmd.kind === 'action')
    const second = a.delay('dispatch', 'request', cmd => cmd.args.x === 14)
    await a.page.keyboard.down(right)
    try {
      await until(() => first.hits, 'First held check not received')
      const check = a.checks.find(c => c.cmd.kind === 'action')
      expectMove(check, a.id, start, 13, 47)
      accepted(check)
      accepted(await press(b))
      await piece(a, 'lev', 13, 48)
      first.open()
      await until(() => a.commands.length, 'Peer update cancelled first key after check')
      expectMove(a.commands[0], a.id, start, 13, 47)
      sameIntent(check, a.commands[0])
      await until(() => second.hits, 'Held direction lost after independent movement')
      accepted(a.commands[0])
      expectMove(a.commands[1], a.id, start + 2, 14, 47)
    } finally { await a.page.keyboard.up(right) }
    accepted(await press(b))
    await piece(a, 'lev', 14, 48)
    second.open()
    await until(() => a.commands[1]?.delivered, 'Second held movement not delivered')
    accepted(a.commands[1])
    await pause(450)
    for (const guest of [a, b]) {
      await synced(guest, start + 4)
      await piece(guest, 'ira', 14, 47)
      await piece(guest, 'lev', 14, 48)
      assert.equal(guest.commands.length, 2)
      assert.ok(guest.commands[0].cmd.requestId !== guest.commands[1].cmd.requestId, 'Step reused request ID')
    }
    assert.equal(view().revision, start + 4)
    position(view(), 'ira', 14, 47, 2)
    position(view(), 'lev', 14, 48, 2)
    await shot(a, 'independent')
  })
}

// The same player owns both heroes. The host moves the unselected one, so
// updating the party strip must not reset which actor the arrow belongs to.
async function selection(browser) {
  await room(browser, 'crossing', 'both', async ({ a, view, start, host }) => {
    const { page } = a
    const end = page.locator('[data-runner="endTurn"]')
    assert.equal(await end.count(), 0, 'End turn available in Travel')
    await page.keyboard.press('t')
    await pause(180)
    assert.equal(a.commands.length, 0)
    assert.equal(view().revision, start)
    const order = ['lev', 'ira'], row = { ira: 2, lev: 3 }
    for (const [i, id] of order.entries()) {
      const y = row[id], other = id === 'lev' ? 'ira' : 'lev'
      const active = page.locator('[data-actor="' + id + '"].rn-mine.rn-mark')
      const old = start + i * 2
      await page.locator(at(1 + i, y)).click()
      await active.waitFor({ state: 'visible' })
      assert.ok(host({ kind: 'action', actor: other, action: 'Идти', args: { x: 2 + i, y: row[other] } }).ok)
      await synced(a, old + 1)
      await piece(a, other, 2 + i, row[other])
      assert.ok(await active.isVisible(), 'A host update changed selection')
      const step = await press(a)
      accepted(step)
      expectMove(step, id, old + 1, 2 + i, y)
      await synced(a, old + 2)
      await piece(a, id, 2 + i, y)
      position(view(), id, 2 + i, y)
      position(view(), other, 2 + i, row[other])
      assert.equal(view().mode.id, 'Travel')
      assert.equal(await end.count(), 0)
    }
    // Select each through the party strip as well. Focus remains on a button.
    for (const [i, id] of order.entries()) {
      await page.locator('[data-actor="' + id + '"]').click()
      const step = await press(a, 'ArrowLeft')
      accepted(step)
      expectMove(step, id, start + 4 + i, 2, row[id])
      await synced(a, start + 5 + i)
      await piece(a, id, 2, row[id])
      position(view(), id, 2, row[id])
    }
    assert.equal(view().mode.id, 'Travel')
    assert.equal(a.commands.length, 4)
    assert.equal(view().revision, start + 6)
  })
}

async function turnKey(browser) {
  await room(browser, 'crossing', 'both', async ({ a, view, start }) => {
    const { page, commands } = a
    await choose(a, 5, 2)
    await page.locator(confirm).click()
    await synced(a, start + 1)
    assert.equal(view().mode.id, 'Fight')
    assert.equal(view().turns.current, 'ira')
    await page.locator('[data-runner="endTurn"]:enabled').waitFor({ state: 'visible' })
    await page.locator('[data-runner="chat"]').first().click()
    const chat = page.locator('.rn-chat input[aria-label="Сообщение в чат"]')
    await chat.click()
    await page.keyboard.press('t')
    await page.keyboard.press(right)
    await pause(250)
    assert.equal(await chat.inputValue(), 't')
    assert.equal(commands.length, 1, 'Chat triggered a command')
    assert.equal(view().revision, start + 1)
    await page.keyboard.press('Escape')
    await page.locator(at(4, 2)).click()
    await page.keyboard.down('t')
    try {
      await until(() => commands[1]?.delivered, 'KeyT did not finish the turn in Fight', 3000)
      accepted(commands[1])
      assert.equal(commands[1].cmd.kind, 'endTurn')
      assert.equal(commands[1].cmd.actor, 'ira')
      await synced(a, start + 2)
      assert.equal(view().turns.current, 'lev')
      // Advance past the click debounce. Repeated downs produce native repeat
      // events. The next actor is also controlled, so a second turn is possible.
      await pause(460)
      await page.keyboard.down('t')
      await page.keyboard.down('t')
      await pause(430)
      assert.equal(commands.length, 2, 'Held KeyT ended the next turn')
      assert.equal(view().revision, start + 2)
      assert.equal(view().turns.current, 'lev')
    } finally { await page.keyboard.up('t') }
    const next = await press(a, 't')
    accepted(next)
    assert.equal(next.cmd.kind, 'endTurn')
    assert.equal(next.cmd.actor, 'lev')
    await synced(a, start + 3)
    assert.equal(view().turns.current, 'ira')
    assert.equal(commands.length, 3)
  })
}

async function route(browser) {
  await room(browser, 'crossing', 'solo', async ({ a, view, start }) => {
    await choose(a, 5, 2)
    const hint = await a.page.locator('.rn-preview').innerText()
    assert.match(hint, /Остановка в \(4, 2\)/)
    assert.equal(view().revision, start)
    await a.page.locator(confirm).click()
    await until(() => a.commands[0]?.delivered, 'Route not delivered')
    expectMove(a.commands[0], a.id, start, 5, 2, 'route')
    accepted(a.commands[0])
    await synced(a, start + 1)
    await piece(a, 'ira', 4, 2)
    assert.equal(view().mode.id, 'Fight')
    position(view(), 'ira', 4, 2)
    await pause(500)
    await shot(a, 'fight')
    assert.equal(a.commands.length, 1)
    assert.equal(view().revision, start + 1)
  })
}

async function hold(browser) {
  await room(browser, 'crossing', 'solo', async ({ a, view, start }) => {
    await a.page.keyboard.down(right)
    try {
      await until(() => view().mode.id === 'Fight', 'Held direction stopped short of Fight')
      await synced(a, start + 3)
      await pause(650)
      assert.equal(a.commands.length, 3, 'Held direction continued into Fight')
      for (const [i, step] of a.commands.entries()) {
        expectMove(step, a.id, start + i, 2 + i, 2)
        accepted(step)
      }
      assert.equal(view().revision, start + 3)
      assert.equal(view().mode.id, 'Fight')
      position(view(), 'ira', 4, 2)
      await piece(a, 'ira', 4, 2)
    } finally { await a.page.keyboard.up(right) }
  })
}

async function independent(browser) {
  await room(browser, 'expedition', 'separate', async ({ a, b, view, start }) => {
    const delayed = a.delay('dispatch', 'request')
    await a.page.keyboard.press(right)
    await until(() => delayed.hits, 'First movement not sent')
    // Let the newer sync reach B before its older successful receipt.
    const late = b.delay('dispatch', 'response')
    await b.page.keyboard.press(right)
    await until(() => late.hits, 'Second movement did not reach the server')
    const second = b.commands[0]
    expectMove(second, b.id, start, 13, 48)
    accepted(second)
    await piece(a, 'lev', 13, 48)
    delayed.open()
    await until(() => a.commands[0]?.delivered, 'First movement not delivered')
    expectMove(a.commands[0], a.id, start, 13, 47)
    accepted(a.commands[0])
    await until(async () => await revision(b.page) === start + 2, 'New sync did not overtake the old reply')
    await piece(b, 'ira', 13, 47)
    late.open()
    await until(() => second.delivered, 'Late receipt did not arrive')
    for (const guest of [a, b]) {
      await synced(guest, start + 2)
      await piece(guest, 'ira', 13, 47)
      await piece(guest, 'lev', 13, 48)
      assert.equal(guest.commands.length, 1)
    }
    position(view(), 'ira', 13, 47, 1)
    position(view(), 'lev', 13, 48, 1)
    assert.equal(view().revision, start + 2)
  })
}

const cases = { forecast, independent, intent, occupied, heldTogether, selection, route, hold, changedMode, turnKey }
const selected = requested.length ? requested : Object.keys(cases)
for (const name of selected) assert.ok(Object.hasOwn(cases, name), 'Unknown case ' + name)
if (shots) await mkdir(shots, { recursive: true })
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true,
  args: ['--disable-background-networking', '--disable-sync', '--disable-component-update',
    '--disable-extensions', '--no-first-run', '--no-default-browser-check',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
try {
  for (const name of selected) {
    try {
      await cases[name](browser)
      console.log('PASS', name)
    } catch (error) {
      process.exitCode = 1
      const message = error.message.replace(/https?:\/\/\S+/g, '[loopback]').split('Call log:')[0].trim()
      console.error('FAIL', name, message.slice(0, 320))
      if (error instanceof StartupError) break
    }
  }
} finally { await browser.close() }
