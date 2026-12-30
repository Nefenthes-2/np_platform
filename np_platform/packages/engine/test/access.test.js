import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { table } from '../qa/table.js'
import { expedition } from '../qa/expedition.js'
import { ship } from '../qa/atlas.js'
import { guests } from '../qa/guests.js'
import { buildProject } from '../../project/index.js'

const example = name => JSON.parse(readFileSync(new URL('../../../examples/' + name + '.json', import.meta.url)))
const assign = (actor, player = 'a') => ({ kind: 'assign', actor, player })
const act = (action, args, actor = 'ira') => ({ kind: 'action', actor, action, ...(args && { args }) })
const hit = цель => act('Метка', { цель })
const mode = mode => ({ kind: 'mode', mode })
const masked = view => Object.values(view.entities).filter(e => e.anonymous)
const offered = (hero, name) => hero.actions.some(a => a.name === name)

function camp(fog = false) {
  const p = expedition()
  const { scene, ui, entities } = p.campaign
  if (!fog) delete scene.map.fog
  entities.lev.fields.x = 2
  Object.assign(ui.entities.ira, { team: 'Разведка' })
  Object.assign(ui.entities.lev, { team: 'Разведка', visibility: 'protected', description: 'Пароль отряда' })
  ui.entities.key.ownerField = 'owner'
  ui.fields.Техник.подготовка.visibility = 'owner'
  ui.fields.Техник.сигналы = { visibility: 'protected' }
  p.rules.types.Техник.fields.сводка = { type: 'Number', calc: 'self.сигналы * 2' }
  p.rules.types.Техник.actions.Отметить = {
    params: { цели: 'Set<Объект>?', ещё: 'List<Объект>', текст: 'String' }, do: ['self.сигналы += 1'],
  }
  return p
}

function assertMasked(view, position = { x: 2, y: 2 }) {
  const [e] = masked(view)
  assert.ok(e)
  assert.deepEqual(e, { id: e.id, anonymous: true, label: '', position,
    fields: {}, fieldInfo: {}, actions: [], ancestors: [], type: '' })
  assert.equal(view.entities[e.id], e)
  assert.equal(view.entities.lev, undefined)
  assert.doesNotMatch(JSON.stringify(view), /"lev"|Лев|Пароль отряда|Разведка|witnesses|disclosed/)
  return e.id
}

test('Вне боя достаточно одного своего участника. Назначение, союз, отзыв и ожидание подтверждения различаются', () => {
  const t = table(camp())
  const id = assertMasked(t.view())
  assert.notEqual(assertMasked(t.view('b')), id)
  t.send(assign('ira'))
  const ally = t.view().entities.lev
  assert.equal(ally.description, 'Пароль отряда')
  assert.equal(ally.controlled, false)
  assert.deepEqual(ally.actions, [])
  assert.equal(ally.fields.сигналы, 0)
  assert.equal(ally.fields.подготовка, undefined)
  assert.equal(ally.fields.лимит, undefined)
  assert.equal(ally.fields.силы, undefined)
  assert.equal(ally.fields.станция, undefined)
  assert.equal(t.deny(act('Сигнал', { x: 3, y: 3 }, 'lev'), 'a').code, 'CONTROL')
  t.send(assign('lev', 'b'))
  assert.equal(t.view('b').entities.lev.fields.подготовка, 2)
  assert.equal(t.view('b').entities.lev.fields.станция, undefined)
  assert.equal(t.view('gm').entities.lev.fields.станция, 'station')
  t.send(assign('ira', null))
  assert.equal(assertMasked(t.view()), id)
  t.reopen()
  assert.notEqual(assertMasked(t.view('b')), id)
  t.send(assign('lev', 'b'))
  assert.equal(t.view('b').entities.lev.controlled, true)
})

