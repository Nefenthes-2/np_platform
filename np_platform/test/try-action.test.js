import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { decodeProject } from '../packages/project/index.js'
import { example } from '../desktop/examples.js'
import { signalEdition } from '../desktop/signal-demo.js'
import { tryAction } from '../desktop/try-action.js'

const guard = decodeProject(await readFile(new URL('../examples/guard.json', import.meta.url)))
const stance = { actor: 'ira', action: 'Страж.Стойка' }
const punch = { actor: 'human', action: 'Attack.Punch', args: { target: 'goblin' } }

function preview(source, request) {
  const result = tryAction(source, request)
  assert.deepEqual(JSON.parse(JSON.stringify(result)), result)
  return result
}

function refused(result, code) {
  assert.equal(result.ok, false)
  assert.equal(result.code, code)
  assert.ok(result.path && result.message)
  for (const key of ['costs', 'changes', 'statuses', 'log', 'rolls']) assert.deepEqual(result[key], [])
}

async function closeCombat() {
  const source = await example('barfight')
  Object.assign(source.rules.entities.goblin.fields, { x: 2, y: 1 })
  return source
}

test('Маяк · передача ключа проверяет расстояние, списывает силы и меняет связь только в пробе', async () => {
  const source = await example('lighthouse')
  const request = { actor: 'ira', action: 'Передать', args: { target: 'lev' } }
  refused(preview(source, request), 'WHEN')
  source.campaign.entities.lev.fields.x = 1
  const original = structuredClone({ source, request })
  const result = preview(source, request)
  assert.deepEqual(result, {
    ok: true, seed: 1, costs: [{ id: 'ira', field: 'силы', amount: 1 }],
    changes: [
      { id: 'ira', field: 'силы', before: 4, after: 3 },
      { id: 'key', field: 'owner', before: 'ira', after: 'lev' },
    ],
    rolls: [], log: [], statuses: [],
  })
  assert.deepEqual(preview(source, request), result)
  assert.deepEqual({ source, request }, original)

  // Если правило возвращает оплату, цена остаётся в check, итоговой траты нет.
  source.rules.types.Ключ.grants.Передать.do.push('self.силы += 1')
  const refunded = preview(source, request)
  assert.deepEqual(refunded.costs, result.costs)
  assert.deepEqual(refunded.changes, [result.changes[1]])
})

test('Barfight · начальное зерно воспроизводит удар, даже после пробы с другим зерном', async () => {
  const source = await closeCombat()
  const hit = seed => preview(source, { ...punch, seed })
  const first = hit(42)
  assert.equal(first.seed, 42)
  assert.deepEqual(first.rolls, [{ sides: 6, dice: [4], bonus: 0, total: 4 }])
  assert.deepEqual(first.costs, [{ id: 'human', field: 'AP', amount: 2 }])
  assert.deepEqual(first.changes, [
    { id: 'human', field: 'AP', before: 4, after: 2 },
    { id: 'goblin', field: 'HP', before: 16, after: 10 },
  ])
  const other = hit(0)
  assert.equal(other.seed, 0)
  assert.deepEqual(other.rolls[0].dice, [2])
  assert.deepEqual(hit(42), first)
})

test('Barfight · без turn_start не хватает AP, начальные поля берутся из верхнего слоя проекта', async () => {
  const source = await closeCombat()
  const human = structuredClone(source.rules.entities.human)
  human.fields.AP = 1
  source.packs.push({ id: 'injury', version: '1', entities: { human } })
  const failed = preview(source, punch)
  refused(failed, 'COST')
  assert.match(failed.path, /cost\.AP$/)
  source.campaign.entities.human = structuredClone(source.rules.entities.human)
  assert.equal(preview(source, punch).ok, true)
})

test('Знак стража · выдача стойки, цена у источника, модификатор защиты и активация', () => {
  const source = structuredClone(guard)
  refused(preview(source, stance), 'ACTION')
  source.campaign.entities.badge.relations.владелец = 'ira'
  const result = preview(source, stance)
  assert.deepEqual(result.costs, [{ id: 'badge', field: 'заряды', amount: 1 }])
  assert.deepEqual(result.statuses, [
    { id: 'ira', status: 'Стойка', before: null, after: { stacks: 1, remaining: 2 } },
  ])
  assert.deepEqual(result.changes, [
    { id: 'badge', field: 'заряды', before: 2, after: 1 },
    { id: 'ira', field: 'защита', before: 7, after: 9 },
    { id: 'ira', field: 'активации', before: 0, after: 1 },
  ])
  refused(preview(source, { ...stance, actor: 'lev' }), 'ACTION')
  source.campaign.entities.badge.fields = { заряды: 0 }
  const failed = preview(source, stance)
  refused(failed, 'COST')
  assert.equal(failed.path, 'types.Знак.grants.Страж.Стойка.cost.source.заряды')
})

