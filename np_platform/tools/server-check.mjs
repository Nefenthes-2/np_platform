// Browser proof on an isolated installation profile. No global setting, persistent
// browser profile, fixed room port or human user's running service is used.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const dist = process.argv.find(arg => arg.startsWith('--web='))?.slice(6)
const { launchRunner } = await import(dist ? pathToFileURL(resolve(dist, 'web/installation.js')).href : '../web/installation.js')
const real = process.argv.includes('--realtime')
const profile = await mkdtemp(join(tmpdir(), 'np-owner-'))
const shots = process.env.NP_SCREENSHOTS
const errors = [], launched = []
const busy = createServer(socket => { errors.push('A request reached an unrelated service'); socket.destroy() })
busy.listen(0, '127.0.0.1')
await once(busy, 'listening')
const options = { profile, port: busy.address().port, ...(real ? {} : { idleMs: 4400, returnWindowMs: 2300 }) }
const browser = await chromium.launch({ headless: true,
  ...(process.env.BROWSER_PATH ? { executablePath: process.env.BROWSER_PATH } : {}) })
const viewport = { width: 1366, height: 768 }
const context = await browser.newContext({ viewport, locale: 'ru-RU', acceptDownloads: true })
context.setDefaultTimeout(11000)
context.on('page', tab => {
  tab.on('pageerror', err => errors.push(err.message))
  tab.on('response', r => {
    if (r.status() >= 400 && ![409,410].includes(r.status())) errors.push(r.status() + ' ' + r.url())
  })
})
const ready = p => p.locator('body[data-ready=true]').waitFor()
const visible = (p, selector) => p.locator(selector).first().waitFor()
const click = (p, selector) => p.locator(selector).first().click()
const menu = name => '[data-runner="' + name + '"]'
const response = (p, name) => p.waitForResponse(r => r.url().endsWith('/api/' + name))
const has = (p, selector, text) => p.locator(selector).filter({ hasText: text }).first().waitFor()
const action = (p, method, selector) => Promise.all([response(p, method), click(p, selector)]).then(async ([r]) => {
  assert.ok(r.ok(), method + ' ' + r.status())
  return r.json()
})
async function shot(p, id, ...targets) {
  if (!shots) return
  await mkdir(shots, { recursive: true })
  await p.mouse.move(2, 2)
  await p.evaluate(() => document.fonts.ready)
  const rects = []
  for (const selector of targets) {
    const rect = await p.locator(selector).first().boundingBox()
    assert.ok(rect && rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= 1367 && rect.y + rect.height <= 769, id + ' ' + selector)
    rects.push(rect)
  }
  await p.screenshot({ path: join(shots, id + '.png') })
  await writeFile(join(shots, id + '.json'), JSON.stringify(rects))
}
async function owner(reused) {
  const instance = await launchRunner(options)
  assert.equal(instance.reused, reused)
  if (instance.runner) launched.push(instance)
  const p = await context.newPage()
  const packet = response(p, 'start')
  await p.goto(instance.url)
  await ready(p)
  assert.equal(p.url(), launched.at(-1).runner.url)
  assert.ok(!p.url().includes('#'))
  await visible(p, '#np-server')
  return { p, first: await (await packet).json() }
}
async function newRoom() {
  const s = createServer().listen(0, '127.0.0.1')
  await once(s, 'listening')
  const port = String(s.address().port)
  await new Promise(resolve => s.close(resolve))
  return port
}
async function seat(p, password, beforeJoin) {
  const port = await newRoom()
  if (!beforeJoin) await shot(p, 'server-create', '.rn-overlay input[name=password]', menu('host'))
  await p.locator('.rn-overlay input[name="port"]').fill(port)
  await p.locator('.rn-overlay input[name="password"]').fill(password)
  await action(p, 'host', menu('host'))
  const link = p.locator(menu('invite'))
  await link.waitFor()
  assert.equal(await link.getAttribute('href'), '/?join=' + port)
  if (!beforeJoin) await shot(p, 'server-invite', menu('invite'))
  const opening = context.waitForEvent('page')
  await link.click()
  const guest = await opening
  await visible(guest, menu('join'))
  assert.ok(!await guest.locator('#np-server').isVisible())
  assert.ok(!await guest.locator('#np-recover').isVisible())
  if (!beforeJoin) await shot(guest, 'server-join', '.rn-overlay input[name=name]', '.rn-overlay input[name=password]', menu('join'))
  await guest.locator('.rn-overlay input[name="name"]').fill('Кира')
  await guest.locator('.rn-overlay input[name="password"]').fill(password)
  const joined = await action(guest, 'join', menu('join'))
  assert.equal(joined.status.view.role, 'player')
  assert.ok(!joined.status.view.entities.ira.controlled)
  assert.ok(!await guest.locator('#np-server').isVisible())
  await has(p, '.rn-lobby', 'Кира')
  const form = p.locator('.rn-lobby form').first()
  await form.locator('select').selectOption({ label: 'Кира' })
  if (beforeJoin) await beforeJoin(form)
  else await shot(p, 'server-seat', '.rn-lobby form select', '.rn-lobby form button')
  await form.getByRole('button', { name: 'Назначить', exact: true }).click()
  await has(p, '.rn-lobby', 'управляет Кира')
  await p.keyboard.press('Escape')
  return guest
}
async function layout(p) {
  for (const [width, height] of [[320,568],[375,667],[720,480],[721,600],[940,620],[1024,680],[1366,768]]) {
    await p.setViewportSize({ width, height })
    const ok = await p.evaluate(() => {
      const row = document.querySelector('.np-head'), dialog = document.querySelector('dialog[open]')
      const rect = document.getElementById('np-server').getBoundingClientRect()
      return row.scrollWidth <= row.clientWidth + 1 && rect.right <= innerWidth && rect.width > 20 &&
        (!dialog || dialog.scrollWidth <= dialog.clientWidth + 1)
    })
    if (!ok) await shot(p, 'layout-' + width)
    assert.ok(ok, 'header or dialog overflows at ' + width)
  }
}
let p
try {
  const first = await owner(false)
  p = first.p
  assert.ok(first.first.owner && first.first.recovery)
  assert.notEqual(new URL(p.url()).port, String(options.port))
  await click(p, '[data-story="lighthouse"]')
  await shot(p, 'server-open', '#np-server')
  await click(p, '#np-server')
  await visible(p, '#server-panel[open]')
  assert.ok(!await p.isChecked('#server-background'))
  if (real) await has(p, '#server-mode', '30 с')
  await shot(p, 'server-mode', '#server-background', '#server-backups')
  await layout(p)
  await action(p, 'serverBackground', '#server-background')
  await has(p, '#server-notice', 'сохранена')
  await click(p, '#server-backups')
  await visible(p, '#recovery-keep')
  await visible(p, '#recovery-panel[aria-busy=false]')
  assert.equal(await p.inputValue('#recovery-keep'), '10')
  assert.equal(await p.inputValue('#recovery-travel'), '30')
  assert.ok(await p.isChecked('#recovery-turns'))
  await shot(p, 'server-policy', '#recovery-turns', '#recovery-travel', '#recovery-keep', '#recovery-apply')
  await p.fill('#recovery-keep', '8')
  await action(p, 'backupPolicy', '#recovery-apply')
  await p.keyboard.press('Escape')
  await visible(p, '#server-panel[open]')
  await p.keyboard.press('Escape')
  await p.locator('#server-panel').waitFor({ state: 'hidden' })
  await p.reload()
  await ready(p)
  await visible(p, '#np-server')
  await click(p, '[data-story="lighthouse"]')
  await shot(p, 'server-play', '[data-story="lighthouse"]', '[data-operation="play"]')
  await action(p, 'example', '[data-operation="play"]')
  await visible(p, menu('room'))
  await shot(p, 'server-host', menu('room'))
  await click(p, menu('room'))
  await visible(p, menu('host'))
  const guest = await seat(p, 'local-example-one')
  await visible(guest, '[data-action="Шаг"]')
  await shot(guest, 'server-move', '[data-action="Шаг"]', '[data-cell="1,1"]')
  await click(guest, '[data-action="Шаг"]')
  await click(guest, '[data-cell="1,1"]')
  await guest.locator(menu('confirm') + ':enabled').waitFor()
  await shot(guest, 'server-price', menu('confirm'))
  const move = await action(guest, 'dispatch', menu('confirm'))
  assert.equal(move.status.view.entities.ira.fields.силы, 2)
  await has(guest, '[data-actor=ira]', '2 / 4')
  await shot(guest, 'server-turn', '[data-actor=ira]', menu('endTurn'))
  await action(guest, 'dispatch', menu('endTurn'))
  await has(p, '.rn-toolbar', 'Лев')
  await click(p, '#np-server')
  await visible(p, '#server-save')
  await layout(p)
  const saving = p.waitForEvent('download')
  await click(p, '#server-save')
  assert.match((await saving).suggestedFilename(), /\.npsave$/)
  await has(p, '#server-notice', '.npsave')
  await click(p, '#server-close')
  const extra = (await owner(true)).p
  await click(extra, '[data-story="relay"]')
  await action(extra, 'example', '[data-operation="play"]')
  await visible(extra, menu('room'))
  await click(p, '#np-server')
  await has(p, '#server-tables', '1')
  await shot(p, 'server-impact', '#server-tables', '#server-save', '#server-stop')
  await click(p, '#server-stop')
  await has(p, '#replace-detail', 'Других активных партий')
  assert.equal(await p.evaluate(() => document.activeElement.value), 'cancel')
  await shot(p, 'server-confirm', '#replace [value="cancel"]', '#replace [value="agree"]')
  await p.keyboard.press('Escape')
  await p.locator('#replace').waitFor({ state: 'hidden' })
  await click(p, '#server-close')
  await click(extra, '#np-server')
  await visible(extra, '#server-end')
  await shot(extra, 'server-end', '#server-end')
  await click(extra, '#server-end')
  await click(extra, '#replace [value=agree]')
  await visible(extra, '#library')
  await extra.close()
  console.log('Owner, invitation, turn, save, second table and cancellation OK')
  // Simulate a renderer going away before its pagehide POST can reach the server.
  await p.evaluate(() => window.addEventListener('pagehide', event => event.stopImmediatePropagation(), true))
  await p.route('**/api/detach', route => route.abort())
  const lost = Date.now()
  await p.close()
  const message = 'Ведущий отключился. Ожидайте нового приглашения'
  await guest.locator('.rn-welcome-card').filter({ hasText: message }).waitFor({ timeout: 57000 })
  console.log('GM loss without pagehide, room ended in ' + (Date.now() - lost) + ' ms')
  assert.ok(Date.now() - lost >= (real ? 19500 : 2000))
  await shot(guest, 'server-disconnected', '.rn-welcome-card .rn-note')
  await guest.close()
  if (real) await pause(31000)
  else await pause(4800)
  const relaunch = await owner(true)
  p = relaunch.p
  assert.equal(relaunch.first.status.connection, 'offline')
  await visible(p, '#np-recover')
  await shot(p, 'server-return', '#np-recover')
  await click(p, '#np-recover')
  await visible(p, '#recovery-items input:checked')
  await shot(p, 'server-select', '#recovery-items label', '#recovery-restore')
  await click(p, '#recovery-restore')
  await visible(p, menu('host'))
  await shot(p, 'server-room', '.rn-overlay input[name=password]', menu('host'))
  const reconnected = await seat(p, 'local-example-two', async () => {
    await shot(p, 'server-assign', '.rn-lobby form select', '.rn-lobby form button')
  })
  await has(p, '.rn-toolbar', 'Лев')
  await has(p, '[data-actor=ira]', '2 / 4')
  await shot(p, 'server-back', '[data-actor=ira]', '.rn-toolbar', '#np-server')
  await click(p, '#np-server')
  await visible(p, '#server-panel[open]')
  assert.ok(await p.isChecked('#server-background'))
  await shot(p, 'server-exit', '#server-stop')
  await click(p, '#server-stop')
  await click(p, '#replace [value=agree]')
  await has(p, '#lost-title', 'Сервер остановлен')
  await has(reconnected, '#lost-title', 'Сервер остановлен')
  await shot(p, 'server-stopped', '#lost-title')
  await launched.at(-1).finished
  console.log('Recovery, reassignment, explicit shutdown and notifications OK')
  const again = await owner(false)
  p = again.p
  await visible(p, '#np-recover')
  await click(p, '#np-server')
  await visible(p, '#server-backups')
  assert.ok(await p.isChecked('#server-background'))
  await click(p, '#server-backups')
  await visible(p, '#recovery-keep')
  await visible(p, '#recovery-panel[aria-busy=false]')
  assert.equal(await p.inputValue('#recovery-keep'), '8')
  await click(p, '#recovery-close')
  await action(p, 'serverBackground', '#server-background')
  await click(p, '#server-close')
  const start = Date.now()
  await p.close()
  await Promise.race([launched.at(-1).finished, pause(real ? 58000 : 32000, null, { ref: false }).then(() => assert.fail('idle timeout'))])
  const elapsed = Date.now() - start
  assert.ok(elapsed >= (real ? 29500 : 4100))
  console.log('Persisted settings, idle stop in ' + elapsed + ' ms')
  assert.deepEqual(errors, [])
} catch (error) {
  if (!p?.isClosed()) await shot(p, 'server-failure').catch(() => {})
  console.error(errors)
  throw error
} finally {
  await browser.close()
  for (const instance of launched) { await instance.runner.close(); await instance.finished }
  await new Promise(resolve => busy.close(resolve))
  await rm(profile, { recursive: true, force: true })
}
