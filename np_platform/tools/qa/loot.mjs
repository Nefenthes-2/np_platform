// node --preserve-symlinks tools/qa/loot.mjs [--guide-screens=<new directory>]
// An isolated table, two independent guest profiles and the actual local Web UI.
// Each action starts at a control. Observe the replies the application received.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { serveRunner } from './web-target.mjs'
import { roomPort } from '../../test/web-client.js'
import { example } from '../../desktop/examples.js'
import { inspect } from '../../desktop/inspect.js'
import { platformPage } from '../../desktop/protocol.js'
import { buildProject, exportProject, importProject } from '../../packages/project/index.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const frames = process.argv.find(arg => arg.startsWith('--guide-screens='))?.slice('--guide-screens='.length)
const viewport = { width: 1366, height: 768 }
const story = 'loot'
const inLibrary = '[data-story=' + story + ']'
const tool = id => '[data-runner="' + id + '"]'
const hero = id => '.rn-hero[data-actor="' + id + '"]'
const operation = id => '[data-operation="' + id + '"]'
const password = randomUUID()
const errors = [], latest = new WeakMap()
let browser, service

async function frame(page, name, ...targets) {
  if (!frames) return
  assert.ok(targets.length > 0 && targets.length <= 3, name)
  await page.bringToFront()
  await page.mouse.move(2, 1)
  await page.locator('.rn-moving').first().waitFor({ state: 'hidden' })
  for (const key of targets) await page.locator(key).waitFor()
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  const boxes = await page.evaluate(keys => keys.map(selector => {
    const node = document.querySelector(selector)
    const r = node.getBoundingClientRect()
    if (node.disabled || !node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)))
      throw Error('Unreachable control ' + selector)
    return r.toJSON()
  }), targets)
  await healthy(page)
  const visible = await page.locator('body').innerText()
  assert.ok(!visible.includes(password) && !/127\.0\.0\.1|localhost:|file:\/\/|[a-z]:[\\/]|[?]join=|#owner=/i.test(visible))
  assert.equal(await page.locator('input[type=password]:visible, .rn-invite:visible').count(), 0)
  for (const r of boxes)
    assert.ok(r.x >= 0 && r.y >= 0 && r.right <= 1367 && r.bottom <= 769 && r.width * r.height > 0, name)
  const png = await page.screenshot()
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1366, 768])
  const file = join(frames, 'lt51-' + name)
  await writeFile(file + '.png', png, { flag: 'wx' })
  await writeFile(file + '.json', JSON.stringify(boxes), { flag: 'wx' })
}

async function healthy(p) {
  const notice = p.locator('#np-note:not([hidden]):not([data-info]), #transport[open]')
  assert.deepEqual(await notice.allTextContents(), [])
}

function watch(page, packet) {
  if (packet.status && packet.seq > (latest.get(page)?.seq ?? -1)) latest.set(page, packet)
  return packet
}

async function current(page, revision) {
  const end = Date.now() + 12000
  while ((latest.get(page)?.status.view?.revision ?? -1) < revision) {
    if (Date.now() > end) throw Error('No update at revision ' + revision)
    await pause(40)
  }
  return latest.get(page).status.view
}

async function openPage(url, size = viewport) {
  const p = await browser.newPage({ viewport: size, locale: 'ru-RU', serviceWorkers: 'block' })
  p.setDefaultTimeout(12000)
  p.on('pageerror', e => errors.push(e.message))
  p.on('response', r => {
    const path = new URL(r.url()).pathname
    // A changed audience retires old portrait requests. The current images
    // and any visible application error are checked independently.
    if (r.status() === 410 && path === '/api/image') return
    if (r.status() >= 400) errors.push([path, r.status()])
    if (path === '/api/sync' && r.ok()) r.json().then(data => watch(p, data)).catch(() => {
      if (!p.isClosed()) errors.push('Incomplete table update')
    })
  })
  if (url) {
    await p.goto(url)
    await p.locator('body[data-ready=true]').waitFor()
  }
  return p
}

async function command(p, method, perform) {
  const [reply] = await Promise.all([p.waitForResponse(service.url + 'api/' + method), perform()])
  assert.equal(reply.status(), 200, method)
  return watch(p, await reply.json())
}

async function portraits(p) {
  await p.waitForFunction(() => {
    const faces = [...document.querySelectorAll('.rn-hero img')]
    return faces.length >= 2 && faces.every(i => i.complete && i.naturalWidth)
  })
  await healthy(p)
}

