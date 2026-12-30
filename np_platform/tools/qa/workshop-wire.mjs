// Real browser, Runner Web, desktop game controllers and TLS. No mocks or fixed ports.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { serveRunner } from './web-target.mjs'
import { roomPort } from '../../test/web-client.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const service = await serveRunner({ port: 0 })
const errors = [], events = []
let browser, host, gm, spectator
const runner = (p, key) => p.locator('[data-runner="' + key + '"]').first()
const pane = key => gm.locator('[data-workshop="' + key + '"]')
const idle = () => gm.locator('dialog.rn-workshop[open][aria-busy=false]').waitFor()
const paper = (p, key) => p.locator('[data-paper="' + key + '"]')
const ready = p => p.locator('canvas[data-paper=canvas][data-ready=true][aria-busy=false]').waitFor()
async function command(p, method, perform, op) {
  const [reply] = await Promise.all([p.waitForResponse(r => r.url() === service.url + 'api/' + method &&
    (!op || r.request().postDataJSON().op === op)), perform()])
  const packet = await reply.json()
  assert.equal(reply.status(), 200, packet.error || method)
  return packet
}

async function invite(name, password) {
  await host.bringToFront()
  const [other] = await Promise.all([host.context().waitForEvent('page'), runner(host, 'invite').click()])
  await other.bringToFront()
  await other.setViewportSize({ width: 1024, height: 680 })
  await other.locator('.rn-overlay input[name=name]').fill(name)
  await other.locator('.rn-overlay input[name=password]').fill(password)
  const { status } = await command(other, 'join', () => runner(other, 'join').click())
  assert.equal(status.view.role, 'player')
  assert.equal(await runner(other, 'workshop').count(), 0)
  return { page: other, id: status.me }
}

async function workshop() {
  await gm.bringToFront()
  const { result } = await command(gm, 'exchange', () => runner(gm, 'workshop').click(), 'workshop.list')
  await idle()
  assert.ok(result.stamp && result.sources.length && result.formulas.length)
  await pane('create').click()
  return result
}

async function cardAccess(hero, player, observer) {
  const title = 'Городская стража · <img src=x>'
  const select = async () => {
    await workshop()
    await pane('objects').click()
    await gm.locator('[data-workshop=entity][data-id="' + hero.id + '"]').click()
    const { result } = await command(gm, 'exchange', () => pane('access').click(), 'workshop.access')
    await pane('visibility').waitFor()
    return result
  }
  async function commit() {
    const { result: review } = await command(gm, 'exchange', () => pane('preview').click(), 'workshop.preview')
    assert.ok(review.token && review.id === hero.id)
    await pane('apply').waitFor()
    const { status } = await command(gm, 'exchange', () => pane('apply').click(), 'workshop.apply')
    await gm.locator('dialog.rn-workshop').waitFor({ state: 'detached' })
    assert.deepEqual(status.view.assignments, hero.status.view.assignments)
    return status
  }
  const old = await select()
  assert.equal(await pane('preview').isDisabled(), true)
  assert.ok(await pane('preview').getAttribute('aria-description'))
  await pane('visibility').selectOption('protected')
  await pane('team').fill('Лазурь')
  await pane('inventory').selectOption('private')
  await pane('description').fill(title)
  const field = old.fields.find(row => row.visibility === 'public' && row.name !== 'x' && row.name !== 'y')
  await pane('field').selectOption(field.name)
  await pane('field-visibility').selectOption('private')
  await pane('action').selectOption('move')
  await pane('action-visibility').selectOption('private')
  await pane('rename').click()
  await pane('access').click()
  assert.equal(await pane('description').inputValue(), title)
  if (process.env.NP_SCREENSHOTS) await gm.screenshot({path: process.env.NP_SCREENSHOTS + '/workshop-access.png'})
  // A spectator may not have a map at all. Wait for the new session
  // on the observer's actual Web connection rather than a particular tile.
  const [result, published] = await Promise.all([commit(), observer.waitForResponse(async response => {
    if (response.url() !== service.url + 'api/sync') return false
    const { status } = await response.json()
    return status?.view?.sessionId && status.view.sessionId !== hero.status.view.sessionId
  })])
  const delivered = (await published.json()).status
  assert.equal(delivered.view.sessionId, result.view.sessionId)
  assert.ok(!delivered.view.entities[hero.id])
  assert.doesNotMatch(JSON.stringify(delivered), /Городская стража/)
  assert.equal(result.view.entities[hero.id].description, title)
  await player.bringToFront()
  await player.locator('.rn-sheet .rn-bio').filter({ hasText: title }).first().waitFor()
  assert.equal(await player.locator('.rn-bio img').count(), 0)
  assert.equal(await player.locator('[data-action=move]').count(), 0)
  await observer.bringToFront()
  await observer.locator('.rn-hero[data-actor="' + hero.id + '"]').waitFor({ state: 'detached' })
  assert.doesNotMatch(await observer.locator('body').innerHTML(), /Городская стража/)
  await gm.evaluate(async () => (await import('/packages/runner/locale.js')).setLanguage('en'))
  const next = await select()
  assert.equal(await pane('access').innerText(), 'Card and access')
  assert.equal(await pane('visibility').locator('option:checked').innerText(), 'Team and owner')
  assert.equal(next.card.description, title)
  assert.equal(next.card.visibility, 'protected')
  assert.equal(next.fields.find(row => row.name === field.name).visibility, 'private')
  assert.equal(next.actions.find(row => row.name === 'move').visibility, 'private')
  await pane('reset-card').click()
  await pane('field').selectOption(field.name)
  await pane('field-reset').click()
  await pane('action').selectOption('move')
  await pane('action-reset').click()
  if (process.env.NP_SCREENSHOTS) await gm.screenshot({path: process.env.NP_SCREENSHOTS + '/workshop-en.png'})
  const restored = await commit()
  assert.equal(restored.view.entities[hero.id].description, hero.status.view.entities[hero.id].description)
  await player.bringToFront()
  await player.locator('[data-action=move]').first().waitFor()
  assert.doesNotMatch(await player.locator('body').innerHTML(), /Городская стража/)
  console.log('Access OK · delegated GM, two languages, card, action, field and reset')
}

