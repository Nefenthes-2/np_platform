import test from 'node:test'
import assert from 'node:assert/strict'
import { buildProject } from '../../project/index.js'
import { table } from '../qa/table.js'
import { guests } from '../qa/guests.js'
import { expedition } from '../qa/expedition.js'

const assign = (actor, player = 'a') => ({ kind: 'assign', actor, player })
const shot = (action = 'Удар', цель = 'guard') => ({ kind: 'action', actor: 'archer', action, args: { цель } })
const price = (amount, field = 'силы', id = 'archer') => ({ id, field, amount })

function scenario(access = 'private') {
  return {
    format: 1, id: 'armor', name: 'Пробой', version: '1.0.0',
    rules: {
      types: {
        Боец: {
          fields: {
            x: 0, y: 1, силы: 60, патроны: 8, здоровье: 10, броня: 17,
            порог: { type: 'Number', calc: 'self.броня + 1' },
          },
          relations: { напарник: 'Боец?' },
          actions: {
            Удар: { params: { цель: 'Боец' }, cost: { силы: 'цель.броня' }, do: ['цель.здоровье -= 1'] },
            Стрела: { params: { цель: 'Боец' }, cost: { силы: 2, патроны: 1 }, do: ['цель.здоровье -= 1'] },
            Приказ: { cost: { силы: 'self.напарник.броня' }, do: [] },
          },
        },
      },
    },
    campaign: {
      entities: {
        archer: { type: 'Боец', relations: { напарник: 'guard' } },
        guard: { type: 'Боец', fields: { x: 1 } },
        ally: { type: 'Боец', fields: { x: 2 } },
      },
      scene: {
        id: 'дуэль', mode: 'free', participants: ['archer', 'guard', 'ally'],
        map: { x: 'x', y: 'y', terrain: [[1, 1, 1, 1], [1, 1, 1, 1]], pieces: ['archer', 'guard', 'ally'] },
      },
      ui: {
        entities: { archer: { team: 'Запад' }, guard: { team: 'Восток' }, ally: { team: 'Восток' } },
        fields: { Боец: { броня: { visibility: access } } },
        actions: { Удар: { input: { kind: 'entity', param: 'цель' } } },
      },
    },
  }
}

test('Прогноз не показывает броню цели и напарника. Сам удар оплачивается один раз', () => {
  const t = table(scenario())
  const hit = shot()
  assert.equal(t.check(hit).code, 'CONTROL')
  t.send(assign('archer'))
  const before = t.save()
  const privateQuote = { ok: true, costs: [] }
  assert.equal(t.view().entities.guard.fields.броня, undefined)
  assert.deepEqual(t.check(hit), privateQuote)
  assert.deepEqual(t.check({ kind: 'action', actor: 'archer', action: 'Приказ' }), privateQuote)
  assert.deepEqual(t.check(hit, 'gm'), { ok: true, costs: [price(17)] })
  assert.deepEqual(t.check(shot('Стрела')).costs, [price(2), price(1, 'патроны')])
  assert.deepEqual(t.save(), before)
  const after = t.send(hit, 'a')
  assert.equal(after.entities.archer.fields.силы, 43)
  assert.equal(after.entities.guard.fields.здоровье, 9)
  assert.equal(after.revision, before.revision + 1)
})

test('Цена по полю цели следует за назначением, союзом и подтверждением после загрузки', () => {
  for (const [access, outside, ally, own] of [
    ['public', true, true, true], ['protected', false, true, true],
    ['owner', false, false, true], ['private', false, false, false], ['gm', false, false, false],
  ]) {
    const t = table(scenario(access))
    const verify = allowed => {
      const expected = { ok: true, costs: allowed ? [price(17)] : [] }
      assert.deepEqual(t.check(shot()), expected, access)
      assert.deepEqual(t.check({ kind: 'action', actor: 'archer', action: 'Приказ' }), expected, access)
      assert.deepEqual(t.check(shot(), 'gm').costs, [price(17)])
    }
    t.send(assign('archer'))
    t.send(assign('guard', 'b'))
    verify(outside)
    t.send(assign('ally'))
    verify(ally)
    t.send(assign('guard'))
    verify(own)
    t.reopen()
    assert.equal(t.check(shot()).code, 'CONTROL')
    t.send(assign('archer'))
    verify(outside)
    t.send(assign('guard'))
    verify(own)
    t.send(assign('guard', null))
    verify(outside)
  }
})

