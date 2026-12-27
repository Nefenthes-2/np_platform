import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildProject, decodeSave, encodeSave } from '../../project/index.js'
import { createSession } from '../index.js'
import { Engine } from '../../../script.js'

const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const project = name => read('../../../examples/' + name + '.json')
// В сохранённой версии «Маяка» ещё нет явного Travel, события дороги,
// значков и подсказок. Проверяем прежний ID без замены снимка.
function originalLighthouse() {
  const source = project('lighthouse')
  source.version = '1.0.0'
  source.rules.version = '1.0.0'
  delete source.rules.types.Техник.triggers.Дорога
  delete source.campaign.scene.modes
  for (const meta of Object.values(source.campaign.ui.actions)) {
    delete meta.icon
    delete meta.hint
  }
  return source
}

const walk = (x, y, kind = 'action', actor = 'ira', action = 'Шаг') => ({ kind, actor, action, args: { x, y } })
const route = (x, y, actor = 'ira', action = 'Идти') => walk(x, y, 'route', actor, action)
const assign = (actor, player) => ({ kind: 'assign', actor, player })
const mode = (mode, actor) => ({ kind: 'mode', mode, ...(actor && { actor }) })
const shoot = actor => ({ kind: 'action', actor, action: 'Бросок', args: { цель: 'goblin' } })
const req = (session, body, who = 'gm', requestId) => {
  const { sessionId, revision } = session.view(who)
  return { sessionId, revision, requestId: requestId ?? revision + 1, ...body }
}

function send(session, body, who = 'gm') {
  const answer = session.dispatch(who, req(session, body, who))
  assert.equal(answer.ok, true, answer.message)
  return answer.view
}

function denied(session, body, who, code) {
  const before = session.save()
  const answer = session.dispatch(who, req(session, body, who))
  assert.equal(answer.ok, false)
  if (code) assert.equal(answer.code, code)
  assert.deepEqual(answer.view, session.view(who))
  assert.deepEqual(session.save(), before)
  return answer
}

test('Старое сохранение free загружается с прежним запасом и продолжает путешествие', () => {
  const saved = read('./fixtures/legacy-free.json')
  const build = buildProject(originalLighthouse())
  assert.equal(build.id, saved.buildId)
  assert.equal(Object.hasOwn(build, 'grid'), false)
  const session = createSession(build, { state: saved })
  const before = session.view('gm')
  assert.equal(Object.hasOwn(before.map, 'grid'), false)
  assert.equal(before.mode.id, 'Travel')
  assert.equal(before.entities.ira.fields.силы, 1)
  assert.deepEqual(before.pending, ['ira'])
  assert.deepEqual(before.turns.order, [])
  assert.deepEqual(session.save().world, saved.world)
  assert.deepEqual(session.save().journal, saved.journal)
  send(session, assign('ira', 'alex'))
  for (const x of [1, 0, 1, 2, 1, 0, 1, 2]) {
    const cmd = req(session, walk(x, 1), 'alex')
    const original = session.save()
    assert.equal(session.check('alex', cmd).costs[0].amount, x === 1 ? 2 : 1)
    assert.deepEqual(session.save(), original)
    const result = session.dispatch('alex', cmd)
    assert.ok(result.ok)
    assert.equal(result.view.entities.ira.position.x, x)
  }
  assert.equal(send(session, mode('turns')).mode.id, 'Fight')
  assert.equal(send(session, mode('free')).turns.mode, 'free')
})

test('Обычный шаг восстанавливает только ресурс движения без тика или урона начала хода', () => {
  const source = project('lighthouse')
  // Проверяем встроенную подготовку шага в прежнем неявном Travel.
  delete source.campaign.scene.modes
  source.campaign.scene.mode = 'Travel'
  const type = source.rules.types.Техник
  type.fields.счётчик = 0
  type.triggers.Яд = { event: 'turn_start', do: ['self.счётчик += 1'] }
  type.statuses = { Лёд: { duration: 3, modifiers: [{ field: 'подготовка', add: 1 }] } }
  const game = createSession(buildProject(source))
  send(game, { kind: 'apply', actor: 'ira', status: 'Лёд' })
  for (const x of [1, 2, 1, 0, 1, 2]) send(game, walk(x, 1))
  const ira = game.view('gm').entities.ira
  assert.equal(ira.fields.счётчик, 0)
  assert.equal(ira.statuses.Лёд.remaining, 3)
  assert.equal(ira.fields.силы, 4)
  assert.equal(send(game, mode('Fight')).entities.ira.fields.счётчик, 1)
})

