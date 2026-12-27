import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { decodeSave, encodeSave } from '../../project/index.js'
import { createSession } from '../index.js'
import { Engine } from '../../../script.js'
import { table } from '../qa/table.js'
import { ship } from '../qa/atlas.js'
import { paidEnergy } from '../qa/frontier.js'

const project = (name = 'crossing') => JSON.parse(readFileSync(new URL('../../../examples/' + name + '.json', import.meta.url)))
const assign = (actor, player) => ({ kind: 'assign', actor, player })
const move = (actor, x, y, kind = 'action') => ({ kind, actor, action: 'Идти', args: { x, y } })
const route = (actor, x, y) => move(actor, x, y, 'route')
const ira = move('ira', 2, 2), lev = move('lev', 2, 3)

function start(source = project()) {
  const t = table(source)
  t.send(assign('ira', 'a'))
  t.send(assign('lev', 'b'))
  return t
}

function denied(t, user, cmd, code = 'STALE') {
  const before = t.save()
  const check = t.session.check(user, cmd)
  assert.equal(check.code, code)
  assert.deepEqual(Object.keys(check).sort(), ['code', 'message', 'ok'])
  const { view, ...result } = t.session.dispatch(user, cmd)
  assert.deepEqual(result, check)
  assert.deepEqual(view, t.view(user))
  assert.deepEqual(t.save(), before)
  return check
}

test('Два гостя на мосту с ревизии 2. Номер запроса, фактическая база записи v1 и восстановление', () => {
  const t = start()
  const first = t.request(ira), second = t.request(lev, 'b')
  const original = structuredClone(second)
  assert.equal(second.revision, 2)
  assert.equal(first.requestId, second.requestId)
  assert.equal(t.session.check('b', second).ok, true)
  assert.equal(t.session.dispatch('a', first).view.revision, 3)
  const before = t.save()
  assert.deepEqual(t.session.check('b', second), { ok: true, costs: [] })
  assert.deepEqual(t.save(), before)
  const reply = t.session.dispatch('b', second)
  assert.equal(reply.ok, true)
  assert.equal(reply.view.revision, 4)
  assert.deepEqual(reply.view.entities.ira.position, ira.args)
  assert.deepEqual(reply.view.entities.lev.position, lev.args)
  assert.deepEqual(second, original)
  const saved = decodeSave(encodeSave(t.build, t.save()), t.build)
  assert.deepEqual(saved.journal.map(e => [e.revision, e.command.revision]), [[1, 0], [2, 1], [3, 2], [4, 3]])
  assert.equal(t.session.dispatch('b', second).duplicate, true)
  denied(t, 'b', { ...second, revision: 3 }, 'CONFLICT')
  denied(t, 'b', { ...second, requestId: 'again' })
  assert.deepEqual(t.save(), saved)
  const forged = structuredClone(saved)
  forged.journal.at(-1).command.revision = second.revision
  assert.throws(() => t.session.restore(forged), { code: 'STATE' })
  assert.equal(t.session.dispatch('b', second).duplicate, true)
  const after = t.session.restore(saved)
  assert.notEqual(after.sessionId, second.sessionId)
  denied(t, 'b', second, 'SESSION')
  denied(t, 'b', { ...second, sessionId: after.sessionId })
  assert.deepEqual(after.pending, ['ira', 'lev'])
  t.send(assign('lev', 'b'))
  const next = t.request({ ...move('lev', 3, 3), requestId: second.requestId }, 'b')
  const accepted = t.session.dispatch('b', next)
  assert.ok(accepted.ok && !accepted.duplicate)
  assert.equal(accepted.view.revision, 6)
  assert.equal(t.session.dispatch('b', next).duplicate, true)
})

test('Северный тракт. Два пути по дороге с шагом автора и туманом совпадают с последовательной игрой', () => {
  for (const distance of [1, 3]) {
    const source = project('expedition')
    const t = start(source), sequential = start(source)
    const kind = distance === 1 ? 'action' : 'route'
    const a = move('ira', 12 + distance, 47, kind)
    const b = move('lev', 12 + distance, 48, kind)
    const cmd = t.request(b, 'b')
    const plan = t.session.check('b', cmd)
    assert.equal(plan.ok, true)
    t.send(a, 'a')
    sequential.send(a, 'a')
    const expected = sequential.send(b, 'b')
    const before = t.save()
    assert.deepEqual(t.session.check('b', cmd), plan)
    assert.deepEqual(t.save(), before)
    const answer = t.session.dispatch('b', cmd)
    assert.equal(answer.ok, true)
    assert.equal(answer.view.revision, 4)
    assert.equal(answer.view.entities.lev.fields.расход, distance)
    assert.deepEqual(answer.view.map, expected.map)
    assert.deepEqual(answer.view.journal, expected.journal)
    const saved = t.save()
    assert.deepEqual(saved.world, sequential.save().world)
    assert.deepEqual(saved.explored, sequential.save().explored)
    assert.equal(t.session.dispatch('b', cmd).duplicate, true)
    assert.deepEqual(t.save(), saved)
    t.reopen()
    t.send(assign('lev', 'b'))
    assert.deepEqual(t.view('b').map, expected.map)
  }
})

