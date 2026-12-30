import test from 'node:test'
import assert from 'node:assert/strict'
import { table } from '../qa/table.js'
import { expedition } from '../qa/expedition.js'
import { assign, cell, edit, hide, image, layer, move, place, route, visual } from '../qa/portals.js'

const price = amount => [{ id: 'ira', field: 'силы', amount }]
const paint = (x, y, visibility) => ({ kind: 'paint', cells: [cell(x, y)], visibility })

test('Выдача текстур только для видимых частей слоя. Фон под туманом недоступен даже через другую ссылку', () => {
  const p = expedition()
  const { scene, ui } = p.campaign
  for (const id of ['фон', 'узор', 'засада']) p.assets[id] = { ...image }
  scene.map.background = 'фон'
  ui.entities.ira.portrait = 'фон'
  scene.zones = [
    layer('water', [cell(1, 2), cell(10, 2)], { cost: 3 }, { visual: { ...visual, texture: 'узор' } }),
    layer('copy', [cell(1, 2)], {}, { visual: { ...visual, texture: 'фон' } }),
    layer('noInk', [cell(1, 2)], {}, { visual: { ...visual, texture: 'засада', opacity: 0 } }),
    layer('secret', [cell(1, 2)], { properties: { пароль: 'только у ведущего' } },
      { hidden: true, visual: { ...visual, texture: 'засада' } }),
  ]
  const t = table(p)
  assert.equal(t.view().map.zones, undefined)
  const gm = t.view('gm')
  assert.equal(gm.map.zones[1].visual.texture, 'фон')
  assert.equal(gm.map.zones[3].hidden, true)
  t.send(assign())
  t.send(assign('lev', 'b'))
  const a = t.view()
  assert.deepEqual(a.map.zones[0].cells, [cell(1, 2)])
  assert.equal(a.map.zones[0].visual.texture, 'узор')
  assert.equal(a.map.background, undefined)
  assert.equal(a.entities.ira.portrait, undefined)
  assert.deepEqual(a.map.zones[1].visual, visual)
  assert.equal(a.map.zones[2].visual, undefined)
  assert.doesNotMatch(JSON.stringify(a), /фон|secret|засада|пароль|только у ведущего/)
  assert.deepEqual(t.view('b').map.zones, [{ ...a.map.zones[0], cells: [cell(10, 2)] }])
  t.send(place(7, 2))
  assert.equal(t.view().map.fog.rows[2][1], '1')
  assert.equal(t.view().map.zones, undefined)
  t.send(paint(1, 2, 'show'))
  assert.equal(t.view('observer').map.zones[0].visual.texture, 'узор')
  t.send(hide('water'))
  assert.ok(!t.view().map.zones.some(z => z.id === 'water'))
  t.send({ kind: 'undoBrush' })
  assert.equal(t.view().map.zones[0].visual.texture, 'узор')
  t.reopen()
  assert.equal(t.view().map.zones[0].visual.texture, 'узор')
  assert.equal(t.view().map.zones[1].visual.texture, undefined)
})

