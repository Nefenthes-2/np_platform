// node --preserve-symlinks tools/qa/quick-access.mjs [--guide-screens=<new directory>]
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { withTurnBrowser } from '../../packages/runner/qa/turn-feedback.mjs'
import { serveRunner } from './web-target.mjs'
import { arrows } from '../guide/geometry.mjs'

const output = process.argv.find(arg => arg.startsWith('--guide-screens='))?.slice('--guide-screens='.length)
const guide = JSON.parse(await readFile(new URL('../guide/platform-quick-access.json', import.meta.url), 'utf8'))
const order = guide.flatMap(section => {
  assert.equal(section.source, 'web')
  return section.steps.map(([id, title, actions, expect, note, edge]) => {
    assert.ok(title && actions.every(Boolean) && expect && note && edge)
    return [id, actions.length]
  })
})
const steps = order.length
assert.equal(new Set(order.map(([id]) => id)).size, steps)

const search = '[data-runner=search]'
const dialog = 'dialog.rn-command-search[open]'
const query = dialog + ' input'
const row = kind => dialog + ' [data-kind=' + kind + '] .rn-find-open'
const star = name => dialog + ' [data-pin="' + name + '"]'
const tab = '[data-tab=actions]'
const volley = '[data-favorite="Залп"]'
const cancel = '.rn-picker > .rn-line:first-child button.rn-push'
const scout = '[data-target-member=scout]', thrower = '[data-target-member=thrower]'
const confirm = '[data-runner=confirm]'
const pass = '[data-runner=endTurn]'
const piece = '[data-cell="4,4"]'
const note = 'Пост метателя\nВторая цель залпа'
const noteText = '[data-note=text]'

