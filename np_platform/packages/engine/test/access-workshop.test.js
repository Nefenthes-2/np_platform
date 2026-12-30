import test from 'node:test'
import assert from 'node:assert/strict'
import { blankProject, buildProject, decodeProject, decodeSave, encodeProject, encodeSave } from '../../project/index.js'
import { createSession, transferState, transferWorkshop } from '../index.js'

const secret = 'Остролист'
const assign = (actor, player) => ({ kind: 'assign', actor, player })
const act = (actor, action) => ({ kind: 'action', actor, action })
const masks = (g, player) => Object.values(g.view(player).entities).filter(e => e.anonymous)
const fields = (g, player, id = 'guide') => g.view(player).entities[id].fields
const actions = (g, player) => g.view(player).entities.guide.actions.map(a => a.name)

function source() {
  return {
    format: 1, id: 'обоз', name: 'На ночлеге', version: '1.0.0',
    rules: { types: {
      Странник: {
        fields: {
          x: 0, y: 1, припасы: 3, вес: { type: 'Number', calc: 'self.припасы * 10' },
          запас: { type: 'Number', calc: 'self.вес + 1' }, ответ: 0,
        },
        actions: {
          Обед: { cost: { припасы: 1 }, do: ["log('Внутренняя запись')"] },
          Сверка: { do: ['self.ответ += 1'] }, Стук: { do: ['self.ответ += 1'] },
        },
        statuses: { Дозор: { duration: 2, grants: { Засада: { do: ['self.ответ += 2'] } } } },
      },
    } },
    campaign: {
      entities: {
        guide: { type: 'Странник' },
        [secret]: { type: 'Странник', fields: { x: 1 } },
        scout: { type: 'Странник', fields: { x: 2 } },
      },
      scene: {
        id: 'лес', mode: 'free', participants: ['guide', secret, 'scout'],
        map: { x: 'x', y: 'y', terrain: [[1, 1, 1], [1, 1, 1]], pieces: ['guide', secret, 'scout'] },
      },
      ui: {
        entities: {
          guide: { team: 'Запад' },
          [secret]: { label: secret, team: 'Запад', visibility: 'protected', description: 'Тайное досье', icon: 'shield' },
          scout: { team: 'Восток' },
        },
        fields: { Странник: { припасы: { visibility: 'protected' } } },
        actions: {
          Сверка: { visibility: 'protected' }, Стук: { visibility: 'owner' },
          Засада: { visibility: 'private' },
        },
      },
    },
  }
}

function request(game, body) {
  const { sessionId, revision } = game.view('gm')
  return { ...body, sessionId, revision, requestId: revision + 1 }
}

function send(game, body, player = 'gm') {
  const reply = game.dispatch(player, request(game, body))
  assert.equal(reply.ok, true, reply.message)
  return reply.view
}

function roundtrip(source, game) {
  const build = buildProject(decodeProject(encodeProject(source)))
  const current = game.save()
  const state = decodeSave(encodeSave(build, current), build)
  const restored = createSession(build, { state })
  assert.deepEqual(restored.save(), { ...current, pending: Object.keys(current.assignments) })
  return restored
}

test('Видимость по команде пересекается с правами на время записи, поле, статус и источник действия', () => {
  const p = source()
  const game = createSession(buildProject(p))
  send(game, assign('guide', 'a'))
  send(game, assign(secret, 'b'))
  send(game, assign('scout', 'c'))
  send(game, { kind: 'apply', actor: 'guide', status: 'Дозор' })
  assert.ok(actions(game, 'gm').includes('Засада'))
  assert.ok(!actions(game, 'a').includes('Засада'))
  for (const method of ['check', 'dispatch'])
    assert.equal(game[method]('a', request(game, act('guide', 'Засада'))).code, 'ACTION')
  send(game, act('guide', 'Засада'))
  send(game, act('guide', 'Сверка'), 'a')
  send(game, act('guide', 'Стук'), 'a')
  send(game, act(secret, 'Обед'), 'b')
  const history = who => game.view(who).journal.map(e => e.action)
  assert.deepEqual(history('a'), ['Сверка', 'Стук', 'Обед'])
  assert.deepEqual(history('b'), ['Сверка', 'Обед'])
  assert.deepEqual(history('c'), [])
  assert.doesNotMatch(JSON.stringify(game.view('c')), /Остролист|Тайное досье|Засада|Внутренняя запись/)
  assert.deepEqual(actions(game, 'c'), [])
  assert.deepEqual(actions(game, 'b'), [])
  assert.equal(fields(game, 'b').запас, 31)
  assert.equal(fields(game, 'c').запас, undefined)
  assert.equal(fields(game, 'c').припасы, undefined)
  send(game, assign('guide', 'c'))
  assert.deepEqual(history('a'), [])
  assert.deepEqual(history('c'), [])
  assert.equal(fields(game, 'c').запас, 31)
  send(game, assign('guide', 'a'))
  assert.deepEqual(history('a'), ['Сверка', 'Стук', 'Обед'])
  const restored = roundtrip(p, game)
  assert.deepEqual(restored.view('a').journal, [])
  send(restored, assign('guide', 'a'))
  assert.deepEqual(restored.view('a').journal, game.view('a').journal)
})

