// Real Runner Web, including the host's Workshop checks and edition changes.
// Use PLAYWRIGHT_PATH and BROWSER_PATH. No files or tables from the local user.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { gameController } from '../../../desktop/game.js'
import { openRules } from '../../../desktop/open-rules.js'
import { serveRunner } from '../../../web/server.js'
import { cell, frame, point, session, table, tool } from './map-table.mjs'

const world = name => '[data-world="' + name + '"]'
const source = id => world('use-source') + '[data-id="' + id + '"]'
const ws = name => '[data-workshop="' + name + '"]'
const field = name => ws('field') + '[data-field="' + name + '"]'
const lookup = name => '[data-find-options="' + name + '"]'
const filter = name => '[data-find-fields="' + name + '"]'
const pending = '.rn-source-drag'
const panel = '.rn-world-panel'
const exchange = req => req.url().endsWith('/api/exchange') && req.postDataJSON()
const atCell = (view, x, y) => Object.values(view.entities)
  .find(entity => entity.position?.x === x && entity.position.y === y)

function catalog(grid, language) {
  const p = openRules({ grid, language, width: 10, height: 7 })
  p.campaign.scene.map.terrain[3][5] = 0
  p.rules.types.Staff = { fields: { rank: 1 } }
  p.rules.types.Parcel = {
    fields: { x: 0, y: 0, note: 'Лабораторная опись' },
    relations: { owner: 'Staff' },
  }
  p.campaign.ui.fields.Parcel = { owner: { label: 'Получатель' } }
  for (let i = 1; i <= 12; i++) {
    p.rules.types.Parcel.fields['slot' + i] = 100 + i
    p.campaign.ui.fields.Parcel['slot' + i] = { label: 'Показатель ' + i }
    const id = 'guard' + i
    p.campaign.entities[id] = { type: 'Staff', fields: { rank: i } }
    p.campaign.ui.entities[id] = { label: i === 9 ? 'Распорядитель ' + 'очень длинной описи '.repeat(3) : 'Смотритель ' + i }
  }
  return p
}