test('Видимая гонка за клетку и блокировка середины старого пути не разрешают автоматический обход', () => {
  for (const [kind, x] of [['action', 2], ['route', 2], ['route', 3]]) {
    const source = project()
    if (x === 3) source.campaign.scene.modes.Travel.blockPieces = true
    source.campaign.entities.lev.fields.x = 2
    const t = start(source)
    const cmd = t.request(move('ira', x, 2, kind))
    const plan = t.session.check('a', cmd)
    assert.equal(plan.ok, true)
    t.send(move('lev', 2, 2), 'b')
    assert.match(denied(t, 'a', cmd, 'OCCUPIED').message, /занята/)
    if (x === 3) {
      const current = t.check(route('ira', 3, 2))
      assert.equal(current.ok, true)
      assert.notDeepEqual(current.path, plan.path)
    } else {
      const fresh = move('ira', x, 2, kind)
      assert.equal(t.check(fresh).ok, true)
      assert.deepEqual(t.send(fresh, 'a').map.stacks, [{ x, y: 2, ids: ['lev', 'ira'] }])
    }
  }
})

test('Освободился короткий путь. Подтверждение длинного пути не выбирает другой за игрока', () => {
  const source = project()
  source.campaign.scene.modes.Travel.blockPieces = true
  source.campaign.entities.lev.fields = { x: 2, y: 2 }
  const t = start(source)
  const cmd = t.request(route('ira', 3, 2))
  const old = t.session.check('a', cmd)
  assert.ok(old.path.length > 2)
  t.send(move('lev', 2, 1), 'b')
  assert.equal(t.check(route('ira', 3, 2)).path.length, 2)
  denied(t, 'a', cmd)
})

test('За туманом, при скрытой фигуре и при закрытой координате нет отдельного сигнала о препятствии', () => {
  const answers = []
  for (const secrecy of ['memory', 'hidden', 'field']) {
    const source = project()
    const far = secrecy === 'memory'
    const x = far ? 3 : 2
    source.campaign.entities.lev.fields.x = x
    if (far) source.campaign.scene.map.fog = { radius: 1, memory: true }
    if (secrecy === 'hidden') source.campaign.scene.hidden = ['lev']
    if (secrecy === 'field') source.campaign.ui.fields.Путник.x = { label: 'X', visibility: 'owner' }
    const t = start(source)
    if (far) {
      t.send(ira, 'a')
      t.send(move('ira', 1, 2), 'a')
      assert.equal(t.view().map.fog.rows[2][x], '1')
    }
    const cmd = t.request(move('ira', x, 2, far ? 'route' : 'action'))
    assert.equal(t.session.check('a', cmd).ok, true)
    t.send(move('lev', x, 2), secrecy === 'hidden' ? 'gm' : 'b')
    assert.equal(t.view().entities.lev?.position, undefined)
    answers.push(denied(t, 'a', cmd))
    const current = t.check(move('ira', x, 2, far ? 'route' : 'action'))
    assert.equal(current.code, far ? 'ROUTE' : 'RULE')
  }
  assert.deepEqual(answers[0], answers[1])
  assert.deepEqual(answers[1], answers[2])
})

test('Окно из 16 движений. Возврат своего героя, неизвестные и будущие ревизии требуют нового намерения', () => {
  for (const n of [16, 17]) {
    const t = start()
    const cmd = t.request(ira)
    for (let i = 0; i < n; i++) t.send(move('lev', i % 2 ? 1 : 2, 3), 'b')
    denied(t, 'a', { ...cmd, revision: 1 })
    denied(t, 'a', { ...cmd, revision: 200 })
    if (n === 16) {
      const result = t.session.dispatch('a', cmd)
      assert.equal(result.ok, true)
      assert.equal(result.view.revision, 19)
    } else denied(t, 'a', cmd)
  }
  const t = start()
  const cmd = t.request({ ...ira, requestId: 'earlier' })
  t.send(ira, 'a')
  t.send(move('ira', 1, 2), 'a')
  t.send(lev, 'b')
  denied(t, 'a', cmd)
})

test('Нет переноса через отзыв и возврат прав, паузу, смену режима или правку ведущего', () => {
  const cases = [
    [assign('ira', null), assign('ira', 'a')],
    [{ kind: 'pause', paused: true }, { kind: 'pause', paused: false }],
    [{ kind: 'mode', mode: 'Camp' }, { kind: 'mode', mode: 'Travel' }],
    [{ kind: 'modeAccess', allowed: false }, { kind: 'modeAccess', allowed: true }],
    [{ kind: 'hide', actor: 'ira', hidden: true }, { kind: 'hide', actor: 'ira', hidden: false }],
    [{ kind: 'place', actor: 'ira', x: 0, y: 2 }, { kind: 'place', actor: 'ira', x: 1, y: 2 }],
  ]
  for (const sequence of cases) {
    const t = start()
    const cmd = t.request(ira)
    t.send(lev, 'b')
    for (const body of sequence) t.send(body)
    t.send(move('lev', 1, 3), 'b')
    denied(t, 'a', cmd)
  }
  const t = start(ship())
  const cmd = t.request({ ...move('ira', 2, 2), action: 'Шаг' })
  assert.equal(t.session.check('a', cmd).ok, true)
  for (const value of ['hold', 'deck']) t.send({ kind: 'set', actor: 'station', field: 'место', value })
  denied(t, 'a', cmd)
})

test('Нельзя перенести чужое действие, пакет целей, команду ведущего и обычный эффект по клетке', () => {
  const source = project()
  const hero = source.rules.types.Путник
  hero.actions.Маячок = { params: { x: 'Number', y: 'Number' }, do: ['self.урон += 1'] }
  source.campaign.scene.modes.Travel.actions.push('Маячок')
  source.campaign.ui.actions.Маячок = { label: 'Маячок', input: { kind: 'cell', x: 'x', y: 'y' } }
  const t = start(source)
  const spell = t.request({ ...ira, action: 'Маячок' })
  assert.equal(t.session.check('a', spell).ok, true)
  const request = t.request(ira)
  const batch = t.request({ kind: 'cells', actor: 'ira', action: 'Идти' })
  const pause = t.request({ kind: 'pause', paused: true })
  t.send(lev, 'b')
  denied(t, 'a', spell)
  denied(t, 'stranger', request)
  denied(t, 'a', batch)
  denied(t, 'gm', pause)
})