async function create(label) {
  await pane('label').fill(label)
  const { result: review } = await command(gm, 'exchange', () => pane('preview').click(), 'workshop.preview')
  assert.ok(review.token && review.id && review.lines.some(line => line.includes(label)))
  await pane('apply').waitFor()
  const { result, status } = await command(gm, 'exchange', () => pane('apply').click(), 'workshop.apply')
  assert.deepEqual(result, { ok: true, sessionId: status.view.sessionId })
  assert.equal(status.view.role, 'gm')
  assert.equal(status.view.entities[review.id].label, label)
  await gm.locator('dialog.rn-workshop').waitFor({ state: 'detached' })
  await gm.locator('.rn-sheet[data-actor-id="' + review.id + '"]').waitFor()
  await gm.getByText('Правка применена.', { exact: true }).first().waitFor()
  return { status, id: review.id }
}

try {
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, serviceWorkers: 'block' })
  ctx.setDefaultTimeout(10000)
  let number = 0
  ctx.on('page', p => {
    const index = ++number
    p.on('pageerror', e => errors.push(e.message))
    p.on('response', r => {
      const path = new URL(r.url()).pathname
      if (r.status() >= 400) errors.push([r.status(), path])
      if (['/api/blank', '/api/dispatch', '/api/exchange', '/api/join'].includes(path))
        events.push([index, path, r.status()])
    })
  })

  host = await ctx.newPage()
  await host.goto(service.url)
  await host.locator('[data-operation=blank]').click()
  await host.locator('[data-blank-source=open]').click()
  await host.locator('[data-blank=map]').check()
  const fresh = await command(host, 'blank', () => host.locator('[data-blank=create]').click())
  assert.equal(fresh.status.view.map.tiles.length, 16)
  await runner(host, 'workshop').waitFor()
  await runner(host, 'room').click()
  const password = randomUUID()
  await host.locator('.rn-overlay input[name=port]').fill(String(await roomPort()))
  await host.locator('.rn-overlay input[name=password]').fill(password)
  await runner(host, 'host').click()
  const first = await invite('Тая', password)
  gm = first.page
  const second = await invite('Лев', password)
  spectator = second.page
  await host.bringToFront()
  await host.locator('[data-delegate="' + first.id + '"]').click()
  const change = await command(host, 'dispatch', () => runner(host, 'confirmDelegate').click())
  assert.equal(change.result.ok, true)
  assert.equal(change.status.view.role, 'player')
  const remotePlayer = process.argv.includes('--remote-player')
  const player = remotePlayer ? second.page : host
  const playerId = remotePlayer ? second.id : change.status.me
  const observer = remotePlayer ? host : second.page
  await runner(host, 'workshop').waitFor({ state: 'detached' })
  if (await host.locator('.rn-room').isVisible()) await host.keyboard.press('Escape')

  const initial = await workshop()
  assert.deepEqual(initial.entities, [])
  await gm.locator('[data-workshop=source][data-id="template:fighter"]').click()
  await pane('participant').check()
  await pane('place').check()
  await pane('x').fill('1')
  await pane('y').fill('2')
  const hero = await create('Дозорная')
  assert.notEqual(hero.status.view.sessionId, change.status.view.sessionId)
  assert.equal(hero.id, initial.nextId)
  await runner(gm, 'room').click()
  const grant = gm.locator('[data-assign="' + hero.id + '"]')
  await grant.locator('select').selectOption({ value: playerId })
  const assigned = await command(gm, 'dispatch', () => grant.getByRole('button', { name: 'Назначить', exact: true }).click())
  assert.ok(assigned.result.ok)
  await gm.keyboard.press('Escape')

  const nickname = assigned.status.members.find(m => m.id === playerId).name
  for (const page of [gm, player, observer]) {
    await page.bringToFront()
    const badge = page.locator('.rn-hero[data-actor="' + hero.id + '"] .rn-you')
    await badge.waitFor()
    assert.equal(await badge.textContent(), nickname)
    await runner(page, 'players').click()
    const rows = page.locator('.rn-players .rn-player-row')
    await rows.first().waitFor()
    assert.equal(await rows.count(), 3)
    const row = rows.filter({ has: page.locator('[data-character="' + hero.id + '"]') })
    assert.equal(await row.locator('strong').textContent(), nickname)
    await page.keyboard.press('Escape')
  }
  await player.bringToFront()
  await player.locator('[data-action=move]').first().waitFor()
  await runner(player, 'paper').click()
  await player.locator('[data-paper-page=personal]').click()
  await ready(player)
  const dot = await command(player, 'dispatch', () => paper(player, 'canvas').click())
  assert.ok(dot.result.ok)
  await ready(player)
  await paper(player, 'close').click()

  const current = await workshop()
  assert.equal(current.entities.length, 1)
  await pane('blank').click()
  const note = await create('Номер пристани')
  assert.equal(note.id, current.nextId)
  assert.notEqual(note.status.view.sessionId, hero.status.view.sessionId)
  assert.equal(note.status.view.assignments[hero.id], playerId)
  assert.equal(await runner(observer, 'workshop').count(), 0)
  await player.bringToFront()
  const message = await player.locator('.rn-toast:not([hidden])').allTextContents()
  await runner(player, 'paper').click()
  await ready(player)
  const read = await command(player, 'check', () => player.locator('[data-paper-page=personal]').click())
  assert.equal(read.result.sheet.lines.length, 1)
  assert.equal(read.result.sheet.lines[0].owner, playerId)
  await paper(player, 'close').click()
  await player.locator('[data-actor="' + hero.id + '"]').first().click()
  const moved = await command(player, 'dispatch', () => player.keyboard.press('ArrowRight'))
  assert.ok(moved.result.ok)
  assert.equal(moved.status.view.entities[hero.id].position.x, 2)
  assert.equal(moved.status.view.entities[note.id].label, 'Номер пристани')
  assert.equal(moved.status.view.sessionId, note.status.view.sessionId)
  assert.doesNotMatch(message.join(' '), /Дождитесь подтверждения управления/)
  if (process.argv.includes('--access')) await cardAccess({ ...hero, status: note.status }, player, observer)
  assert.deepEqual(errors, [])
  console.log('Workshop Web OK: three tabs, delegated GM, two verified receipts, private sheet, player movement')
} catch (error) {
  console.error('HTTP and UI diagnostics', errors, events)
  for (const p of [host, gm, spectator]) if (p && !p.isClosed())
    console.error(await p.evaluate(() => ({
      role: document.querySelector('#session-state')?.textContent,
      error: document.querySelector('[data-workshop=error]')?.textContent,
      selection: document.querySelector('.rn-sheet')?.dataset.actorId,
      panel: document.querySelector('dialog[open]')?.className,
    })).catch(() => null))
  throw error
} finally {
  await browser?.close()
  await service.close()
}
