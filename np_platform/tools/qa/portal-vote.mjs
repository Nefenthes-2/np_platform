// Exercise a real file, three browser tabs, Web polling and TLS ballots.
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { portalFile } from '../guide/portal-file.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { serveRunner } from './web-target.mjs'
import { roomPort } from '../../test/web-client.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const service = await serveRunner({ port: 0 })
const errors = [], events = []
const frames = process.argv.find(arg => arg.startsWith('--guide-screens='))?.slice('--guide-screens='.length)
const cell = (x, y) => '[data-cell="' + x + ',' + y + '"]'
const door = id => '[data-context-zone="' + id + '"]'
const option = id => '[data-portal=go][data-choice="' + id + '"]'
const password = randomUUID()
async function frame(page, name, ...targets) {
  if (!frames) return
  const file = join(frames, 'v51-' + name)
  await page.bringToFront()
  await page.mouse.move(2, 1)
  for (const selector of targets) await page.locator(selector).first().waitFor()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const text = await page.locator('body').innerText()
  assert.ok(!text.includes(password) && !/127\.0\.0\.1|file:\/\/\/|localhost:\d+/.test(text))
  const boxes = await Promise.all(targets.map(selector => page.locator(selector).first().boundingBox()))
  for (const box of boxes) {
    const { x, y, width, height } = box
    assert.ok(x >= 0 && y >= 0 && x + width <= 1367 && y + height <= 769 && width * height > 0, name)
  }
  const bytes = await page.screenshot()
  assert.equal(bytes.readUInt32BE(16), 1366)
  assert.equal(bytes.readUInt32BE(20), 768)
  await writeFile(file + '.png', bytes, { flag: 'wx' })
  await writeFile(file + '.json', JSON.stringify(boxes), { flag: 'wx' })
}
let browser, host
const runner = (p, key) => p.locator('[data-runner="' + key + '"]').first()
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
const poll = (page, action) => page.locator('[data-portal="' + action + '"]')
const choice = (page, id) => page.locator('[data-portal="go"][data-choice="' + id + '"]')
const capture = async (page, name) => {
  if (process.env.NP_SCREENSHOTS) await page.screenshot({ path: process.env.NP_SCREENSHOTS + '/portal-' + name + '.png' })
}
async function move(key) {
  await host.bringToFront()
  await host.locator('.rn-hero[data-actor=north]').click()
  if (key === 'double') await frame(host, 'move', '.rn-hero[data-actor=north]', cell(2, 2))
  const packet = await command(host, 'dispatch', () =>
    key === 'double' ? host.locator(cell(2, 2)).dblclick() : host.keyboard.press(key))
  assert.ok(packet.result.ok)
  return packet.status
}
async function vote(page, id) {
  await page.bringToFront()
  await poll(page, 'dialog').waitFor()
  const answer = await command(page, 'exchange', () =>
    (id ? choice(page, id) : poll(page, 'stay')).click(), 'portal.vote')
  assert.ok(answer.result.ok)
  await poll(page, 'open').waitFor()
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
  if (frames) await mkdir(frames)
  await host.goto(service.url)
  await frame(host, 'file', '[data-operation=local]')
  const [dialog] = await Promise.all([host.waitForEvent('filechooser'), host.locator('[data-operation=local]').click()])
  const project = await portalFile()
  const loaded = await command(host, 'npprj', () => dialog.setFiles({
    name: project.name, mimeType: 'application/octet-stream', buffer: project.bytes,
  }))
  assert.equal(loaded.status.view.map.board.id, 'start')
  await runner(host, 'workshop').waitFor()
  await frame(host, 'cell', cell(2, 2))
  for (const hidden of [true, false]) {
    await host.locator(cell(2, 2)).click({ button: 'right' })
    await frame(host, hidden ? 'hide' : 'show', door('arch'), door('stairs'))
    const reply = await command(host, 'dispatch', () => host.locator(door('arch')).click())
    assert.ok(reply.result.ok)
    assert.equal(!!reply.status.view.map.zones.find(z => z.id === 'arch').hidden, hidden)
    assert.equal(reply.status.view.portal, undefined)
  }
  await frame(host, 'room', '[data-runner=room]')
  await runner(host, 'room').click()
  await host.locator('.rn-overlay input[name=port]').fill(String(await roomPort()))
  await host.locator('.rn-overlay input[name=password]').fill(password)
  await runner(host, 'host').click()
  const first = await invite('Тая', password)
  const second = await invite('Антон', password)
  const a = first.page, b = second.page
  const guestSize = process.argv.includes('--desktop') ? { width: 1024, height: 680 } : { width: 375, height: 666 }
  await b.setViewportSize(guestSize)
  await host.bringToFront()
  if (await host.locator('.rn-room').isVisible()) await host.keyboard.press('Escape')
  // An active tool must not lose focus in the middle of a gesture. A new
  // question should still appear as soon as the player is done with it.
  await a.bringToFront()
  await a.locator('#np-sound').click()
  await a.locator('.np-volume-bar').waitFor()
  const entered = await move('double')
  assert.equal(entered.view.portal.choices.length, 2)
  await poll(host, 'dialog').waitFor()
  await frame(host, 'fold', '[data-portal=fold]', '[data-portal=close]')
  await poll(host, 'fold').click()
  await poll(host, 'open').waitFor()
  await a.bringToFront()
  await poll(a, 'open').waitFor()
  assert.equal(await poll(a, 'dialog').isVisible(), false)
  await a.keyboard.press('Escape')
  await a.locator('.np-volume-bar').waitFor({ state: 'hidden' })
  await poll(a, 'dialog').waitFor()
  if (frames) {
    await a.setViewportSize({ width: 1366, height: 768 })
    await frame(a, 'vote', option('arch'), '[data-portal=stay]')
  }
  await vote(a, 'arch')
  await b.bringToFront()
  await poll(b, 'dialog').waitFor()
  await capture(b, 'guest')
  assert.ok(await poll(b, 'dialog').evaluate(el => el.scrollWidth <= el.clientWidth))
  await vote(b, null)
  if (frames) {
    await b.setViewportSize({ width: 1366, height: 768 })
    await frame(b, 'again', '[data-portal=open]')
    await b.setViewportSize(guestSize)
  }
  await b.bringToFront()
  await poll(b, 'open').click()
  await vote(b, 'arch')
  await host.bringToFront()
  await poll(host, 'open').click()
  await host.waitForFunction(() => document.querySelector('[data-choice=arch] .rn-portal-count')?.textContent === '2')
  await capture(host, 'gm')
  await frame(host, 'veto', option('arch') + ' .rn-portal-count', '[data-portal=stay]')
  const cancelled = await command(host, 'dispatch', () => host.keyboard.press('Escape'))
  assert.ok(cancelled.result.ok)
  assert.equal(cancelled.status.view.map.board.id, 'start')
  assert.equal(cancelled.status.view.portal, undefined)
  for (const p of [a, b, host]) {
    await poll(p, 'dialog').waitFor({ state: 'hidden' })
    await poll(p, 'open').waitFor({ state: 'hidden' })
  }
  await move('ArrowLeft')
  await b.bringToFront()
  await b.locator('#np-sound').click()
  await b.locator('.np-volume-bar').waitFor()
  const again = await move('ArrowRight')
  assert.ok(again.view.portal.revision > entered.view.portal.revision)
  assert.equal(again.extras.portal.choices[0].votes, 0)
  await vote(a, 'stairs')
  await host.bringToFront()
  await host.waitForFunction(() => document.querySelector('[data-choice=stairs] .rn-portal-count')?.textContent === '1')
  await frame(host, 'go', option('stairs'))
  const answer = await command(host, 'dispatch', () => choice(host, 'stairs').click())
  assert.ok(answer.result.ok)
  assert.equal(answer.status.view.map.board.id, 'stairs')
  for (const p of [a, b, host]) {
    await poll(p, 'dialog').waitFor({ state: 'hidden' })
    await poll(p, 'open').waitFor({ state: 'hidden' })
  }
  await b.bringToFront()
  await b.keyboard.press('Escape')
  await b.locator('.np-volume-bar').waitFor({ state: 'hidden' })
  await b.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await poll(b, 'dialog').isVisible(), false)
  const { north, south } = answer.status.view.entities
  assert.deepEqual(north.position, { x: 5, y: 3 })
  assert.notDeepEqual(north.position, south.position)
  await frame(host, 'arrival', cell(5, 3), cell(south.position.x, south.position.y))
  assert.deepEqual(errors, [])
  console.log('Travel vote OK. Three tabs, two destinations, vote change, GM veto and second entrance.')
} catch (error) {
  console.error(error, errors.slice(0, 5), events.slice(-7))
  for (const [i, p] of (browser?.contexts()[0]?.pages() ?? []).entries()) {
    if (p.isClosed()) continue
    console.error(i, await p.locator('body').innerText().then(s => s.slice(-420)))
    await capture(p, 'error-' + i)
  }
  throw error
} finally {
  await browser?.close()
  await service.close()
}
