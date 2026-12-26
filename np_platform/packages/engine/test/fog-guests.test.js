import test from 'node:test'
import assert from 'node:assert/strict'
import { guests } from '../qa/guests.js'
import { buildProject, decodeSave, encodeSave } from '../../project/index.js'
import { createSession } from '../index.js'
import { expedition } from '../qa/expedition.js'

function panelSource() {
  const source = expedition()
  const { ui, scene, entities } = source.campaign
  scene.practice = ['ira']
  const actor = source.rules.types.Техник
  actor.relations = { ...actor.relations, щиты: 'Set<Щит>' }
  entities.ira.relations.щиты = ['panel']
  entities.lev.relations.щиты = []
  ui.fields.Техник.силы.compact = false
  Object.assign(ui.actions.Метка, { panelOnly: true, hint: 'Отметить видимую цель' })
  ui.panels = { Техник: [
    { id: 'hero', label: 'Поход', rows: [{ fields: ['силы'], actions: ['Сигнал'] }] },
    { id: 'link', label: 'У щита', rows: [
      { each: 'щиты', fields: ['готовность', 'записка'], actions: ['Метка'] },
    ] },
  ] }
  source.assets.token = { name: 'pin.gif', mime: 'image/gif', data: 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==' }
  ui.entities.panel.portrait = 'token'
  return source
}

test('Два гостя TLS видят только свои клетки, доступные вкладки, портреты и журнал', async t => {
  const build = buildProject(panelSource())
  assert.deepEqual(build.scene.practice, ['ira'])
  const { gm, a, b, one, two, send: publish } = await guests(t, build)
  async function send(client, body) {
    const response = await publish(client, body)
    for (const guest of [a, b]) {
      assert.doesNotMatch(JSON.stringify(guest.status().view),
        /настил|записка|под лестницей|архив|подсказка|witnesses|explored|receipts|recomputed|assignments|motion|seed/i)
    }
    return response
  }
  function concealed() {
    const { view, portraits } = a.status()
    assert.equal(view.entities.panel, undefined)
    assert.equal(view.entities.ira?.fields.щиты, undefined)
    assert.equal(view.map.landscape.legend.X, undefined)
    assert.deepEqual(portraits, {})
    assert.doesNotMatch(JSON.stringify(view), /"panel"|тайник|У щита|token|смотритель|запаснаяСсылка/i)
  }
  assert.ok(one.view.map.fog.rows.every(row => /^0+$/.test(row)))
  assert.deepEqual(two.view.roster, [])
  concealed()
  await send(gm, { kind: 'assign', actor: 'ira', player: one.me })
  await send(gm, { kind: 'assign', actor: 'lev', player: two.me })
  const initial = a.status().view
  assert.equal(initial.entities.lev, undefined)
  assert.equal(initial.map.fog.rows[2], '2222000000000')
  assert.equal(b.status().view.map.fog.rows[2], '0000000002222')
  assert.equal(b.status().view.entities.ira, undefined)
  assert.ok(b.status().portraits.token)
  const hero = initial.entities.ira
  assert.equal(hero.fieldInfo.силы.compact, false)
  assert.equal(hero.actions.find(row => row.name === 'Метка').panelOnly, true)
  assert.equal(hero.actions.find(row => row.name === 'Метка').hint, 'Отметить видимую цель')
  assert.deepEqual(hero.panels.map(row => row.id), ['hero'])
  concealed()

  const target = { kind: 'action', actor: 'ira', action: 'Метка', args: { цель: 'panel' } }
  const go = x => ({ kind: 'route', actor: 'ira', action: 'Шаг', args: { x, y: 2 } })
  const batch = { kind: 'cells', actor: 'ira', action: 'Сигнал',
    cells: [{ x: 2, y: 2 }, { x: 11, y: 3 }, { x: 12, y: 2 }] }
  const before = gm.save()
  assert.deepEqual((await a.check(batch)).cells, [{ x: 2, y: 2, costs: [] }])
  assert.equal((await a.check(target)).code, 'RULE')
  assert.equal((await a.dispatch(target)).code, 'RULE')
  assert.equal((await a.dispatch({ kind: 'place', actor: 'ira', x: 2, y: 2 })).code, 'FORBIDDEN')
  assert.equal((await a.check(go(7))).code, 'ROUTE')
  assert.equal((await a.dispatch(go(7))).code, 'ROUTE')
  assert.deepEqual(gm.save(), before)
  const stale = { ...go(3), revision: initial.revision, requestId: 'stale' }
  const preview = await a.check(go(3))
  assert.deepEqual(preview.path, [{ x: 2, y: 2 }, { x: 3, y: 2 }])
  const cmd = { ...go(3), revision: initial.revision, requestId: 'go' }
  await send(a, cmd)
  assert.equal((await a.dispatch(stale)).code, 'STALE')
  assert.equal(a.status().view.map.fog.rows[2], '1222220000000')
  assert.deepEqual(b.status().view.journal, [])
  assert.equal(a.status().view.journal.length, 1)
  await send(gm, { kind: 'place', actor: 'panel', x: 4, y: 2 })
  const near = a.status()
  assert.ok(near.portraits.token)
  assert.deepEqual(near.view.entities.ira.panels[1].rows, [
    { item: 'panel', fields: ['готовность'], actions: ['Метка'] },
  ])
  assert.equal(near.view.entities.panel.fields.записка, undefined)
  assert.deepEqual(b.status().portraits, {})
  assert.equal((await a.check(target)).ok, true)
  await send(a, target)
  assert.equal(a.status().view.journal.at(-1).action, 'Метка')
  await send(gm, { kind: 'place', actor: 'panel', x: 11, y: 3 })
  concealed()
  assert.equal(a.status().view.journal.length, 1)
  assert.equal((await a.check(target)).code, 'RULE')
  await send(gm, { kind: 'assign', actor: 'ira', player: two.me })
  assert.ok(a.status().view.map.fog.rows.every(row => /^0+$/.test(row)))
  assert.equal(b.status().view.map.fog.rows[2], '1222220002222')
  assert.deepEqual(b.status().view.journal, [])
  assert.deepEqual(a.status().view.journal, [])
  const duplicate = await a.dispatch(cmd)
  assert.equal(duplicate.duplicate, true)
  assert.equal(duplicate.view.entities.ira, undefined)
  assert.equal((await a.check(go(2))).code, 'CONTROL')
  const persisted = decodeSave(encodeSave(build, gm.save()), build)
  const restored = createSession(build, { state: persisted })
  assert.deepEqual(restored.view(two.me).roster, [])
  assert.equal(restored.view(two.me).map.tiles[2][3], null)
  assert.deepEqual(restored.view('gm').pending.sort(), ['ira', 'lev'])
})
