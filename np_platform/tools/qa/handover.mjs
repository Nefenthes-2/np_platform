// node --preserve-symlinks tools/qa/handover.mjs [--guide-screens=<new directory>]
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { withTurnBrowser } from '../../packages/runner/qa/turn-feedback.mjs'
import { serveRunner } from './web-target.mjs'

const output = process.argv.find(arg => arg.startsWith('--guide-screens='))?.slice('--guide-screens='.length)
const guide = JSON.parse(await readFile(new URL('../guide/platform-handover.json', import.meta.url), 'utf8'))
const order = guide.flatMap(section => section.steps.map(([id, , actions]) => [id, actions.length]))
const hand = '[data-runner=endTurn]', team = '[data-runner=endTeam]'
const consent = '[data-runner=confirmTeam]'
const cancel = '.rn-dialog-body button:has(+ [data-runner=confirmTeam])'
const cue = '.rn-turn-cue:not([hidden])'
const log = cue + ' .rn-cue-actions button:first-child'
const result = '.rn-log-row.rn-turn-highlight[aria-current=true]'
const actor = id => '.rn-hero.rn-turn[data-actor=' + id + ']'

// Require an actual hit on clickable targets. The countdown and damage
// summary deliberately let pointer events reach the map under the notice.
async function frame(page, name, ...targets) {
  const id = 'tu60-' + name
  assert.deepEqual(order.shift(), [id, targets.length], id)
  assert.ok(targets.length > 0 && targets.length <= 3)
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
    const notice = node.closest('.rn-turn-copy') && getComputedStyle(node).pointerEvents === 'none'
    if (node.disabled || (!notice && !node.contains(hit)) || (notice && hit?.closest('.rn-overlay')))
      throw Error('Unreachable guide target ' + selector)
    return r.toJSON()
  }), targets)
  for (const box of boxes) {
    assert.ok(box.width > 0 && box.height > 0 && box.left >= 0 && box.top >= 0 &&
      box.right <= 1366 && box.bottom <= 768, id)
  }
  assert.equal(await page.locator('input[type=password]:visible, .rn-invite:visible, #transport[open], #np-note:not([hidden]):not([data-info])').count(), 0)
  assert.doesNotMatch(await page.locator('body').innerText(), /127\.0\.0\.1|localhost:|file:\/\/|[a-z]:[\\/]|[?]join=|#owner=/i)
  if (!output) return
  const png = await page.screenshot()
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1366, 768])
  await writeFile(join(output, id + '.png'), png, { flag: 'wx' })
  await writeFile(join(output, id + '.json'), JSON.stringify(boxes), { flag: 'wx' })
}

async function start(openPage, story, exercise) {
  const server = await serveRunner({ port: 0, returnWindowMs: 200 })
  let tab
  try {
    tab = await openPage(server)
    const { page, see, click, exchange } = tab
    const training = story === 'outpost'
    const card = '[data-story=' + story + ']'
    const operation = training ? '[data-operation=practice]' : '[data-operation=play]'
    await page.goto(server.url)
    await click(card)
    await frame(page, story, card, operation)
    const { status } = await exchange(training ? 'practice' : 'example', () => click(operation))
    assert.equal(status.view.role, training ? 'player' : 'gm')
    assert.equal(!!status.practice, training)
    assert.equal(status.view.turns.current, 'ira')
    await see(actor('ira'))
    await see(team + ':enabled')
    await page.waitForFunction(() => Array.from(document.querySelectorAll('.rn-hero img')).every(i => i.complete && i.naturalWidth))
    await exercise(tab)
  } finally {
    await tab?.page.context().close()
    await server.close()
  }
}

async function send(tab, button, kind, current) {
  const { result, status } = await tab.exchange('dispatch', () => tab.click(button))
  assert.ok(result.ok && !result.duplicate)
  assert.equal(tab.sent.at(-1).kind, kind)
  assert.equal(status.view.turns.current, current)
  await tab.see(actor(current))
  return status.view
}

