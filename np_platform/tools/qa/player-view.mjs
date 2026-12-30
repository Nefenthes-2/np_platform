// Exercise a real file, three browser tabs, Web polling and TLS ballots.
import { mkdir } from 'node:fs/promises'
import { lesson } from './guide-shots.mjs'
import { join } from 'node:path'
import { roadFile } from '../guide/portal-file.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { serveRunner } from './web-target.mjs'
import { roomPort } from '../../test/web-client.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const guide = await lesson('player-view', 'pv60')
const service = await serveRunner({ port: 0 })
const errors = []
const frames = process.env.NP_SCREENSHOTS
const cell = (x, y) => '[data-cell="' + x + ',' + y + '"]'
const password = randomUUID()
const privateInfo = /Сторожевой шип|hiddenNeedle|пружина под камнем|switcher/
const shot = async (p, key) => {
  if (frames) await p.screenshot({ path: join(frames, 'player-' + key + '.png') })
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

async function transfer(p, id) {
  await p.bringToFront()
  await runner(p, 'room').click()
  await p.locator('[data-delegate="' + id + '"]').click()
  const { status, result } = await command(p, 'dispatch', () => runner(p, 'confirmDelegate').click())
  assert.ok(result.ok)
  return status.hostId
}

async function preview(p, id, portrait) {
  await p.bringToFront()
  await runner(p, 'players').click()
  const open = p.locator('[data-player-view="' + id + '"]')
  if (p === host) await guide.shot(p, portrait ? 'choose' : 'spectator', open)
  const packet = await command(p, 'exchange', () => open.click(), 'player.view')
  assert.doesNotMatch(JSON.stringify(packet.result), privateInfo)
  const modal = p.locator('.rn-player-view')
  await modal.locator('.rn-look-content:not([inert])').waitFor()
  assert.match(await modal.locator(cell(0, 2)).getAttribute('aria-label'), /Тропа/)
  assert.doesNotMatch(await modal.evaluate(node => node.outerHTML), privateInfo)
  if (portrait) {
    await modal.locator('.rn-look-owner').waitFor()
    assert.equal(await modal.locator('select').inputValue(), 'north')
    await modal.locator('.rn-look-info img').first().waitFor()
  }
  await modal.locator(cell(1, 2)).click()
  await modal.locator('select').selectOption('south')
  await modal.locator('select').selectOption('north')
  assert.equal(await modal.locator('.rn-look-info h3').first().innerText(), 'Ира')
  assert.equal(await modal.locator('form,[data-action]').count(), 0)
  return modal
}

try {
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, serviceWorkers: 'block' })
  ctx.setDefaultTimeout(10000)

  let sent = 0
  ctx.on('page', p => {
    p.on('pageerror', e => errors.push(e.message))
    p.on('response', r => {
      const path = new URL(r.url()).pathname
      if (r.status() >= 400 && !(path === '/api/image' && r.status() === 410)) errors.push([r.status(), path])
      if (path === '/api/dispatch') sent++
    })
  })
  host = await ctx.newPage()
  if (frames) await mkdir(frames, { recursive: true })
  await host.goto(service.url)
  const source = await roadFile()
  await guide.shot(host, 'start', host.locator('[data-operation=local]'))
  const [dialog] = await Promise.all([host.waitForEvent('filechooser'), host.locator('[data-operation=local]').click()])
  const initial = await command(host, 'npprj', async () => dialog.setFiles({
    name: source.name, mimeType: 'application/octet-stream', buffer: source.bytes,
  }))
  const initialHP = initial.status.view.entities.north.fields.hp
  await runner(host, 'workshop').waitFor()
  assert.match(await host.locator(cell(0, 2)).getAttribute('aria-label'), privateInfo)
  await shot(host, 'gm')
  await guide.shot(host, 'gm', host.locator(cell(0, 2)), runner(host, 'players'))
  await preview(host, '', false)
  await shot(host, 'spectator')
  await guide.shot(host, 'public', host.locator('.rn-player-view ' + cell(0, 2)), host.locator('.rn-look-bar > button').first())
  await host.locator('.rn-look-bar > button').first().click()
  assert.ok(await host.locator('[data-player-view=""]').evaluate(e => document.activeElement === e))
  await host.keyboard.press('Escape')
  assert.equal(sent, 0)
  await guide.shot(host, 'room', runner(host, 'room'))
  await runner(host, 'room').click()
  await host.locator('.rn-overlay input[name=port]').fill(String(await roomPort()))
  await host.locator('.rn-overlay input[name=password]').fill(password)
  await runner(host, 'host').click()
  const { page: a, id: first } = await invite('Тая', password)
  const { page: b, id: second } = await invite('Антон', password)
  await host.bringToFront()
  const assign = host.locator('[data-assign=north]')
  await assign.locator('select').selectOption(first)
  const grant = await command(host, 'dispatch', () => assign.locator('button[type=submit]').click())
  assert.ok(grant.result.ok)
  await host.keyboard.press('Escape')
  await guide.shot(host, 'players', runner(host, 'players'))
  const look = await preview(host, first, true)
  await shot(host, 'personal')
  const hp = look.locator('.rn-detail').filter({ hasText: 'Здоровье' })
  assert.equal(await hp.locator('span').last().innerText(), String(initialHP))
  await guide.shot(host, 'before', look.locator('.rn-look-owner'), hp)
  await a.bringToFront()
  await a.setViewportSize({ width: 1366, height: 768 })
  await guide.shot(a, 'step', a.locator(cell(0, 2)))
  const { status, result } = await command(a, 'dispatch', () => a.locator(cell(0, 2)).dblclick())
  assert.ok(result.ok)
  assert.equal(status.view.entities.north.fields.hp, initialHP - 2)
  assert.doesNotMatch(JSON.stringify(status.view), privateInfo)
  await host.bringToFront()
  await look.locator(cell(0, 2) + ' .rn-tag').waitFor()
  assert.doesNotMatch(await look.evaluate(node => node.outerHTML), privateInfo)
  assert.equal(await hp.locator('span').last().innerText(), String(initialHP - 2))
  await guide.shot(host, 'after', look.locator(cell(0, 2)), hp, host.locator('.rn-look-bar > button').first())
  guide.done()
  assert.equal(sent, 2)
  await host.keyboard.press('Escape')
  const physicalHost = await transfer(host, second)
  await b.setViewportSize({ width: 1024, height: 680 })
  const remote = await preview(b, first, true)
  await shot(b, 'window')
  const root = await remote.boundingBox()
  assert.ok(root.x >= 0 && root.x + root.width <= 1025 && root.y >= 0 && root.y + root.height <= 681)
  await transfer(host, physicalHost)
  await remote.waitFor({ state: 'detached' })
  await b.bringToFront()
  assert.doesNotMatch(await b.locator('#runner').evaluate(node => node.outerHTML), privateInfo)
  await runner(b, 'players').click()
  assert.equal(await b.locator('[data-player-view]').count(), 0)
  await b.keyboard.press('Escape')
  await shot(b, 'after')
  assert.equal(sent, 4)
  assert.deepEqual(errors, [])
  console.log('Вид игрока · зритель, герой, смена ГМа, скрытый шип, обновление клетки без повторного шага')
} catch (error) {
  console.error(error.message.split('\n').slice(0, 4).join('\n'), errors.slice(0, 4))
  for (const [i, p] of (browser?.contexts()[0]?.pages() ?? []).entries()) {
    if (p.isClosed()) continue
    console.error(i, await p.locator('body').innerText().then(s => s.slice(-245)))
    await shot(p, 'error-' + i)
  }
  throw error
} finally {
  await browser?.close()
  await service.close()
}