test('Вход в бой останавливает перестановку. Просроченный Манёвр не принимается даже в свой ход', () => {
  const t = start()
  const late = t.request(lev, 'b')
  const fight = t.send(route('ira', 4, 2), 'a')
  assert.equal(fight.mode.id, 'Fight')
  denied(t, 'b', late)
  const next = t.request({ ...lev, action: 'Манёвр' }, 'b')
  t.send({ kind: 'endTurn', actor: 'ira' }, 'a')
  assert.equal(t.view('b').turns.current, 'lev')
  denied(t, 'b', next)
})

function linked() {
  const source = project()
  source.rules.types.Путник.relations.друг = 'Путник'
  source.campaign.entities.ira.relations.друг = 'lev'
  source.campaign.entities.lev.relations.друг = 'ira'
  return source
}

test('Скрытая цена, новый эффект без записи поля и лишний бросок отклоняются атомарно', () => {
  for (const change of ['cost', 'status', 'roll']) {
    const source = linked()
    const hero = source.rules.types.Путник
    const action = hero.actions.Идти
    if (change === 'cost') {
      source.campaign.ui.fields.Путник.силы.visibility = 'gm'
      action.cost = { силы: 'self.друг.x == 1 ? 1 : 2' }
      action.do.push('self.силы = self.запас')
    } else if (change === 'status') {
      hero.statuses = { След: {} }
      action.do.push({ if: 'self.друг.x == 2', then: ["apply(self, 'След')"] })
    } else {
      action.do.push({ if: 'self.друг.x == 2', then: ["self.урон = roll('1d4')"] })
    }
    const t = start(source)
    const cmd = t.request(lev, 'b')
    assert.deepEqual(t.session.check('b', cmd), { ok: true, costs: [] })
    t.send(ira, 'a')
    assert.deepEqual(t.check(lev, 'b'), { ok: true, costs: [] })
    denied(t, 'b', cmd)
  }
})

test('Проба и повтор не удваивают бросок. Изменившийся генератор исключает старое случайное действие', () => {
  const source = project()
  const type = source.rules.types.Путник
  type.fields.счёт = 0
  type.actions.Идти.do.push({ if: 'self.y == 3', then: ["self.счёт += roll('1d6')"] })
  const t = start(source), control = start(source)
  const cmd = t.request(lev, 'b')
  t.send(ira, 'a')
  const before = t.save()
  for (let i = 0; i < 2; i++) assert.equal(t.session.check('b', cmd).ok, true)
  assert.deepEqual(t.save(), before)
  assert.equal(t.session.dispatch('b', cmd).ok, true)
  assert.equal(t.session.dispatch('b', cmd).duplicate, true)
  control.send(ira, 'a')
  control.send(lev, 'b')
  assert.deepEqual(t.save().world, control.save().world)
  assert.equal(t.save().journal.at(-1).receipts.flatMap(r => r.rolls).length, 1)
  type.actions.Идти.do = ['self.x = x', 'self.y = y', "self.счёт += roll('1d1')"]
  const changed = start(source)
  const old = changed.request(lev, 'b')
  changed.send(ira, 'a')
  denied(changed, 'b', old)
})

function road() {
  const source = project()
  const { entities, scene } = source.campaign
  entities.lev.fields = { x: 2, y: 2 }
  delete scene.modes.Travel.blockPieces
  const walk = source.rules.types.Путник.actions.Идти
  walk.when = 'расстояние(self, x, y) == 1 && цена(self.берег, x, y) > 0'
  return source
}

function encounter() {
  const source = road()
  source.campaign.scene.modes.Travel.stepStart = 'подготовка'
  // В этой пробе оба шага тратят силы без восстановления в пути.
  source.campaign.scene.modes.Travel.stepEnd = null
  const hero = source.rules.types.Путник
  Object.assign(hero.fields, { шаги: 0, встречи: 0, начало: 0 })
  hero.triggers.Отсчёт = { event: 'подготовка', do: ['self.начало += 1'] }
  const walk = hero.actions.Идти
  walk.cost = { силы: 1 }
  walk.do.push('self.шаги += 1', {
    if: 'any(self.берег.фигуры, ф => ф != self && ф.x == self.x && ф.y == self.y)',
    then: ['self.встречи += 1'],
  })
  return source
}

const bridge = route('ira', 3, 2)
const straight = [{ x: 2, y: 2 }, { x: 3, y: 2 }]
const input = (view, name = 'Идти') => view.entities.ira.actions.find(a => a.name === name).input