test('Авторское событие шага исполняется один раз, проверка и отказ мир не меняют', () => {
  const source = project('lighthouse')
  source.campaign.scene.mode = 'Travel'
  source.campaign.scene.modes = { Travel: { flow: 'free', stepStart: 'replenish' } }
  const type = source.rules.types.Техник
  type.fields.время = 0
  type.triggers.Шаг = { event: 'replenish', do: ['self.время += 1', 'self.силы = self.лимит'] }
  const game = createSession(buildProject(source))
  const before = game.save()
  assert.equal(game.check('gm', req(game, walk(1, 1))).ok, true)
  assert.equal(game.check('gm', req(game, { kind: 'cells', actor: 'ira', action: 'Шаг' })).ok, true)
  assert.deepEqual(game.save(), before)
  denied(game, walk(2, 1), 'gm')
  assert.equal(send(game, walk(1, 1)).entities.ira.fields.время, 1)
  assert.equal(send(game, walk(2, 1)).entities.ira.fields.время, 2)
  source.campaign.scene.modes.Travel.stepStart = null
  const strict = createSession(buildProject(source))
  send(strict, walk(1, 1))
  send(strict, walk(2, 1))
  denied(strict, walk(1, 1), 'gm', 'COST')
})

test('Режимы используют одну карту и разные очереди. Назначение остаётся за пределами состава', () => {
  const source = project('lighthouse')
  const scene = source.campaign.scene
  scene.mode = 'Travel'
  scene.modes = {
    Travel: { flow: 'free', to: ['Дозор'] },
    Дозор: { flow: 'turns', label: 'Ночная вахта', actions: ['Шаг'], participants: ['lev', 'ira'], to: ['Travel'] },
    Совет: { flow: 'free', participants: [], actions: [] },
  }
  const build = buildProject(source)
  const game = createSession(build)
  send(game, assign('ira', 'one'))
  send(game, assign('lev', 'two'))
  send(game, walk(1, 1), 'one')
  const list = game.view('one').modes
  assert.deepEqual(list, [{ id: 'Дозор', label: 'Ночная вахта', flow: 'turns' }])
  denied(game, { ...mode('Дозор', 'ira'), participants: ['ira'] }, 'one', 'FORBIDDEN')
  denied(game, mode('Fight', 'ira'), 'one', 'FORBIDDEN')
  const patrol = send(game, mode('Дозор', 'ira'), 'one')
  assert.equal(patrol.turns.current, 'lev')
  assert.deepEqual(patrol.entities.ira.actions.map(a => a.name), ['Шаг'])
  denied(game, mode('Travel', 'ira'), 'one', 'TURN')
  send(game, { kind: 'endTurn', actor: 'lev' }, 'two')
  denied(game, { kind: 'action', actor: 'ira', action: 'Передать', args: { target: 'lev' } }, 'one', 'ACTION')
  const fight = send(game, { ...mode('Fight'), participants: ['lev'] })
  assert.deepEqual(fight.roster, ['ira', 'lev'])
  assert.deepEqual(fight.turns.order, ['lev'])
  assert.equal(game.view('one').entities.ira.assigned, true)
  assert.equal(game.view('one').entities.ira.controlled, false)
  denied(game, walk(2, 1), 'one', 'CONTROL')
  const bytes = encodeSave(build, game.save())
  const restored = createSession(build, { state: decodeSave(bytes, build) })
  assert.deepEqual(restored.view('gm').turns, fight.turns)
  assert.deepEqual(restored.view('gm').pending, ['ira', 'lev'])
  send(restored, assign('ira', 'one'))
  assert.deepEqual(send(restored, mode('Совет')).turns.order, [])
  send(restored, mode('Travel'))
  assert.equal(restored.view('one').entities.ira.controlled, true)
  assert.deepEqual(restored.view('one').entities.ira.position, { x: 1, y: 1 })
  denied(game, { ...mode('Travel'), participants: ['ira', 'ira'] }, 'gm')
  denied(game, { ...mode('Travel'), participants: ['panel'] }, 'gm')
})

