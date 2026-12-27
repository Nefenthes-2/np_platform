import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildProject } from '../../project/index.js'
import { createSession } from '../index.js'
import { ship } from '../qa/atlas.js'
import { table } from '../qa/table.js'
import { guests } from '../qa/guests.js'

const down = { kind: 'action', actor: 'ira', action: 'Спуск' }
const up = { kind: 'action', actor: 'lev', action: 'Подъём' }
const access = allowed => ({ kind: 'modeAccess', allowed })
const pause = paused => ({ kind: 'pause', paused })
const assign = (actor, player = 'a') => ({ kind: 'assign', actor, player })

function paired() {
  const source = ship()
  source.rules.grid = 'both'
  source.campaign.scene.atlas.boards.hold.map.grid = 'hex'
  source.campaign.scene.modes.Travel.after = [{ action: 'Спуск', to: 'Fight' }]
  return source
}

function denied(t, command, user) {
  const before = t.save()
  const check = t.check(command, user)
  assert.equal(check.code, user === 'gm' ? 'PAUSED' : 'FORBIDDEN')
  assert.match(check.message, user === 'gm' ? /пауз/iu : /ведущ/iu)
  assert.doesNotMatch(JSON.stringify(check), /hold|deck|проверка|допуск|turn_start|rolls/)
  const { view, ...answer } = t.deny(command, user)
  assert.deepEqual(answer, check)
  assert.deepEqual(view, t.view(user))
  assert.deepEqual(t.save(), before)
}

test('Вход и возврат меняют доску и режим вместе. Отказ отменяет бросок, перенос и смену очереди', () => {
  const source = paired()
  const { scene, ui } = source.campaign
  scene.modes.Fight.after = [{ action: 'Подъём', to: 'Travel' }]
  const actor = source.rules.types.Техник
  actor.fields.допуск = false
  actor.actions.Спуск.do.push('self.допуск = true', "self.сигналы += roll('1d6')")
  ui.fields.Техник.допуск = { visibility: 'gm' }
  scene.modes.Travel.after[0].when = { id: 'ira', field: 'допуск' }
  const t = table(source)
  t.send(assign('ira'))
  t.send(assign('lev'))
  t.send(access(false))
  denied(t, down, 'a')
  t.send(pause(true))
  denied(t, down, 'gm')
  assert.equal(t.check(down).code, 'PAUSED')
  t.send(pause(false))
  const battle = t.send(down)
  assert.equal(battle.mode.id, 'Fight')
  assert.equal(battle.map.grid, 'hex')
  assert.equal(battle.turns.current, 'lev')
  assert.equal(battle.journal.at(-1).after, 0)
  assert.equal(battle.journal.at(-1).receipts.flatMap(r => r.rolls).length, 1)
  denied(t, up, 'a')
  t.send(pause(true))
  denied(t, up, 'gm')
  t.send(pause(false))
  const before = t.send(access(true))
  const home = t.send(up, 'a')
  assert.equal(home.revision, before.revision + 1)
  assert.equal(home.map.board.id, 'deck')
  assert.equal(home.map.grid, undefined)
  assert.equal(home.mode.id, 'Travel')
  t.reopen()
})

test('Остаются разрешены переходы без подходящего after и при закрытом условии самого правила, выхода или входа', () => {
  for (const reason of ['none', 'action', 'when', 'exitWhen', 'enterWhen']) {
    const source = paired()
    const { Travel, Fight } = source.campaign.scene.modes
    source.rules.types.Техник.fields.проверка = false
    const condition = { id: 'ira', field: 'проверка' }
    if (reason === 'none') delete Travel.after
    if (reason === 'action') Travel.after[0].action = 'Подъём'
    if (reason === 'when') Travel.after[0].when = condition
    if (reason === 'exitWhen') Travel.exitWhen = condition
    if (reason === 'enterWhen') Fight.enterWhen = condition
    for (const user of ['gm', 'a']) {
      const t = table(source)
      t.send(assign('ira'))
      t.send(user === 'gm' ? pause(true) : access(false))
      assert.equal(t.check(down, user).ok, true, reason)
      const view = t.send(down, user)
      assert.equal(view.map.board.id, 'hold')
      assert.equal(view.mode.id, 'Travel')
      assert.equal(t.save().journal.at(-1).after, undefined)
      t.reopen()
    }
  }
})

test('На прежней доске запрет after не мешает исполнению самого действия', () => {
  const source = paired()
  const { modes } = source.campaign.scene
  modes.Travel.after = [{ action: 'Оклик', to: 'Fight' }]
  source.rules.types.Техник.actions.Оклик = { do: ['self.сигналы += 1'] }
  const t = table(source)
  t.send(assign('ira'))
  t.send(access(false))
  const cmd = { ...down, action: 'Оклик' }
  const first = t.send(cmd, 'a')
  assert.equal(first.mode.id, 'Travel')
  assert.equal(first.entities.ira.fields.сигналы, 1)
  t.send(pause(true))
  const second = t.send(cmd)
  assert.equal(second.mode.id, 'Travel')
  assert.equal(second.entities.ira.fields.сигналы, 2)
  t.reopen()
})

