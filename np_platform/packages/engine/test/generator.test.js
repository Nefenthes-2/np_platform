import test from 'node:test'
import assert from 'node:assert/strict'
import { generateLocation, presetGenerator } from '../wilderness.js'
import { neighbors } from '../grid.js'
import { sightGrid, visibilityMask } from '../vision.js'
import { validateGenerator } from '../../project/generators.js'
import { buildProject, fromScript, encodeProject, decodeProject, encodeSave, decodeSave } from '../../project/index.js'
import { createSession } from '../index.js'

const grids = ['square', 'hex']
const presets = ['forest', 'ruins', 'cave', 'blank']
const sizes = { small: [17, 11], medium: [27, 17], large: [41, 25] }
const make = (template, options) => generateLocation({ grid: 'square', count: 8, seed: 'Курган', template, ...options })
const heat = (a, b) => Array.from({ length: 25 }, (_, i) => i === a ? 100 : i === b ? 1 : 0)
const tile = { label: 'Дюна', kind: 'sand', color: '#b8af53', weight: 100, cost: 3 }
const object = { label: 'Ключ', interaction: 'take', weight: 100, min: 0, max: 1 }

function checkPaths(area, grid, template, count, useSight = false) {
  const { terrain, landscape: { rows, legend }, starts, spawns, sites } = area
  const [width, height] = sizes[template.size]
  const id = p => p.y * width + p.x
  const all = [...starts, ...spawns, ...sites]
  assert.equal(terrain.length, height)
  assert.equal(rows.length, height)
  assert.ok(terrain.every(row => row.length === width && row.every(n => Number.isInteger(n) && n >= 0 && n <= 9)))
  assert.ok(rows.every(row => row.length === width))
  assert.deepEqual(new Set(rows.join('')), new Set(Object.keys(legend)))
  assert.equal(starts.length, count)
  assert.equal(spawns.length, template.entityCount)
  assert.equal(sites.length, template.siteCount)
  assert.equal(new Set(all.map(id)).size, all.length, 'Две позиции на одной клетке')
  for (const p of all) assert.ok(terrain[p.y]?.[p.x] > 0)

  // Объекты не подбираем и не двигаем. Проверяем каждый шаг со штатным
  // обзором или, для обычных планировок, даже без диагоналей.
  const blocked = new Set(spawns.map(id))
  const queue = [starts[0]], reached = new Set(queue.map(id))
  const sight = useSight && sightGrid({ grid, tiles: terrain, landscape: area.landscape })
  const adjacent = p => {
    const mask = sight && visibilityMask(sight, [{ ...p, radius: template.radius }])
    return neighbors({ grid }, p).filter(n => terrain[n.y]?.[n.x] &&
      (mask ? mask[id(n)] : grid === 'hex' || n.x === p.x || n.y === p.y))
  }
  for (let i = 0; i < queue.length; i++) {
    for (const n of adjacent(queue[i])) {
      if (blocked.has(id(n)) || reached.has(id(n))) continue
      queue.push(n)
      reached.add(id(n))
    }
  }
  for (const p of [...starts, ...sites]) assert.ok(reached.has(id(p)), 'Нет пути к точке или герою')
  assert.equal(reached.size + blocked.size, terrain.flat().filter(Boolean).length)
  for (const p of spawns) {
    assert.ok(adjacent(p).some(n => reached.has(id(n))), 'Нет подхода вплотную')
    assert.deepEqual(Object.keys(p).sort(), ['index', 'x', 'y'])
    assert.ok(template.entities[p.index].weight > 0)
  }
  template.entities.forEach((rule, index) => {
    const n = spawns.filter(p => p.index === index).length
    assert.ok(n >= rule.min && n <= rule.max)
  })
  for (const [i, p] of sites.entries()) {
    const style = legend[rows[p.y][p.x]]
    assert.equal(style.label, p.label)
    assert.equal(style.badge, '№' + (i + 1))
    assert.equal(typeof p.secret, 'string')
    if (p.secret) assert.ok(!JSON.stringify(legend).includes(p.secret))
  }
}

function crowd(template) {
  template.siteCount = 9
  template.entityCount = 24
  template.sites = Array.from({ length: 16 }, (_, i) => ({ label: 'Точка ' + i, weight: i }))
  template.entities = Array.from({ length: 16 }, (_, i) => ({
    ...object, label: 'Тайник ' + i, weight: i, min: i && i <= 4 ? 3 : 0, max: 5,
  }))
}

