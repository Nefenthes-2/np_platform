// node --preserve-symlinks tools/qa/turn-notice.mjs [--guide-screens=<new directory>]
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { example } from '../../desktop/examples.js'
import { buildProject } from '../../packages/project/index.js'
import { createSession } from '../../packages/engine/index.js'
import { ship } from '../../packages/engine/qa/atlas.js'
import { createRunnerService } from '../../packages/runner/index.js'
import { withTurnBrowser } from '../../packages/runner/qa/turn-feedback.mjs'
import { serveRunner } from './web-target.mjs'
import { arrows } from '../guide/geometry.mjs'

const output = process.argv.find(arg => arg.startsWith('--guide-screens='))?.slice('--guide-screens='.length)
const guide = JSON.parse(await readFile(new URL('../guide/platform-turn-notice.json', import.meta.url), 'utf8'))
const order = guide.flatMap(section => {
  assert.equal(section.source, 'web')
  return section.steps.map(([id, title, actions, expect, note, edge]) => {
    assert.ok(title && actions.every(Boolean) && expect && note && edge)
    return [id, actions.length]
  })
})
const steps = order.length
assert.equal(new Set(order.map(([id]) => id)).size, steps)

const trigger = '[data-runner=tableStatus]'
const panel = 'dialog[data-table-status][open]'
const close = panel + ' [data-table=close]'
const notice = '.rn-next-turn:not([hidden])'
const preference = panel + ' [data-table=next]'
const check = panel + ' .rn-status-notify'
const go = panel + ' [data-table=go]'
const hand = '[data-runner=endTurn]'
const title = '.rn-toolbar .rn-turn-name'
const reason = code => panel + ' [data-reason="' + code + '"]'

async function frame(page, name, ...targets) {
  const id = 'tn7-' + name
  assert.deepEqual(order.shift(), [id, targets.length], id)
  assert.ok(targets.length > 0 && targets.length <= 3, id)
  await page.mouse.move(2, 1)
  await page.locator('.rn-moving').first().waitFor({ state: 'hidden' })
  for (const selector of targets) await page.locator(selector).waitFor()
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  const boxes = await page.evaluate(keys => keys.map(selector => {
    const node = document.querySelector(selector)
    const r = node.getBoundingClientRect()
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
    // The short notice lets pointer events pass through to the board.
    const passive = node.matches('.rn-next-turn') && getComputedStyle(node).pointerEvents === 'none'
    if (node.disabled || (!passive && !node.contains(hit)) || (passive && document.querySelector('dialog[open]')))
      throw Error('Unreachable guide target ' + selector)
    // Keep the side-by-side round and ownership labels clear of the same arrow.
    if (node.matches('.rn-turn-name')) {
      const row = document.createRange()
      row.setStartBefore(node)
      row.setEndAfter(node.parentElement.querySelector('.rn-whose'))
      return row.getBoundingClientRect().toJSON()
    }
    return r.toJSON()
  }), targets)
  for (const r of boxes) {
    assert.ok(r.width > 0 && r.height > 0 && r.left >= 0 && r.top >= 0 && r.right <= 1366 && r.bottom <= 768, id)
  }
  const marks = arrows(1366, 768, boxes.map(({ x, y, width, height }) => [x, y, width, height]))
  assert.deepEqual(marks.map(m => m.no), targets.map((_, i) => i + 1), id)
  assert.equal(await page.locator('input[type=password]:visible, .rn-invite:visible, #transport[open], #np-note:not([hidden]):not([data-info])').count(), 0)
  assert.doesNotMatch(await page.locator('body').innerText(), /127\.0\.0\.1|localhost:|file:\/\/|[a-z]:[\\/]|[?]join=|#owner=|[?&#]token=/i)
  if (!output) return
  const png = await page.screenshot()
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1366, 768])
  await writeFile(join(output, id + '.png'), png, { flag: 'wx' })
  await writeFile(join(output, id + '.json'), JSON.stringify(boxes), { flag: 'wx' })
}