async function exercise(browser, server, grid, locale) {
  const { page, open, close, at, commands } = await table(browser, server,
    { locale, viewport: { width: 1024, height: 600 } })
  const seen = selector => at(selector).waitFor()
  const gone = selector => at(selector).waitFor({ state: 'hidden' })
  const click = selector => at(selector).click()
  const calls = []
  page.on('request', req => {
    const packet = exchange(req)
    if (packet && ['workshop.preview', 'workshop.apply'].includes(packet.op)) calls.push(packet)
  })
  const count = op => calls.filter(c => c.op === 'workshop.' + op).length
  async function apply(gesture) {
    const before = count('apply')
    const [response] = await Promise.all([
      page.waitForResponse(r => exchange(r.request())?.op === 'workshop.apply'), gesture(),
    ])
    const packet = await response.json()
    assert.equal(packet.error, undefined, packet.error)
    assert.equal(packet.result.ok, true)
    assert.equal(packet.result.sessionId, packet.status.view.sessionId)
    await gone(pending)
    await gone(ws('window'))
    await frame(page)
    assert.equal(count('apply'), before + 1)
    return packet.status.view
  }
  async function lift(selector, target, blocked = false) {
    await at(selector).scrollIntoViewIfNeeded()
    await frame(page)
    assert.equal(await at(selector).getAttribute('data-world-draggable'), '', selector)
    const start = await point(page, selector)
    await page.mouse.move(...start)
    await page.mouse.down()
    // Leave the button before returning to a cell behind the flyout.
    await page.mouse.move(start[0] + 24, start[1] - 4, { steps: 2 })
    await seen(pending)
    assert.equal(await at(panel).evaluate(el => getComputedStyle(el).pointerEvents), 'none')
    const end = Array.isArray(target) ? target : await point(page, target)
    await page.mouse.move(...end, { steps: 4 })
    if (!Array.isArray(target)) await seen(target + (blocked ? '.rn-drop-no' : '.rn-drop-ok'))
  }
  const drop = async () => {
    await page.mouse.up()
    await gone(pending)
    assert.equal(await page.locator('.rn-drop-ok,.rn-drop-no').count(), 0)
  }
  const edit = async (x, y, id) => {
    await at(cell(x, y)).click({ button: 'right' })
    await click('[data-context-edit="' + id + '"]')
    await seen(ws('rename'))
  }
  const fits = async selector => {
    const dimensions = await at(selector).evaluate(node => [node.scrollWidth, node.clientWidth])
    assert.ok(dimensions[0] <= dimensions[1] + 1, selector + ' · ' + dimensions.join(' / '))
  }

  try {
    await open(catalog(grid, locale))
    await click(world('add'))
    const fighter = source('template:fighter')
    await seen(fighter)
    assert.equal(await at(source('type:Staff')).getAttribute('data-world-draggable'), null)
    await click(world('add-outside'))
    assert.equal(await at(fighter).getAttribute('data-world-draggable'), null)
    await click(world('add-map'))
    await at(world('find-source')).fill('Character')
    await lift(fighter, cell(6, 3))
    await page.keyboard.press('Escape')
    await drop()
    await seen(panel)
    await lift(fighter, [4, 4])
    await drop()
    await lift(fighter, cell(5, 3), true)
    await drop()
    await seen(panel + ' .rn-negative')
    assert.equal(calls.length, 0)
    await lift(fighter, cell(6, 3))
    const result = await apply(drop)
    const unit = atCell(result, 6, 3)
    assert.equal(unit.type, 'Character')
    assert.equal(unit.fields.hp, 12)
    assert.equal(unit.fields.power, 4)
    assert.equal(count('preview'), 1)
    assert.equal(await at(panel).isVisible(), false)

    await edit(6, 3, unit.id)
    await click(ws('capture'))
    await at(ws('label')).fill('Караул')
    await click(ws('preview'))
    await apply(() => click(ws('apply')))
    await click(world('add'))
    const personal = world('use-source') + '[data-id^="personal:"]'
    await at(world('find-source')).fill('Караул')
    await lift(personal, cell(3, 2))
    const copy = atCell(await apply(drop), 3, 2)
    assert.equal(copy.fields.hp, 12)
    assert.notEqual(copy.id, unit.id)

    // Resolve the real host catalog exactly while the blank is in flight.
    const url = new URL('/api/exchange', page.url()).href
    let release
    const gate = new Promise(resolve => { release = resolve })
    const delay = async route => {
      if (exchange(route.request()).op !== 'workshop.list') return route.fallback()
      const response = await route.fetch()
      await gate
      await route.fulfill({ response })
    }
    await page.route(url, delay)
    try {
      await click(world('add'))
      await seen(panel + ' p[role=status]')
      await lift(world('blank'), cell(4, 4))
      release()
      await at(world('find-source')).waitFor({ state: 'attached' })
      await seen(pending)
    } finally {
      release()
      await page.unroute(url, delay)
    }
    const blank = atCell(await apply(drop), 4, 4)
    assert.ok(blank?.id)
    assert.notEqual(blank.type, unit.type)

    await click(world('add'))
    const searched = at(world('find-source'))
    await searched.fill('ПОКАЗАТЕЛЬ slot11')
    const parcel = source('type:Parcel')
    await seen(parcel)
    assert.equal(await page.locator(world('use-source')).count(), 1)
    await lift(parcel, cell(6, 2))
    const before = count('apply')
    await drop()
    await seen(field('owner'))
    assert.equal(count('apply'), before, 'Нужна явная привязка получателя')
    assert.equal(await at(ws('x')).inputValue(), '6')
    assert.equal(await at(ws('y')).inputValue(), '2')
    const search = at(filter('template'))
    await search.fill('slot11')
    await search.press('Enter')
    assert.equal(await at(field('slot11')).evaluate(input => input === document.activeElement), true)
    await at(field('slot11')).fill('777')
    await click(ws('preview'))
    await seen(field('owner') + '[aria-invalid=true]')
    assert.equal(await search.inputValue(), '')
    assert.equal(await at(field('owner')).evaluate(input => input === document.activeElement), true)
    await search.fill('получатель')
    const recipient = at(lookup('owner'))
    await recipient.fill('распорядитель guard9')
    assert.equal(await at(field('owner')).inputValue(), '', 'Один ввод не привязывает связь')
    await recipient.press('Enter')
    assert.equal(await at(field('owner')).inputValue(), 'guard9')
    await fits('.rn-ws-main')
    await search.fill('опись')
    await seen(field('note'))
    await click(ws('preview'))
    const entry = calls.at(-1).payload.edit
    assert.deepEqual(entry.position, { x: 6, y: 2 })
    assert.equal(entry.fields.slot11, 777)
    assert.equal(entry.fields.owner, 'guard9')
    assert.equal(Object.hasOwn(entry.fields, 'x'), false)
    const placed = atCell(await apply(() => click(ws('apply'))), 6, 2)
    assert.equal(placed.fields.slot11, 777)
    assert.equal(placed.fields.owner, 'guard9')

    await edit(6, 2, placed.id)
    await click(ws('access'))
    await at(lookup('field')).fill('slot11')
    await at(lookup('field')).press('Enter')
    assert.equal(await at(ws('field')).inputValue(), 'slot11')
    await click(ws('inspect'))
    await at(filter('sheet')).fill('777')
    assert.equal(await page.locator('.rn-sheet .rn-form-row:visible input').evaluateAll(nodes => nodes.filter(n => n.value === '777').length), 1)
    await at(filter('sheet')).press('Escape')
    assert.equal(await at(filter('sheet')).inputValue(), '')
    await page.keyboard.press('Escape')
    await gone('.rn-dialog')
    await at(cell(6, 2)).click({ button: 'right' })
    await click('[data-context-sheet="' + placed.id + '"]')
    await seen(filter('sheet'))
    await page.keyboard.press('Escape')
    await gone('.rn-dialog')
    await click(world('list'))
    await at(world('search')).fill('slot11 777')
    assert.equal(await page.locator(world('check')).count(), 1)
    await click(world('all'))
    await at(world('operation')).selectOption('set')
    await at(lookup('field')).fill('slot11')
    await at(lookup('field')).press('Enter')
    await seen(world('value'))
    await click(world('collapse'))

    await at(cell(4, 2)).click({ button: 'right' })
    await click('[data-context-add]')
    const menuFilter = at('.rn-create-menu input[type=search]')
    await menuFilter.fill('slot11 777')
    await seen('[data-context-source="campaign:' + placed.id + '"]')
    assert.equal(await page.locator('.rn-create-items [data-context-source]').count(), 1)
    await menuFilter.press('Escape')
    await page.keyboard.press('Escape')
    await gone('.rn-target-menu')

    await click(world('add'))
    await searched.fill('template:fighter')
    await at(fighter).press('Enter')
    const manual = atCell(await apply(() => click(cell(4, 2))), 4, 2)
    assert.equal(manual.fields.power, 4)
    assert.equal(commands.length, 0, 'Установка образца не должна двигать фигур или выполнять действия')
    console.log(grid, locale, '· перенос, Escape, стена, отпускание вне карты, ПКМ, свои и авторские шаблоны, связь, поиск, Enter', count('apply'))
  } catch (error) {
    console.error(grid, calls.map(c => c.op), await page.locator('.rn-ws-message,.rn-toast,.rn-world-feedback').allInnerTexts())
    throw error
  } finally { await close() }
}