test('Адрес действует только для видимой фигуры, места и сессии, в том числе в Set, List и запросах клеток', () => {
  const p = camp()
  p.campaign.ui.entities.lev.visibility = 'owner'
  p.rules.types.Техник.actions.Сигнал.params.кому = 'Объект?'
  const t = table(p)
  t.send(assign('ira'))
  const id = assertMasked(t.view())
  const other = assertMasked(t.view('b'))
  const group = цели => act('Отметить', { цели, ещё: [id], текст: id })
  const before = t.save()
  for (const bad of [hit('lev'), hit(other), group(['lev']), group([id, 'lev'])]) {
    assert.equal(t.check(bad).code, 'RULE')
    assert.equal(t.deny(bad, 'a').code, 'RULE')
  }
  assert.deepEqual(t.check(hit('lev')), t.check(hit('нет-цели')))
  const cells = кому => ({ kind: 'cells', actor: 'ira', action: 'Сигнал', args: { кому }, cells: [{ x: 3, y: 3 }] })
  assert.deepEqual(t.check(cells('lev')).cells, [])
  assert.deepEqual(t.check(cells(id)).cells, [{ x: 3, y: 3, costs: [] }])
  const cmd = group(['ira', id])
  assert.equal(t.check(cmd).ok, true)
  assert.deepEqual(t.save(), before)
  const req = t.request(cmd)
  const reply = t.session.dispatch('a', req)
  assert.ok(reply.ok)
  assert.equal(assertMasked(reply.view), id)
  assert.deepEqual(reply.view.journal, [])
  assert.deepEqual(t.save().journal.at(-1).command.args, { цели: ['ira', 'lev'], ещё: ['lev'], текст: id })
  assert.deepEqual(req.args, cmd.args)
  assert.equal(t.session.dispatch('a', req).duplicate, true)
  t.send(hit(id), 'a')
  assert.deepEqual(t.save().journal.at(-1).refs, ['ira', 'lev'])
  t.send({ kind: 'hide', actor: 'lev', hidden: true })
  assert.deepEqual(masked(t.view()), [])
  assert.equal(t.check(hit(id)).code, 'RULE')
  t.send({ kind: 'hide', actor: 'lev', hidden: false })
  assert.equal(assertMasked(t.view()), id)
  t.session.resume()
  assert.notEqual(assertMasked(t.view()), id)
  assert.equal(t.check(hit(id)).code, 'RULE')
  t.reopen()
  t.send(assign('ira'))
  assert.equal(t.deny(hit(id), 'a').code, 'RULE')
  t.send(assign('lev'))
  assert.equal(t.view().entities.lev.controlled, true)
  assert.deepEqual(t.view().journal, [])
})

test('Private и прежнее gm защищают даже от назначенного игрока. Скрытые координаты не становятся адресом', () => {
  for (const visibility of ['private', 'gm']) {
    const p = camp()
    p.campaign.ui.entities.lev.visibility = visibility
    const t = table(p)
    t.send(assign('ira'))
    t.send(assign('lev'))
    const id = assertMasked(t.view())
    assert.equal(t.view('gm').entities.lev.description, 'Пароль отряда')
    for (const actor of [id, 'lev']) {
      const bad = act('Сигнал', { x: 2, y: 2 }, actor)
      assert.equal(t.check(bad).code, 'CONTROL')
      assert.equal(t.deny(bad, 'a').code, 'CONTROL')
    }
    p.campaign.ui.fields.Объект = { x: { visibility } }
    const hidden = table(p)
    hidden.send(assign('ira'))
    assert.equal(hidden.view().entities.lev, undefined)
    assert.deepEqual(masked(hidden.view()), [])
  }
})

test('Режим задаёт союз до конца боя. Явная команда с такой же подписью не относится к очереди', () => {
  const p = example('relay')
  const { ui, scene } = p.campaign
  ui.entities.lev.visibility = 'protected'
  ui.fields.Связист.силы.visibility = 'protected'
  const t = table(p)
  t.send(assign('ira'))
  t.send(assign('nina', 'b'))
  assert.equal(t.view().entities.lev.fields.силы, 3)
  assert.equal(t.view('b').entities.lev, undefined)
  assert.deepEqual(t.view('b').turns.team.members, ['ira'])
  assert.equal(t.view().turns.team.canEnd, false)
  t.send(mode('Travel'))
  assert.equal(t.view().entities.lev, undefined)
  t.send(mode('Fight'))
  assert.ok(t.view().entities.lev)
  ui.entities.ira.team = scene.modes.Fight.teams[0].label
  const another = table(p)
  another.send(assign('ira'))
  assert.equal(another.view().entities.lev, undefined)
  another.send(assign('lev'))
  assert.ok(another.view().entities.lev.controlled)
})

