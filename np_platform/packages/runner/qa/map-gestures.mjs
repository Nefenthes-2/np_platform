// Fresh browser rooms, the real Engine and deliberately delayed HTTP replies.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createSession } from '../../engine/index.js'
import { buildProject } from '../../project/index.js'
import { openRules } from '../../../desktop/open-rules.js'
import { serveRunner } from '../../../web/server.js'
import { createRunnerService } from '../index.js'
import { cell, frame, point, sample, session, table, tool } from './map-table.mjs'

const confirm = tool('confirm') + ':enabled'
const double = async (page, x, y) => page.mouse.dblclick(...await point(page, cell(x, y)))
async function drag(page, from, to, button = 'left') {
  await page.mouse.move(...from)
  await page.mouse.down({ button })
  await page.mouse.move(...to, { steps: 6 })
  await page.mouse.up({ button })
  await frame(page)
}

// Hold the actual response after the host has checked, with no change to the result.
async function delayed(page, kind, perform, during) {
  let pending, intercepted, resume
  const gate = new Promise(resolve => { resume = resolve })
  const url = new URL('/api/check', page.url()).href
  const desired = req => req.url() === url && req.postDataJSON().kind === kind
  const intercept = async route => {
    if (pending || !desired(route.request())) return route.fallback()
    pending = route.request()
    const response = await route.fetch()
    intercepted()
    await gate
    await route.fulfill({ response })
  }
  const done = new Promise(resolve => { intercepted = resolve })
  await page.route(url, intercept)
  try {
    await Promise.all([page.waitForRequest(desired), perform()])
    await done
    await frame(page)
    await during()
  } finally {
    resume()
    await pending?.response()
    await page.unroute(url, intercept)
  }
  await frame(page)
  return pending.postDataJSON()
}

async function game(t, grid) {
  const { page, at, command, open, commands, checks } = t
  const before = await open(await sample(grid))
  assert.equal(before.entities.p1.fields.steps, 0)
  await at(cell(2, 2) + '.rn-mark').waitFor()
  let check
  const view = await command(async () => {
    check = await delayed(page, 'route', () => double(page, 5, 2), async () => {
      assert.equal(commands.length, 0)
      assert.ok(await at(tool('confirm')).isDisabled())
    })
  })
  assert.equal(commands.length, 1)
  assert.equal(checks.filter(c => c.kind === 'route').length, 1)
  assert.deepEqual(commands[0], check)
  assert.deepEqual(view.entities.p1.position, { x: 5, y: 2 })
  assert.equal(view.entities.p1.fields.steps, 3)
  assert.equal(view.entities.p1.fields.energy, 1000)
  await double(page, 5, 3)
  await at('.rn-preview.rn-negative').waitFor()
  assert.ok(await at(tool('confirm')).isDisabled())
  await page.keyboard.press('Escape')
  // An unrelated action may also target a cell. It must not be dispatched.
  await at('[data-action=Signal]').click()
  await double(page, 4, 2)
  await at(confirm).waitFor()
  assert.equal(commands.length, 1)
  await page.keyboard.press('Escape')
  await delayed(page, 'route', () => double(page, 2, 2), () => page.keyboard.press('Escape'))
  await at('.rn-picker').waitFor({ state: 'detached' })
  assert.equal(commands.length, 1)
  await drag(page, await point(page, cell(5, 2)), await point(page, cell(3, 2)))
  await at(confirm).waitFor()
  assert.equal(commands.length, 1)
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.cell), '3,2')
  const moved = await command(() => page.keyboard.press('Enter'))
  assert.deepEqual(moved.entities.p1.position, { x: 3, y: 2 })
  await at(cell(4, 2)).click()
  await at(confirm).waitFor()
  assert.equal(commands.length, 2)
  await command(() => page.keyboard.press('Enter'))
  assert.equal(commands.length, 3)
  const near = await command(() => double(page, 3, 2))
  assert.equal(near.entities.p1.fields.steps, 7)
  assert.equal(commands.length, 4)
  // Middle-button camera gestures start over a token even with an active brush.
  await at('[data-world=paint]').click()
  await at('[data-world=material][data-id=F]').click()
  await at('[data-world=arm]').click()
  await at('.rn-scroll.rn-brushing').waitFor()
  const origin = await point(page, cell(3, 2))
  const scroll = () => at('.rn-scroll').evaluate(e => [e.scrollLeft, e.scrollTop])
  const [x, y] = await scroll()
  await drag(page, origin, [origin[0] - 70, origin[1] - 55], 'middle')
  const [u, v] = await scroll()
  assert.ok(u >= x + 68 && v >= y + 53)
  assert.equal(commands.length, 4)
  await at('.rn-scroll.rn-brushing:not(.rn-dragging)').waitFor()
  await page.keyboard.press('Escape')
  assert.equal(commands.length, 4)
  console.log(grid, 'путь и задержка, один ввод, отказ, обычное действие, Esc, Enter, СКМ с кистью')
}

// Start without a single actor. A GM's first template goes through the
// live Workshop, then becomes available to the regular movement picker.
async function blank(browser, server, grid) {
  const { page, open, close, at, command, commands } = await table(browser, server)
  try {
    const view = await open(openRules({ grid, width: 10, height: 7 }))
    assert.ok(!Object.values(view.entities).some(entity => entity.position))
    await at('[data-world=add]').click()
    await at('[data-world=use-source][data-id="template:fighter"]').click()
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/api/exchange') && r.request().postDataJSON().op === 'workshop.apply'),
      at(cell(2, 2)).click(),
    ])
    const packet = await response.json()
    assert.ok(packet.result?.ok, packet.error)
    const actor = Object.values(packet.status.view.entities).find(e => e.position?.x === 2 && e.position.y === 2)
    assert.ok(actor?.actions.some(a => a.input?.movement))
    await at(cell(2, 2) + '.rn-mark').waitFor()
    await at(cell(2, 2)).click()
    const near = await command(() => double(page, 3, 2))
    assert.deepEqual(near.entities[actor.id].position, { x: 3, y: 2 })
    assert.equal(commands.length, 1)
    const far = await command(() => double(page, 6, 2))
    assert.equal(commands.length, 2)
    assert.equal(commands[1].kind, 'route')
    assert.deepEqual(far.entities[actor.id].position, { x: 6, y: 2 })
    assert.equal(far.revision, near.revision + 1)
    console.log(grid, 'пустой стол, первый шаблон, бесплатный шаг и путь без повторной команды')
  } finally { await close() }
}

