import test from 'node:test'
import assert from 'node:assert/strict'
import { buildProject, decodeSave, encodeSave } from '../../project/index.js'
import { createSession } from '../index.js'
import { table } from '../qa/table.js'
import { assign, cabins, cell, decide, edit, hide, layer, move, place, route } from '../qa/portals.js'

const stairs = { id: 'stairs', label: 'Спуститься' }
const ramp = { id: 'ramp', label: 'Сойти на берег' }
const offer = (revision, choices = [stairs]) => ({ ...choices[0], revision, choices })
const clock = { kind: 'time', amount: 2 }

test('Travel. Один шаг до входа, два направления на выбор, свободные действия во время обсуждения и решение по второй двери', () => {
  const t = table(cabins({ two: true }))
  t.send(assign())
  t.send(assign('lev', 'b'))
  const before = t.save()
  const path = route(6, 2)
  assert.deepEqual(t.check(path), { ok: true, revision: 2, path: [cell(2, 2)], costs: [{ id: 'ira', field: 'силы', amount: 1 }] })
  assert.deepEqual(t.save(), before)
  const prompt = offer(3, [stairs, ramp])
  const player = t.send(path, 'a')
  assert.deepEqual(player.portal, prompt)
  assert.deepEqual(t.view('b').portal, prompt)
  assert.deepEqual(player.entities.ira.position, cell(2, 2))
  assert.equal(player.journal.at(-1).travel, undefined)
  assert.doesNotMatch(JSON.stringify(player.portal), /board|actor|spawn|gate|hold|pier|from|when/)
  assert.equal(t.check(decide(), 'a').code, 'FORBIDDEN')
  assert.equal(t.deny(decide(false), 'b').code, 'FORBIDDEN')
  assert.equal(t.deny(decide(true, 'deck')).code, 'PORTAL')
  const old = t.request({ ...decide(true, 'ramp'), requestId: 'old-decision' }, 'gm')
  t.send(clock)
  t.send(move(4, 2, 'lev'), 'b')
  assert.equal(t.session.dispatch('gm', old).code, 'STALE')
  assert.deepEqual(t.view('gm').portal, prompt)
  t.reopen()
  assert.deepEqual(t.view('gm').portal, prompt)
  const ready = t.save()
  const accept = decide(true, 'ramp')
  assert.deepEqual(t.check(accept, 'gm'), { ok: true })
  assert.deepEqual(t.save(), ready)
  const cmd = t.request(accept, 'gm')
  const res = t.session.dispatch('gm', cmd)
  assert.ok(res.ok, res.message)
  assert.equal(t.session.dispatch('gm', cmd).duplicate, true)
  const { view } = res
  assert.equal(view.revision, ready.revision + 1)
  assert.equal(view.map.board.id, 'pier')
  assert.deepEqual(view.entities.ira.position, cell(5, 1))
  assert.deepEqual(view.entities.lev.position, cell(5, 0))
  assert.equal(view.entities.ira.fields.силы, ready.world.entities.ira.fields.силы)
  assert.equal(view.portal, undefined)
  assert.equal(t.view().entities.panel, undefined)
  assert.equal(t.view().entities.crate, undefined)
  assert.deepEqual(t.view().journal, [])
  t.reopen()
  assert.equal(t.view().map.board.id, 'pier')
  t.send(place(3, 2))
  assert.equal(t.send(move(3, 3)).portal, undefined)
  assert.equal(t.deny(decide(true, 'ramp')).code, 'PORTAL')
})

test('Отклонение, движение внутри ворот и вход заново. Управление и очереди не замораживаются', () => {
  const t = table(cabins())
  t.send(assign())
  t.send(move(2, 2), 'a')
  assert.equal(t.send(decide(false)).portal, undefined)
  assert.equal(t.view().map.board.id, 'deck')
  assert.equal(t.send(move(2, 1), 'a').portal, undefined)
  assert.equal(t.send(move(2, 2), 'a').portal, undefined)
  t.reopen()
  assert.equal(t.view('gm').portal, undefined)
  t.send(assign())
  t.send(move(1, 2), 'a')
  const again = t.send(move(2, 2), 'a')
  assert.deepEqual(again.portal, offer(again.revision))
  assert.equal(t.send(move(1, 2), 'a').portal, undefined)
  assert.equal(t.deny(decide()).code, 'PORTAL')
  t.send(move(2, 2), 'a')
  t.send({ kind: 'pause', paused: true })
  assert.equal(t.view('gm').portal, undefined)
  t.send({ kind: 'pause', paused: false })
  assert.equal(t.view('gm').portal, undefined)
  t.reopen()
})