async function library(p, mode, screenshot) {
  await p.locator(inLibrary).click()
  const key = mode === 'practice' ? 'practice' : 'play'
  if (screenshot) await frame(p, screenshot, inLibrary, operation(key))
  const { status } = await command(p, mode, () => p.locator(operation(key)).click())
  await p.locator('#runner').waitFor()
  await portraits(p)
  assert.equal(status.view.role, mode === 'practice' ? 'player' : 'gm')
  assert.equal(!!status.practice, mode === 'practice')
  return status.view
}

async function invite(host, id, name) {
  const url = await host.locator(tool('invite')).getAttribute('href')
  assert.match(url, /^\/\?join=\d+$/)
  const p = await openPage(new URL(url, service.url).href)
  await p.locator('.rn-overlay input[name=name]').fill(name)
  await p.locator('.rn-overlay input[name=password]').fill(password)
  const { status } = await command(p, 'join', () => p.locator(tool('join')).click())
  assert.equal(status.connection, 'client')
  assert.equal(status.view.role, 'player')
  assert.equal(await p.locator(tool('save') + ', ' + tool('workshop')).count(), 0)
  await host.bringToFront()
  const assign = host.locator('[data-assign="' + id + '"]')
  await assign.locator('select').selectOption(status.me)
  const grant = await command(host, 'dispatch', () => assign.locator('button[type=submit]').click())
  assert.ok(grant.result.ok)
  assert.equal(grant.status.view.assignments[id], status.me)
  assert.ok((await current(p, grant.status.view.revision)).entities[id].controlled)
  return p
}

async function seats(host, firstId, secondId) {
  await host.locator(tool('room')).click()
  await host.locator('.rn-overlay input[name=port]').fill(String(await roomPort()))
  await host.locator('.rn-overlay input[name=password]').fill(password)
  await command(host, 'host', () => host.locator(tool('host')).click())
  await host.locator(tool('invite')).waitFor()
  const a = await invite(host, firstId, 'Тая')
  const b = await invite(host, secondId, 'Никита')
  await host.keyboard.press('Escape')
  const revision = latest.get(host).status.view.revision
  for (const [p, id] of [[a, firstId], [b, secondId]]) {
    await current(p, revision)
    await select(p, id)
    await portraits(p)
  }
  return [a, b]
}

async function save(host) {
  const [response, download] = await Promise.all([
    host.waitForResponse(service.url + 'api/save'), host.waitForEvent('download'), host.locator(tool('save')).click(),
  ])
  assert.equal(response.status(), 200)
  const name = download.suggestedFilename()
  assert.match(name, /\.npsave$/)
  const chunks = []
  for await (const chunk of await download.createReadStream()) chunks.push(chunk)
  const buffer = Buffer.concat(chunks)
  assert.ok(buffer.length && buffer.equals(await response.body()))
  return { name, buffer, mimeType: 'application/octet-stream' }
}

async function restore(p, file) {
  const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.locator(tool('load')).click()])
  const { status } = await command(p, 'restore', () => chooser.setFiles(file))
  assert.equal(status.view.role, 'gm')
  await portraits(p)
  return status.view
}

