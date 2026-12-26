import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { buildProject, decodeProject, encodeProject } from '../../project/index.js'
import { compileProject } from '../../../script.js'

// Uses the same Maker fixture as checks/browser.mjs. The source returned by the
// form goes through NP Project and the real interpreter, including command order.
export async function checkStatuses({ page, $, press, field, modal, source, dirty, load, tick, submit, viewportCheck }) {
  const guard = decodeProject(await readFile(new URL('../../../examples/guard.json', import.meta.url)), 'guard.json')
  const row = name => $('[data-status="' + name + '"]')
  const open = name => row(name).locator('.mk-item').click()
  const modifier = i => modal().locator('[data-modifier="' + i + '"]')
  const control = (i, label) => modifier(i).getByLabel(label, { exact: true })
  const remove = name => row(name).locator('[data-maker="status-remove"]').click()
  const escape = async () => { await page.keyboard.press('Escape'); await tick() }
  const undo = async () => { await press('undo'); await tick() }
  const dialogs = n => page.waitForFunction(n => document.querySelectorAll('dialog[open]').length === n, n)
  const effect = key => modal().locator('[data-effect="' + key + '"]')
  const hook = key => $('[data-hook="' + key + '"] button').click()
  async function increment(key, amount) {
    await hook(key)
    await dialogs(2)
    await effect('kind').selectOption('add')
    await effect('add').click()
    await dialogs(3)
    await effect('target').selectOption('self.активации')
    if (amount === 'stacks') {
      await effect('mode').selectOption('field')
      await effect('value').selectOption('stacks')
    } else await effect('value').fill(String(amount))
    await effect('save').click()
    await dialogs(2)
    await effect('apply').click()
    await dialogs(1)
  }
  const viewport = page.viewportSize()
  await page.setViewportSize({ width: 1024, height: 680 })
  await load(guard)
  await press('rules')
  await open('Стойка')
  assert.equal(await field('Длительность в тиках').inputValue(), '2')
  assert.equal(await control(0, 'Значение').inputValue(), '2')
  assert.equal(await control(0, 'Поле').inputValue(), 'защита')
  assert.match(await $('[data-hook="on_apply"]').innerText(), /активации/)
  await viewportCheck('guard-status')
  await submit()
  assert.equal(await dirty(), false)
  assert.deepEqual(await source(), guard)

  await open('Стойка')
  await field('Длительность в тиках').fill('7')
  await press('add-status-modifier')
  await increment('on_tick', 'stacks')
  await escape()
  assert.deepEqual(await source(), guard)
  await remove('Стойка')
  await escape()
  assert.equal(await dirty(), false)

  // Create the missing definition in a real incomplete campaign, then edit
  // it without retyping the grant or the action which applies the status.
  const unfinished = structuredClone(guard)
  delete unfinished.rules.types.Герой.statuses
  await load(unfinished)
  await press('add-status')
  await field('Имя статуса').fill('Стойка')
  await field('Длительность в тиках').fill('2')
  await press('add-status-modifier')
  await control(0, 'Поле').selectOption('защита')
  await control(0, 'Значение').fill('2')
  await increment('on_apply', 1)
  assert.deepEqual(await source(), unfinished)
  await submit()
  assert.deepEqual(await source(), guard)
  await open('Стойка')
  await field('Повторное наложение').selectOption('add')
  await field('Максимум уровней').fill('3')
  await increment('on_tick', 'stacks')
  await increment('on_expire', 1)
  await press('status-formula')
  await dialogs(2)
  await $('[data-formula="wrap"]').click()
  await $('[data-formula-op="*"]').click()
  assert.equal(await $('[data-formula="dice"]').count(), 0)
  await $('[data-formula="field"]').click()
  await $('[data-formula-field="stacks"]').click()
  await modal().locator('button[type="submit"]').click()
  await dialogs(1)
  await viewportCheck('status-hooks')
  await submit()
  const hooks = await source()
  const active = compileProject(buildProject(hooks).script)
  active.apply('ira', 'Стойка', 3)
  assert.equal(active.get('ira', 'защита'), 10)
  active.tick('ira')
  active.tick('ira')
  assert.equal(active.get('ira', 'активации'), 8)
  assert.equal(active.get('ira', 'защита'), 4)
  await undo()
  assert.deepEqual(await source(), guard)

  const typed = structuredClone(guard)
  const tree = [{ let: { имя: 'текст с пробелами' }, do: [{ log: [{ var: 'имя' }] }] },
    { add: [{ var: 'self.активации' }, 1] }]
  typed.rules.types.Герой.statuses.Стойка.on_apply = { category: 'effect', tree }
  await load(typed)
  await open('Стойка')
  await hook('on_apply')
  await dialogs(2)
  await effect('apply').click()
  await dialogs(1)
  await submit()
  assert.deepEqual(await source(), typed)
  await open('Стойка')
  await increment('on_apply', 2)
  await submit()
  const extended = await source()
  assert.deepEqual(extended.rules.types.Герой.statuses.Стойка.on_apply, {
    category: 'effect', tree: [...tree, { add: [{ var: 'self.активации' }, 2] }],
  })
  buildProject(extended)

  await load(guard)
  await press('add-status')
  await field('Имя статуса').fill('Стойка')
  await modal().locator('button[type="submit"]').click()
  await modal().locator('[role=alert]').filter({ hasText: 'уже есть' }).waitFor()
  await field('Имя статуса').fill('Прикрытие')
  await field('Повторное наложение').selectOption('add')
  await field('Максимум уровней').fill('3')
  await field('Приоритет').fill('-2')
  for (const [i, op, number] of [[0, 'mul', 2], [1, 'add', 3]]) {
    await press('add-status-modifier')
    await control(i, 'Поле').selectOption('защита')
    await control(i, 'Операция').selectOption(op)
    await control(i, 'Значение').fill(String(number))
  }
  await modifier(1).getByLabel('Модификатор выше').click()
  await viewportCheck('status-order')
  await page.keyboard.press('Control+Enter')
  await tick()
  const changed = await source()
  assert.deepEqual(changed.rules.types.Герой.statuses.Прикрытие, {
    priority: -2, maxStacks: 3, reapply: 'add',
    modifiers: [{ field: 'защита', add: 3 }, { field: 'защита', mul: 2 }],
  })
  const world = compileProject(buildProject(decodeProject(encodeProject(changed))).script)
  world.apply('ira', 'Прикрытие')
  assert.equal(world.get('ira', 'защита'), 14)
  await remove('Прикрытие')
  await submit()
  assert.deepEqual(await source(), guard)
  await undo()
  assert.deepEqual(await source(), changed)
  await undo()
  assert.equal(await dirty(), false)

  const inherited = structuredClone(guard)
  const long = 'СтойкаДозорного'.repeat(12)
  const armor = 'ЗапасПрочности'.repeat(12)
  inherited.rules.priorities = { охрана: -4 }
  const hero = inherited.rules.types.Герой
  hero.fields[armor] = 2
  hero.statuses[long] = {
    priority: 'охрана',
    modifiers: [{ field: armor, add: { '*': [2, { var: 'stacks' }] } }],
    on_tick: [{ if: 'self.страж', then: ['self.активации += 1'] }],
    grants: { Блок: { do: ['self.активации += 1'] } },
    triggers: { Запись: { event: 'пост', do: ['self.активации += 1'] } },
  }
  inherited.rules.types.Дозорный = { extends: 'Герой' }
  await load(inherited)
  await $('[data-type="Дозорный"]').click()
  await viewportCheck('status-inherited-list')
  assert.equal(await row(long).getAttribute('data-status-state'), 'inherited')
  await open(long)
  await viewportCheck('status-inherited-form')
  await submit()
  assert.equal(await dirty(), false)
  await open(long)
  await field('Длительность в тиках').fill('3')
  await submit()
  const local = await source()
  assert.equal(JSON.stringify(local.rules.types.Дозорный.statuses[long]),
    JSON.stringify({ ...hero.statuses[long], duration: 3 }))
  assert.deepEqual(local.rules.types.Герой, hero)
  buildProject(local)
  await remove(long)
  await submit()
  assert.deepEqual(await source(), inherited)
  await remove(long)
  await submit()
  assert.equal((await source()).rules.types.Дозорный.statuses[long], null)
  assert.equal(await row(long).getAttribute('data-status-state'), 'disabled')
  await open(long)
  await submit()
  assert.deepEqual(await source(), inherited)

  const draft = structuredClone(inherited)
  const status = draft.rules.types.Герой.statuses[long]
  status.reapply = 'custom'
  status.modifiers[0].custom = ['свойство']
  status.сценарий = { фраза: 'Не потерять\r\nэту строку' }
  await load(draft)
  await open(long)
  await field('Длительность в тиках').fill('4')
  await submit()
  assert.equal(JSON.stringify((await source()).rules.types.Герой.statuses[long]),
    JSON.stringify({ ...status, duration: 4 }))
  await load(guard)
  if (viewport) await page.setViewportSize(viewport)
}