test('Пресеты возвращают автономные шаблоны, обычный вызов генератора сохраняет прежний формат', () => {
  for (const [index, key] of presets.entries()) {
    const template = presetGenerator(key)
    assert.equal(validateGenerator(template), template)
    assert.equal(template.layout, ['river', 'rooms', 'tunnels', 'open'][index])
    assert.equal(template.grid, 'auto')
    const copy = structuredClone(template)
    const area = make(template)
    assert.equal(area.title, template.name)
    assert.equal(Object.hasOwn(area, 'background'), false)
    assert.deepEqual(template, copy)
    const expected = JSON.parse(JSON.stringify(area))
    assert.deepEqual(expected, area)
    if (key !== 'blank') {
      assert.ok(template.entities.length && template.palette.length && template.sites.length)
      const old = generateLocation({ grid: 'square', count: 8, seed: 'Курган', biome: key,
        size: template.size, density: template.density })
      assert.deepEqual(Object.keys(old).sort(), ['landscape', 'sites', 'starts', 'terrain', 'title'])
      assert.deepEqual(old.starts, area.starts)
      assert.deepEqual(old.terrain.flat().map(Boolean), area.terrain.flat().map(Boolean))
      template.entities[0].label = 'Другая находка'
      template.sites[0].secret = ''
      if (template.palette[0].heat) template.palette[0].heat.fill(0)
    } else {
      assert.equal(template.density, 0)
      assert.ok(area.terrain.flat().every(Boolean))
      assert.deepEqual(area.spawns, [])
      assert.deepEqual(area.sites, [])
    }
    template.palette.push(tile)
    template.backgrounds.push({ asset: 'art', weight: 1 })
    assert.deepEqual(presetGenerator(key), copy)
    area.terrain[0][0] = 123
    area.starts[0].x = -1
    assert.deepEqual(make(copy), expected)
  }
  for (const key of [undefined, 'open', '__proto__', ['ruins']]) assert.throws(() => presetGenerator(key), RangeError)
})

for (const grid of grids) test('Четыре планировки, все размеры, обычная и предельная загрузка · ' + grid, () => {
  for (const key of presets) for (const size of Object.keys(sizes)) for (const density of [0, 1, 45, 99, 100]) {
    const t = { ...presetGenerator(key), size, density }
    const options = { grid, seed: key + '/' + size + '/' + density }
    const full = make(t, options)
    checkPaths(full, grid, t, 8)
    const alone = make(t, { ...options, count: 1 })
    assert.deepEqual(alone, { ...full, starts: full.starts.slice(0, 1) })
    if (key === 'blank') assert.equal(full.terrain.flat().includes(0), density > 0)
    crowd(t)
    const packed = make(t, { ...options, count: 5 })
    checkPaths(packed, grid, t, 5)
    assert.equal(new Set(packed.sites.map(s => s.label)).size, 9)
    assert.equal(packed.sites.some(s => s.label === 'Точка 0'), false)
    assert.deepEqual(packed.terrain, full.terrain)
  }
})

test('Кисть 5×5 сдвигает пол, объект и точку по всем 25 секторам на обеих сетках', () => {
  for (const grid of grids) for (const [size, [width, height]] of Object.entries(sizes)) {
    const sector = (x, y) => Math.floor(y * 5 / height) * 5 + Math.floor(x * 5 / width)
    for (let i = 0; i < 25; i++) {
      const rule = { heat: heat(i), zone: i % 2 ? 'start' : 'far', weight: 85 }
      const template = {
        ...presetGenerator('blank'), size, palette: [{ ...tile, ...rule }],
        sites: [{ label: 'Курган', ...rule }], siteCount: 1,
        entities: [{ ...object, ...rule }], entityCount: 1,
      }
      const { terrain, spawns, sites } = make(template, { grid, count: 1 })
      assert.equal(sites[0].secret, '')
      for (const p of [...sites, ...spawns]) assert.equal(sector(p.x, p.y), i)
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++)
        assert.equal(terrain[y][x], sector(x, y) === i ? 3 : 1)
    }
  }
})

