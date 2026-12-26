import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { Engine } from '../script.js'
import { decodeProject } from '../packages/project/index.js'
import { example } from '../desktop/examples.js'
import { tryAction } from '../desktop/try-action.js'

const guard = decodeProject(await readFile(new URL('../examples/guard-shift.json', import.meta.url)))
const pass = { actor: 'ira', action: 'Передать', via: 'badge', args: { target: 'lev' } }

// Обе пробы стартуют с одних и тех же полей. Дополнительные строки не
// должны менять даже порядок обычной сводки или расходовать другие броски.
function compare(source, options) {
  const ordinary = tryAction(source, options)
  assert.equal(ordinary.ok, true, ordinary.message)
  assert.ok(!Object.hasOwn(ordinary, 'details'))
  const full = tryAction(source, { ...options, details: true })
  assert.deepEqual(JSON.parse(JSON.stringify(full)), full)
  const { details, ...summary } = full
  assert.deepEqual(summary, ordinary)
  return full
}

test('Смена караула · два изменения защиты за одно действие остаются двумя записями', () => {
  const source = structuredClone(guard)
  source.campaign.entities.ira.fields = { активации: 1 }
  const original = structuredClone(source)
  const { changes, details } = compare(source, pass)
  const defense = row => row.id === 'lev' && row.field === 'защита'
  assert.deepEqual(changes.filter(defense), [{ id: 'lev', field: 'защита', before: 4, after: 10 }])
  assert.deepEqual(details.writes.filter(defense), [
    { id: 'lev', field: 'защита', before: 4, after: 7 },
    { id: 'lev', field: 'защита', before: 7, after: 10 },
  ])
  assert.deepEqual(details.writes.map(row => row.id + '.' + row.field), [
    'ira.силы', 'lev.защита', 'lev.активации', 'lev.резерв', 'badge.владелец',
    'lev.страж', 'lev.защита', 'ira.страж', 'ira.защита',
  ])
  assert.deepEqual(details.recomputed, [
    'ira.силы', 'lev.защита', 'lev.активации', 'lev.резерв', 'lev.силы', 'badge.владелец',
    'lev.страж', 'lev.защита', 'ira.страж', 'ira.защита',
  ])
  assert.deepEqual(details.events, details.writes.map(({ id, field }) => ({ id, name: 'change', field })))
  assert.deepEqual(source, original)
})

test('Заслон · Залп по двум целям сохраняет порядок обхода и пересчёты без записи', async () => {
  const source = await example('outpost')
  const { details, log } = compare(source, {
    actor: 'ira', action: 'Залп', args: { цели: ['thrower', 'scout'] },
  })
  assert.match(log[0], /Метатель/)
  assert.match(log[1], /Разведчик/)
  assert.deepEqual(details, {
    writes: [
      { id: 'ira', field: 'силы', before: 3, after: 1 },
      { id: 'ira', field: 'шум', before: 0, after: 2 },
      { id: 'ira', field: 'угроза', before: 0, after: 2 },
      { id: 'thrower', field: 'здоровье', before: 9, after: 6 },
      { id: 'scout', field: 'здоровье', before: 8, after: 5 },
    ],
    recomputed: ['ira.силы', 'ira.статус', 'ira.шум', 'ira.угроза',
      'thrower.здоровье', 'thrower.жив', 'scout.здоровье', 'scout.жив'],
    events: [
      { id: 'ira', name: 'change', field: 'силы' },
      { id: 'ira', name: 'change', field: 'шум' },
      { id: 'ira', name: 'change', field: 'угроза' },
      { id: 'thrower', name: 'change', field: 'здоровье' },
      { id: 'scout', name: 'change', field: 'здоровье' },
    ],
    warnings: [], suppressed: [],
  })
})

test('Арена · для подробностей не нужен повторный выстрел, броски и журнал совпадают', async t => {
  const source = await example('arena')
  const options = { actor: 'ira', action: 'Выстрел', args: { цель: 'lev' }, seed: 1 }
  const ordinary = tryAction(source, options)
  for (const details of [false, 1, 'true', null]) {
    assert.deepEqual(tryAction(source, { ...options, details }), ordinary)
  }
  // Наблюдаем вызовы настоящего интерпретатора без подмены его результата.
  const run = t.mock.method(Engine.prototype, 'run')
  const { details, ...summary } = tryAction(source, { ...options, details: true })
  assert.equal(run.mock.callCount(), 1)
  assert.deepEqual(summary, ordinary)
  assert.deepEqual(summary.rolls.map(r => r.total), [63, 1])
  assert.deepEqual(details.writes.filter(r => r.field === 'исход').map(r => r.after), ['Промах', 'Попадание'])
  assert.deepEqual(details.events.find(e => e.name === 'Атака'), { id: 'ira', name: 'Атака' })
})

function rollCall(count) {
  const source = structuredClone(guard)
  const { entities } = source.campaign
  const отряд = Array.from({ length: count }, (_, i) => 'guard' + (i + 1))
  for (const id of отряд) entities[id] = structuredClone(entities.lev)
  const hero = source.rules.types.Герой
  hero.fields.баллы = 0
  hero.actions.Перекличка = {
    params: { отряд: 'Set<Герой>', сводка: 'String' },
    do: [{ for_each: 'отряд', as: 'боец', do: ["emit(боец, 'проверка', сводка)"] }],
  }
  // Намеренные ошибки автора. У новичков нет активаций, а повторная
  // доставка того же сообщения без остановки вызвала бы цикл.
  hero.triggers.Сверка = {
    event: 'проверка',
    do: ['self.баллы += 1 + self.защита / self.активации',
      { if: 'self.активации == 0', then: ["emit(self, 'проверка', event.value)"] }],
  }
  const options = { actor: 'ira', action: 'Перекличка', args: { отряд, сводка: 'Личные заметки' } }
  return { source, options }
}

