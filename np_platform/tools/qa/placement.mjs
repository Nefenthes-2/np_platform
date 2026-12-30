// node --preserve-symlinks tools/qa/placement.mjs [--guide-screens=<new directory>]
// The tutorial uses the visible library and the normal Web host. A second,
// unscreened pass creates a temporary remote GM over loopback TLS.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { serveRunner } from './web-target.mjs'
import { gameController } from '../../desktop/game.js'
import { openRules } from '../../desktop/open-rules.js'
import { cell, frame, table, tool } from '../../packages/runner/qa/map-table.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const directory = process.argv.find(arg => arg.startsWith('--guide-screens='))?.slice('--guide-screens='.length)
const viewport = { width: 1366, height: 768 }
const guide = JSON.parse(await readFile(new URL('../guide/platform-placement.json', import.meta.url), 'utf8'))
const steps = guide.flatMap(section => section.steps)
const w = (name, id) => '[data-world="' + name + '"]' + (id ? '[data-id="' + id + '"]' : '')
const pc = '[data-runner="world-palette"]'
const npc = 'template:npc'
const active = pc + '[data-repeat="true"][data-mode="create"][aria-busy="false"]'
const positions = [[11, 8], [14, 8], [17, 8]]
let step = 0

async function mark(page, key, ...selectors) {
  const name = 'qp60-' + key
  const [id, , actions] = steps[step++]
  assert.equal(id, name)
  assert.equal(actions.length, selectors.length, name)
  assert.ok(selectors.length >= 1 && selectors.length <= 3)
  if (key !== 'three') await page.mouse.move(2, 1)
  await page.evaluate(() => document.fonts.ready)
  await page.locator('.rn-moving').first().waitFor({ state: 'hidden' })
  for (const selector of selectors) await page.locator(selector).waitFor()
  await frame(page)
  const boxes = await page.evaluate(keys => keys.map(selector => {
    const node = document.querySelector(selector)
    const r = node.getBoundingClientRect()
    if (node.disabled || !node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)))
      throw Error('Unreachable control ' + selector)
    return r.toJSON()
  }), selectors)
  for (const r of boxes)
    assert.ok(r.width > 0 && r.height > 0 && r.x >= 0 && r.y >= 0 && r.right <= 1367 && r.bottom <= 769, name)
  assert.equal(await page.locator('input[type=password]:visible, .rn-invite:visible, #transport[open], #np-note:not([hidden]):not([data-info])').count(), 0)
  assert.doesNotMatch(await page.locator('body').innerText(), /127\.0\.0\.1|localhost:|file:\/\/|[a-z]:[\\/]|[?]join=|#owner=/i)
  if (!directory) return
  const bytes = await page.screenshot()
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [viewport.width, viewport.height])
  await writeFile(join(directory, name + '.png'), bytes, { flag: 'wx' })
  await writeFile(join(directory, name + '.json'), JSON.stringify(boxes), { flag: 'wx' })
}

function watch(t) {
  const { page } = t
  const applied = req => req.url().endsWith('/api/exchange') && req.postDataJSON().op === 'workshop.apply'
  let total = 0
  page.on('request', req => { if (applied(req)) total++ })
  async function apply(act) {
    const before = total
    const [reply] = await Promise.all([page.waitForResponse(r => applied(r.request())), act()])
    const { error, result, status } = await reply.json()
    assert.equal(reply.status(), 200)
    assert.equal(error, undefined, error)
    assert.equal(result.ok, true)
    assert.equal(result.sessionId, status.view.sessionId)
    await frame(page)
    assert.equal(total, before + 1)
    return status.view
  }
  return { apply, total: () => total }
}

async function placeThree(t, apply, capture = false) {
  const { page, at } = t
  const pick = w('use-source', npc)
  if (capture) await mark(page, 'repeat', w('repeat'), pick)
  assert.ok(!await at(w('repeat')).isChecked())
  await at(w('repeat')).check()
  await at(pick).click()
  await at(active).waitFor()
  await at(cell(...positions[0])).hover()
  await at('[data-cell-preview="11,8"]').waitFor()
  if (capture) await mark(page, 'three', ...positions.map(p => cell(...p)))
  const placed = []
  for (const [x, y] of positions) {
    const view = await apply(() => at(cell(x, y)).click())
    const entity = Object.values(view.entities).find(e => e.position?.x === x && e.position.y === y)
    assert.ok(entity)
    assert.equal(entity.type, 'Character')
    assert.equal(entity.fields.hp, 8)
    placed.push(entity.id)
    await at(active).waitFor()
    await at(cell(x, y)).locator('.rn-portrait').waitFor()
    assert.equal(await page.locator('dialog[open]').count(), 0)
  }
  assert.equal(new Set(placed).size, 3)
  assert.equal(t.commands.length, 0)
}

