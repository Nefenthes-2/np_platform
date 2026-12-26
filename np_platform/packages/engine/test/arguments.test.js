import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildProject, decodeSave, encodeSave } from '../../project/index.js'
import { createSession, transferState } from '../index.js'
import { expedition } from '../qa/expedition.js'
import { table } from '../qa/table.js'

const act = (action, args) => ({ kind: 'action', actor: 'ira', action, args })
const assign = { kind: 'assign', actor: 'ira', player: 'a' }

test('Подпись «Сокол» в сохранении не становится ссылкой при добавлении одноимённого объекта', () => {
  const source = JSON.parse(readFileSync(new URL('../../../examples/parcel.json', import.meta.url), 'utf8'))
  const t = table(source)
  const sign = act('Подпись', { имя: 'Сокол' })
  t.send(sign)
  const saved = decodeSave(encodeSave(t.build, t.save()), t.build)
  source.campaign.entities.Сокол = structuredClone(t.build.script.entities.postman)
  const next = buildProject(source)
  const { state } = transferState(t.build, next, saved)
  const game = createSession(next, { state })
  assert.deepEqual(game.save().journal, saved.journal)
  assert.equal(game.view('gm').entities.ira.fields.позывной, 'Сокол')

  const current = table(source)
  current.send(sign)
  const old = current.save()
  assert.deepEqual(old.journal[0].refs, ['ira'])
  // Старая версия включала совпадающий ID, если он уже был в сборке.
  old.journal[0].refs.push('Сокол')
  assert.deepEqual(createSession(next, { state: old }).save().journal, old.journal)
})

test('У гостя текст может совпасть с отсутствующей фигурой. Цели и вложенные ссылки всё ещё проверяются', () => {
  const source = expedition()
  delete source.campaign.scene.map.fog
  source.campaign.scene.map.presence = { panel: 'свет' }
  source.rules.types.Техник.actions.Отправить = {
    params: { имя: 'String', кому: 'Объект', группа: 'List<Объект>' }, do: ['self.сигналы += 1'],
  }
  const t = table(source)
  t.send(assign)
  const send = (имя, кому, группа) => act('Отправить', { имя, кому, группа })
  const ok = send('panel', 'lev', ['lev'])
  assert.deepEqual(t.check(ok), { ok: true, costs: [] })
  assert.deepEqual(t.check(ok), t.check(send('unknown', 'lev', ['lev'])))
  for (const bad of [send('текст', 'panel', []), send('текст', 'lev', ['panel'])]) {
    assert.equal(t.check(bad).code, 'RULE')
    assert.equal(t.deny(bad, 'a').code, 'RULE')
  }
  const view = t.send(ok, 'a')
  assert.equal(view.entities.panel, undefined)
  assert.equal(view.journal.at(-1).action, 'Отправить')
  assert.deepEqual(t.save().journal.at(-1).refs, ['ira', 'lev'])
  t.reopen()
  const forged = t.save()
  forged.journal.at(-1).refs = ['ira']
  assert.throws(() => t.session.restore(forged), { code: 'STATE' })
  t.send({ kind: 'hide', actor: 'lev', hidden: true })
  assert.deepEqual(t.view().journal, [])
})

test('Унаследованный строковый параметр распознаётся, списки и временные действия проверяются строго', () => {
  const source = expedition()
  delete source.campaign.scene.map.fog
  source.campaign.scene.hidden = ['panel']
  const { Объект, Техник, Ключ } = source.rules.types
  const label = { params: { имя: 'String?' }, do: ["log('подпись')"] }
  Объект.actions = { Надпись: label }
  Техник.actions.Список = { ...label, params: { имена: 'List<String>' } }
  Ключ.grants.Печать = label
  Техник.statuses = { Мастер: { grants: { Штамп: label } } }
  const t = table(source)
  t.send(assign)
  t.send({ kind: 'apply', actor: 'ira', status: 'Мастер' })
  const args = { имя: 'panel' }
  t.send(act('Надпись', args), 'a')
  assert.deepEqual(t.save().journal.at(-1).refs, ['ira'])
  for (const cmd of [act('Список', { имена: ['panel'] }), act('Печать', args), act('Штамп', args)])
    assert.equal(t.deny(cmd, 'a').code, 'RULE')
  t.send(act('Печать', { имя: 'lev' }), 'a')
  assert.deepEqual(t.save().journal.at(-1).refs, ['ira', 'key', 'lev'])
  t.send({ kind: 'set', actor: 'key', field: 'owner', value: 'lev' })
  t.reopen()
})