test('Обход с динамической ценой проходит за четыре силы вместо тупика на коротком пути', () => {
  const source = project('lighthouse')
  source.rules.types.Техник.actions.Шаг.cost.силы = 'цена(self.станция, x, y) == 2 ? 4 : 1'
  const build = buildProject(source)
  const game = createSession(build)
  send(game, assign('ira', 'p'))
  const cmd = req(game, route(2, 1, 'ira', 'Шаг'), 'p', 7)
  const before = game.save()
  const check = game.check('p', cmd)
  assert.deepEqual(check.path, [{ x: 0, y: 2 }, { x: 1, y: 2 }, { x: 2, y: 2 }, { x: 2, y: 1 }])
  assert.deepEqual(check.costs, [{ id: 'ira', field: 'силы', amount: 4 }])
  assert.deepEqual(game.save(), before)
  const result = game.dispatch('p', cmd)
  assert.equal(result.ok, true)
  assert.equal(result.view.revision, before.revision + 1)
  assert.equal(result.view.entities.ira.fields.силы, 0)
  assert.deepEqual(result.view.entities.ira.position, { x: 2, y: 1 })
  assert.equal(result.view.journal.length, 1)
  assert.deepEqual(result.view.journal[0].changes, [{ id: 'ira', field: 'силы', before: 4, after: 0 }])
  assert.deepEqual(game.save().journal.at(-1).motion.path, check.path)
  assert.equal(game.dispatch('p', cmd).duplicate, true)
  assert.deepEqual(createSession(build, { state: game.save() }).save().world, game.save().world)
  const blocked = createSession(build)
  send(blocked, { kind: 'set', actor: 'ira', field: 'силы', value: 3 })
  denied(blocked, route(2, 1, 'ira', 'Шаг'), 'gm', 'COST')
  denied(blocked, { ...route(2, 1, 'ira', 'Шаг'), path: check.path }, 'gm', 'INVALID')
})

test('Магия по занятой клетке не получает маршрут и не запускает восстановление шага', () => {
  const source = project('lighthouse')
  source.campaign.scene.mode = 'Travel'
  source.campaign.scene.modes = { Travel: { flow: 'free', stepStart: 'не_вызывать' } }
  const type = source.rules.types.Техник
  type.triggers.Сигнал = { event: 'не_вызывать', do: ['self.подготовка += 1'] }
  type.actions.Вспышка = {
    params: { ряд: 'Number', столбец: 'Number' }, when: 'ряд == 1 && столбец == 3',
    cost: { силы: 1 }, do: ["log('Бросок по клетке')"],
  }
  source.campaign.ui.actions.Вспышка = { input: { kind: 'cell', x: 'столбец', y: 'ряд' } }
  const game = createSession(buildProject(source))
  send(game, assign('ira', 'p'))
  const attack = { kind: 'action', actor: 'ira', action: 'Вспышка', args: { ряд: 1, столбец: 3 } }
  const batch = { kind: 'cells', actor: 'ira', action: 'Вспышка', cells: [{ x: 3, y: 1 }, { x: 3, y: 1 }, { x: 0, y: 0 }] }
  assert.equal(game.view('p').entities.ira.actions.find(a => a.name === 'Вспышка').input.movement, undefined)
  assert.deepEqual(game.check('p', req(game, batch)).cells,
    [{ x: 3, y: 1, costs: [{ id: 'ira', field: 'силы', amount: 1 }] }])
  denied(game, batch, 'p', 'INVALID')
  denied(game, { ...attack, kind: 'route' }, 'p', 'ACTION')
  const done = send(game, attack, 'p')
  assert.equal(done.entities.ira.fields.силы, 3)
  assert.equal(done.entities.ira.fields.подготовка, 2)
  assert.doesNotMatch(JSON.stringify(done), /Бросок по клетке/)
})

