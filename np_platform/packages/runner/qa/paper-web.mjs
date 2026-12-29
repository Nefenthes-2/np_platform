// Real Runner Web including its HTTP adapter, TLS room, release allowlist,
// status long-poll and reconnection. No fixed ports, installed app or saved profile.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { serveRunner } from '../../../tools/qa/web-target.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const service = await serveRunner({ port: 0 })
const errors = [], events = []
let browser

async function freePort() {
  const local = createServer().listen(0, '127.0.0.1')
  await once(local, 'listening')
  const { port } = local.address()
  const closed = once(local, 'close')
  local.close()
  await closed
  return String(port)
}

const control = (page, id) => page.locator('[data-runner="' + id + '"]').first()
const item = (page, id) => page.locator('[data-paper="' + id + '"]')
const tab = (page, id) => page.locator('[data-paper-page="' + id + '"]')
const response = (page, op) => page.waitForResponse(r => r.url() === service.url + 'api/' + op)
async function count(page, n) {
  await page.waitForFunction(n => document.querySelector('[data-paper=count]')?.textContent.endsWith('· ' + n) &&
    document.querySelector('canvas[data-paper=canvas][data-ready=true][aria-busy=false]'), n, { polling: 25 })
}

async function open(page) {
  assert.equal(await item(page, 'window').count(), 0)
  await control(page, 'paper').click()
  await page.locator('dialog[open][data-paper=window]').waitFor()
}

async function draw(page, n) {
  // Use the active tab of this isolated headless browser for each real pointer gesture.
  await page.bringToFront()
  const rect = await item(page, 'canvas').boundingBox()
  async function gesture() {
    await page.mouse.move(rect.x + rect.width * .1, rect.y + rect.height * .25)
    await page.mouse.down()
    await page.mouse.move(rect.x + rect.width * .55, rect.y + rect.height * .8, { steps: 12 })
    await page.mouse.move(rect.x + rect.width * .8, rect.y + rect.height * .35, { steps: 8 })
    await page.mouse.up()
  }
  const [reply] = await Promise.all([response(page, 'dispatch'), gesture()])
  const body = reply.request().postData()
  assert.ok(Buffer.byteLength(body) < 128 * 1024)
  assert.doesNotMatch(body, /base64|data:image/i)
  assert.match(body, /"points":\[/)
  const { result: ack, status } = await reply.json()
  assert.ok(ack?.ok, ack?.message)
  assert.doesNotMatch(JSON.stringify(status.paper), /"points"|"lines"/)
  await count(page, n)
  return status
}

async function watch(page, n) {
  const [reply] = await Promise.all([response(page, 'check'), count(page, n)])
  const { result } = await reply.json()
  assert.equal(result.sheet.lines.length, n)
  return result.sheet.lines
}

try {
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, serviceWorkers: 'block' })
  ctx.setDefaultTimeout(10000)
  let pages = 0
  ctx.on('page', page => {
    const id = ++pages
    page.on('request', req => {
      const path = new URL(req.url()).pathname
      if (path.startsWith('/api/')) events.push([Date.now(), id, path])
    })
    page.on('pageerror', e => errors.push(e.message))
    page.on('response', r => { if (r.status() >= 400) errors.push([r.status(), new URL(r.url()).pathname]) })
  })
  const host = await ctx.newPage()
  await host.goto(service.url)
  await host.locator('[data-story=lighthouse]').click()
  await host.locator('[data-operation=play]').click()
  await open(host)
  await count(host, 0)
  const local = await draw(host, 1)
  await item(host, 'close').click()
  await control(host, 'room').click()
  const port = await freePort(), password = 'Лист у маяка'
  await host.locator('.rn-overlay input[name=port]').fill(port)
  await host.locator('.rn-overlay input[name=password]').fill(password)
  await control(host, 'host').click()
  const invitation = control(host, 'invite')
  await invitation.waitFor()
  assert.equal(await invitation.getAttribute('href'), '/?join=' + port)
  const other = ctx.waitForEvent('page')
  await invitation.click()
  const guest = await other
  await guest.setViewportSize({ width: 1024, height: 600 })
  await guest.locator('.rn-overlay input[name=name]').fill('Кира')
  await guest.locator('.rn-overlay input[name=password]').fill(password)
  const joined = response(guest, 'join')
  await control(guest, 'join').click()
  const { status } = await (await joined).json()
  assert.equal(status.view.role, 'player')
  assert.notEqual(status.paper.id, local.paper.id)
  assert.deepEqual(status.paper.pages, [])
  await host.keyboard.press('Escape')
  await host.bringToFront()
  await open(host)
  await guest.bringToFront()
  await open(guest)
  await Promise.all([count(host, 0), count(guest, 0)])
  const [lines, remote] = await Promise.all([watch(host, 1), draw(guest, 1)])
  assert.equal(lines[0].owner, status.me)
  assert.ok(lines[0].points.length > 30)
  assert.equal(remote.view.revision, status.view.revision)
  const privateChanges = []
  const track = req => {
    if (req.url() === service.url + 'api/check') privateChanges.push(req.method())
  }
  host.on('request', track)
  await tab(guest, 'personal').click()
  await count(guest, 0)
  await draw(guest, 1)
  await item(guest, 'close').click()
  const loaded = response(guest, 'start')
  await guest.reload()
  const again = (await (await loaded).json()).status
  assert.equal(again.me, status.me)
  assert.equal(again.paper.id, status.paper.id)
  await open(guest)
  await count(guest, 1)
  await tab(guest, 'personal').click()
  await count(guest, 1)
  host.off('request', track)
  assert.deepEqual(privateChanges, [])
  await host.bringToFront()
  await tab(host, 'personal').click()
  await count(host, 0)
  await guest.bringToFront()
  await tab(guest, 'group').click()
  await guest.locator('[data-paper-member]').check()
  await item(guest, 'applyMembers').click()
  await count(guest, 0)
  await draw(guest, 1)
  await host.bringToFront()
  await tab(host, 'group').click()
  await item(host, 'conversation').click()
  await count(host, 1)
  const [group] = await Promise.all([watch(guest, 2), draw(host, 2)])
  assert.deepEqual(group.map(l => l.owner), [status.me, status.hostId])
  await guest.bringToFront()
  await item(guest, 'undo').click()
  await count(host, 1)
  await count(guest, 1)
  assert.deepEqual(errors, [])
  console.log('Sketchbook Web OK: local page, invitation, TLS + HTTP, live updates, private reload, group, undo')
} catch (error) {
  console.error('HTTP and UI errors', errors, events.slice(-22))
  for (const page of browser?.contexts().flatMap(c => c.pages()) || [])
    console.error(await page.locator('.rn-paper').innerText({ timeout: 500 }).catch(() => 'closed'))
  throw error
} finally {
  await browser?.close()
  await service.close()
}