async function room(openPage, source, exercise) {
  const host = createRunnerService()
  const guests = []
  const password = randomUUID()
  let server, port
  async function enter(name) {
    const tab = await openPage(server)
    guests.push(tab)
    const { page, at, click, exchange, see } = tab
    await page.goto(server.url + '?join=' + port)
    await at('.rn-overlay input[name=name]').fill(name)
    await at('.rn-overlay input[name=password]').fill(password)
    const { status } = await exchange('join', () => click('[data-runner=join]'))
    assert.equal(status.view.role, 'player')
    await see(trigger)
    return { ...tab, me: status.me }
  }
  async function send(command) {
    const result = await host.dispatch(command)
    assert.ok(result.ok, result.message)
    const { view } = host.status()
    for (const tab of guests) {
      await tab.page.waitForFunction(rev =>
        document.querySelector('.rn-footer .rn-push')?.textContent.endsWith('/ ' + rev), view.revision)
    }
    return view
  }
  try {
    const build = buildProject(source)
    host.open(createSession(build, { seed: 1 }), build)
    const { endpoint } = await host.host({ host: '127.0.0.1', port: 0, name: 'Ведущий', password })
    port = endpoint.port
    server = await serveRunner({ port: 0, desktopPort: port, returnWindowMs: 200 })
    await exercise({ enter, send, view: () => host.status().view })
  } finally {
    for (const guest of guests) await guest.page.context().close()
    await server?.close()
    host.close()
  }
}

// Count text announcements, not repaints or writes to an already hidden node.
async function announcements(page) {
  await page.evaluate(() => {
    const messages = []
    const watch = new MutationObserver(records => {
      for (const record of records)
        for (const node of record.addedNodes) if (node.textContent) messages.push(node.textContent)
    })
    watch.observe(document.querySelector('.rn-next-turn span'), { childList: true })
    window.readTurnNotices = () => messages.slice()
  })
  return () => page.evaluate(() => window.readTurnNotices())
}

async function relay({ enter, send, view }) {
  const lev = await enter('Павел'), ira = await enter('Вера')
  const { page, click, at, see } = lev
  const received = await announcements(page)
  const expected = 'Вы следующие · Лев'
  await send({ kind: 'assign', actor: 'ira', player: ira.me })
  await ira.see(hand + ':enabled')
  assert.equal(await at('.rn-whose').innerText(), 'Ждём назначения')
  await frame(page, 'status', '.rn-toolbar .rn-whose', trigger)
  assert.equal(await at(trigger).getAttribute('aria-label'), 'Связь и управление')
  await at(trigger).focus()
  await page.keyboard.press('Enter')
  await see(panel)
  assert.match(await at(panel + ' .rn-status-role').innerText(), /Участник без персонажа/)
  assert.match(await at(reason('unassigned')).innerText(), /назначит вам персонажа/)
  assert.equal(await at(go).innerText(), 'Комната')
  assert.equal(await at(preference).isChecked(), true)
  await frame(page, 'empty', reason('unassigned'), check, close)
  await click(close)
  await send({ kind: 'assign', actor: 'lev', player: lev.me })
  await see(notice)
  assert.equal(await at(notice).innerText(), expected)
  assert.equal(await at(title).innerText(), 'Раунд 1 · Ира')
  assert.equal(await at('.rn-whose').innerText(), 'Чужой ход')
  await frame(page, 'soon', title, notice, trigger)
  await click(trigger)
  await see(reason('waiting'))
  assert.match(await at(panel + ' .rn-status-heroes').innerText(), /Ваши персонажи · Лев/)
  assert.match(await at(reason('waiting')).innerText(), /Сейчас ход другого участника/)
  await frame(page, 'waiting', panel + ' .rn-status-heroes', reason('waiting'), check)
  const before = view().revision
  await at(preference).uncheck()
  assert.equal(await at(notice).count(), 0)
  assert.deepEqual(await received(), [expected])
  assert.equal(view().revision, before)

  // A second real guest passes the turn while Lev's status dialog stays open.
  assert.equal(await ira.at(hand).getAttribute('aria-label'), 'Передать ход · Лев')
  await frame(ira.page, 'pass', title, hand)
  await ira.dispatch(() => ira.click(hand))
  await see(reason('turn'))
  assert.equal(await at(go).innerText(), 'Перейти к герою')
  assert.equal(await at(preference).isChecked(), false)
  assert.equal(view().turns.current, 'lev')
  assert.match(await at(reason('turn')).innerText(), /Ваш ход\. Выберите действие героя/)
  await frame(page, 'hero', reason('turn'), go)
  await click(go)
  const cell = '[data-cell="1,5"]'
  await see(cell + ':focus')
  assert.equal(await at('.rn-whose').innerText(), 'Ваш ход')
  assert.equal(await at('.rn-sheet').getAttribute('data-actor-id'), 'lev')
  assert.equal(await at(hand).getAttribute('aria-label'), 'Завершить ход команды')
  assert.equal(view().entities.lev.fields.силы, 3)
  await frame(page, 'finish', cell, hand)
  await lev.dispatch(() => click(hand))
  assert.equal(view().turns.current, 'nina')
  await send({ kind: 'endTurn', actor: 'nina' })
  await send({ kind: 'endTeam', actor: 'boris' })
  assert.equal(await at(title).innerText(), 'Раунд 2 · Ира')
  assert.equal(await at(notice).count(), 0)
  assert.deepEqual(await received(), [expected])
  assert.equal(await at('.rn-whose').innerText(), 'Чужой ход')
  await frame(page, 'silent', title, trigger)
  await click(trigger)
  await see(reason('waiting'))
  assert.equal(await at(preference).isChecked(), false)
  await frame(page, 'enable', check, close)
  await at(preference).check()
  await click(close)
  await see(notice)
  await frame(page, 'again', notice, title)
  assert.deepEqual(await received(), [expected, expected])
  assert.equal(view().turns.current, 'ira')
  assert.deepEqual(ira.sent.map(c => [c.actor, c.kind]), [['ira', 'endTurn']])
  assert.deepEqual(lev.sent.map(c => [c.actor, c.kind]), [['lev', 'endTeam']])
}