test('Обычный перенос сохраняет ограничения. В живой мастерской права листов, полей и действий меняются в обе стороны', () => {
  const p = source()
  const first = buildProject(p)
  const original = createSession(first)
  send(original, assign('guide', 'a'))
  send(original, assign('scout', 'b'))
  send(original, act('guide', 'Сверка'), 'a')
  send(original, act('guide', 'Обед'), 'a')
  const initial = original.save()
  const old = request(original, act('guide', 'Стук'))
  const prev = masks(original, 'b')[0].id
  const q = structuredClone(p)
  const ui = q.campaign.ui
  ui.entities[secret].visibility = 'private'
  ui.fields.Странник.припасы.visibility = 'private'
  ui.actions.Стук.visibility = 'private'
  ui.actions.Сверка.visibility = 'private'
  const second = buildProject(q)
  const copied = transferState(first, second, initial)
  const disk = createSession(second, { state: copied.state })
  assert.deepEqual(disk.view('gm').pending, ['guide', 'scout'])
  const game = original.workshop(first, second).session
  assert.deepEqual(original.save(), initial)
  assert.deepEqual(game.save().world, initial.world)
  assert.deepEqual(game.view('gm').pending, [])
  assert.deepEqual(game.save().assignments, initial.assignments)
  assert.equal(game.view('a').entities.guide.controlled, true)
  assert.equal(game.dispatch('a', old).code, 'SESSION')
  assert.notEqual(masks(game, 'b')[0].id, prev)
  assert.doesNotMatch(JSON.stringify(game.view('a')), /Остролист|Тайное досье|припасы|Стук|Сверка|Внутренняя запись/)
  assert.deepEqual(game.check('a', request(game, act('guide', 'Обед'))), { ok: true, costs: [] })
  send(game, act('guide', 'Обед'), 'a')
  assert.equal(fields(game, 'gm').припасы, 1)
  assert.equal(fields(game, 'a').вес, undefined)
  assert.equal(fields(game, 'a').запас, undefined)
  const restored = roundtrip(q, game)
  assert.deepEqual(restored.view('gm').pending, ['guide', 'scout'])
  const released = structuredClone(q)
  released.campaign.ui.fields.Странник.припасы.visibility = 'public'
  released.campaign.ui.actions.Сверка.visibility = 'public'
  released.campaign.ui.actions.Стук.visibility = 'owner'
  released.campaign.ui.entities[secret].visibility = 'public'
  const third = buildProject(released)
  for (const operation of [transferState, transferWorkshop])
    assert.throws(() => operation(second, third, game.save()), { code: 'INCOMPATIBLE' })
  const live = game.workshop(second, third).session
  assert.equal(fields(live, 'b').запас, 11)
  assert.equal(live.view('b').entities[secret].description, 'Тайное досье')
  assert.ok(actions(live, 'a').includes('Стук'))
  assert.equal(live.view('a').journal.some(e => e.action === 'Сверка'), false)
  assert.equal(live.view('b').journal.some(e => e.changes), false)
  send(live, act('guide', 'Сверка'), 'a')
  assert.equal(live.view('b').journal.at(-1).action, 'Сверка')
  roundtrip(released, live)
  const after = restored.workshop(second, third).session
  assert.deepEqual(after.view('gm').pending, ['guide', 'scout'])
  assert.equal(after.view('a').entities.guide.controlled, false)
})