test('При смешанной оплате скрывается только зависимое списание, включая сумму по одному ресурсу', () => {
  const p = scenario()
  const { actions } = p.rules.types.Боец
  actions.Удар.cost = { силы: 1, 'self.силы': 'цель.порог', патроны: 2 }
  actions.Стрела.cost = { силы: 'цель.здоровье + 1', патроны: 1 }
  const t = table(p)
  t.send(assign('archer'))
  assert.deepEqual(t.check(shot()).costs, [price(2, 'патроны')])
  assert.deepEqual(t.check(shot(), 'gm').costs, [price(19), price(2, 'патроны')])
  assert.deepEqual(t.check(shot('Стрела')).costs, [price(11), price(1, 'патроны')])
})

test('Анонимная фигура не раскрывает стоимость по публичному полю закрытой карточки', () => {
  const p = scenario('public')
  p.campaign.ui.entities.guard.visibility = 'private'
  const t = table(p)
  t.send(assign('archer'))
  const target = Object.values(t.view().entities).find(e => e.anonymous).id
  assert.deepEqual(t.check(shot('Удар', target)), { ok: true, costs: [] })
  assert.deepEqual(t.check(shot('Стрела', target)).costs, [price(2), price(1, 'патроны')])
  assert.equal(t.check(shot()).ok, false)
  assert.equal(t.send(shot('Удар', target), 'a').entities.archer.fields.силы, 43)
})

test('TLS. У игрока без управления нет пробы. Владелец цели и противник получают разные цены', async context => {
  const { gm, a, b, one, two, send } = await guests(context, buildProject(scenario('owner')))
  assert.equal((await a.check(shot())).code, 'CONTROL')
  await send(gm, assign('archer', one.me))
  await send(gm, assign('guard', two.me))
  assert.deepEqual((await a.check(shot())).costs, [])
  assert.deepEqual((await gm.check(shot())).costs, [price(17)])
  await send(gm, assign('archer', two.me))
  assert.equal((await a.check(shot())).code, 'CONTROL')
  assert.deepEqual((await b.check(shot())).costs, [price(17)])
  await send(gm, assign('guard', null))
  assert.deepEqual((await b.check(shot())).costs, [])
  await send(b, shot())
  assert.equal(gm.status().view.entities.guard.fields.здоровье, 9)
  assert.equal(gm.status().view.entities.archer.fields.силы, 43)
})

test('Расчёт через функцию, коллекцию, get и непубличную связь не обходит доступ к полю', () => {
  const p = scenario()
  p.rules.functions = {
    оплата: { params: { кто: 'Боец' }, calc: 'кто.броня + 1' },
  }
  const { actions } = p.rules.types.Боец
  actions.Удар.cost = { силы: 'оплата(цель)' }
  actions.Обход = { params: { цель: 'Боец' }, cost: { силы: "get(цель, 'броня')" }, do: [] }
  actions.Список = { params: { цели: 'Set<Боец>' }, cost: { силы: 'sum(цели, кто => кто.броня)' }, do: [] }
  actions.Связь = { cost: { силы: 'self.напарник.здоровье' }, do: [] }
  actions.Платит = { cost: { 'self.напарник.силы': 2 }, do: [] }
  p.campaign.ui.fields.Боец.напарник = { visibility: 'private' }
  const t = table(p)
  t.send(assign('archer'))
  for (const [command, charge] of [
    [shot(), price(18)], [shot('Обход'), price(17)],
    [{ kind: 'action', actor: 'archer', action: 'Список', args: { цели: ['guard', 'ally'] } }, price(34)],
    [{ kind: 'action', actor: 'archer', action: 'Связь' }, price(10)],
    [{ kind: 'action', actor: 'archer', action: 'Платит' }, price(2, 'силы', 'guard')],
  ]) {
    assert.deepEqual(t.check(command, 'gm').costs, [charge])
    assert.deepEqual(t.check(command), { ok: true, costs: [] })
  }
})

test('Цена действия от предмета и статуса берётся из действующего источника', () => {
  const p = scenario()
  p.rules.types.Меч = {
    fields: { заряд: 3, вес: 5 }, relations: { носит: 'Боец' }, grantTo: 'носит',
    grants: { Пробой: { cost: { силы: 'source.вес', 'source.заряд': 1 }, do: [] } },
  }
  p.rules.types.Боец.statuses = {
    Стойка: {
      duration: 2, modifiers: [{ field: 'здоровье', add: 'self.броня' }],
      grants: { Пробой: { cost: { силы: 'self.здоровье' }, do: [] } },
    },
  }
  p.campaign.entities.sword = { type: 'Меч', relations: { носит: 'archer' } }
  p.campaign.ui.fields.Меч = { вес: { visibility: 'private' } }
  const t = table(p)
  const hit = { kind: 'action', actor: 'archer', action: 'Пробой' }
  const charge = price(1, 'заряд', 'sword')
  t.send(assign('archer'))
  assert.deepEqual(t.check(hit, 'gm').costs, [price(5), charge])
  assert.deepEqual(t.check(hit).costs, [charge])
  t.send({ kind: 'apply', actor: 'archer', status: 'Стойка' })
  assert.equal(t.view().entities.archer.fields.здоровье, undefined)
  assert.deepEqual(t.check(hit, 'gm').costs, [price(27)])
  assert.deepEqual(t.check(hit).costs, [])
  t.send({ kind: 'clear', actor: 'archer', status: 'Стойка' })
  assert.deepEqual(t.check(hit).costs, [charge])
})

