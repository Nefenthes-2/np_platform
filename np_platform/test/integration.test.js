import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { example, emptyProject } from '../desktop/examples.js'
import { gameController } from '../desktop/game.js'
import { inspect, parse } from '../desktop/inspect.js'
import { buildProject, readProject, writeProject, exportProject, importProject } from '../packages/project/index.js'
import { createSession } from '../packages/engine/index.js'

async function files(t) {
  const base = await mkdtemp(join(tmpdir(), 'np-session-'))
  t.after(() => rm(base, { recursive: true, force: true }))
  return name => join(base, name)
}

const step = (actor, x, y) => ({ kind: 'action', actor, action: 'Шаг', args: { x, y } })
const target = (actor, action, target) => ({ kind: 'action', actor, action, args: { target } })
const tune = target('lev', 'Настроить', 'panel')
const toPanel = [
  step('ira', 1, 1), step('ira', 2, 1), target('ira', 'Передать', 'lev'), { kind: 'endTurn', actor: 'ira' },
]

function send(table, cmd) {
  const result = table.dispatch(cmd)
  assert.equal(result.ok, true, result.message)
  return result.view
}

test('Экспорт с нуля, передача ключа, сохранение, перезапуск, новая партия', async t => {
  const file = await files(t)
  const src = await example('lighthouse')
  await writeProject(file('Игра'), src)
  const fromDisk = await readProject(file('Игра'))
  await exportProject(file('Маяк.npprj'), fromDisk)
  const standalone = await importProject(file('Маяк.npprj'))
  const first = gameController()
  const initial = first.play(standalone).view
  assert.equal(initial.entities.ira.fields.силы, 4)
  assert.equal(initial.entities.key.fields.owner, 'ira')
  assert.equal(first.table.check(step('ira', 1, 1)).costs[0].amount, 2)
  assert.equal(first.dirty, false)
  const a = send(first.table, toPanel[0])
  assert.equal(a.entities.ira.fields.силы, 2)
  assert.equal(first.dirty, true)
  send(first.table, toPanel[1])
  for (const [x, y] of [[2, 0], [3, 1]]) assert.equal(first.table.dispatch(step('ira', x, y)).ok, false)
  const b = send(first.table, toPanel[2])
  assert.equal(b.entities.ira.fields.силы, 0)
  assert.equal(b.entities.key.fields.owner, 'lev')
  assert.deepEqual(b.entities.ira.actions.map(x => x.name), ['Шаг'])
  send(first.table, toPanel[3])
  const c = send(first.table, tune)
  assert.equal(c.entities.lev.fields.силы, 2)
  assert.equal(c.entities.panel.fields.готовность, 1)
  await first.save(file('После щелчка.npsave'))
  assert.equal(first.dirty, false)
  const snapshot = first.table.save()
  first.close()
  const second = gameController()
  second.play(await readProject(file('Маяк.npprj')))
  const d = (await second.load(file('После щелчка.npsave'))).view
  assert.deepEqual(second.table.save(), snapshot)
  assert.notEqual(c.sessionId, d.sessionId)
  assert.equal(d.turns.current, 'lev')
  assert.equal(d.turns.round, 1)
  assert.equal(d.entities.lev.fields.силы, 2)
  const e = send(second.table, tune)
  assert.equal(e.entities.panel.fields.свет, true)
  assert.equal(e.entities.lev.fields.силы, 0)
  send(second.table, { kind: 'set', actor: 'lev', field: 'силы', value: 4 })
  assert.equal(second.table.check(tune).ok, false)
  const fresh = second.play(standalone).view
  assert.equal(fresh.entities.key.fields.owner, 'ira')
  assert.equal(fresh.entities.panel.fields.готовность, 0)
  assert.deepEqual(fresh.journal, [])
})

test('Один и тот же успешный запрос при возврате не зажигает маяк дважды', async () => {
  const session = createSession(buildProject(await example('lighthouse')))
  let number = 0
  function request(who, cmd) {
    const { sessionId, revision } = session.view(who)
    return { sessionId, revision, requestId: ++number, ...cmd }
  }
  const gm = cmd => session.dispatch('gm', request('gm', cmd))
  for (const cmd of toPanel) assert.ok(gm(cmd).ok)
  assert.ok(gm({ kind: 'assign', actor: 'lev', player: 'player' }).ok)
  const packet = request('player', tune)
  const run = session.dispatch('player', packet)
  assert.equal(run.ok, true, run.message)
  const first = session.save()
  const copy = session.dispatch('player', JSON.parse(JSON.stringify(packet)))
  assert.equal(copy.duplicate, true)
  assert.deepEqual(session.save(), first)
  assert.equal(copy.view.entities.panel.fields.свет, false)
  assert.doesNotMatch(JSON.stringify(copy), /Под лестницей|записка|seed|receipts/)
  const again = session.dispatch('player', request('player', tune))
  assert.equal(again.view.entities.panel.fields.свет, true)
  assert.ok(gm({ kind: 'assign', actor: 'lev', player: null }).ok)
  const stale = session.dispatch('player', packet)
  assert.equal(stale.view.entities.lev.controlled, false)
  assert.equal(session.dispatch('player', request('player', { kind: 'endTurn', actor: 'lev' })).ok, false)
})