// Load the real Maker page through the desktop allowlist. Only the native
// bridge and file picker are replaced. The exporter writes an actual archive.
async function maker(item) {
  const page = await openPage(null, { width: 1024, height: 680 })
  const root = 'http://127.0.0.1'
  const source = await example(story, (name, data) => ({ name, data: data.toString('base64'), mime: 'image/png' }))
  const initial = buildProject(source)
  const dir = await mkdtemp(join(tmpdir(), 'NP-loot-maker-'))
  const file = join(dir, story + '.npprj')
  try {
    await page.route('**/*', async route => {
      const url = new URL(route.request().url())
      if (url.origin !== root) return route.abort()
      const doc = await platformPage({ url: 'np://desktop' + url.pathname, method: 'GET' })
      await route.fulfill({ status: doc.status, headers: Object.fromEntries(doc.headers),
        body: Buffer.from(await doc.arrayBuffer()) })
    })
    await page.exposeFunction('inspectProject', inspect)
    await page.exposeFunction('openExample', id => {
      assert.equal(id, story)
      return source
    })
    await page.exposeFunction('writeArchive', async draft => {
      await exportProject(file, draft)
      return { path: story + '.npprj' }
    })
    await page.addInitScript(() => {
      window.np = { platform() {}, onShow() {}, onQuestion() {}, modified() {}, example: window.openExample,
        inspect: window.inspectProject, exportProject: window.writeArchive }
    })
    await page.goto(root + '/desktop/maker.html')
    await page.locator('body[data-ready=true]').waitFor()
    await page.locator(inLibrary).click()
    await page.locator(operation('edit')).click()
    await page.locator('[data-maker=inspect]').filter({ hasText: 'Проверить' }).waitFor()
    await page.locator('[data-maker=entities]').click()
    await page.locator('[data-entity="' + item + '"]').click()
    const field = initial.ui.entities[item].ownerField
    const owner = initial.script.entities[item].relations?.[field]
    assert.ok(field)
    await page.locator('[data-field="' + field + '"]').waitFor()
    await page.getByRole('button', { name: 'Карточка и доступ' }).click()
    const card = page.locator('#maker dialog[open]')
    assert.equal(await card.getByLabel('Связь с владельцем предмета', { exact: true }).inputValue(), field)
    assert.equal(await card.getByLabel('Начальный владелец', { exact: true }).inputValue(), owner ?? '')
    await page.keyboard.press('Escape')
    await card.waitFor({ state: 'detached' })
    await page.locator('[data-maker=export]').click()
    await page.locator('.mk-toast').filter({ hasText: '.npprj' }).waitFor()
    const built = buildProject(await importProject(file))
    assert.equal(built.id, initial.id)
    console.log('Maker · ownership, cancellation and .npprj round trip passed')
  } finally {
    await page.close()
    await rm(dir, { recursive: true, force: true })
  }
}

const cell = (x, y) => '[data-cell="' + x + ',' + y + '"]'
const shortcut = key => '.rn-shortcut[data-action="' + key + '"]'
const panel = '[data-panel=bag]'
const bag = 'dialog[data-current-panel=bag][open]'
const pickup = cell(2, 3)
const confirm = tool('confirm')
const red = 'ВзятьАлую', blue = 'ВзятьСинюю'
const inside = key => bag + ' [data-sheet-action="' + key + '"]'
const engraving = { rubyLens: 'Чайка с искрой в клюве', skyLens: 'Парус в лунной дорожке' }

async function select(p, id) {
  await p.bringToFront()
  await p.locator(hero(id)).click()
  await p.locator('.rn-sheet[data-actor-id="' + id + '"]').waitFor()
}

async function aim(p, action, target, fromBag = false) {
  await p.locator(fromBag ? inside(action) : shortcut(action)).click()
  await p.locator(target).click()
  await p.locator(confirm + ':enabled').waitFor()
}

async function commit(p, step, ...targets) {
  if (step) await frame(p, step, ...targets, confirm)
  const { status, result } = await command(p, 'dispatch', () => p.locator(confirm).click())
  assert.ok(result.ok, result.message || result.code)
  await p.locator(confirm).waitFor({ state: 'hidden' })
  return status.view
}

async function inventory(p, id, item, step) {
  await select(p, id)
  if (step) await frame(p, step, panel)
  await p.locator(panel).click()
  await p.locator(bag + '[data-character-panel="' + id + '"]').waitFor()
  const items = await p.locator(bag + ' [data-item]').evaluateAll(nodes => nodes.map(n => n.dataset.item))
  assert.deepEqual(items, item ? [item] : [])
  if (item) assert.ok((await p.locator(bag).innerText()).includes(engraving[item]))
}

async function closeBag(p) {
  await p.keyboard.press('Escape')
  await p.locator(bag).waitFor({ state: 'hidden' })
}

// Resolve both real confirmations at the same revision. Neither the commands
// nor their replies are generated by the harness.
async function compete(first, second, levAction) {
  const endpoint = service.url + 'api/dispatch'
  const sent = []
  let release
  const both = new Promise(resolve => { release = resolve })
  const hold = async route => {
    sent.push(route.request().postDataJSON())
    if (sent.length === 2) release()
    await both
    await route.continue()
  }
  const pages = [first, second]
  for (const p of pages) await p.route(endpoint, hold)
  const timer = setTimeout(release, 8000)
  try {
    const replies = await Promise.all(pages.map(p => command(p, 'dispatch', () => p.locator(confirm).click())))
    assert.equal(sent.length, 2)
    assert.ok(Number.isInteger(sent[0].revision) && sent[0].sessionId)
    assert.equal(sent[0].revision, sent[1].revision)
    assert.equal(sent[0].sessionId, sent[1].sessionId)
    assert.deepEqual(sent.map(c => c.actor).sort(), ['ira', 'lev'])
    assert.ok(sent.every(c => c.action === (c.actor === 'ira' ? red : levAction) && c.args.цель === 'pile'))
    assert.equal(replies.filter(p => p.result.ok).length, 1)
    const winner = replies.findIndex(p => p.result.ok)
    assert.equal(replies[1 - winner].result.code, 'STALE')
    return winner
  } finally {
    release()
    clearTimeout(timer)
    for (const p of pages) await p.unroute(endpoint, hold)
  }
}