test('У скрытого слоя действуют ловушка и стоимость. В check, cells, route, журнал и состояние гостя не попадают детали', () => {
  const p = expedition()
  const { scene } = p.campaign
  delete scene.map.fog
  const hero = p.rules.types.Техник
  hero.actions.Шаг.cost.силы = 'inZone("gas", x, y) ? 2 : 1'
  hero.actions.Шаг.when = 'terrainAt(x, y) == "g" && рядом(self,x,y)'
  hero.triggers.Вдох = { event: 'вдохнуть', do: [
    'self.сигналы += zoneValue("сила", 0) + (inZone("gas") ? 100 : 0)',
  ] }
  scene.zones = [layer('gas', [cell(2, 2)], {
    events: { enter: 'вдохнуть' }, properties: { сила: 3, пароль: 'закрытый текст' },
  }, { hidden: true, label: 'Ядовитая полоса' })]
  const t = table(p)
  const walk = move(2, 2)
  assert.equal(t.check(walk).ok, false)
  t.send(assign())
  const cells = { kind: 'cells', actor: 'ira', action: 'Шаг', cells: [cell(2, 2)] }
  const guest = t.check(walk)
  assert.deepEqual(guest, { ok: true, costs: [] })
  assert.deepEqual(t.check(walk, 'gm').costs, price(2))
  assert.deepEqual(t.check(cells).cells, [{ ...cell(2, 2), costs: [] }])
  assert.deepEqual(t.check(route(3, 2)).costs, [])
  assert.deepEqual(t.check(route(3, 2), 'gm').costs, price(3))
  const state = t.send(walk, 'a')
  assert.equal(state.entities.ira.fields.сигналы, 103)
  assert.equal(state.map.zones, undefined)
  for (const view of [state, t.view('b')])
    assert.doesNotMatch(JSON.stringify(view), /gas|Ядовитая|вдохнуть|сила"|пароль|закрытый текст|zoneEvent|receipts/)
  const receipt = t.save().journal.at(-1).receipts.find(r => r.zoneEvent)
  assert.deepEqual(receipt.events[0].value, { zone: 'gas', label: 'Ядовитая полоса', properties: { сила: 3, пароль: 'закрытый текст' } })
  t.send(place(1, 2))
  t.send(hide('gas', false))
  assert.deepEqual(t.check(walk).costs, price(2))
  assert.equal(t.view().map.zones[0].logic, undefined)
  t.reopen()
  assert.equal(t.view('gm').entities.ira.fields.сигналы, 103)
})

test('Старая функция проекта с именем операции карты сохраняет приоритет для вычисления и показа цены', () => {
  const p = expedition()
  const { functions, types } = p.rules
  functions.inZone = { params: { название: 'String' }, calc: '2' }
  functions.terrainAt = { params: { x: 'Number', y: 'Number' }, calc: '1' }
  types.Техник.actions.Шаг.cost.силы = 'inZone("gas") + terrainAt(10,4)'
  p.campaign.scene.zones = [layer('gas', [cell(2, 2)], {}, { hidden: true })]
  const t = table(p)
  t.send(assign())
  assert.deepEqual(t.check(move(2, 2)).costs, price(3))
  assert.deepEqual(t.check(move(2, 2), 'gm').costs, price(3))
  t.send(move(2, 2), 'a')
  t.reopen()

  // Проверка доступа внутри старой функции также остаётся в силе.
  functions.terrainAt = { params: { кто: 'Техник' }, calc: 'кто.расход' }
  types.Техник.fields.расход = 2
  p.campaign.ui.fields.Техник.расход = { visibility: 'private' }
  types.Техник.actions.Шаг.cost.силы = 'terrainAt(self)'
  const secret = table(p)
  secret.send(assign())
  assert.deepEqual(secret.check(move(2, 2)).costs, [])
  assert.deepEqual(secret.check(move(2, 2), 'gm').costs, price(2))
})

test('Проверка цены не читает закрытое покрытие или подменённую матрицу сквозь открытый слой', () => {
  const p = expedition()
  const { scene } = p.campaign
  const action = p.rules.types.Техник.actions.Шаг
  action.cost.силы = 'terrainAt(11,3) == "X" ? 3 : 1'
  const t = table(p)
  t.send(assign())
  assert.deepEqual(t.check(move(2, 2)).costs, [])
  assert.deepEqual(t.check(move(2, 2), 'gm').costs, price(3))
  t.send(paint(11, 3, 'show'))
  assert.deepEqual(t.check(move(2, 2)).costs, price(3))
  t.send(paint(11, 3, 'hide'))
  assert.deepEqual(t.check(move(2, 2)).costs, [])
  action.cost.силы = 'цена(self.станция, x, y)'
  scene.zones = [layer('cover', [cell(2, 2), cell(3, 2)], { cost: 7 })]
  const under = table(p)
  under.send(assign())
  assert.equal(under.view().map.tiles[2][2], 7)
  assert.deepEqual(under.check(move(2, 2)).costs, [])
  assert.deepEqual(under.check(move(2, 2), 'gm').costs, price(1))
  under.send(edit('cover', [cell(2, 2)], true))
  assert.deepEqual(under.check(move(2, 2)).costs, price(1))
})
