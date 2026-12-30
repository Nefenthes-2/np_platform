import assert from 'node:assert/strict'
import test from 'node:test'
import { table } from '../../engine/qa/table.js'
import { expedition } from '../../engine/qa/expedition.js'
import { targets } from '../ui/widgets.js'
import { contextOffers } from '../ui/context.js'

function encounter() {
  const p = expedition()
  const { scene, ui, entities } = p.campaign
  delete scene.map.fog
  entities.lev.fields.x = 2
  Object.assign(ui.entities.lev, { visibility: 'private', description: 'Сигнал разведки' })
  p.rules.types.Техник.actions.Выбрать = { params: { кто: 'Техник?' }, do: ['self.сигналы += 1'] }
  p.rules.types.Техник.actions.Собрать = { params: { кто: 'Set<Объект>' }, do: ['self.сигналы += 1'] }
  p.rules.types.Техник.actions.Записать = { params: { слово: 'String' }, do: ['self.сигналы += 1'] }
  const game = table(p)
  game.send({ kind: 'assign', actor: 'ira', player: 'a' })
  const view = game.view()
  return { game, view, e: Object.values(view.entities).find(x => x.anonymous) }
}

test('Адрес закрытой карты не показывает тип, имя или лист цели в списках Runner', () => {
  const { view, e } = encounter()
  assert.ok(e)
  assert.ok(!targets(view).some(x => x.id === e.id))
  for (const type of ['Техник', 'Объект', 'Щит']) {
    const row = targets(view, type, true).find(x => x.id === e.id)
    assert.equal(row.label, 'Неизвестная фигура · 2, 2')
    assert.equal(row.type, '')
    assert.doesNotMatch(JSON.stringify(row), /Лев|Сигнал разведки|\blev\b/i)
  }
  assert.equal(e.label, '')
})

test('По видимому месту можно выбрать закрытую цель, включая группу, только для параметра-ссылки', () => {
  const { game, view, e } = encounter()
  const items = contextOffers(view, view.entities.ira, { ...e.position, entity: e, cost: 1 })
  const by = new Map(items.map(item => [item.action.name, item]))
  assert.deepEqual(by.get('Выбрать').args, { кто: e.id })
  assert.deepEqual(by.get('Собрать').args, { кто: [e.id] })
  assert.equal(by.has('Записать'), false)
  const hit = target => ({ kind: 'action', actor: 'ira', action: 'Метка', args: { цель: target } })
  assert.equal(game.check(hit('lev')).ok, false)
  assert.equal(game.check(hit(by.get('Метка').args.цель)).ok, true)
  assert.equal(game.check({ ...hit(e.id), action: 'Настроить', args: by.get('Настроить').args }).ok, false)
})
