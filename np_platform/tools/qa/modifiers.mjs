// node --preserve-symlinks tools/qa/modifiers.mjs [--guide-screens=<new directory>]
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { modifierProject } from '../../packages/engine/qa/modifiers.js'
import { encodeProject } from '../../packages/project/index.js'
import { withTurnBrowser } from '../../packages/runner/qa/turn-feedback.mjs'
import { frame, tool } from '../../packages/runner/qa/map-table.mjs'
import { arrows } from '../guide/geometry.mjs'
import { lesson } from './guide-shots.mjs'
import { serveRunner } from './web-target.mjs'

const output = process.argv.find(arg => arg.startsWith('--guide-screens='))?.slice('--guide-screens='.length)
const guide = await lesson('modifiers', 'mo7')
const field = name => '.rn-gm-check [name="' + name + '"]'
const mod = key => '[data-modifier="' + key + '"]'
const tune = '[data-action="Настроить"]'
const log = id => '.rn-log:visible .rn-log-row[data-revision="' + id + '"]'
const help = 'Помощь дежурного', reason = 'Помехи на линии'
const math = '6 − 1 = 5'

// Check the same rectangles the book will use. A dry run still checks pointer
// hits and arrow placement, without creating any files.
async function shot({ page, at }, name, ...selectors) {
  const id = 'mo7-' + name
  const targets = selectors.map(at)
  await page.mouse.move(2, 1)
  await at('.rn-moving').waitFor({ state: 'hidden' })
  await frame(page)
  await guide.shot(page, name, ...targets)
  const boxes = output
    ? JSON.parse(await readFile(join(output, id + '.json'), 'utf8'))
    : await Promise.all(targets.map(target => target.boundingBox()))
  assert.equal(boxes.length, targets.length, id)
  for (const [i, { x, y, width, height }] of boxes.entries()) {
    assert.ok(x >= 0 && y >= 0 && width > 0 && height > 0 && x + width <= 1366 && y + height <= 768, id)
    assert.ok(await targets[i].evaluate(node => {
      const r = node.getBoundingClientRect()
      return !node.disabled && node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
    }), id + ' target ' + (i + 1))
  }
  const plan = arrows(1366, 768, boxes.map(({ x, y, width, height }) => [x, y, width, height]))
  assert.deepEqual(plan.map(p => p.no), targets.map((_, i) => i + 1), id)
}

async function start(tab, url) {
  const { page, at, see, exchange } = tab
  await page.goto(url)
  await see('body[data-ready=true]')
  const local = '[data-operation=local]'
  await shot(tab, 'open', local)
  const [dialog] = await Promise.all([page.waitForEvent('filechooser'), at(local).click()])
  const { status, error } = await exchange('npprj', () => dialog.setFiles({
    name: 'Проба связи.npprj', mimeType: 'application/octet-stream',
    buffer: encodeProject(modifierProject('square')),
  }))
  assert.equal(status?.view.role, 'gm', error)
  assert.equal(status.connection, 'local')
  assert.equal(status.view.revision, 0)
  assert.equal(status.view.entities.vera.fields.навык, 6)
  assert.equal(status.view.entities.vera.fields.силы, 30)
  await see(tool('dice'))
}

async function manual(tab) {
  const { page, at, click, key, see, exchange, sent } = tab
  const chats = []
  page.on('request', request => {
    if (request.url().endsWith('/api/sendChat')) chats.push(request.postDataJSON())
  })
  await shot(tab, 'dice', tool('dice'))
  await click(tool('dice'))
  await shot(tab, 'manual', tool('referee'))
  await click(tool('referee'))
  await shot(tab, 'choose', field('actor'), field('field'), field('offset'))
  await at(field('actor')).selectOption('vera')
  await at(field('field')).selectOption('навык')
  assert.equal(await at(field('field') + ' option:checked').textContent(), 'Точность · 6')
  await at(field('offset')).fill('2')
  await at(field('modifierReason')).fill(help)
  await at(field('limit')).fill('12')
  assert.equal(await at('.rn-check-preview').innerText(), '6 + d20 + 2 ≥ 12 · закрытый бросок')
  await shot(tab, 'roll', field('modifierReason'), field('limit'), tool('checkRoll'))
  const { result, status } = await exchange('sendChat', () => click(tool('checkRoll')))
  const die = result.roll.total
  assert.ok(Number.isInteger(die) && die >= 1 && die <= 20)
  const resultBox = tool('checkResult')
  await see(resultBox)
  const outcome = resultBox + ' .rn-check-outcome'
  const text = await at(outcome).innerText()
  assert.ok(text.includes(help) && text.includes('6 + ' + die + ' (' + result.roll.formula + ') + 2 = ' + (die + 8)))
  assert.ok(text.includes(die >= 4 ? 'Успех' : 'Неудача'))
  const publication = resultBox + ' .rn-note'
  assert.match(await at(publication).innerText(), /В общий чат попадёт только «Проверка ведущего/)
  assert.doesNotMatch(await at(publication).innerText(), /Вера|Точность|дежурного/)
  assert.equal(await at(field('offset')).inputValue(), '0')
  assert.equal(await at(field('modifierReason')).inputValue(), '')
  assert.equal(status.view.revision, 0)
  assert.deepEqual(chats, [{ kind: 'gmRoll', formula: 'd20' }])
  assert.deepEqual(sent, [])
  await shot(tab, 'private', outcome, publication)
  await key('Escape')
  await at(resultBox).waitFor({ state: 'hidden' })
}

