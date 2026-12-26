import test from 'node:test'
import assert from 'node:assert/strict'
import { buildProject } from '../../project/index.js'
import { Engine } from '../../../script.js'
import { createSession } from '../index.js'
import { expedition } from '../qa/expedition.js'
import { ship } from '../qa/atlas.js'
import { table } from '../qa/table.js'
import { guests } from '../qa/guests.js'

function reserve(fog = false) {
  const source = expedition()
  const { entities, scene } = source.campaign
  if (!fog) delete scene.map.fog
  const { Техник: actor, Щит: piece } = source.rules.types
  Object.assign(entities.panel.fields, { x: 2, y: 2 })
  entities.ira.fields.силы = 4
  scene.map.presence = { panel: 'свет' }
  // Наличие определяется вычисляемым полем за двумя связями от героя.
  actor.actions.Шаг.when = 'рядом(self, x, y)'
  actor.actions.Вызвать = {
    cost: { силы: 1 },
    do: ["self.сигналы += roll('1d6')", 'self.станция.смотритель.готовность = 2'],
  }
  actor.actions.Сигнал.do = [
    "self.сигналы += roll('1d6')", 'self.станция.смотритель.готовность = x == 2 ? 2 : 0',
  ]
  piece.relations = { техник: 'Техник' }
  entities.panel.relations.техник = 'ira'
  piece.grantTo = 'техник'
  piece.grants = { Проверить: { do: ['self.сигналы += 1'] } }
  piece.actions = { Мигнуть: { do: ['self.готовность = 0'] } }
  return source
}

const assign = { kind: 'assign', actor: 'ira', player: 'a' }
const appear = { kind: 'action', actor: 'ira', action: 'Вызвать' }
const grant = { ...appear, action: 'Проверить' }
const target = { ...appear, action: 'Метка', args: { цель: 'panel' } }
const change = (field, value) => ({ kind: 'set', actor: 'panel', field, value })
const step = x => ({ ...appear, action: 'Шаг', args: { x, y: 2 } })

function concealed(view) {
  assert.doesNotMatch(JSON.stringify(view), /"panel"|Щит маяка|Проверить|Под лестницей|Мигнуть/)
  const { station } = view.entities
  for (const field of ['смотритель', 'объекты', 'подсказка', 'копия', 'координата', 'запаснаяСсылка']) {
    assert.equal(station.fields[field], undefined)
    assert.equal(station.fieldInfo[field], undefined)
  }
}

test('Вне карты остаётся объект ГМа. Скрыты связи, список, формула, выдача действий и история', () => {
  const t = table(reserve())
  t.send(assign)
  const gm = t.view('gm').entities.panel
  assert.equal(gm.position, undefined)
  assert.ok(gm.editable.includes('x') && gm.editable.includes('готовность'))
  t.deny({ kind: 'place', actor: 'panel', x: 4, y: 2 })
  t.send(change('записка', 'Новая записка'))
  concealed(t.view())
  concealed(t.view('b'))
  assert.deepEqual(t.check(target), t.check({ ...target, args: { цель: 'unknown' } }))
  assert.deepEqual(t.check(grant), t.check({ ...grant, action: 'Неизвестно' }))
  for (const cmd of [target, grant]) concealed(t.deny(cmd, 'a').view)
  const other = { ...appear, action: 'Мигнуть', actor: 'panel' }
  t.send({ kind: 'pause', paused: true })
  assert.equal(t.check(other, 'gm').ok, false)
  t.deny(other)
  t.send({ kind: 'pause', paused: false })

  const before = t.save()
  const check = t.check(appear)
  assert.deepEqual(check.costs, [{ id: 'ira', field: 'силы', amount: 1 }])
  assert.deepEqual(t.save(), before)
  const shown = t.send(appear, 'a')
  assert.deepEqual(shown.entities.panel.position, { x: 2, y: 2 })
  assert.equal(shown.entities.ira.fields.силы, 3)
  assert.equal(shown.entities.station.fields.координата, 2)
  assert.equal(shown.entities.station.fields.смотритель, 'panel')
  assert.equal(shown.journal.length, 0)
  assert.equal(t.check(step(2)).ok, false)
  t.send(target, 'a')
  t.send(grant, 'a')
  assert.deepEqual(t.view().journal.map(row => row.action), ['Метка', 'Проверить'])
  t.send({ kind: 'pause', paused: true })
  t.send(other)
  concealed(t.view())
  assert.equal(t.view().journal.length, 0)
  t.reopen()
  concealed(t.view())
  t.send(change('готовность', 2))
  assert.ok(t.view().journal.every(row => !['Вызвать', 'Мигнуть'].includes(row.action)))
})

