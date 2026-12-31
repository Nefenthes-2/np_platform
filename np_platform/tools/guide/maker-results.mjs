// Finished projects for three exercises. Only these bundled sources and art
// are eligible. The guide builder never reads a learner's files or test saves.
import { example } from '../../desktop/examples.js'
import { encodeProject } from '../../packages/project/index.js'

export const makerResults = [
  { id: 'rada', name: 'rada.npprj', step: 'mk51-save', profile: 'gestures' },
  { id: 'mist', name: 'mist-layer.npprj', step: 'zl51-finish', profile: 'zones' },
  { id: 'decks', name: 'two-decks.npprj', step: 'pg51-play', profile: 'graph' },
]

const portraits = new URL('../../web/portraits/', import.meta.url)
const image = (name, data) => ({ name, mime: 'image/png', data: data.toString('base64') })

function placeCopy({ rules, campaign: { entities, ui, scene } }, version) {
  // Keep the ID printed in the source lesson when collecting older books.
  const key = /^0\.9\.(51|60)(?:-|$)/.test(version) ? 'entity_0' : 'ira-2'
  rules.types.NPBlank_field_0 = { fields: { x: { type: 'Number' }, y: { type: 'Number' } } }
  entities.empty_0 = { type: 'NPBlank_field_0', fields: { x: 4, y: 3 } }
  ui.entities.empty_0 = { label: 'empty_0' }
  const copy = entities[key] = structuredClone(entities.ira)
  Object.assign(copy.fields, { x: 1, y: 5, дальность: 7 })
  copy.relations.товарищи = copy.relations.товарищи.map(id => id === 'ira' ? key : id)
  ui.entities[key] = { ...ui.entities.ira, label: 'Рада' }
  scene.map.pieces.push('empty_0', key)
}

function paintMist({ rules, campaign: { scene } }) {
  rules.types.Техник.triggers.вдох = {
    event: 'вдох', when: 'inZone("fog")', do: ["self.силы -= zoneValue('сила', 0)"],
  }
  scene.zones = [
    { id: 'fog', label: 'Туман', cells: [{ x: 0, y: 0 }],
      logic: { events: { enter: 'вдох' }, properties: { сила: 1 } } },
    { id: 'floor_1', label: 'Покрытие', cells: [{ x: 0, y: 0 }, { x: 1, y: 0 }],
      visual: { color: '#75abdf', opacity: .45 } },
  ]
}

function addDeck({ rules, campaign: { entities, scene } }) {
  rules.types.Переходы = { fields: { место: { type: 'String' } } }
  entities.переходы = { type: 'Переходы', fields: { место: 'deck' } }
  scene.hidden = ['переходы']
  scene.zones = [{ id: 'zone_1', label: 'Люк', cells: [{ x: 1, y: 1 }],
    logic: { portal: true }, visual: { color: '#42af9b', opacity: .5 } }]
  const upper = {
    label: 'Верхняя палуба',
    map: { x: 'x', y: 'y', pieces: ['ira', 'lev'], terrain: Array.from({ length: 3 }, () => Array(5).fill(1)) },
    zones: [{ id: 'portal_1', label: 'Портал', cells: [{ x: 2, y: 1 }],
      logic: { portal: true }, visual: { color: '#9472cb', opacity: .65 } }],
  }
  scene.atlas = { id: 'переходы', field: 'место', home: 'deck', boards: { map_2: upper } }
  scene.portals = [{
    id: 'link_1', label: 'Подъём',
    from: { board: 'deck', zone: 'zone_1', spawn: { x: 1, y: 1 } },
    to: { board: 'map_2', zone: 'portal_1', spawn: { x: 3, y: 0 } },
    twoWay: false, when: { id: 'panel', field: 'свет', equals: false },
  }]
  scene.boardLayout = { map_2: { x: 300, y: 0, region: 'Север', floor: '2', location: 'Башня' } }
}

export async function makerResult(id, version) {
  const result = makerResults.find(item => item.id === id)
  if (!result) throw new Error('Unknown Maker lesson')
  const project = await example(id === 'rada' ? 'outpost' : 'lighthouse', image, portraits)
  const apply = { rada: placeCopy, mist: paintMist, decks: addDeck }
  apply[id](project, version)
  return { name: result.name, bytes: encodeProject(project) }
}
