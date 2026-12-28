import { hexDistance, neighbors } from './grid.js'
import { fillTemplate, passageCheck } from './generator-placement.js'
import { validateGenerator } from '../project/generators.js'

const sizes = { small: [17, 11], medium: [27, 17], large: [41, 25] }

// Стоимость остаётся в terrain. Через воду видно противоположный берег.
const materials = {
  g: [1, 'grass', '#91aa62', 'Поляна'],
  t: [0, 'forest', '#204d3c', 'Чаща'],
  h: [2, 'forest', '#4b7749', 'Подлесок'],
  p: [1, 'road', '#c4a15f', 'Лесная тропа'],
  w: [0, 'water', '#286887', 'Глубокий ручей', false],
  v: [2, 'water', '#56acb8', 'Каменистый брод'],
  b: [1, 'bridge', '#b86c39', 'Бревенчатый мост'],
  x: [0, 'wall', '#403941', 'Крепостная стена'],
  k: [0, 'ruins', '#604948', 'Остаток колонны'],
  d: [1, 'floor', '#dfac61', 'Дверной проём'],
  f: [1, 'floor', '#a28c73', 'Каменные плиты'],
  u: [2, 'ruins', '#826650', 'Обломки кладки'],
  r: [0, 'rock', '#263344', 'Скала'],
  c: [1, 'floor', '#829099', 'Дно пещеры'],
  s: [2, 'rock', '#686277', 'Каменная осыпь'],
  l: [2, 'water', '#358694', 'Подземная заводь'],
}

// Каждая тройка — одна история. В легенду и карту попадают только подписи.
const stories = {
  forest: [
    ['Тропа красной нити',
      ['Нить на ветке', 'К оборванной нити привязан медный бубенчик без языка. Внутри выцарапано имя одного из героев.'],
      ['Укрытие ловчего', 'В силке запутался белый лис. На шее у него язык от бубенчика. Лис просит отпустить его человеческим голосом.'],
      ['Выход к тракту', 'За деревьями ждёт ловчий. За лиса он предлагает безопасный ночлег, но боится звона.']],
    ['Медовая падь',
      ['Брошенные соты', 'На воске отпечаталась печать почтовой службы. Рядом тянется след от тяжёлого мешка.'],
      ['Старые ульи', 'Под ульем прячется раненый гонец. Он отдаст мешок, если герои пообещают не вскрывать письма.'],
      ['Выход к заставе', 'Дозорный просит показать письма. На его перчатке свежий воск той же печати.']],
    ['Глухая просека',
      ['Спиленный дуб', 'На срезе виден план деревни. Один дом обведён углём. Вдали стучит топор.'],
      ['Шалаш лесоруба', 'В шалаше лежат фигурки жителей. Если переставить фигурку, на срезе дуба меняется рисунок.'],
      ['Выход к деревне', 'Из обведённого дома валит дым. Лесоруб предлагает спасти дом в обмен на свою фигурку.']],
  ],
  ruins: [
    ['Двор последней смены',
      ['Доска караула', 'Сегодняшняя смена началась сто лет назад. Под списком имён висит свежий ключ.'],
      ['Запертая караульня', 'За дверью спорят двое часовых. Оба уверены, что другой давно погиб. Один готов сменить караул.'],
      ['Выход через ворота', 'Ворота откроются на звук отбоя. Если ключ останется у героев, следом выйдет и караул.']],
    ['Монетный двор',
      ['Пустые весы', 'Стрелка указывает вес кошеля ближайшего героя. На чаше выбито предупреждение о подделках.'],
      ['Чеканный пресс', 'В прессе осталась монета с завтрашней датой. Каждый удар будит одного каменного сборщика податей.'],
      ['Выход к рынку', 'Сборщик у прохода ищет фальшивую монету. За неё он готов вернуть всё, что собирал за век.']],
    ['Дом синего стекла',
      ['Разбитая мозаика', 'В одном осколке виден неповреждённый зал и девочка, которая стучит по стеклу с другой стороны.'],
      ['Рама без зеркала', 'Если вставить осколок в раму, девочка назовёт пароль. За её спиной к раме идёт тень.'],
      ['Выход из галереи', 'На пороге тень просит произнести пароль вслух. Начертанный на стене пароль выпустит только девочку.']],
  ],
  cave: [
    ['Колодец отголосков',
      ['Поющий камень', 'Эхо отвечает на один вопрос голосом пропавшего проводника, затем зовёт по имени того, кто спросил.'],
      ['Связка верёвок', 'Внизу висит проводник. Второй голос из глубины умоляет перерезать верёвку.'],
      ['Выход на уступ', 'К уступу ведёт одна цепь. Она выдержит двоих, но снизу за неё уже держится кто-то третий.']],
    ['Соляная жила',
      ['Белый след', 'Соляные отпечатки босых ног совсем тёплые. В каждом лежит чешуйка синего металла.'],
      ['Соляная статуя', 'Внутри бьётся сердце. Вода освободит рудокопа, но вместе с солью растворятся подпорки свода.'],
      ['Выход к штольне', 'За проходом скрипит подъёмник. Противовес заело, смазать ось можно синими чешуйками.']],
    ['Сад без солнца',
      ['Светящиеся споры', 'На ладони споры складываются в стрелку. В свете факела она разворачивается в обратную сторону.'],
      ['Грибная колыбель', 'Под шляпкой спит маленький дракон. Во сне он греет сад, а проснувшись, попросит отвести его к солнцу.'],
      ['Выход на склон', 'Здесь холодно. Если унести дракона, споры начнут гаснуть. Искры костра помогут саду пережить ночь.']],
  ],
}