// Every lens must have exactly one home. A pile and a lamp are not owners.
function locations(view, ruby, sky) {
  assert.equal(view.role, 'gm')
  const e = view.entities
  for (const [item, place] of [['rubyLens', ruby], ['skyLens', sky]]) {
    const found = []
    for (const id of ['pile', 'spare', 'ira', 'lev'])
      for (const carried of e[id].fields.вещи) if (carried === item) found.push(id)
    for (const id of ['redLamp', 'blueLamp']) if (e[id].fields.стекло === item) found.push(id)
    assert.deepEqual(found, [place], item)
    assert.equal(e[item].fields.хозяин, ['ira', 'lev'].includes(place) ? place : null)
  }
  for (const id of ['pile', 'spare']) assert.equal(!!e[id].position, ruby === id || sky === id)
  for (const id of ['ira', 'lev']) assert.ok(e[id].fields.вещи.length <= 1)
}

async function walk(p, id, x, y, step) {
  const end = cell(x, y)
  await aim(p, 'Идти', end)
  const view = await commit(p, step, shortcut('Идти'), end)
  assert.deepEqual(view.entities[id].position, { x, y })
  return view
}

async function delivery(p, id, row, lesson) {
  await select(p, id)
  await walk(p, id, 5, 3, lesson && id === 'ira' ? 'bridge' : undefined)
  await walk(p, id, 8, row)
  const lamp = cell(9, row)
  await aim(p, 'Зажечь', lamp)
  const view = await commit(p, lesson ? 'light-' + id : undefined, shortcut('Зажечь'), lamp)
  assert.ok(view.entities[row === 2 ? 'redLamp' : 'blueLamp'].fields.горит)
  assert.deepEqual(view.entities[id].fields.вещи, [])
  return view
}

async function tutorial() {
  const p = await openPage(service.url)
  const start = await library(p, 'example', 'open')
  locations(start, 'pile', 'pile')
  assert.deepEqual(start.entities.pile.position, { x: 2, y: 3 })
  await select(p, 'ira')
  await frame(p, 'take', hero('ira'), shortcut(red))
  await aim(p, red, pickup)
  const first = await commit(p, 'pile', pickup)
  locations(first, 'ira', 'pile')
  assert.match(first.entities.pile.fields.находка, /синяя линза/)
  await inventory(p, 'ira', 'rubyLens', 'bag')
  await frame(p, 'pass', bag + ' [data-item=rubyLens]', inside('Передать'))
  await aim(p, 'Передать', cell(2, 4), true)
  locations(await commit(p, 'receive', cell(2, 4)), 'lev', 'pile')
  await inventory(p, 'ira')
  await closeBag(p)
  await inventory(p, 'lev', 'rubyLens')
  await closeBag(p)
  await frame(p, 'drop', hero('lev'), shortcut('Выложить'))
  await aim(p, 'Выложить', pickup)
  const back = await commit(p, 'ground', pickup)
  locations(back, 'pile', 'pile')
  assert.deepEqual(back.entities.pile.position, { x: 2, y: 3 })
  await aim(p, blue, pickup)
  locations(await commit(p, 'share', shortcut(blue), pickup), 'pile', 'lev')
  await select(p, 'ira')
  await aim(p, red, pickup)
  const filled = await commit(p)
  locations(filled, 'ira', 'lev')
  await inventory(p, 'lev', 'skyLens')
  await closeBag(p)
  await frame(p, 'save', tool('save'), tool('load'))
  const file = await save(p)

  // A fresh tab cannot inherit the first table's inventory.
  const q = await openPage(service.url)
  locations(await library(q, 'example'), 'pile', 'pile')
  const restored = await restore(q, file)
  assert.equal(restored.revision, filled.revision)
  locations(restored, 'ira', 'lev')
  await inventory(q, 'ira', 'rubyLens')
  await closeBag(q)
  await inventory(q, 'lev', 'skyLens')
  await closeBag(q)
  await healthy(p)
  await p.close()

  const firstLamp = await delivery(q, 'ira', 2, true)
  locations(firstLamp, 'redLamp', 'lev')
  assert.equal(firstLamp.entities.pier.fields.рейсы, 0)
  const finish = await delivery(q, 'lev', 4, true)
  locations(finish, 'redLamp', 'blueLamp')
  assert.equal(finish.entities.pier.fields.рейсы, 1)
  await inventory(q, 'lev')
  assert.match(await q.locator(bag).innerText(), /Оба огня горят/)
  const again = inside('НоваяВахта')
  await frame(q, 'again', again)
  for (const id of ['lev', 'ira']) {
    if (id === 'ira') await inventory(q, id)
    const { status, result } = await command(q, 'dispatch', () => q.locator(again).click())
    assert.ok(result.ok)
    const view = status.view
    assert.equal(view.entities.pier.fields.рейсы, 1)
    if (id === 'lev') {
      assert.ok(view.entities.lev.fields.готов)
      locations(view, 'redLamp', 'blueLamp')
    } else {
      locations(view, 'pile', 'pile')
      for (const actor of ['ira', 'lev', 'pile'])
        assert.deepEqual(view.entities[actor].position, start.entities[actor].position)
    }
    await closeBag(q)
  }
  await healthy(q)
  console.log('Runner Web · exchange, shared ground, .npsave, both lights and a second watch passed')
  await rangeCheck(q)
  await q.close()
}

