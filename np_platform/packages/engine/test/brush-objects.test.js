import test from 'node:test'
import assert from 'node:assert/strict'
import { table } from '../qa/table.js'
import { expedition } from '../qa/expedition.js'

const cell = (x, y) => ({ x, y })
const assign = (actor = 'ira', player = 'a') => ({ kind: 'assign', actor, player })
const undo = { kind: 'undoBrush' }
const paint = (cells, options) => ({ kind: 'paint', cells, ...options })
const stamp = (source, options) => ({ kind: 'stamp', source, ...options })
const batch = (op, actors, extra) => ({ kind: 'batch', op, actors, ...extra })
const set = (actors, field, value) => batch('set', actors, { field, value })
const place = (x, y, actor = 'ira') => ({ kind: 'place', x, y, actor })

function refuse(t, command, user = 'gm', expected) {
  const gm = t.view('gm')
  const check = t.check(command, user)
  assert.equal(check.ok, false, JSON.stringify(command))
  const result = t.deny(command, user)
  assert.equal(result.code, check.code)
  if (expected) assert.equal(result.code, expected)
  assert.deepEqual(t.view('gm'), gm)
}

function probe(t, command) {
  const before = t.save()
  const gm = t.view('gm')
  const check = t.check(command, 'gm')
  assert.ok(check.ok, check.message)
  assert.deepEqual(t.save(), before)
  assert.deepEqual(t.view('gm'), gm)
}

test('Две копии действующего щита — настоящие цели. Управление и актёры сценария не копируются', () => {
  const t = table(expedition())
  const build = structuredClone(t.build)
  t.send(assign())
  const initial = t.view('gm')
  assert.deepEqual(initial.worldTools.stampable, ['ira', 'lev', 'panel'])
  const command = stamp('panel', { cells: [cell(2, 2), cell(1, 3)] })
  refuse(t, command, 'a', 'FORBIDDEN')
  probe(t, command)
  const gm = t.send(command)
  const [a, b] = gm.worldTools.created
  assert.ok(a && b && a !== b)
  assert.deepEqual(gm.journal.at(-1).created, [a, b])
  assert.deepEqual(gm.roster, initial.roster)
  assert.deepEqual(gm.turns, initial.turns)
  assert.equal(gm.revision, initial.revision + 1)
  for (const [i, id] of [a, b].entries()) {
    assert.equal(gm.entities[id].type, 'Щит')
    assert.deepEqual(gm.entities[id].position, command.cells[i])
    assert.equal(gm.entities[id].fields.станция, 'station')
    assert.equal(gm.entities[id].fields.записка, initial.entities.panel.fields.записка)
    assert.equal(t.view().entities[id].fields.записка, undefined)
    assert.equal(t.view('b').entities[id], undefined)
    assert.equal(t.view().entities[id].controlled, false)
    t.deny(assign(id))
  }
  assert.equal(t.view().journal.length, 0)
  const shot = { kind: 'action', actor: 'ira', action: 'Настроить', args: { target: a } }
  assert.equal(t.check(shot).costs[0].amount, 2)
  t.send(shot, 'a')
  assert.equal(t.view('gm').entities[a].fields.готовность, 1)
  assert.equal(t.view('gm').entities[b].fields.готовность, 0)
  assert.equal(t.view('gm').entities.panel.fields.готовность, 0)
  const light = set([a, b], 'готовность', 2)
  refuse(t, light, 'a', 'FORBIDDEN')
  const lit = t.send(light)
  assert.equal(lit.entities[a].fields.свет, true)
  assert.equal(lit.entities[b].fields.свет, true)
  assert.equal(lit.entities.panel.fields.свет, false)
  assert.equal(lit.journal.at(-1).receipts.length, 1)
  assert.equal(t.view().journal.length, 1)
  t.send(batch('hide', [a, b]))
  assert.equal(t.view().entities[a], undefined)
  assert.equal(t.view().journal.length, 0)
  assert.deepEqual(t.check(shot), t.check({ ...shot, args: { target: 'никто' } }))
  t.send(batch('show', [a, b]))
  assert.equal(t.view().entities[b].fields.свет, true)
  t.send(batch('erase', [a]))
  assert.equal(t.view().journal.length, 0)
  assert.equal(t.view('gm').entities[a], undefined)
  assert.deepEqual(t.view('gm').worldTools.created, [b])
  t.reopen()
  assert.equal(t.view('gm').entities[b].fields.свет, true)
  assert.equal(t.view('gm').entities[a], undefined)
  assert.deepEqual(t.build, build)
  t.send(assign())
  assert.doesNotMatch(JSON.stringify(t.view()), new RegExp(a + '|worldTools|receipts|created'))
})