test('Прямой маршрут проходит через видимого напарника с полной оплатой и реакцией на каждой клетке', () => {
  for (const reverse of [false, true]) {
    const source = encounter()
    if (reverse) {
      source.campaign.scene.modes.Travel.blockPieces = false
      source.campaign.scene.map.pieces.reverse()
    }
    const t = start(source)
    assert.equal(input(t.view()).passThrough, true)
    assert.equal(input(t.view('gm')).passThrough, true)
    const before = t.save()
    assert.deepEqual(t.check(bridge), {
      ok: true, path: straight, costs: [{ id: 'ira', field: 'силы', amount: 2 }], revision: 2,
    })
    assert.deepEqual(t.save(), before)
    for (const body of [ira, route('ira', 2, 2)]) assert.equal(t.check(body).ok, true)
    const cells = t.check({ kind: 'cells', actor: 'ira', action: 'Идти', cells: [ira.args] })
    assert.deepEqual(cells.cells, [{ ...ira.args, costs: [{ id: 'ira', field: 'силы', amount: 1 }] }])
    assert.deepEqual(t.save(), before)
    const view = t.send(bridge, 'a')
    assert.deepEqual(view.entities.ira.position, straight[1])
    assert.deepEqual(view.entities.lev.position, straight[0])
    const { шаги, встречи, начало, силы } = view.entities.ira.fields
    assert.deepEqual({ шаги, встречи, начало, силы }, { шаги: 2, встречи: 1, начало: 2, силы: 2 })
    assert.equal(view.revision, 3)
    const entry = t.save().journal.at(-1)
    assert.equal(entry.receipts.length, 4)
    assert.deepEqual(entry.motion.path, straight)
    t.reopen()
    assert.deepEqual(t.view('gm').entities.ira.position, straight[1])
  }
})

test('Остановиться на видимой фигуре вне отряда нельзя, даже если можно пройти мимо неё', () => {
  const t = start(encounter())
  t.send({ kind: 'remove', actor: 'lev' })
  for (const body of [ira, route('ira', 2, 2)]) denied(t, 'a', t.request(body), 'OCCUPIED')
  assert.deepEqual(t.check({ kind: 'cells', actor: 'ira', action: 'Идти', cells: [ira.args] }).cells, [])
  assert.deepEqual(t.check(bridge).path, straight)
  t.send(bridge, 'a')
  assert.deepEqual(t.view().entities.lev.position, straight[0])
})

test('Остановка при входе в зону с фигурой и появление третьей фигуры никогда не оставляют совместную позицию', () => {
  const source = encounter()
  source.campaign.entities.lev.fields.x = 4
  const t = start(source)
  const crossing = route('ira', 5, 2)
  for (const user of ['gm', 'a']) denied(t, user, t.request(crossing, user), 'OCCUPIED')
  assert.equal(t.view().mode.id, 'Travel')
  t.send(move('lev', 3, 2), 'b')
  const view = t.send(crossing, 'a')
  assert.equal(view.mode.id, 'Fight')
  assert.deepEqual(view.entities.ira.position, { x: 4, y: 2 })
  assert.equal(view.entities.ira.fields.встречи, 1)
  assert.equal(view.journal.at(-1).travel, undefined)
  assert.equal(t.view('gm').journal.at(-1).motion.free, undefined)
  t.reopen()
  assert.equal(t.view('gm').mode.id, 'Fight')
  assert.equal(t.view('gm').journal.at(-1).motion.free, undefined)

  const third = road()
  third.campaign.scene.hidden = ['goblin']
  third.rules.types.Путник.actions.Идти.do.push({
    if: 'x == 2', then: ['self.берег.страж.x = x', 'self.берег.страж.y = y'],
  })
  const overlap = start(third)
  denied(overlap, 'gm', overlap.request(bridge, 'gm'), 'MAP')
  denied(overlap, 'a', overlap.request(bridge), 'RULE')
})

test('У блокировки, проверки автора и боевого режима остаётся приоритет над проходом', () => {
  for (const rule of ['author', 'mode', 'fight']) {
    const source = road()
    const { modes } = source.campaign.scene
    let cmd = bridge
    if (rule === 'mode') modes.Travel.blockPieces = true
    if (rule === 'author') source.rules.types.Путник.actions.Идти.when = 'шаг(self, x, y)'
    if (rule === 'fight') {
      source.campaign.scene.mode = 'Fight'
      cmd = { ...bridge, action: 'Манёвр' }
      source.rules.types.Путник.actions.Манёвр.when = source.rules.types.Путник.actions.Идти.when
    }
    const t = start(source)
    const control = input(t.view(), cmd.action)
    assert.equal(control.movement, true)
    assert.equal(control.passThrough, rule === 'author' ? true : undefined)
    assert.equal(control.stackable, rule === 'author' ? true : undefined)
    const check = t.check(cmd)
    assert.equal(check.ok, true)
    assert.equal(check.path.length, 4)
    assert.ok(!check.path.some(cell => cell.x === 2 && cell.y === 2))
    t.send(cmd, 'a')
    assert.deepEqual(t.save().journal.at(-1).motion.path, check.path)
    if (rule === 'fight') {
      assert.equal(t.view().journal.at(-1).travel, undefined)
      assert.equal(t.view('gm').journal.at(-1).motion.free, undefined)
    }
  }
  for (const [mode, value] of [['Fight', false], ['Travel', 1], ['Travel', null]]) {
    const build = structuredClone(start(road()).build)
    build.scene.modes[mode].blockPieces = value
    assert.throws(() => createSession(build), { code: 'MODE' })
  }
})

test('Журнал открывает только признак свободного движения. После паузы и загрузки метки сохраняют смысл', () => {
  const t = start(road())
  t.send(bridge, 'a')
  t.send({ kind: 'pause', paused: true })
  t.send(move('ira', 3, 3))
  t.send({ kind: 'pause', paused: false })
  t.send(move('ira', 2, 3), 'a')
  function verify() {
    const gm = t.view('gm').journal.filter(entry => entry.motion)
    const publicRows = t.view('b').journal.filter(entry => entry.action === 'Идти')
    assert.deepEqual(gm.map(entry => entry.motion.free), [true, undefined, true])
    assert.deepEqual(publicRows.map(entry => entry.travel), [true, undefined, true])
    for (const entry of publicRows) {
      for (const key of ['motion', 'path', 'command', 'receipts', 'free']) assert.ok(!(key in entry))
    }
    const raw = t.save().journal.filter(entry => entry.motion)
    for (const entry of raw) {
      assert.deepEqual(Object.keys(entry.motion).sort(), ['from', 'path'])
      assert.equal(Object.hasOwn(entry.public, 'travel'), false)
    }
  }
  verify()
  t.reopen()
  verify()
  const forged = t.save()
  forged.journal.at(-1).motion.free = true
  assert.throws(() => t.session.restore(forged), { code: 'STATE' })
  verify()
})

