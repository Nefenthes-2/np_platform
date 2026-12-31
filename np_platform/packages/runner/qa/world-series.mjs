// Runner Web, a disposable browser context per board, and a real TLS room.
// Only the responses in the cancellation checks are held back by the test.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { gameController } from '../../../desktop/game.js'
import { openRules } from '../../../desktop/open-rules.js'
import { serveRunner } from '../../../web/server.js'
import { cell, frame, point, session, table, tool } from './map-table.mjs'

const width = 1024, height = 680
const selector = (name, id) => '[data-world="' + name + '"]' + (id ? '[data-id="' + id + '"]' : '')
const palette = '[data-runner="world-palette"]'
const series = palette + '[data-repeat="true"][aria-busy="false"]'
const ws = key => '[data-workshop="' + key + '"]'
const field = key => ws('field') + '[data-field="' + key + '"]'
const workshop = r => r.url().endsWith('/api/exchange') ? r.postDataJSON() : {}
const onMap = (view, x, y) => Object.values(view.entities).find(e => e.position?.x === x && e.position.y === y)
const fixture = grid => {
  const p = openRules({ map: true, grid, width: 10, height: 7 })
  p.campaign.scene.map.terrain[3][5] = 0
  p.rules.types.Staff = { fields: { rank: 1 } }
  p.rules.types.Parcel = { fields: { x: 0, y: 0, weight: 4, title: 'Проба' }, relations: { owner: 'Staff' } }
  p.rules.types.Base = { fields: { capacity: 4 } }
  p.rules.types.Gate = { fields: { x: 0, y: 0 }, relations: { base: 'Base' } }
  p.campaign.entities.guard = { type: 'Staff' }
  return p
}

async function shot(page, name) {
  if (!process.env.NP_SCREENSHOTS) return
  await mkdir(process.env.NP_SCREENSHOTS, { recursive: true })
  await frame(page)
  await page.screenshot({ path: join(process.env.NP_SCREENSHOTS, name + '.png') })
}

function tools(t) {
  const { page, at } = t
  const w = (name, id) => at(selector(name, id))
  const square = (x, y) => at(cell(x, y))
  const requests = []
  page.on('request', req => {
    const { op, payload } = workshop(req)
    if (op) requests.push({ op, payload })
  })
  const applies = () => requests.filter(r => r.op === 'workshop.apply').length
  async function submit(act) {
    const n = applies()
    const [reply] = await Promise.all([page.waitForResponse(r => workshop(r.request()).op === 'workshop.apply'), act()])
    const { result, status, error } = await reply.json()
    assert.equal(error, undefined, error)
    assert.equal(result.ok, true)
    assert.equal(result.sessionId, status.view.sessionId)
    await frame(page)
    assert.equal(applies(), n + 1)
    return status.view
  }
  async function arm(id, keyboard = false) {
    await w('add').click()
    assert.equal(await w('repeat').isChecked(), false)
    await w('repeat').check()
    const source = id ? w('use-source', id) : w('blank')
    if (keyboard) await source.press('Enter')
    else await source.click()
    await at(series).waitFor()
  }
  async function stamp(x, y) {
    const view = await submit(() => square(x, y).click())
    await at(series).waitFor()
    const row = onMap(view, x, y)
    assert.ok(row)
    return row
  }
  async function reset() {
    await at(palette + '[data-mode=""]').waitFor()
    assert.equal(await page.locator('.rn-world-imprint,.rn-world-stroke').count(), 0)
  }
  return { w, square, submit, stamp, arm, reset, requests, applies }
}

