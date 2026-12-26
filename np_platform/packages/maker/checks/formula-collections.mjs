// From packages/maker on a source checkout: node --preserve-symlinks checks/formula-collections.mjs
// Add --blocks to also compose the effect list in the same action dialog.
import assert from 'node:assert/strict'
import { example } from '../../../desktop/examples.js'
import { inspect, parse } from '../../../desktop/inspect.js'
import { compileProject } from '../../../script.js'
import { buildProject, decodeProject, encodeProject } from '../../project/index.js'
import { formulaPage } from './formula-fixture.mjs'

const source = await example('outpost')
const volley = doc => doc.rules.types.Стрелок.actions.Залп
const exact = volley(source)
const composeEffects = process.argv.includes('--blocks')
const { inspection, browser, page, errors, $, modal, control, press, op, branch, field, calls, ready, close, escape,
  open, apply, number, pick, screenshot, layout } = await formulaPage(source, 'Стрелок', exact.params)

async function collection(key) {
  await press('collections')
  await op(key)
  await control('collection-source').selectOption('цели')
}
async function each(name) {
  await control('lambda-name').fill(name)
  await press('lambda-body')
}
const accept = async () => { await modal.locator('button[type=submit]').click(); await close() }
const project = () => page.evaluate(() => maker.source())
const parent = $('dialog[open]:not(.mk-formula)').last()
async function condition() {
  await $('[data-action="Залп"] .mk-item').click()
  await parent.getByRole('button', { name: 'Собрать условие', exact: true }).click()
  await ready()
}