test('Через скрытую фигуру или закрытую координату нет ни прохода, ни подсказывающего обхода', () => {
  const failures = []
  for (const hide of ['hidden', 'field']) {
    const source = road()
    if (hide === 'hidden') source.campaign.scene.hidden = ['lev']
    else source.campaign.ui.fields.Путник.y = { label: 'Y', visibility: 'owner' }
    const t = start(source)
    assert.equal(t.view().entities.lev?.position, undefined)
    failures.push(denied(t, 'a', t.request(bridge), 'RULE'))
    assert.deepEqual(t.check(bridge, 'gm').path, straight)
    t.send(bridge)
    assert.deepEqual(t.view('gm').entities.ira.position, bridge.args)
  }
  assert.deepEqual(failures[0], failures[1])
})

test('Встречные перемещения через клетку в середине маршрута допускаются только с прежним результатом', () => {
  for (const change of ['none', 'effect', 'author']) {
    const source = change === 'effect' ? encounter() : road()
    if (change === 'author') source.rules.types.Путник.actions.Идти.when = 'шаг(self, x, y)'
    source.campaign.entities.lev.fields.y = 3
    const t = start(source)
    const cmd = t.request(bridge)
    const plan = t.session.check('a', cmd)
    assert.deepEqual(plan.path, straight)
    t.send(move('lev', 2, 2), 'b')
    if (change === 'none') {
      assert.deepEqual(t.session.check('a', cmd), plan)
      const result = t.session.dispatch('a', cmd)
      assert.ok(result.ok)
      assert.deepEqual(result.view.entities.ira.position, bridge.args)
      assert.deepEqual(result.view.entities.lev.position, ira.args)
    } else {
      denied(t, 'a', cmd, change === 'author' ? 'OCCUPIED' : 'STALE')
    }
  }
})

const walk = (x, y, actor = 'p1', kind = 'route') => ({ kind, actor, action: 'Walk', args: { x, y } })

test('Стрелка после шага. Прямая через напарника при равной цене важнее двух диагоналей', () => {
  const t = table(project('travel-five'))
  t.send(assign('p1', 'a'))
  t.send(walk(2, 3, 'p1', 'action'), 'a')
  assert.deepEqual(t.check(walk(2, 5)).path, [{ x: 2, y: 4 }, { x: 2, y: 5 }])
  assert.deepEqual(t.check(walk(4, 3)).path, [{ x: 3, y: 3 }, { x: 4, y: 3 }])
  assert.equal(t.send(walk(2, 5), 'a').entities.p1.fields.steps, 3)
})

test('Все четыре направления через ряд фигур. Стена, запрет и более дешёвый обход имеют приоритет', () => {
  for (const [dx, dy] of [[0, 1], [1, 0], [0, -1], [-1, 0]]) {
    const point = n => ({ x: 12 + n * dx, y: 8 + n * dy })
    const { x, y } = point(1), goal = point(3)
    const cmd = walk(goal.x, goal.y)
    for (const reason of ['direct', 'block', 'wall', 'cost']) {
      const source = project('travel-five')
      const { entities, scene } = source.campaign
      entities.p1.fields = point(0)
      entities.p2.fields = reason === 'wall' ? { x: 2, y: 4 } : point(1)
      entities.p3.fields = point(2)
      if (reason === 'block') scene.modes.Travel.blockPieces = true
      if (reason === 'wall') scene.map.terrain[y][x] = 0
      if (reason === 'cost') {
        scene.map.terrain[y][x] = 4
        source.rules.types.Walker.actions.Walk.cost.energy = 'x == ' + x + ' && y == ' + y + ' ? 4 : 1'
      }
      const t = table(source)
      t.send(assign('p1', 'a'))
      if (reason === 'wall') {
        assert.equal(t.check(cmd).code, 'ROUTE')
        // Сначала за стеной ничего не видно. Третий наблюдатель открывает цель.
        t.send(assign('p3', 'a'))
      }
      const plan = t.check(cmd)
      assert.equal(plan.ok, true)
      assert.equal(plan.path.length, 3)
      assert.deepEqual(plan.costs, [{ id: 'p1', field: 'energy', amount: 3 }])
      if (reason === 'direct') assert.deepEqual(plan.path, [point(1), point(2), goal])
      else {
        assert.ok(!plan.path.some(p => p.x === x && p.y === y))
        if (reason === 'block') assert.ok(!plan.path.some(p => p.x === point(2).x && p.y === point(2).y))
      }
      const { energy, steps } = t.send(cmd, 'a').entities.p1.fields
      assert.deepEqual({ energy, steps }, { energy: 1000, steps: 3 })
      assert.deepEqual(paidEnergy(t.save(), 'p1'), [1, 1, 1])
      assert.deepEqual(t.save().journal.at(-1).motion.path, plan.path)
    }
  }
})

