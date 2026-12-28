import { neighbors } from './grid.js'
import { lineOfSight, sightGrid } from './vision.js'

function choose(rows, random, weight = row => row.weight) {
  let total = 0
  for (const row of rows) total += weight(row)
  if (!total) return
  let ticket = random(total)
  for (const row of rows) {
    ticket -= weight(row)
    if (ticket < 0) return row
  }
}

function zones({ cells, width, height, start, distance }) {
  for (const c of cells) {
    c.sector = Math.floor(c.y * 5 / height) * 5 + Math.floor(c.x * 5 / width)
    const dx = Math.abs(c.x * 2 - width + 1), dy = Math.abs(c.y * 2 - height + 1)
    c.preferred = {
      start: distance(c, start) * 3 <= width,
      far: c.x * 3 >= 2 * width,
      center: dx * 2 <= width && dy * 2 <= height,
      edge: dx * 3 >= 2 * width || dy * 3 >= 2 * height,
    }
  }
}

function affinity(rule, cell) {
  return (rule.heat?.[cell.sector] ?? 100) * (cell.preferred[rule.zone] ? 8 : 1)
}

function sameArea(list, comparePreference = false) {
  for (const { rule } of list) {
    const first = list[0].rule
    if (comparePreference && rule.zone !== first.zone) return false
    for (let s = 0; s < 25; s++) {
      const a = rule.heat?.[s] ?? 100, b = first.heat?.[s] ?? 100
      if (comparePreference ? a !== b : (a === 0) !== (b === 0)) return false
    }
  }
  return true
}

// При наложении кистей нельзя отдать последнюю клетку узкого сектора
// строке, которой подойдёт весь мир. Проверяем вместимость 25 секторов
// сразу для точек, обязательных объектов и оставшихся свободных мест.
// В графе нет отдельных клеток карты. Единица потока означает одну позицию.
function fits(rows, free, sites, objects) {
  if (sites + objects === 0) return true
  const source = 0, site = 1, extra = 2, first = 3 + rows.length, end = first + 25
  const graph = Array.from({ length: end + 1 }, () => [])
  const capacity = graph.map(() => new Int16Array(graph.length))
  function link(a, b, count) {
    if (!count) return
    graph[a].push(b)
    graph[b].push(a)
    capacity[a][b] = count
  }
  let minimum = 0
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i], id = 3 + i
    if (!row.left) continue
    minimum += row.required
    link(source, id, row.required)
    link(row.site ? site : extra, id, row.left - row.required)
    for (let j = 0; j < 25; j++) {
      if (free[j] && row.rule.heat?.[j] !== 0) link(id, first + j, row.left)
    }
  }
  link(source, site, sites)
  link(source, extra, objects - minimum)
  for (let j = 0; j < 25; j++) link(first + j, end, free[j])
  const seen = new Uint8Array(graph.length)
  function reserve(a) {
    if (a === end) return true
    seen[a] = 1
    for (const b of graph[a]) {
      if (capacity[a][b] && !seen[b] && reserve(b)) {
        capacity[a][b]--
        capacity[b][a]++
        return true
      }
    }
    return false
  }
  for (let i = 0; i < sites + objects; i++) {
    seen.fill(0)
    if (!reserve(source)) return false
  }
  return true
}

// Если убрать одну клетку из связной области, достаточно проверить связь
// её свободных соседей. Обычно они встречаются за несколько шагов.
export function passageCheck(exits, blocked) {
  const queue = [], seen = new Uint32Array(exits.length)
  let stamp = 0
  return cell => {
    const around = exits[cell.id].filter(c => !blocked[c.id])
    if (around.length < 2) return around.length === 1
    stamp++
    queue.length = 1
    queue[0] = around[0]
    seen[around[0].id] = stamp
    for (let i = 0; i < queue.length; i++) {
      for (const next of exits[queue[i].id]) {
        if (next === cell || blocked[next.id] || seen[next.id] === stamp) continue
        queue.push(next)
        seen[next.id] = stamp
      }
      if (around.every(c => seen[c.id] === stamp)) return true
    }
    return false
  }
}