test('Бой, гексы и обратный путь. Сохраняются текущий участник, порядок, раунд и уже оплаченная стоимость', () => {
  const p = cabins({ hex: true })
  p.campaign.entities.ira.fields.подготовка = 8
  p.campaign.scene.mode = 'Fight'
  const t = table(p)
  t.send(assign())
  const initial = t.view('gm')
  assert.equal(initial.turns.current, 'ira')
  const start = t.send(move(2, 2), 'a')
  assert.deepEqual(start.portal, offer(2))
  const gm = t.send(decide())
  assert.equal(gm.map.grid, 'hex')
  assert.deepEqual(gm.turns, initial.turns)
  assert.equal(gm.entities.ira.fields.силы, initial.entities.ira.fields.силы - 1)
  assert.deepEqual(gm.entities.ira.position, cell(2, 2))
  assert.deepEqual(gm.entities.lev.position, cell(3, 2))
  assert.equal(gm.portal, undefined)
  t.reopen()
  assert.equal(t.view('gm').portal, undefined)
  t.send(assign())
  t.send(move(1, 2), 'a')
  assert.ok(t.send(move(2, 2), 'a').portal)
  const home = t.send(decide())
  assert.equal(home.map.grid, undefined)
  assert.equal(home.map.board.id, 'deck')
  assert.equal(home.portal, undefined)
  assert.deepEqual(home.turns, initial.turns)
  t.send(move(1, 2), 'a')
  assert.ok(t.send(move(2, 2), 'a').portal)
  t.send({ kind: 'endTurn', actor: 'ira' }, 'a')
  assert.equal(t.view().portal, undefined)
  assert.equal(t.view().turns.current, 'lev')
  t.reopen()
  assert.equal(t.view('gm').turns.current, 'lev')
  assert.equal(t.view('gm').portal, undefined)
})

test('Закрытие любого конца отключает переход. Правка входа, скрытие и отмена переживают смену карты и открытие сохранения', () => {
  for (const hidden of ['deck', 'hold']) {
    const p = cabins()
    const { scene } = p.campaign
    const target = hidden === 'deck' ? scene : scene.atlas.boards.hold
    target.zones.at(-1).hidden = true
    const locked = table(p)
    locked.send(assign())
    assert.ok(!locked.view().map.zones?.some(row => row.portal))
    const full = locked.check(route(5, 2))
    assert.ok(full.ok)
    assert.deepEqual(full.path.at(-1), cell(5, 2))
    locked.send(move(2, 2), 'a')
    assert.equal(locked.view('gm').portal, undefined)
    assert.equal(locked.deny(decide()).code, 'PORTAL')
    assert.doesNotMatch(JSON.stringify(locked.view()), /stairs|Спуститься/)
  }
  const t = table(cabins())
  t.send(assign())
  t.send(move(2, 2), 'a')
  const first = t.view().portal
  assert.equal(t.send(hide('gate')).portal, undefined)
  assert.equal(t.view().map.zones, undefined)
  assert.equal(t.deny(decide()).code, 'PORTAL')
  assert.deepEqual(t.send({ kind: 'undoBrush' }).portal, first)
  t.reopen()
  assert.deepEqual(t.view('gm').portal, first)
  t.send(edit('gate', [cell(2, 2)], true))
  assert.equal(t.view('gm').portal, undefined)
  t.send(edit('gate', [cell(2, 2)]))
  assert.equal(t.view('gm').portal, undefined)
  t.send(move(1, 2))
  t.send(move(2, 2))
  t.send(decide())
  t.send(edit('gate', [cell(2, 3)]))
  t.send(hide('gate'))
  assert.equal(t.view().map.zones, undefined)
  t.send({ kind: 'action', actor: 'ira', action: 'Подъём', args: {} })
  assert.equal(t.view().map.board.id, 'deck')
  assert.equal(t.view().map.zones[0].portal, undefined)
  t.reopen()
  assert.deepEqual(t.view().map.zones[0].cells, [cell(2, 1), cell(2, 2)])
  t.send({ kind: 'action', actor: 'ira', action: 'Спуск', args: {} })
  assert.deepEqual(t.view('gm').map.zones[0].cells, [cell(2, 2), cell(2, 3)])
  assert.equal(t.view().map.zones, undefined)
  t.reopen()
})