async function frame(page, name, ...targets) {
  const id = 'qs7-' + name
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
    if (!node.contains(hit) || node.disabled) throw Error('Unreachable guide target ' + selector)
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

async function start({ page, click, exchange, see }) {
  await click('[data-story=outpost]')
  await frame(page, 'outpost', '[data-story=outpost]', '[data-operation=practice]')
  const { status } = await exchange('practice', () => click('[data-operation=practice]'))
  assert.ok(status.practice)
  assert.equal(status.view.role, 'player')
  assert.equal(status.view.turns.current, 'ira')
  assert.equal(status.view.entities.ira.fields.силы, 3)
  await see('.rn-hero.rn-turn[data-actor=ira]')
  await page.waitForFunction(() => Array.from(document.querySelectorAll('.rn-hero img')).every(i => i.complete && i.naturalWidth))
  await frame(page, 'open', search)
  await click(search)
  await see(query + ':focus')
}

async function findNote({ page, at, see, key, click, sent }) {
  await at(query).fill('метат')
  await frame(page, 'piece', query, row('figure'))
  await key('Enter')
  await see(piece + ':focus')
  assert.match(await at('.rn-sheet').innerText(), /4, 4.*Метатель/s)
  await at(piece).click({ button: 'right' })
  await see('[data-context-action="Залп"]:enabled')
  await frame(page, 'context', piece, '[data-context-note]')
  await click('[data-context-note]')
  await at(noteText).fill(note)
  await frame(page, 'write', noteText, '[data-note=save]')
  await click('[data-note=save]')
  await at(noteText).waitFor({ state: 'hidden' })
  await key('Control+K')
  await at(query).fill('вторая цель')
  assert.equal(await at('.rn-find-name').textContent(), 'Пост метателя')
  await frame(page, 'note', query, row('note'))
  await click(row('note'))
  await see(noteText + ':focus')
  assert.equal(await at(noteText).inputValue(), note)
  await key('Escape')
  await frame(page, 'back', '[data-runner=returnActor]', search)
  await click('[data-runner=returnActor]')
  await click(search)
  assert.equal(await at('.rn-find-hero').innerText(), 'Действует Ира')
  assert.deepEqual(sent, [])
}

async function favorites({ page, at, see, key, click, sent }) {
  const limits = '.rn-find-row:has([data-pin="Перевязка"]) .rn-find-open:disabled .rn-find-detail'
  const up = '.rn-find-row:has([data-pin="Залп"]) [data-control=up]'
  const favorites = '[data-filter=favorites]'
  const names = () => page.locator('.rn-find-name').allTextContents()
  const order = () => page.locator('.rn-fav-go').evaluateAll(nodes => nodes.map(n => n.dataset.favorite))
  await click('[data-filter=actions]')
  await at(query).fill('перев')
  await at(limits).filter({ hasText: 'недоступно' }).waitFor()
  await frame(page, 'limits', '[data-filter=actions]', query, limits)
  await key('Enter')
  await see(query + ':focus')
  assert.match(await at('.rn-find-count').innerText(), /недоступно/)
  await key('Control+a')
  await key('Backspace')
  assert.deepEqual(await names(), ['Рывок', 'Залп', 'Перевязка'])
  await frame(page, 'pin', star('Рывок'), star('Залп'), favorites)
  await click(star('Рывок'))
  await click(star('Залп'))
  await click(favorites)
  assert.deepEqual(await names(), ['Рывок', 'Залп'])
  await frame(page, 'order', up)
  await click(up)
  assert.deepEqual(await names(), ['Залп', 'Рывок'])
  await key('Escape')
  await see(search + ':focus')
  await click(tab)
  assert.deepEqual(await order(), ['Залп', 'Рывок'])
  const remove = '.rn-actions [data-pin="Рывок"][aria-pressed=true]'
  await frame(page, 'unpin', volley, remove)
  await click(remove)
  assert.deepEqual(await order(), ['Залп'])
  assert.deepEqual(await page.locator('.rn-shortcut').evaluateAll(nodes => nodes.map(n => n.dataset.action)),
    ['Рывок', 'Залп', 'Перевязка'])
  await key('Control+K')
  await at(query).fill('залп')
  assert.deepEqual(await names(), ['Залп', 'Пост метателя'])
  await key('ArrowDown')
  await see('.rn-find-row[data-kind=note][aria-selected=true]')
  await key('ArrowUp')
  await see('.rn-find-row[data-kind=action][aria-selected=true]')
  await frame(page, 'command', query, row('action'))
  await key('Enter')
  await see(scout + ':focus')
  await see(confirm + ':disabled')
  await frame(page, 'cancel', cancel)
  await key('Escape')
  await see(volley)
  assert.match(await at('.rn-action-pool').innerText(), /Силы 3 \/ 3/)
  assert.deepEqual(sent, [])
}

async function play({ page, at, see, key, click, exchange, sent }) {
  async function send(selector, kind, current) {
    const { status, result } = await exchange('dispatch', () => click(selector))
    assert.ok(result.ok && !result.duplicate)
    assert.equal(sent.at(-1).kind, kind)
    assert.equal(status.view.turns.current, current)
    await at('.rn-game[aria-busy=true]').waitFor({ state: 'detached' })
    return status.view
  }
  await frame(page, 'favorite', volley)
  await click(volley)
  await see(scout + ':focus')
  await frame(page, 'targets', scout, thrower)
  await click(scout)
  await click(thrower)
  await see(confirm + ':enabled')
  assert.match(await at('.rn-preview').innerText(), /Силы −2/)
  assert.deepEqual(sent, [])
  await frame(page, 'confirm', '.rn-preview', confirm)
  const { ira, scout: first, thrower: second } = (await send(confirm, 'action', 'ira')).entities
  assert.deepEqual([ira.fields.силы, first.fields.здоровье, second.fields.здоровье], [1, 5, 6])
  assert.deepEqual(sent[0].args, { цели: ['scout', 'thrower'] })
  assert.equal(sent[0].action, 'Залп')
  const forces = '.rn-action-pool > span:last-child'
  assert.equal(await at(forces).innerText(), 'Силы 1 / 3')
  assert.equal(await at(pass).getAttribute('aria-label'), 'Передать ход · Лев')
  await frame(page, 'pass', forces, pass)
  await send(pass, 'endTurn', 'lev')
  await see(pass + '[data-turn=team]')
  assert.equal(await at('.rn-actions .rn-identity h2').innerText(), 'Лев')
  assert.equal(await at('.rn-fav-go').count(), 0)
  await wait(400) // Deliberate second press, after the double-click guard.
  await frame(page, 'other', '.rn-actions .rn-identity h2', pass)
  await send(pass, 'endTeam', 'opposition')
  await see('.rn-hero.rn-turn[data-actor=ira]')
  await click(tab)
  const available = '[data-offer="Перевязка"]:enabled'
  await see(available)
  assert.equal(await at(forces).innerText(), 'Силы 3 / 3')
  await frame(page, 'return', volley, available)
  await click(available)
  await see(confirm + ':enabled')
  assert.match(await at('.rn-preview').innerText(), /Силы −1/)
  await key('Escape')
  await see(volley)
  assert.equal(await at(forces).innerText(), 'Силы 3 / 3')
  assert.deepEqual(sent.map(c => [c.actor, c.kind]), [['ira', 'action'], ['ira', 'endTurn'], ['lev', 'endTeam']])
}

if (output) await mkdir(output)
await withTurnBrowser(async openPage => {
  const server = await serveRunner({ port: 0, returnWindowMs: 200 })
  let tab
  try {
    tab = await openPage(server)
    await tab.page.goto(server.url)
    await start(tab)
    await findNote(tab)
    await favorites(tab)
    await play(tab)
    assert.deepEqual(order, [])
  } finally {
    await tab?.page.context().close()
    await server.close()
  }
})
console.log('Заслон · поиск, заметка, избранное, отмена, залп и возврат хода · ' + steps + ' кадров')