test('Перекличка · диагностика без значений событий и внутренних цепочек вызовов', () => {
  const { source, options } = rollCall(1)
  options.args.сводка = 'Личные заметки'.repeat(1000)
  const { details } = compare(source, options)
  assert.deepEqual(details.events, [
    { id: 'guard1', name: 'проверка' },
    { id: 'guard1', name: 'change', field: 'баллы' },
    { id: 'guard1', name: 'проверка' },
  ])
  assert.deepEqual(details.suppressed, [{ id: 'guard1', path: 'types.Герой.triggers.Сверка' }])
  assert.equal(details.warnings.length, 1)
  assert.match(details.warnings[0], /деление на ноль.*Сверка/)
  assert.doesNotMatch(JSON.stringify(details), /Личные заметки|trace|payload/)
  assert.ok(JSON.stringify(details).length < 800)
})

test('Перекличка · у каждой группы свой предел 64, отдельный от сводки', () => {
  for (const count of [64, 70]) {
    const { source, options } = rollCall(count)
    const { details, omitted } = compare(source, options)
    for (const key of ['writes', 'recomputed', 'events', 'warnings', 'suppressed']) {
      assert.equal(details[key].length, 64, key)
    }
    assert.equal(details.writes.at(-1).id, 'guard64')
    assert.equal(details.recomputed.at(-1), 'guard64.баллы')
    assert.equal(details.events.at(-1).id, 'guard64')
    assert.equal(details.suppressed.at(-1).id, 'guard64')
    assert.deepEqual(omitted, count === 64 ? undefined : { changes: 6 })
    assert.deepEqual(details.omitted, count === 64 ? { events: 128 } :
      { writes: 6, recomputed: 6, events: 146, warnings: 6, suppressed: 6 })
  }
})

test('Возврат надбавки · нулевой итог не стирает обе записи и поле подавленного обработчика', () => {
  const source = structuredClone(guard)
  const hero = source.rules.types.Герой
  hero.fields.надбавка = 0
  hero.actions.Награда = { do: ['self.надбавка += 1'] }
  hero.triggers.Отмена = {
    event: 'change', field: 'надбавка', when: 'self.активации == 0', do: ['self.надбавка = 0'],
  }
  const { changes, details } = compare(source, { actor: 'ira', action: 'Награда' })
  assert.deepEqual(changes, [])
  assert.deepEqual(details.writes.map(row => [row.before, row.after]), [[0, 1], [1, 0]])
  assert.deepEqual(details.suppressed, [{ id: 'ira', path: 'types.Герой.triggers.Отмена', field: 'надбавка' }])
})

test('Маяк · детали ремонта по тем же правилам сокращают настил 128×96', async () => {
  const source = await example('lighthouse')
  const terrain = Array.from({ length: 96 }, () => Array(128).fill(1))
  source.campaign.entities.station.fields.настил = terrain
  source.rules.types.Станция.actions = {
    Ремонт: { params: { настил: 'List<List<Number>>' }, do: ['self.настил = настил'] },
  }
  const настил = structuredClone(terrain)
  настил[95][127] = 3
  const result = compare(source, { actor: 'station', action: 'Ремонт', args: { настил } })
  assert.deepEqual(result.details.writes, result.changes)
  assert.equal(result.details.writes[0].after, '[95][127] = 3')
  assert.deepEqual(result.details.events, [{ id: 'station', name: 'change', field: 'настил' }])
  assert.ok(JSON.stringify(result).length < 800)
})

test('Отказы до запуска и ошибка после броска не выдают частичного отчёта', async () => {
  function reject(source, options, code) {
    const result = tryAction(source, { ...options, details: true })
    assert.equal(result.ok, false)
    assert.equal(result.code, code)
    assert.ok(!Object.hasOwn(result, 'details'))
    assert.deepEqual(result, tryAction(source, options))
    assert.deepEqual(result.rolls, [])
    assert.deepEqual(result.changes, [])
  }
  reject(guard, { ...pass, seed: 1.5 }, 'SEED')
  reject(guard, { ...pass, via: 'spare' }, 'SOURCE')
  reject(guard, { ...pass, args: { target: 'ira' } }, 'WHEN')
  const source = structuredClone(guard)
  source.campaign.entities.ira.fields = { силы: 0 }
  reject(source, pass, 'COST')
  source.rules.types.Знак.grants.Передать.when = 'self != '
  reject(source, pass, 'SYNTAX')

  const bar = await example('barfight')
  Object.assign(bar.rules.entities.goblin.fields, { x: 2, y: 1 })
  bar.rules.types.Human.actions['Attack.Punch'].do.push('take(self.bar.fighters, target)', 'take(self.bar.fighters, target)')
  reject(bar, { actor: 'human', action: 'Attack.Punch', args: { target: 'goblin' } }, 'MISSING_ITEM')
})