// No extra guide frames. Moving to a different board keeps the current turn,
// while a new combat can have the same round number and the same two actors.
async function successiveCombats({ enter, send }) {
  const { page, me, see, at, sent } = await enter('Наблюдатель')
  const received = await announcements(page)
  const expected = 'Вы следующие · Ира'
  const mode = mode => send({ kind: 'mode', mode })
  const hide = hidden => send({ kind: 'hide', actor: 'lev', hidden })
  await send({ kind: 'assign', actor: 'ira', player: me })
  const first = await mode('Fight')
  assert.deepEqual(first.turns.order, ['lev', 'ira'])
  await see(notice)
  for (const value of ['hold', 'pier', 'deck']) {
    const current = await send({ kind: 'set', actor: 'station', field: 'место', value })
    assert.equal(current.map.board.id, value)
  }
  assert.deepEqual(await received(), [expected])
  await mode('Travel')
  assert.equal(await at(notice).count(), 0)
  const second = await mode('Fight')
  assert.deepEqual(second.turns.order, first.turns.order)
  assert.equal(second.turns.round, first.turns.round)
  await see(notice)
  assert.deepEqual(await received(), [expected, expected])
  await hide(true)
  assert.equal(await at(notice).count(), 0)
  await hide(false)
  assert.deepEqual(await received(), [expected, expected])

  await send({ kind: 'set', actor: 'ira', field: 'подготовка', value: 9 })
  await mode('Travel')
  const fresh = await mode('Fight')
  assert.deepEqual(fresh.turns.order, ['ira', 'lev'])
  assert.equal(await at(notice).count(), 0)
  await send({ kind: 'endTurn', actor: 'ira' })
  await see(notice)
  assert.deepEqual(await received(), [expected, expected, expected])
  assert.deepEqual(sent, [])
}

if (output) await mkdir(output)
await withTurnBrowser(async open => {
  await room(open, await example('relay'), relay)
  assert.deepEqual(order, [])
  await room(open, ship(), successiveCombats)
})
console.log('Два дозора · ' + steps + ' кадров, два игрока и две передачи. Проверены смена карт, новый бой и порядок.')
