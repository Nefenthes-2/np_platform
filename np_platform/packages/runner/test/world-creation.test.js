import assert from 'node:assert/strict'
import test from 'node:test'
import { openRules } from '../../../desktop/open-rules.js'
import { gameController } from '../../../desktop/game.js'
import { sourceRows } from '../ui/palette-catalog.js'
import { filterObjects } from '../ui/world-tools.js'
import { matchesSource, searchTerms } from '../ui/widgets.js'
import { objectEdit } from '../ui/workshop-model.js'

test('Runner · поиск в каталоге не принимает возможных адресатов за назначенную связь', () => {
  const sources = ['guardian', 'stranger'].map((value, i) => ({
    id: 'template:stock' + i, label: 'Длинное имя образца', kind: 'template', type: 'Stock',
    fields: [{ name: 'keeper', label: 'Хранитель', value, options: [{ id: 'guardian' }, { id: 'stranger' }] }],
  }))
  const rows = sourceRows(sources, [], [], '   stock    ХРАНИТЕЛЬ   guardian  ', 'templates')
  assert.deepEqual(rows.map(row => row.source), [sources[0]])
  assert.equal(matchesSource(searchTerms('keeper stranger'), sources[0]), false)
  assert.equal(matchesSource(searchTerms('stranger keeper'), sources[1]), true)
  assert.equal(matchesSource(searchTerms('missing'), { fields: [ { name: 'empty' } ] }), false)
})

test('Runner · ошибка в своих полях указывает на строку черновика и конкретный ввод', () => {
  const values = { label: 'Кладовая', custom: Array.from({ length: 10 }, (_, i) =>
    ({ name: 'поле_' + i, type: 'Number', raw: String(i) })) }
  const read = () => objectEdit({}, values)
  values.custom[9].name = 'поле_0'
  assert.throws(read, { workshopCustom: 9, workshopControl: 'custom-name' })
  values.custom[9].name = 'поле_9'
  values.custom[0].raw = ''
  assert.throws(read, { workshopCustom: 0, workshopControl: 'custom-value' })
  values.custom[0].raw = '12.5'
  assert.deepEqual(read().custom[0], { name: 'поле_0', type: 'Number', value: 12.5 })
})

for (const grid of ['square', 'hex']) test('Runner · размещение объекта со связью и поиск на ' + grid, async () => {
  const project = openRules({ grid, width: 10, height: 7 })
  project.rules.types.Parcel = { fields: { x: 0, y: 0, amount: 0, name: '' }, relations: { owner: 'Character' } }
  project.campaign.entities.a = { type: 'Character' }
  project.campaign.entities.b = { type: 'Character' }
  project.campaign.ui.fields.Parcel = { amount: { label: 'Количество' } }
  const game = gameController()
  try {
    game.play(project, { seed: 1 })
    const { sessionId } = game.table.status().view
    const { sources, stamp, map } = await game.exchange('workshop.list', {}, sessionId)
    const source = sources.find(item => item.id === 'type:Parcel')
    assert.ok(source.canPlace)
    const position = { x: 7, y: 2 }
    const incomplete = { kind: 'create', source: source.id, position }
    await assert.rejects(async () => game.exchange('workshop.preview', { stamp, edit: incomplete }, sessionId), /owner/)
    const values = { label: 'Кладовая', position, fields: new Map([['amount', '1024'], ['name', 'Запас']]) }
    assert.throws(() => objectEdit({ source, map }, values), { workshopField: 'owner' })
    values.fields.set('owner', 'b')
    const edit = objectEdit({ source, map }, values)
    const { token } = await game.exchange('workshop.preview', { stamp, edit }, sessionId)
    const { id } = await game.exchange('workshop.apply', { token }, sessionId)
    const { view } = game.table.status()
    const rows = filterObjects(view, 'Количество 1024 запас', 'map')
    assert.deepEqual(rows.map(item => item.id), [id])
    assert.equal(rows[0].fields.owner, 'b')
    assert.deepEqual(rows[0].position, position)
    assert.deepEqual(filterObjects({ ...view, role: 'player' }, '1024', 'all'), [])
  } finally { game.close() }
})