async function rangeCheck(p) {
  await select(p, 'lev')
  const away = await walk(p, 'lev', 4, 3)
  assert.equal(away.entities.pier.fields.дальность, 1)
  await p.locator(shortcut(red) + ':disabled').waitFor()
  await p.locator(tool('tools')).first().click()
  await p.locator(tool('parameters')).first().click()
  const row = p.locator('[data-parameter="0"]')
  const input = row.locator('input')
  assert.equal(await input.inputValue(), '1')
  await input.fill('2')
  const changed = await command(p, 'dispatch', () => row.locator('button').click())
  assert.ok(changed.result.ok)
  assert.equal(changed.status.view.entities.pier.fields.дальность, 2)
  await p.keyboard.press('Escape')
  await select(p, 'lev')
  await aim(p, red, pickup)
  const taken = await commit(p)
  assert.deepEqual(taken.entities.lev.position, away.entities.lev.position)
  locations(taken, 'lev', 'pile')
  await healthy(p)
  console.log('Runner Web · interaction range 1 → 2 passed')
}

async function practice() {
  const p = await openPage(service.url, { width: 1024, height: 680 })
  const start = await library(p, 'practice')
  assert.ok(start.entities.ira.controlled && start.entities.lev.controlled)
  assert.equal(await p.locator(tool('save')).count(), 0)
  assert.ok(!start.entities.rubyLens && !start.entities.skyLens)
  await select(p, 'lev')
  await aim(p, red, pickup)
  const taken = await commit(p)
  assert.equal(taken.entities.rubyLens.fields.хозяин, 'lev')
  assert.equal(taken.entities.skyLens, undefined)
  await inventory(p, 'lev', 'rubyLens')
  await closeBag(p)
  await select(p, 'ira')
  await aim(p, blue, pickup)
  const full = await commit(p)
  assert.equal(full.entities.skyLens.fields.хозяин, 'ira')
  assert.equal(full.entities.pile, undefined)
  await p.locator(shortcut('Передать') + ':disabled').waitFor()
  await inventory(p, 'ira', 'skyLens')
  await p.locator(inside('Передать') + ':disabled').waitFor()
  await closeBag(p)
  const other = cell(1, 4)
  await aim(p, 'Выложить', other)
  const one = await commit(p)
  assert.equal(one.entities.skyLens, undefined)
  assert.deepEqual(one.entities.pile.position, { x: 1, y: 4 })
  await select(p, 'lev')
  await aim(p, 'Выложить', pickup)
  const two = await commit(p)
  assert.ok(!two.entities.skyLens && !two.entities.rubyLens)
  assert.deepEqual(two.entities.spare.position, { x: 2, y: 3 })
  assert.match(two.entities.pile.fields.находка, /синяя линза/)
  assert.match(two.entities.spare.fields.находка, /алая линза/)
  await aim(p, blue, other)
  assert.equal((await commit(p)).entities.pile, undefined)
  await select(p, 'ira')
  await aim(p, red, pickup)
  assert.equal((await commit(p)).entities.spare, undefined)
  const top = await delivery(p, 'ira', 2)
  assert.equal(top.entities.rubyLens, undefined)
  const end = await delivery(p, 'lev', 4)
  assert.equal(end.entities.skyLens, undefined)
  assert.equal(end.entities.lev.fields.рейсы, 1)
  await healthy(p)
  await p.close()
  console.log('Practice · full bag, two ground cells and both deliveries at 1024×680 passed')
}