const layouts = { river: 'forest', rooms: 'ruins', tunnels: 'cave', open: 'open' }

// В шаблоне остаются обычные данные, которые можно править по отдельности.
// Середину леса оставляем исходной, чтобы различались вода, брод и мост.
function tile(code, weight, zone = 'any', banks = false) {
  const [cost, kind, color, label, opaque] = materials[code]
  const row = { label, kind, color, cost, weight, zone }
  if (opaque !== undefined) row.opaque = opaque
  if (banks) row.heat = Array.from({ length: 25 }, (_, i) => i % 5 === 2 ? 0 : 100)
  return row
}

function spawn(label, interaction, icon, zone, description, secret, weight = 100) {
  return { label, interaction, icon, zone, description, secret, min: 0, max: 1, weight }
}

export function presetGenerator(biome) {
  const base = {
    name: 'Чистая площадка', layout: 'open', grid: 'auto', size: 'medium', density: 0,
    fog: false, radius: 5, palette: [], backgrounds: [], siteCount: 0, sites: [], entityCount: 0, entities: [],
  }
  if (biome === 'blank') return base
  if (typeof biome !== 'string' || !Object.hasOwn(stories, biome))
    throw new RangeError('Выберите лес, руины, пещеру или чистую площадку.')
  const sites = stories[biome][0].slice(1).map(([label, secret], i) =>
    ({ label, secret, weight: 100, zone: ['start', 'center', 'far'][i] }))
  const common = { ...base, density: 45, fog: true, sites, siteCount: sites.length, entityCount: 2 }
  if (biome === 'forest') return {
    ...common, name: 'Лес', layout: 'river',
    palette: [tile('g', 85, 'any', true), tile('h', 12, 'edge', true), tile('t', 100, 'any', true)],
    entities: [
      spawn('Медный бубенчик', 'take', 'bag', 'start', 'На ободке видны тонкие царапины.', 'Звон укажет дорогу к ловчему.'),
      spawn('Белый лис', 'talk', 'chat', 'far', '«Освободите меня, и я покажу брод».', 'Лис знает, где спрятан язык бубенчика.'),
      spawn('След на глине', 'inspect', 'eye', 'center', 'Отпечаток сапога уходит под воду.', 'Ловчий прячет добычу под мостом.', 40),
    ],
  }
  if (biome === 'ruins') return {
    ...common, name: 'Руины', layout: 'rooms',
    palette: [tile('f', 90), tile('u', 8, 'edge'), tile('x', 100)],
    entities: [
      spawn('Журнал караула', 'inspect', 'book', 'start', 'Чернила на последней странице ещё блестят.', 'Последняя подпись принадлежит одному из часовых.'),
      spawn('Сигнальный колокол', 'toggle', 'time', 'center', 'Звон гулко разносится над двором.', 'Караул примет двойной звон за отбой.'),
      spawn('Ключ от ворот', 'take', 'link', 'edge', 'Кольцо ключа обмотано сукном.', 'На бородке ключа застрял осколок старого замка.', 40),
    ],
  }
  return {
    ...common, name: 'Пещера', layout: 'tunnels',
    palette: [tile('c', 90), tile('l', 6, 'center'), tile('s', 7, 'edge'), tile('r', 100)],
    entities: [
      spawn('Старая верёвка', 'take', 'bag', 'start', 'На конце завязан двойной узел.', 'Узел затянут совсем недавно.'),
      spawn('Шёпот из трещины', 'talk', 'chat', 'far', '«Не верьте голосу у колодца».', 'Настоящий проводник узнает узел на верёвке.'),
      spawn('Шахтный фонарь', 'toggle', 'fire', 'edge', 'На стене проступает тень лестницы.', 'Под копотью скрыты скобы для спуска.', 40),
    ],
  }
}