async function guest(browser, grid) {
  const host = createRunnerService()
  const setup = await sample(grid)
  setup.campaign.scene.mode = 'Fight'
  const build = buildProject(setup)
  host.open(createSession(build, { seed: 33 }), build)
  const password = randomUUID()
  let t, server
  try {
    const { endpoint } = await host.host({ host: '127.0.0.1', port: 0, name: 'Мастер', password })
    server = await serveRunner({ port: 0, desktopPort: endpoint.port })
    t = await table(browser, server, { locale: 'en', viewport: { width: 1024, height: 600 }, url: server.url + '?join=' + endpoint.port })
    const { page, at, command, response, commands } = t
    await at('.rn-overlay input[name=name]').fill('Player')
    await at('.rn-overlay input[name=password]').fill(password)
    const { status } = await response('join', () => at(tool('join')).click())
    assert.equal(status.view.role, 'player')
    assert.ok(host.dispatch({ kind: 'assign', actor: 'p1', player: status.me }).ok)
    await at(cell(2, 2) + '.rn-mine.rn-turn').waitFor()
    const moved = await command(() => double(page, 3, 2))
    assert.equal(commands.length, 1)
    assert.equal(moved.entities.p1.fields.energy, 999)
    assert.equal(moved.entities.p1.fields.steps, 1)
    await delayed(page, 'cells', () => double(page, 4, 2), async () => {
      assert.ok(host.dispatch({ kind: 'endTurn', actor: 'p1' }).ok)
      await at(cell(2, 4) + '.rn-turn').waitFor()
    })
    await at('.rn-picker').waitFor({ state: 'detached' })
    assert.equal(commands.length, 1)
    assert.equal(host.status().view.entities.p1.fields.steps, 1)
    console.log(grid, 'TLS, бой, одна трата и отмена при смене хода')
  } finally { await t?.close(); await server?.close(); await host.close() }
}

// The first preview and its confirmation belong to one board state. An
// unrelated revision may be safe for a host-validated explicit command, but
// it may not consume the second half of a double click automatically.
async function reprice(browser, grid) {
  const host = createRunnerService()
  const build = buildProject(await sample(grid))
  host.open(createSession(build, { seed: 33 }), build)
  const password = randomUUID()
  let t, server
  try {
    const { endpoint } = await host.host({ host: '127.0.0.1', port: 0, name: 'Ведущий', password })
    server = await serveRunner({ port: 0, desktopPort: endpoint.port })
    t = await table(browser, server, { url: server.url + '?join=' + endpoint.port })
    const { page, at, command, response, commands } = t
    await at('.rn-overlay input[name=name]').fill('Аня')
    await at('.rn-overlay input[name=password]').fill(password)
    const { status } = await response('join', () => at(tool('join')).click())
    assert.ok(host.dispatch({ kind: 'assign', actor: 'p1', player: status.me }).ok)
    await at(cell(2, 2) + '.rn-mine').waitFor()
    async function paint(x, cost) {
      const result = host.dispatch({ kind: 'paint', cells: [{ x, y: 2 }], cost })
      assert.ok(result.ok, result.message)
      const revision = host.status().view.revision
      await page.waitForFunction(rev => document.querySelector('.rn-footer .rn-push')?.textContent.endsWith('/ ' + rev), revision)
      await frame(page)
      return revision
    }
    await at(cell(5, 2)).click()
    await at(confirm).waitFor()
    const changed = await paint(5, 2)
    assert.equal(await at(tool('confirm')).isDisabled(), true, 'Устаревшая цена всё ещё подтверждается')
    assert.match(await at('.rn-preview').innerText(), /Цена прохода изменилась/)
    await double(page, 5, 2)
    await at(confirm).waitFor()
    assert.equal(commands.length, 0)
    assert.equal(host.status().view.revision, changed)
    await page.keyboard.press('Escape')
    await delayed(page, 'route', () => double(page, 5, 2), () => paint(10, 3))
    await frame(page)
    assert.equal(await at(tool('confirm')).isDisabled(), true)
    assert.equal(commands.length, 0)
    assert.equal(host.status().view.entities.p1.fields.steps, 0)
    await at(cell(5, 2)).click()
    await at(confirm).waitFor()
    const current = host.status().view.revision
    const moved = await command(() => double(page, 5, 2))
    assert.equal(commands.length, 1)
    assert.equal(commands[0].revision, current)
    assert.equal(moved.revision, current + 1)
    assert.deepEqual(moved.entities.p1.position, { x: 5, y: 2 })
    console.log(grid, 'TLS, новая цена, задержанный ответ, осознанное подтверждение один раз')
  } finally { await t?.close(); await server?.close(); await host.close() }
}

await session(async (browser, server) => {
  for (const grid of ['square', 'hex']) {
    await reprice(browser, grid)
    if (process.argv.includes('--price')) continue
    const owner = await table(browser, server)
    try { await game(owner, grid) }
    finally { await owner.close() }
    await blank(browser, server, grid)
    await guest(browser, grid)
  }
})