test('Пауза, состав и доступ к смене режима переживают сохранение без передачи прав игрокам', () => {
  const build = buildProject(project('crossing'))
  const game = createSession(build)
  send(game, assign('ira', 'p'))
  const before = req(game, route(4, 2), 'p')
  send(game, { kind: 'pause', paused: true })
  assert.equal(game.dispatch('p', before).code, 'STALE')
  assert.deepEqual(game.view('p').modes, [])
  for (const body of [mode('Camp', 'ira'), route(4, 2), walk(2, 2, 'action', 'ira', 'Идти')])
    denied(game, body, 'p', 'PAUSED')
  const hints = { kind: 'cells', action: 'Идти', actor: 'ira' }
  assert.equal(game.check('p', req(game, hints)).code, 'PAUSED')
  denied(game, { kind: 'pause', paused: false }, 'p', 'FORBIDDEN')
  send(game, { kind: 'modeAccess', allowed: false })
  const resumed = createSession(build, { state: game.save() })
  assert.equal(resumed.view('gm').modeAccess, false)
  assert.equal(resumed.view('p').paused, true)
  send(resumed, assign('ira', 'p'))
  send(resumed, { kind: 'pause', paused: false })
  assert.deepEqual(resumed.view('p').modes, [])
  denied(resumed, mode('Camp', 'ira'), 'p', 'FORBIDDEN')
  denied(resumed, { kind: 'modeAccess', allowed: true }, 'p', 'FORBIDDEN')
  const travel = send(resumed, route(5, 2), 'p')
  assert.equal(travel.mode.id, 'Travel')
  assert.equal(travel.entities.ira.position.x, 5)
  send(resumed, { kind: 'modeAccess', allowed: true })
  const fight = send(resumed, route(4, 2), 'p')
  assert.equal(fight.mode.id, 'Fight')
  assert.equal(send(resumed, mode('Travel')).mode.id, 'Travel')
  assert.equal(createSession(build, { state: resumed.save() }).view('gm').mode.id, 'Travel')
})

test('Пачки подсказок проверяют версию, ход, права и границы, не раскрывают закрытый ресурс', () => {
  const source = originalLighthouse()
  source.campaign.ui.fields.Техник.силы.visibility = 'gm'
  const game = createSession(buildProject(source))
  send(game, assign('ira', 'p'))
  send(game, assign('lev', 'q'))
  const body = { kind: 'cells', actor: 'ira', action: 'Шаг' }
  const cmd = req(game, body, 'p', 'hints')
  const before = game.save()
  const result = game.check('p', cmd)
  assert.deepEqual(result.cells.map(c => [c.x, c.y, c.costs]), [[0, 0, []], [1, 1, []], [0, 2, []]])
  assert.equal(result.revision, before.revision)
  assert.equal(game.check('q', cmd).code, 'CONTROL')
  assert.equal(game.check('q', { ...cmd, actor: 'lev' }).code, 'TURN')
  for (const cells of [Array(129).fill({ x: 0, y: 0 }), { x: 0, y: 0 }, [{ x: 1, y: -1 }], [{ x: 1, y: 2, role: 'gm' }]])
    assert.equal(game.check('p', { ...cmd, cells }).code, 'CELLS')
  assert.deepEqual(game.check('p', { ...cmd, cells: [{ x: 99, y: 7 }] }).cells, [])
  const move = req(game, route(2, 1, 'ira', 'Шаг'))
  const path = game.check('p', move)
  assert.deepEqual(path.costs, [])
  assert.deepEqual(game.save(), before)
  assert.equal(game.dispatch('p', move).ok, true)
  assert.equal(game.check('p', cmd).code, 'STALE')
  assert.doesNotMatch(JSON.stringify(game.view('p')), /силы|под лестницей|записка|receipts|recomputed|motion|seed/i)
})