test('Предпросмотр из Maker, данные с диска и игра дают одну формулу и новую подпись', async t => {
  const file = await files(t)
  const src = await example('lighthouse')
  const s = src.rules.types.Техник
  const lim = s.fields.лимит
  assert.equal(inspect(src).entities.ira.fields.лимит, 4)
  lim.calc = '3 + self.подготовка'
  const changed = inspect(src)
  assert.deepEqual(changed.errors, [])
  assert.equal(changed.entities.ira.fields.лимит, 5)
  lim.calc = parse('expression', lim.calc).tree
  s.actions.Пройти = s.actions.Шаг
  delete s.actions.Шаг
  const actions = src.campaign.ui.actions
  actions.Пройти = { ...actions.Шаг, label: 'Перейти' }
  delete actions.Шаг
  // The Travel preset lists the command by its technical name. A manual
  // rename in the source must update that reference as well.
  assert.ok(inspect(src).errors.some(e => e.path?.includes('movement')))
  src.campaign.scene.modes.Travel.movement = ['Пройти']
  assert.deepEqual(inspect(src).errors, [])
  await exportProject(file('Версия.npprj'), src)
  const game = gameController()
  const a = game.play(await readProject(file('Версия.npprj'))).view
  assert.equal(a.entities.ira.fields.силы, 5)
  assert.equal(a.entities.ira.actions.find(a => a.name === 'Пройти').input.kind, 'cell')
  assert.equal(send(game.table, { ...step('ira', 1, 1), action: 'Пройти' }).entities.ira.fields.силы, 3)
  lim.calc = 'self.неизвестно + '
  assert.ok(inspect(src).errors[0].path.includes('лимит'))
  await writeProject(file('Черновик'), src)
  const draft = await readProject(file('Черновик'))
  assert.throws(() => game.play(draft))
  assert.equal(game.table.status().view.entities.ira.fields.силы, 3)
  assert.deepEqual(inspect(emptyProject('new')).errors, [])
})

test('Чужая сборка и повреждённый файл не разрушают текущую партию', async t => {
  const file = await files(t)
  const game = gameController()
  const src = await example('lighthouse')
  game.play(src)
  await game.save(file('Партия.npsave'))
  src.rules.types.Техник.fields.подготовка.default = 3
  game.play(src)
  const before = send(game.table, step('ira', 1, 1))
  await assert.rejects(game.load(file('Партия.npsave')))
  await writeFile(file('Сбой.npsave'), (await readFile(file('Партия.npsave'))).subarray(0, 100))
  await assert.rejects(game.load(file('Сбой.npsave')))
  assert.deepEqual(game.table.status().view, before)
})

test('Рулсет без карты и очереди сохраняет предмет и оставшийся срок статуса', async t => {
  const file = await files(t)
  const control = gameController()
  const { view } = control.play(await example('workshop'))
  assert.equal(view.turns.current, null)
  assert.equal(view.map, null)
  const v = send(control.table, { kind: 'set', actor: 'карта', field: 'owner', value: 'б' })
  assert.equal(v.entities.б.actions[0].name, 'Работа.Показать')
  assert.equal(v.entities.а.actions.length, 0)
  send(control.table, { kind: 'apply', actor: 'а', status: 'Бонус' })
  send(control.table, { kind: 'tick', actor: 'а' })
  await control.save(file('Мастерская.npsave'))
  const next = await control.load(file('Мастерская.npsave'))
  assert.equal(next.view.entities.а.statuses.Бонус.remaining, 1)
  assert.equal(next.view.entities.карта.fields.owner, 'б')
})

test('Сохранение Barfight в середине хода сохраняет следующий бросок', async t => {
  const file = await files(t)
  const game = gameController()
  game.play(await example('barfight'), { seed: 175 })
  for (const [x, y] of [[2, 2], [2, 3]]) send(game.table, { ...step('human', x, y), action: 'Move.Walk' })
  send(game.table, target('human', 'Attack.Punch', 'goblin'))
  send(game.table, { kind: 'endTurn', actor: 'human' })
  const bite = target('goblin', 'Attack.Bite', 'human')
  const v = send(game.table, bite)
  assert.equal(v.entities.human.fields.HP, 10)
  assert.equal(v.entities.goblin.fields.AP, 2)
  await game.save(file('bar.npsave'))
  const expected = send(game.table, bite)
  await game.load(file('bar.npsave'))
  const resumed = send(game.table, bite)
  assert.deepEqual(resumed.entities, expected.entities)
  const rolls = resumed.journal.at(-1).receipts[0].rolls
  assert.deepEqual(rolls.map(x => x.total), [3, 1])
})