try {
  const blank = structuredClone(source)
  delete volley(blank).when
  if (composeEffects) volley(blank).do = []
  await page.evaluate(async doc => {
    const { mountMaker } = await import('/packages/maker/view.js')
    const { root, api } = window.ctx
    window.maker = mountMaker(root, { ...api, inspect: window.inspectProject, changed() {} })
    await maker.load(doc)
  }, blank)
  await $('[data-maker="rules"]').click()
  await $('[data-type="Стрелок"]').click()
  await condition()
  // The text parser builds the conjunction from left to right.
  for (let i = 0; i < 3; i++) await op('and')
  await pick('self.живойХод')
  for (const [compare, bound] of [['>=', 1], ['<=', 2]]) {
    await op(compare)
    await collection('count')
    await press('next')
    await number(bound)
    await press('next')
  }
  await collection('all')
  await control('lambda-name').fill('цели')
  assert.ok(await control('lambda-body').isDisabled())
  assert.match(await modal.locator('.mk-fx-collection .mk-alert').innerText(), /занят/)
  await modal.locator('button[type=submit]').click()
  assert.equal(await modal.count(), 1)
  await control('lambda-name').fill('враг')
  await layout('formula-collection')
  await press('lambda-body')
  await press('project')
  await op('call:вПрицеле')
  await pick('self')
  await pick('враг')
  await modal.locator('[data-formula-preview]').filter({ hasText: exact.when }).waitFor()
  await layout('formula-volley')
  await accept()
  if (composeEffects) {
    const { composeVolley } = await import('./effect-blocks.mjs')
    await parent.getByRole('button', { name: 'Изменить шаги', exact: true }).click()
    await composeVolley({ page, modal: () => $('dialog[open]').last() })
  }
  assert.deepEqual(await project(), blank)
  await parent.locator('[type=submit]').click()
  await parent.waitFor({ state: 'detached' })
  const saved = await project()
  assert.equal(volley(saved).when, exact.when)
  if (composeEffects) assert.deepEqual(parse('effect', volley(saved).do), parse('effect', exact.do))
  else assert.deepEqual(volley(saved).do, exact.do)
  assert.deepEqual(inspect(saved).errors, [])
  const reopened = decodeProject(encodeProject(saved), 'outpost.npprj')
  assert.deepEqual(volley(reopened), volley(saved))
  const world = compileProject(buildProject(reopened).script)
  assert.equal(world.check('ira', 'Залп', { цели: [] }).ok, false)
  assert.equal(world.check('ira', 'Залп', { цели: ['reserve'] }).ok, false)
  assert.equal(world.run('ira', 'Залп', { цели: ['scout', 'thrower'] }).log.length, 2)
  assert.deepEqual(['scout', 'thrower'].map(id => world.get(id, 'здоровье')), [5, 6])
  await $('[data-maker="undo"]').click()
  assert.deepEqual(await project(), blank)
  await $('[data-maker="redo"]').click()
  assert.deepEqual(await project(), saved)
  console.log('Outpost volley built in Maker, saved, reopened as .npprj, undone, redone and executed',
    composeEffects ? 'with new let and for_each blocks' : 'with original do intact')

  await condition()
  await branch('1').click()
  await control('lambda-name').fill('захватчик')
  await press('undo')
  assert.equal(await control('lambda-name').inputValue(), 'враг')
  await press('redo')
  assert.equal(await control('lambda-name').inputValue(), 'захватчик')
  await branch('0.1.1').click()
  await press('replace')
  await press('field')
  await field('Найти поле или параметр').fill('захватчик')
  assert.equal(await modal.locator('[data-formula-field]').count(), 0)
  await branch('1.1.1.1').click()
  await press('choose-field')
  assert.ok(await modal.locator('[data-formula-field="захватчик"]').isVisible())
  await branch('1.0').click()
  await press('wrap')
  await op('filter')
  await each('враг')
  await pick('враг.активен')
  const nested = 'all(filter(цели, враг => враг.активен), захватчик => вПрицеле(self, захватчик))'
  await modal.locator('[data-formula-preview]').filter({ hasText: nested }).waitFor()
  await branch('1.0.1.1').focus()
  await page.keyboard.press('ArrowLeft')
  assert.equal(await control('collection-op').inputValue(), 'filter')
  await escape()
  assert.equal(await parent.getByLabel('Условие', { exact: true }).inputValue(), exact.when)
  await page.keyboard.press('Escape')
  await parent.waitFor({ state: 'detached' })
  assert.deepEqual(await project(), saved)
  console.log('Local names never leaked to a sibling, nested filter, navigation and cancellation passed')

  await open(undefined)
  await press('logic')
  await op('if')
  await op('==')
  await collection('count')
  await press('next')
  await number(1)
  await press('next')
  await number(5)
  await press('next')
  await number(3)
  assert.equal(await apply(), exact.do[1].let.сила)

  await open(undefined, 'predicate')
  await collection('any')
  await each('кто')
  await pick('кто.активен')
  assert.equal(await apply(), 'any(цели, кто => кто.активен)')
  await open('count(цели)')
  await press('add-lambda')
  await each('кто')
  await pick('кто.активен')
  await branch('root').click()
  await press('remove-lambda')
  await press('undo')
  assert.equal(await apply(), 'count(цели, кто => кто.активен)')

  for (const key of ['sum', 'map', 'min_by', 'max_by', 'sort_by']) {
    await open(undefined)
    await collection(key)
    await each('противник')
    await pick('противник.здоровье')
    if (key === 'map') {
      await branch('root').click()
      await press('wrap')
      await op('sum')
    }
    const result = await apply()
    const call = key + '(цели, противник => противник.здоровье)'
    assert.equal(result, key === 'map' ? 'sum(' + call + ')' : call)
  }

  const chase = source.rules.types.Пост.fields.скоростьПогони.calc
  await open(chase, 'expression', { selfType: 'Пост', fields: inspection.schema.types.Пост.fields, params: {} })
  await branch('1.0.0.0').click()
  assert.equal(await control('collection-op').inputValue(), 'filter')
  await control('lambda-name').fill('дозорный')
  assert.equal(await apply(), chase.replace('враг => враг.активен', 'дозорный => дозорный.активен'))
  const name = 'элементПроверяемогоОтряда'.repeat(7)
  await open(undefined, 'predicate', { params: { [name]: 'Set<Противник>' } })
  await press('collections')
  await op('all')
  await control('collection-source').selectOption(name)
  await control('lambda-name').fill(name + 'А')
  await layout('formula-collection-long')
  await escape()
  assert.deepEqual(await calls(), [])

  const native = parse('predicate', exact.when)
  await open(native, 'predicate')
  await branch('1').click()
  await control('collection-op').selectOption('any')
  assert.deepEqual(await apply(), parse('predicate', exact.when.replace('all(', 'any(')))
  await page.evaluate(() => maker.destroy())
  assert.deepEqual(errors, [])
  console.log('All nine selectors, let value, long names, indexed chase formula and native predicate passed')
} catch (error) {
  console.error((await page.locator('body').innerText()).slice(-1800))
  await screenshot('formula-collections-failure')
  throw error
} finally {
  await browser.close()
}