test('У копии остаются срок статуса, исходное число, действия на паузе и независимое последующее изменение', () => {
  const source = expedition()
  source.rules.types.Техник.statuses = { Резерв: {
    duration: 3, modifiers: [{ field: 'подготовка', add: 2 }],
    grants: { Ускорить: { do: ['self.сигналы += 1'] } },
  } }
  const t = table(source)
  t.send({ kind: 'apply', actor: 'ira', status: 'Резерв' })
  t.send({ kind: 'tick', actor: 'ira' })
  t.send({ kind: 'pause', paused: true })
  const gm = t.send(stamp('ira', { cells: [cell(3, 2)] }))
  const [id] = gm.worldTools.created
  const hero = gm.entities[id]
  assert.deepEqual(hero.statuses, gm.entities.ira.statuses)
  assert.equal(hero.statuses.Резерв.remaining, 2)
  assert.equal(hero.fields.подготовка, 4)
  assert.equal(hero.fields.лимит, 6)
  assert.equal(hero.actions.find(a => a.name === 'Шаг').input.movement, true)
  assert.ok(hero.actions.some(a => a.name === 'Ускорить'))
  t.send({ kind: 'action', actor: id, action: 'Ускорить' })
  const after = t.send({ kind: 'clear', actor: id, status: 'Резерв' })
  assert.equal(after.entities[id].fields.подготовка, 2)
  assert.equal(after.entities[id].fields.сигналы, 1)
  assert.equal(after.entities.ira.fields.сигналы, 0)
  assert.equal(after.entities.ira.fields.подготовка, 4)
  t.reopen()
  assert.deepEqual(t.view('gm').entities[id], after.entities[id])
  t.send(batch('erase', [id]))
  t.reopen()
  assert.equal(t.view('gm').entities[id], undefined)
})

test('Копирование в запас без карты и из запаса на карту. Нет случайного назначения и общих ссылок на свой ID', () => {
  const p = expedition()
  p.rules.types.Щит.relations = { сосед: 'Щит?' }
  p.campaign.entities.panel.relations.сосед = 'panel'
  const t = table(p)
  t.send(batch('hide', ['panel']))
  const first = t.send(stamp('panel', { count: 2 }))
  const [a, b] = first.worldTools.created
  assert.equal(first.entities[a].hidden, true)
  assert.equal(first.entities[b].position, undefined)
  assert.equal(first.entities[b].fields.сосед, b)
  assert.equal(t.view().entities[b], undefined)
  t.send(set([b], 'записка', 'Резервная лампа'))
  const placed = t.send(stamp(b, { cells: [cell(3, 1)], hidden: false }))
  const c = placed.worldTools.created.at(-1)
  assert.equal(placed.entities[c].fields.сосед, c)
  assert.equal(placed.entities[c].fields.записка, 'Резервная лампа')
  assert.equal(placed.entities[c].hidden, false)
  t.send(batch('erase', [a, b]))
  t.reopen()
  assert.equal(t.view('gm').entities[c].fields.сосед, c)
  assert.deepEqual(t.view('gm').entities[c].position, cell(3, 1))

  p.campaign.scene.map = null
  delete p.campaign.scene.modes.Travel.movement
  delete p.campaign.ui.actions.Шаг
  delete p.campaign.ui.actions.Сигнал
  const plain = table(p)
  refuse(plain, paint([cell(1, 1)], { cost: 0 }))
  refuse(plain, stamp('ira', { cells: [cell(1, 1)] }))
  const off = plain.send(stamp('key', { count: 3, hidden: true }))
  assert.equal(off.worldTools.created.length, 3)
  assert.equal(off.worldTools.canPaintCost, false)
  assert.deepEqual(off.worldTools.stampable, [])
  plain.reopen()
  assert.deepEqual(plain.view('gm').worldTools.created, off.worldTools.created)
})

test('Открытая карта. После кисти сохраняются дельты старых и новых действий, скрываются производные сведения', () => {
  for (const command of [stamp('panel', { cells: [cell(2, 1)] }), batch('hide', ['panel'])]) {
    const p = expedition()
    delete p.campaign.scene.map.fog
    const t = table(p)
    const signal = { kind: 'action', actor: 'ira', action: 'Сигнал', args: cell(1, 1) }
    t.send(assign())
    const first = t.send(signal, 'a').journal[0]
    assert.equal(first.changes[0].after, 1)
    t.send(command)
    if (command.kind === 'stamp') t.send(batch('hide', ['panel']))
    const player = t.send(signal, 'a')
    assert.equal(player.entities.station.fields.копия, undefined)
    assert.deepEqual(player.journal[0], first)
    assert.equal(player.journal[1].changes[0].after, 2)
    t.reopen()
    t.send(assign())
    assert.deepEqual(t.view().journal, player.journal)
    assert.equal(t.view().entities.station.fields.подсказка, undefined)
  }
})