// Локальный Mulberry32. Все операции над состоянием определены в 32 битах.
function generator(seed) {
  let state = 2166136261
  for (const char of seed) state = Math.imul(state ^ char.codePointAt(0), 16777619)
  return limit => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), state | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return Math.floor(((t ^ (t >>> 14)) >>> 0) * limit / 4294967296)
  }
}

function validate(options) {
  const { grid, biome, seed, count, template } = options
  if (!['square', 'hex'].includes(grid)) throw new RangeError('Выберите квадратную или шестиугольную сетку.')
  if (template !== undefined) validateGenerator(template, { policy: grid })
  else if (typeof biome !== 'string' || !Object.hasOwn(stories, biome))
    throw new RangeError('Выберите лес, руины или пещеру.')
  const { size, density } = template ?? options
  if (typeof size !== 'string' || !Object.hasOwn(sizes, size)) throw new RangeError('Неизвестный размер карты.')
  if (typeof seed !== 'string' || seed.length > 128 || !seed.trim() || [...seed].length > 64 ||
    /[\p{Cc}\p{Cs}\u2028\u2029]/u.test(seed)) throw new RangeError('Для зерна карты укажите от 1 до 64 печатных символов.')
  if (!Number.isInteger(density) || density < 0 || density > 100) throw new RangeError('Плотность должна быть целым числом от 0 до 100.')
  if (!Number.isInteger(count) || count < 1 || count > 8) throw new RangeError('Для выхода на карту выберите от 1 до 8 фигур.')
}

// Любой начальный отрезок строя связан даже на квадратной сетке без диагоналей.
const formation = [[2, 0], [1, 0], [2, -1], [2, 1], [1, -1], [1, 1], [3, -1], [3, 0]]

