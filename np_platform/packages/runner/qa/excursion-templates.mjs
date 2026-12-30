// Standalone UI regression for the GM. Uses a fresh local table, a disposable
// browser profile, in-memory project files and the real host, renderer and Engine.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { once } from 'node:events'
import { createRunnerService } from '../index.js'
import { serveRunner } from '../../../web/server.js'
import { example } from '../../../desktop/examples.js'
import { decodeGenerator } from '../../../desktop/generator-file.js'
import { encodeProject } from '../../project/index.js'
import { generateLocation, presetGenerator } from '../../engine/wilderness.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const server = await serveRunner({ port: 0 })
const origin = new URL(server.url).origin
const errors = [], commands = [], writes = []
let browser, page
const tool = id => page.locator('[data-runner="' + id + '"]').first()
const trip = id => page.locator('[data-trip="' + id + '"]')
const field = id => page.locator('[data-gen-field="' + id + '"]')
const tab = id => page.locator('[data-gen-tab="' + id + '"]').click()
const action = id => page.locator('[data-gen-action="' + id + '"]')
const screen = id => page.locator('[data-trip-page="' + id + '"]').waitFor()
const actor = id => page.locator('[data-trip-actor="' + id + '"]')
const seed = () => page.getByLabel('Код карты', { exact: true })
const currentTitle = () => page.locator('.rn-trip-preview h3').textContent()
const confirm = () => page.locator('.rn-trip-confirm[open]')
const idle = () => page.evaluate(() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok))))
const ready = async () => {
  await page.locator('[data-gen-preview=ready]').waitFor()
  await page.locator('.rn-trip-shell[aria-busy]').waitFor({ state: 'hidden' })
  await idle()
}
const response = method => page.waitForResponse(r => r.url() === server.url + 'api/' + method).then(r => r.json())

async function freshPage() {
  page = await browser.newPage({ viewport: { width: 1024, height: 680 }, locale: 'ru-RU', serviceWorkers: 'block' })
  page.setDefaultTimeout(11000)
  await page.route(url => url.origin !== origin, route => route.abort())
  page.on('pageerror', e => errors.push(e.message))
  page.on('response', r => { if (!r.ok()) errors.push(new URL(r.url()).pathname + ' ' + r.status()) })
  page.on('request', r => {
    const method = new URL(r.url()).pathname
    if (method === '/api/dispatch' || method === '/api/detour') commands.push(r.postDataJSON().kind)
    if (method === '/api/generators') {
      const { op } = r.postDataJSON()
      if (op === 'write' || op === 'reset') writes.push(op)
    }
  })
  await page.goto(server.url)
  await page.locator('body[data-ready=true]').waitFor()
}

async function open(doc) {
  await freshPage()
  const file = encodeProject(doc)
  const { status, error } = await upload(page.locator('[data-operation=local]'), 'npprj', 'Переход.npprj', file)
  assert.equal(status?.view.role, 'gm', error)
  await show('quick')
  return status
}

async function upload(button, method, name, buffer, mimeType = 'application/octet-stream') {
  const [dialog] = await Promise.all([page.waitForEvent('filechooser'), button.click()])
  const next = response(method)
  await dialog.setFiles({ name, mimeType, buffer })
  return next
}

async function show(mode) {
  await tool('tools').click()
  await tool('excursion').click()
  await screen(mode)
  await idle()
}

async function geometry(width, height, controls) {
  await page.setViewportSize({ width, height })
  await idle()
  const overflow = await page.locator('.rn-trip :is(.rn-dialog-body,.rn-trip-content,.rn-trip-shell,.rn-trip-editor)').evaluateAll(
    nodes => nodes.map(n => [n.className, n.scrollWidth - n.clientWidth]).filter(([, extra]) => extra > 1))
  assert.deepEqual(overflow, [], 'Горизонтальная прокрутка при ' + width + ' · ' + JSON.stringify(overflow))
  for (const id of controls) {
    const bounds = await trip(id).boundingBox()
    assert.ok(bounds && bounds.x >= -1 && bounds.y >= -1 && bounds.x + bounds.width <= width + 1 &&
      bounds.y + bounds.height <= height + 1, 'Кнопка за краем экрана · ' + id + ' · ' + width)
  }
}

