// Authoring helper. The finished project only needs the JSON it emits.
export const stops = [
  ['north', 'Северный перевал', 67, 14],
  ['ruin', 'Арка в чаще', 112, 32],
  ['coast', 'Южная пристань', 95, 78],
  ['reed', 'Камышовый мыс', 36, 79],
]

const kinds = {
  g: ['Луг', 'grass', 1], f: ['Густой лес', 'forest', 2, true],
  w: ['Вода', 'water', 0, false], r: ['Скалы', 'rock', 0, true],
  d: ['Тракт', 'road', 1], b: ['Мост', 'bridge', 1], s: ['Песок', 'sand', 2],
  m: ['Болото', 'marsh', 3], n: ['Снег', 'snow', 2],
  p: ['Двор', 'floor', 1], x: ['Каменная стена', 'wall', 0, true],
  u: ['Развалины', 'ruins', 2],
}

function generator(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
}

// Bilinear interpolation makes connected groves and ridges. Rivers and
// authored roads are placed separately to keep the landmarks reachable.
function noise(random, width, height, size) {
  const values = Array.from({ length: 2 + Math.floor(height / size) },
    () => Array.from({ length: 2 + Math.floor(width / size) }, random))
  const mix = (a, b, t) => a + (b - a) * t
  return (x, y) => {
    const i = Math.floor(x / size), j = Math.floor(y / size)
    const t = x / size - i
    return mix(mix(values[j][i], values[j][i + 1], t),
      mix(values[j + 1][i], values[j + 1][i + 1], t), y / size - j)
  }
}

export function expeditionMap(seed = 37109) {
  const width = 128, height = 96
  const random = generator(seed)
  const elevation = noise(random, width, height, 11)
  const trees = noise(random, width, height, 6)
  const stream = y => Math.round(22 + Math.sin((y - 47) / 8) * 3 + Math.sin((y - 47) / 19) * 4)
  const lake = (x, y) => Math.hypot((x - 76) / 15, (y - 57) / 11)
  const map = Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => {
    const altitude = elevation(x, y)
    const moisture = trees(x, y)
    const rough = altitude + 0.1 * (random() - 0.5)
    if (lake(x, y) < 0.84 + 0.28 * moisture || Math.abs(x - stream(y)) <= 1) return 'w'
    if (lake(x, y) < 1.16 || Math.abs(x - stream(y)) <= 2) return 's'
    if (rough > (y < 18 ? 0.64 : 0.84)) return 'r'
    if (y + 6 * moisture < 21) return 'n'
    if (x > 53 && y > 85 + moisture * 7) return 'w'
    if (x > 53 && y > 82 + moisture * 7) return 's'
    if (x < 55 && y > 61 && moisture > 0.38) return 'm'
    if (moisture > 0.66 || (x > 91 && y < 49 && moisture > 0.43)) return 'f'
    if (x > 95 && y > 62 && rough < 0.55) return 's'
    return 'g'
  }))
  const rect = (x, y, w, h, tile) => {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) map[j][i] = tile
  }
  function road(points) {
    for (let i = 1; i < points.length; i++) {
      let [x, y] = points[i - 1]
      const [toX, toY] = points[i]
      const dx = Math.abs(toX - x), dy = Math.abs(toY - y)
      const mark = () => { map[y][x] = ['w', 'b'].includes(map[y][x]) ? 'b' : 'd' }
      let balance = 0
      mark()
      while (x !== toX || y !== toY) {
        if (x !== toX && (y === toY || balance <= 0)) { x += Math.sign(toX - x); balance += dy }
        else { y += Math.sign(toY - y); balance -= dx }
        mark()
      }
    }
  }
  road([[3,47],[46,47],[58,39],[90,39],[105,32],[122,32]])
  road([[12,47],[12,24],[26,24],[47,14],[67,14],[77,21],[88,21],[105,32]])
  road([[67,14],[67,25],[57,39],[57,60],[49,68],[36,79],[11,79],[12,47]])
  road([[36,79],[48,79],[61,73],[80,73],[95,78],[101,73],[111,73],[111,32]])
  road([[33,47],[33,57],[42,61],[49,68]])
  road([[95,78],[95,66],[88,60],[88,39]])
  for (const [id,,x,y] of stops) {
    rect(x - 3, y - 2, 7, 5, id === 'ruin' ? 'u' : 'p')
    rect(x - 3, y + 1, 7, 1, 'd')
    for (const side of [-2, 2]) map[y - 1][x + side] = 'x'
  }
  // Start, bridge and tower. The central crossing is two cells wide.
  rect(4, 43, 16, 10, 'g')
  rect(24, 43, 16, 9, 'g')
  rect(20, 43, 4, 9, 'w')
  rect(9, 45, 7, 5, 'p')
  rect(9, 44, 4, 1, 'x')
  rect(9, 45, 1, 2, 'x')
  rect(15, 44, 1, 2, 'x')
  rect(15, 49, 1, 2, 'x')
  rect(10, 50, 2, 1, 'x')
  rect(6, 43, 3, 2, 'f')
  rect(17, 44, 2, 1, 'f')
  rect(16, 50, 4, 2, 'm')
  rect(31, 44, 5, 6, 'u')
  rect(31, 44, 5, 1, 'x')
  rect(35, 45, 1, 2, 'x')
  rect(27, 44, 2, 2, 'f')
  rect(20, 43, 1, 9, 's')
  rect(24, 43, 1, 9, 's')
  rect(3, 47, 42, 1, 'd')
  rect(12, 48, 16, 1, 'd')
  rect(20, 47, 5, 2, 'b')
  rect(12, 43, 1, 1, 'd')
  rect(12, 49, 1, 4, 'd')
  rect(33, 48, 1, 4, 'd')
  const rows = map.map(row => row.join(''))
  const legend = Object.fromEntries(Object.entries(kinds).map(([code, [label, kind,, opaque]]) =>
    [code, { label, kind, ...(opaque === undefined ? {} : { opaque }) }]))
  const costs = map.map(row => row.map(c => kinds[c][2]))
  return { landscape: { legend, rows }, costs }
}