test('Личные предметы сохраняют права владельца. Смена владельца у группы целиком синхронна', () => {
  const t = table()
  t.send(assign())
  t.send(assign('lev', 'b'))
  const list = t.send(stamp('key', { count: 2 })).worldTools.created
  for (const id of list) {
    assert.ok(t.view().entities[id])
    assert.equal(t.view('b').entities[id], undefined)
  }
  t.send(set(list, 'owner', 'lev'))
  for (const id of list) {
    assert.ok(t.view('b').entities[id])
    assert.equal(t.view().entities[id], undefined)
  }
  t.reopen()
  assert.deepEqual(t.view('gm').pending, ['ira', 'lev'])
  for (const id of list) assert.equal(t.view('b').entities[id], undefined)
  t.send(assign('lev', 'b'))
  assert.ok(list.every(id => t.view('b').entities[id]))
})

test('Откат всей пачки при непригодной клетке, ссылке, типе или попытке удалить авторский объект', () => {
  const p = expedition()
  p.rules.types.Щит.relations = { сосед: 'Щит?' }
  p.campaign.entities.station.fields.настил[1][1] = 0
  const t = table(p)
  for (const options of [
    {}, { count: 0 }, { count: 65 }, { count: 1.5 }, { count: 1, hidden: 1 }, { count: 2, cells: [] },
    { cells: [] }, { cells: [cell(2, 1), cell(1, 1)] }, { cells: [cell(2, 1), cell(1, 2)] },
    { cells: [cell(2, 1), cell(2, 1)] }, { cells: [cell(2, 1), cell(0, -1)] },
  ]) refuse(t, stamp('panel', options))
  refuse(t, stamp('key', { cells: [cell(2, 3)] }))
  refuse(t, stamp('вымысел', { count: 1 }))
  const ids = t.send(stamp('panel', { cells: [cell(3, 1), cell(4, 1)] })).worldTools.created
  const [a, b] = ids
  for (const command of [
    batch('erase', [a, 'panel']), batch('erase', ['ira']), batch('erase', []), batch('erase', [b, b]),
    batch('remove', [a]), batch('hide', [a, 'нет']), batch('show', [a], { value: true }),
    set([a, b], 'свет', true), set([a, 'ira'], 'готовность', 1), set(ids, 'y', 3),
    set(ids, 'готовность', 'много'), set(ids, 'станция', 'ira'), set(ids, '__proto__', 2),
    batch('set', ids, { field: 'готовность' }),
  ]) refuse(t, command)
  refuse(t, batch('erase', ids), 'a', 'FORBIDDEN')
  t.send(set(['panel'], 'сосед', b))
  refuse(t, batch('erase', ids), 'gm', 'LINKED')
  assert.equal(t.view('gm').entities.panel.fields.сосед, b)
  t.send(set(['panel'], 'сосед', null))
  t.send(set(['station'], 'объекты', ['ira', b]))
  refuse(t, batch('erase', ids), 'gm', 'LINKED')
  t.send(set(['station'], 'объекты', ['ira']))
  const before = t.save()
  t.send(batch('erase', ids))
  t.send(undo)
  assert.deepEqual(t.save().world, before.world)
  assert.deepEqual(t.view('gm').worldTools.created, ids)
  t.reopen()
  assert.deepEqual(t.view('gm').worldTools.created, ids)
})

test('Условие появления копии вычисляется заново. Возвращение на занятую клетку отвергается и в прогнозе', () => {
  const p = expedition()
  p.campaign.entities.panel.fields.готовность = 2
  p.campaign.scene.map.presence = { panel: 'свет' }
  const t = table(p)
  t.send(assign())
  const [spare] = t.send(stamp('panel', { count: 1 })).worldTools.created
  t.reopen()
  t.send(assign())
  const [, id] = t.send(stamp(spare, { cells: [cell(2, 2)], hidden: false })).worldTools.created
  t.send(batch('erase', [spare]))
  assert.ok(t.view().entities[id].position)
  t.send(set([id], 'готовность', 0))
  assert.equal(t.view().entities[id], undefined)
  assert.equal(t.view('gm').entities[id].position, undefined)
  t.send(place(2, 2))
  refuse(t, set([id], 'готовность', 2))
  t.reopen()
  t.send(place(1, 2))
  t.send(assign())
  t.send(set([id], 'готовность', 2))
  assert.deepEqual(t.view().entities[id].position, cell(2, 2))
  t.reopen()
  assert.deepEqual(t.view('gm').entities[id].position, cell(2, 2))
})