test('Пять игроков из одной ревизии движутся по своим дорожкам. Сохраняются каждый расход и фактическая база', () => {
  const t = table(project('travel-five'))
  const players = ['p1', 'p2', 'p3', 'p4', 'p5']
  for (const id of players) t.send(assign(id, id))
  for (let i = 1; i <= 3; i++) {
    const kind = i === 3 ? 'route' : 'action'
    const x = i === 3 ? 9 : 2 + i
    const requests = players.map((id, k) => t.request(walk(x, 2 * k + 2, id, kind), id))
    for (const req of requests.reverse()) {
      const before = t.view('gm').revision
      const preview = t.session.check(req.actor, req)
      assert.equal(preview.ok, true)
      assert.deepEqual(preview.costs, [{ id: req.actor, field: 'energy', amount: kind === 'route' ? 5 : 1 }])
      const result = t.session.dispatch(req.actor, req)
      assert.ok(result.ok)
      assert.equal(result.view.revision, before + 1)
      assert.equal(t.save().journal.at(-1).command.revision, before)
      assert.equal(t.session.dispatch(req.actor, req).duplicate, true)
    }
  }
  t.reopen()
  const gm = t.view('gm')
  assert.equal(gm.revision, 20)
  for (const id of players) {
    assert.equal(gm.entities[id].fields.energy, 1000)
    assert.deepEqual(paidEnergy(t.save(), id), Array(7).fill(1))
    assert.equal(gm.entities[id].fields.steps, 7)
  }
})

function ferry() {
  const source = linked()
  const { entities, scene, ui } = source.campaign
  const { Путник, Берег } = source.rules.types
  const pass = structuredClone(Путник.actions.Идти)
  source.rules.types.Билет = {
    relations: { владелец: 'Путник?' }, grantTo: 'владелец', grants: { Пройти: pass },
  }
  Object.assign(Берег.relations, { первый: 'Билет', второй: 'Билет' })
  Object.assign(entities.shore.relations, { первый: 'oldPass', второй: 'newPass' })
  entities.oldPass = { type: 'Билет', relations: { владелец: 'lev' } }
  entities.newPass = { type: 'Билет', relations: { владелец: null } }
  Путник.actions.Идти.do.push({
    if: 'x == 2',
    then: ['self.берег.первый.владелец = null', 'self.берег.второй.владелец = self.друг'],
    else: ['self.берег.второй.владелец = null', 'self.берег.первый.владелец = self.друг'],
  })
  ui.actions.Пройти = { ...ui.actions.Идти, label: 'Пройти по билету' }
  scene.modes.Travel.actions.push('Пройти')
  scene.modes.Travel.movement.push('Пройти')
  return source
}

test('Одинаковые название, цена и координаты не заменяют исходный билет, даже после его возврата', () => {
  for (const kind of ['action', 'route']) {
    const t = start(ferry())
    const body = { ...lev, action: 'Пройти', kind }
    const cmd = t.request(body, 'b')
    const issuer = () => t.view('b').entities.lev.actions.find(a => a.name === 'Пройти').via.source
    assert.equal(issuer(), 'oldPass')
    assert.ok(t.session.check('b', cmd).ok)
    t.send(ira, 'a')
    assert.equal(issuer(), 'newPass')
    assert.ok(t.check(body, 'b').ok)
    denied(t, 'b', cmd)
    t.send(move('ira', 1, 2), 'a')
    assert.equal(issuer(), 'oldPass')
    assert.ok(t.check(body, 'b').ok)
    denied(t, 'b', cmd)
    assert.deepEqual(t.send(body, 'b').entities.lev.position, lev.args)
    t.reopen()
    assert.deepEqual(t.view('gm').entities.lev.position, lev.args)
  }
})

test('Реакция на шаг передвинула второго героя и вернула его на место внутри одной команды', () => {
  const source = linked()
  source.rules.types.Путник.actions.Идти.do.push({
    if: 'self.y == 2', then: ['self.друг.x += 1', 'self.друг.x -= 1'],
  })
  const t = start(source)
  const before = t.view('b').entities.lev.position
  const cmd = t.request(lev, 'b')
  t.send(ira, 'a')
  assert.deepEqual(t.view('b').entities.lev.position, before)
  const writes = t.save().journal.at(-1).receipts.flatMap(r => r.changes).filter(c => c.id === 'lev')
  assert.deepEqual(writes.map(c => c.after), [2, 1])
  denied(t, 'b', cmd)
})

test('Скрытый сосед на диагонали не меняет другой путь, в том числе при проверке занятости автором', () => {
  for (const [blockPieces, authored] of [[true, false], [false, false], [true, true], [false, true]]) {
    const source = project('travel-five')
    const { scene, entities } = source.campaign
    delete scene.map.fog
    scene.modes.Travel.blockPieces = blockPieces
    if (authored) {
      const { Walker } = source.rules.types
      Walker.relations = { neighbor: 'Walker' }
      for (const id of scene.map.pieces) entities[id].relations = { neighbor: id === 'p1' ? 'p2' : 'p1' }
      Walker.actions.Walk.when += ' && (self.neighbor.x != x || self.neighbor.y != y)'
    }
    for (const [x, y] of [[3, 1], [3, 3], [1, 3]]) scene.map.terrain[y][x] = 0
    const trials = []
    for (const far of [true, false]) {
      entities.p2.fields = far ? { x: 2, y: 4 } : { x: 1, y: 1 }
      const t = table(source)
      t.send({ kind: 'hide', actor: 'p2', hidden: true })
      t.send(assign('p1', 'a'))
      assert.equal(t.view().entities.p2, undefined)
      if (!far) denied(t, 'a', t.request(walk(1, 1)), 'RULE')
      const plan = t.check(walk(4, 3))
      assert.deepEqual(plan.path, [{ x: 3, y: 2 }, { x: 4, y: 3 }])
      const result = t.send(walk(4, 3), 'a')
      trials.push({ plan, journal: result.journal, energy: result.entities.p1.fields.energy })
    }
    assert.deepEqual(trials[0], trials[1])
  }
})