async function saved(run) {
  const [packet] = await Promise.all([response('generators'), run()])
  assert.ok(packet.result?.stamp, packet.error)
  await screen('library')
  await idle()
  return packet
}

async function dispatch(kind, run) {
  const before = commands.length
  const [r] = await Promise.all([page.waitForResponse(r =>
    ['dispatch', 'detour'].some(key => r.url() === server.url + 'api/' + key)), run()])
  const { status, result, error } = await r.json()
  assert.equal(result?.ok, true, error ?? result?.message)
  await page.locator('.rn-trip').waitFor({ state: 'hidden' })
  await idle()
  assert.deepEqual(commands.slice(before), [kind])
  return status
}

async function draft() {
  await page.getByLabel('Сетка', { exact: true }).selectOption('hex')
  await page.getByLabel('Местность', { exact: true }).selectOption('forest')
  await seed().fill('Мокрый лог')
  await trip('adapt').click()
  await ready()
  assert.equal(await field('layout').inputValue(), 'river')
  assert.equal(await field('grid').inputValue(), 'hex')
  assert.equal(await seed().inputValue(), 'Мокрый лог')
  const name = field('name')
  await name.fill('Лес у моста')
  await name.press('Escape')
  await confirm().waitFor()
  await trip('cancel').press('Enter')
  assert.equal(await name.inputValue(), 'Лес у моста')
  await page.locator('.rn-trip .rn-dialog-title button').click()
  await trip('cancel').click()
  assert.equal(await name.inputValue(), 'Лес у моста')
  await field('radius').fill('0')
  await page.locator('[data-gen-preview=error]').waitFor()
  assert.ok(await trip('save').isDisabled())
  assert.ok(await trip('launch').isDisabled())
  await field('radius').fill('3')
  await field('density').fill('27')
  await trip('party').press('Enter')
  await actor('lev').uncheck()
  await actor('ira').uncheck()
  assert.ok(await trip('launch').isDisabled())
  await actor('ira').check()
  await actor('ira').press('Escape')
  assert.equal(await trip('party').getAttribute('aria-expanded'), 'false')
  assert.match(await page.locator('.gen-legend').innerText(), /Герои 1/)
  await ready()
  await geometry(1366, 768, ['discard', 'save', 'export', 'launch'])
  await geometry(1024, 600, ['discard', 'save', 'export', 'launch'])
  await geometry(680, 600, ['discard', 'save', 'export', 'launch'])
  await geometry(390, 600, ['discard', 'save', 'export', 'launch'])
  await trip('party').click()
  assert.ok(await actor('ira').isVisible())
  await tab('entities')
  assert.ok(await field('interaction').isVisible())
  await trip('party').click()
  await geometry(1024, 680, ['discard', 'save', 'export', 'launch'])
  assert.deepEqual(writes, [])
  assert.deepEqual(commands, [])
}