test('Узкий сектор сохраняется для обязательных точек. Нет места или подхода — понятный отказ', () => {
  // У малого поля в правом нижнем секторе ровно 3×2 клетки.
  const template = {
    ...presetGenerator('blank'), size: 'small',
    sites: Array.from({ length: 7 }, () => ({ label: 'Тайник', weight: 1, heat: heat(24) })), siteCount: 6,
    entities: [{ ...object, min: 1, heat: heat(24, 23) }], entityCount: 1,
  }
  for (const grid of grids) {
    const area = make(template, { grid })
    checkPaths(area, grid, template, 8)
    assert.ok(area.sites.every(p => p.x >= 14 && p.y >= 9))
    assert.ok(area.spawns[0].x < 14 && area.spawns[0].y >= 9)
    assert.throws(() => make({ ...template, siteCount: 7 }, { grid }), /разместить.*сектор/iu)
    const corner = { ...template, siteCount: 0, entityCount: 6,
      entities: [{ ...object, min: 6, max: 6, heat: heat(24) }] }
    assert.throws(() => make(corner, { grid }), /разместить.*проход/iu)
    // Вместо невозможной необязательной строки должна выбираться доступная.
    const extra = make({ ...template, entities: [{ ...object, heat: heat(24) }, { ...object, weight: 1 }] }, { grid })
    assert.equal(extra.spawns[0].index, 1)
    assert.deepEqual(make(template, { grid }), area)
  }
})

test('Угол с восемью камнями. Каждый объект виден с достижимой соседней клетки', () => {
  const corner = { ...presetGenerator('blank'), size: 'small', grid: 'square', fog: true,
    entityCount: 8, entities: [{ label: 'Камень', interaction: 'inspect', weight: 100, min: 8, max: 8, heat: heat(0) }] }
  // На зерне 7 прежняя расстановка вынуждала смотреть из (1,0) по
  // диагонали к (0,1). При радиусе 1 эта клетка не входит в круг обзора.
  for (const seed of ['7', '15', '16']) for (const radius of [1, 2, 5]) {
    for (const opaque of [false, true]) {
      const t = { ...corner, radius, palette: opaque ? [{ ...tile, opaque: true }] : [] }
      const area = make(t, { seed, count: 1 })
      assert.ok(area.spawns.every(p => p.x < 4 && p.y < 3))
      checkPaths(area, 'square', t, 1, true)
      if (radius === 1 || opaque) checkPaths(area, 'square', t, 1)
      const optional = { ...t, entities: [{ ...t.entities[0], min: 0 }] }
      checkPaths(make(optional, { seed, count: 1 }), 'square', optional, 1, true)
    }
  }
})

test('Одна кисть для нескольких видов предметов не позволяет заставить весь сектор', () => {
  const t = { ...presetGenerator('blank'), size: 'medium', entityCount: 24,
    entities: Array.from({ length: 16 }, (_, i) =>
      ({ ...object, label: 'Добыча ' + i, weight: i + 1, max: 24, heat: heat(0) })) }
  // В секторе 6×4 хватает клеток под все предметы, но не остаётся места для подхода.
  for (const grid of grids) {
    assert.throws(() => make(t, { grid, count: 1 }), /разместить.*проход/iu)
    const wider = { ...t, entities: t.entities.map(e => ({ ...e, heat: heat(0, 1) })) }
    checkPaths(make(wider, { grid, count: 1 }), grid, wider, 1, true)
  }
})

test('Высокая плотность оставляет проходы у старта и в узких пещерах при 24 объектах и 9 точках', () => {
  for (const [grid, key, i] of [
    ['square', 'blank', 267], ['hex', 'blank', 148], ['square', 'forest', 457],
    ['square', 'cave', 4], ['square', 'cave', 327], ['hex', 'cave', 346],
  ]) {
    const t = { ...presetGenerator(key), size: 'small', density: 100, fog: true, radius: 2 }
    crowd(t)
    const area = make(t, { grid, seed: 'Узкий предел ' + i })
    checkPaths(area, grid, t, 8, true)
    if (key === 'blank') assert.equal(area.terrain.flat().filter(Boolean).length, 129)
  }
})