test('Подсказки по клеткам и путь не выдают цену закрытого шага или неполный итог', () => {
  const p = scenario()
  const actor = p.rules.types.Боец
  actor.fields.обычный = { type: 'Boolean', calc: 'self.x == 0' }
  actor.actions.Шаг = {
    params: { x: 'Number', y: 'Number' },
    cost: { силы: 'self.обычный ? 1 : self.напарник.броня', патроны: 1 },
    do: ['self.x = x', 'self.y = y'],
  }
  p.campaign.entities.archer.fields = { y: 0 }
  p.campaign.ui.actions.Шаг = { input: { kind: 'cell', x: 'x', y: 'y' } }
  const t = table(p)
  t.send(assign('archer'))
  const step = { kind: 'action', actor: 'archer', action: 'Шаг', args: { x: 1, y: 0 } }
  const route = { ...step, kind: 'route', args: { x: 2, y: 0 } }
  const second = { kind: 'cells', actor: 'archer', action: 'Шаг', cells: [route.args] }
  const before = t.save()
  const plan = t.check(route)
  assert.deepEqual(t.check(step).costs, [price(1), price(1, 'патроны')])
  assert.deepEqual(plan.path, [step.args, route.args])
  assert.deepEqual(plan.costs, [price(2, 'патроны')])
  assert.deepEqual(t.check(route, 'gm').costs, [price(18), price(2, 'патроны')])
  assert.deepEqual(t.save(), before)
  t.send(step, 'a')
  assert.deepEqual(t.check(second).cells, [{ ...route.args, costs: [price(1, 'патроны')] }])
  const after = t.send(route, 'a')
  assert.equal(after.entities.archer.fields.силы, 42)
  assert.equal(after.entities.archer.fields.патроны, 6)
})

test('У «Маяка» открыта цена выбранной клетки, но не чтение другой клетки из закрытой матрицы', () => {
  for (const x of [2, 8]) {
    const p = expedition()
    p.campaign.ui.fields.Станция.настил.visibility = 'private'
    p.campaign.entities.station.fields.настил[2][2] = 2
    p.campaign.entities.station.fields.настил[2][8] = 3
    if (x === 8) p.rules.types.Техник.actions.Шаг.cost.силы = 'цена(self.станция, 8, y)'
    const t = table(p)
    t.send(assign('ira'))
    const step = { kind: 'action', actor: 'ira', action: 'Шаг', args: { x: 2, y: 2 } }
    const visible = price(2, 'силы', 'ira')
    assert.equal(t.view().map.tiles[2][2], 2)
    assert.equal(t.view().map.tiles[2][8], null)
    assert.deepEqual(t.check(step).costs, x === 2 ? [visible] : [])
    assert.deepEqual(t.check(step, 'gm').costs, x === 2 ? [visible] : [price(3, 'силы', 'ira')])
  }
})

test('Индекс Set обращается к цели после удаления повторов, включая наборы в словаре', () => {
  const p = scenario('owner')
  p.campaign.entities.archer.fields = { броня: 1 }
  const { actions } = p.rules.types.Боец
  actions.Выбор = {
    params: { цели: 'Set<Боец>' }, cost: { силы: "get(get(цели, 1), 'броня')" }, do: [],
  }
  actions.ВыборИзГруппы = {
    params: { группы: 'Map<String,Set<Боец>>' },
    cost: { силы: "get(get(get(группы, 'ряд'), 1), 'броня')" }, do: [],
  }
  const t = table(p)
  t.send(assign('archer'))
  for (const цели of [['archer', 'archer', 'guard'], ['guard', 'guard', 'archer']]) {
    const own = цели[2] === 'archer'
    for (const [action, args] of [['Выбор', { цели }], ['ВыборИзГруппы', { группы: { ряд: цели } }]]) {
      const cmd = { kind: 'action', actor: 'archer', action, args }
      assert.deepEqual(t.check(cmd, 'gm').costs, [price(own ? 1 : 17)])
      assert.deepEqual(t.check(cmd).costs, own ? [price(1)] : [])
    }
  }
})