test('Пакет, маршрут и одиночная проверка не различают скрытый и выдуманный ID цели', () => {
  const source = project('lighthouse')
  source.campaign.scene.mode = 'Travel'
  source.campaign.scene.hidden = ['panel']
  source.rules.types.Техник.actions.Шаг.params.цель = 'Щит'
  const game = createSession(buildProject(source))
  send(game, assign('ira', 'p'))
  const before = game.save()
  for (const kind of ['action', 'route', 'cells']) {
    const attempt = (method, цель) => {
      const body = walk(1, 1, kind)
      body.args.цель = цель
      return game[method]('p', req(game, body, 'p'))
    }
    const hidden = attempt('check', 'panel')
    assert.deepEqual(hidden, attempt('check', 'unknown'))
    if (kind === 'cells') assert.deepEqual(hidden.cells, [])
    else {
      assert.equal(hidden.ok, false)
      assert.deepEqual(attempt('dispatch', 'panel'), attempt('dispatch', 'unknown'))
    }
  }
  assert.deepEqual(game.save(), before)
})

test('Конфликт со скрытой фигурой не выдаёт маршрут, имя, координаты или причину блокировки', () => {
  const source = project('lighthouse')
  source.campaign.scene.mode = 'Travel'
  source.campaign.scene.hidden = ['lev']
  const game = createSession(buildProject(source))
  send(game, assign('ira', 'p'))
  const goal = route(3, 1, 'ira', 'Шаг')
  const before = game.save()
  const check = game.check('p', req(game, goal, 'p'))
  assert.equal(check.ok, false)
  assert.deepEqual(Object.keys(check).sort(), ['code', 'message', 'ok'])
  const failed = denied(game, goal, 'p', 'RULE')
  assert.deepEqual(failed.view.roster, ['ira'])
  assert.deepEqual(failed.view.turns.participants, ['ira'])
  assert.doesNotMatch(JSON.stringify(failed), /"lev"|receipts|motion|\bpath\b|занят|фигур|непроходи/i)
  assert.deepEqual(game.save(), before)
  send(game, { kind: 'hide', actor: 'station', hidden: true })
  assert.equal(game.view('p').map, null)
  for (const kind of ['route', 'action', 'cells']) {
    const response = game.check('p', req(game, { ...goal, kind }, 'p'))
    assert.equal(response.code, 'ACTION')
    assert.doesNotMatch(JSON.stringify(response), /station|lev|tiles|шаг/i)
  }
})

test('Числа журнала фильтруются при скрытии цели, смене владельца и восстановлении', () => {
  const source = project('crossing')
  source.campaign.scene.mode = 'Fight'
  const { Страж, Путник } = source.rules.types
  Страж.fields.резерв = 43
  Путник.fields.тайник = 57
  Путник.actions.Бросок.do.push('цель.резерв -= 1', 'self.тайник += 1', "log('Запись ведущего')")
  const { fields } = source.campaign.ui
  fields.Страж.резерв = { visibility: 'gm' }
  fields.Страж.отступил = { visibility: 'gm' }
  fields.Путник.тайник = { visibility: 'owner' }
  const build = buildProject(source)
  const game = createSession(build)
  send(game, assign('ira', 'p'))
  send(game, { kind: 'place', actor: 'ira', x: 3, y: 2 })
  const cmd = req(game, shoot('ira'), 'p')
  const first = game.dispatch('p', cmd)
  assert.equal(first.ok, true)
  assert.equal(first.view.entities.ira.fields.тайник, 58)
  const seen = game.view('q')
  assert.deepEqual(seen.journal, first.view.journal)
  assert.deepEqual(seen.journal[0].changes, [
    { id: 'ira', field: 'силы', before: 4, after: 2 }, { id: 'goblin', field: 'щит', before: 6, after: 4 },
  ])
  assert.equal(seen.journal[0].revision, first.view.revision)
  assert.doesNotMatch(JSON.stringify(seen), /резерв|отступил|тайник|Запись ведущего|receipts|seed|trace/i)
  assert.doesNotMatch(JSON.stringify(first.view.journal), /тайник|резерв|Запись ведущего/)
  send(game, { kind: 'hide', actor: 'goblin', hidden: true })
  assert.deepEqual(game.dispatch('p', cmd).view.journal, [])
  send(game, shoot('ira'))
  send(game, { kind: 'hide', actor: 'goblin', hidden: false })
  send(game, assign('ira', null))
  assert.deepEqual(game.view('p').journal, seen.journal)
  assert.equal(game.view('p').entities.ira.fields.тайник, undefined)
  assert.equal(game.view('gm').entities.goblin.fields.резерв, 41)
  const resumed = createSession(build, { state: game.save() })
  assert.deepEqual(resumed.view('q').journal, seen.journal)
  assert.equal(resumed.view('q').entities.goblin.fields.щит, 2)
  assert.doesNotMatch(JSON.stringify(resumed.view('q')), /тайник|резерв|отступил|Запись ведущего/)
})