test('Два знака · via сверяется с фактическим источником до проверки стоимости', () => {
  const source = structuredClone(guard)
  const { entities } = source.campaign
  entities.badge.relations.владелец = 'ira'
  entities.spare = structuredClone(entities.badge)
  const spare = { ...stance, via: 'spare' }
  const chosen = preview(source, { ...stance, via: 'badge' })
  assert.equal(chosen.ok, true)
  assert.deepEqual(chosen, preview(source, stance))
  refused(preview(source, spare), 'SOURCE')

  entities.badge.fields = { заряды: 0 }
  refused(preview(source, stance), 'COST')
  refused(preview(source, spare), 'SOURCE')
  entities.badge.relations.владелец = 'lev'
  assert.deepEqual(preview(source, spare).costs, [{ id: 'spare', field: 'заряды', amount: 1 }])
})

test('Собственная стойка героя перекрывает одноимённое действие знака', () => {
  const source = structuredClone(guard)
  source.campaign.entities.badge.relations.владелец = 'ira'
  source.rules.types.Герой.actions = { 'Страж.Стойка': { do: ["log('Своя стойка')"] } }
  const result = preview(source, { ...stance, via: 'badge' })
  refused(result, 'SOURCE')
  assert.equal(result.path, 'via')
  assert.match(result.message, /другой источник.*исполнителя/)
  assert.deepEqual(preview(source, stance).log, ['Своя стойка'])
})

test('Знак стража · продление стойки и её снятие триггером при передаче знака', () => {
  const source = structuredClone(guard)
  source.campaign.entities.badge.relations.владелец = 'ira'
  const before = { stacks: 1, remaining: 1 }
  source.campaign.entities.ira.statuses = { Стойка: before }
  source.rules.types.Знак.grants.Передать = {
    params: { кому: 'Герой' }, do: ['source.владелец = кому'],
  }
  assert.deepEqual(preview(source, stance).statuses, [
    { id: 'ira', status: 'Стойка', before, after: { stacks: 1, remaining: 2 } },
  ])
  const result = preview(source, { actor: 'ira', action: 'Передать', args: { кому: 'lev' } })
  assert.deepEqual(result.statuses, [{ id: 'ira', status: 'Стойка', before, after: null }])
  assert.deepEqual(result.changes.filter(x => x.field === 'защита' && x.id === 'ira'), [
    { id: 'ira', field: 'защита', before: 9, after: 4 },
  ])
})

test('Северный тракт · ракетница меняет зрение и счётчик без продвижения сцены', async () => {
  const source = signalEdition(await example('expedition'))
  const result = preview(source, { actor: 'ira', action: 'Сигнал' })
  assert.deepEqual(result.statuses, [
    { id: 'ira', status: 'Подсветка', before: null, after: { stacks: 1, remaining: null } },
  ])
  assert.deepEqual(result.log, ['Осталось ракет 1'])
  assert.deepEqual(result.changes.find(x => x.field === 'зрение'),
    { id: 'ira', field: 'зрение', before: 8, after: 11 })
  assert.deepEqual(result.changes.find(x => x.field === 'сигнал'),
    { id: 'ira', field: 'сигнал', before: 0, after: 6 })
})

test('Арена · броски и журнал остаются в порядке команд, промежуточный промах не попадает в итог', async () => {
  const source = await example('arena')
  const result = preview(source, { actor: 'ira', action: 'Выстрел', args: { цель: 'lev' } })
  assert.deepEqual(result.rolls, [
    { sides: 100, dice: [63], bonus: 0, total: 63 },
    { sides: 6, dice: [1], bonus: 0, total: 1 },
  ])
  assert.match(result.log[0], /Выстрел/)
  assert.match(result.log[1], /Попадание/)
  assert.deepEqual(result.changes.filter(x => x.field === 'исход'), [
    { id: 'ira', field: 'исход', before: '—', after: 'Попадание' },
  ])
  assert.deepEqual(result.statuses, [])
})