function tollRoad() {
  const source = project('travel-five')
  const { scene, entities } = source.campaign
  delete scene.map.landscape
  scene.map.fog.radius = 1
  const early = Array.from({ length: 32 }, () => Array(36).fill(1))
  const late = structuredClone(early)
  late[2][4] = 9
  const type = 'List<List<Number>>'
  source.rules.types.Road = { fields: {
    early: { type }, late: { type }, closed: false,
    grid: { type, calc: 'self.closed ? self.late : self.early' },
  } }
  entities.road = { type: 'Road', fields: { early, late } }
  scene.map.terrain = { id: 'road', field: 'grid' }
  const walker = source.rules.types.Walker
  walker.relations = { road: 'Road' }
  for (const id of scene.map.pieces) entities[id].relations = { road: 'road' }
  walker.actions.Walk.do.push({ if: 'self.y == 4 && self.x == 3', then: ['self.road.closed = true'] })
  walker.actions.Walk.cost.energy = 'self.road.closed && x == 4 && y == 2 ? 9 : 1'
  return source
}

test('Изменение реальной цены за туманом отменяет старую команду без выдачи суммы и перезаписи памяти', () => {
  const t = table(tollRoad())
  t.send(assign('p1', 'a'))
  t.send(assign('p2', 'b'))
  t.send(walk(3, 2), 'a')
  t.send(walk(4, 2), 'a')
  t.send(walk(2, 2), 'a')
  const go = walk(5, 2)
  const old = t.request(go)
  const preview = t.check(go)
  assert.deepEqual(preview.costs, [])
  assert.equal(t.view().map.fog.rows[2][4], '1')
  t.send(walk(3, 4, 'p2', 'action'), 'b')
  assert.equal(t.view().map.tiles[2][4], 1)
  assert.equal(t.view('gm').map.tiles[2][4], 9)
  const updated = t.check(go)
  assert.deepEqual(updated, { ...preview, revision: old.revision + 1 })
  denied(t, 'a', old)
  // Игрок ещё видит прежнее значение. Для следующего независимого
  // движения сохраняются и фактическая цена шага, и известное представление.
  const current = t.request(go)
  t.send(walk(4, 4, 'p2', 'action'), 'b')
  const before = t.save()
  assert.deepEqual(t.session.check('a', current), updated)
  assert.deepEqual(t.save(), before)
  const moved = t.session.dispatch('a', current)
  assert.ok(moved.ok)
  assert.equal(moved.view.entities.p1.fields.energy, 1000)
  assert.equal(moved.view.entities.p1.fields.steps, 7)
  assert.deepEqual(paidEnergy(t.save(), 'p1'), [1, 1, 1, 1, 1, 9, 1])
  assert.equal(moved.view.map.tiles[2][4], 9)
  t.reopen()
  t.send(assign('p1', 'a'))
  assert.deepEqual(t.view().map, moved.view.map)
})

test('Раздробленная разведка сохраняет путь и цену при возврате через память', () => {
  const t = table(tollRoad())
  t.send(assign('p1', 'a'))
  t.send(assign('p2', 'b'))
  for (let x = 3; x <= 30; x++) t.send(walk(x, 2, 'p1', 'action'), 'a')
  assert.ok(t.save().explored.p1.length > 72)
  const req = t.request(walk(25, 2))
  const plan = t.session.check('a', req)
  assert.equal(plan.path.length, 5)
  assert.deepEqual(plan.costs, [])
  t.send(walk(2, 5, 'p2', 'action'), 'b')
  assert.deepEqual(t.session.check('a', req), plan)
  const result = t.session.dispatch('a', req)
  assert.ok(result.ok)
  assert.equal(result.view.entities.p1.fields.energy, 1000)
  assert.equal(result.view.entities.p1.fields.steps, 33)
  assert.deepEqual(paidEnergy(t.save(), 'p1'), Array(33).fill(1))
  t.reopen()
  t.send(assign('p1', 'a'))
  assert.deepEqual(t.view().map, result.view.map)
})

function partner() {
  const source = linked()
  const { scene, ui } = source.campaign
  scene.map.fog = { radius: 1, memory: true }
  const hero = source.rules.types.Путник
  hero.grantTo = 'друг'
  hero.grants = { Поддержка: structuredClone(hero.actions.Идти) }
  ui.actions.Поддержка = { ...ui.actions.Идти, label: 'Шаг с поддержкой' }
  scene.modes.Travel.actions.push('Поддержка')
  scene.modes.Travel.movement.push('Поддержка')
  return source
}

test('Источник выдаваемого движения исчезал из обзора. Возврат той же поддержки не разрешает старый шаг', () => {
  const t = start(partner())
  const body = { ...lev, action: 'Поддержка' }
  const cmd = t.request(body, 'b')
  assert.ok(t.session.check('b', cmd).ok)
  t.send(move('ira', 1, 1), 'a')
  assert.equal(t.view('b').entities.ira, undefined)
  assert.equal(t.check(body, 'b').code, 'ACTION')
  t.send(move('ira', 1, 2), 'a')
  assert.ok(t.check(body, 'b').ok)
  denied(t, 'b', cmd)
})