test('Путь не публикует цену следующего шага из ещё не показанного изменения настила', () => {
  const p = expedition()
  p.campaign.scene.modes.Travel.stepStart = null
  p.rules.types.Станция.fields.смена = { type: 'List<List<Number>>' }
  const station = p.campaign.entities.station.fields
  station.смена = structuredClone(station.настил)
  station.смена[2][3] = 3
  p.rules.types.Техник.triggers.Дорога.do.push('self.станция.настил = self.станция.смена')
  const t = table(p)
  t.send(assign('ira'))
  const route = { kind: 'route', actor: 'ira', action: 'Шаг', args: { x: 3, y: 2 } }
  assert.equal(t.view().map.tiles[2][3], 1)
  assert.deepEqual(t.check(route).costs, [])
  assert.deepEqual(t.check(route, 'gm').costs, [price(4, 'силы', 'ira')])
  assert.equal(t.view().map.tiles[2][3], 1)
  assert.equal(t.send(route, 'a').map.tiles[2][3], 3)
})

test('Подготовка шага учитывает возможную передачу личной вещи во время события', () => {
  const p = scenario()
  p.rules.types.Ключ = { fields: { цена: 2 }, relations: { носит: 'Боец?' } }
  const actor = p.rules.types.Боец
  actor.relations.ключ = 'Ключ?'
  actor.triggers = {
    Передача: { event: 'передать', do: ['self.ключ.носит = self.напарник', 'self.ключ.цена = self.напарник.броня'] },
  }
  actor.actions.Шаг = {
    params: { x: 'Number', y: 'Number' }, cost: { силы: 'self.ключ.цена', патроны: 1 },
    do: ['self.x = x', 'self.y = y'],
  }
  p.campaign.entities.archer.relations.ключ = 'key'
  p.campaign.entities.key = { type: 'Ключ', relations: { носит: 'archer' } }
  p.campaign.ui.entities.key = { ownerField: 'носит' }
  p.campaign.ui.fields.Ключ = { цена: { visibility: 'owner' } }
  p.campaign.ui.actions.Шаг = { input: { kind: 'cell', x: 'x', y: 'y' } }
  p.campaign.scene.mode = 'Travel'
  p.campaign.scene.modes = { Travel: { flow: 'free', stepStart: 'передать' } }
  const t = table(p)
  t.send(assign('archer'))
  const step = { kind: 'action', actor: 'archer', action: 'Шаг', args: { x: 0, y: 0 } }
  const visible = price(1, 'патроны')
  assert.equal(t.view().entities.key.fields.цена, 2)
  assert.deepEqual(t.check(step).costs, [visible])
  assert.deepEqual(t.check(step, 'gm').costs, [price(17), visible])
  assert.equal(t.view().entities.key.fields.цена, 2)
  const after = t.send(step, 'a')
  assert.equal(after.entities.key, undefined)
  assert.equal(after.entities.archer.fields.силы, 43)
})

test('Превышение запаса по закрытой цене даёт обычный отказ и сохраняет состояние', () => {
  const p = scenario()
  p.campaign.entities.guard.fields.броня = 87
  const t = table(p)
  t.send(assign('archer'))
  const before = t.save()
  const check = t.check(shot())
  const denied = t.deny(shot(), 'a')
  assert.equal(t.check(shot(), 'gm').code, 'COST')
  assert.equal(check.code, 'RULE')
  assert.equal(denied.code, 'RULE')
  assert.equal(check.costs, undefined)
  assert.equal(check.message, denied.message)
  assert.doesNotMatch(check.message, /броня|87/)
  assert.deepEqual(t.save(), before)
})

test('Закрытый тариф не меняет подбор обхода и списание на хосте', () => {
  const p = expedition()
  p.campaign.scene.mode = 'Fight'
  p.campaign.scene.map.fog.radius = 4
  p.campaign.entities.station.fields.настил[2][2] = 2
  p.rules.types.Техник.fields.тариф = 4
  p.campaign.ui.fields.Техник.тариф = { visibility: 'private' }
  p.rules.types.Техник.actions.Шаг.cost.силы = 'цена(self.станция, x, y) == 2 ? self.тариф : self.тариф / 4'
  const t = table(p)
  t.send(assign('ira'))
  const route = { kind: 'route', actor: 'ira', action: 'Шаг', args: { x: 3, y: 2 } }
  const gm = t.check(route, 'gm')
  assert.deepEqual(gm.costs, [price(4, 'силы', 'ira')])
  const plan = t.check(route)
  assert.deepEqual(plan.path, gm.path)
  assert.equal(plan.path.length, 4)
  assert.ok(!plan.path.some(({ x, y }) => x === 2 && y === 2))
  assert.deepEqual(plan.costs, [])
  const after = t.send(route, 'a')
  assert.equal(after.entities.ira.fields.силы, 0)
  assert.deepEqual(after.entities.ira.position, route.args)
})
