import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createSession } from '../../engine/index.js'
import { createRunnerService } from '../index.js'
import { readLanguage, setLanguage, t } from '../locale.js'
import messages from '../locales/dialogs.js'
import { gameBuild } from '../qa/fixture.js'
import { actionKey, assignKey, defaults, profileKey, profileName } from '../ui/bindings.js'
import { gameTime } from '../ui/clock.js'
import { compareRoll } from '../ui/dialogs.js'
import { parameterAt, parameterError } from '../ui/parameters.js'
import { rowArguments } from '../ui/sheets.js'

const original = readLanguage()
afterEach(() => setLanguage(original))

test('Окна Runner · значения подставляются один раз, переводы не теряют имена и числа', () => {
  const slots = text => (text.match(/\{\w+\}/g) ?? []).sort()
  const actor = 'Отмена $& {name}'
  setLanguage('ru')
  assert.equal(t('Лист персонажа {name}', { name: actor }), 'Лист персонажа ' + actor)
  setLanguage('en')
  assert.equal(t('Лист персонажа {name}', { name: actor }), 'Character sheet for ' + actor)
  for (const [source, translated] of Object.entries(messages)) {
    assert.deepEqual(slots(translated), slots(source), source)
    assert.equal(t(source), translated, source)
  }
  assert.throws(() => gameTime({}).start(0), /whole number/)
  setLanguage('ru')
  assert.throws(() => gameTime({}).start(0), /целое число/)
})

test('Окна Runner · смена языка оставляет профиль, параметр и передачу ключа без изменений', () => {
  const build = gameBuild()
  build.script.entities.лев.fields.x = 1
  build.ui.entities.лев.label = 'Применить'
  build.ui.actions.Передать.label = 'Сохранить'
  build.ui.parameters = [{ id: 'ира', field: 'силы', label: 'Журнал', hint: 'Заметка' }]
  const table = createSession(build, { seed: 27 })
  const view = table.view('gm')
  const actor = view.entities.ира
  const transfer = actor.actions.find(a => a.name === 'Передать')
  const seat = { view, me: 'gm', members: [{ id: 'gm', name: 'Отмена' }] }
  function commands() {
    return {
      profile: profileKey(view.role, profileName(seat)),
      practice: profileKey(view.role, profileName({ ...seat, practice: true })),
      binding: actionKey(view, actor, transfer),
      parameter: parameterAt(view, 0),
      packet: {
        sessionId: view.sessionId, revision: view.revision, requestId: 7,
        kind: 'action', actor: actor.id, action: transfer.name, args: rowArguments(transfer, 'лев'),
      },
    }
  }
  setLanguage('ru')
  const before = commands()
  assert.match(parameterError(before.parameter, -1), /от 0/)
  const cost = table.check('gm', before.packet)
  assert.deepEqual(cost.costs, [{ id: 'ира', field: 'силы', amount: 1 }])
  setLanguage('en')
  const after = commands()
  assert.deepEqual(after, before)
  assert.equal(after.parameter.label, 'Журнал')
  assert.equal(after.parameter.hint, 'Заметка')
  assert.match(parameterError(after.parameter, -1), /at least 0/)
  assert.equal(profileName(seat), 'Отмена')
  assert.throws(() => assignKey(defaults('gm'), 'walk', 'Escape'), /reserved/)
  assert.deepEqual(table.check('gm', after.packet), cost)
  const result = table.dispatch('gm', after.packet)
  assert.ok(result.ok, result.message)
  assert.equal(result.view.entities.лев.label, 'Применить')
  assert.equal(result.view.entities.ключ.fields.owner, 'лев')
  assert.equal(result.view.entities.ира.fields.силы, 3)
  assert.ok(result.view.entities.лев.actions.some(a => a.name === 'Передать' && a.label === 'Сохранить'))
})

test('Окна Runner · перевод проверки ведущего не меняет сообщение в чате', async context => {
  const service = createRunnerService()
  context.after(() => service.close())
  const build = gameBuild()
  service.open(createSession(build), build)
  const before = service.save()
  const { roll } = await service.sendChat({ kind: 'gmRoll', formula: 'd1' })
  const input = { value: 1743, sign: '+', offset: -2, operator: '≥', threshold: 1742 }
  setLanguage('ru')
  const ru = compareRoll(input, roll)
  setLanguage('en')
  const en = compareRoll(input, roll)
  assert.equal(ru.result, 'Успех · проверка 1742 ≥ 1742')
  assert.equal(en.result, 'Success · check 1742 ≥ 1742')
  assert.equal(en.math, ru.math)
  assert.equal(en.publication, ru.publication)
  assert.equal(service.status().chat.length, 0)
  await service.sendChat(en.publication)
  assert.equal(service.status().chat[0].text, 'Проверка ведущего · успех. Бросок 1d1 → 1')
  assert.deepEqual(service.save(), before)
})