test('На второй доске два независимых шага сохраняют отдельную разведку палубы и трюма', () => {
  const t = start(ship())
  const hop = (actor, x, y) => ({ ...move(actor, x, y), action: 'Шаг' })
  t.send({ kind: 'action', actor: 'ira', action: 'Спуск' }, 'a')
  const before = t.save().boardExplored
  const cmd = t.request(hop('ira', 2, 2))
  const plan = t.session.check('a', cmd)
  assert.ok(plan.ok)
  t.send(hop('lev', 5, 3), 'b')
  assert.deepEqual(t.session.check('a', cmd), plan)
  const moved = t.session.dispatch('a', cmd)
  assert.ok(moved.ok)
  assert.equal(moved.view.map.board.id, 'hold')
  const after = t.save().boardExplored
  assert.deepEqual(after.deck, before.deck)
  assert.notDeepEqual(after.hold, before.hold)
  t.reopen()
  assert.deepEqual(t.save().boardExplored, after)
  t.send(assign('ira', 'a'))
  assert.deepEqual(t.view().map, moved.view.map)
})

test('Новая цена на всём маршруте не превращает попутчика в препятствие', () => {
  const source = linked()
  source.campaign.entities.lev.fields.x = 2
  const go = source.rules.types.Путник.actions.Идти
  go.when = 'расстояние(self, x, y) == 1 && цена(self.берег, x, y) > 0'
  go.cost = { силы: 'self.y == 2 && self.друг.y == 2 ? 5 : 1' }
  const t = start(source)
  const cmd = t.request(bridge)
  assert.deepEqual(t.session.check('a', cmd).path, straight)
  t.send(move('lev', 2, 2), 'b')
  assert.deepEqual(t.view().entities.lev.position, straight[0])
  assert.equal(t.check(bridge).code, 'RULE')
  denied(t, 'a', cmd)
})

test('Подготовка сдвигает соседа. Шаг, подсветка и финиш маршрута учитывают исходную видимую занятость', () => {
  const source = linked()
  source.campaign.entities.lev.fields = { x: 2, y: 2 }
  source.campaign.scene.modes.Travel.stepStart = 'подготовка'
  source.rules.types.Путник.triggers.Сдвиг = { event: 'подготовка', do: ['self.друг.y = 3'] }
  const t = start(source)
  denied(t, 'a', t.request(ira), 'OCCUPIED')
  denied(t, 'a', t.request(route('ira', 2, 2)), 'OCCUPIED')
  const targets = t.check({ kind: 'cells', actor: 'ira', action: 'Идти', cells: [ira.args] })
  assert.deepEqual(targets.cells, [])
  assert.deepEqual(t.view().entities.lev.position, ira.args)
  t.send(bridge, 'a')
  assert.deepEqual(t.view().entities.lev.position, lev.args)
  assert.deepEqual(t.view().entities.ira.position, bridge.args)
})

test('Северный тракт. Видимый путь к (96,25) не пробует диагональ за туманом и не зависит от скрытого Льва', ctx => {
  const t = start(project('expedition'))
  const place = (actor, x, y) => ({ kind: 'place', actor, x, y })
  t.send({ kind: 'action', actor: 'ira', action: 'Надеть', args: { цель: 'scope' } }, 'a')
  t.send(place('ira', 93, 25))
  t.send(place('ira', 91, 24))
  const { map, revision } = t.view()
  assert.equal(map.fog.rows[25][93], '1')
  assert.equal(map.fog.rows[25][96], '2')
  const go = route('ira', 96, 25)
  const before = t.save()
  const probe = ctx.mock.method(Engine.prototype, 'check')
  const visible = t.check(go)
  const path = [[92, 24], [93, 24], [94, 24], [94, 25], [95, 25], [96, 25]].map(([x, y]) => ({ x, y }))
  assert.deepEqual(visible, { ok: true, revision, path, costs: [{ id: 'ira', field: 'силы', amount: 7 }] })
  const trials = probe.mock.calls.map(call => call.arguments).filter(([actor, name]) =>
    actor === 'ira' && name === 'Идти')
  assert.ok(trials.length >= path.length)
  assert.ok(trials.every(([, , { x, y }]) => map.fog.rows[y][x] === '2'))
  probe.mock.restore()

  // При явном выборе запомненной цели проверяем путь по осям. Сумма скрыта.
  const old = route('ira', 93, 25)
  const remembered = t.check(old)
  assert.deepEqual(remembered, {
    ok: true, revision, costs: [], path: [{ x: 92, y: 24 }, { x: 93, y: 24 }, { x: 93, y: 25 }],
  })
  assert.deepEqual(t.save(), before)
  const value = t.view('gm').map.tiles
  value[25][93] = 3
  t.send({ kind: 'set', actor: 'world', field: 'земля', value })
  assert.equal(t.view('gm').map.tiles[25][93], 3)
  assert.equal(t.view().map.tiles[25][93], 1)
  assert.deepEqual(t.check(old), { ...remembered, revision: revision + 1 })
  assert.deepEqual(t.check(go), { ...visible, revision: revision + 1 })
  t.send(place('lev', 93, 25))
  assert.equal(t.view().entities.lev, undefined)
  assert.deepEqual(t.view().map, map)
  assert.deepEqual(t.check(go), { ...visible, revision: revision + 2 })
  const refusal = denied(t, 'a', t.request(old), 'ROUTE')
  assert.deepEqual(refusal, t.check(route('ira', 0, 0)))
  const after = t.send(go, 'a')
  assert.deepEqual(after.entities.ira.position, go.args)
  assert.equal(after.entities.ira.fields.шаги, 6)
  assert.equal(after.entities.ira.fields.расход, 7)
  assert.equal(t.save().world.seed, before.world.seed)
  assert.deepEqual(t.save().journal.at(-1).motion.path, path)
})
