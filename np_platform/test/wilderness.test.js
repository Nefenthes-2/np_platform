import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { createSession } from '../packages/engine/index.js'
import { neighbors } from '../packages/engine/grid.js'
import { generateLocation } from '../packages/engine/wilderness.js'
import { buildProject, decodeProject, encodeProject, fromScript } from '../packages/project/index.js'

const sizes = { small: [17, 11], medium: [27, 17], large: [41, 25] }
const biomes = ['forest', 'ruins', 'cave']
const grids = ['square', 'hex']
const defaults = { grid: 'square', biome: 'forest', size: 'medium', seed: 'Лисий след', density: 47, count: 4 }
const make = options => generateLocation({ ...defaults, ...options })

function reachable({ terrain, starts }, grid) {
  const width = terrain[0].length
  const key = p => p.y * width + p.x
  const queue = [starts[0]], visited = new Set([key(starts[0])])
  for (let i = 0; i < queue.length; i++) {
    const here = queue[i]
    for (const p of neighbors({ grid }, here)) {
      if (grid === 'square' && p.x !== here.x && p.y !== here.y) continue
      if (terrain[p.y]?.[p.x] && !visited.has(key(p))) {
        visited.add(key(p))
        queue.push(p)
      }
    }
  }
  return visited
}

function checkLocation(map, { grid, size, count }) {
  const { terrain, landscape: { rows, legend }, starts, sites, title } = map
  const [width, height] = sizes[size]
  assert.deepEqual(Object.keys(map).sort(), ['landscape', 'sites', 'starts', 'terrain', 'title'])
  assert.deepEqual(Object.keys(map.landscape).sort(), ['legend', 'rows'])
  assert.deepEqual(JSON.parse(JSON.stringify(map)), map)
  assert.ok(title.trim())
  assert.equal(terrain.length, height)
  assert.equal(rows.length, height)
  assert.deepEqual(new Set(rows.join('')), new Set(Object.keys(legend)))
  for (const [code, entry] of Object.entries(legend)) {
    assert.match(code, /^[a-zA-Z0-9]$/)
    assert.ok(entry.label.trim())
    assert.match(entry.color, /^#[0-9a-f]{6}$/i)
  }
  for (let y = 0; y < height; y++) {
    assert.equal(rows[y].length, width)
    assert.equal(terrain[y].length, width)
    assert.ok(terrain[y].every(n => n === 0 || n === 1 || n === 2))
  }
  const visited = reachable(map, grid)
  assert.equal(visited.size, terrain.flat().filter(Boolean).length, 'Остался изолированный участок')
  assert.equal(starts.length, count)
  assert.equal(sites.length, 3)
  const positions = new Set()
  for (const { x, y } of [...starts, ...sites]) {
    assert.ok(Number.isInteger(x) && Number.isInteger(y) && terrain[y]?.[x] > 0)
    assert.ok(visited.has(y * width + x))
    positions.add(y * width + x)
  }
  assert.equal(positions.size, count + 3)
  for (const [i, p] of starts.entries()) {
    assert.deepEqual(Object.keys(p).sort(), ['x', 'y'])
    assert.ok(p.x <= 3 && Math.abs(p.y - starts[0].y) <= 1)
    if (i) assert.ok(starts.slice(0, i).some(q => Math.abs(q.x - p.x) + Math.abs(q.y - p.y) === 1))
  }
  const badges = new Set()
  for (const site of sites) {
    assert.deepEqual(Object.keys(site).sort(), ['label', 'secret', 'x', 'y'])
    assert.ok(site.label.trim() && site.label.length <= 36)
    assert.ok(site.secret.trim() && site.secret.length <= 130)
    const tile = legend[rows[site.y][site.x]]
    assert.equal(tile.label, site.label)
    assert.ok(tile.badge && [...tile.badge].length <= 6)
    assert.equal(tile.badge, '№' + (badges.size + 1), 'Отличаем места от обычной числовой цены настила')
    badges.add(tile.badge)
    assert.ok(!JSON.stringify(map.landscape).includes(site.secret))
  }
  assert.equal(badges.size, 3)
  assert.equal(new Set(sites.map(s => s.label)).size, 3)
  assert.ok(sites[0].x > 3 && sites[0].x < sites[1].x && sites[1].x < sites[2].x)
  assert.equal(sites[2].x, width - 1)
  assert.match(sites[2].label, /^Выход/)
}

for (const grid of grids) test('Все старты, места и свободные клетки связаны · ' + grid, () => {
  for (const size of Object.keys(sizes)) for (const biome of biomes) {
    for (const [i, density] of [0, 1, 25, 50, 75, 98, 99, 100].entries()) {
      for (const count of density === 0 || density === 100 ? [1, 8] : [i + 1]) {
        const options = { grid, size, biome, count, density, seed: 'Дорога №' + count }
        checkLocation(generateLocation(options), options)
      }
    }
  }
})

test('Повторное открытие по зерну воспроизводит полное содержимое 18 эталонных карт', () => {
  // Вылазка при загрузке восстанавливает карту по параметрам. Изменение
  // эталонов требует проверки сохранений со старой меткой сборки.
  const expected = {
    forest: '8c1a63934a9de6d93fdd433b74aeb5451d4ff7dcbf06748eac302a6263b1562c',
    ruins: 'f04c61478ccaf3d161175550d789d251440fa65867e38a1b4bd7b10782f537b9',
    cave: 'f9f1101a7c343d4f92ccf5176e4687a12e9497f223a7fb9b380a1b3f5eff2353',
  }
  for (const biome of biomes) {
    const hash = createHash('sha256')
    for (const grid of grids) for (const [size, density] of [['small', 0], ['medium', 47], ['large', 100]]) {
      hash.update(JSON.stringify(make({ grid, biome, size, density, count: 8 })))
    }
    assert.equal(hash.digest('hex'), expected[biome], biome)
  }
})

test('Одинаковое зерно восстанавливает карту без разделяемых ссылок и зависимости от числа игроков', () => {
  for (const grid of grids) for (const biome of biomes) {
    const input = Object.freeze({ ...defaults, grid, biome, seed: '🍂'.repeat(64), count: 8 })
    const map = generateLocation(input)
    const exact = JSON.stringify(map)
    const alone = make({ ...input, count: 1 })
    assert.deepEqual(alone, { ...map, starts: map.starts.slice(0, 1) })
    map.terrain[0][0] = 123
    map.landscape.legend[map.landscape.rows[0][0]].label = 'Изменено'
    map.sites[0].secret = ''
    map.starts[0].x = -1
    make({ seed: 'Промежуточный вызов' })
    assert.equal(JSON.stringify(generateLocation(input)), exact)
  }
})

test('Геометрия биома, зерно и плотность меняют именно местность', () => {
  const required = { forest: ['grass', 'forest', 'bridge', 'water'], ruins: ['wall', 'floor'], cave: ['rock', 'floor'] }
  for (const grid of grids) {
    const shapes = new Set()
    for (const biome of biomes) {
      const a = make({ grid, biome })
      const kinds = Object.values(a.landscape.legend).map(entry => entry.kind)
      for (const kind of required[biome]) assert.ok(kinds.includes(kind))
      if (biome === 'ruins') assert.ok(Object.values(a.landscape.legend).some(tile => tile.label.includes('Двер')))
      shapes.add(JSON.stringify(a.terrain))
      const b = make({ grid, biome, seed: 'Лисий след!' })
      assert.notDeepEqual(a.terrain, b.terrain)
      const sparse = make({ grid, biome, density: 0 })
      const dense = make({ grid, biome, density: 100 })
      const obstacles = location => location.terrain.flat().filter(n => n !== 1).length
      assert.ok(obstacles(dense) > obstacles(sparse))
      assert.deepEqual(sparse.sites, dense.sites)
      assert.deepEqual(sparse.starts, dense.starts)
    }
    assert.equal(shapes.size, biomes.length)
  }
})

test('В лесу есть два пути через ручей, в руинах дверные проёмы соединяют комнаты', () => {
  for (const grid of grids) for (const size of Object.keys(sizes)) {
    const woods = make({ grid, size, biome: 'forest', density: 100 })
    const exit = woods.sites.at(-1), id = exit.y * woods.terrain[0].length + exit.x
    for (const close of [['bridge'], ['water'], ['bridge', 'water']]) {
      const { legend, rows } = woods.landscape
      const terrain = woods.terrain.map((row, y) => row.map((cost, x) =>
        close.includes(legend[rows[y][x]].kind) ? 0 : cost))
      assert.equal(reachable({ ...woods, terrain }, grid).has(id), close.length === 1)
    }

    const { terrain, landscape: { rows, legend } } = make({ grid, size, biome: 'ruins', density: 100 })
    let doors = 0
    for (const [y, row] of rows.entries()) for (let x = 0; x < row.length; x++) {
      if (!legend[row[x]].label.includes('Двер')) continue
      doors++
      assert.equal(terrain[y][x], 1)
      assert.ok((terrain[y][x - 1] && terrain[y][x + 1]) || (terrain[y - 1][x] && terrain[y + 1][x]))
    }
    assert.ok(doors >= 2)
  }
})

test('Входные данные проверяются до построения карты, зерно считается по символам Unicode', () => {
  for (const bad of [null, undefined, [], false, 1, 'строка', {}]) assert.throws(() => generateLocation(bad))
  const invalid = {
    grid: ['both', 'HEX', {}, ['hex']],
    size: ['normal', 'constructor', '__proto__', ['large']],
    biome: ['swamp', 'toString', '__proto__', ['forest']],
    density: [-1, 101, .5, NaN, Infinity, '0', false],
    count: [0, 9, 1.5, '8', true, NaN, -Infinity],
    seed: [0, {}, '', '  ', 'a\n', '\u0000', 'a\u007f', '\u2028', '\ud800', 'ю'.repeat(65), '🌲'.repeat(65)],
  }
  for (const [key, values] of Object.entries(invalid)) {
    for (const value of [...values, null, undefined]) assert.throws(() => make({ [key]: value }), RangeError)
  }
  for (const seed of ['Я', '𐌰', 'путь / 7.03 #1', 'ё'.repeat(64), '🌲'.repeat(64)]) assert.doesNotThrow(() => make({ seed }))
})

test('NP Project и Engine читают карту и строй из .npprj без секретов ведущего', () => {
  for (const grid of grids) for (const biome of biomes) for (const size of Object.keys(sizes)) {
    const { starts, terrain, landscape, title, sites } = make({ grid, biome, size, count: 8 })
    const entities = Object.fromEntries(starts.map((fields, i) => ['p' + i, { type: 'Путник', fields }]))
    const source = fromScript({ name: title, types: { Путник: { fields: { x: 0, y: 0 } } }, entities })
    source.rules.grid = 'both'
    const scene = source.campaign.scene
    scene.mode = 'Travel'
    scene.map = { grid, x: 'x', y: 'y', terrain, landscape, pieces: scene.participants }
    const bytes = encodeProject(source)
    for (const site of sites) assert.equal(bytes.includes(site.secret), false)
    const build = buildProject(decodeProject(bytes))
    assert.equal(build.id, buildProject(source).id)
    const view = createSession(build, { seed: 1 }).view('gm')
    assert.equal(view.map.grid ?? 'square', grid)
    assert.deepEqual(view.map.tiles, terrain)
    assert.deepEqual(view.map.landscape, landscape)
    assert.deepEqual(scene.participants.map(id => view.entities[id].position), starts)
  }
})
