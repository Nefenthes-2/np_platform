import test from 'node:test'
import assert from 'node:assert/strict'
import { example } from '../../../desktop/examples.js'
import { inspect } from '../../../desktop/inspect.js'
import { createSession } from '../../engine/index.js'
import { buildProject, decodeProject, decodeSave, encodeProject, encodeSave } from '../../project/index.js'
import { boxSelection, captureFragment } from '../fragment-selection.js'
import { editFragment } from '../map-fragment.js'

function duplicateParty(source, from, to) {
  const view = inspect(source)
  assert.deepEqual(view.errors, [])
  const start = { x: from, y: 47 }
  const box = boxSelection(source, view, null, start, { x: from, y: 48 }, ['pieces'])
  const clip = captureFragment(source, view, null, box)
  editFragment(source, view, null, clip, 'copy', { x: to, y: 47 }, { inventory: true, state: true })
}

function backpack(hero) {
  return hero.panels.find(panel => panel.id === 'gear').rows.map(row => row.item).filter(Boolean)
}

test('Рюкзак копии и защита скрытых ссылок и текста при передаче вещи напарнику', async () => {
  const source = await example('expedition')
  // Опись остаётся у отправителя и после передачи. Она проверяет смешанный
  // список ссылок независимо от правил, которые меняют содержимое рюкзака.
  const ira = source.campaign.entities.ira
  source.rules.types.Следопыт.relations.опись = 'List<Снаряжение>'
  source.rules.types.Следопыт.relations.заявка = 'Снаряжение?'
  ira.relations.опись = ['scope', 'sabre', 'scope']
  ira.relations.заявка = 'scope'
  ira.fields.заметка = 'Проверить scope перед выходом'
  ira.fields.игра = 'scope'
  duplicateParty(source, 12, 15)
  duplicateParty(source, 15, 17)

  const build = buildProject(decodeProject(encodeProject(source)))
  let table = createSession(build, { seed: 971 })
  let serial = 0
  function send(user, command, allowed = true) {
    const { sessionId, revision } = table.view(user)
    const request = { ...command, sessionId, revision, requestId: 'item-' + ++serial }
    const before = !allowed && table.save()
    if (!allowed) {
      assert.equal(table.check(user, request).ok, false)
      assert.deepEqual(table.save(), before)
    }
    const result = table.dispatch(user, request)
    assert.equal(result.ok, allowed, result.message)
    if (!allowed) assert.deepEqual(table.save(), before)
    return result.view
  }
  const assign = (actor, player) => send('gm', { kind: 'assign', actor, player })
  const use = (actor, action, item) => ({ kind: 'action', actor, action, args: { цель: item } })
  assign('ira', 'original')
  assign('ira-2', 'a')
  assign('lev-2', 'b')
  assign('ira-3', 'c')

  const a = table.view('a').entities
  const hero = a['ira-2']
  assert.deepEqual(hero.fields.вещи, ['scope-2', 'sabre-2'])
  assert.deepEqual(backpack(hero), hero.fields.вещи)
  assert.deepEqual(hero.fields.опись, ['scope-2', 'sabre-2', 'scope-2'])
  assert.equal(hero.fields.заявка, 'scope-2')
  assert.equal(hero.fields.надето, 'sabre-2')
  assert.equal(a['scope-2'].fields.хозяин, 'ira-2')
  for (const id of ['scope', 'scope-3', 'shield-2']) assert.equal(a[id], undefined)
  assert.equal(hero.fields.заметка, undefined)
  assert.equal(hero.fields.игра, undefined)
  const original = table.view('original').entities.ira
  assert.equal(original.fields.заметка, ira.fields.заметка)
  assert.equal(original.fields.игра, 'scope')
  assert.equal(table.view('gm').entities['ira-2'].fields.заметка, ira.fields.заметка)

  const equipped = send('a', use('ira-2', 'Надеть', 'scope-2'))
  assert.equal(equipped.entities['ira-2'].fields.зрение, 12)
  const sent = send('a', use('ira-2', 'Отдать', 'scope-2')).entities
  assert.deepEqual(backpack(sent['ira-2']), ['sabre-2'])
  assert.equal(sent['scope-2'], undefined)
  assert.equal(sent['ira-2'].fields.заявка, undefined)
  assert.equal(sent['ira-2'].fields.опись, undefined)
  assert.equal(table.view('gm').entities['ira-2'].fields.заявка, 'scope-2')
  send('a', use('ira-2', 'Надеть', 'scope-2'), false)
  const received = send('b', use('lev-2', 'Надеть', 'scope-2')).entities
  assert.equal(received['lev-2'].fields.зрение, 11)
  assert.deepEqual(backpack(received['lev-2']), ['shield-2', 'glass-2', 'scope-2'])
  assert.deepEqual(backpack(table.view('c').entities['ira-3']), ['scope-3', 'sabre-3'])

  const saved = encodeSave(build, table.save())
  table = createSession(build, { state: decodeSave(saved, build) })
  assert.equal(table.view('b').entities['scope-2'], undefined)
  assign('lev-2', 'b')
  const restored = table.view('b').entities
  assert.equal(restored['lev-2'].fields.надето, 'scope-2')
  assert.equal(restored['scope-2'].fields.хозяин, 'lev-2')
  const all = table.view('gm').entities
  const owners = ['scope', 'scope-2', 'scope-3'].map(id => all[id].fields.хозяин)
  assert.deepEqual(owners, ['ira', 'lev-2', 'ira-3'])
})