// Во внутренней части выделенного участка нельзя подойти к предмету
// снаружи. Даже в лучшем случае одна свободная клетка покроет только
// себя и своих соседей. Этого ограничения достаточно для раннего отказа
// при попытке заставить весь сектор.
function roomForApproaches(available, actors, exits, objects) {
  const allowed = Array.from({ length: 25 }, (_, s) => actors.some(row => row.rule.heat?.[s] !== 0))
  const candidates = new Set(available.filter(c => allowed[c.sector]))
  let inside = 0, cover = 1
  for (const cell of candidates) {
    const near = exits[cell.id]
    if (near.every(c => candidates.has(c))) inside++
    cover = Math.max(cover, near.length + 1)
  }
  return (candidates.size - objects) * cover >= inside
}

function place(map, starts, template, random, exits, retries) {
  const floor = map.cells.filter(c => c.reached)
  const taken = new Uint8Array(map.cells.length), blocked = new Uint8Array(map.cells.length)
  for (const { x, y } of starts) taken[map.rows[y][x].id] = 1
  const available = floor.filter(c => !taken[c.id])
  const free = new Int16Array(25)
  for (const c of available) free[c.sector]++
  function entries(rules, site) {
    return rules.map((rule, index) => ({
      rule, index, site, required: site ? 0 : rule.min, left: site ? 1 : rule.max,
    })).filter(r => r.left && r.rule.weight)
  }
  const landmarks = template.siteCount ? entries(template.sites, true) : []
  const actors = template.entityCount ? entries(template.entities, false) : []
  const rows = [...landmarks, ...actors]
  const constrained = rows.some(r => r.rule.heat?.includes(0))
  // Когда маски одинаковы, от выбора конкретного сектора общая
  // вместимость меняется ровно на одно место у всех строк сразу.
  const competing = constrained && !sameArea(rows)
  let sites = template.siteCount, objects = template.entityCount
  if (sites + objects > available.length || (constrained && !fits(rows, free, sites, objects))) return
  if (objects && constrained && !roomForApproaches(available, actors, exits, objects)) return
  const spots = [], spawns = [], connected = passageCheck(exits, blocked)
  const required = actors.flatMap(row => Array(row.required).fill(row))
  const search = retries > 0
  const interchangeable = search && sameArea(actors, true)

  function accessible(cell) {
    // Потерять последний подход могут только соседние объекты. Подбор
    // предметов для открытия прохода не требуется.
    for (const other of exits[cell.id]) {
      if (blocked[other.id] && !exits[other.id].some(c => c !== cell && !blocked[c.id])) return false
    }
    return connected(cell)
  }

  function* locations(row, ordered, unusable) {
    const checked = new Set()
    // При возврате предметы с одинаковыми условиями достаточно обходить
    // в порядке номеров клеток. Не перебираем заново их перестановки.
    const last = spawns.at(-1)
    const after = ordered && last && (interchangeable || last.row === row) ? last.cell.id : -1
    const choices = available.filter(c => c.id > after && !taken[c.id] &&
      row.rule.heat?.[c.sector] !== 0 && !unusable?.has(c))
    const reserve = interchangeable ? objects : row.required
    if (ordered && reserve) choices.splice(-reserve)
    while (choices.length) {
      const cell = choose(choices, random, c => affinity(row.rule, c))
      const sector = cell.sector
      if (competing && !checked.has(sector) && free[sector] <= sites + objects) {
        free[sector]--
        const possible = fits(rows, free, sites, objects)
        free[sector]++
        if (!possible) {
          for (let i = choices.length - 1; i >= 0; i--)
            if (choices[i].sector === sector) choices.splice(i, 1)
          continue
        }
        checked.add(sector)
      }
      if (row.site || accessible(cell)) yield cell
      else unusable?.add(cell)
      choices.splice(choices.indexOf(cell), 1)
    }
  }

  // Точка не преграждает проход и может стоять даже в единственной
  // двери. Сначала найдём тупики и широкие места для объектов.
  function add() {
    if (!objects && !sites) return true
    const mandatory = required[spawns.length]
    const pool = mandatory ? [mandatory] : objects ? actors : landmarks
    const candidates = pool.filter(r => r.left)
    const unusable = objects && candidates.length > 1 ? new Set() : null
    while (candidates.length) {
      const row = choose(candidates, random, r => r.rule.weight)
      row.left--
      if (mandatory) row.required--
      if (row.site) sites--
      else objects--
      const ordered = !row.site && (interchangeable || (search && !!mandatory))
      for (const cell of locations(row, ordered, unusable)) {
        taken[cell.id] = 1
        free[cell.sector]--
        const placed = row.site ? spots : spawns
        if (!row.site) blocked[cell.id] = 1
        placed.push({ cell, row })
        if (add()) return true
        if (retries <= 0) return false
        retries--
        placed.pop()
        blocked[cell.id] = taken[cell.id] = 0
        free[cell.sector]++
      }
      if (row.site) sites++
      else objects++
      if (mandatory) row.required++
      row.left++
      if (interchangeable && !row.site) return false
      candidates.splice(candidates.indexOf(row), 1)
    }
    return false
  }
  if (add()) return { spots: spots.sort((a, b) => a.row.index - b.row.index), spawns }
}

