import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { compileProject } from '../../../script.js'
import { buildProject, decodeProject, encodeProject } from '../../project/index.js'
import { newProject } from '../model.js'

// Общий диалог остаётся открытым, пока меняется только его дочернее окно.
export async function checkDataTypes({ page, $, press, field, modal, source, tick, dirty, load, viewportCheck }) {
  const size = page.viewportSize()
  const entry = name => $('[data-type-name="' + name + '"]')
  const edit = name => entry(name).locator('.mk-item').click()
  const remove = name => entry(name).locator('[data-maker="data-type-remove"]').click()
  const accept = () => modal().locator('button[type=submit]').click()
  const member = (index, action) => modal().locator('[data-type-row="' + index +
    '"] [data-maker="data-type-' + action + '"]').click()
  const depth = n => page.waitForFunction(count =>
    document.querySelectorAll('dialog[open]').length === count, n)
  const save = async () => { await accept(); await depth(1) }
  const back = async () => { await page.keyboard.press('Escape'); await depth(1) }
  const exit = async () => { await page.keyboard.press('Escape'); await tick() }
  async function open(project) {
    await load(project)
    await press('rules')
    await tick()
    await press('common-rules')
    await $('[data-maker="add-enum"]').waitFor()
  }
  async function expectError(pattern) {
    await accept()
    const alert = modal().locator('.mk-form > [role=alert]')
    await alert.waitFor({ state: 'visible' })
    assert.match(await alert.textContent(), pattern)
  }

  await page.setViewportSize({ width: 1024, height: 680 })
  await open(newProject('Смена на посту', 'watch'))
  await press('add-enum')
  await field('Имя типа').fill('Период')
  await field('Вариант 1').fill('Ночь')
  await press('data-type-add-row')
  await field('Вариант 2').fill('Ночь')
  await expectError(/уже есть/)
  assert.equal(await dirty(), false)
  await field('Вариант 2').fill('День')
  await member(1, 'up')
  await save()
  assert.deepEqual((await source()).rules.enums.Период, ['День', 'Ночь'])

  await press('add-struct')
  await field('Имя типа').fill('Пост')
  await field('Имя поля 1').fill('смена')
  await field('Тип поля 1').selectOption('Период')
  await press('data-type-add-row')
  await field('Имя поля 2').fill('имя')
  await field('Тип поля 2').selectOption('String')
  await member(1, 'up')
  const long = 'дополнительнаяИнформация'.repeat(7)
  await press('data-type-add-row')
  await field('Имя поля 3').fill(long)
  await field('Тип поля 3').selectOption('String?')
  await viewportCheck('data-type-fields')
  await save()
  const project = await source()
  assert.deepEqual(Object.keys(project.rules.structs.Пост), ['имя', 'смена', long])
  assert.equal(project.rules.structs.Пост.смена, 'Период')
  await viewportCheck('data-type-list')

  await edit('Пост')
  await member(0, 'remove-row')
  await back()
  assert.deepEqual(await source(), project)
  await remove('Пост')
  await back()
  assert.deepEqual(await source(), project)
  await remove('Пост')
  await save()
  assert.equal((await source()).rules.structs.Пост, undefined)
  await exit()
  await press('undo')
  await tick()
  assert.deepEqual(await source(), project)

  project.rules.structs.Пост.архив = ' Map < String , List<Number> > ? '
  project.rules.types.Участник = {
    abstract: true,
    fields: {
      пост: { type: 'Пост', default: { имя: 'Запад', смена: 'Ночь' } },
      ночная: { type: 'Boolean', calc: 'self.пост.смена == Период.Ночь' },
    },
  }
  project.rules.types.Сторож = { extends: 'Участник' }
  project.campaign.entities.ира = { type: 'Сторож' }
  project.campaign.scene.participants = ['ира']
  await open(project)
  await edit('Пост')
  await save()
  assert.deepEqual(await source(), project)
  assert.equal(await dirty(), false)
  await edit('Период')
  await member(1, 'remove-row')
  await expectError(/Ночь|пост/)
  assert.deepEqual(await source(), project)
  await back()
  await remove('Период')
  await expectError(/Период/)
  await back()
  await edit('Пост')
  await member(2, 'down')
  await save()
  const next = await source()
  assert.deepEqual(Object.keys(next.rules.structs.Пост), ['имя', 'смена', 'архив', long])
  assert.equal(next.rules.structs.Пост.архив, project.rules.structs.Пост.архив)
  assert.equal(compileProject(buildProject(next).script).get('ира', 'ночная'), true)
  await exit()

  // От определения до значений и формулы прямо в окне автора.
  const guard = await readFile(new URL('../../../examples/guard.json', import.meta.url))
  await load(decodeProject(guard, 'guard.json'))
  await press('rules')
  await tick()
  await $('[data-type="Герой"]').click()
  await press('common-rules')
  await press('add-enum')
  await field('Имя типа').fill('Сезон')
  await field('Вариант 1').fill('Зима')
  await press('data-type-add-row')
  await field('Вариант 2').fill('Осень')
  await save()
  await press('add-struct')
  await field('Имя типа').fill('Сводка')
  await field('Имя поля 1').fill('сезон')
  await field('Тип поля 1').selectOption('Сезон')
  await press('data-type-add-row')
  await field('Имя поля 2').fill('ветер')
  await field('Тип поля 2').selectOption('Number')
  await save()
  await exit()

  const click = (name, parent = page) => parent.getByRole('button', { name, exact: true }).click()
  await click('Поле')
  await field('Имя поля').fill('сводка')
  await field('Тип данных').selectOption('Сводка')
  await modal().locator('[data-structured-field="сезон"] [data-structured-value]').selectOption('Осень')
  await modal().locator('[data-structured-field="ветер"] [data-structured-value]').fill('8')
  await viewportCheck('data-type-value')
  await accept()
  await tick()
  await click('Формула')
  await field('Имя поля').fill('скоростьВетра')
  await click('Редактор формулы', modal())
  await modal().locator('[data-formula="field"]').click()
  await field('Найти поле или параметр').fill('сводка ветер')
  await modal().locator('[data-formula-field="self.сводка.ветер"]').click()
  await modal().locator('[data-formula-preview]').filter({ hasText: 'self.сводка.ветер' }).waitFor()
  await save()
  await accept()
  await tick()

  const portable = decodeProject(encodeProject(await source()), 'Страж.npprj')
  const world = compileProject(buildProject(portable).script)
  for (const id of ['ira', 'lev']) {
    assert.deepEqual(world.get(id, 'сводка'), { сезон: 'Осень', ветер: 8 })
    assert.equal(world.get(id, 'скоростьВетра'), 8)
  }
  await page.setViewportSize(size)
}
