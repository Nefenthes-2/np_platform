// Exercised by checks/effect-editor.mjs --blocks with the same isolated browser.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { inspect, parse } from '../../../desktop/inspect.js'
import { compileProject } from '../../../script.js'
import { buildProject, decodeProject, encodeProject } from '../../project/index.js'

export function effectControls(page, modal) {
  const tool = name => modal().locator('[data-effect="' + name + '"]')
  const item = i => modal().locator('[data-effect-row="' + i + '"]')
  const action = (i, name) => item(i).locator('[data-effect="' + name + '"]').click()
  async function close(run) {
    const count = await page.locator('dialog[open]').count()
    await run()
    await page.waitForFunction(n => document.querySelectorAll('dialog[open]').length === n - 1, count)
  }
  const escape = () => close(() => page.keyboard.press('Escape'))
  const save = () => close(() => tool('save').click())
  const apply = () => close(() => tool('apply').click())
  async function add(kind) {
    await tool('kind').selectOption(kind)
    await tool('add').click()
    await tool('save').waitFor()
  }
  async function value(mode, data, index = 0) {
    const part = modal().locator('.mk-effect-value').nth(index)
    await part.locator('[data-effect=mode]').selectOption(mode)
    const control = part.locator('[data-effect=value]')
    if (mode === 'field' || mode === 'boolean') await control.selectOption(data)
    else if (data !== undefined) await control.fill(String(data))
  }
  async function inside(key = 'do') {
    await tool(key).click()
    await modal().locator('[data-effect=kind]:enabled').waitFor()
  }
  const done = async () => { await apply(); await save() }
  const fx = key => modal().locator('[data-formula="' + key + '"]')
  const branch = path => modal().locator('[data-formula-path="' + path + '"]').click()
  async function op(path, group, key) {
    await branch(path)
    await fx(group).click()
    await modal().locator('[data-formula-op="' + key + '"]').click()
  }
  async function pick(path, key) {
    await branch(path)
    await fx('field').click()
    await modal().getByLabel('Найти поле или параметр', { exact: true }).fill(key)
    await modal().locator('[data-formula-field="' + key + '"]').click()
  }
  async function number(path, amount) {
    await branch(path)
    await fx('number').click()
    await modal().getByLabel('Число', { exact: true }).fill(String(amount))
  }
  const formula = () => tool('formula').click()
  const acceptFormula = () => close(() => modal().locator('button[type=submit]').click())
  const has = (key, path) => tool(key).locator('option[value="' + path + '"]').count()
  async function message(parts) {
    await add('log')
    for (const [i, [mode, text]] of parts.entries()) {
      if (i) await tool('part').click()
      await value(mode, text, i)
    }
    await save()
  }
  return { tool, item, action, close, escape, save, apply, add, value, inside, done, fx,
    op, pick, number, formula, acceptFormula, has, message }
}

// Start at the already open, empty effect list. Submit only this list,
// leaving the enclosing action dialog open for its caller.
export async function composeVolley({ page, modal, shot = async () => {} }) {
  const { tool, save, apply, add, value, inside, done, op, pick, number, formula,
    acceptFormula, has, message } = effectControls(page, modal)
  await modal().locator('[data-effect=kind]:enabled').waitFor()
  assert.equal(await modal().locator('[data-effect-row]').count(), 0)
  await add('add')
  await tool('target').selectOption('self.шум')
  await value('number', 2)
  await save()
  await add('let')
  await tool('name').fill('сила')
  await formula()
  await op('root', 'logic', 'if')
  await op('0', 'logic', '==')
  await op('0.0', 'collections', 'count')
  await pick('0.0.0', 'цели')
  await number('0.1', 1)
  await number('1', 5)
  await number('2', 3)
  await acceptFormula()
  await shot('volley-power')
  await inside()
  await add('for_each')
  assert.equal(await has('value', 'сила'), 0)
  assert.equal(await has('value', 'self.шум'), 0)
  await value('field', 'цели')
  await tool('as').fill('враг')
  await shot('volley-each')
  await inside()
  await add('let')
  await tool('name').fill('урон')
  await formula()
  await op('root', 'math', 'min')
  await pick('0', 'враг.здоровье')
  await pick('1', 'сила')
  await acceptFormula()
  await inside()
  await add('sub')
  assert.equal(await has('target', 'враг.активен'), 0)
  await tool('target').selectOption('враг.здоровье')
  await value('field', 'урон')
  await shot('volley-sub')
  await save()
  await message([['text', 'Ира • залп →'], ['field', 'враг.имя'], ['text', '• урон'], ['field', 'урон']])
  await done() // let урон
  await done() // for_each враг
  await done() // let сила
  await apply()
}

