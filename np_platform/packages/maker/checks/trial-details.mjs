import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { example } from '../../../desktop/examples.js'
import { decodeProject } from '../../project/index.js'

export async function checkTrialDetails({ page, $, press, field, modal, button, source, tick,
  dirty, load, viewportCheck }) {
  const previous = page.viewportSize()
  await page.setViewportSize({ width: 1024, height: 680 })
  const rules = async (doc, type) => {
    await load(doc)
    await press('rules')
    await tick()
    await $('[data-type="' + type + '"]').click()
  }
  const trial = action => button('Проверить · ' + action).click()
  const output = modal().locator('.mk-trial-output')
  const panel = output.locator('.mk-trial-details')
  const group = key => panel.locator('[data-trial-group="' + key + '"]')
  const expand = () => panel.locator(':scope > summary').click()
  const run = async (ok = true) => {
    await button('Выполнить', modal()).click()
    await output.getByText(ok ? 'Действие выполнено' : 'Действие не выполнено', { exact: true }).waitFor()
  }
  const close = async doc => {
    await page.keyboard.press('Escape')
    await tick()
    assert.deepEqual(await source(), doc)
    assert.equal(await dirty(), false)
  }
  const layout = async key => {
    await viewportCheck(key)
    const wide = await output.locator('.mk-trial-details, .mk-trial-steps, li, .mk-trial-diff')
      .evaluateAll(rows => rows.filter(n => n.scrollWidth > n.clientWidth + 2).map(n => n.outerHTML.slice(0, 120)))
    assert.deepEqual(wide, [])
  }
  const steps = async selector => group('writes').locator(selector + ' .mk-trial-diff')
    .evaluateAll(rows => rows.map(node => [...node.children].map(c => c.textContent)))

  const guard = decodeProject(await readFile(new URL('../../../examples/guard-shift.json', import.meta.url)), 'guard-shift.json')
  guard.campaign.entities.ira.fields = { ...guard.campaign.entities.ira.fields, активации: 1 }
  await rules(guard, 'Знак')
  await trial('Передать')
  await field('target').selectOption('lev')
  await run()
  assert.equal(await panel.evaluate(n => n.open), false)
  assert.match(await output.innerText(), /Лев · Защита\s+4\s+→\s+10/)
  await expand()
  const defence = 'li[data-trial-entity="lev"][data-trial-field="защита"]'
  assert.deepEqual(await steps(defence), [['Лев · Защита', '4', '→', '7'], ['Лев · Защита', '7', '→', '10']])
  assert.equal(await group('recomputed').locator(defence).count(), 2)
  assert.equal(await group('events').locator(defence).count(), 2)
  await layout('trial-transfer')
  const find = field('Поиск в подробностях')
  await find.fill('лев защита')
  await find.press('Enter')
  assert.deepEqual(await group('writes').locator('li:visible').evaluateAll(rows => rows.map(n => n.value)), [2, 7])
  await layout('trial-defence')
  await find.fill('нетТакогоГероя')
  assert.match(await panel.innerText(), /Нет совпадений/)
  await find.clear()
  assert.equal(await group('writes').locator('li:visible').count(), 9)
  await field('target').selectOption('ira')
  assert.equal(await panel.count(), 0)
  await run(false)
  assert.equal(await panel.count(), 0)
  await close(guard)

  const outpost = await example('outpost')
  await rules(outpost, 'Стрелок')
  await trial('Залп')
  for (const name of [/Разведчик/, /Метатель/]) await modal().getByRole('checkbox', { name }).check()
  await run()
  await expand()
  assert.deepEqual(await steps('li[data-trial-field="здоровье"]'), [
    ['Разведчик · Здоровье', '8', '→', '5'], ['Метатель · Здоровье', '9', '→', '6'],
  ])
  await layout('trial-volley')
  await close(outpost)

  // An author testing a watch rotation sees the real receipt limits and a
  // misconfigured signal handler. A log-only action has no extra panel.
  const hero = guard.rules.types.Герой
  const ira = guard.campaign.entities.ira
  const ids = Array.from({ length: 66 }, (_, i) => 'пост' + (i + 1))
  hero.relations.смена = 'Set<Герой>'
  ira.relations.смена = ids
  ira.fields.активации = 0
  for (const id of ids) guard.campaign.entities[id] = { type: 'Герой', relations: { знак: 'badge' } }
  hero.actions.Смена = { do: [{ for_each: 'self.смена', as: 'пост', do: ['пост.силы -= 1'] }] }
  hero.actions.Донести = { do: ["log('Всё тихо')"] }
  hero.actions.Сигнал = { do: ["emit(self, 'сигнал')"] }
  hero.triggers.Эхо = { event: 'сигнал', do: ['self.силы += 4 / self.активации', "emit(self, 'сигнал')"] }
  await rules(guard, 'Герой')
  await trial('Смена')
  await run()
  await expand()
  for (const key of ['writes', 'recomputed', 'events']) {
    assert.equal(await group(key).locator('li').count(), 64)
    assert.match(await group(key).locator('summary').innerText(), /64 из 66/)
    assert.match(await group(key).locator('.mk-hint').textContent(), /за пределами отчёта · 2/)
  }
  await find.fill('пост64')
  assert.equal(await group('writes').locator('li:visible').count(), 1)
  // Escape in a populated search control clears the filter first.
  await find.press('Escape')
  assert.equal(await find.inputValue(), '')
  assert.equal(await group('writes').locator('li:visible').count(), 64)
  assert.match(await group('writes').locator('summary').innerText(), /64 из 66/)
  await close(guard)
  await trial('Сигнал')
  await run()
  await expand()
  await group('warnings').locator('summary').click()
  await group('suppressed').locator('summary').click()
  assert.match(await group('warnings').innerText(), /деление на ноль/)
  assert.match(await group('suppressed').innerText(), /Ира[\s\S]*triggers\.Эхо/)
  await layout('trial-signal')
  await close(guard)
  await trial('Донести')
  await run()
  assert.match(await output.innerText(), /Всё тихо/)
  assert.equal(await panel.count(), 0)
  await close(guard)
  if (previous) await page.setViewportSize(previous)
}
