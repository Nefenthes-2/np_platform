import test from 'node:test'
import assert from 'node:assert/strict'
import { guests } from '../qa/guests.js'
import { buildProject, decodeSave, encodeSave } from '../../project/index.js'
import { createSession } from '../index.js'
import { expedition } from '../qa/expedition.js'

function privateKey(fog) {
  const source = expedition()
  const { ui, entities, scene } = source.campaign
  if (!fog) delete scene.map.fog
  entities.lev.fields.x = 2
  ui.entities.key.ownerField = 'owner'
  ui.entities.key.label = 'Личный жетон'
  const { Ключ, Станция, Техник } = source.rules.types
  Ключ.fields = { пароль: 37, запас: 4, личное: 21 }
  ui.fields.Ключ.пароль = { visibility: 'gm' }
  ui.fields.Ключ.личное = { visibility: 'owner' }
  Ключ.grants.Проверить = { do: ['source.запас -= 1'] }
  Станция.relations.жетон = 'Ключ'
  entities.station.relations.жетон = 'key'
  Станция.fields.чужойЗапас = { type: 'Number', calc: 'self.жетон.запас' }
  Техник.actions.Выбрать = { params: { цель: 'Ключ' }, do: ['self.сигналы += 1'] }
  ui.actions.Выбрать = { input: { kind: 'entity', param: 'цель' } }
  Техник.actions.Изменить = { do: ['self.станция.жетон.запас -= 1'] }
  return source
}

const assign = (actor, player) => ({ kind: 'assign', actor, player })
const setOwner = value => ({ kind: 'set', actor: 'key', field: 'owner', value })
const use = actor => ({ kind: 'action', actor, action: 'Проверить' })
const pass = (actor, target) => ({ kind: 'action', actor, action: 'Передать', args: { target } })
const select = (actor, цель) => ({ kind: 'action', actor, action: 'Выбрать', args: { цель } })

