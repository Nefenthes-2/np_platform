import assert from 'node:assert/strict'
import { example } from '../../../desktop/examples.js'
import { inspect, parse } from '../../../desktop/inspect.js'
import { createSession } from '../../engine/index.js'
import { buildProject, decodeSave, encodeSave } from '../../project/index.js'
import { composeVolley, effectControls } from './effect-blocks.mjs'

// A test in Maker does not run the scene. Check the exported archive in a game,
// including hidden journal data, rejected requests and a reloaded session.
function play(source) {
  const build = buildProject(source)
  for (const [цели, hp] of [[['scout'], [3, 9]], [['thrower', 'scout'], [5, 6]]]) {
    const table = createSession(build, { seed: 1 })
    const send = (user, requestId, command) => {
      const { sessionId, revision } = table.view(user)
      return table.dispatch(user, { sessionId, revision, requestId, ...command })
    }
    const assign = send('gm', 1, { kind: 'assign', player: 'guest', actor: 'ira' })
    assert.ok(assign.ok, assign.message)
    const skill = table.view('guest').entities.ira.actions.find(item => item.name === 'Залп')
    assert.deepEqual(skill.groupParams, ['цели'])
    const volley = (id, цели) => send('guest', id, { kind: 'action', actor: 'ira', action: 'Залп', args: { цели } })
    const before = table.save()
    assert.equal(volley(2, []).ok, false)
    assert.equal(volley(3, ['scout', 'reserve']).ok, false)
    assert.deepEqual(table.save(), before)
    const answer = volley(4, цели)
    assert.ok(answer.ok, answer.message)
    const state = decodeSave(encodeSave(build, table.save()), build)
    const view = createSession(build, { state }).view('gm')
    assert.deepEqual(['scout', 'thrower'].map(id => view.entities[id].fields.здоровье), hp)
    assert.equal(view.entities.ira.fields.силы, 1)
    const hits = view.journal.at(-1).receipts.flatMap(r => r.changes ?? []).filter(w => w.field === 'здоровье')
    assert.deepEqual(hits.map(w => w.id), цели)
  }
}