async function customize() {
  await tab('sites')
  await field('secret').fill('Дверь открывается с севера')
  await tab('entities')
  await field('min').fill('1')
  await field('weight').fill('72')
  await field('label').fill('Следопыт')
  await field('interaction').selectOption('talk')
  await field('secret').fill('Следопыт знает пароль от брода')
  await page.locator('[data-gen-part=area]').click()
  await field('zone').selectOption('far')
  await action('brush-0').click()
  await page.locator('[data-gen-heat="0"]').press('Enter')
  await page.locator('[data-gen-part=look]').click()
  await field('source').selectOption('ira')
  const portrait = await readFile(new URL('../../../web/portraits/goblin.png', import.meta.url))
  const { result: face } = await upload(action('pick-image'), 'generators', 'Следопыт.png', portrait, 'image/png')
  await page.locator('[data-gen-field=portrait] option[value="' + face.id + '"]').waitFor({ state: 'attached' })
  await tab('backgrounds')
  await action('add').click()
  const picture = await readFile(new URL('../../../web/portraits/panel.png', import.meta.url))
  const { result: art } = await upload(action('pick-image'), 'generators', 'Берег.png', picture, 'image/png')
  await ready()
  assert.equal(await field('asset').inputValue(), art.id)
  await tab('general')
  const { result: catalog } = await saved(() => field('name').press('Control+s'))
  assert.equal(catalog.templates.length, 2)
  if (catalog.assetIds) {
    assert.equal(catalog.assets, undefined)
    assert.ok(catalog.assetIds.includes(face.id) && catalog.assetIds.includes(art.id))
  }
  assert.match(await page.locator('.rn-trip-meta').innerText(), /заметки ведущего/)
  assert.match(await trip('export').getAttribute('data-np-hint'), /заметки ведущего/)
  const template = catalog.templates.at(-1)
  assert.equal(template.name, 'Лес у моста')
  assert.equal(template.grid, 'hex')
  assert.equal(template.density, 27)
  assert.equal(template.radius, 3)
  assert.equal(template.backgrounds[0].asset, art.id)
  assert.equal(template.entities[0].portrait, face.id)
  assert.equal(template.entities[0].source, 'ira')
  assert.equal(template.entities[0].zone, 'far')
  assert.equal(template.entities[0].weight, 72)
  assert.equal(template.entities[0].heat[0], 0)
  assert.equal(template.sites[0].secret, 'Дверь открывается с севера')
  assert.equal(await currentTitle(), template.name)
  assert.equal(await actor('lev').isChecked(), false)
  assert.equal(await page.locator('.rn-trip-object').count(), template.entityCount)
  assert.ok(await page.locator('.rn-trip-canvas').evaluate(node => node.style.backgroundImage.includes('data:image/')))
  assert.deepEqual(writes, ['write'])
  return template
}

async function download(button) {
  const [file] = await Promise.all([page.waitForEvent('download'), button.click()])
  return { name: file.suggestedFilename(), buffer: await readFile(await file.path()), mimeType: 'application/octet-stream' }
}

async function library(template) {
  const file = await download(trip('export'))
  assert.match(file.name, /\.npgen$/)
  const exported = decodeGenerator(file.buffer)
  assert.equal(exported.template.name, template.name)
  assert.equal(exported.template.entities[0].source, undefined)
  assert.equal(Object.keys(exported.assets).length, 2)
  await trip('copy').click()
  await ready()
  const name = field('name')
  assert.notEqual(await name.inputValue(), template.name)
  await name.fill(template.name.toLowerCase())
  await trip('save').click()
  await page.locator('.rn-trip-feedback').filter({ hasText: 'таким именем' }).waitFor()
  assert.equal(await name.inputValue(), template.name.toLowerCase())
  assert.deepEqual(writes, ['write'])
  await name.fill('Я'.repeat(80))
  const copy = await saved(() => trip('save').click())
  assert.equal(copy.result.templates.length, 3)
  assert.equal(await currentTitle(), 'Я'.repeat(80))
  await geometry(390, 600, ['launch', 'export'])
  await trip('preview').click()
  assert.equal(await page.locator('.rn-trip-preview:focus').count(), 1)
  await geometry(1024, 680, ['launch', 'export'])
  await trip('delete').click()
  await trip('cancel').press('Enter')
  assert.equal(await currentTitle(), 'Я'.repeat(80))
  await trip('delete').click()
  const removed = await saved(() => trip('confirm').click())
  assert.equal(removed.result.templates.length, 2)
  assert.equal(await currentTitle(), template.name)
  await trip('reset').click()
  await trip('cancel').click()
  assert.equal(await currentTitle(), template.name)
  const n = writes.length
  await upload(trip('import'), 'generatorImport', file.name, file.buffer)
  await ready()
  assert.notEqual(await field('name').inputValue(), template.name)
  assert.equal(writes.length, n)
  await trip('discard').click()
  if (await confirm().isVisible()) await trip('confirm').click()
  await screen('library')
  assert.equal(await currentTitle(), template.name)
  return file
}