test('Сбой события второго шага откатывает бросок и весь путь. На попытку нужна одна ветвь', t => {
  const source = project('lighthouse')
  source.campaign.scene.mode = 'Travel'
  source.campaign.scene.modes = { Travel: { flow: 'free', stepStart: 'старт' } }
  const type = source.rules.types.Техник
  type.fields.счётчик = 0
  type.triggers.Шаг = { event: 'старт', do: [
    "self.счётчик += roll('1d6')", 'self.силы = self.лимит',
    { if: 'self.x == 1', then: Array(8).fill('self.счётчик += 1') },
  ] }
  const build = buildProject(source), limits = { maxSteps: 8, seed: 175 }
  const game = createSession(build, limits)
  const before = game.save()
  const cmd = req(game, route(2, 1, 'ira', 'Шаг'))
  const fork = t.mock.method(Engine.prototype, 'fork')
  assert.equal(game.check('gm', cmd).code, 'LIMIT')
  assert.equal(fork.mock.callCount(), 1)
  assert.deepEqual(game.save(), before)
  assert.equal(game.dispatch('gm', cmd).code, 'LIMIT')
  assert.equal(fork.mock.callCount(), 2)
  assert.deepEqual(game.save(), before)
  const first = send(game, walk(1, 1))
  const reference = createSession(build, limits)
  send(reference, walk(1, 1))
  assert.equal(first.entities.ira.fields.счётчик, 4)
  assert.deepEqual(game.save().world, reference.save().world)
})

test('Переход по зоне хранит только факт срабатывания и не пересчитывает вчерашнее условие', () => {
  const source = project('crossing')
  source.campaign.ui.fields.Страж.отступил = { visibility: 'gm' }
  source.campaign.scene.zones[0].participants = ['ira']
  const build = buildProject(source)
  const game = createSession(build)
  send(game, assign('ira', 'p'))
  const fight = send(game, route(5, 2), 'p')
  assert.deepEqual(fight.turns.order, ['ira'])
  assert.deepEqual(fight.modes, [])
  assert.equal(fight.entities.goblin.fields.отступил, undefined)
  denied(game, mode('Travel', 'ira'), 'p', 'FORBIDDEN')
  send(game, { kind: 'set', actor: 'goblin', field: 'щит', value: 0 })
  const before = game.view('gm')
  const saved = game.save()
  assert.equal(saved.journal[1].motion.zone, 0)
  assert.deepEqual(Object.keys(saved.journal[1].motion).sort(), ['from', 'path', 'zone'])
  for (const change of [
    s => { s.mode = 'Travel' }, s => { s.roster.reverse() },
    s => { s.modeAccess = false }, s => { s.paused = true },
    s => { s.journal[1].motion.zone = 5 }, s => { delete s.journal[1].motion.zone },
    s => { s.journal[1].motion.path[0].x += 2 }, s => { s.journal[1].motion.path.push({ x: 5, y: 2 }) },
    s => { s.journal[1].motion.from = { x: 1, y: 2, other: 12 } }, s => { delete s.journal[1].motion },
    s => { s.journal[1].refs = ['ira'] }, s => { s.journal[2].motion = s.journal[1].motion },
    s => { s.journal[1].public.changes = [{ id: 'goblin', field: 'секрет', after: 1 }] },
  ]) {
    const broken = structuredClone(saved)
    change(broken)
    assert.throws(() => game.restore(broken))
    assert.deepEqual(game.view('gm'), before)
  }
  const restored = createSession(build, { state: decodeSave(encodeSave(build, saved), build) })
  assert.equal(restored.view('gm').mode.id, 'Fight')
  send(restored, assign('ira', 'p'))
  assert.deepEqual(restored.view('p').modes.map(m => m.id), ['Travel'])
  send(restored, mode('Travel', 'ira'), 'p')
  denied(restored, mode('Fight', 'ira'), 'p', 'FORBIDDEN')
  assert.equal(send(restored, mode('Fight')).mode.id, 'Fight')
  assert.equal(send(restored, mode('Travel')).mode.id, 'Travel')
})

