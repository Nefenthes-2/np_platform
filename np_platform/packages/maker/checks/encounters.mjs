import assert from 'node:assert/strict'
import { example } from '../../../desktop/examples.js'
import { inspect } from '../../../desktop/inspect.js'
import { buildProject } from '../../project/index.js'
import { createSession } from '../../engine/index.js'
import { addBoard } from '../atlas.js'

async function scenario() {
  // Start without either optional key, even if a newer demo includes them.
  const source = await example('outpost')
  const scene = source.campaign.scene
  delete scene.map.presence
  scene.mode = 'free'
  scene.modes.Camp = { flow: 'free' }
  scene.modes.Travel = { flow: 'free', actions: ['Окликнуть', 'Шаг'], movement: ['Шаг'] }
  const actor = source.rules.types.Боец
  actor.fields.сигналы = 3
  actor.actions.Окликнуть = { cost: { сигналы: 1 }, do: ['self.пост.резерв.вышел = true'] }
  actor.actions.Шаг = { params: { x: 'Number', y: 'Number' }, do: ['self.x = x', 'self.y = y'] }
  source.campaign.ui.actions.Шаг = { input: { kind: 'cell', x: 'x', y: 'y' } }
  assert.deepEqual(inspect(source).errors, [])
  return source
}

function play(source, expected, blocked = false, guestAccess = true) {
  const build = buildProject(source)
  const game = createSession(build)
  let requestId = 0
  function request(actor, command) {
    const { sessionId, revision } = game.view(actor)
    return { ...(command.kind !== 'modeAccess' && { actor: 'ira' }), sessionId, revision, requestId: ++requestId, ...command }
  }
  const gm = command => {
    const result = game.dispatch('gm', request('gm', command))
    assert.ok(result.ok, result.message)
  }
  gm({ kind: 'assign', player: 'guest' })
  if (!guestAccess) gm({ kind: 'modeAccess', allowed: false })
  const before = game.save()
  const guest = () => game.view('guest')
  assert.equal(guest().entities.reserve, undefined)
  assert.equal(guest().modes.length, 0)
  assert.equal(game.view('gm').entities.reserve.position, undefined)
  const call = () => request('guest', { kind: 'action', action: 'Окликнуть', args: {} })
  assert.equal(game.check('guest', call()).ok, !blocked)
  assert.deepEqual(game.save(), before)
  const result = game.dispatch('guest', call())
  assert.equal(result.ok, !blocked, result.message)
  if (blocked) {
    assert.deepEqual(game.save(), before)
    return
  }
  assert.equal(guest().revision, before.revision + 1)
  assert.equal(guest().mode.id, expected)
  assert.equal(guest().entities.ira.fields.сигналы, 2)
  assert.deepEqual(guest().entities.reserve.position, { x: 8, y: 3 })
  const saved = game.save()
  assert.equal(saved.journal.at(-1).after, expected === 'Travel' ? undefined : 0)
  const restored = createSession(build)
  restored.restore(saved)
  assert.equal(restored.view('gm').mode.id, expected)
  assert.deepEqual(restored.view('gm').entities.reserve.position, { x: 8, y: 3 })
}

// The shipping data also has a different story. A challenge starts combat
// immediately, but the next guard appears only when the first shield breaks.
function playExpedition(source, action) {
  const game = createSession(buildProject(source))
  let requestId = 0
  const guest = () => game.view('traveller')
  const host = () => game.view('gm')
  function send(command, user = 'traveller') {
    const { sessionId, revision } = game.view(user)
    const result = game.dispatch(user, { actor: 'ira', sessionId, revision, requestId: ++requestId, ...command })
    assert.ok(result.ok, result.message || JSON.stringify(command))
    assert.equal(result.view.revision, revision + 1)
  }
  send({ kind: 'assign', player: 'traveller' }, 'gm')
  for (const action of ['Заговорить', 'Согласие']) send({ kind: 'action', action, args: {} })
  send({ kind: 'route', action: 'Идти', args: { x: 20, y: 47 } })
  assert.equal(guest().mode.id, 'Travel')
  assert.equal(guest().entities.watch, undefined)
  send({ kind: 'action', action, args: { цель: 'sentinel' } })
  assert.equal(guest().mode.id, 'Fight')
  assert.equal(game.save().journal.at(-1).after, source.campaign.scene.modes.Travel.after.findIndex(r => r.action === action))
  assert.equal(host().entities.watch.position, undefined)
  if (action !== 'Вызов') return
  send({ kind: 'route', action: 'Манёвр', args: { x: 22, y: 47 } })
  for (let i = 0; i < 12 && host().entities.sentinel.fields.щит > 0; i++) {
    assert.equal(guest().entities.watch, undefined)
    if (host().entities.ira.fields.силы < 2) send({ kind: 'endTurn' })
    else send({ kind: 'action', action: 'Сбить', args: { цель: 'sentinel' } })
  }
  assert.equal(host().entities.sentinel.fields.щит, 0)
  assert.deepEqual(guest().entities.watch.position, { x: 24, y: 46 })
}

