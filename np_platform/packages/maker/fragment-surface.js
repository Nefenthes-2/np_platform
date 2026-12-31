import { check, copy, entries, group, inCampaign, own, same, set } from './model.js'
import { ensureLandscape, nextCode } from './landscape.js'
import { numberLayer } from './numbers.js'
import { writeTerrain } from './board.js'
import { word } from './map-words.js'

function shiftPrices(local, inspection, clip, target, clear, before) {
  const { cells, prices, layers } = clip
  const walls = layers.has('walls'), pricesOn = layers.has('prices')
  if (!walls && !pricesOn) return before
  const next = before.slice()
  function apply({ x, y }, cost) {
    if (next[y][x] === cost) return
    if (next[y] === before[y]) next[y] = before[y].slice()
    next[y][x] = cost
  }
  const enabled = value => value === 0 ? walls : pricesOn
  if (clear) cells.forEach((point, i) => { if (enabled(prices[i])) apply(point, 1) })
  target.forEach((point, i) => {
    if (enabled(prices[i]) && (walls || next[point.y][point.x] !== 0)) apply(point, prices[i])
  })
  if (!same(next, before)) writeTerrain(local, next, inspection)
  return next
}

function paletteWriter(landscape) {
  const { rows, legend } = landscape
  const changed = new Map(), codes = new Map()
  function put({ x, y }, code) {
    if (!changed.has(y)) changed.set(y, rows[y].split(''))
    changed.get(y)[x] = code
  }
  // Match by definition. A source code may mean something else on this board.
  function find(material, preferred) {
    const key = JSON.stringify(material)
    if (codes.has(key)) return codes.get(key)
    let code = same(legend[preferred], material) ? preferred :
      entries(legend).find(([, v]) => same(v, material))?.[0]
    if (!code) {
      code = preferred && !own(legend, preferred) ? preferred : nextCode(legend)
      check(code, word('Нет свободного кода покрытия. Объедините ненужные покрытия.',
        'No free terrain code. Merge unused materials.'))
      set(legend, code, copy(material))
    }
    codes.set(key, code)
    return code
  }
  return { put, find, finish() { for (const [y, row] of changed) rows[y] = row.join('') } }
}

function shiftMaterials(map, before, clip, target, clear) {
  if (!clip.palette) return
  const land = clip.layers.has('landscape'), sight = clip.layers.has('sight')
  const board = ensureLandscape(map, before)
  const { codes, legend } = clip.palette
  const empty = ['floor', 'grass', 'road'].map(kind => entries(board.legend)
    .find(([, item]) => item.kind === kind && !item.opaque)?.[1]).find(Boolean)
    ?? { label: word('Пол', 'Floor'), kind: 'floor' }
  const index = paletteWriter(board)
  function write(point, incoming, preferred) {
    const code = board.rows[point.y][point.x]
    const current = board.legend[code]
    const source = land ? incoming : current
    const opaque = (sight ? incoming : current).opaque
    const material = { ...source }
    if (opaque === undefined) delete material.opaque
    else material.opaque = opaque
    index.put(point, index.find(material, land ? preferred : code))
  }
  if (clear) for (const cell of clip.cells) write(cell, empty)
  target.forEach((point, i) => write(point, legend[codes[i]], codes[i]))
  index.finish()
}

function shiftNumbers(source, inspection, key, clip, target, clear) {
  for (const { field, values } of clip.numbers) {
    const layer = numberLayer(source, inspection, key, field)
    check(layer.ready, word('Проверьте числовой слой', 'Check the number layer') + ' · ' + field)
    const rows = copy(layer.values)
    if (clear) for (const { x, y } of clip.cells) rows[y][x] = 0
    target.forEach(({ x, y }, i) => { rows[y][x] = values[i] })
    if (!same(rows, layer.values)) set(group(inCampaign(source, layer.id), 'fields'), field, rows)
  }
}

export function changeSurface(source, inspection, key, local, clip, target, clear, before) {
  shiftNumbers(source, inspection, key, clip, target, clear)
  shiftMaterials(local.campaign.scene.map, before, clip, target, clear)
  return shiftPrices(local, inspection, clip, target, clear, before)
}