function layout(grid, size, random) {
  const [width, height] = sizes[size]
  // Для всего поля нужны только два шаблона смещений чётных и нечётных рядов.
  const directions = [0, 1].map(y => neighbors({ grid }, { x: 0, y })
    .filter(p => grid === 'hex' || p.x === 0 || p.y === y)
    .map(p => ({ dx: p.x, dy: p.y - y })))
  const cells = [], rows = []
  for (let y = 0; y < height; y++) {
    const row = []
    for (let x = 0; x < width; x++) {
      const edge = !x || !y || x === width - 1 || y === height - 1
      const cell = { x, y, edge, id: cells.length, near: [], code: '', reserved: false, reached: false }
      cells.push(cell)
      row.push(cell)
    }
    rows.push(row)
  }
  for (const cell of cells) {
    for (const { dx, dy } of directions[cell.y & 1]) {
      const next = rows[cell.y + dy]?.[cell.x + dx]
      if (next) cell.near.push(next)
    }
  }
  const distance = grid === 'hex' ? hexDistance : (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y)
  const innerY = () => 2 + random(height - 4)
  const start = rows[innerY()][2]
  const offset = () => Math.floor(width / 4) + 1 + random(Math.ceil(width / 10))
  const clue = rows[innerY()][offset()]
  const middle = Math.floor(height / 2)
  const otherHalf = clue.y < middle ? middle + 1 : 2
  const encounter = rows[otherHalf + random(middle - 2)][width - 1 - offset()]
  const exit = rows[innerY()][width - 1]
  const sites = [clue, encounter, exit]
  const entrance = rows[start.y][0], threshold = rows[exit.y][width - 2]
  // Резервируем всю поляну даже для одного героя. Число фигур не меняет карту.
  for (let y = start.y - 1; y <= start.y + 1; y++)
    for (let x = 1; x <= 3; x++) rows[y][x].reserved = true
  for (const c of [entrance, threshold, ...sites]) c.reserved = true
  return { grid, rows, cells, width, height, distance, start, sites, threshold, random }
}

// После сглаживания ранжируем значения: ползунок управляет долей зарослей
// или скал, а границы пятен не перескакивают при изменении плотности.
function patches({ cells, random }) {
  let noise = cells.map(() => random(65536))
  for (let pass = 0; pass < 3; pass++) {
    noise = cells.map(({ id, near }) => {
      let sum = noise[id] * 2
      for (const other of near) sum += noise[other.id]
      return Math.round(sum / (near.length + 2))
    })
  }
  const order = [...cells].sort((a, b) => noise[a.id] - noise[b.id])
  const rank = new Float64Array(cells.length)
  order.forEach((c, i) => { rank[c.id] = i / cells.length })
  return rank
}

// Каждый шаг сокращает расстояние. Не выходим из полосы между двумя
// опорными точками, чтобы тропа пересекала ручей именно на переправе.
function link({ distance, random }, points, paint) {
  let cell = points[0]
  paint(cell)
  for (const to of points.slice(1)) {
    const min = Math.min(cell.x, to.x), max = Math.max(cell.x, to.x)
    while (cell !== to) {
      const next = distance(cell, to) - 1
      const choices = cell.near.filter(c => c.x >= min && c.x <= max && distance(c, to) === next)
      // Если можно идти и вдоль ряда, и поперёк, распределяем подъём
      // по всему пути, а не оставляем прямой отрезок вдоль края карты.
      if (choices.length === 2 && choices[0].y !== choices[1].y) {
        const across = random(next + 1) < Math.abs(cell.y - to.y)
        cell = choices.find(c => (c.y !== cell.y) === across)
      } else cell = choices[random(choices.length)]
      paint(cell)
    }
  }
}

function forest(map, density) {
  const { rows, cells, start, sites: [clue, encounter], threshold, random, height, width, distance } = map
  const growth = patches(map)
  const clearings = [clue, encounter, start]
  for (const c of cells) {
    const shade = growth[c.id] - (c.edge ? .2 : 0) - density * .51
    c.code = shade < .09 ? 't' : shade < .29 ? 'h' : 'g'
    if (c.reserved || clearings.some(p => distance(c, p) <= 1 + random(2))) c.code = 'g'
  }

  const middle = Math.floor(width / 2), bend = Math.floor(width / 12)
  const west = middle - bend, east = middle + bend
  const north = 1 + random(Math.floor(height / 3))
  const south = height - 2 - random(Math.floor(height / 3))
  const [bridge, ford] = random(2) ? [north, south] : [south, north]
  const crossing = y => [clue, rows[y][west - 1], rows[y][east + 1], encounter]
  // У брода можно обойти мост по менее заметной заросшей тропе.
  link(map, crossing(ford), c => { if (c.code === 't') c.code = 'h' })
  link(map, [start, ...crossing(bridge), threshold], c => { c.code = 'p' })
  let x = west + random(east - west + 1)
  for (let y = 0; y < height; y++) {
    const next = Math.min(east, Math.max(west, x + random(3) - 1))
    for (let i = Math.min(x, next); i <= Math.max(x, next); i++)
      rows[y][i].code = y === bridge ? 'b' : y === ford ? 'v' : 'w'
    x = next
  }
}

