import assert from 'node:assert/strict'
import { inspect } from '../../../desktop/inspect.js'
import { newProject } from '../model.js'

export async function checkTemplates({ page, $, press, field, modal, button, source, tick,
  submit, dirty, load, viewportCheck, illustrated, library }) {
  const decorated = structuredClone(illustrated)
  decorated.campaign.ui.entities.ira.icon = 'flag'
  await load(decorated)
  await press('entities')
  await $('[data-entity="ira"]').click()
  await press('export-entity')
  await $('.mk-toast').filter({ hasText: 'Сохранена заготовка' }).waitFor()
  assert.equal(await dirty(), false)
  const target = structuredClone(library)
  target.campaign.entities.док = structuredClone(target.campaign.entities.station)
  assert.deepEqual(inspect(target).errors, [])
  await load(target)
  await press('entities')
  await press('import-entity')
  assert.equal(await field('Новый ID сущности').inputValue(), 'ira_2')
  await field('Новый ID сущности').fill('lev')
  await modal().locator('button[type=submit]').click()
  await modal().locator('[role=alert]').filter({ hasText: 'ID уже используется' }).waitFor()
  await field('Новый ID сущности').fill('второй')
  const station = field('Вместо «station»')
  assert.deepEqual(await station.locator('option').evaluateAll(nodes => nodes.map(n => n.value)), ['', 'station', 'док'])
  await station.selectOption('док')
  await modal().locator('summary').filter({ hasText: /^x ·/ }).click()
  await field('Значение · x').fill('4')
  assert.equal(await modal().locator('img').count(), 1)
  await page.setViewportSize({ width: 1024, height: 680 })
  await viewportCheck('template-preview')
  await submit()
  const changed = await source()
  assert.deepEqual(inspect(changed).errors, [])
  assert.equal(changed.campaign.entities.второй.type, 'Техник')
  assert.equal(changed.campaign.entities.второй.fields.x, 4)
  assert.equal(changed.campaign.entities.второй.relations.станция, 'док')
  const portrait = changed.campaign.ui.entities.второй.portrait
  assert.equal(changed.campaign.ui.entities.второй.icon, 'flag')
  assert.equal(await $('[data-entity="второй"] img').count(), 1)
  assert.deepEqual(changed.assets[portrait], illustrated.assets.ira)
  assert.deepEqual(changed.campaign.scene, target.campaign.scene)
  assert.equal(await $('[data-entity="второй"]').getAttribute('aria-pressed'), 'true')
  await button('Разместить', $('.mk-inspector')).click()
  await $('[data-cell="4,2"]').click()
  await tick()
  const placed = await source()
  assert.equal(placed.campaign.entities.второй.fields.y, 2)
  assert.ok(placed.campaign.scene.map.pieces.includes('второй'))
  assert.deepEqual(inspect(placed).errors, [])
  await press('undo')
  await tick()
  assert.deepEqual(await source(), changed)
  await press('undo')
  await tick()
  assert.deepEqual(await source(), target)
  assert.equal(await dirty(), false)

  await press('entities')
  await page.evaluate(() => {
    const pick = api.pickEntity
    api.pickEntity = async () => { api.pickEntity = pick; return null }
  })
  await press('import-entity')
  assert.equal(await $('dialog[open]').count(), 0)
  assert.deepEqual(await source(), target)
  await page.evaluate(() => {
    const importEntity = api.importEntity
    api.importEntity = async (...args) => {
      api.importEntity = importEntity
      const result = await importEntity(...args)
      return new Promise(resolve => { window.completeImport = () => resolve(result) })
    }
  })
  await press('import-entity')
  await modal().locator('button[type=submit]').click()
  await page.waitForFunction(() => !!window.completeImport)
  await button('Отмена', modal()).click()
  await page.evaluate(() => window.completeImport())
  await tick()
  assert.deepEqual(await source(), target)
  const other = newProject('Новый порт', 'port')
  other.rules.types = { Техник: { fields: { x: '', y: 0, запас: { type: 'Number' } },
    relations: { станция: 'Станция' } }, Станция: {} }
  other.campaign.entities.порт = { type: 'Станция' }
  await load(other)
  await press('entities')
  await press('import-entity')
  await field('Вместо «station»').selectOption('порт')
  await field('Значение · x').fill('Левый причал')
  await field('Значение · запас').fill('8')
  await submit()
  const adapted = (await source()).campaign.entities.ira
  assert.deepEqual(adapted.fields, { x: 'Левый причал', y: 1, запас: 8 })
  assert.equal(adapted.relations.станция, 'порт')
  await load(newProject())
  await press('entities')
  await press('import-entity')
  await modal().getByText(/нужен конкретный тип/).waitFor()
  await button('К правилам', modal()).click()
  await tick()
  assert.equal(await dirty(), false)
  console.log('Real .npent, compatible links, ID, fields, portrait, placement, cancellation and atomic undo passed')
}