async function change({ page, click, exchange }, selector) {
  const { result, status } = await exchange('dispatch', () => click(selector))
  assert.ok(result.ok && !result.duplicate, result.message)
  await page.locator('.rn-game[aria-busy=true]').waitFor({ state: 'detached' })
  return status.view
}

async function assign(tab) {
  const { page, at, click, see } = tab
  // Both entry points show the same sheet. Mark the labelled control, not the small icon.
  const details = tool('details') + ':has-text("Лист и правка")'
  await shot(tab, 'sheet', details)
  await click(details)
  await at(mod('open')).scrollIntoViewIfNeeded()
  await shot(tab, 'setup', mod('open'))
  await click(mod('open'))
  await see(mod('action'))
  assert.equal(await at(mod('action')).inputValue(), 'Настроить')
  assert.equal(await at(mod('action') + ' option:checked').textContent(), 'Настроить антенну')
  assert.equal(await at(mod('visibility')).inputValue(), 'gm')
  const minusOne = '.rn-modifier-values button:has-text("−1")'
  await shot(tab, 'value', mod('action'), minusOne, mod('reason'))
  await click(minusOne)
  await at(mod('reason')).fill(reason)
  await at(mod('visibility')).selectOption('owner')
  assert.equal(await at(mod('visibility') + ' option:checked').textContent(), 'Ведущему и владельцу')
  assert.equal(await at(mod('preview')).innerText(), 'Точность · ' + math)
  await shot(tab, 'access', mod('preview'), mod('visibility'), mod('save'))
  const view = await change(tab, mod('save'))
  assert.equal(view.revision, 1)
  const vera = view.entities.vera
  const pending = vera.actions.find(a => a.name === 'Настроить').modifier
  assert.equal(pending.visibility, 'owner')
  assert.equal(pending.reason, reason)
  assert.equal(pending.total, 5)
  assert.equal(vera.fields.навык, 6)
  assert.equal(vera.fields.отчёты, 0)
  await page.locator('.rn-modifier-form').waitFor({ state: 'hidden' })
}

// The dice are real. Compare each signal with its own roll, even when the
// two signals happen to be equal and the second field delta is absent.
async function tuneOnce(tab, first) {
  const { at, click, key, see, sent } = tab
  assert.match(await at(tune).innerText(), /Настроить\s+антенну/)
  if (first) await shot(tab, 'action', tune)
  await click(tune)
  await see(tool('confirm') + ':enabled')
  const preview = '.rn-preview:visible'
  const text = await at(preview).innerText()
  assert.match(text, /силы\s*−2/)
  assert.equal(text.includes(math), first)
  assert.equal(text.includes(reason), first)
  assert.equal(sent.length, first ? 1 : 2)
  if (first) await shot(tab, 'apply', preview, tool('confirm'))
  else await shot(tab, 'again', preview, tool('confirm'), tool('journal'))
  const view = await change(tab, tool('confirm'))
  const vera = view.entities.vera
  const last = view.journal.at(-1)
  assert.equal(view.journal.length, first ? 2 : 3)
  assert.equal(last.command.action, 'Настроить')
  assert.equal(view.revision, first ? 2 : 3)
  assert.equal(last.kind, 'action')
  assert.equal(last.modifier?.total, first ? 5 : undefined)
  assert.equal(vera.actions.find(a => a.name === 'Настроить').modifier.by, 0)
  assert.equal(vera.fields.навык, 6)
  assert.equal(vera.fields.силы, first ? 28 : 26)
  assert.equal(vera.fields.отчёты, first ? 1 : 2)
  const rolls = last.receipts.flatMap(receipt => receipt.rolls)
  assert.equal(rolls.length, 1)
  assert.ok(Number.isInteger(rolls[0].total) && rolls[0].total >= 1 && rolls[0].total <= 6)
  assert.equal(vera.fields.сигнал, rolls[0].total + (first ? 5 : 6))

  if (first) await shot(tab, 'journal', tool('journal'))
  await click(tool('journal'))
  await see(log(view.revision))
  const row = await at(log(view.revision)).innerText()
  assert.equal(row.includes(math), first)
  assert.equal(row.includes(reason), first)
  assert.ok(row.includes('Бросок · ' + rolls[0].total))
  assert.ok(row.includes(first ? '30 → 28' : '28 → 26'))
  assert.ok(row.includes(first ? '0 → 1' : '1 → 2'))
  if (first) assert.ok(row.includes('сигнал 0 → ' + vera.fields.сигнал))
  if (first) {
    assert.ok((await at(log(1)).innerText()).includes('поправка −1 · ' + reason))
    await shot(tab, 'record', log(1), log(2))
    await key('Escape')
    await at(log(2)).waitFor({ state: 'hidden' })
    await shot(tab, 'repeat', tune)
  } else {
    assert.ok((await at(log(2)).innerText()).includes(math))
    await shot(tab, 'compare', log(3), log(2))
  }
}

await withTurnBrowser(async openPage => {
  const server = await serveRunner({ port: 0, desktopPort: -1 })
  let tab
  try {
    tab = await openPage(server)
    await start(tab, server.url)
    await manual(tab)
    await assign(tab)
    await tuneOnce(tab, true)
    await tuneOnce(tab, false)
    assert.deepEqual(tab.sent.map(c => c.kind), ['modifier', 'action', 'action'])
    guide.done()
    console.log('Проба связи · ручной бросок, видимость и одна поправка на две настройки · метки проверены')
  } finally {
    await tab?.page.context().close()
    await server.close()
  }
})
