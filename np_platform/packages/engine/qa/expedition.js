import { readFileSync } from 'node:fs'

// Сценарий проверки строится в памяти из штатного «Маяка».
export function expedition(width = 13, height = 7) {
  const source = JSON.parse(readFileSync(new URL('../../../examples/lighthouse.json', import.meta.url), 'utf8'))
  const { scene, entities, ui } = source.campaign
  source.description = 'Исследуйте окрестности станции'
  const { Техник: actor, Станция: area } = source.rules.types
  const grid = Array.from({ length: height }, () => Array(width).fill(1))
  entities.station.fields.настил = grid
  Object.assign(entities.ira.fields, { x: 1, y: 2 })
  Object.assign(entities.lev.fields, { x: width - 2, y: 2 })
  Object.assign(entities.panel.fields, { x: width - 2, y: 3 })
  actor.fields.обзор = { type: 'Number?', default: null }
  actor.fields.сигналы = 0
  actor.actions.Сигнал = { params: { x: 'Number', y: 'Number' }, do: ['self.сигналы += 1'] }
  actor.actions.Метка = { params: { цель: 'Объект' }, do: ['self.сигналы += 1'] }
  ui.actions.Сигнал = { input: { kind: 'cell', x: 'x', y: 'y' } }
  ui.actions.Метка = { input: { kind: 'entity', param: 'цель' } }
  // Открытые дополнительные ссылки проверяют, что фильтр работает и
  // при добровольной публикации автором обычного поля или связи.
  ui.fields.Станция.настил.visibility = 'public'
  ui.fields.Станция.объекты.visibility = 'public'
  area.relations.смотритель = 'Щит'
  entities.station.relations.смотритель = 'panel'
  area.fields.архив = { type: 'List<List<Number>>', calc: 'self.настил' }
  area.fields.подсказка = { type: 'String', calc: 'self.смотритель.записка' }
  area.fields.копия = { type: 'String', calc: 'self.подсказка' }
  area.fields.координата = { type: 'Number', calc: 'self.смотритель.x' }
  area.fields.запаснаяСсылка = { type: 'List<String>', default: ['panel'] }
  scene.mode = 'Travel'
  scene.map.fog = { radius: 2, field: 'обзор' }
  scene.map.landscape = {
    legend: {
      g: { kind: 'grass', label: 'Трава', color: '#67AF42' },
      t: { kind: 'forest', label: 'Густой лес', opaque: true },
      X: { kind: 'ruins', label: 'Скрытый тайник' },
      w: { kind: 'water', label: 'Ручей', opaque: false },
    },
    rows: grid.map((_, y) => y === 3 ? 'g'.repeat(width - 2) + 'Xg' : 'g'.repeat(width)),
  }
  return source
}

export function squad({ radius = 64, path = false } = {}) {
  const source = expedition(128, 96)
  const { entities, scene } = source.campaign
  for (let n = 0; n < 10; n++) {
    const id = 'scout' + n
    const scout = structuredClone(entities.ira)
    Object.assign(scout.fields, path ? { x: 6 + n * 13, y: 5 } : { x: 59 + n, y: 48 })
    entities[id] = scout
    scene.participants.push(id)
    scene.map.pieces.push(id)
    entities.station.relations.объекты.push(id)
  }
  const station = entities.station.fields
  station.настил = station.настил.map((row, y) => row.map((_, x) => path && y <= 4 ? 1 : 1 + (x + y) % 3))
  scene.map.fog.radius = radius
  if (path) {
    scene.map.landscape.rows = scene.map.landscape.rows.map((row, y) =>
      y < 8 ? row : [...row].map((c, x) => (x + 3 * y) % 19 === 0 ? 't' : c).join(''))
  }
  return source
}
