import { requireThat } from './protocol.js'

// Ручная видимость принадлежит доске партии. В снимок попадают только
// команды из закрытого журнала. Даже при загрузке неизвестной старой
// геометрии динамического настила не выделяем массив по входным x и y.
const modes = { auto: '0', hide: '1', show: '2' }

// Ручной штрих старше правил видимости. «Авто» снимает этот штрих,
// после чего снова действуют слои и обычный обзор. В палитре ГМа
// показываем только ручные отметки, в обзоре — уже общий результат.
export function manualMask(map) {
  return map.layers ? map.manual : map.visibility
}

export function withLayerMask(map, manual) {
  const base = map.layers?.mask
  if (!map.layers) return { ...map, visibility: manual }
  if (!manual || !base) return { ...map, manual, visibility: manual ?? base }
  const rows = new Map(base.rows)
  let hidden = base.hidden
  for (const [y, values] of manual.rows) {
    const row = new Map(rows.get(y))
    for (const [x, code] of values) {
      hidden += Number(code === '1') - Number(row.get(x) === '1')
      row.set(x, code)
    }
    rows.set(y, row)
  }
  return { ...map, manual, visibility: { rows, hidden } }
}

export function paintVisibility(map, { cells, visibility }) {
  requireThat(typeof visibility === 'string' && Object.hasOwn(modes, visibility),
    'PAINT', 'Выберите «Скрыть», «Раскрыть» или «Авто»')
  const value = modes[visibility]
  const last = manualMask(map)
  const rows = new Map(last?.rows)
  let hidden = last?.hidden ?? 0
  let changed = false
  for (const { x, y } of cells) {
    let row = rows.get(y)
    const old = row?.get(x) ?? '0'
    if (old === value) continue
    if (row === last?.rows.get(y)) {
      row = new Map(row)
      rows.set(y, row)
    }
    if (value === '0') row.delete(x)
    else row.set(x, value)
    hidden += Number(value === '1') - Number(old === '1')
    changed = true
  }
  if (!changed) return map
  for (const [y, row] of rows) if (!row.size) rows.delete(y)
  return withLayerMask(map, rows.size ? { rows, hidden } : undefined)
}

export function visibilityRows(map, { width, tiles }) {
  const visibility = manualMask(map)
  const result = Array(tiles.length).fill('0'.repeat(width))
  for (const [y, values] of visibility.rows) {
    const row = [...result[y]]
    for (const [x, code] of values) row[x] = code
    result[y] = row.join('')
  }
  return result
}

export function validateVisibility(map, width, height) {
  if (!map.visibility) return
  for (const [y, row] of map.visibility.rows) {
    requireThat(y < height && [...row.keys()].every(x => x < width),
      'MAP', 'Верните видимость «Авто» за новыми границами карты')
  }
}

export function concealed(map, x, y) {
  return map.visibility?.rows.get(y)?.get(x) === '1'
}