function invisible(view) {
  assert.equal(view.entities.key, undefined)
  assert.equal(view.entities.station.fields.жетон, undefined)
  assert.equal(view.entities.station.fields.чужойЗапас, undefined)
  assert.doesNotMatch(JSON.stringify(view), /"key"|Личный жетон|Проверить|чужойЗапас|запас":|пароль|личное|witnesses|ownerField/i)
}

function start(source = privateKey(false)) {
  const build = buildProject(source)
  let session = createSession(build, { seed: 175 })
  const view = (user = 'p') => session.view(user)
  function request(body, who = 'p') {
    const { sessionId, revision } = view(who)
    return { sessionId, revision, requestId: revision + 1, ...body }
  }
  function send(body, who = 'gm') {
    const answer = session.dispatch(who, request(body, who))
    assert.equal(answer.ok, true, answer.message)
    return answer.view
  }
  function reload() {
    const state = decodeSave(encodeSave(build, session.save()), build)
    session = createSession(build, { state })
  }
  return { view, send, request, reload, get game() { return session } }
}

test('Сходные ID личных вещей сравниваются целиком в связях и как слова в тексте', () => {
  const source = privateKey(false)
  const { entities, ui } = source.campaign
  entities['key-2'] = { type: 'Ключ', relations: { owner: 'lev' } }
  ui.entities['key-2'] = { ownerField: 'owner', label: 'Второй жетон' }
  const station = source.rules.types.Станция
  station.fields.текст = { type: 'String', default: 'Рядом key-2' }
  station.fields.список = { type: 'List<String>', default: ['key-2'] }
  station.relations.пара = 'Set<Ключ>'
  entities.station.relations.жетон = 'key-2'
  entities.station.relations.пара = ['key-2', 'key']
  const t = start(source)
  for (const stage of ['до сохранения', 'после восстановления']) {
    assert.equal(t.view('q').entities.station.fields.жетон, undefined)
    t.send(assign('ira', 'p'))
    t.send(assign('lev', 'q'))
    const { fields } = t.view('q').entities.station
    assert.equal(fields.жетон, 'key-2', stage)
    assert.equal(fields.чужойЗапас, 4)
    for (const key of ['текст', 'список', 'пара']) assert.equal(Object.hasOwn(fields, key), false, key)
    assert.equal(t.view('p').entities.station.fields.жетон, undefined)
    assert.equal(t.view('p').entities.station.fields.пара, undefined)
    assert.equal(t.view('p').entities.station.fields.чужойЗапас, undefined)
    assert.equal(t.view('gm').entities.station.fields.текст, 'Рядом key-2')
    t.reload()
  }
})

for (const fog of [true, false]) test('Личная вещь меняет владельца вместе с правами и действиями ' +
  (fog ? 'под туманом' : 'на открытой карте'), () => {
  const t = start(privateKey(fog))
  invisible(t.view())
  t.send(assign('ira', 'p'))
  t.send(assign('lev', 'q'))
  invisible(t.view('q'))
  const hero = t.view()
  assert.equal(hero.entities.key.fields.owner, 'ira')
  assert.equal(hero.entities.key.fields.личное, 21)
  assert.equal(hero.entities.key.fields.пароль, undefined)
  assert.equal(hero.entities.station.fields.чужойЗапас, 4)
  assert.equal(t.view('gm').entities.key.fields.пароль, 37)
  assert.equal(t.game.check('p', t.request(select('ira', 'key'))).ok, true)
  const before = t.game.save()
  for (const method of ['check', 'dispatch']) {
    const tryTarget = id => t.game[method]('q', t.request(select('lev', id), 'q'))
    assert.deepEqual(tryTarget('key'), tryTarget('missing'))
    assert.equal(tryTarget('key').ok, false)
  }
  assert.deepEqual(t.game.save(), before)
  const req = t.request(use('ira'))
  assert.equal(t.game.dispatch('p', req).ok, true)
  assert.equal(t.view().entities.key.fields.запас, 3)
  assert.equal(t.view().journal.at(-1).action, 'Проверить')
  invisible(t.view('q'))
  t.send({ kind: 'action', actor: 'ira', action: 'Изменить' }, 'p')
  assert.ok(!t.view('q').journal.some(e => e.action === 'Изменить'))
  const transferred = t.send(pass('ira', 'lev'), 'p')
  invisible(transferred)
  assert.deepEqual(transferred.journal, [])
  const duplicate = t.game.dispatch('p', req)
  assert.equal(duplicate.duplicate, true)
  invisible(duplicate.view)
  const received = t.view('q')
  assert.deepEqual(received.journal, [])
  assert.equal(received.entities.key.fields.owner, 'lev')
  assert.equal(received.entities.key.fields.запас, 2)
  assert.ok(received.entities.lev.actions.some(a => a.name === 'Проверить' && a.via.source === 'key'))
  const current = t.game.save()
  for (const method of ['check', 'dispatch']) {
    assert.equal(t.game[method]('p', t.request(use('ira'))).code, 'ACTION')
    assert.equal(t.game[method]('p', t.request(select('ira', 'key'))).code, 'RULE')
  }
  assert.deepEqual(t.game.save(), current)
  t.send(use('lev'), 'q')
  invisible(t.view())
  t.reload()
  invisible(t.view())
  invisible(t.view('q'))
  t.send(assign('lev', 'q'))
  assert.equal(t.view('q').entities.key.fields.запас, 1)
  assert.deepEqual(t.view('q').journal.map(e => e.action), ['Проверить'])
  t.send(assign('lev', null))
  invisible(t.view('q'))
  t.send(assign('lev', 'third'))
  assert.deepEqual(t.view('third').journal, [])
})

test('Нет владельца, отозвано управление, владелец скрыт или вне состава. Предмет остаётся у ГМ', () => {
  const source = privateKey(false)
  source.rules.types.Ключ.relations.owner = 'Техник?'
  source.campaign.entities.key.relations.owner = null
  const t = start(source)
  t.send(assign('ira', 'p'))
  invisible(t.view())
  t.send(setOwner('ira'))
  assert.ok(t.view().entities.key)
  for (const actor of ['ira', 'key']) {
    t.send({ kind: 'hide', actor, hidden: true })
    invisible(t.view())
    assert.ok(t.view('gm').entities.key)
    t.send({ kind: 'hide', actor, hidden: false })
    assert.ok(t.view().entities.key)
  }
  t.send({ kind: 'mode', mode: 'Fight', participants: ['lev'] })
  assert.equal(t.view().entities.ira.assigned, true)
  invisible(t.view())
  t.send({ kind: 'mode', mode: 'Travel' })
  assert.ok(t.view().entities.key)
  t.send(setOwner(null))
  invisible(t.view())
  t.send(setOwner('lev'))
  invisible(t.view())
  t.send(assign('lev', 'p'))
  assert.equal(t.view().entities.key.fields.owner, 'lev')
  t.send({ kind: 'remove', actor: 'lev' })
  invisible(t.view())
  assert.equal(t.view('gm').entities.key.fields.owner, 'lev')
})

test('Вне карты личные вещи остаются личными, остальные записи по-прежнему публичны', () => {
  const source = privateKey(false)
  source.campaign.scene.map = null
  delete source.campaign.scene.modes.Travel.movement
  delete source.campaign.ui.actions.Шаг
  delete source.campaign.ui.actions.Сигнал
  const t = start(source)
  t.send(assign('ira', 'p'))
  t.send(use('ira'), 'p')
  invisible(t.view('q'))
  t.send({ kind: 'action', actor: 'ira', action: 'Сигнал', args: { x: 1, y: 1 } }, 'p')
  assert.deepEqual(t.view('q').journal.map(e => e.action), ['Сигнал'])
  assert.equal(t.view('q').map, null)
  t.reload()
  invisible(t.view())
  assert.deepEqual(t.view().journal.map(e => e.action), ['Сигнал'])
})

test('После передачи по TLS бывший владелец теряет портрет и не может воспользоваться старым действием', async t => {
  const source = privateKey(true)
  source.assets.keyArt = {
    name: 'mark.gif', mime: 'image/gif', data: 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
  }
  source.campaign.ui.entities.key.portrait = 'keyArt'
  const build = buildProject(source)
  const { gm, a, b, one, two, send } = await guests(t, build)
  await send(gm, assign('ira', one.me))
  await send(gm, assign('lev', two.me))
  assert.ok(a.status().portraits.keyArt)
  assert.deepEqual(b.status().portraits, {})
  await send(a, use('ira'))
  invisible(b.status().view)
  await send(a, pass('ira', 'lev'))
  invisible(a.status().view)
  assert.deepEqual(a.status().portraits, {})
  assert.ok(b.status().portraits.keyArt)
  assert.deepEqual(b.status().view.journal, [])
  assert.equal((await a.check(use('ira'))).code, 'ACTION')
  assert.equal((await a.dispatch(use('ira'))).code, 'ACTION')
  await send(b, use('lev'))
  assert.equal(b.status().view.entities.key.fields.запас, 2)
  invisible(a.status().view)
})

test('Обычная строка с ID героя не предоставляет права владельца в сборке без проверки Project', () => {
  const source = privateKey(false)
  const build = structuredClone(buildProject(source))
  build.script.types.Ключ.fields.имитация = { type: 'String', default: 'ira' }
  build.ui.entities.key.ownerField = 'имитация'
  assert.throws(() => createSession(build), error => error.code === 'OWNER')
  build.ui.entities.key.ownerField = 'неСуществует'
  assert.throws(() => createSession(build), error => error.code === 'OWNER')
})