test('Ограничение по вычисляемому Boolean меняется в партии. Отпавший вариант не возвращается без повторного входа', () => {
  const p = cabins({ two: true, when: { id: 'station', field: 'заперт', equals: false } })
  p.rules.types.Станция.fields.заперт = { type: 'Boolean', calc: 'self.время >= 1' }
  p.campaign.ui.fields.Станция.заперт = { visibility: 'private' }
  const t = table(p)
  t.send(assign())
  assert.deepEqual(t.send(move(2, 2), 'a').portal, offer(2, [stairs, ramp]))
  t.send(clock)
  assert.deepEqual(t.view().portal, offer(2, [ramp]))
  assert.equal(t.deny(decide()).code, 'PORTAL')
  assert.equal(t.view().entities.station.fields.заперт, undefined)
  t.reopen()
  assert.deepEqual(t.view('gm').portal, offer(2, [ramp]))
  t.send({ kind: 'set', actor: 'station', field: 'время', value: 0 })
  assert.deepEqual(t.view().portal, offer(2, [ramp]))
  t.send(move(1, 2))
  const again = t.send(move(2, 2))
  assert.deepEqual(again.portal, offer(again.revision, [stairs, ramp]))
  t.send(decide())
  t.reopen()
  assert.equal(t.view().map.board.id, 'hold')
})

test('Занятая точка появления. Доступны только свободные клетки связной части, нехватка мест отменяет переход целиком', () => {
  const p = cabins()
  const { entities, scene } = p.campaign
  const { hold } = scene.atlas.boards
  const close = []
  for (const y of [1, 2, 3]) for (const x of [1, 2, 3]) if (x !== 2 || y !== 2) close.push(cell(x, y))
  hold.zones.push(layer('wall', close, { passable: false }))
  // Стартовые клетки общих фигур и местного ящика должны быть свободны
  // на обеих авторских картах ещё до первого хода.
  entities.ira.fields.x = 0
  entities.lev.fields.x = 6
  entities.crate.fields = { ...entities.crate.fields, x: 5, y: 3 }
  const t = table(p)
  t.send(place(1, 2))
  t.send(move(2, 2))
  const before = t.save()
  assert.equal(t.check(decide(), 'gm').code, 'PORTAL')
  assert.match(t.deny(decide()).message, /Не хватает/)
  assert.deepEqual(t.save(), before)
  assert.equal(t.view().map.board.id, 'deck')
  t.send(decide(false))
  t.reopen()

  hold.zones.pop()
  entities.crate.fields.x = 2
  entities.crate.fields.y = 2
  const busy = table(p)
  busy.send(place(1, 2))
  busy.send(move(2, 2))
  const view = busy.send(decide())
  assert.deepEqual(view.entities.crate.position, cell(2, 2))
  assert.deepEqual(view.entities.ira.position, cell(2, 1))
  assert.deepEqual(view.entities.lev.position, cell(3, 2))
  busy.reopen()
})

test('Вход и выход переносимой группы с общими свойствами, без stay и второго портала. Ошибка при прибытии оставляет выбор действующим', () => {
  const p = cabins()
  const { scene } = p.campaign
  const hero = p.rules.types.Техник
  const events = { enter: 'вход', leave: 'выход', stay: 'стою' }
  hero.triggers.Войти = { event: 'вход', do: ['self.сигналы += zoneValue("число", 1)'] }
  hero.triggers.Выйти = { event: 'выход', do: ['self.сигналы += 10'] }
  hero.triggers.Стоять = { event: 'стою', do: ['self.сигналы += 100'] }
  scene.zones.at(-1).logic.events = events
  const dest = scene.atlas.boards.hold.zones
  dest.at(-1).logic.events = events
  dest.at(-1).logic.properties = { число: 5 }
  dest.push(layer('north', [cell(2, 1)], { events, properties: { число: 7 } }))
  const t = table(p)
  const start = t.send(move(2, 2))
  assert.equal(start.entities.ira.fields.сигналы, 101)
  const end = t.send(decide())
  assert.equal(end.entities.ira.fields.сигналы, 116)
  assert.equal(end.entities.lev.fields.сигналы, 7)
  assert.equal(end.portal, undefined)
  t.reopen()
  assert.equal(t.view('gm').entities.ira.fields.сигналы, 116)
  dest.at(-1).logic.properties.число = 'не число'
  const bad = table(p)
  bad.send(move(2, 2))
  const before = bad.save()
  assert.equal(bad.check(decide(), 'gm').ok, false)
  bad.deny(decide())
  assert.deepEqual(bad.save(), before)
  assert.ok(bad.view('gm').portal)
  bad.send(decide(false))
  bad.reopen()
})