function tileStyle({ label, kind, color, opaque, badge }) {
  return { label, kind, color, ...(opaque !== undefined && { opaque }), ...(badge && { badge }) }
}

function paint(map, template, materials, colors) {
  const styles = {}
  const palette = template.palette.map((rule, i) => ({ rule, code: String.fromCharCode(65 + i) }))
  const floors = palette.filter(p => p.rule.cost > 0), walls = palette.filter(p => !p.rule.cost)
  const terrain = map.rows.map(row => row.map(c => {
    const chosen = choose(c.reached ? floors : walls, colors, p => p.rule.weight * affinity(p.rule, c))
    const [cost, kind, color, label, opaque] = materials[c.code]
    const tile = chosen?.rule ?? { cost, kind, color, label, opaque }
    if (chosen) c.code = chosen.code
    styles[c.code] ??= tileStyle(tile)
    return tile.cost
  }))
  return { terrain, styles }
}

const codes = map => map.rows.map(row => row.map(c => c.code).join(''))

// На тесном поле допускаем диагональ только при прямой видимости. На
// проходимом полу тоже бывает непрозрачный рельеф, учитываем палитру.
function visibleSteps(map, terrain, styles) {
  const sight = sightGrid({ grid: map.grid, tiles: terrain, landscape: { rows: codes(map), legend: styles } })
  return map.cells.map(c => neighbors(map, c)
    .filter(p => terrain[p.y]?.[p.x] && lineOfSight(sight, c, p))
    .map(p => map.rows[p.y][p.x]))
}

export function fillTemplate(map, party, count, template, materials, stream) {
  zones(map)
  const { terrain, styles } = paint(map, template, materials, stream('colors'))
  const starts = party.slice(0, count), positions = stream('positions')
  // Сначала бережём всю поляну, чтобы смена числа игроков не перестраивала
  // карту. При тесной кисти оставляем только действительно занятые места.
  let result, exits = map.cells.map(c => c.near.filter(n => n.reached))
  for (let attempt = 0; attempt < 4 && !result; attempt++) {
    // Радиус 1 на квадратах охватывает только соседей по стороне.
    if (attempt === 2 && map.grid === 'square' && (!template.fog || template.radius > 1))
      exits = visibleSteps(map, terrain, styles)
    // В последней пробе разрешаем ограниченный возврат на предыдущие
    // клетки. Особенно важен для тесной кисти возле старта или края.
    result = place(map, attempt === 0 ? party : starts, template, positions, exits, attempt === 3 ? 512 : 0)
  }
  if (!result) throw new RangeError('Не удалось разместить все точки и объекты с видимыми проходами. Расширьте выделенные сектора, уменьшите количество или выберите карту побольше.')

  const legend = {}
  result.spots.forEach(({ cell, row }, i) => {
    const style = styles[cell.code]
    cell.code = String(i + 1)
    legend[cell.code] = {
      ...style, label: row.rule.label, badge: '№' + cell.code,
      color: ['#e1ab36', '#ba5842', '#19867a'][i % 3],
    }
  })
  for (const cell of map.cells) legend[cell.code] ??= styles[cell.code]
  const landscape = { rows: codes(map), legend }
  const sites = result.spots.map(({ cell: { x, y }, row: { rule } }) =>
    ({ x, y, label: rule.label, secret: rule.secret ?? '' }))
  const spawns = result.spawns.map(({ cell: { x, y }, row: { index } }) => ({ x, y, index }))
  const background = choose(template.backgrounds, stream('background'))?.asset
  return { terrain, landscape, starts, sites, title: template.name, ...(background && { background }), spawns }
}