async function repeat(t, grid) {
  const { page, at } = t
  const { arm, stamp, w, square, submit, applies, reset } = tools(t)
  await t.open(fixture(grid))
  await arm('template:npc')
  await square(5, 3).hover()
  await at('.rn-world-imprint.rn-negative').waitFor()
  await shot(page, grid + '-blocked')
  await square(5, 3).click()
  assert.equal(applies(), 0)
  const before = await at('.rn-scroll').evaluate(el => [el.scrollLeft, el.scrollTop])
  const labels = []
  for (const x of [3, 4, 5]) {
    const tile = square(x, 2)
    await tile.hover()
    await at('[data-cell-preview="' + x + ',2"]').waitFor()
    if (x === 4) await shot(page, grid + '-preview')
    const row = await stamp(x, 2)
    assert.equal(row.type, 'Character')
    assert.equal(row.fields.hp, 8)
    labels.push(row.label)
    assert.deepEqual(await at('.rn-scroll').evaluate(el => [el.scrollLeft, el.scrollTop]), before)
  }
  assert.deepEqual(labels, [labels[0], labels[0] + ' 2', labels[0] + ' 3'])
  await square(5, 2).click()
  await page.keyboard.press('Escape')
  await reset()
  assert.equal(applies(), 3)
  await arm(null, true)
  const cursor = () => page.evaluate(() => document.activeElement?.dataset.cell)
  const [x, y] = (await cursor()).split(',').map(Number)
  const dx = x > 0 ? -1 : 1
  await page.keyboard.press(dx < 0 ? 'ArrowLeft' : 'ArrowRight')
  assert.equal(await cursor(), (x + dx) + ',' + y)
  const current = await cursor()
  await submit(() => page.keyboard.press('Enter'))
  await at(series).waitFor()
  assert.equal(await cursor(), current)
  await w('pointer').click()
  await reset()
  await arm('template:fighter')
  await page.mouse.move(...await point(page, cell(2, 4)))
  await page.mouse.down()
  await page.mouse.move(...await point(page, cell(4, 4)), { steps: 4 })
  const after = await submit(() => page.mouse.up())
  assert.equal(onMap(after, 2, 4), undefined)
  assert.equal(onMap(after, 4, 4).fields.hp, 12)
  await w('pointer').click()
  assert.equal(t.commands.length, 0)
  console.log(grid, '· три NPC, стена, защита от повтора, фокус, перенос и отмена')
}

async function relations(t, grid) {
  const { page, at } = t
  const { arm, w, square, submit, stamp, reset, applies } = tools(t)
  await arm('type:Parcel')
  await square(6, 2).click()
  await at(field('owner')).waitFor()
  assert.equal(await at(field('weight')).isVisible(), false)
  assert.ok(await at(field('owner')).evaluate(input => input === document.activeElement))
  await shot(page, grid + '-relation')
  await at(field('owner')).selectOption('guard')
  await at(ws('all-fields')).click()
  await at(field('weight')).fill('9')
  await at(ws('all-fields')).click()
  await at(ws('preview')).click()
  const view = await submit(() => at(ws('apply')).click())
  await at(series).waitFor()
  const rows = [onMap(view, 6, 2), await stamp(7, 2), await stamp(7, 3)]
  for (const row of rows) {
    assert.equal(row.fields.owner, 'guard')
    assert.equal(row.fields.weight, 9)
    assert.equal(row.fields.title, 'Проба')
  }
  await w('pointer').click()
  const n = applies()
  await arm('type:Gate')
  await square(6, 3).click()
  await at(field('base')).waitFor()
  const check = at(ws('preview'))
  assert.ok(await check.isDisabled())
  assert.match(await check.getAttribute('aria-description'), /base/)
  await at(ws('close')).click()
  await reset()
  assert.equal(applies(), n)
  console.log(grid, '· сохранена связь и отредактированное поле, есть причина при отсутствии цели')
}

