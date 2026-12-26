// From packages/maker on a source checkout: node --preserve-symlinks checks/formula-editor.mjs
// PLAYWRIGHT_PATH and BROWSER_PATH can point to an existing local installation.
import assert from 'node:assert/strict'
import { inspect, parse } from '../../../desktop/inspect.js'
import { compileProject } from '../../../script.js'
import { formulaPage } from './formula-fixture.mjs'
import { buildProject } from '../../project/index.js'
import { newProject } from '../model.js'

function formulaProject() {
  const doc = newProject('Школа дозора')
  doc.rules.enums = { Время: ['Утро', 'Вечер'], Режим: ['Свободен', 'Занят'] }
  doc.rules.types.Боец = {
    fields: { сила: 3, силы: 4, здоровье: 10, готов: true, имя: 'Лис', долг: { type: 'Number?', default: null },
      режим: { type: 'Режим', default: 'Занят' } },
    relations: { напарник: 'Боец?' },
    actions: { Удар: { params: { цель: 'Боец' }, do: ['цель.здоровье -= self.сила'] } },
  }
  doc.rules.functions = {
    удвоить: { params: { число: 'Number' }, calc: 'число * 2' },
    естьСилы: { params: { кто: 'Боец', сколько: 'Number' }, when: 'кто.силы >= сколько' },
  }
  doc.campaign.entities = { лис: { type: 'Боец' }, ива: { type: 'Боец' } }
  doc.campaign.scene.participants = ['лис', 'ива']
  return doc
}

const source = formulaProject()
const long = 'максимальноДлинноеИмя'.repeat(7)
source.rules.types.Боец.fields[long] = 123
source.rules.functions[long] = { params: { [long]: 'Number' }, calc: long }
const { inspection, browser, page, errors, $, modal, control, press, op, branch, field, calls, ready, close, escape,
  open, apply, number, pick, screenshot, layout } =
  await formulaPage(source, 'Боец', { цель: 'Боец', множитель: 'Number' })

