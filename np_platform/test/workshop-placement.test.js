import test from 'node:test'
import assert from 'node:assert/strict'
import { gameController } from '../desktop/game.js'
import { blankProject } from '../packages/project/index.js'
import { openRules } from '../desktop/open-rules.js'

function setup(t, source) {
  const gm = gameController()
  t.after(() => gm.close())
  gm.play(source)
  const status = () => gm.table.status()
  const send = (op, payload = {}) => gm.exchange('workshop.' + op, payload, status().view.sessionId)
  const list = () => send('list')
  const preview = async edit => send('preview', { stamp: (await list()).stamp, edit })
  const post = async edit => {
    const plan = await preview(edit)
    assert.equal((await send('apply', { token: plan.token })).ok, true)
    return plan.id
  }
  return { gm, status, post, list, preview }
}

for (const grid of ['hex','square']) {
  test(grid + ' · ПКМ размещает пустой объект на клетке, свойство и позиция сохраняются', async t => {
    const { gm, status, post, list, preview } = setup(t, blankProject(undefined, { width: 10, height: 8, grid }))
    const position = { x: 4, y: 1 }
    const empty = { kind: 'create', source: null, position }
    const bytes = gm.download()
    await assert.rejects(preview({ ...empty, position: { x: -1, y: 3 } }), /клетку/i)
    await assert.rejects(preview({ ...empty, custom: [{ name: 'x', type: 'Number', value: 9 }] }), /Координаты/)
    assert.deepEqual(gm.download(), bytes)
    const id = await post(empty)
    assert.equal(id, 'empty_0')
    assert.deepEqual(status().view.entities[id].position, position)
    assert.equal(status().view.entities[id].label, id)
    assert.equal((await list()).entities[0].custom, undefined)
    await post({ ...empty, id, kind: 'convert', custom: [{ name: 'сила', type: 'Number', value: 7 }] })
    const restored = gameController()
    t.after(() => restored.close())
    restored.recover(gm.project(), gm.download())
    const entity = restored.table.status().view.entities[id]
    assert.equal(entity.fields.сила, 7)
    assert.deepEqual(entity.position, position)
  })
}

test('ПКМ · герой с действиями попадает в состав, пассивный объект остаётся на карте', async t => {
  const { status, post, list } = setup(t, openRules())
  const { sources } = await list()
  const place = async (id, x) => {
    const source = sources.find(s => s.id === 'template:' + id)
    return post({ kind: 'create', source: source.id, position: { x, y: 2 }, participant: !!source.playable })
  }
  const hero = await place('fighter', 1)
  const target = await place('object', 2)
  assert.deepEqual(status().view.turns.participants, [hero])
  assert.equal(status().view.entities[target].position.x, 2)
})