function cave(map, density) {
  const { cells, rows, height, start, random, distance, sites: [clue, encounter], threshold } = map
  const stone = patches(map), damp = patches(map)
  const chambers = [start, clue, encounter, threshold]
  const carve = c => { c.tunnel = true }
  link(map, chambers, carve)
  // Боковые полости, одна из них пробита насквозь. Неровные края зависят
  // от той же породы, что и узкие места в главном ходе.
  for (let i = 0; i < 3; i++) {
    const a = chambers[i], b = chambers[i + 1]
    const y = 2 + random(Math.floor(height / 3))
    const pocket = rows[a.y + b.y < height ? height - 1 - y : y][Math.floor((a.x + b.x) / 2)]
    link(map, i === 1 ? [a, pocket, b] : [random(2) ? a : b, pocket], carve)
    chambers.push(pocket)
  }
  for (const c of cells) {
    const radius = Math.max(1, height / 7 + 1.5 - density * 1.35 - stone[c.id] * 1.3)
    const open = c.reserved || (!c.edge && (c.tunnel || stone[c.id] < .51 - density * .44 ||
      (stone[c.id] < .32 && c.near.some(p => p.tunnel)) || chambers.some(p => distance(c, p) <= radius)))
    c.code = !open ? 'r' : damp[c.id] < .09 ? 'l' : damp[c.id] > .89 - density * .1 ? 's' : 'c'
  }
}

function ruins(map, density) {
  const { cells, rows, width, height, random, sites: [clue, encounter] } = map
  for (const c of cells) c.code = c.edge && !c.reserved ? 'x' : 'f'
  // В каждом зале оставляем хотя бы 3×3 клетки. Сначала делим обе половины
  // на комнаты, затем ставим дверь там, где с обеих сторон есть пол.
  function divide(left, top, right, bottom, first = false) {
    const cuts = []
    function offer(vertical, min, max, from, to) {
      for (let at = min + 3; at <= max - 3; at++) {
        if (first && (!vertical || at <= clue.x || at >= encounter.x)) continue
        const line = []
        for (let i = from; i <= to; i++) line.push(vertical ? rows[i][at] : rows[at][i])
        if (!line.some(c => c.reserved)) cuts.push({ vertical, at, line })
      }
    }
    if (!first && right - left < 8 && bottom - top < 8 && random(2)) {
      if (!random(3)) {
        for (let y = top; y <= bottom; y++)
          for (let x = left; x <= right; x++) rows[y][x].courtyard = true
      }
      return
    }
    offer(true, left, right, top, bottom)
    offer(false, top, bottom, left, right)
    if (!cuts.length) return
    const { vertical, at, line } = cuts[random(cuts.length)]
    for (const c of line) c.code = 'x'
    if (vertical) {
      divide(left, top, at - 1, bottom)
      divide(at + 1, top, right, bottom)
    } else {
      divide(left, top, right, at - 1)
      divide(left, at + 1, right, bottom)
    }
    const openings = line.filter(({ x, y }) => vertical
      ? rows[y][x - 1].code === 'f' && rows[y][x + 1].code === 'f'
      : rows[y - 1][x].code === 'f' && rows[y + 1][x].code === 'f')
    const door = openings[random(openings.length)]
    door.code = 'd'
    const distant = openings.filter(c => map.distance(c, door) > 6)
    if (distant.length) distant[random(distant.length)].code = 'd'
    for (const c of openings) {
      if (c.code !== 'd' && map.distance(c, door) > 2 && random(100) < 38 * (1 - density)) c.code = 'u'
    }
  }
  divide(1, 1, width - 2, height - 2, true)
  const rubble = patches(map)
  for (const c of cells) {
    if (c.reserved || c.code !== 'f') continue
    // Вокруг каждой колонны оставляем обход, в том числе у дверей.
    const { x, y } = c
    const pillar = !c.courtyard && rubble[c.id] < density * .42 &&
      [y - 1, y, y + 1].every(j => [x - 1, x, x + 1].every(i => ['f', 'u'].includes(rows[j][i].code)))
    if (pillar) c.code = 'k'
    else if (rubble[c.id] > .93 - density * .17) c.code = 'u'
    else if (c.courtyard) c.code = 'g'
  }
}