try {

  await open(undefined, 'expression', { expected: 'Number' })
  await layout('formula-blank')
  await op('+')
  await number(10)
  await page.keyboard.press('Enter')
  await op('*')
  await pick('self.сила')
  await number(2)
  await modal.locator('[data-formula-preview]').filter({ hasText: '10 + self.сила * 2' }).waitFor()
  await layout('formula-math')
  const damage = await apply()
  assert.equal(damage, '10 + self.сила * 2')

  await open(undefined, 'predicate')
  await op('and')
  await op('>=')
  await pick('self.силы')
  await number(2)
  await press('next')
  await op('>')
  await pick('цель.здоровье')
  await number(0)
  await branch('root').click()
  await layout('formula-condition')
  const condition = await apply()
  assert.equal(condition, 'self.силы >= 2 && цель.здоровье > 0')
  const type = source.rules.types.Боец
  type.fields.урон = { calc: damage }
  type.actions.Удар.when = condition
  const world = compileProject(buildProject(source).script)
  assert.equal(world.get('лис', 'урон'), 16)
  assert.equal(world.check('лис', 'Удар', { цель: 'ива' }).ok, true)
  world.run('лис', 'Удар', { цель: 'ива' })
  assert.equal(world.get('ива', 'здоровье'), 7)
  source.campaign.entities.ива.fields = { здоровье: 0 }
  assert.equal(compileProject(buildProject(source).script).check('лис', 'Удар', { цель: 'ива' }).ok, false)
  console.log('Built both expressions from empty controls, ran the rule and checked rejected target')

  await open(damage)
  await branch('1.1').click()
  await field('Число').fill('5')
  await press('undo')
  await press('redo')
  assert.equal(await apply(), '10 + self.сила * 5')
  const old = ' sum(self.вещи, x=> x.цена)  + (self.сила *  2) '
  await open(old)
  await branch('0').click()
  assert.equal(await control('collection-op').inputValue(), 'sum')
  assert.equal(await control('lambda-name').inputValue(), 'x')
  await branch('1.1').click()
  await field('Число').fill('6')
  assert.equal(await apply(), old.replace('  2', '  6'))
  await open(old)
  await branch('1').click()
  await press('replace')
  await number(0)
  await escape()
  assert.deepEqual(await calls(), [])
  await open(old)
  assert.equal(await apply(), old)
  await open('10 + self.сила')
  await branch('1').click()
  await press('wrap')
  await op('*')
  await number(2)
  assert.equal(await apply(), damage)

  await open(undefined, 'expression', { expected: 'String' })
  await press('logic')
  await op('if')
  await pick('self.готов')
  await press('text')
  const literal = "<b>Сам</b> 'self.имя' \\ строка"
  await field('Текст').fill(literal)
  await press('next')
  await press('text')
  await field('Текст').fill('цель.имя')
  assert.equal(await modal.locator('b').count(), 0)
  assert.deepEqual(parse('expression', await apply()).tree, { if: [{ var: 'self.готов' }, literal, 'цель.имя'] })
  const raw = { if: [{ var: 'self.готов' }, 'self.имя', { legacy: { note: 'целиком' } }] }
  await open(raw)
  await branch('1').click()
  await field('Текст').fill('ветер')
  assert.deepEqual(await apply(), { if: [raw.if[0], 'ветер', raw.if[2]] })
  console.log('Branch replacement, local history, cancellation, quote escaping and opaque trees passed')

  await open(undefined, 'expression', { title: long.repeat(3) })
  await press('project')
  await layout('formula-functions')
  await op('call:удвоить')
  await pick('множитель')
  assert.equal(await apply(), 'удвоить(множитель)')
  await open(undefined, 'expression', { grantedBy: inspection.schema.types.Боец.fields, sourceType: 'Боец' })
  await press('field')
  await field('Найти поле или параметр').fill(long)
  assert.ok(await modal.locator('.mk-fx-field .mk-badge').first().evaluate(n => n.scrollWidth <= n.clientWidth + 1))
  await layout('formula-long')
  await field('Найти поле или параметр').fill('source.сила')
  await modal.locator('[data-formula-field="source.сила"]').click()
  assert.equal(await apply(), 'source.сила')

  await open(undefined, 'predicate', { selfType: '', fields: undefined, grantedBy: null,
    params: { состояние: 'Режим' }, title: 'Условие функции' })
  await op('==')
  await press('field')
  assert.equal(await modal.locator('[data-formula-field^="self"],[data-formula-field^="source"]').count(), 0)
  await modal.locator('[data-formula-field="состояние"]').click()
  await press('enum')
  assert.equal(await modal.locator('[data-formula-enum]').first().getAttribute('data-formula-enum'), 'Режим.Свободен')
  assert.match(await modal.locator('[role=status]').innerText(), /справа/)
  await field('Найти вариант перечисления').fill('занят')
  await layout('formula-enum')
  await modal.locator('[data-formula-enum="Режим.Занят"]').click()
  const predicate = await apply()
  assert.equal(predicate, 'состояние == Режим.Занят')
  source.rules.functions.занят = { params: { состояние: 'Режим' }, when: predicate }
  type.actions.Проверка = { when: 'занят(self.режим)', do: ['self.сила += 1'] }
  assert.equal(compileProject(buildProject(source).script).check('лис', 'Проверка', {}).ok, true)
  const free = structuredClone(source)
  free.campaign.entities.лис.fields = { режим: 'Свободен' }
  assert.equal(compileProject(buildProject(free).script).check('лис', 'Проверка', {}).ok, false)
  await open('Режим.Занят', 'expression', { expected: 'Режим' })
  await press('choose-field')
  await modal.locator('[data-formula-enum="Режим.Свободен"]').click()
  assert.equal(await apply(), 'Режим.Свободен')
  await open(undefined, 'predicate', { allowRoll: true })
  await op('>')
  assert.equal(await control('dice').count(), 0)
  await escape()
  console.log('Enum constants and parameter-only function context passed without self or source')

  await open(undefined, 'expression', { allowRoll: true })
  await press('dice')
  await field('Кубики').fill('2')
  await field('Грани').fill('6')
  await field('Поправка').fill('1')
  const roll = await apply()
  assert.equal(roll, "roll('2d6+1')")
  type.actions.Бросок = { do: ['self.силы = ' + roll] }
  const dice = compileProject(buildProject(source).script).run('лис', 'Бросок', {}).rolls
  assert.equal(dice[0].sides, 6)
  assert.equal(dice[0].dice.length, 2)
  console.log('Project function, action parameter, grant source, long labels and a real 2d6+1 command passed')

  await open('self.сила')
  await press('wrap')
  await op('min')
  await number(5)
  await branch('root').click()
  await field('Операция').selectOption('max')
  await press('extend')
  await number(8)
  await branch('root').click()
  await press('wrap')
  await op('round')
  assert.equal(await apply(), 'round(max(self.сила, 5, 8))')
  await open(condition, 'predicate')
  await field('Операция').selectOption('or')
  await press('extend')
  await op('not')
  await pick('self.готов')
  assert.deepEqual(parse('predicate', await apply()).tree, {
    or: [...parse('predicate', condition).tree.and, { not: [{ var: 'self.готов' }] }],
  })
  await open(undefined, 'expression', { expected: 'Number?' })
  await press('null')
  assert.equal(await apply(), 'null')

  const steps = ['self.сила +=  1', 'self.силы = 1', 'self.здоровье -= 1',
    { if: 'self.силы > 0', then: ['self.сила += 1'], else: ['self.сила -= 1'] }]
  await page.evaluate(async value => {
    const { openEffects } = await import('/packages/maker/effect-dialog.js')
    window.applied = []
    openEffects(window.ctx, { ...window.scope, category: 'effect', value,
      allowRoll: true, onApply: next => window.applied.push(next) })
  }, steps)
  await $('[data-effect-row="1"] [data-effect="edit"]').click()
  await $('[data-effect-editor] [data-effect="formula"]').click()
  await ready()
  await press('replace')
  await press('dice')
  await field('Грани').fill('8')
  await modal.locator('[type=submit]').click()
  await close()
  assert.deepEqual(await calls(), [])
  await $('[data-effect-editor] [data-effect="save"]').click()
  await $('[data-effect-row="3"] [data-effect="edit"]').click()
  await $('[data-effect-editor="if"] [data-effect="formula"]').click()
  await ready()
  await branch('1').click()
  await press('replace')
  assert.equal(await control('dice').count(), 0)
  await number(3)
  await modal.locator('[type=submit]').click()
  await close()
  await $('[data-effect-editor="if"] [data-effect="save"]').click()
  await $('[data-effect="apply"]').click()
  const [changedSteps] = await calls()
  assert.equal(changedSteps[0], steps[0])
  assert.equal(changedSteps[2], steps[2])
  assert.deepEqual(parse('effect', changedSteps).tree[1], { set: [{ var: 'self.силы' }, { roll: ['1d8'] }] })
  assert.deepEqual(parse('effect', changedSteps).tree[3],
    parse('effect', [{ ...steps[3], if: 'self.силы > 3' }]).tree[0])
  type.actions.Смена = { do: changedSteps }
  const scene = compileProject(buildProject(source).script)
  const { rolls } = scene.run('лис', 'Смена', {})
  assert.equal(rolls.length, 1)
  assert.equal(rolls[0].sides, 8)
  assert.equal(scene.get('лис', 'сила'), scene.get('лис', 'силы') > 3 ? 5 : 3)

  await page.evaluate(async () => {
    const { statusSection } = await import('/packages/maker/status-dialog.js')
    const ctx = window.ctx
    window.applied = []
    ctx.edit = (_, mutate) => {
      const next = structuredClone(ctx.source)
      mutate(next)
      window.applied.push(next)
    }
    ctx.root.append(statusSection(ctx, 'Боец'))
  })
  await $('[data-maker="add-status"]').click()
  await page.getByLabel('Имя статуса', { exact: true }).fill('Подъём')
  await $('[data-maker="add-status-modifier"]').click()
  await $('[data-maker="status-formula"]').click()
  await ready()
  await press('replace')
  assert.equal(await control('dice').count(), 0)
  await op('*')
  await pick('stacks')
  await number(2)
  await modal.locator('[type=submit]').click()
  await close()
  assert.deepEqual(await calls(), [])
  await $('.mk-status-dialog [type=submit]').click()
  const [statusProject] = await calls()
  assert.deepEqual(inspect(statusProject).errors, [])
  const modifier = statusProject.rules.types.Боец.statuses.Подъём.modifiers[0]
  assert.deepEqual(parse('expression', modifier.add).tree, { '*': [{ var: 'stacks' }, 2] })
  console.log('min/max, rounding, optional null, any/not, real effect sequence and status modifier passed')

  await open(undefined, 'predicate')
  await op('and')
  await modal.locator('[type=submit]').click()
  await modal.locator('[role=alert]').filter({ hasText: /Заполните/ }).waitFor()
  await press('number')
  await modal.locator('[type=submit]').click()
  await modal.locator('[role=alert]').filter({ hasText: /нужно значение/ }).waitFor()
  assert.deepEqual(await calls(), [])
  await escape()
  await page.evaluate(() => window.openEditor({ value: '10 +', category: 'expression' }))
  await control('restart').waitFor()
  await layout('formula-invalid')
  await press('restart')
  await number(7)
  assert.equal(await apply(), '7')

  // The promise can finish after the editor or its parent was cancelled.
  await page.evaluate(() => {
    window.ctx.api.format = async data => {
      await new Promise(resolve => { window.completeFormat = resolve })
      return window.format(data)
    }
  })
  await open(undefined)
  await number(5)
  await modal.locator('[type=submit]').click()
  await page.waitForFunction(() => window.completeFormat)
  await escape()
  await page.evaluate(async () => {
    window.ctx.api.format = window.format
    window.completeFormat()
    await window.parse('expression', '5')
  })
  assert.deepEqual(await calls(), [])

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.evaluate(async value => {
    const { mountMaker } = await import('/packages/maker/view.js')
    const { root, api, source } = window.ctx
    root.replaceChildren()
    window.maker = mountMaker(root, { ...api, inspect: window.inspectProject, changed() {} })
    source.rules.types.Боец.fields.урон = { calc: value }
    source.rules.functions.занят = { params: { состояние: 'Режим' }, when: 'состояние == Режим.Свободен' }
    await window.maker.load(source)
  }, damage)
  const project = () => page.evaluate(() => maker.source())
  const original = await project()
  const parent = $('dialog[open]:not(.mk-formula)').last()
  const editor = parent.getByRole('button', { name: 'Редактор формулы', exact: true })
  await $('[data-maker="rules"]').click()
  await $('[data-type="Боец"]').click()
  await $('[data-field="урон"] .mk-item').click()
  await editor.click()
  await ready()
  await branch('root').focus()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await field('Число').fill('40')
  await escape()
  assert.equal(await parent.getByLabel('Формула', { exact: true }).inputValue(), damage)
  await editor.click()
  await ready()
  await branch('0').click()
  await field('Число').fill('20')
  await layout('formula-1440')
  await page.keyboard.press('Control+Enter')
  await close()
  assert.deepEqual(await project(), original)
  await parent.locator('[type=submit]').click()
  await parent.waitFor({ state: 'detached' })
  assert.equal((await project()).rules.types.Боец.fields.урон.calc, '20 + self.сила * 2')
  assert.equal(inspect(await project()).entities.лис.fields.урон, 26)
  await $('[data-maker="undo"]').click()
  assert.deepEqual(await project(), original)
  await $('[data-action="Удар"] .mk-item').click()
  await parent.getByRole('button', { name: 'Собрать условие', exact: true }).click()
  await ready()
  assert.equal(await control('dice').count(), 0)
  await op('and')
  await op('>=')
  await pick('self.силы')
  await number(2)
  await press('next')
  await op('>')
  await pick('цель.здоровье')
  await number(0)
  await modal.locator('[type=submit]').click()
  await close()
  await parent.locator('[type=submit]').click()
  await parent.waitFor({ state: 'detached' })
  const result = await project()
  assert.equal(result.rules.types.Боец.actions.Удар.when, condition)
  assert.deepEqual(result.rules.types.Боец.actions.Удар.do, original.rules.types.Боец.actions.Удар.do)
  assert.deepEqual(inspect(result).errors, [])

  await page.setViewportSize({ width: 1024, height: 680 })
  await $('[data-maker="common-rules"]').click()
  await $('[data-function="занят"] .mk-item').click()
  await parent.getByRole('button', { name: 'Собрать условие', exact: true }).click()
  await ready()
  await branch('0').click()
  await press('choose-field')
  assert.deepEqual(await modal.locator('[data-formula-field]').evaluateAll(nodes =>
    nodes.map(n => n.dataset.formulaField)), ['состояние'])
  await branch('1').click()
  await press('choose-field')
  await modal.locator('[data-formula-enum="Режим.Занят"]').click()
  await modal.locator('[type=submit]').click()
  await close()
  assert.deepEqual(await project(), result)
  await parent.locator('[type=submit]').click()
  await $('.mk-function-dialog[open]').waitFor({ state: 'detached' })
  const withEnum = await project()
  assert.equal(withEnum.rules.functions.занят.when, 'состояние == Режим.Занят')
  assert.deepEqual(inspect(withEnum).errors, [])
  await page.keyboard.press('Escape')
  await $('[data-maker="undo"]').click()
  assert.deepEqual(await project(), result)
  await page.evaluate(() => maker.destroy())
  assert.deepEqual(errors, [])
  console.log('Invalid input, restart, delayed cancellation, keyboard and mounted Maker field, action and function forms passed')
} catch (error) {
  console.error((await page.locator('body').innerText()).slice(-1700))
  await screenshot('formula-failure')
  throw error
} finally {
  await browser.close()
}
