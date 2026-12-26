import assert from 'node:assert/strict'
import { buildProject } from '../../project/index.js'
import { createSession } from '../../engine/index.js'
import { upcoming } from '../timers.js'

function scenario(base) {
  const s = structuredClone(base)
  const tech = s.rules.types.Техник
  tech.fields.сигнал = 0
  tech.triggers.Прилив = { event: 'прилив', do: ['self.сигнал = self.сигнал + 1'] }
  tech.triggers.Маяк = { event: 'маяк', do: ['self.сигнал = self.сигнал * 10'] }
  s.campaign.entities.lev.fields.подготовка = 4
  return s
}

function play(source, order, signal) {
  const game = createSession(buildProject(source))
  const { sessionId, revision, turns } = game.view('gm')
  assert.deepEqual(turns.order, order)
  const result = game.dispatch('gm', { kind: 'time', amount: 4, sessionId, revision, requestId: 1 })
  assert.equal(result.ok, true, result.message)
  assert.equal(game.view('gm').entities.ira.fields.сигнал, signal)
}

export async function checkTiming({ page, $, press, field, modal, button, source, tick,
  submit, dirty, load, viewportCheck, library, exports }) {
  const base = scenario(library)
  await load(base)
  await page.setViewportSize({ width: 1024, height: 680 })
  await press('campaign')
  const tab = key => $('[data-campaign="' + key + '"]').click()
  const editMode = () => $('[data-mode="Fight"] .mk-item').click()
  const editTimer = i => $('[data-timer="' + i + '"] .mk-item').click()
  const undo = async () => { await press('undo'); await tick() }
  await tab('timers')
  await tab('modes')
  await editMode()
  await submit()
  assert.deepEqual(await source(), base)
  assert.equal(await dirty(), false)
  await editMode()
  await button('Состав', modal()).click()
  await field('Инициатива').selectOption('лимит')
  await viewportCheck('initiative')
  await submit()
  assert.deepEqual((await source()).campaign.scene.modes.Fight.initiative, { field: 'лимит' })
  await tab('timers')
  await press('add-timer')
  await field('Получатель события').selectOption('ira')
  await field('Событие таймера').selectOption('прилив')
  await field('Интервал').fill('2')
  await field('Режимы таймера').selectOption('only')
  await modal().locator('button[type=submit]').click()
  await modal().locator('[role=alert]').filter({ hasText: 'Выберите режимы' }).waitFor()
  await modal().locator('[data-list="timerModes"] input[value="Fight"]').check()
  await viewportCheck('timer-setup')
  await submit()
  await press('add-timer')
  await field('Получатель события').selectOption('ira')
  await field('Событие таймера').selectOption('маяк')
  await field('Интервал').fill('4')
  await submit()
  await viewportCheck('timers')
  const first = await source()
  assert.deepEqual(first.campaign.scene.timers, [
    { id: 'ira', event: 'прилив', every: 2, modes: ['Fight'] },
    { id: 'ira', event: 'маяк', every: 4 },
  ])
  assert.deepEqual(upcoming(first.campaign.scene, 'turns', 3),
    [{ time: 2, index: 0 }, { time: 4, index: 0 }, { time: 4, index: 1 }])
  await button('Таймер выше', $('[data-timer="1"]')).click()
  await tick()
  const reordered = await source()
  play(first, ['lev', 'ira'], 20)
  play(reordered, ['lev', 'ira'], 11)
  await editTimer(1)
  await field('Интервал').fill('3')
  await submit()
  assert.equal((await source()).campaign.scene.timers[1].every, 3)
  await undo()
  await button('Удалить таймер', $('[data-timer="1"]')).click()
  await submit()
  assert.equal((await source()).campaign.scene.timers.length, 1)
  await undo()
  assert.deepEqual(await source(), reordered)
  await tab('modes')
  await editMode()
  await field('Порядок инициативы').selectOption('asc')
  await submit()
  await press('export')
  await page.waitForFunction(() => document.querySelector('.mk-toast')?.textContent.includes('timing.npprj'))
  const saved = exports.at(-1)
  assert.deepEqual(saved, await source())
  assert.equal(saved.campaign.scene.modes.Fight.initiative.descending, false)
  play(saved, ['ira', 'lev'], 11)

  const legacy = structuredClone(first)
  legacy.campaign.scene.timers[0].modes = ['turns']
  legacy.campaign.scene.modes.Fight.initiative.descending = true
  await load(legacy)
  await press('campaign')
  await tab('timers')
  await editTimer(0)
  await submit()
  await tab('modes')
  await editMode()
  await submit()
  assert.deepEqual(await source(), legacy)
  const broken = structuredClone(legacy)
  broken.campaign.scene.timers[0].event = 'удалено'
  await load(broken)
  await $('.mk-log .mk-error').first().click()
  await field('Событие таймера').selectOption('прилив')
  await submit()
  assert.deepEqual(await source(), legacy)
  console.log('Timers, chronological ties, calculated initiative, both directions, export, aliases and repair passed')
}
