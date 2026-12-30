// The adventure is a self-contained project. To update its terrain and
// scenery from this drawing, run node tools/farhex.mjs --write.
import { readFile, writeFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { hexDistance, neighbors } from '../packages/engine/grid.js'
import { buildProject } from '../packages/project/index.js'

const width = 128, height = 96
const hex = { grid: 'hex' }
const at = (x, y) => ({ x, y })
const inside = ({ x, y }) => x >= 0 && x < width && y >= 0 && y < height
const east = ({ x, y }) => x + (y & 1) * 0.5
const { sin, cos, abs, hypot } = Math

// Ordinary costs and the artwork share a code only during authoring. In play
// both the pathfinder and the walking rule read exactly the same price grid.
const palette = {
  w: ['Солёное море', 'water', '#183e5f', 0, false],
  l: ['Глубокая лагуна', 'water', '#1b627a', 0, false],
  t: ['Лазурная отмель', 'water', '#268d99', 0, false],
  e: ['Рассол в трещине', 'water', '#236276', 0, false],
  r: ['Базальтовая гряда', 'rock', '#43384c', 0, true],
  h: ['Гребень из гнейса', 'rock', '#68566b', 0, true],
  i: ['Низкий уступ', 'rock', '#837182', 0, false],
  z: ['Край солончака', 'snow', '#b9c9b8', 2],
  s: ['Сыпучая соль', 'snow', '#d2d7be', 2],
  c: ['Розовая соль', 'sand', '#d8987d', 2],
  d: ['Гряды дюн', 'sand', '#cb9152', 2],
  a: ['Сухой песок', 'sand', '#b98048', 2],
  b: ['Глиняный склон', 'sand', '#a76240', 2],
  g: ['Медовая степь', 'grass', '#989248', 1],
  m: ['Мягкий мох', 'grass', '#72914b', 1],
  v: ['Заливной луг', 'grass', '#4b8055', 1],
  f: ['Фисташковая роща', 'forest', '#2a664f', 2],
  k: ['Заросли можжевельника', 'forest', '#214d44', 2],
  j: ['Топь', 'marsh', '#546047', 3],
  o: ['Камышовые канавы', 'marsh', '#587567', 3],
  p: ['Старая тропа', 'road', '#946541', 1],
  y: ['Янтарный тракт', 'road', '#eaae4d', 1],
  u: ['Настил из лиственницы', 'bridge', '#f4cb71', 1],
  x: ['Дощатая переправа', 'bridge', '#db8552', 2],
  n: ['Брусчатка', 'ruins', '#937568', 1],
  q: ['Плашки из меди', 'floor', '#b5573c', 1],
  R: ['Тропа к орхидеям', 'road', '#cf779b', 1],
  H: ['Золотая веха', 'floor', '#ffde78', 1, false, '◆'],
  S: ['Холодный родник', 'floor', '#48e4ed', 1, false, 'Вода'],
  W: ['Ловец ветра', 'floor', '#ff9858', 1, false, 'Вихрь'],
  F: ['Цветы ночной орхидеи', 'grass', '#ce74a2', 1],
  P: ['Серебряная пыльца', 'grass', '#ffadd8', 1, false, 'Пыль'],
  G: ['Сад у старого моря', 'grass', '#b7ea66', 1, false, 'Сад'],
  A: ['Дом семян', 'floor', '#e6bc8d', 1, false, 'Дом'],
}

// Projected cell centres keep the rings circular across the staggered rows.
function ground(point) {
  const x = east(point), y = point.y * Math.sqrt(3) / 2
  const ripple = 0.82 * sin(0.61 * x + 0.39 * y) + 0.55 * cos(0.83 * y - 0.26 * x) +
    0.36 * cos(1.7 * x - 1.4 * y) + 0.24 * sin(2.4 * x + y)
  const relief = 2.8 * cos(0.21 * y - 0.13 * x) + 1.9 * sin(0.24 * x + 0.18 * y) + ripple
  const basin = (cx, cy, stretch, r) => hypot((x - cx) / stretch, y - cy) - r
  const shore = Math.min(
    basin(18, 54, 1.45, 17), basin(2, 73, 1.28, 21), basin(81, 76, 1.36, 13),
    basin(103, 1, 1.43, 21), basin(128, 27, 1.18, 15), basin(61, 25, 1.36, 6),
  ) + 0.87 * relief
  const inlet = abs(x - 49 - 0.18 * y - 4.2 * sin(y * 0.16) - 0.9 * ripple)
  const delta = abs(y - 47 + x * 0.13 - 5 * sin(x * 0.11) + 0.5 * ripple)
  const salt = sin(x * 0.16 + y * 0.14) - 0.4 * cos(x * 0.17 - y * 0.23)
  if (shore < -7) return 'w'
  if (shore < -3) return 'l'
  if (shore < 0 || inlet < 1.6 || (x < 89 && delta < 1.1)) return 't'
  if (shore < 2) return salt > 0.2 ? 'c' : salt < -0.5 ? 'z' : 's'
  if (inlet < 4 || (x < 89 && delta < 2.7)) return salt > 0.4 ? 'v' : 'o'

  const divide = abs(y - 36 + x * 0.37 + 5.2 * cos(0.18 * x) + 1.3 * relief)
  const ridge = abs(y - 105 + x * 0.49 - 5 * sin(x * 0.19) + relief)
  if (Math.min(divide, ridge) < 3.5 + cos(0.34 * x))
    return Math.min(divide, ridge) < 1.2 ? 'r' : relief > 0 ? 'h' : 'i'
  const wet = salt + sin(x * 0.08 - y * 0.09) + 0.16 * relief
  if (wet > 2.4) return 'j'
  if (wet > 1.7) return 'k'
  if (wet > 1.1) return 'f'
  if (wet > 0.5) return 'v'
  if (wet > -0.2) return 'm'
  if (wet > -0.7) return 'g'
  if (wet > -1.6) return 'a'
  return sin((x + y * 0.6) * 0.95 + 0.3 * relief) > -0.2 ? 'd' : 'b'
}

// Walk a shortest hex line, favouring the centre of the intended stroke.
// This also supplies an open sight line between successive route markers.
function line(a, b, visit) {
  const length = hexDistance(a, b)
  let p = a
  visit(p)
  for (let i = 1; i <= length; i++) {
    const x = east(a) + (east(b) - east(a)) * i / length
    const y = a.y + (b.y - a.y) * i / length
    const score = cell => (east(cell) - x) ** 2 + 0.75 * (cell.y - y) ** 2
    p = neighbors(hex, p).filter(c => inside(c) && hexDistance(c, b) === length - i)
      .sort((left, right) => score(left) - score(right))[0]
    visit(p)
  }
}

export function farhexTerrain() {
  const rows = Array.from({ length: height }, (_, y) =>
    Array.from({ length: width }, (_, x) => ground(at(x, y))))
  const put = (p, code) => { if (inside(p)) rows[p.y][p.x] = code }
  const get = p => rows[p.y][p.x]
  function disc(center, radius, code) {
    for (let y = center.y - radius; y <= center.y + radius; y++)
      for (let x = center.x - radius; x <= center.x + radius; x++) {
        const p = at(x, y)
        if (hexDistance(center, p) <= radius) put(p, code)
      }
  }
  function chain(points, visit) {
    for (let i = 1; i < points.length; i++) line(points[i - 1], points[i], visit)
  }
  const track = p => put(p, palette[get(p)][1] === 'water' ? 'u' : 'y')
  const sight = p => {
    for (const n of [p, ...neighbors(hex, p)]) {
      if (inside(n) && palette[get(n)][4]) put(n, 'i')
    }
  }

  // Salt lake, small islands along the old causeways and paths to the edges.
  const bowl = at(39, 68)
  for (const [radius, code] of [[11, 'c'], [9, 's'], [7, 't'], [6, 'l'], [4, 'w'], [1, 'n']])
    disc(bowl, radius, code)
  for (const [x, y, radius] of [
    [6, 90, 2], [15, 87, 4], [23, 80, 3], [33, 73, 2],
    [95, 16, 3], [106, 13, 2], [115, 11, 4], [122, 5, 2],
    [78, 79, 2], [86, 86, 3], [96, 89, 2],
  ]) {
    disc(at(x, y), radius, 'z')
    disc(at(x, y), radius - 1, 'v')
  }
  for (const points of [
    [[0, 0], [4, 4]], [[0, 95], [16, 86], [39, 68], [48, 52], [60, 38]],
    [[127, 0], [115, 11], [88, 17], [72, 42]], [[14, 4], [28, 4], [54, 8], [88, 17]],
    [[14, 4], [14, 33], [36, 20]], [[96, 60], [110, 39], [124, 44]],
    [[39, 68], [67, 55], [96, 60]], [[67, 55], [80, 84], [102, 91], [118, 78]],
  ]) chain(points.map(([x, y]) => at(x, y)), p => put(p, palette[get(p)][1] === 'water' ? 'x' : 'p'))
  for (const [x, y] of [[0, 0], [127, 0], [0, 95], [127, 95]]) disc(at(x, y), 2, 'n')

  const start = at(4, 4), spring = at(36, 20), loom = at(72, 42)
  const pollen = at(90, 46), garden = at(127, 95)
  const route = [start, at(14, 4), at(24, 12), spring, at(48, 28), at(60, 38), loom,
    at(84, 52), at(96, 60), at(108, 68), at(118, 78), at(125, 88), garden]
  const branch = [at(84, 52), pollen, at(96, 60)]

  // Distinct silhouettes even with the tile labels turned off.
  const brook = [at(18, 19), at(24, 12), at(27, 8), at(32, 7)]
  chain(brook, p => disc(p, 1, 'z'))
  chain(brook, p => put(p, 't'))
  for (const x of [44, 46, 48, 50, 52]) {
    const y = 28 + (x - 48) / 2
    for (const offset of [-2, 2]) put(at(x, y + offset), 'i')
  }
  for (const [radius, code] of [[6, 'v'], [5, 'f'], [4, 'v'], [3, 't'], [2, 'l'], [1, 's']])
    disc(spring, radius, code)
  disc(loom, 7, 'b')
  disc(loom, 6, 'z')
  disc(loom, 5, 's')
  disc(loom, 2, 'q')
  for (let arm = 0; arm < 6; arm++) {
    let point = loom
    for (let step = 1; step <= 7; step++) {
      point = neighbors(hex, point)[(arm + (step > 3 ? 1 : 0)) % 6]
      put(point, step < 4 ? 'q' : 'n')
      if (step > 4) put(neighbors(hex, point)[arm], 'q')
    }
  }
  for (const [radius, code] of [[10, 'k'], [8, 'v'], [7, 'm'], [6, 'v'], [5, 'k'], [4, 'm'], [2, 'v']])
    disc(garden, radius, code)
  for (let arm = 0; arm < 6; arm++)
    disc(neighbors(hex, neighbors(hex, pollen)[arm])[arm], 1, 'F')
  disc(pollen, 1, 'k')
  for (let y = 56; y <= 63; y++)
    for (let x = 93; x <= 99; x++) put(at(x, y), y % 2 ? 'n' : 'q')
  disc(at(108, 65), 4, 't')
  disc(at(108, 65), 3, 'l')
  line(at(104, 68), at(112, 68), p => put(p, 'n'))
  for (const post of [at(116, 79), at(120, 77)]) {
    disc(post, 1, 'q')
    put(post, 'i')
  }
  for (const mark of route.slice(1, -1)) {
    if (mark !== spring && mark !== loom) disc(mark, 1, 'n')
  }
  disc(start, 3, 'm')
  disc(start, 1, 'n')
  for (const [x, y] of [[3, 4], [0, 0], [1, 0]]) put(at(x, y), 's')
  for (const [x, y] of [[3, 3], [0, 1]]) put(at(x, y), 'j')
  for (const [x, y] of [[7, 2], [7, 3], [8, 3], [7, 4], [8, 4], [7, 5], [8, 5]])
    put(at(x, y), 'e')

  chain([start, at(6, 4), at(6, 5), at(7, 6), at(8, 6), at(9, 5), at(10, 4), route[1]], track)
  chain(route.slice(1), track)
  chain(branch, p => put(p, 'R'))
  // Brine flows beneath the first bridge. Two wet boards cost two each.
  for (let y = 0; y <= 9; y++) {
    put(at(11, y), y === 4 ? 'x' : 'l')
    put(at(12, y), y === 4 ? 'x' : 't')
  }
  chain(route, sight)
  chain(branch, sight)
  for (const mark of route) put(mark, 'H')
  for (const [point, code] of [[start, 'A'], [spring, 'S'], [loom, 'W'], [pollen, 'P'], [garden, 'G']])
    put(point, code)

  const legend = Object.fromEntries(Object.entries(palette).map(([code, [label, kind, color, , opaque, badge]]) =>
    [code, { label, kind, color, ...(opaque === undefined ? {} : { opaque }), ...(badge && { badge }) }]))
  const prices = rows.map(row => row.map(code => palette[code][3]))
  return { landscape: { legend, rows: rows.map(row => row.join('')) }, prices }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = new URL('../examples/farhex.json', import.meta.url)
  const source = JSON.parse(await readFile(file, 'utf8'))
  const { landscape, prices } = farhexTerrain()
  const { map } = source.campaign.scene
  map.landscape = landscape
  source.campaign.entities[map.terrain.id].fields[map.terrain.field] = prices
  const build = buildProject(source)
  if (process.argv.includes('--write')) {
    // Keep a cost row on one line so that edits to the map have readable diffs.
    const text = JSON.stringify(source, null, 2).replace(/\[(?:\s*\d+,){127}\s*\d+\s*\]/g, row =>
      JSON.stringify(JSON.parse(row)))
    await writeFile(file, text + '\n')
  }
  console.log(build.name, build.id)
}