function privateBag(view, id, partner, item) {
  assert.equal(view.role, 'player')
  assert.ok(view.entities[id].controlled)
  assert.deepEqual(view.entities[id].fields.вещи, item ? [item] : [])
  for (const field of ['вещи', 'несу', 'свободен', 'цель'])
    assert.ok(!Object.hasOwn(view.entities[partner].fields, field), field)
  const payload = JSON.stringify(view)
  for (const [lens, text] of Object.entries(engraving)) {
    if (item === lens) {
      assert.equal(view.entities[lens].fields.хозяин, id)
      assert.equal(view.entities[lens].fields.гравировка, text)
    } else {
      assert.ok(!payload.includes(lens) && !payload.includes(text), 'Private item exposed to ' + id)
    }
  }
}

async function room() {
  const host = await openPage(service.url)
  await library(host, 'example')
  const pages = await seats(host, 'ira', 'lev')
  const start = latest.get(host).status.view.revision
  const actors = ['ira', 'lev']
  for (const [i, p] of pages.entries()) {
    const view = await current(p, start)
    privateBag(view, actors[i], actors[1 - i])
    assert.equal(view.entities.pile.fields.вещи, undefined)
    await aim(p, red, pickup)
  }
  const i = await compete(...pages, red)
  const winner = pages[i], partner = pages[1 - i]
  const id = actors[i], other = actors[1 - i]
  const after = await current(host, start + 1)
  assert.equal(after.revision, start + 1)
  locations(after, id, 'pile')
  privateBag(await current(winner, after.revision), id, other, 'rubyLens')
  privateBag(await current(partner, after.revision), other, id)
  await inventory(winner, id, 'rubyLens')
  await aim(winner, 'Передать', other === 'ira' ? cell(1, 3) : cell(2, 4), true)
  const sent = await commit(winner)
  locations(await current(host, sent.revision), other, 'pile')
  privateBag(sent, id, other)
  privateBag(await current(partner, sent.revision), other, id, 'rubyLens')
  await inventory(partner, other, 'rubyLens')
  await closeBag(partner)
  await inventory(winner, id)
  assert.ok(!(await winner.locator('body').innerText()).includes(engraving.rubyLens))
  await closeBag(winner)
  await aim(winner, blue, pickup)
  const done = await commit(winner)
  locations(await current(host, done.revision), other, id)
  const received = await current(partner, done.revision)
  privateBag(done, id, other, 'skyLens')
  privateBag(received, other, id, 'rubyLens')
  assert.ok(!done.entities.pile && !received.entities.pile)
  // Return both items to the same point. With different choices the stale
  // request must still be confirmed again against the updated pile.
  let rev = done.revision
  for (const [index, player] of pages.entries()) {
    await current(player, rev)
    await select(player, actors[index])
    await aim(player, 'Выложить', pickup)
    rev = (await commit(player)).revision
  }
  locations(await current(host, rev), 'pile', 'pile')
  for (const [index, player] of pages.entries()) {
    privateBag(await current(player, rev), actors[index], actors[1 - index])
    await aim(player, index ? blue : red, pickup)
  }
  const picked = await compete(...pages, blue)
  locations(await current(host, rev + 1), picked ? 'pile' : 'ira', picked ? 'lev' : 'pile')
  const waiting = pages[1 - picked]
  await current(waiting, rev + 1)
  await select(waiting, actors[1 - picked])
  await aim(waiting, picked ? red : blue, pickup)
  const final = await commit(waiting)
  assert.equal(final.revision, rev + 2)
  locations(await current(host, final.revision), 'ira', 'lev')
  privateBag(await current(pages[0], final.revision), 'ira', 'lev', 'rubyLens')
  privateBag(await current(pages[1], final.revision), 'lev', 'ira', 'skyLens')
  for (const p of [...pages, host]) {
    await healthy(p)
    await p.close()
  }
  console.log('Two Web guests · same and different picks, exclusive ownership and transfer passed')
}

async function exercise() {
  await maker('rubyLens')
  await tutorial()
  await practice()
  await room()
  if (frames) console.log('Guide:', frames)
}

try {
  if (frames) await mkdir(frames)
  service = await serveRunner({ port: 0 })
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
  await exercise()
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await service?.close()
}