async function bulk(t, map) {
  const { page, at } = t
  const { w, submit, applies } = tools(t)
  const p = openRules({ map })
  p.campaign.entities.keeper = { type: 'Character' }
  p.campaign.entities.supply = { type: 'Supplies', fields: { quantity: 7 } }
  if (map) await t.open(p)
  else {
    const [picker] = await Promise.all([page.waitForEvent('filechooser'), at('[data-operation=local]').click()])
    await t.response('json', () => picker.setFiles({
      name: 'store.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(p)),
    }))
  }
  await w('add').click()
  if (map) await w('add-outside').click()
  const count = w('create-count'), pick = w('use-source', 'template:supplies')
  await w('source-filter').selectOption('templates')
  await w('find-source').fill('supplies')
  await count.fill('0')
  await pick.click()
  assert.equal(applies(), 0)
  assert.ok(await at('.rn-world-feedback').innerText())
  await count.fill('48')
  await pick.click()
  await w('cancel-many').click()
  assert.equal(await count.inputValue(), '48')
  await pick.press('Enter')
  assert.match(await w('create-many').innerText(), /48/)
  assert.equal(applies(), 0)
  await shot(page, 'many-' + map)
  const created = await submit(() => w('create-many').press('Enter'))
  assert.equal(Object.keys(created.entities).length, 50)
  const copies = Object.values(created.entities).filter(item => item.id.startsWith('empty_'))
  assert.equal(new Set(copies.map(item => item.label)).size, 48)
  assert.ok(Object.values(created.entities).filter(item => item.id.startsWith('empty_'))
    .every(item => !item.position && item.fields.quantity === 3))
  assert.equal(await count.inputValue(), '48')
  assert.equal(await w('source-filter').inputValue(), 'templates')
  assert.equal(await w('find-source').inputValue(), 'supplies')
  await w('list').click()
  const rows = at('.rn-world-rows')
  const scroll = () => rows.evaluate(el => el.scrollTop)
  const roll = () => rows.evaluate(el => { el.scrollTop = 481 })
  const chosen = () => page.locator('[data-world=check]:checked').evaluateAll(nodes => nodes.map(n => n.dataset.id))
  await w('search').fill('supplies')
  if (map) await w('filter').selectOption('outside')
  assert.equal(await page.locator('[data-world=check]').count(), 40)
  await roll()
  const visible = await rows.evaluate(el => {
    const { top, bottom } = el.getBoundingClientRect()
    return Array.from(el.querySelectorAll('.rn-world-row')).filter(item => {
      const row = item.getBoundingClientRect()
      return row.bottom > top && row.top < bottom
    }).map(item => item.querySelector('input').dataset.id)
  })
  assert.ok(visible.length > 0 && visible.length < 40)
  await w('visible').click()
  assert.deepEqual(await chosen(), visible)
  await w('clear').click()
  assert.deepEqual(await chosen(), [])
  await w('all').click()
  assert.match(await w('selected').innerText(), /49/)
  await w('operation').selectOption('set')
  await w('field').selectOption(JSON.stringify(['quantity', 'Number']))
  const mixed = await w('field-state').innerText()
  await w('value').fill('11')
  await roll()
  const top = await scroll()
  assert.ok(top > 0)
  assert.match(await w('batch').innerText(), /49/)
  await shot(page, 'filtered-' + map)
  const view = await t.command(() => w('batch').click())
  assert.equal(await w('search').inputValue(), 'supplies')
  assert.equal(await w('filter').inputValue(), map ? 'outside' : 'all')
  assert.equal(await scroll(), top)
  assert.notEqual(await w('field-state').innerText(), mixed)
  assert.equal(t.commands.length, 1)
  assert.equal(t.commands[0].actors.length, 49)
  assert.deepEqual(view.entities.keeper.fields, created.entities.keeper.fields)
  assert.ok(Object.values(view.entities).filter(e => e.id !== 'keeper').every(e => e.fields.quantity === 11))
  await shot(page, 'applied-' + map)
  await w('clear').click()
  await w('pointer').click()
  await w('list').click()
  assert.equal(await scroll(), top)
  assert.equal(await w('search').inputValue(), 'supplies')
  assert.ok(await w('batch').isDisabled())
  console.log('Карта', map, '· создание 48 за одно применение, видимые', visible.length, 'из 49, фильтр и позиция сохранены')
}