function openGround({ cells, random }, density) {
  for (const cell of cells) cell.code = 'f'
  if (!density) return
  const free = cells.filter(c => !c.reserved)
  const blocked = new Uint8Array(cells.length)
  const connected = passageCheck(cells.map(c => c.near), blocked)
  // Доля препятствий растёт до трети поля. При той же карте увеличение
  // плотности только добавляет новые преграды к уже видимым.
  let count = Math.ceil(free.length * density / 3)
  for (let i = 0; i < free.length && count; i++) {
    const pick = i + random(free.length - i)
    const cell = free[pick]
    free[pick] = free[i]
    if (connected(cell)) {
      blocked[cell.id] = 1
      cell.code = 'x'
      count--
    }
  }
}

function connect(map, biome) {
  const { cells, start } = map
  const floor = { forest: 'g', ruins: 'f', cave: 'c', open: 'f' }[biome]
  for (const c of cells) if (c.reserved) c.code = c.courtyard ? 'g' : floor

  // Опорные ходы уже соединяют все цели. Закрываем оставшиеся за зарослями
  // и скалами изолированные карманы одним обходом от входа.
  const queue = [start]
  start.reached = true
  for (let i = 0; i < queue.length; i++) {
    for (const next of queue[i].near) {
      if (next.reached || !materials[next.code][0]) continue
      next.reached = true
      queue.push(next)
    }
  }
  const wall = { forest: 't', ruins: 'x', cave: 'r', open: 'x' }[biome]
  for (const c of cells) if (!c.reached && materials[c.code][0]) c.code = wall
  return floor
}

function finish(map, floor, story, starts) {
  const { rows } = map
  const legend = {}
  const sites = map.sites.map((c, i) => {
    const [label, secret] = story[i + 1]
    const code = String(i + 1)
    const kind = i === 2 ? 'road' : materials[floor][1]
    legend[code] = { label, kind, color: ['#e1ab36', '#ba5842', '#19867a'][i], badge: '№' + code }
    c.code = code
    return { x: c.x, y: c.y, label, secret }
  })
  const terrain = rows.map(row => row.map(({ code }) => {
    if (!Object.hasOwn(legend, code)) {
      const [, kind, color, label, opaque] = materials[code]
      legend[code] = { label, kind, color, ...(opaque === false && { opaque }) }
    }
    return materials[code]?.[0] ?? 1
  }))
  const landscape = { rows: rows.map(row => row.map(c => c.code).join('')), legend }
  return { terrain, landscape, starts, sites, title: story[0] }
}

// Синхронно, без состояния между вызовами. Для игрока достаточно terrain
// и landscape. Ведущий хранит sites отдельно от публичного проекта.
export function generateLocation(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw new TypeError('Нужны параметры карты.')
  validate(options)
  const { grid, seed, count, template } = options
  const { size, density } = template ?? options
  const biome = template ? layouts[template.layout] : options.biome
  const random = generator(biome + '/' + seed)
  const story = biome === 'open' ? null : stories[biome][random(stories[biome].length)]
  const map = layout(grid, size, random)
  const paint = { forest, cave, ruins, open: openGround }[biome]
  paint(map, density / 100)
  const floor = connect(map, biome)
  const party = formation.map(([x, dy]) => ({ x, y: map.start.y + dy }))
  if (template) return fillTemplate(map, party, count, template, materials, part => generator(part + '/' + seed))
  return finish(map, floor, story, party.slice(0, count))
}