test('Копия вне карты не открывает координаты из тумана, резерва или другой доски, включая цепочку через запас', () => {
  const reserve = expedition()
  delete reserve.campaign.scene.map.fog
  reserve.campaign.scene.map.presence = { panel: 'свет' }
  for (const [t, source] of [[table(expedition()), 'panel'], [table(reserve), 'panel'], [table(), 'crate']]) {
    t.send(assign())
    assert.equal(t.view().entities[source], undefined)
    const [closed] = t.send(stamp(source, { count: 1 })).worldTools.created
    const [, opened] = t.send(stamp(source, { count: 1, hidden: false })).worldTools.created
    const [, , child] = t.send(stamp(opened, { count: 1 })).worldTools.created
    const verify = () => {
      for (const id of [closed, child]) {
        assert.ok(t.view('gm').entities[id].hidden)
        assert.equal(t.view().entities[id], undefined)
        assert.equal(t.view('b').entities[id], undefined)
        assert.ok(!JSON.stringify(t.view()).includes(id))
        refuse(t, batch('show', [id]), 'a', 'FORBIDDEN')
      }
      assert.equal(t.view().entities[opened].fields.x, t.view('gm').entities[source].fields.x)
      assert.equal(t.view().entities[opened].position, undefined)
    }
    verify()
    t.reopen()
    verify()
    t.send(assign())
    verify()
    t.send(batch('show', [closed]))
    assert.ok(t.view().entities[closed])
    assert.equal(t.view().entities[child], undefined)
  }
  const open = expedition()
  delete open.campaign.scene.map.fog
  const plain = table(open)
  const [id] = plain.send(stamp('panel', { count: 1 })).worldTools.created
  assert.ok(plain.view().entities[id])
})

test('Словари, списки и скрытие не делают копию партии нечитаемой', () => {
  const source = expedition()
  source.rules.types.Техник.fields.сумка = { type: 'Map<String,Number>' }
  const t = table(source)
  const actors = ['ira', 'lev']
  refuse(t, set(actors, 'сумка', JSON.parse('{"__proto__":3}')))
  refuse(t, set(actors, 'сумка', { ['я'.repeat(1025)]: 3 }))
  const goods = { вода: 1, бинты: 2 }
  const accepted = t.send(set(actors, 'сумка', goods))
  assert.deepEqual(accepted.entities.ira.fields.сумка, goods)
  t.send(batch('hide', actors))
  t.reopen()
  assert.deepEqual(t.view('gm').entities.lev.fields.сумка, goods)
  assert.equal(t.view().entities.ira, undefined)
})

test('Четыре штампа по 64 объекта. Предел 256 для записи и удаления, включая отмену и загрузку', () => {
  const t = table(expedition())
  for (let i = 0; i < 4; i++) t.send(stamp('panel', { count: 64, hidden: true }))
  const ids = t.view('gm').worldTools.created
  assert.equal(ids.length, 256)
  const changed = t.send(set(ids, 'готовность', 1))
  assert.ok(ids.every(id => changed.entities[id].fields.готовность === 1))
  refuse(t, batch('show', [...ids, 'panel']), 'gm', 'BATCH')
  t.send(batch('show', ids))
  t.reopen()
  const before = t.save()
  assert.deepEqual(t.send(batch('erase', ids)).worldTools.created, [])
  assert.deepEqual(t.send(undo).worldTools.created, ids)
  assert.deepEqual(t.save().world, before.world)
  t.send(batch('erase', ids))
  t.reopen()
  assert.deepEqual(t.view('gm').worldTools.created, [])
})

test('Закрытый журнал определяет допустимый состав мира. Искажённое сохранение не заменяет живую партию', () => {
  const t = table(expedition())
  const [id] = t.send(stamp('panel', { cells: [cell(2, 3)] })).worldTools.created
  t.send(batch('hide', [id]))
  t.send(undo)
  t.send(set([id], 'готовность', 1))
  const original = t.view('gm')
  for (const tamper of [
    s => { delete s.world.entities[id] },
    s => { s.world.entities.extra = structuredClone(s.world.entities.panel) },
    s => { s.journal[0].user = 'a' },
    s => { s.journal[0].created[0] = 'ira' },
    s => { s.journal[0].command.source = 'ira' },
    s => { s.journal[1].command.actors = ['station'] },
    s => { s.journal[2].user = 'a' },
    s => { s.journal[3].public = { text: 'Дать доступ' } },
    s => { s.hidden = [id] },
  ]) {
    const changed = t.save()
    tamper(changed)
    assert.throws(() => t.session.restore(changed))
    assert.deepEqual(t.view('gm'), original)
  }
  t.reopen()
  assert.equal(t.view('gm').worldTools.canUndo, false)
  assert.equal(t.view('gm').entities[id].fields.готовность, 1)
})