async function openCustom(template) {
  const result = await dispatch('excursion', () => trip('launch').press('Enter'))
  assert.equal(result.view.map.grid, 'hex')
  assert.deepEqual(result.view.roster, ['ira'])
  assert.deepEqual(result.excursion.options.template, template)
  const forecast = generateLocation({ ...result.excursion.options, count: 1 })
  assert.deepEqual(result.view.map.tiles, forecast.terrain)
  assert.equal(result.view.map.background, template.backgrounds[0].asset)
  assert.deepEqual(result.excursion.sites, forecast.sites)
  assert.deepEqual(result.excursion.spawns.map(({ x, y, index }) => ({ x, y, index })), forecast.spawns)
  assert.ok(!JSON.stringify(result.view).includes(template.entities[0].secret))
  await show('live')
  assert.equal(await currentTitle(), template.name)
  assert.match(await page.locator('.rn-trip-clues').innerText(), /Следопыт знает пароль от брода/)
  await trip('adapt').click()
  await ready()
  assert.notEqual(await field('name').inputValue(), template.name)
  assert.equal(await field('grid').inputValue(), 'hex')
  await trip('discard').click()
  await screen('live')
  await trip('library').click()
  await screen('library')
  assert.ok(await actor('ira').isChecked())
  assert.ok(!await actor('lev').isChecked())
  await trip('template').selectOption({ label: template.name })
  await trip('edit').click()
  await ready()
  await field('name').fill('Вторая стоянка')
  await field('grid').selectOption('auto')
  await field('layout').selectOption('open')
  await field('density').fill('0')
  await ready()
  assert.match(await page.locator('[data-gen-preview] strong').innerText(), /квадрат/)
  const next = await saved(() => trip('save').click())
  assert.equal(next.status.view.sessionId, result.view.sessionId)
  assert.equal(next.status.view.name, template.name)
  assert.deepEqual(next.status.excursion.options.template, template)
  await trip('live').click()
  assert.equal(await currentTitle(), template.name)
  await page.locator('.rn-trip .rn-dialog-title button').click()
  const save = await download(tool('save'))
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), tool('load').click()])
  await chooser.setFiles(save)
  const [packet] = await Promise.all([response('restore'), page.getByRole('button', { name: 'Продолжить', exact: true }).click()])
  assert.equal(packet.status?.excursion.title, template.name, packet.error)
  assert.notEqual(packet.status.view.sessionId, result.view.sessionId)
  await show('live')
  assert.equal(await currentTitle(), template.name)
  await trip('library').click()
  await screen('library')
  await trip('template').selectOption({ label: 'Вторая стоянка' })
  await actor('lev').check()
  await actor('ira').uncheck()
  await trip('launch').click()
  await confirm().waitFor()
  assert.match(await confirm().innerText(), /Вторая стоянка/)
  assert.match(await confirm().innerText(), /приостановленная кампания/)
  await trip('cancel').press('Enter')
  assert.deepEqual(commands, ['excursion'])
  assert.ok(await actor('lev').isChecked())
  await trip('launch').click()
  const changed = await dispatch('replaceTrip', () => trip('confirm').click())
  assert.equal(changed.view.map.grid ?? 'square', 'square')
  assert.equal(changed.excursion.title, 'Вторая стоянка')
  assert.deepEqual(changed.view.roster, ['lev'])
  await show('live')
  await trip('library').click()
  await trip('reset').click()
  const reset = await saved(() => trip('confirm').click())
  assert.deepEqual(reset.result.templates.map(t => t.name), ['Руины'])
  assert.equal(reset.result.customized, false)
  assert.equal(reset.status.excursion.title, 'Вторая стоянка')
  assert.equal(reset.status.view.sessionId, changed.view.sessionId)
  assert.equal(await trip('reset').count(), 0)
  return changed
}