test('Связанные авторские режимы и два TLS-гостя. После отказа доступ можно вернуть той же сессии', async ctx => {
  const source = paired()
  const { scene } = source.campaign
  scene.mode = 'Поиск'
  scene.modes.Поиск = { flow: 'free', after: [{ action: 'Спуск', to: 'Дозор' }] }
  scene.modes.Дозор = { flow: 'turns', turnStart: null }
  const { gm, a, b, one, two, send } = await guests(ctx, buildProject(source))
  await send(gm, assign('ira', one.me))
  await send(gm, assign('lev', two.me))
  await send(gm, access(false))
  const read = client => client.status().view
  const views = [gm, a, b].map(read)
  const check = await a.check(down)
  const result = await a.dispatch(down)
  assert.equal(check.code, 'FORBIDDEN')
  assert.equal(result.code, check.code)
  assert.equal(result.message, check.message)
  assert.deepEqual([gm, a, b].map(read), views)
  await send(gm, access(true))
  await send(a, down)
  for (const client of [gm, a, b]) {
    assert.equal(read(client).mode.id, 'Дозор')
    assert.equal(read(client).map.board.id, 'hold')
    assert.equal(read(client).map.grid, 'hex')
  }
})

test('Журнал прежней версии с отдельной сменой доски при modeAccess=false загружается без нового перехода', () => {
  const saved = JSON.parse(readFileSync(new URL('./fixtures/legacy-board-after.json', import.meta.url)))
  // Атлас уже имел свои режимы, а правила «Маяка» ещё не знали события дороги.
  const source = paired()
  source.version = '1.0.1'
  source.rules.version = '1.0.0'
  delete source.rules.types.Техник.triggers.Дорога
  source.campaign.ui.actions.Шаг.hint = 'На старте Ире нужно сделать два шага вправо за 2 и 1 силу. Оставьте 1 силу на передачу ключа.'
  // В исходном проекте режимы добавлялись после таймеров. Порядок ключей входит в ID.
  const { modes, zones, atlas, ...scene } = source.campaign.scene
  source.campaign.scene = { ...scene, modes, zones, atlas }
  const build = buildProject(source)
  assert.equal(build.id, saved.buildId)
  const session = createSession(build, { state: saved })
  const gm = session.view('gm')
  assert.equal(gm.modeAccess, false)
  assert.equal(gm.mode.id, 'Travel')
  assert.equal(gm.map.board.id, 'hold')
  assert.deepEqual(session.save().world, saved.world)
  assert.deepEqual(session.save().journal, saved.journal)
  assert.deepEqual(session.save().boardExplored, saved.boardExplored)
  assert.deepEqual(gm.pending, ['ira'])
})

test('«Ворота прилива». Оба запрета снимаются без тупика, печать и выход доступны после загрузки в бою', () => {
  const source = JSON.parse(readFileSync(new URL('../../../examples/tidegate.json', import.meta.url)))
  const t = table(source)
  function join() {
    t.send(assign('ira'))
    t.send(assign('lev', 'b'))
  }
  function cross(actor, action, player) {
    const cmd = { kind: 'action', actor, action }
    t.send(access(false))
    denied(t, cmd, player)
    t.send(pause(true))
    denied(t, cmd, 'gm')
    t.send(pause(false))
    const { revision } = t.send(access(true))
    const view = t.send(cmd, player)
    assert.equal(view.revision, revision + 1)
    assert.equal(t.save().journal.at(-1).after, 0)
    return view
  }
  const route = (actor, action, x, y) => ({ kind: 'route', actor, action, args: { x, y } })
  join()
  t.send(route('ira', 'Идти', 20, 8), 'a')
  const court = cross('ira', 'Войти', 'a')
  assert.equal(court.mode.id, 'Fight')
  assert.equal(court.map.board.id, 'court')
  assert.equal(court.map.grid, 'hex')
  t.reopen()
  join()
  for (const [actor, player, y] of [['ira', 'a', 4], ['lev', 'b', 5]]) {
    const move = route(actor, 'Манёвр', 5, y)
    assert.deepEqual(t.check(move, player).costs, [{ id: actor, field: 'силы', amount: 2 }])
    t.send(move, player)
    const result = t.send({ kind: 'action', actor, action: 'Выстрел', args: { цель: 'watch' } }, player)
    assert.equal(result.entities[actor].fields.силы, 0)
    if (actor === 'ira') t.send({ kind: 'endTurn', actor }, player)
  }
  const river = cross('lev', 'Выйти', 'b')
  assert.equal(river.mode.id, 'Travel')
  assert.equal(river.map.board.id, 'river')
  assert.equal(river.map.grid, undefined)
  t.send(route('ira', 'Идти', 30, 7), 'a')
  t.send({ kind: 'action', actor: 'ira', action: 'Открыть' }, 'a')
  t.reopen()
  assert.equal(t.view('gm').entities.post.fields.открыто, true)
})
