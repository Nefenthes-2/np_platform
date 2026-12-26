import test from 'node:test'
import assert from 'node:assert/strict'
import { createSession } from '../../engine/index.js'
import { createRunnerService } from '../index.js'
import { gameBuild } from '../qa/fixture.js'
import { parameterAt, parameterError } from '../ui/parameters.js'

function table() {
  const control = {
    label: 'Пульт', editable: ['скорость', 'пуск', 'пароль'],
    fields: { скорость: 0, пуск: false, пароль: '' },
    fieldInfo: {
      скорость: { type: 'Number', label: 'Скорость' },
      пуск: { type: 'Boolean', label: 'Запуск' },
      пароль: { type: 'String' },
    },
  }
  return {
    role: 'gm', entities: { пульт: control },
    parameters: [
      { id: 'пульт', field: 'скорость', label: 'Ход', hint: 'Узлы', min: 0, max: 12 },
      { id: 'пульт', field: 'пуск' }, { id: 'пульт', field: 'пароль' },
    ],
  }
}

test('Параметры ведущего сохраняют порядок, ноль, false, пустую строку и запасные подписи', () => {
  const view = table()
  const items = view.parameters.map((_, i) => parameterAt(view, i))
  assert.deepEqual(items.map(p => p.label), ['Ход', 'Запуск', 'пароль'])
  assert.deepEqual(items.map(p => p.value), [0, false, ''])
  assert.equal(items[0].owner, 'Пульт')
  assert.equal(items[0].hint, 'Узлы')
  assert.equal(parameterError(items[1], false), undefined)
  assert.equal(parameterError(items[2], ''), undefined)
  assert.ok(parameterError(items[1], 'false'))
  assert.ok(parameterError(items[2], []))
})

test('Учитываются дробные и односторонние границы, включая изменения при открытом окне', () => {
  const view = table()
  const first = parameterAt(view, 0)
  for (const value of [0, 0.1, 12]) assert.equal(parameterError(first, value), undefined)
  for (const value of [null, '', NaN, Infinity, -Infinity, '2', -1, 12.5]) assert.ok(parameterError(first, value))
  delete view.parameters[0].min
  view.parameters[0].max = 0
  view.entities.пульт.fields.скорость = -5
  const next = parameterAt(view, 0)
  assert.equal(next.value, -5)
  assert.equal(parameterError(next, -100), undefined)
  assert.match(parameterError(next, 0.1), /до 0/)
  assert.equal(first.max, 12)
})

test('У игрока, старого проекта и недоступных полей нет редактора параметра', () => {
  const view = table()
  for (const other of [{ ...view, role: 'player' }, { role: 'gm' }, { ...view, entities: {} }])
    assert.equal(parameterAt(other, 0), undefined)
  view.entities.пульт.editable = []
  assert.equal(parameterAt(view, 0), undefined)
  view.entities.пульт.editable = ['скорость']
  for (const type of ['Number?', 'Set<Number>', 'Пульт', 'Boolean', 'String']) {
    view.entities.пульт.fieldInfo.скорость.type = type
    assert.equal(parameterAt(view, 0), undefined)
  }
})

test('TLS · назначение героя не открывает скрытые параметры, set и clear игроку', { timeout: 15000 }, async t => {
  const gm = createRunnerService()
  let received
  const assigned = new Promise(resolve => { received = resolve })
  const guest = createRunnerService({ onChange({ view }) {
    if (view?.entities.ира?.assigned) received(view)
  } })
  t.after(() => guest.close())
  t.after(() => gm.close())
  const build = gameBuild()
  build.ui.parameters = [{ id: 'ира', field: 'секрет', hint: 'Только для капитана' }]
  build.script.types.Техник.statuses = { Дозор: { duration: 2 } }
  gm.open(createSession(build), build)
  const status = { actor: 'ира', status: 'Дозор' }
  assert.ok(gm.dispatch({ kind: 'apply', ...status }).ok)
  const password = 'Временная вахта'
  const { endpoint } = await gm.host({ host: '127.0.0.1', port: 0, password })
  const { me } = await guest.join({ ...endpoint, password, name: 'Пилот' })
  assert.ok(gm.dispatch({ kind: 'assign', actor: 'ира', player: me }).ok)
  const view = await assigned
  assert.ok(view.entities.ира.statuses.Дозор)
  assert.equal(view.parameters, undefined)
  assert.equal(view.entities.ира.fields.секрет, undefined)
  assert.doesNotMatch(JSON.stringify(guest.status()), /Только для капитана/)
  const set = { kind: 'set', actor: 'ира', field: 'секрет', value: 55 }
  const clear = { kind: 'clear', ...status }
  for (const command of [set, clear]) assert.equal((await guest.dispatch(command)).code, 'FORBIDDEN')
  assert.equal(gm.status().view.revision, view.revision)
  assert.equal(parameterAt(gm.status().view, 0).value, 1743)
  assert.ok(gm.dispatch(set).ok)
  assert.ok(gm.dispatch(clear).ok)
  assert.equal(parameterAt(gm.status().view, 0).value, 55)
  assert.equal(gm.status().view.entities.ира.statuses.Дозор, undefined)
})