// Let a second, valid library write win before the browser's own request.
// The server checks both stamps. There are no synthetic success responses.
async function staleDraft() {
  const count = writes.length
  await trip('edit').click()
  await ready()
  await field('name').fill('Новая переправа')
  const data = await page.locator('[data-gen-field=density]').inputValue()
  await tab('entities')
  await page.locator('[data-gen-part=look]').click()
  assert.equal(await field('source').locator('option[value=shore]:enabled').count(), 0)
  assert.equal(await field('source').inputValue(), 'shore')
  assert.equal(await trip('save').isEnabled(), true)
  await tab('general')
  await page.route(server.url + 'api/generators', async route => {
    const { op, payload } = route.request().postDataJSON()
    assert.equal(op, 'write')
    payload.templates[0].name = 'Принято другим ведущим'
    const result = await route.fetch({ postData: { op, payload } })
    assert.equal(result.ok(), true)
    await route.continue()
  }, { times: 1 })
  const before = errors.length
  const [response] = await Promise.all([page.waitForResponse(r => r.url() === server.url + 'api/generators'), trip('save').click()])
  assert.equal(response.status(), 400)
  await page.locator('.rn-trip-feedback').filter({ hasText: /изменил/ }).waitFor()
  assert.deepEqual(errors.splice(before), ['/api/generators 400'])
  assert.equal(await field('name').inputValue(), 'Новая переправа')
  assert.equal(await field('density').inputValue(), data)
  assert.equal(writes.length, count + 1)
  await trip('recover').click()
  await ready()
  assert.equal(await field('name').inputValue(), 'Новая переправа')
  assert.equal(await field('density').inputValue(), data)
  assert.equal(writes.length, count + 1)
  const { result } = await saved(() => trip('save').click())
  assert.equal(result.templates[0].name, 'Принято другим ведущим')
  assert.equal(result.templates.at(-1).name, 'Новая переправа')
  assert.equal(writes.length, count + 2)
}

