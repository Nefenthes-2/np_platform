import test from 'node:test'
import assert from 'node:assert/strict'
import { copy, newProject } from '../model.js'
import { modeErrors, removeMode, writeMode } from '../modes.js'
import { initiativeFields, initiativeOrder } from '../initiative.js'
import { removeTimer, timerErrors, timerEvents, upcoming, writeTimer } from '../timers.js'

function story() {
  const s = newProject('Ночь')
  s.rules.types = {
    Часы: { fields: { час: 0 }, triggers: { Тик: { event: 'тик', do: [] } } },
    Бой: { extends: 'Часы', triggers: { Гонг: { event: 'гонг', do: [] } },
      fields: { сила: 2, ранг: { type: 'Number?', default: null } } },
    Дозор: { extends: 'Бой', fields: { быстрота: 4 } },
  }
  s.campaign.entities = {
    звон: { type: 'Часы' }, лис: { type: 'Бой' }, ива: { type: 'Дозор' },
    ирис: { type: 'Дозор', fields: { сила: 5 } },
  }
  Object.assign(s.campaign.scene, { participants: ['лис', 'ива', 'ирис'], hidden: ['звон'] })
  return s
}

test('timer recipients include hidden entities and inherited triggers, intervals and mode aliases are validated', () => {
  const s = story(), scene = s.campaign.scene
  assert.deepEqual(timerEvents(s, null).get('ива'), ['тик', 'гонг'])
  assert.deepEqual(timerErrors(s, null), [])
  assert.equal(Object.hasOwn(scene, 'timers'), false)
  const timer = { id: 'звон', every: 3, event: 'тик', modes: ['turns'] }
  const add = value => writeTimer(s, null, null, value)
  for (const patch of [{ event: 'неизвестно' }, { id: 'нет' }, { every: 0 }, { every: 1.1 },
    { every: Number.MAX_SAFE_INTEGER + 1 }, { modes: [] }, { modes: ['Fight', 'turns'] }, { modes: ['нет'] }])
    assert.throws(() => add({ ...timer, ...patch }))
  add(timer)
  add({ id: 'ива', every: 6, event: 'гонг' })
  assert.deepEqual(upcoming(scene, 'Fight', 4), [
    { time: 3, index: 0 }, { time: 6, index: 0 }, { time: 6, index: 1 }, { time: 9, index: 0 },
  ])
  assert.deepEqual(upcoming(scene, 'Travel', 2), [{ time: 6, index: 1 }, { time: 12, index: 1 }])
  while (scene.timers.length < 64) add(copy(timer))
  assert.throws(() => add(copy(timer)), /64/)
  writeTimer(s, null, 2, { ...timer, every: 1 })
  scene.timers[2].event = 'ошибка'
  assert.equal(timerErrors(s, null)[0].path, 'campaign.scene.timers[2]')
  while (scene.timers) removeTimer(scene, 0)
  assert.equal(Object.hasOwn(scene, 'timers'), false)
})

test('timer scope follows renames and requires explicit replacement for a removed custom mode', () => {
  const s = story(), scene = s.campaign.scene
  writeMode(s, null, null, 'Day', { flow: 'free' })
  scene.timers = [
    { id: 'звон', event: 'тик', every: 1, modes: ['Day'] },
    { id: 'звон', event: 'тик', every: 5, modes: ['Day', 'turns'] },
    { id: 'звон', event: 'тик', every: 3 },
  ]
  writeMode(s, null, 'Day', 'Night', { flow: 'free' })
  assert.deepEqual(scene.timers[0].modes, ['Night'])
  assert.throws(() => removeMode(scene, 'Night'), /замену/)
  removeMode(scene, 'Night', 'Fight')
  assert.deepEqual(scene.timers[0].modes, ['Fight'])
  assert.deepEqual(scene.timers[1].modes, ['turns'])
  assert.equal(Object.hasOwn(scene.timers[2], 'modes'), false)
  assert.deepEqual(timerErrors(s, null), [])
})

test('initiative uses only common numeric fields, previews both directions, stable ties and explicit subsets', () => {
  const s = story(), scene = s.campaign.scene
  assert.deepEqual(initiativeFields(s, null), ['час', 'сила'])
  assert.ok(initiativeFields(s, null, ['ива', 'ирис']).includes('быстрота'))
  const sorted = descending => initiativeOrder(s, null, scene.participants, 'сила', descending).map(a => a.id)
  assert.deepEqual(sorted(true), ['ирис', 'лис', 'ива'])
  assert.deepEqual(sorted(false), ['лис', 'ива', 'ирис'])
  const spec = { flow: 'turns', initiative: { field: 'сила' } }
  writeMode(s, null, 'Fight', 'Fight', spec)
  assert.deepEqual(scene.modes.Fight, spec)
  for (const bad of [{ field: 'ранг' }, { field: 'быстрота' }, { field: 'сила', descending: 'false' }])
    assert.throws(() => writeMode(s, null, 'Fight', 'Fight', { flow: 'turns', initiative: bad }))
  assert.throws(() => writeMode(s, null, 'Travel', 'Travel', { ...spec, flow: 'free' }), /по ходам/)
  writeMode(s, null, 'Fight', 'Fight', { flow: 'turns', participants: ['ива'], initiative: { field: 'быстрота' } })
  scene.modes.Fight.participants.push('лис')
  assert.equal(modeErrors(s, null)[0].modeId, 'Fight')
})