export async function checkEncounters({ page, $, press, field, modal, button, source, tick,
  submit, dirty, load, viewportCheck, exports }) {
  const s = await scenario()
  await page.setViewportSize({ width: 1024, height: 680 })
  await load(s)
  const pick = async id => { await page.getByLabel('Фигура', { exact: true }).selectOption(id); await tick() }
  const cell = pos => $('[data-cell="' + pos + '"]')
  const undo = async () => { await press('undo'); await tick() }
  const redo = async () => { await press('redo'); await tick() }
  const acceptRow = async () => {
    await modal().locator('button[type=submit]').click()
    await page.waitForFunction(() => document.querySelectorAll('dialog[open]').length === 1)
  }
  const modes = async () => { await press('campaign'); await $('[data-campaign="modes"]').click() }
  const edit = () => $('[data-mode="Travel"] .mk-item').click()
  const after = async () => (await source()).campaign.scene.modes.Travel.after
  const fieldSelector = () => field('Поле появления')
  assert.equal(await $('[data-maker=presence]').count(), 0, 'participant')
  await pick('reserve')
  await press('presence')
  await submit()
  assert.equal(await dirty(), false)
  await press('presence')
  await fieldSelector().selectOption('вышел')
  await viewportCheck('outpost-presence')
  await submit()
  assert.deepEqual((await source()).campaign.scene.map.presence, { reserve: 'вышел' })
  assert.equal(await cell('8,3').getAttribute('data-reserve'), '1')
  await button('Переместить').click()
  await cell('2,2').click()
  await tick()
  const stacked = await source()
  assert.deepEqual(inspect(stacked).errors, [])
  assert.equal(await cell('2,2').getAttribute('data-reserve'), '1')
  assert.equal(await $('.mk-conflict').count(), 0)
  await $('[data-tool=select]').click()
  await cell('2,2').click()
  assert.equal(await page.getByLabel('Фигура', { exact: true }).inputValue(), 'ira')
  await cell('2,2').click()
  assert.equal(await page.getByLabel('Фигура', { exact: true }).inputValue(), 'reserve')
  await press('presence')
  await fieldSelector().selectOption('')
  await modal().locator('button[type=submit]').click()
  await modal().locator('[role=alert]').filter({ hasText: 'свободную клетку' }).waitFor()
  await page.keyboard.press('Escape')
  await tick()
  assert.deepEqual(await source(), stacked)
  await viewportCheck('outpost-stacked')
  await button('Снять с карты').click()
  await tick()
  assert.equal((await source()).campaign.scene.map.presence, undefined)
  await press('presence')
  await fieldSelector().selectOption('активен')
  await submit()
  assert.deepEqual((await source()).campaign.scene.map.presence, { reserve: 'активен' })
  assert.equal(await cell('2,2').getAttribute('data-reserve'), '1')
  await undo()
  await undo()
  await undo()
  const prepared = await source()
  assert.deepEqual(prepared.campaign.scene.map.presence, { reserve: 'вышел' })
  assert.deepEqual(prepared.campaign.entities.reserve.fields, s.campaign.entities.reserve.fields)
  await undo()
  assert.deepEqual(await source(), s)
  await redo()
  await modes()
  await edit()
  await button('После действия', modal()).click()
  await press('add-after')
  assert.deepEqual(await field('После действия').locator('option').evaluateAll(nodes => nodes.map(n => n.value)), ['Окликнуть'])
  await field('Режим назначения').selectOption('Camp')
  await acceptRow()
  await press('add-after')
  await field('Режим назначения').selectOption('Fight')
  await field('Условие перехода').selectOption('reserve')
  await field('Поле для перехода').selectOption('активен')
  await viewportCheck('outpost-after-condition')
  await acceptRow()
  assert.match(await $('[data-after="1"]').innerText(), /без условия/i)
  await button('Переход выше', $('[data-after="1"]')).click()
  await viewportCheck('outpost-after-order')
  await submit()
  const rules = [{ action: 'Окликнуть', to: 'Fight', when: { id: 'reserve', field: 'активен' } },
    { action: 'Окликнуть', to: 'Camp' }]
  assert.deepEqual(await after(), rules)
  const configured = await source()
  assert.equal(configured.campaign.scene.modes.Travel.to, undefined)
  assert.deepEqual(inspect(configured).errors, [])
  await undo()
  assert.deepEqual(await source(), prepared)
  await redo()
  await edit()
  await button('После действия', modal()).click()
  await button('Переход ниже', $('[data-after="0"]')).click()
  await button('Убрать переход', $('[data-after="1"]')).click()
  await page.keyboard.press('Escape')
  await tick()
  assert.deepEqual(await after(), rules, 'outer cancel discards order and deletion')
  const n = exports.length
  await press('export')
  await page.waitForFunction(() => document.querySelector('.mk-toast')?.textContent.includes('Экспорт ·'))
  assert.equal(exports.length, n + 1)
  const result = exports.at(-1)
  assert.deepEqual(result, configured)
  play(result, 'Fight')
  play(result, 'Travel', false, false)
  const stopped = structuredClone(result)
  stopped.campaign.scene.modes.Fight.enterWhen = { id: 'reserve', field: 'активен', equals: false }
  play(stopped, 'Travel')
  const fallback = structuredClone(result)
  fallback.campaign.scene.modes.Travel.after.reverse()
  play(fallback, 'Camp')
  const collision = structuredClone(result)
  collision.campaign.entities.reserve.fields = stacked.campaign.entities.reserve.fields
  play(collision, 'Travel', true)
  console.log('Outpost: reserve placement, first matching transition, permissions, atomic preview, replay and collision rollback passed')

  const full = structuredClone(configured)
  full.campaign.scene.modes.Travel.after[0].to = 'turns'
  addBoard(full, inspect(full), { key: 'fort.2', label: 'Второй пост', clone: true, pieces: 'all' })
  const foreign = full.campaign.scene.atlas.boards['fort.2']
  foreign.map.presence.reserve = 'активен'
  foreign.zones = [{ mode: 'Fight', cells: [{ x: 2, y: 2 }] }]
  assert.deepEqual(inspect(full).errors, [])
  await load(full)
  await modes()
  await edit()
  await $('[data-after="0"] .mk-item').click()
  await acceptRow()
  await submit()
  assert.equal(await dirty(), false)
  assert.equal(JSON.stringify(await source()), JSON.stringify(full))
  await press('map')
  await $('[data-maker=board-picker]').selectOption('fort.2')
  await pick('reserve')
  await press('presence')
  await fieldSelector().selectOption('')
  await submit()
  const update = (await source()).campaign.scene
  assert.deepEqual(update.map.presence, { reserve: 'вышел' })
  assert.ok(!Object.hasOwn(update.atlas.boards['fort.2'].map, 'presence'))
  assert.deepEqual(update.atlas.boards['fort.2'].zones, foreign.zones)
  await undo()
  assert.equal(await dirty(), false)
  const broken = structuredClone(full)
  broken.campaign.scene.atlas.boards['fort.2'].map.presence.reserve = 'опасность'
  await load(broken)
  await $('.mk-log-entries .mk-error').first().click()
  assert.equal(await $('[data-maker=board-picker]').inputValue(), 'fort.2')
  await fieldSelector().selectOption('активен')
  await submit()
  assert.deepEqual(await source(), full)
  const invalid = structuredClone(full)
  invalid.campaign.scene.modes.Travel.after[0].action = 'Шаг'
  await load(invalid)
  await $('.mk-log-entries .mk-error').first().click()
  await $('[data-after="0"] .mk-item').click()
  await field('После действия').selectOption('Окликнуть')
  await acceptRow()
  await submit()
  assert.deepEqual(await source(), full)
  console.log('Outpost: aliases, inherited computed presence, second board, zones and diagnostic repair passed')

  const expedition = await example('expedition')
  await load(expedition)
  await pick('watch')
  await press('presence')
  assert.equal(await fieldSelector().inputValue(), 'вышел')
  await submit()
  await modes()
  await edit()
  for (const index of [0, 1]) {
    await $('[data-after="' + index + '"] .mk-item').click()
    assert.equal(await field('Поле для перехода').inputValue(), 'тревога')
    await acceptRow()
  }
  await submit()
  assert.equal(await dirty(), false)
  const preserved = await source()
  assert.equal(JSON.stringify(preserved), JSON.stringify(expedition))
  assert.equal(buildProject(preserved).id, buildProject(expedition).id)
  for (const action of ['Окликнуть', 'Вызов']) playExpedition(preserved, action)
  console.log('Expedition: preserved presence and both after rules, guest challenge and reserve after shield break passed')
}