async function imported(file, home, previous) {
  const before = writes.length
  await upload(trip('import'), 'generatorImport', file.name, file.buffer)
  await ready()
  assert.equal(writes.length, before)
  const imported = await saved(() => trip('save').click())
  assert.equal(imported.status.view.sessionId, previous.view.sessionId)
  assert.equal(imported.result.templates.length, 2)
  await trip('new').click()
  await ready()
  assert.equal(await field('layout').inputValue(), 'open')
  assert.equal(await field('density').inputValue(), '0')
  await field('name').fill('Переход без сохранения')
  await seed().fill('Пустое поле')
  await trip('launch').click()
  await trip('cancel').click()
  assert.equal(await field('name').inputValue(), 'Переход без сохранения')
  await trip('launch').click()
  const once = await dispatch('replaceTrip', () => trip('confirm').press('Enter'))
  assert.equal(writes.length, before + 1)
  assert.equal(once.excursion.title, 'Переход без сохранения')
  assert.deepEqual(once.excursion.sites, [])
  assert.deepEqual(once.excursion.spawns, [])
  await show('live')
  await trip('return').click()
  await trip('cancel').click()
  await trip('return').click()
  const returned = await dispatch('returnTrip', () => trip('confirm').click())
  assert.equal(returned.view.name, home.view.name)
  assert.deepEqual(returned.view.entities.ira.position, home.view.entities.ira.position)
  assert.deepEqual(returned.view.entities.lev.position, home.view.entities.lev.position)
  await show('quick')
  await trip('library').click()
  await screen('library')
  assert.equal(await trip('template').locator('option').count(), 2)
  assert.deepEqual(commands, ['excursion', 'replaceTrip', 'replaceTrip', 'returnTrip'])
}
// A real guest moves while the GM is editing, then again with the
// confirmation open. The browser room requires a nonzero port, so ask the
// OS for a free loopback port and verify ownership before the guest joins.
async function multiplayer() {
  await page.close()
  await freshPage()
  await page.locator('[data-story=crossing]').click()
  await page.locator('[data-operation=play]').click()
  await tool('room').click()
  const probe = createServer()
  probe.listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const { port } = probe.address()
  await new Promise(resolve => probe.close(resolve))
  const password = randomUUID()
  await page.locator('.rn-room input[name=port]').fill(String(port))
  await page.locator('.rn-room input[name=password]').fill(password)
  const [host] = await Promise.all([response('host'), tool('host').click()])
  assert.equal(host.status?.connection, 'host')
  assert.equal(host.status.endpoint.port, port)
  const guest = createRunnerService()
  try {
    const { me } = await guest.join({ host: '127.0.0.1', port, password, name: 'Путник' })
    const row = page.locator('[data-assign=ira]')
    await row.locator('select').selectOption({ label: 'Путник' })
    const [assigned] = await Promise.all([response('dispatch'), row.locator('button[type=submit]').click()])
    assert.equal(assigned.status.view.assignments.ira, me)
    await guestAt(assigned.status.view)
    await page.locator('.rn-room .rn-dialog-title button').click()
    await show('quick')
    assert.ok(await actor('ira').isChecked() && !(await actor('lev').isChecked()))
    await trip('library').click()
    await trip('new').click()
    await ready()
    const label = field('name')
    await label.fill('Лесная опушка')
    const home = await step()
    assert.equal(await label.inputValue(), 'Лесная опушка')
    assert.ok(await label.evaluate(node => node === document.activeElement))
    const side = await dispatch('excursion', () => trip('launch').click())
    await guestAt(side.view)
    await show('live')
    await trip('quick').click()
    await trip('adapt').click()
    await ready()
    await label.fill('Озёрный край')
    await trip('launch').click()
    await confirm().waitFor()
    const before = commands.length
    await step()
    await trip('confirm').click()
    await page.locator('.rn-trip-feedback').filter({ hasText: 'партия изменилась' }).waitFor()
    assert.equal(await label.inputValue(), 'Озёрный край')
    assert.equal(commands.length, before)
    await trip('launch').click()
    const next = await dispatch('replaceTrip', () => trip('confirm').click())
    await guestAt(next.view)
    const snapshot = guest.status()
    assert.equal(snapshot.excursion, undefined)
    assert.equal(snapshot.me, me)
    assert.equal(snapshot.connection, 'client')
    for (const entry of [...next.excursion.sites, ...next.excursion.spawns]) {
      if (entry.secret) assert.ok(!JSON.stringify(snapshot).includes(entry.secret))
    }
    await show('live')
    await trip('return').click()
    const restored = await dispatch('returnTrip', () => trip('confirm').click())
    await guestAt(restored.view)
    assert.deepEqual(restored.view.entities.ira.position, home.entities.ira.position)
    console.log('Гость TLS · сохранение фокуса, защита от устаревшей замены, управление и приватность')
  } finally { guest.close() }

  async function guestAt(view) {
    const end = Date.now() + 5000
    while (Date.now() < end) {
      const current = guest.status().view
      if (current?.sessionId === view.sessionId && current.revision === view.revision) {
        assert.ok(current.entities.ira.controlled)
        return
      }
      await wait(10)
    }
    assert.fail('Гость не получил состояние стола')
  }
  async function step() {
    const { view } = guest.status()
    const action = { actor: 'ira', action: 'Идти' }
    const result = await guest.check({ ...action, kind: 'cells' })
    assert.ok(result.ok && result.cells?.length, result.message)
    const { x, y } = result.cells[0]
    const observed = page.waitForResponse(async r => {
      if (r.url() !== server.url + 'api/sync') return false
      const next = (await r.json()).status?.view
      return next?.sessionId === view.sessionId && next.revision > view.revision
    })
    const reply = await guest.dispatch({ ...action, kind: 'action', args: { x, y } })
    assert.ok(reply.ok, reply.message)
    await observed
    await idle()
    return reply.view
  }
}