test('Каталог пустого проекта, размещение по шаблону и два поколения штампов наследуют ограничения', () => {
  const p = blankProject(source(), { width: 4, height: 3 })
  const first = buildProject(p)
  const empty = createSession(first)
  assert.deepEqual(empty.view('a').entities, {})
  assert.doesNotMatch(JSON.stringify(empty.view('a')), /Остролист|Тайное досье|templates/)
  for (const id of ['guide', secret]) {
    const row = first.templates.find(t => t.id === id)
    p.campaign.entities[id] = structuredClone(row.entity)
    p.campaign.ui.entities[id] = structuredClone(row.ui)
    p.campaign.scene.participants.push(id)
    p.campaign.scene.map.pieces.push(id)
  }
  const second = buildProject(p)
  const game = empty.workshop(first, second).session
  send(game, assign('guide', 'a'))
  send(game, { kind: 'apply', actor: secret, status: 'Дозор' })
  send(game, { kind: 'ruling', actor: secret, slot: 0,
    card: { kind: 'note', visibility: 'public', quantity: 1, title: 'Досье', text: 'Не показывать чужому месту' } })
  const stamp = (source, x) => send(game, { kind: 'stamp', source, cells: [{ x, y: 2 }] })
    .journal.at(-1).created[0]
  const copy = stamp(secret, 1)
  const child = stamp(copy, 2)
  send(game, { kind: 'stamp', source: child, count: 1, hidden: false })
  for (const who of ['b', 'observer']) {
    assert.equal(masks(game, who).length, 3)
    assert.doesNotMatch(JSON.stringify(game.view(who)), /Остролист|Тайное досье|Дозор|copy_|Не показывать/)
  }
  assert.equal(game.view('a').entities[child].description, 'Тайное досье')
  assert.equal(game.view('a').entities[secret].rulings[0].title, 'Досье')
  send(game, { kind: 'batch', op: 'hide', actors: [child] })
  assert.equal(masks(game, 'b').length, 2)
  send(game, { kind: 'undoBrush' })
  assert.equal(masks(game, 'b').length, 3)
  const disk = roundtrip(p, game)
  send(disk, assign('guide', 'a'))
  assert.equal(disk.view('a').entities[copy].label, secret)
  p.campaign.ui.entities[secret].team = 'Резерв'
  const third = buildProject(p)
  const moved = disk.workshop(second, third).session
  assert.equal(masks(moved, 'a').length, 3)
  assert.doesNotMatch(JSON.stringify(moved.view('a')), /Остролист|Тайное досье|Дозор|copy_|Не показывать/)
  roundtrip(p, moved)
})

test('Открытие последнего закрытого поля не раскрывает прежний расход, а новые действия видны', () => {
  const p = source()
  p.campaign.ui = { fields: { Странник: { припасы: { visibility: 'private' } } } }
  delete p.rules.types.Странник.fields.вес
  delete p.rules.types.Странник.fields.запас
  const first = buildProject(p)
  const game = createSession(first)
  send(game, assign('guide', 'a'))
  send(game, act('guide', 'Обед'), 'a')
  assert.equal(game.view('a').journal[0].changes, undefined)
  delete p.campaign.ui
  const next = buildProject(p)
  const exposed = game.workshop(first, next).session
  assert.equal(fields(exposed, 'b').припасы, 2)
  assert.equal(exposed.view('b').journal[0].changes, undefined)
  send(exposed, act('guide', 'Обед'), 'a')
  assert.deepEqual(exposed.view('b').journal[1].changes, [{ id: 'guide', field: 'припасы', before: 2, after: 1 }])
  const restored = roundtrip(p, exposed)
  assert.deepEqual(restored.view('b').journal, exposed.view('b').journal)
})

test('Упоминание имени в строке, формулах, подсказке и явной ссылке исчезает вместе с карточкой', () => {
  const p = source()
  const { Странник } = p.rules.types
  Странник.fields.цель = { type: 'String', default: 'Рядом — Остролист!' }
  Странник.fields.название = { type: 'String', calc: 'self.цель' }
  Странник.fields.отдельное = { type: 'String', default: 'Остролистный клён' }
  Странник.relations = { друг: 'Странник?' }
  p.campaign.entities.guide.relations = { друг: secret }
  const { ui } = p.campaign
  ui.actions.Стук.hint = 'Стук услышит Остролист.'
  ui.entities.guide.description = 'Остролист'
  const game = createSession(buildProject(p))
  send(game, assign('guide', 'a'))
  assert.equal(fields(game, 'a').друг, secret)
  assert.equal(fields(game, 'a').название, 'Рядом — Остролист!')
  assert.equal(game.view('a').entities.guide.actions.find(row => row.name === 'Стук').hint, ui.actions.Стук.hint)
  send(game, { kind: 'hide', actor: secret, hidden: true })
  assert.equal(fields(game, 'a').отдельное, 'Остролистный клён')
  assert.equal(fields(game, 'a').друг, undefined)
  assert.equal(fields(game, 'a').цель, undefined)
  assert.equal(fields(game, 'a').название, undefined)
  assert.equal(game.view('a').entities.guide.description, undefined)
  assert.equal(game.view('a').entities.guide.actions.find(row => row.name === 'Стук').hint, undefined)
  assert.equal(game.view('gm').entities.guide.description, secret)
})