test('Условие через связь, пересечение и стена. Прогноз, пакет и команда дают одинаковый результат', () => {
  const source = reserve()
  source.campaign.entities.panel.fields.x = 1
  source.campaign.entities.station.fields.настил[2][4] = 0
  const t = table(source)
  t.send(assign)
  const before = t.save()
  const bad = { ...appear, action: 'Сигнал', args: { x: 2, y: 2 } }
  const good = { ...bad, args: { x: 3, y: 2 } }
  for (const cmd of [appear, bad]) {
    const { code, message } = t.deny(cmd, 'a')
    assert.deepEqual(t.check(cmd), { ok: false, code, message })
    assert.equal(code, 'RULE')
    assert.doesNotMatch(message, /panel|свет|позиц|клетк/)
    assert.equal(t.check(cmd, 'gm').code, 'MAP')
    assert.equal(t.deny(cmd).code, 'MAP')
  }
  assert.equal(t.check(good).ok, true)
  const batch = { ...bad, kind: 'cells', cells: [bad.args, good.args, { x: 1, y: 2 }] }
  assert.deepEqual(t.check(batch).cells.map(c => c.x), [3, 1])
  assert.deepEqual(t.save(), before)
  t.deny(change('готовность', 2))
  t.deny(change('x', 13))
  t.send(change('x', 4))
  assert.equal(t.check(appear).ok, false)
  t.deny(appear, 'a')
  t.send(change('x', 3))
  const v = t.send(appear, 'a')
  assert.deepEqual(v.entities.panel.position, { x: 3, y: 2 })
  assert.equal(v.entities.ira.fields.силы, 3)
  assert.equal(t.save().journal.at(-1).receipts[0].rolls.length, 1)
  t.reopen()
  assert.deepEqual(t.view('gm').entities.panel.position, { x: 3, y: 2 })
})

test('При false по клетке можно пройти. Изменение вычисляемого Boolean внутри маршрута немедленно меняет занятость', () => {
  const source = reserve()
  const route = { ...step(4), kind: 'route' }
  const free = table(source)
  free.send(assign)
  assert.deepEqual(free.check(route).path.map(p => p.x), [2, 3, 4])
  free.send(step(2), 'a')
  free.deny(appear, 'a')
  free.send(route, 'a')
  free.send(appear, 'a')
  assert.deepEqual(free.view().entities.panel.position, { x: 2, y: 2 })

  source.campaign.scene.modes = { Travel: { flow: 'free', movement: ['Шаг'] } }
  source.campaign.entities.panel.fields.x = 3
  source.rules.types.Техник.actions.Шаг.do.push('self.станция.смотритель.готовность = 2')
  const t = table(source)
  t.send(assign)
  assert.equal(t.check(route).ok, false)
  t.deny(route, 'a')
  const v = t.send(step(2), 'a')
  assert.deepEqual(v.entities.panel.position, { x: 3, y: 2 })
  assert.equal(t.check(step(3)).ok, false)
  t.reopen()
})