test('Зоны смещают вероятность для всех трёх списков. Вне зоны остаются доступные клетки', () => {
  function sample(zone, grid) {
    const t = { ...presetGenerator('blank'), size: 'small', siteCount: 1, entityCount: 1,
      sites: [{ label: 'След', zone, weight: 1 }], entities: [{ ...object, zone }],
      palette: [{ ...tile, cost: 1 }, { ...tile, zone, cost: 2 }] }
    const sum = { sx: 0, ox: 0, sd: 0, od: 0, center: 0, edge: 0, near: 0, far: 0 }
    const distance = ({ x, y }) => Math.max(Math.abs(x - 8) / 8, Math.abs(y - 5) / 5)
    for (let i = 0; i < 64; i++) {
      const { sites, spawns, terrain } = make(t, { grid, seed: 'Караван ' + i })
      sum.sx += sites[0].x
      sum.ox += spawns[0].x
      sum.sd += distance(sites[0])
      sum.od += distance(spawns[0])
      terrain.forEach((row, y) => row.forEach((cost, x) => {
        if (cost !== 2) return
        if (x < 4) sum.near++
        if (x >= 13) sum.far++
        if (distance({ x, y }) < .51) sum.center++
        if (distance({ x, y }) > .74) sum.edge++
      }))
    }
    return sum
  }
  for (const grid of grids) {
    const start = sample('start', grid), far = sample('far', grid)
    const center = sample('center', grid), edge = sample('edge', grid)
    assert.ok(start.sx < far.sx && start.ox < far.ox)
    assert.ok(center.sd < edge.sd && center.od < edge.od)
    assert.ok(start.near > far.near && far.far > start.far)
    assert.ok(center.center > edge.center && edge.edge > center.edge)
    assert.ok(far.near > 0 && start.far > 0)
  }
})

test('Палитра не открывает стену и не закрывает пол. Сохраняются цена, непрозрачность и подписи', () => {
  const t = { ...presetGenerator('blank'), density: 73 }
  const original = make(t)
  const water = { ...tile, cost: 0, label: 'Омут', color: '#065F91', kind: 'water', badge: '≈', opaque: false }
  t.palette = [water, { ...tile, weight: 0 }]
  const walls = make(t)
  assert.deepEqual(walls.terrain, original.terrain)
  t.palette.push({ ...tile, cost: 9, opaque: true, badge: 'Пыль' })
  const { terrain, landscape: { rows, legend } } = make(t)
  for (const [y, row] of terrain.entries()) for (const [x, cost] of row.entries()) {
    const wall = !original.terrain[y][x]
    assert.equal(cost, wall ? 0 : 9)
    const style = legend[rows[y][x]]
    assert.equal(style.label, wall ? 'Омут' : 'Дюна')
    assert.equal(style.opaque, !wall)
    assert.equal(style.badge, wall ? '≈' : 'Пыль')
    assert.equal(Object.hasOwn(style, 'weight'), false)
  }
  t.palette = t.palette.map(rule => ({ ...rule, weight: 0 }))
  assert.deepEqual(make(t), original)
})

test('Предпросмотр воспроизводим. Смена фона, подсказок и подписей оставляет пути и размещение прежними', () => {
  const t = presetGenerator('forest')
  const original = make(t)
  t.backgrounds = [{ asset: 'утро', weight: 55 }, { asset: 'ночь', weight: 0 }]
  assert.deepEqual(make(t), { ...original, background: 'утро' })
  t.backgrounds[0].weight = 0
  assert.deepEqual(make(t), original)
  t.backgrounds[1].weight = 100
  t.name = 'Ночной дозор'
  t.entities[0].source = 'privateSource'
  t.entities[0].portrait = 'privateFace'
  t.entities[0].description = 'privateDescription'
  t.sites[0].label = 'Белая глина'
  t.sites[0].secret = 'privateSite'
  t.palette[0].label = 'Мох'
  const copy = structuredClone(t)
  const next = make(t, { biome: 'ruins', size: 'small', density: 100 })
  assert.deepEqual(make(copy), next)
  assert.deepEqual(t, copy)
  assert.equal(next.title, t.name)
  assert.equal(next.background, 'ночь')
  assert.deepEqual(next.terrain, original.terrain)
  assert.deepEqual(next.landscape.rows, original.landscape.rows)
  assert.deepEqual(next.starts, original.starts)
  assert.deepEqual(next.spawns, original.spawns)
  assert.deepEqual(next.sites.map(({ x, y }) => [x, y]), original.sites.map(({ x, y }) => [x, y]))
  assert.equal(next.sites[0].secret, 'privateSite')
  assert.equal(next.landscape.legend['1'].label, 'Белая глина')
  assert.doesNotMatch(JSON.stringify(next.landscape), /private/)
  assert.doesNotMatch(JSON.stringify(next.spawns), /private/)
  assert.notDeepEqual(make(t, { seed: 'Дальше' }).terrain, next.terrain)
})