// Optional larger production artwork. Verify that write/reset keep only
// references in their reply. The whole catalog exceeds the DevTools cache.
async function largeImage() {
  await page.close()
  await freshPage()
  page.setDefaultTimeout(30000)
  await page.locator('[data-story=tidegate]').click()
  await page.locator('[data-operation=play]').click()
  await show('quick')
  const [catalog] = await Promise.all([page.waitForResponse(r => r.url() === server.url + 'api/generators'), trip('adapt').click()])
  await ready()
  const bytes = (await catalog.request().sizes()).responseBodySize
  await tab('backgrounds')
  await action('add').click()
  await field('asset').selectOption('courtArt')
  const image = page.locator('.gen-backdrop img')
  await image.evaluate(img => img.decode())
  assert.equal(await image.evaluate(img => img.naturalWidth), 4096)
  async function compact(run) {
    const [r] = await Promise.all([page.waitForResponse(r => r.url() === server.url + 'api/generators'), run()])
    const size = (await r.body()).length
    const { result } = await r.json()
    assert.equal(result.assets, undefined)
    assert.ok(result.assetIds.includes('courtArt'))
    assert.ok(size * 4 < bytes)
    await screen('library')
    return size
  }
  const written = await compact(() => trip('save').click())
  await seed().fill('Двор')
  await seed().fill('Новый двор')
  await seed().fill('Двор')
  await trip('launch').click()
  const actual = page.locator('.rn-map-background')
  await actual.evaluate(img => img.decode())
  assert.equal(await actual.evaluate(img => img.naturalWidth), 4096)
  await show('live')
  await trip('library').click()
  await trip('reset').click()
  const cleared = await compact(() => trip('confirm').click())
  await trip('live').click()
  assert.ok(await page.locator('.rn-trip-canvas').evaluate(canvas => canvas.style.backgroundImage.includes('data:image/')))
  console.log('Подложка 4096 px · байтов в каталоге, после записи и сброса', bytes, written, cleared)
}

try {
  browser = await chromium.launch({
    executablePath: process.env.BROWSER_PATH, headless: true,
    args: ['--disable-background-networking', '--disable-sync', '--disable-component-update',
      '--disable-extensions', '--no-default-browser-check', '--no-first-run',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
  })
  const source = await example('crossing')
  source.rules.grid = 'both'
  source.campaign.generators = [presetGenerator('ruins')]
  source.campaign.scene.hidden = ['shore']
  source.campaign.generators[0].entities[0].source = 'shore'
  const home = await open(source)
  await draft()
  console.log('Код карты, выбор группы, подтверждение закрытия, клавиатура и размеры от 390 до 1366')
  const template = await customize()
  console.log('Теплота, фон и портрет из файлов, скрытые записи, сохранение с Ctrl+S')
  const file = await library(template)
  console.log('Копирование, уникальные имена, удаление, отмена импорта, экспорт ровно двух изображений')
  const changed = await openCustom(template)
  console.log('Прогноз и запуск, независимая правка библиотеки, сохранение, замена гексов квадратами и смена группы')
  await imported(file, home, changed)
  console.log('Сброс, импорт, одноразовая пустая карта и возврат в кампанию без двойных команд')
  await staleDraft()
  console.log('Конфликт сохранения не стирает ввод и не переписывает изменившийся шаблон')
  if (process.argv.includes('--large')) await largeImage()
  if (process.argv.includes('--room')) await multiplayer()
  assert.deepEqual(errors, [])
} catch (error) {
  console.error('Ошибки приложения', errors)
  if (page && !page.isClosed()) console.error((await page.locator('.rn-trip').first().textContent({timeout:800}).catch(()=>'')).slice(-500))
  throw error
} finally {
  await browser?.close()
  await server.close()
}