export async function checkVolley({ page, $, press, field, modal, button, source, tick,
  submit, dirty, load, viewportCheck, exports }) {
  const size = page.viewportSize()
  await page.setViewportSize({ width: 1024, height: 680 })
  const original = await example('outpost')
  const template = original.rules.types.Стрелок.actions.Залп
  const open = async project => {
    await load(project)
    await press('rules')
    await tick()
    await $('[data-type="Стрелок"]').click()
  }
  const click = label => button(label, modal()).click()
  const { escape, op, pick, number, fx, acceptFormula, apply } = effectControls(page, modal)
  const branch = id => modal().locator('[data-formula-path="' + id + '"]').click()
  await open(original)
  await $('[data-action="Залп"] .mk-item').click()
  assert.equal(await field('Выбор в партии').inputValue(), 'group')
  assert.equal(await field('Тип цели').inputValue(), 'Противник')
  await click('Собрать условие')
  await modal().locator('[data-formula-preview]').waitFor()
  await acceptFormula()
  await click('Изменить шаги')
  await modal().locator('[data-effect=kind]:enabled').waitFor()
  await apply()
  await submit()
  assert.deepEqual(await source(), original)
  assert.equal(await dirty(), false)

  // An author may allow an omitted list (use the default squad), but refuse
  // an explicitly empty one. Inspecting the form must preserve the '?'.
  const optional = structuredClone(original)
  optional.rules.types.Стрелок.actions.Сводка = {
    params: { выбор: 'Set<Противник>?' }, when: 'выбор == null || count(выбор) > 0',
    do: ["log(выбор == null ? 'По умолчанию' : 'Выбрано вручную')"],
  }
  await open(optional)
  await $('[data-action="Сводка"] .mk-item').click()
  await field('Тип цели').selectOption('Боец')
  assert.equal(await field('Тип параметра').inputValue(), 'Set<Боец>?')
  await field('Тип цели').selectOption('Противник')
  await click('Проверить действие')
  const noValue = field('Нет значения')
  await noValue.waitFor()
  assert.ok(await noValue.isChecked())
  const trySummary = async (label) => {
    await modal().locator('button[type=submit]').click()
    await modal().locator('.mk-trial-output').getByText(label, { exact: true }).waitFor()
  }
  await trySummary('По умолчанию')
  await noValue.uncheck()
  await trySummary('Действие не выполнено')
  await modal().getByLabel(/Разведчик/).check()
  await trySummary('Выбрано вручную')
  await noValue.check()
  assert.ok(!await modal().getByLabel(/Разведчик/).isChecked())
  await escape()
  await submit()
  assert.deepEqual(await source(), optional)

  const empty = structuredClone(original)
  delete empty.rules.types.Стрелок.actions.Залп
  delete empty.campaign.ui.actions.Залп
  assert.deepEqual(inspect(empty).errors, [])
  await open(empty)
  await button('Действие').first().click()
  await field('Имя в правилах').fill('Залп')
  await field('Значок').selectOption('bow')
  await field('Выбор в партии').selectOption('group')
  await field('Тип цели').selectOption('Противник')
  assert.equal(await field('Параметр цели').inputValue(), 'цели')
  await viewportCheck('volley-group')
  await click('Изменить поле')
  assert.equal(await field('Поле').locator('option[value^="цели."]').count(), 0)
  await modal().getByText(/Для изменения отдельных целей/).waitFor()
  await escape()

  await click('Собрать условие')
  for (const id of ['root', '0', '0.0']) await op(id, 'logic', 'and')
  await pick('0.0.0', 'self.живойХод')
  for (const [id, symbol, n] of [['0.0.1', '>=', 1], ['0.1', '<=', 2]]) {
    await op(id, 'logic', symbol)
    await op(id + '.0', 'collections', 'count')
    await fx('collection-source').selectOption('цели')
    await number(id + '.1', n)
  }
  await op('1', 'collections', 'all')
  await fx('collection-source').selectOption('цели')
  await fx('lambda-name').fill('враг')
  await op('1.1.1', 'project', 'call:вПрицеле')
  await pick('1.1.1.0', 'self')
  await pick('1.1.1.1', 'враг')
  await branch('1')
  await modal().locator('[data-formula-preview]').filter({ hasText: /вПрицеле/ }).waitFor()
  await viewportCheck('volley-condition')
  await acceptFormula()
  await click('Добавить · Стоимость')
  await field('Поле ресурса').fill('силы')
  await click('Формула · Цена или формула')
  await number('root', 2)
  await acceptFormula()
  await click('Изменить шаги')
  await composeVolley({ page, modal, shot: viewportCheck })
  await click('Проверить действие')
  const trial = () => modal().locator('.mk-trial-output')
  await trial().waitFor({ state: 'attached' })
  const checkTrial = async ok => {
    await modal().locator('button[type=submit]').click()
    await trial().getByText(ok ? 'Действие выполнено' : 'Действие не выполнено', { exact: true }).waitFor()
    return trial().innerText()
  }
  await checkTrial(false)
  await modal().getByLabel(/Метатель/).check()
  assert.match(await checkTrial(true), /Метатель.*урон 5/)
  await modal().getByLabel(/Разведчик/).check()
  assert.match(await checkTrial(true), /Метатель.*урон 3[\s\S]*Разведчик.*урон 3/)
  await modal().locator('.mk-trial-details > summary').click()
  assert.deepEqual(await modal().locator('[data-trial-group="writes"] [data-trial-field="здоровье"]')
    .evaluateAll(rows => rows.map(row => row.dataset.trialEntity)), ['thrower', 'scout'])
  await viewportCheck('volley-trial')
  await escape()
  assert.deepEqual(await source(), empty)
  await submit()

  const result = await source()
  assert.deepEqual(inspect(result).errors, [])
  const action = result.rules.types.Стрелок.actions.Залп
  assert.deepEqual(action.params, template.params)
  // The number picker can emit a literal expression where the hand-written
  // campaign uses a JSON number. Both must compile to the same numeric cost.
  assert.deepEqual(Object.keys(action.cost), ['силы'])
  assert.deepEqual(parse('expression', action.cost.силы), parse('expression', template.cost.силы))
  assert.deepEqual(parse('predicate', action.when), parse('predicate', template.when))
  assert.deepEqual(parse('effect', action.do), parse('effect', template.do))
  assert.equal(result.campaign.ui.actions.Залп.input, undefined)
  await press('undo')
  await tick()
  assert.deepEqual(await source(), empty)
  await press('redo')
  await tick()
  assert.deepEqual(await source(), result)
  await press('export')
  await page.waitForFunction(() => document.querySelector('.mk-toast')?.textContent.includes('volley.npprj'))
  assert.deepEqual(exports.at(-1), result)
  play(exports.at(-1))
  await page.setViewportSize(size)
  console.log('Заслон · Залп через формы Maker, пробу, экспорт, партию игрока и сохранение OK')
}