async function tutorial(browser) {
  const service = await serveRunner({ port: 0 })
  let t
  try {
    t = await table(browser, service, { viewport })
    const { page, at } = t
    const { apply, total } = watch(t)
    const add = w('add')
    await mark(page, 'blank', '[data-operation=blank]')
    await at('[data-operation=blank]').click()
    await mark(page, 'map', '[data-blank-source=open]', '[data-blank=map]', '[data-blank=create]')
    await at('[data-blank-source=open]').click()
    await at('[data-blank=map]').check()
    assert.equal(await at('[data-blank=grid]').inputValue(), 'square')
    const { status } = await t.response('blank', () => at('[data-blank=create]').click())
    assert.equal(status.view.role, 'gm')
    assert.equal(Object.keys(status.view.entities).length, 0)
    assert.deepEqual([status.view.map.tiles[0].length, status.view.map.tiles.length], [24, 16])
    await at(add).waitFor()
    const first = cell(8, 6), quick = '[data-context-quick=""]'
    await mark(page, 'cell', first)
    await at(first).click({ button: 'right' })
    await mark(page, 'quick', quick)
    const initial = await apply(() => at(quick).click())
    assert.deepEqual(initial.entities.empty_0.position, { x: 8, y: 6 })
    assert.equal(await at(pc).getAttribute('data-mode'), '')
    await mark(page, 'palette', add)
    await at(add).click()
    const pin = w('pin-source', npc)
    await mark(page, 'pin', pin)
    await at(pin).click()
    assert.equal(await at(pin).getAttribute('aria-pressed'), 'true')
    assert.equal(await at(w('use-source')).getAttribute('data-id'), npc)
    await placeThree(t, apply, true)
    assert.equal(total(), 4)
    await mark(page, 'cursor', w('pointer'), add)
    await at(w('pointer')).click()
    assert.equal(await at(pc).getAttribute('data-mode'), '')
    await at(add).click()
    assert.equal(await at(w('repeat')).isChecked(), false)
    await mark(page, 'outside', w('add-outside'))
    await at(w('add-outside')).click()
    const count = w('create-count'), search = w('find-source')
    await mark(page, 'copies', count, search)
    await at(count).fill('12')
    await at(search).fill('Припасы')
    const supplies = w('use-source', 'template:supplies')
    await mark(page, 'supplies', supplies)
    await at(supplies).click()
    assert.equal(total(), 4)
    await mark(page, 'confirm', w('create-many'))
    const created = await apply(() => at(w('create-many')).click())
    const instances = Object.values(created.entities).filter(item => item.type === 'Supplies')
    assert.equal(instances.length, 12)
    assert.ok(instances.every(item => !item.position && item.fields.quantity === 3))
    assert.equal(await at(count).inputValue(), '12')
    assert.equal(await at(search).inputValue(), 'Припасы')
    await mark(page, 'list', w('list'))
    await at(w('list')).click()
    await mark(page, 'filter', w('filter'), w('search'))
    await at(w('filter')).selectOption('outside')
    await at(w('search')).fill('Припасы')
    assert.equal(await page.locator(w('check')).count(), 12)
    await mark(page, 'found', w('all'), w('operation'))
    await at(w('all')).click()
    await at(w('operation')).selectOption('set')
    assert.equal(await page.locator(w('check') + ':checked').count(), 12)
    await mark(page, 'field', w('field'))
    await at(w('field')).selectOption(JSON.stringify(['quantity', 'Number']))
    await mark(page, 'edit', w('value'), w('batch'))
    await at(w('value')).fill('11')
    const changed = await t.command(() => at(w('batch')).click())
    assert.equal(t.commands.length, 1)
    assert.deepEqual(t.commands[0].actors.slice().sort(), instances.map(item => item.id).sort())
    for (const item of Object.values(changed.entities)) {
      if (item.type === 'Supplies') assert.equal(item.fields.quantity, 11)
      else assert.deepEqual(item.fields, created.entities[item.id].fields)
    }
    assert.equal(await at(w('filter')).inputValue(), 'outside')
    assert.equal(await at(w('search')).inputValue(), 'Припасы')
    assert.equal(total(), 5)
    const inspect = w('locate', instances[0].id)
    await mark(page, 'finish', w('clear'), inspect)
    await at(w('clear')).click()
    assert.equal(await page.locator(w('check') + ':checked').count(), 0)
    await at(inspect).click()
    await at('[data-actor-id="' + instances[0].id + '"]').waitFor()
    assert.match(await at('[data-actor-id="' + instances[0].id + '"]').innerText(), /Количество\s*11/)
    assert.equal(step, steps.length)
    console.log('Runner Web ·', step, 'steps, one blank piece, three NPCs, twelve off-board instances and one update')
  } finally {
    try { await t?.close() } finally { await service.close() }
  }
}

async function remote(browser) {
  const owner = gameController()
  let service, t
  try {
    owner.play(openRules(), { seed: 1 })
    const password = randomUUID()
    const { endpoint } = await owner.table.host({ host: '127.0.0.1', port: 0, name: 'Стол', password })
    service = await serveRunner({ port: 0, desktopPort: endpoint.port })
    t = await table(browser, service, { viewport, url: service.url + '?join=' + endpoint.port })
    const { at, page } = t
    await at('.rn-overlay input[name=name]').fill('Ника')
    await at('.rn-overlay input[name=password]').fill(password)
    const { status } = await t.response('join', () => at(tool('join')).click())
    assert.equal(await at(w('add')).isVisible(), false)
    assert.ok(owner.table.dispatch({ kind: 'delegate', player: status.me }).ok)
    const { apply, total } = watch(t)
    await at(w('add')).click()
    await placeThree(t, apply)
    assert.equal(total(), 3)
    await page.keyboard.press('Escape')
    assert.equal(await at(pc).getAttribute('data-mode'), '')
    const all = Object.values(owner.table.ownerView().entities)
    assert.equal(all.length, 3)
    for (const [x, y] of positions) assert.ok(all.some(item => item.position.x === x && item.position.y === y))
    console.log('TLS · remote GM placed three NPCs at the expected coordinates, Esc deactivated the series')
  } finally {
    try { await t?.close() } finally { await service?.close(); await owner.close() }
  }
}

let browser
try {
  if (directory) await mkdir(directory)
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true, args: [
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ] })
  await tutorial(browser)
  await remote(browser)
} finally { await browser?.close() }