test('Туман и условие на дополнительной карте. Открытие и сокрытие таймером сохраняются отдельно от перехода', () => {
  const source = ship()
  const { scene } = source.campaign
  scene.atlas.boards.hold.map.presence = { crate: 'свет' }
  source.rules.types.Станция.triggers.Часы.do.push('self.ящик.готовность = self.время == 1 ? 2 : 0')
  const t = table(source)
  t.send(assign)
  assert.ok(t.view().entities.panel.position)
  t.send({ ...appear, action: 'Спуск' }, 'a')
  assert.equal(t.view('gm').entities.crate.position, undefined)
  assert.doesNotMatch(JSON.stringify(t.view()), /crate|Закрытый отсек|ящик|сигнал"/)
  t.send({ kind: 'time', amount: 2 })
  assert.deepEqual(t.view().entities.crate.position, { x: 2, y: 3 })
  t.send({ ...target, args: { цель: 'crate' } }, 'a')
  assert.equal(t.view().journal.at(-1).action, 'Метка')
  t.send({ kind: 'time', amount: 2 })
  assert.equal(t.view().entities.crate, undefined)
  assert.equal(t.view().journal.length, 0)
  t.reopen()
  t.send(assign)
  assert.equal(t.view().map.board.id, 'hold')
  assert.equal(t.view().entities.crate, undefined)
  t.send({ ...appear, action: 'Подъём' }, 'a')
  assert.deepEqual(t.view('gm').entities.panel.position, { x: 2, y: 3 })
})

test('Условия применяются только к фигурам вне состава и с обязательным Boolean', () => {
  const build = buildProject(reserve())
  for (const presence of [null, [], { key: 'owner' }, { ira: 'силы' }, { panel: 'x' }, { panel: 'нет' }]) {
    const bad = structuredClone(build)
    bad.scene.map.presence = presence
    assert.throws(() => createSession(bad), { code: 'MAP' })
  }
  const participant = structuredClone(build)
  participant.scene.participants.push('panel')
  assert.throws(() => createSession(participant), { code: 'MAP' })
  const bounds = structuredClone(build)
  bounds.script.entities.panel.fields.x = 13
  assert.throws(() => createSession(bounds), { code: 'MAP' })
})

test('Два гостя TLS. При появлении видит только ближний, при исчезновении закрыты журнал, цель, портрет и выдача', async t => {
  const source = reserve(true)
  source.assets.token = { name: 'pin.gif', mime: 'image/gif', data: 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==' }
  source.campaign.ui.entities.panel.portrait = 'token'
  const { gm, a, b, one, two, send } = await guests(t, buildProject(source))
  await send(gm, { ...assign, player: one.me })
  await send(gm, { ...assign, actor: 'lev', player: two.me })
  for (const peer of [a, b]) {
    concealed(peer.status().view)
    assert.deepEqual(peer.status().portraits, {})
  }
  const before = gm.save()
  assert.equal((await a.check(target)).code, 'RULE')
  assert.equal((await a.dispatch(target)).code, 'RULE')
  assert.equal((await a.check(grant)).code, 'ACTION')
  assert.equal((await a.check(appear)).ok, true)
  assert.deepEqual(gm.save(), before)
  await send(a, appear)
  assert.ok(a.status().portraits.token)
  assert.equal((await a.check(target)).ok, true)
  assert.equal((await b.check({ ...target, actor: 'lev' })).code, 'RULE')
  await send(a, grant)
  assert.deepEqual(a.status().view.journal.map(row => row.action), ['Проверить'])
  concealed(b.status().view)
  await send(gm, change('готовность', 0))
  for (const peer of [a, b]) {
    concealed(peer.status().view)
    assert.deepEqual(peer.status().portraits, {})
    assert.deepEqual(peer.status().view.journal, [])
  }
  assert.equal((await a.check(target)).code, 'RULE')
})

test('Повторная проверка не смешивает игроков и цели. Загрузка другой партии той же ревизии сбрасывает результат', context => {
  const t = table(reserve())
  t.send(assign)
  t.send(change('x', 2))
  const other = table(reserve())
  other.send(assign)
  other.send(change('x', 1))
  assert.equal(t.save().revision, other.save().revision)
  const before = t.save()
  const run = context.mock.method(Engine.prototype, 'run')
  const ask = { ...appear, kind: 'cells', action: 'Сигнал', cells: [{ x: 2, y: 2 }, { x: 3, y: 2 }] }
  const first = t.check(ask)
  assert.equal(first.cells.length, 2)
  assert.equal(run.mock.callCount(), 2)
  first.cells.length = 0
  assert.equal(t.check(ask).cells.length, 2)
  const single = { ...appear, action: 'Сигнал', args: ask.cells[0] }
  assert.ok(t.check(single).ok)
  assert.equal(run.mock.callCount(), 2)
  assert.equal(t.check(single, 'b').code, 'CONTROL')
  assert.ok(t.check(single, 'gm').ok)
  assert.equal(run.mock.callCount(), 3)
  assert.deepEqual(t.save(), before)
  t.session.restore(other.save())
  assert.equal(t.check(single, 'gm').code, 'MAP')
  assert.equal(run.mock.callCount(), 4)
  t.send(assign)
  assert.deepEqual(t.check(ask).cells.map(c => c.x), [3])
  t.send(change('x', 2))
  assert.ok(t.check(single).ok)
  const count = run.mock.callCount()
  t.send(single, 'a')
  assert.equal(run.mock.callCount(), count + 1)
  assert.equal(t.save().journal.at(-1).receipts[0].rolls.length, 1)
})

test('Успех прогноза не переносится через смену ревизии и освобождение клетки', () => {
  const t = table(reserve())
  t.send(assign)
  assert.ok(t.check(appear).ok)
  t.send({ kind: 'place', actor: 'ira', x: 2, y: 2 })
  assert.equal(t.check(appear).ok, false)
  t.deny(appear, 'a')
  t.send({ kind: 'place', actor: 'ira', x: 1, y: 2 })
  assert.ok(t.check(appear).ok)
  t.send(appear, 'a')
})