test('Учитываются веса альтернатив, нулевые строки исключены, обязательные объекты появляются первыми', () => {
  const t = { ...presetGenerator('blank'), size: 'small', entityCount: 2, siteCount: 1,
    backgrounds: [{ asset: 'часто', weight: 90 }, { asset: 'редко', weight: 10 }],
    entities: [{ ...object, weight: 90 }, { ...object, weight: 10 }, { ...object, min: 1 }, { ...object, weight: 0 }],
    sites: [{ label: 'часто', weight: 90 }, { label: 'редко', weight: 10 }],
  }
  const sets = [[], [], []]
  for (let i = 0; i < 96; i++) {
    const { sites, spawns, background } = make(t, { seed: 'Фон-' + i })
    assert.equal(spawns[0].index, 2)
    assert.ok([0, 1].includes(spawns[1].index))
    sets[0].push(spawns[1].index === 0)
    sets[1].push(sites[0].label === 'часто')
    sets[2].push(background === 'часто')
  }
  for (const set of sets) {
    assert.ok(set.filter(Boolean).length > 70)
    assert.ok(set.includes(false))
  }
})

test('Сетка и границы шаблона проверяются до генерации', () => {
  const t = presetGenerator('blank')
  for (const bad of [null, {}, { ...t, layout: 'forest' }, { ...t, grid: 'both' }, { ...t, grid: 'hex' },
    { ...t, density: 101 }, { ...t, entityCount: 1 }, { ...t, siteCount: 1 },
    { ...t, palette: [{ ...tile, heat: Array(25).fill(0) }] },
    { ...t, entities: [{ ...object, weight: 0, min: 1 }] }]) assert.throws(() => make(bad))
  for (const bad of [{ count: 0 }, { count: 9 }, { grid: 'auto' }, { seed: '' }, { seed: '🌲'.repeat(65) }])
    assert.throws(() => make(t, bad))
  for (const grid of grids) assert.deepEqual(make(t, { grid }), make({ ...t, grid }, { grid }))
})

test('Шаблон из .npprj восстанавливает карту без утечки закрытых данных в гостевое представление', () => {
  for (const grid of grids) {
    const template = presetGenerator('cave')
    template.backgrounds.push({ asset: 'privateImage', weight: 100 })
    template.sites[0].secret = 'privateSite'
    template.entities[0].secret = 'privateObject'
    const area = make(template, { grid, count: 2 })
    const entities = Object.fromEntries([...area.starts, ...area.spawns].map(({ x, y }, i) =>
      ['p' + i, { type: 'Фигура', fields: { x, y } }]))
    const source = fromScript({ name: area.title, types: { Фигура: { fields: { x: 0, y: 0 } } }, entities })
    source.rules.grid = 'both'
    source.assets.privateImage = { name: 'fog.gif', mime: 'image/gif', data: 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==' }
    source.campaign.generators = [template]
    const scene = source.campaign.scene
    scene.participants = ['p0', 'p1']
    scene.map = { grid, x: 'x', y: 'y', terrain: area.terrain, landscape: area.landscape,
      pieces: Object.keys(entities), background: area.background, fog: { radius: 2, memory: true } }
    const build = buildProject(decodeProject(encodeProject(source)))
    assert.equal(build.id, buildProject(source).id)
    assert.deepEqual(make(build.generators[0], { grid, count: 2 }), area)
    const game = createSession(build)
    const { sessionId } = game.view('gm')
    assert.ok(game.dispatch('gm', { kind: 'assign', sessionId, requestId: 1, revision: 0, actor: 'p0', player: 'guest' }).ok)
    const gm = game.view('gm'), guest = game.view('guest')
    assert.deepEqual(gm.map.landscape, area.landscape)
    assert.deepEqual(gm.map.tiles, area.terrain)
    assert.equal(gm.map.background, 'privateImage')
    assert.equal(guest.map.background, undefined)
    assert.deepEqual(guest.entities.p0.position, area.starts[0])
    assert.doesNotMatch(JSON.stringify(guest), /private|generators|R0lGODlh/)
    const state = decodeSave(encodeSave(build, game.save()), build)
    const restored = createSession(build, { state })
    assert.deepEqual(restored.view('gm').map, gm.map)
    assert.deepEqual(restored.save().world, game.save().world)
    assert.doesNotMatch(JSON.stringify(restored.view('guest')), /private|generators|R0lGODlh/)
  }
})