export async function checkBlocks({ page, modal, result, source, shot }) {
  const { tool, action, escape, save, apply, add, value, inside, done, fx, op, pick, formula,
    acceptFormula, has, message } = effectControls(page, modal)
  const doc = decodeProject(await readFile(new URL('../../../examples/outpost.json', import.meta.url)))
  const inspection = inspect(doc)
  assert.deepEqual(inspection.errors, [])
  const actions = doc.rules.types.Стрелок.actions
  await page.evaluate(async ({ doc, inspection }) => {
    const { openEffects } = await import('/packages/maker/effect-dialog.js')
    const ctx = { root: document.querySelector('#maker'), source: doc, inspection, state: { type: 'Стрелок' },
      api: { parse: window.parseNP, format: window.formatNP } }
    window.editBlock = ({ action, commands }) => {
      window.saves = []
      window.untouched = commands
      openEffects(ctx, { fields: inspection.schema.types.Стрелок.fields, selfType: 'Стрелок',
        params: doc.rules.types.Стрелок.actions[action].params, category: 'effect', value: commands,
        onApply: next => window.saves.push(next) })
    }
  }, { doc, inspection })

  async function open(action, commands = []) {
    await page.evaluate(args => window.editBlock(args), { action, commands })
    await modal().locator('[data-effect=kind]:enabled').waitFor()
  }

  await open('Залп')
  await composeVolley({ page, modal, shot })
  const [volley] = await result()
  assert.deepEqual(parse('effect', volley), parse('effect', actions.Залп.do))
  console.log('Заслон · Залп с нуля через count, let, for_each, min, вычитание и журнал OK')

  await open('Перевязка')
  await add('for_each')
  await value('field', 'self.пост.отряд')
  await tool('as').fill('друг')
  assert.match(await modal().innerText(), /Тип элемента · Боец/)
  await inside()
  assert.match(await tool('params').innerText(), /друг \(Боец\)/)
  await add('if')
  await value('field', 'друг.жив')
  await inside('then')
  await add('remove')
  await tool('target').selectOption('друг')
  await modal().getByRole('button', { name: 'Рана', exact: true }).click()
  await save()
  await add('add')
  await tool('target').selectOption('друг.здоровье')
  await value('number', 2)
  await save()
  await message([['text', 'Перевязка •'], ['field', 'друг.имя'], ['text', '• здоровье'], ['field', 'друг.здоровье']])
  await done() // if друг.жив
  await done() // for_each друг
  await apply()
  const [heal] = await result()
  assert.deepEqual(parse('effect', heal), parse('effect', actions.Перевязка.do))
  const rebuilt = structuredClone(doc)
  rebuilt.rules.types.Стрелок.actions.Залп.do = volley
  rebuilt.rules.types.Стрелок.actions.Перевязка.do = heal
  const build = buildProject(decodeProject(encodeProject(rebuilt), 'outpost.npprj'))
  for (const [targets, health] of [[['scout'], [3, 9]], [['scout', 'thrower'], [5, 6]]]) {
    const world = compileProject(build.script)
    const attack = world.run('ira', 'Залп', { цели: targets })
    assert.deepEqual(['scout', 'thrower'].map(id => world.get(id, 'здоровье')), health)
    assert.equal(attack.log.length, targets.length)
    assert.equal(world.get('ira', 'шум'), 2)
    assert.equal(world.check('ira', 'Перевязка', {}).ok, false)
    world.set('lev', 'здоровье', 9)
    world.apply('lev', 'Рана')
    const healed = world.run('ira', 'Перевязка', {})
    assert.deepEqual(healed.log, ['Перевязка • Ира • здоровье 12', 'Перевязка • Лев • здоровье 11'])
    assert.equal(world.get('lev', 'ранен'), false)
    assert.equal(world.get('lev', 'здоровье'), 11)
    assert.equal(world.get('ira', 'бинты'), 1)
  }
  console.log('Заслон · Перевязка, сохранение .npprj и исполнение обеих команд в NP Script OK')

  // Change a command deeply, apply in the nested lists, then discard the
  // enclosing block. The top-level source must still be byte-for-byte identical.
  const sourceVolley = actions.Залп.do
  await open('Залп', sourceVolley)
  await add('log')
  await tool('mode').selectOption('field')
  for (const key of ['сила', 'урон', 'враг', 'враг.имя']) assert.equal(await has('value', key), 0)
  await escape()
  assert.deepEqual(await result(), [])
  await action(1, 'edit')
  await inside()
  await action(0, 'edit')
  await inside()
  await action(0, 'edit')
  await inside()
  await action(0, 'edit')
  await value('number', 8)
  await save()
  await done()
  await done()
  await apply()
  await escape()
  await apply()
  assert.equal(JSON.stringify(await result()), JSON.stringify([sourceVolley]))
  assert.deepEqual(await source(), sourceVolley)

  const native = parse('effect', actions.Перевязка.do)
  await open('Перевязка', native)
  await action(0, 'edit')
  await inside()
  await action(0, 'edit')
  await inside('then')
  await action(1, 'edit')
  await value('number', 3)
  await save()
  await done()
  await done()
  await apply()
  const changed = structuredClone(native)
  changed.tree[0].do[0].then[1].add[1] = 3
  assert.deepEqual(await result(), [changed])
  assert.deepEqual(await source(), native)

  // A second binding sees only its prefix. Its label may be as long as a
  // project identifier, and its own name must not leak into its expression.
  const long = 'оченьДлинноеИмяЛокальногоЗначения'.repeat(4)
  const tab = index => modal().locator('[data-effect-binding="' + index + '"]')
  const invalid = text => modal().locator('[role=alert]').filter({ hasText: text }).first().waitFor()
  await open('Залп')
  await add('let')
  await tool('name').fill('цели')
  await value('field', 'цели')
  await tool('do').click()
  await invalid(/занято/)
  assert.equal(await tool('value').inputValue(), 'цели')
  await tool('name').fill(long)
  await tool('addBinding').click()
  await tab(1).waitFor()
  await tool('name').fill(long)
  await value('field', long)
  await tool('save').click()
  await invalid(/занято/)
  await tool('name').fill('отряд')
  await shot('long-binding')
  await tab(0).click()
  await tab(0).and(modal().locator('[aria-pressed=true]')).waitFor()
  assert.equal(await has('value', 'отряд'), 0)
  assert.equal(await has('value', long), 0)
  await tab(1).click()
  await tab(1).and(modal().locator('[aria-pressed=true]')).waitFor()
  assert.equal(await tool('value').inputValue(), long)
  await tool('addBinding').click()
  await tab(2).waitFor()
  await tool('name').fill('лишнее')
  await value('number', 7)
  await tool('bindingUp').click()
  await tab(1).and(modal().locator('[aria-pressed=true]')).waitFor()
  await tool('removeBinding').click()
  await inside()
  await add('for_each')
  await value('field', 'отряд')
  await tool('as').fill('отряд')
  await tool('do').click()
  await invalid(/занято/)
  await tool('as').fill('участник')
  await inside()
  await add('sub')
  assert.equal(await has('target', 'участник.здоровье'), 1)
  await escape()
  await done()
  await done()
  await apply()
  const [multi] = await result()
  assert.deepEqual(Object.keys(multi[0].let), [long, 'отряд'])
  assert.deepEqual(multi, [{ let: { [long]: 'цели', отряд: long },
    do: [{ for_each: 'отряд', as: 'участник', do: [] }] }])
  console.log('Локальные имена · несколько значений, длинные имена, дубли, порядок, отмена и дерево effect OK')

  // Recovery of a partially authored rule: a conflicting name belongs
  // to the second tab. The first tab must let the author navigate to it.
  const unfinished = [{ let: { сила: ' 2 ', цели: 3 }, do: ['log(сила)'] }]
  await open('Залп', unfinished)
  await action(0, 'edit')
  await tab(1).click()
  await tab(1).and(modal().locator('[aria-pressed=true]')).waitFor()
  assert.equal(await tool('name').inputValue(), 'цели')
  await tool('name').fill('расход')
  await save()
  await apply()
  assert.deepEqual(await result(), [[{ let: { сила: ' 2 ', расход: 3 }, do: ['log(сила)'] }]])
  assert.deepEqual(await source(), unfinished)

  // An ordinary action can bind a numeric source. It belongs in the
  // amount selector but must not be offered as a status recipient.
  await open('Залп')
  await add('let')
  await tool('name').fill('source')
  await value('number', 2)
  await inside()
  await add('apply')
  assert.equal(await has('target', 'source'), 0)
  await escape()
  await add('add')
  await tool('target').selectOption('self.шум')
  await value('field', 'source')
  await save()
  await done()
  await apply()
  assert.deepEqual(parse('effect', (await result())[0]), parse('effect', [
    { let: { source: 2 }, do: ['self.шум += source'] },
  ]))

  // A lambda and a loop may each bind «враг» without leaking it to the outer form.
  await open('Залп')
  await add('let')
  await tool('name').fill('видны')
  await formula()
  await op('root', 'collections', 'all')
  await fx('collection-source').selectOption('цели')
  await fx('lambda-name').fill('враг')
  await op('1.1', 'project', 'call:вПрицеле')
  await pick('1.1.0', 'self')
  await pick('1.1.1', 'враг')
  await acceptFormula()
  await inside()
  await add('for_each')
  await tool('as').fill('враг')
  await formula()
  await op('root', 'collections', 'filter')
  await fx('collection-source').selectOption('цели')
  await fx('lambda-name').fill('враг')
  await pick('1.1', 'враг.активен')
  await acceptFormula()
  await inside()
  await add('if')
  await value('field', 'видны')
  await inside('then')
  await message([['field', 'враг.имя']])
  await done()
  await done()
  await done()
  await apply()
  const changedDoc = structuredClone(doc)
  changedDoc.rules.types.Стрелок.actions.Залп.do = (await result())[0]
  const trial = compileProject(buildProject(changedDoc).script)
  assert.deepEqual(trial.run('ira', 'Залп', { цели: ['scout', 'thrower'] }).log, ['Разведчик', 'Метатель'])
  console.log('Конструктор · all с функцией проекта, filter как источник цикла и изоляция имён OK')
}