test('Переход из общей клетки переживает смену редакции и разделяет группу без лишнего списания', () => {
  const p = cabins()
  const t = table(p)
  t.send(assign())
  t.send(place(2, 2, 'lev'))
  // Пройти дальше через занятую клетку и остановиться на ней намеренно —
  // разные команды даже при появлении вопроса.
  const path = route(4, 2)
  assert.equal(t.check(path).code, 'OCCUPIED')
  assert.equal(t.deny(path, 'a').code, 'OCCUPIED')
  const view = t.send(move(2, 2), 'a')
  assert.deepEqual(view.map.stacks, [{ x: 2, y: 2, ids: ['lev', 'ira'] }])
  assert.deepEqual(view.portal, offer(3))
  const prior = t.request(decide(), 'gm')
  const before = t.save()
  p.campaign.ui.entities.ira = { ...p.campaign.ui.entities.ira, label: 'Ирина' }
  const build = buildProject(p)
  const { session } = t.session.workshop(t.build, build)
  const player = session.view('a')
  assert.deepEqual(player.portal, view.portal)
  assert.deepEqual(player.map.stacks, view.map.stacks)
  assert.equal(player.entities.ira.label, 'Ирина')
  assert.deepEqual(session.view('gm').pending, [])
  assert.equal(session.dispatch('gm', prior).code, 'SESSION')
  const result = session.dispatch('gm', { ...prior, sessionId: player.sessionId })
  assert.ok(result.ok, result.message)
  assert.deepEqual(result.view.entities.ira.position, cell(2, 2))
  assert.deepEqual(result.view.entities.lev.position, cell(2, 1))
  assert.equal(result.view.map.stacks, undefined)
  assert.equal(result.view.entities.ira.fields.силы, before.world.entities.ira.fields.силы)
  assert.deepEqual(t.save(), before)
  const saved = decodeSave(encodeSave(build, session.save()), build)
  const restored = createSession(build, { state: saved }).view('gm')
  assert.equal(restored.map.board.id, 'hold')
  assert.equal(restored.portal, undefined)
  assert.deepEqual(restored.pending, ['ira'])
})

test('Условие проверяется после события входа. Прямое размещение, кисть и открытие сохранения не вызывают событие', () => {
  const p = cabins({ when: { id: 'ira', field: 'готов' } })
  const hero = p.rules.types.Техник
  hero.fields.готов = { type: 'Boolean', calc: 'self.сигналы > 0' }
  hero.triggers.Зажигание = { event: 'появился', do: ['self.сигналы += 1'] }
  p.campaign.scene.zones.at(-1).logic.events = { enter: 'появился' }
  const t = table(p)
  t.send(place(2, 2))
  t.send(edit('gate', [cell(2, 2)], true))
  const placed = t.send(edit('gate', [cell(2, 2)]))
  assert.equal(placed.entities.ira.fields.сигналы, 0)
  assert.equal(placed.portal, undefined)
  t.send(place(1, 2))
  const before = t.save()
  assert.ok(t.check(move(2, 2), 'gm').ok)
  assert.deepEqual(t.save(), before)
  const arrived = t.send(move(2, 2))
  assert.deepEqual(arrived.portal, offer(arrived.revision))
  assert.equal(arrived.entities.ira.fields.сигналы, 1)
  t.reopen()
  assert.deepEqual(t.view('gm').portal, arrived.portal)
  assert.equal(t.view('gm').entities.ira.fields.сигналы, 1)
  t.send(decide())
  t.reopen()
  assert.equal(t.view('gm').map.board.id, 'hold')
  assert.equal(t.view('gm').entities.ira.fields.сигналы, 1)
})

test('Проверка графа и журнала без доверия к подставленному решению, списку вариантов или цели', () => {
  const build = buildProject(cabins())
  for (const change of [p => { p.from.board = 'hall' }, p => { p.to.zone = 'нет' },
    p => { p.from.spawn.x = -1 }, p => { p.to.spawn.y = 77 }, p => { p.twoWay = 1 },
    p => { p.when = { id: 'ira', field: 'силы' } }]) {
    const invalid = structuredClone(build)
    change(invalid.scene.portals[0])
    assert.throws(() => createSession(invalid), { code: 'PORTAL' })
  }
  const t = table(cabins())
  t.send(move(2, 2))
  function malformed(edit) {
    const saved = t.save()
    edit(saved)
    const prior = t.save()
    assert.throws(() => t.session.restore(saved))
    assert.deepEqual(t.save(), prior)
  }
  malformed(s => { s.portal.actor = 'lev' })
  malformed(s => { s.portal.ids.push('other') })
  malformed(s => { s.portal.revision++ })
  malformed(s => { delete s.portal })
  malformed(s => { delete s.journal[0].motion.portals })
  malformed(s => { s.journal[0].motion.portals = ['pier'] })
  t.send(decide())
  malformed(s => { s.journal.at(-1).user = 'a' })
  malformed(s => { s.journal.at(-1).command.accept = false })
  malformed(s => { s.journal.at(-1).command.id = 'other' })
  malformed(s => { s.journal.at(-1).receipts = [] })
  t.reopen()
})