test('При закрытых координатах пачка и маршрут не подсказывают позицию героя', () => {
  const source = project('lighthouse')
  source.campaign.ui.fields.Объект = { x: { visibility: 'gm' } }
  const game = createSession(buildProject(source))
  send(game, assign('ira', 'p'))
  const list = { kind: 'cells', actor: 'ira', action: 'Шаг' }
  for (const body of [list, { ...list, cells: [{ x: 1, y: 1 }] }, route(2, 1, 'ira', 'Шаг')])
    assert.equal(game.check('p', req(game, body, 'p')).code, 'ACTION')
  assert.equal(game.check('gm', req(game, list)).ok, true)
  assert.equal(game.view('p').entities.ira.position, undefined)
  assert.equal(send(game, walk(0, 0), 'p').journal[0].changes.some(c => c.field === 'y'), false)
})

test('Изменение вычисляемого настила на первом шаге учитывается при втором', () => {
  const source = project('lighthouse')
  source.campaign.scene.mode = 'Travel'
  source.campaign.scene.modes = { Travel: { flow: 'free', movement: ['Шаг'] } }
  const map = source.rules.types.Станция.fields
  const station = source.campaign.entities.station.fields
  map.наружный = { type: 'List<List<Number>>' }
  map.запертый = { type: 'List<List<Number>>' }
  map.закрыто = { type: 'Boolean', default: false }
  station.наружный = station.настил
  station.запертый = structuredClone(station.настил)
  station.запертый[1][2] = 0
  delete station.настил
  map.настил.calc = 'self.закрыто ? self.запертый : self.наружный'
  const action = source.rules.types.Техник.actions.Шаг
  action.do.push('self.станция.закрыто = true')
  action.when = 'рядом(self, x, y)'
  action.cost = { силы: 1 }
  const game = createSession(buildProject(source))
  const goal = route(2, 1, 'ira', 'Шаг')
  const before = game.save()
  assert.equal(game.check('gm', req(game, goal)).code, 'CELL')
  denied(game, goal, 'gm', 'CELL')
  assert.deepEqual(game.save(), before)
  const moved = send(game, walk(1, 1))
  assert.equal(moved.map.tiles[1][2], 0)
  denied(game, walk(2, 1), 'gm', 'CELL')
})