test('Правила владельца и вещи пересекаются. Союзник может видеть вещь без управления и без личного поля', () => {
  for (const [access, allowed] of [[undefined, ['a']], ['owner', ['a']], ['protected', ['a', 'b']],
    ['public', ['a', 'b', 'c']], ['private', []], ['gm', []]]) {
    const p = camp()
    const { ui } = p.campaign
    if (access) ui.entities.ira.inventoryVisibility = access
    ui.entities.key.visibility = 'public'
    p.rules.types.Ключ.fields = { личное: 13, общее: 24, секрет: 31 }
    Object.assign(ui.fields.Ключ, {
      личное: { visibility: 'owner' }, общее: { visibility: 'protected' }, секрет: { visibility: 'private' },
    })
    const t = table(p)
    t.send(assign('ira'))
    t.send(assign('lev', 'b'))
    for (const user of ['a', 'b', 'c']) {
      const { ira, key } = t.view(user).entities
      assert.equal(!!key, allowed.includes(user))
      assert.equal(offered(ira, 'Передать'), user === 'a' && !!key)
      if (!key) continue
      assert.equal(key.fields.личное, user === 'a' ? 13 : undefined)
      assert.equal(key.fields.общее, user !== 'c' ? 24 : undefined)
      assert.equal(key.fields.секрет, undefined)
    }
    assert.equal(t.view('gm').entities.key.fields.секрет, 31)
    t.send({ kind: 'hide', actor: 'ira', hidden: true })
    for (const user of ['a', 'b', 'c']) assert.equal(t.view(user).entities.key, undefined)
  }
})

test('Открытый инвентарь не открывает личную вещь, её grant, формулу и закрытого владельца', () => {
  const p = camp()
  const { ui, entities } = p.campaign
  ui.entities.ira.inventoryVisibility = 'public'
  ui.entities.key.visibility = 'owner'
  ui.entities.lev.inventoryVisibility = 'public'
  const t = table(p)
  t.send(assign('ira'))
  t.send(assign('lev', 'b'))
  assert.ok(t.view().entities.key)
  assert.equal(t.view('b').entities.key, undefined)
  t.send(act('Передать', { target: 'lev' }), 'a')
  assert.equal(t.view().entities.key, undefined)
  assert.equal(t.view('b').entities.key.fields.owner, 'lev')
  assert.deepEqual(t.view().journal, [])
  assert.deepEqual(t.view('b').journal, [])
  ui.entities.key.visibility = 'public'
  entities.key.relations.owner = 'lev'
  const closed = table(p)
  assert.equal(closed.view().entities.key, undefined)
  closed.send(assign('ira'))
  assert.equal(closed.view().entities.key.fields.owner, 'lev')
})