async function outpost(tab) {
  const { page, at, see, click, sent } = tab
  assert.equal(await at(hand).getAttribute('aria-label'), 'Передать ход · Лев')
  await frame(page, 'pass', hand)
  await send(tab, hand, 'endTurn', 'lev')
  await see(hand + '[data-turn=team]')
  assert.equal(await at(team).count(), 0)
  await wait(400) // Allow a deliberate second press after the double-click guard.
  await frame(page, 'ready', hand)
  await send(tab, hand, 'endTeam', 'opposition')
  await see(cue + '[data-phase=waiting]')
  await frame(page, 'wait', cue + ' .rn-wait-count', '.rn-handover .rn-waiting')
  await see(cue + '[data-phase=mine]')
  assert.match(await at(cue + ' .rn-cue-heading').innerText(), /Ира.*Раунд 2/s)
  assert.match(await at(cue + ' .rn-turn-line').innerText(), /Лев.*14 → 8.*Рана/)
  assert.equal(await at(cue).locator('.rn-turn-event').count(), 2)
  await frame(page, 'damage', cue + ' .rn-turn-line', log)
  await click(log)
  await see(result + ':focus')
  assert.equal(await at(result + ' .rn-turn-tag').innerText(), 'Ответ противника')
  assert.match(await at(result).innerText(), /Разведчик.*урон 3.*Метатель.*урон 3.*Ира.*Раунд 2/s)
  await frame(page, 'journal', result + ' .rn-turn-tag', result + ' .rn-turn-next')
  assert.deepEqual(sent.map(cmd => cmd.actor), ['ira', 'lev'])
  console.log('Заслон · ожидание, два удара, рана и запись ответа')
}

async function relay(tab) {
  const { page, at, see, click, sent } = tab
  const prompt = '.rn-dialog-body:has([data-runner=confirmTeam]) .rn-note:first-child'
  assert.equal(await at(hand).getAttribute('aria-label'), 'Передать ход · Лев')
  await frame(page, 'west', team)
  await click(team)
  await see(consent)
  assert.match(await at(prompt).innerText(), /Лев/)
  await frame(page, 'cancel', prompt, cancel)
  await click(cancel)
  await at(consent).waitFor({ state: 'hidden' })
  await see(actor('ira'))
  assert.deepEqual(sent, [])

  await frame(page, 'lev', hand)
  await send(tab, hand, 'endTurn', 'lev')
  await see(hand + '[data-turn=team]')
  const walk = '[data-action=Шаг]', road = '[data-cell="2,5"]'
  const step = '[data-runner=confirm]:enabled'
  await frame(page, 'walk', walk, road)
  await click(walk)
  await click(road)
  await see(step)
  assert.match(await at('.rn-preview').innerText(), /\(2, 5\).*Силы −1/)
  assert.equal(await at(step).innerText(), 'Сделать шаг')
  await frame(page, 'step', step)
  const moved = await send(tab, step, 'action', 'lev')
  assert.deepEqual(moved.entities.lev.position, { x: 2, y: 5 })
  assert.equal(moved.entities.lev.fields.силы, 2)
  await see(hand + ':enabled')
  await frame(page, 'east', hand)
  const next = await send(tab, hand, 'endTeam', 'nina')
  assert.equal(next.turns.team.label, 'Восток')
  assert.equal(await at(hand).getAttribute('aria-label'), 'Передать ход · Борис')
  await wait(400)
  await frame(page, 'skip', team)
  await click(team)
  await see(consent)
  assert.match(await at(prompt).innerText(), /Борис/)
  await frame(page, 'agree', prompt, consent)
  const round = await send(tab, consent, 'endTeam', 'ira')
  assert.equal(round.turns.round, 2)
  assert.equal(round.turns.team.label, 'Запад')
  assert.deepEqual(sent.map(c => [c.kind, c.actor]),
    [['endTurn', 'ira'], ['action', 'lev'], ['endTeam', 'lev'], ['endTeam', 'nina']])

  await see(log)
  await frame(page, 'back', log)
  await click(log)
  await see(result + ':focus')
  const move = '.rn-log-row[data-revision="' + moved.revision + '"]'
  assert.match(await at(move).innerText(), /Лев.*Идти.*Силы 3 → 2/s)
  assert.match(await at(result).innerText(), /Нина.*Ира.*Раунд 2/s)
  await frame(page, 'compare', move + ' .rn-log-title', result + ' .rn-turn-next')
  console.log('Два дозора · отмена, передача Льву, шаг, конец стороны и пропуск Бориса')
}

if (output) await mkdir(output)
await withTurnBrowser(async openPage => {
  await start(openPage, 'outpost', outpost)
  await start(openPage, 'relay', relay)
  assert.deepEqual(order, [])
})
