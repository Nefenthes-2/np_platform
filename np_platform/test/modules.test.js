import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildProject, decodeProject, exportProject, importProject, readSave, writeSave } from '../packages/project/index.js'
import { createSession } from '../packages/engine/index.js'

// Один предмет, два возможных владельца. В очереди участвуют только герои.
const project = decodeProject(await readFile(new URL('../examples/guard.json', import.meta.url)), 'guard.json')

const owner = value => ({ kind: 'set', actor: 'badge', field: 'владелец', value })
const stance = actor => ({ kind: 'action', actor, action: 'Страж.Стойка' })
const end = actor => ({ kind: 'endTurn', actor })

function table(build = buildProject(project), state) {
  const session = createSession(build, state ? { state } : { seed: 1 })
  let requestId = 0
  function request(user, body) {
    const { sessionId, revision } = session.view(user)
    return { sessionId, revision, requestId: ++requestId, ...body }
  }
  function send(user, body) {
    const result = session.dispatch(user, request(user, body))
    assert.equal(result.ok, true, result.message)
  }
  function refuse(user, body, code) {
    const before = session.save()
    const result = session.dispatch(user, request(user, body))
    assert.equal(result.ok, false)
    assert.equal(result.code, code)
    assert.deepEqual(session.save(), before)
  }
  function assign() {
    send('gm', { kind: 'assign', actor: 'ira', player: 'one' })
    send('gm', { kind: 'assign', actor: 'lev', player: 'two' })
  }
  return { session, request, send, refuse, assign }
}

function verify(session, holder, charges, iraDefense, levDefense) {
  const badge = session.view('gm').entities.badge
  assert.equal(badge.fields.владелец, holder)
  assert.equal(badge.fields.заряды, charges)
  for (const [user, id, defense] of [['one', 'ira', iraDefense], ['two', 'lev', levDefense]]) {
    const hero = session.view(user).entities[id]
    assert.equal(hero.controlled, true)
    assert.equal(hero.fields.страж, id === holder)
    assert.equal(hero.fields.защита, defense)
    const granted = hero.actions.filter(a => a.name === 'Страж.Стойка')
    assert.deepEqual(granted.map(a => a.via.source), id === holder ? ['badge'] : [])
    if (id !== holder) assert.equal(hero.statuses.Стойка, undefined)
  }
}

test('Класс через grants · передача снимает стойку и переносит остаток зарядов', () => {
  const { session, request, send, refuse, assign } = table()
  assign()
  verify(session, null, 2, 4, 4)
  send('gm', owner('ira'))
  verify(session, 'ira', 2, 7, 4)

  const before = session.save()
  const check = session.check('one', request('one', stance('ira')))
  assert.equal(check.ok, true, check.message)
  assert.deepEqual(check.costs, [{ id: 'badge', field: 'заряды', amount: 1 }])
  assert.deepEqual(session.save(), before)
  send('one', stance('ira'))
  verify(session, 'ira', 1, 9, 4)
  assert.equal(session.view('one').entities.ira.statuses.Стойка.remaining, 2)

  send('gm', owner('lev'))
  verify(session, 'lev', 1, 4, 7)
  // Ира всё ещё ходит. Проверяем потерю самого действия.
  refuse('one', stance('ira'), 'ACTION')
  send('one', end('ira'))
  send('two', stance('lev'))
  verify(session, 'lev', 0, 4, 9)
  refuse('two', stance('lev'), 'RULE')
  send('gm', owner(null))
  verify(session, null, 0, 4, 4)
  refuse('two', stance('lev'), 'ACTION')
})

test('Класс через grants · тип связи, права ведущего и пересчёт без накопления', () => {
  const { session, send, refuse, assign } = table()
  assign()
  const badge = session.view('gm').entities.badge
  assert.ok(badge.editable.includes('владелец'))
  assert.equal(badge.fieldInfo.владелец.type, 'Герой?')
  send('gm', owner('ira'))
  send('one', stance('ira'))
  send('gm', owner('ira'))
  assert.equal(session.view('one').entities.ira.statuses.Стойка.remaining, 2)
  refuse('two', owner('lev'), 'FORBIDDEN')
  refuse('gm', owner('badge'), 'REF_TYPE')
  refuse('gm', owner('unknown'), 'MISSING_REF')
  verify(session, 'ira', 1, 9, 4)

  send('gm', { kind: 'set', actor: 'badge', field: 'бонус', value: 5 })
  verify(session, 'ira', 1, 11, 4)
  send('gm', owner(null))
  verify(session, null, 1, 4, 4)
  send('gm', owner('ira'))
  send('gm', owner('ira'))
  verify(session, 'ira', 1, 9, 4)
  assert.equal(session.view('one').entities.ira.statuses.Стойка, undefined)
})

test('Знак стража · пара .npprj и .npsave, срок стойки после загрузки', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'np-guard-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'guard.npprj')
  const save = join(dir, 'Пост.npsave')
  await exportProject(file, project)
  const build = buildProject(project)
  const first = table(build)
  first.assign()
  first.send('gm', owner('ira'))
  first.send('one', stance('ira'))
  first.send('one', end('ira'))
  await writeSave(save, build, first.session.save())

  const changed = structuredClone(project)
  changed.rules.types.Знак.fields.бонус = 5
  await assert.rejects(readSave(save, buildProject(changed)), { code: 'BUILD_MISMATCH' })
  const unpacked = await importProject(file)
  assert.deepEqual(unpacked, project)
  const restored = buildProject(unpacked)
  const next = table(restored, await readSave(save, restored))
  assert.deepEqual(next.session.view('gm').pending, ['ira', 'lev'])
  next.assign()
  verify(next.session, 'ira', 1, 9, 4)
  const ira = () => next.session.view('one').entities.ira
  assert.equal(ira().fields.активации, 1)
  assert.equal(ira().statuses.Стойка.remaining, 1)
  next.send('two', end('lev'))
  assert.equal(ira().statuses.Стойка.remaining, 1)
  next.send('one', end('ira'))
  assert.equal(ira().statuses.Стойка, undefined)
  verify(next.session, 'ira', 1, 7, 4)

  next.send('gm', owner(null))
  await writeSave(save, restored, next.session.save())
  const last = table(restored, await readSave(save, restored))
  last.assign()
  verify(last.session, null, 1, 4, 4)
})
