import assert from 'node:assert/strict'
import { example } from '../../../desktop/examples.js'
import { compileProject } from '../../../script.js'
import { buildProject } from '../../project/index.js'

export async function checkPriorities({ page }) {
  const viewport = page.viewportSize()
  await page.setViewportSize({ width: 1024, height: 680 })
  const $ = selector => page.locator(selector)
  const modal = () => $('dialog[open]').last()
  const field = label => modal().getByLabel(label, { exact: true })
  const key = name => $('[data-priority="' + name + '"]')
  const command = name => $('[data-maker="' + name + '"]')
  const remove = name => key(name).locator('[data-maker="priority-remove"]').click()
  const source = () => page.evaluate(() => maker.source())
  const wait = n => page.waitForFunction(count =>
    document.querySelectorAll('dialog[open]').length === count &&
    !document.querySelector('[data-maker="inspect"]').textContent.includes('…'), n)
  const apply = async n => { await modal().locator('button[type="submit"]').click(); await wait(n) }
  const cancel = async n => { await page.keyboard.press('Escape'); await wait(n) }
  const layout = async () => {
    const overflow = await page.evaluate(() => [...document.querySelectorAll(
      '.mk-priority-section,.mk-modal-body,.mk-modal-foot,.mk-priority-section .mk-record')]
      .filter(n => n.scrollWidth > n.clientWidth + 2).map(n => n.className))
    assert.deepEqual(overflow, [])
  }
  const base = await example('workshop')
  const master = base.rules.types.Мастер
  master.turnPriority = 'прибавка'
  master.triggers = { Смена: { event: 'смена', priority: 'прибавка', do: ['self.энергия += 1'] } }
  master.statuses.Бонус.modifiers[0].priority = 'прибавка'
  master.statuses.Бонус.triggers = { Награда: { event: 'смена', priority: 'прибавка', do: ['self.энергия += 2'] } }
  await page.evaluate(s => maker.load(s), base)
  await command('common-rules').click()
  await command('priority-search').fill('Мастер награда')
  assert.equal(await key('прибавка').isVisible(), true)
  assert.equal(await key('множитель').isVisible(), false)
  await key('прибавка').locator('[data-maker="priority-uses"]').click()
  assert.equal(await modal().locator('[data-priority-path]').count(), 5)
  await layout()
  await cancel(1)
  await remove('прибавка')
  assert.match(await modal().innerText(), /Сначала замените/)
  assert.equal(await modal().locator('button[type="submit"]').count(), 0)
  await cancel(1)
  assert.deepEqual(await source(), base)

  await command('priority-search').fill('')
  await key('множитель').locator('.mk-item').click()
  assert.equal(await field('Имя приоритета').isEditable(), false)
  await field('Значение приоритета').fill('-1,5')
  await apply(1)
  const changed = await source()
  assert.equal(changed.rules.priorities.множитель, -1.5)
  const world = compileProject(buildProject(changed).script)
  world.apply('а', 'Бонус')
  world.apply('а', 'Удвоение')
  assert.equal(world.get('а', 'опыт'), 13)

  const long = 'ДоОткрытияМастерской'.repeat(8)
  await command('add-priority').click()
  await field('Имя приоритета').fill(long)
  await field('Значение приоритета').fill('-3.25')
  await apply(1)
  await layout()
  await cancel(0)
  const editType = () => $('.mk-main').getByLabel('Свойства типа').click()
  const editTrigger = () => $('[data-action="Смена"] .mk-item').click()
  const order = () => modal().locator('[data-priority-control]')
  await editType()
  assert.equal(await order().inputValue(), 'прибавка')
  assert.ok(await order().evaluate((control, name) =>
    [...control.list.options].some(option => option.value === name), long))
  await order().fill(long)
  await apply(0)
  await editType()
  assert.equal(await order().inputValue(), long)
  await apply(0)
  assert.equal((await source()).rules.types.Мастер.turnPriority, long)
  await editTrigger()
  assert.equal(await order().inputValue(), 'прибавка')
  await order().fill('-2.125')
  await apply(0)
  await editTrigger()
  await apply(0)
  assert.equal((await source()).rules.types.Мастер.triggers.Смена.priority, -2.125)
  await editTrigger()
  await order().fill('')
  await apply(0)
  assert.equal(Object.hasOwn((await source()).rules.types.Мастер.triggers.Смена, 'priority'), false)
  await editType()
  await order().fill('прибавка')
  await apply(0)
  await command('common-rules').click()
  await remove(long)
  await cancel(1)
  assert.equal((await source()).rules.priorities[long], -3.25)
  await remove(long)
  await apply(1)
  assert.equal(Object.hasOwn((await source()).rules.priorities, long), false)
  buildProject(await source())
  await cancel(0)
  if (viewport) await page.setViewportSize(viewport)
}