// Delay a real host response. The request, permissions check and edition
// change still run on the server. Always unblock the route, even on failure.
async function delayed(page, op, action, waiting) {
  let resume, arrived
  const pause = new Promise(resolve => { resume = resolve })
  const held = new Promise(resolve => { arrived = resolve })
  const url = '**/api/exchange'
  const intercept = async route => {
    if (workshop(route.request()).op !== op) return route.continue()
    const reply = await route.fetch()
    arrived()
    await pause
    await route.fulfill({ response: reply })
  }
  let timer
  await page.route(url, intercept)
  try {
    await action()
    await Promise.race([held, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('Нет ответа ' + op)), 10000)
    })])
    await waiting()
    const received = page.waitForResponse(r => workshop(r.request()).op === op)
    resume()
    await received
    await frame(page)
  } finally {
    clearTimeout(timer)
    resume()
    await page.unroute(url, intercept)
  }
}

async function remote(browser) {
  const owner = gameController()
  let server, t
  try {
    owner.play(fixture('hex'), { seed: 1 })
    const password = randomUUID()
    const { endpoint } = await owner.table.host({ host: '127.0.0.1', name: 'Стол', port: 0, password })
    server = await serveRunner({ port: 0, desktopPort: endpoint.port })
    t = await table(browser, server, { viewport: { width, height }, url: server.url + '?join=' + endpoint.port })
    const { at, page } = t
    const { w, arm, stamp, applies, square, reset } = tools(t)
    await at('.rn-overlay input[name=name]').fill('Мира')
    await at('.rn-overlay input[name=password]').fill(password)
    const { status } = await t.response('join', () => at(tool('join')).click())
    const delegate = id => assert.ok(owner.table.dispatch({ kind: 'delegate', player: id }).ok)
    const pieces = () => Object.values(owner.table.ownerView().entities).filter(e => e.position)
    assert.equal(await w('add').isVisible(), false)
    delegate(status.me)
    await arm('template:npc')
    await delayed(page, 'workshop.preview', () => square(3, 2).click(), async () => {
      await square(4, 2).click()
      await page.keyboard.press('Escape')
      await reset()
    })
    assert.equal(applies(), 0)
    assert.equal(pieces().length, 0)
    await arm('template:npc')
    await stamp(3, 2)
    assert.equal(pieces().length, 1)
    await delayed(page, 'workshop.apply', () => square(4, 2).click(), async () => {
      assert.equal(pieces().length, 2)
      await square(6, 2).click()
      delegate(owner.table.status().me)
      await w('add').waitFor({ state: 'hidden' })
    })
    assert.equal(applies(), 2)
    assert.equal(pieces().length, 2)
    assert.equal(await page.locator('.rn-world-imprint,.rn-world-stroke,[data-context-quick],[data-world=use-source]').count(), 0)
    await square(6, 2).click({ button: 'right' })
    assert.equal(await page.locator('[data-context-quick],[data-context-add]').count(), 0)
    await page.keyboard.press('Escape')
    delegate(status.me)
    await w('add').waitFor()
    await reset()
    await w('add').click()
    assert.equal(await w('repeat').isChecked(), false)
    assert.equal(applies(), 2)
    console.log('TLS · отмена при задержке, отзыв роли между применением и квитанцией, возврат без старой серии')
  } finally {
    try { await t?.close() } finally { await server?.close(); await owner.close() }
  }
}

await session(async (browser, server) => {
  for (const [grid, locale] of [['square', 'ru'], ['hex', 'en']]) {
    const t = await table(browser, server, { viewport: { width, height }, locale })
    try {
      await repeat(t, grid)
      await relations(t, grid)
    } finally { await t.close() }
    const group = await table(browser, server, { viewport: { width, height }, locale })
    try { await bulk(group, grid === 'square') } finally { await group.close() }
  }
  await remote(browser)
})