test('Barfight · ошибка в конце действия не выдаёт частичные траты, бросок и журнал', async () => {
  const source = await closeCombat()
  source.rules.types.Human.actions['Attack.Punch'].do.push(
    "log('Удар', target.HP)", 'take(self.bar.fighters, target)', 'take(self.bar.fighters, target)',
  )
  const original = structuredClone(source)
  const result = preview(source, punch)
  refused(result, 'MISSING_ITEM')
  assert.match(result.path, /do\[3\]\.take$/)
  assert.deepEqual(source, original)
})

test('Маяк · смена настила вне очереди показывает последнюю клетку 128×96 без полной матрицы', async () => {
  const source = await example('lighthouse')
  const terrain = Array.from({ length: 96 }, () => Array(128).fill(1))
  source.campaign.entities.station.fields.настил = terrain
  source.rules.types.Станция.actions = {
    Ремонт: {
      params: { настил: 'List<List<Number>>' },
      do: ['self.настил = настил', "log('После работ', self.настил)"],
    },
  }
  const args = { настил: structuredClone(terrain) }
  args.настил[95][127] = 3
  const result = preview(source, { actor: 'station', action: 'Ремонт', args })
  assert.deepEqual(result.changes, [
    { id: 'station', field: 'настил', before: '[95][127] = 1', after: '[95][127] = 3' },
  ])
  assert.match(result.log[0], /ещё \d+ симв\./)
  assert.ok(JSON.stringify(result).length < 800)
  assert.equal(terrain[95][127], 1)
  assert.equal(args.настил[95][127], 3)
})

test('Почтовый двор · ошибки сборки, типа аргумента и зерна возвращаются как данные', async () => {
  const source = await example('parcel')
  const request = { actor: 'ira', action: 'Подпись', args: { имя: 'Сокол' } }
  const invalid = preview(source, { ...request, args: { имя: 12 } })
  refused(invalid, 'TYPE')
  assert.equal(invalid.path, 'types.Курьер.actions.Подпись.params.имя')
  refused(preview(source, { ...request, seed: NaN }), 'SEED')
  source.rules.types.Курьер.actions.Подпись.when = 'self.оформление &&'
  const broken = preview(source, request)
  refused(broken, 'SYNTAX')
  assert.equal(broken.path, 'rules.types.Курьер.actions.Подпись.when')
})

test('Почтовый двор · у длинных позывных видна разница в конце строки', async () => {
  const source = await example('parcel')
  const prefix = 'Дальняя застава '.repeat(24)
  source.campaign.entities.ira.fields.позывной = prefix + 'I'
  const result = preview(source, { actor: 'ira', action: 'Подпись', args: { имя: prefix + 'II' } })
  const name = result.changes.find(row => row.field === 'позывной')
  assert.match(name.before, /симв\.\) ….*застава I$/)
  assert.match(name.after, /симв\.\) ….*застава II$/)
})

test('Заслон · залп по двум целям обрабатывает коллекцию в переданном порядке', async () => {
  const source = await example('outpost')
  const args = { цели: ['thrower', 'scout'] }
  const result = preview(source, { actor: 'ira', action: 'Залп', args })
  assert.deepEqual(result.changes.filter(x => x.field === 'здоровье'), [
    { id: 'thrower', field: 'здоровье', before: 9, after: 6 },
    { id: 'scout', field: 'здоровье', before: 8, after: 5 },
  ])
  assert.match(result.log[0], /Метатель/)
  assert.match(result.log[1], /Разведчик/)
  assert.deepEqual(args.цели, ['thrower', 'scout'])
})

test('Построение отряда · число пропущенных строк считается отдельно для каждого списка', () => {
  const source = structuredClone(guard)
  const отряд = Array.from({ length: 70 }, (_, i) => 'guardian' + (i + 1))
  const { entities } = source.campaign
  for (const id of отряд) entities[id] = structuredClone(entities.lev)
  source.rules.types.Герой.actions = {
    Построение: {
      params: { отряд: 'Set<Герой>' },
      do: [{ for_each: 'отряд', as: 'воин', do: [
        "apply(воин, 'Стойка')", "log('Готовность', воин, roll('1d6'))",
      ] }],
    },
  }
  const result = preview(source, { actor: 'ira', action: 'Построение', args: { отряд } })
  assert.deepEqual(result.omitted, { changes: 76, rolls: 6, log: 6, statuses: 6 })
  for (const key of Object.keys(result.omitted)) assert.equal(result[key].length, 64)
  assert.equal(result.statuses.at(-1).id, 'guardian64')
  assert.match(result.log.at(-1), /guardian64/)
})