test('Поиск ограничивает длину пути и число посещений. Шаги не копируют неизменный настил', t => {
  const source = project('lighthouse')
  source.campaign.scene.mode = 'Travel'
  const grid = source.campaign.entities.station.fields.настил = Array.from({ length: 64 }, () => Array(134).fill(1))
  for (const [x, y] of [[121, 61], [120, 60], [119, 61], [120, 62]]) grid[y][x] = 0
  const build = buildProject(source)
  const game = createSession(build)
  const large = route(128, 2, 'ira', 'Шаг')
  const blocked = route(120, 61, 'ira', 'Шаг')
  for (const goal of [large, blocked]) {
    assert.equal(game.check('gm', req(game, goal)).code, 'ROUTE_LIMIT')
    denied(game, goal, 'gm', 'ROUTE_LIMIT')
  }
  const cmd = req(game, route(127, 2, 'ira', 'Шаг'))
  const reads = t.mock.method(Engine.prototype, 'get')
  const fork = t.mock.method(Engine.prototype, 'fork')
  const preview = game.check('gm', cmd)
  assert.equal(preview.path.length, 128)
  assert.equal(fork.mock.callCount(), 1)
  assert.equal(reads.mock.calls.filter(({ arguments: args }) => args[1] === 'настил').length, 0)
  const result = game.dispatch('gm', cmd)
  assert.equal(result.ok, true)
  assert.deepEqual(result.view.entities.ira.position, { x: 127, y: 2 })
  assert.equal(result.view.journal.length, 1)
  assert.deepEqual(result.view.journal[0].motion.path, preview.path)
  assert.deepEqual(createSession(build, { state: game.save() }).save().world, game.save().world)
})

test('Проверка зоны включает событие первого хода и откатывает неудачный вход целиком', () => {
  const source = project('crossing')
  const type = source.rules.types.Путник
  type.fields.счётчик = 0
  type.triggers.Начало = { event: 'turn_start', do: [
    "self.счётчик += roll('1d6')", ...Array(20).fill('self.счётчик += 1'),
  ] }
  source.campaign.ui.fields.Путник.счётчик = { visibility: 'gm' }
  const build = buildProject(source)
  const game = createSession(build, { seed: 175, maxSteps: 12 })
  send(game, assign('ira', 'p'))
  const goal = route(5, 2)
  const before = game.save()
  const check = game.check('gm', req(game, goal))
  assert.equal(check.code, 'LIMIT')
  assert.equal(game.check('p', req(game, goal, 'p')).code, 'RULE')
  denied(game, goal, 'gm', 'LIMIT')
  const guest = denied(game, goal, 'p', 'RULE')
  assert.doesNotMatch(JSON.stringify(guest), /LIMIT|счётчик|turn_start|rolls|trace|motion|seed/i)
  assert.deepEqual(game.save(), before)
  const safe = createSession(build, { seed: 175, maxSteps: 64 })
  const original = safe.save()
  for (let i = 0; i < 3; i++)
    assert.deepEqual(safe.check('gm', req(safe, goal)).path.at(-1), { x: 4, y: 2 })
  assert.deepEqual(safe.save(), original)
  const fight = send(safe, goal)
  assert.equal(fight.mode.id, 'Fight')
  assert.equal(fight.entities.ira.fields.счётчик, 24)
  const control = createSession(build, { seed: 175, maxSteps: 64 })
  send(control, goal)
  assert.deepEqual(safe.save().world, control.save().world)
  assert.equal(createSession(build, { state: safe.save() }).view('gm').entities.ira.fields.счётчик, 24)
})

test('Превышение бюджета останавливает всю пачку и не передаёт гостю формулу', t => {
  const source = project('lighthouse')
  const type = source.rules.types.Техник
  type.fields.набор = { type: 'List<Number>', default: Array(30).fill(1) }
  type.actions.Шаг.when = 'sum(self.набор, a => sum(self.набор, b => a*b)) > 0'
  source.campaign.ui.fields.Техник.набор = { visibility: 'gm' }
  const game = createSession(buildProject(source), { maxEvaluations: 500 })
  send(game, assign('ira', 'p'))
  const before = game.save()
  const checks = t.mock.method(Engine.prototype, 'check')
  for (const kind of ['cells', 'route']) {
    const body = walk(2, 1, kind)
    for (const user of ['gm', 'p']) {
      const count = checks.mock.callCount()
      const result = game.check(user, req(game, body, user))
      assert.equal(result.code, user === 'gm' ? 'LIMIT' : 'RULE')
      assert.equal(checks.mock.callCount(), count + 1)
      if (user === 'p') assert.doesNotMatch(JSON.stringify(result), /LIMIT|бюджет|набор|types|when|trace/)
    }
  }
  assert.deepEqual(game.save(), before)
})