test('В лагере, в пути, в бою и в прогнозах запреты действуют до выполнения скрипта', () => {
  const p = example('crossing')
  const { actions, entities } = p.campaign.ui
  actions.Зарядить.visibility = 'private'
  actions.Идти.visibility = 'gm'
  entities.goblin.visibility = 'private'
  const t = table(p)
  t.send(assign('ira'))
  const args = { x: 2, y: 2 }
  assert.equal(offered(t.view().entities.ira, 'Идти'), false)
  const walk = act('Идти', args)
  for (const cmd of [walk, { ...walk, kind: 'route' }, { ...walk, kind: 'cells', cells: [args] }])
    assert.equal(t.check(cmd).code, 'ACTION')
  for (const cmd of [walk, { ...walk, kind: 'route' }]) assert.equal(t.deny(cmd, 'a').code, 'ACTION')
  t.send(mode('Camp'))
  assert.equal(t.view().entities.ira.actions.length, 0)
  assert.equal(t.check(act('Зарядить')).code, 'ACTION')
  assert.equal(t.deny(act('Зарядить'), 'a').code, 'ACTION')
  t.send(act('Зарядить'))
  t.send(mode('Travel'))
  t.send({ ...act('Идти', { x: 4, y: 2 }), kind: 'route' })
  const invader = masked(t.view())[0]
  assert.deepEqual(invader.position, { x: 6, y: 2 })
  const attack = цель => act('Бросок', { цель })
  assert.equal(t.check(attack('goblin')).code, 'RULE')
  assert.equal(t.check(attack(invader.id)).ok, true)
  const shield = t.view('gm').entities.goblin.fields.щит
  const reply = t.send(attack(invader.id), 'a')
  assert.equal(t.view('gm').entities.goblin.fields.щит, shield - 4)
  assert.equal(reply.entities.ira.fields.урон, 2)
  assert.doesNotMatch(JSON.stringify(reply), /"goblin"|Гоблин|Зарядить|Бросок камня".*changes/)
  assert.deepEqual(reply.journal, [])
  t.reopen()
})

test('В тумане адреса нет на запомненной клетке, в резерве или на другой доске', () => {
  const p = ship()
  const { ui, scene } = p.campaign
  ui.entities.panel.visibility = 'private'
  ui.entities.crate.visibility = 'private'
  const t = table(p)
  t.send(assign('ira'))
  const [target] = masked(t.view())
  assert.equal(masked(t.view()).length, 1)
  assert.deepEqual(target.position, { x: 2, y: 3 })
  assert.equal(t.view().entities.station.fields.координата, undefined)
  assert.equal(t.view().entities.station.fields.запаснаяСсылка, undefined)
  assert.equal(t.check(hit(target.id)).ok, true)
  t.send({ kind: 'place', actor: 'ira', x: 7, y: 3 })
  assert.equal(t.view().map.fog.rows[3][2], '1')
  assert.deepEqual(masked(t.view()), [])
  assert.equal(t.check(hit(target.id)).code, 'RULE')
  t.send(act('Спуск'), 'a')
  assert.equal(t.view().map.board.id, 'hold')
  assert.notEqual(masked(t.view())[0].id, target.id)
  assert.equal(t.check(hit(target.id)).code, 'RULE')
  t.reopen()
  assert.deepEqual(masked(t.view()), [])
  scene.map.presence = { panel: 'свет' }
  const reserve = table(p)
  reserve.send(assign('ira'))
  assert.deepEqual(masked(reserve.view()), [])
})

test('В общей клетке и при расстановке на бой сохраняется только адрес закрытого участника', () => {
  const p = example('travel-five')
  p.campaign.ui.entities.p2.visibility = 'private'
  const t = table(p)
  t.send(assign('p1'))
  const id = masked(t.view())[0].id
  const walk = { kind: 'route', actor: 'p1', action: 'Walk', args: { x: 2, y: 4 } }
  assert.equal(t.check(walk).ok, true)
  assert.deepEqual(t.send(walk, 'a').map.stacks[0].ids, [id, 'p1'])
  assert.doesNotMatch(JSON.stringify(t.view()), /"p2"|stackedOn/)
  t.send(mode('Fight'))
  assert.equal(t.view().map.stacks, undefined)
  assert.ok(!t.view().turns.order.includes('p2'))
  t.reopen()
})

test('Два гостя TLS получают разные адреса, текущие права и ответ без исходного ID цели', async context => {
  const p = camp()
  p.campaign.ui.entities.lev.visibility = 'private'
  const { gm, a, b, one, two, send } = await guests(context, buildProject(p))
  await send(gm, assign('ira', one.me))
  const id = assertMasked(a.status().view)
  const other = assertMasked(b.status().view)
  assert.notEqual(id, other)
  assert.equal((await a.check(hit(other))).ok, false)
  assert.equal((await a.check(hit(id))).ok, true)
  await send(a, hit(id))
  assert.equal(gm.status().view.journal.at(-1).command.args.цель, 'lev')
  assertMasked(a.status().view)
  assertMasked(b.status().view)
  await send(gm, assign('ira', two.me))
  assert.equal((await a.check(hit(id))).ok, false)
  assert.equal((await b.check(hit(other))).ok, true)
})

test('Смена ГМа в TLS передаёт закрытый лист и портрет, владелец видит только адрес и не может запросить контроль', async context => {
  const p = camp()
  p.assets = { seal: { mime: 'image/gif', name: 'seal.gif', data: 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==' } }
  Object.assign(p.campaign.ui.entities.lev, { visibility: 'private', portrait: 'seal' })
  const { gm, a, b, one, two } = await guests(context, buildProject(p))
  const tables = [gm, a, b]
  async function give(from, to, player) {
    const result = await from.dispatch({ kind: 'delegate', player })
    assert.ok(result.ok, result.message)
    const limit = Date.now() + 5000
    while (tables.some(t => t.status().gmId !== player)) {
      assert.ok(Date.now() < limit, 'Смена роли не дошла до обоих гостей')
      await delay(5)
    }
    for (const t of tables) {
      const { view, portraits } = t.status()
      if (t === to) {
        assert.equal(view.entities.lev.description, 'Пароль отряда')
        assert.ok(portraits.seal)
      } else {
        assertMasked(view)
        assert.equal(portraits.seal, undefined)
      }
    }
  }
  await give(gm, a, one.me)
  assert.ok((await a.dispatch({ kind: 'pool', participants: ['lev'] })).ok)
  assert.deepEqual(gm.status().pool, [])
  assert.equal((await gm.dispatch({ kind: 'requestControl', actor: 'lev' })).ok, false)
  await give(a, b, two.me)
  await give(b, gm, b.status().hostId)
})