// The host takes the role back before the pointer is released. Neither
// a late pointerup nor a synthetic click may retain the source or change play.
async function revoked(browser) {
  const owner = gameController()
  let server, t
  try {
    owner.play(catalog('hex', 'ru'), { seed: 1 })
    const password = randomUUID()
    const { endpoint } = await owner.table.host({ host: '127.0.0.1', port: 0, name: 'Owner', password })
    server = await serveRunner({ port: 0, desktopPort: endpoint.port })
    t = await table(browser, server, { url: server.url + '?join=' + endpoint.port })
    const { page, at, response } = t
    await at('.rn-overlay input[name=name]').fill('Viewer')
    await at('.rn-overlay input[name=password]').fill(password)
    const { status } = await response('join', () => at(tool('join')).click())
    const delegate = player => assert.ok(owner.table.dispatch({ kind: 'delegate', player }).ok)
    const attempts = []
    page.on('request', req => {
      const op = exchange(req)?.op
      if (op === 'workshop.preview' || op === 'workshop.apply') attempts.push(op)
    })
    delegate(status.me)
    await at(world('add')).click()
    const button = source('template:fighter')
    await at(button).scrollIntoViewIfNeeded()
    await page.mouse.move(...await point(page, button))
    await page.mouse.down()
    await page.mouse.move(...await point(page, cell(6, 3)), { steps: 6 })
    await at(pending).waitFor()
    delegate(owner.table.status().hostId)
    await at(pending).waitFor({ state: 'detached' })
    await at(world('add')).waitFor({ state: 'hidden' })
    await page.mouse.up()
    await frame(page)
    assert.equal(await page.locator('[data-world-draggable],.rn-drop-ok,.rn-drop-no').count(), 0)
    assert.deepEqual(attempts, [])
    assert.equal(atCell(owner.table.ownerView(), 6, 3), undefined)
    console.log('TLS · возврат роли во время переноса закрывает образец без предпросмотра и создания')
  } finally {
    try { await t?.close() } finally { await server?.close(); await owner.close() }
  }
}

await session(async (browser, server) => {
  await exercise(browser, server, 'square', 'ru')
  await exercise(browser, server, 'hex', 'en')
  await revoked(browser)
})
