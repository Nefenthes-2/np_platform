// The map can be much larger than the screen. Rasterise only nearby blocks,
// retaining the HTML buttons for focus, targeting, hover, portraits and marks.
// This layer has no pointer handling, rules, visibility calculation or game state.
import { hexPath, sight } from './camera.js'
import { cellBox, gridSize, hexHeight, isHex, rowStep } from '../../engine/grid.js'
import { cellLabel, fontSize } from './cell-labels.js'
import { symbolPath } from './widgets.js'

// The image is a local asset delivered to this viewer. A portrait with the
// same id must never accidentally unmask a player map after a board switch.
export function backgroundSource({ view, portraits }) {
  const map = view?.map, id = map?.background
  if (!id || !Object.hasOwn(portraits ?? {}, id) || (view.role !== 'gm' && map.fog)) return
  const src = portraits[id]
  if (typeof src !== 'string' || !/^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(src)) return
  if (map.tiles.some(row => row.includes(null)) || map.fog?.rows.some(row => row.includes('0'))) return
  return src
}

// Outline only the outer edges. The number of vertices is proportional
// to the perimeter, independent of the zoom or the number of tiles inside.
export function boardOutline(map) {
  if (!isHex(map)) return ''
  const w = map.tiles[0].length, h = map.tiles.length
  const { width, height } = gridSize(map, w, h)
  const points = []
  function add(x, y) {
    points.push((x / width * 100).toFixed(6) + '% ' + (y / height * 100).toFixed(6) + '%')
  }
  for (let x = 0; x < w; x++) {
    add(x, hexHeight / 4)
    add(x + .5, 0)
  }
  for (let y = 0; y < h; y++) {
    const right = w + (y & 1) / 2
    add(right, y * rowStep + hexHeight / 4)
    add(right, y * rowStep + rowStep)
  }
  for (let x = w - 1; x >= 0; x--) {
    const left = x + ((h - 1) & 1) / 2
    add(left + .5, height)
    add(left, height - hexHeight / 4)
  }
  for (let y = h - 1; y > 0; y--) {
    add((y & 1) / 2, y * rowStep + hexHeight / 4)
    add(((y - 1) & 1) / 2, y * rowStep)
  }
  return 'polygon(' + points.join(',') + ')'
}

export function backgroundLayer(board, refresh) {
  let image, source, shape
  function clear() {
    image?.remove()
    image = source = shape = undefined
    board.classList.remove('rn-has-background')
  }
  function update(status) {
    const src = backgroundSource(status)
    if (!src) {
      if (source) clear()
      return
    }
    const map = status.view.map
    const key = [isHex(map), map.tiles[0].length, map.tiles.length].join('/')
    if (source === src && shape === key && (!image || image.parentNode === board)) return
    clear()
    source = src
    shape = key
    const node = image = document.createElement('img')
    node.alt = ''
    node.draggable = false
    node.className = 'rn-map-background'
    node.style.clipPath = boardOutline(map)
    node.addEventListener('error', () => {
      if (image !== node) return
      node.remove()
      image = undefined
      board.classList.remove('rn-has-background')
      refresh()
    }, { once: true })
    node.src = src
    board.prepend(node)
    board.classList.add('rn-has-background')
  }
  return { update, clear, active: () => !!image }
}

// Keep the raster at roughly 400 CSS pixels per block at typical zoom.
const span = size => size < 36 ? 16 : 8
function unexplored(rows, bx, by, columns, count) {
  for (let j = by; j < by + count; j++) {
    const slice = rows[j].slice(bx, bx + columns)
    if (slice.includes('1') || slice.includes('2')) return false
  }
  return true
}
const sprites = new Map()
function symbol(ctx, kind, blocked, size) {
  const name = kind === 'water-base' ? 'waves' : 'land-' + kind
  if (!sprites.has(name)) sprites.set(name, new Path2D(symbolPath(name)))
  const scale = size * (kind === 'grass' ? .61 : .71) / 24
  ctx.save()
  ctx.translate(size / 2 - 12 * scale, size / 2 - 12 * scale)
  ctx.scale(scale, scale)
  ctx.lineWidth = 1.45
  ctx.lineCap = ctx.lineJoin = 'round'
  ctx.strokeStyle = blocked ? '#fff3cdaf' : kind === 'grass' ? '#d7eda642' : kind === 'forest' ? '#bfdea789'
    : ['road', 'sand', 'snow'].includes(kind) ? '#30261483' : '#fff5cb80'
  if (kind === 'forest') {
    ctx.fillStyle = '#112f24a6'
    ctx.fill(sprites.get(name))
  }
  ctx.stroke(sprites.get(name))
  ctx.restore()
}

// Draw each shared boundary once. A square owns its top and left edge.
// Two half-width strokes on opposite sides of a hex edge make a fine
// two-tone line that remains visible on both dark and light artwork.
function pictureGrid(ctx, size, height, hex, density) {
  if (!hex) {
    const line = Math.max(1, Math.round(density))
    ctx.fillStyle = '#07181b88'
    ctx.fillRect(0, 0, size, line)
    ctx.fillRect(0, line, line, height - line)
    return
  }
  ctx.lineWidth = 1.8 * density
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(0, height * .75)
  ctx.lineTo(0, height * .25)
  ctx.lineTo(size * .5, 0)
  ctx.lineTo(size, height * .25)
  ctx.strokeStyle = '#ffefbc96'
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(size, height * .25)
  ctx.lineTo(size, height * .75)
  ctx.lineTo(size * .5, height)
  ctx.lineTo(0, height * .75)
  ctx.strokeStyle = '#061419c2'
  ctx.stroke()
}

function stamp(size, kind, color, blocked, light, occupied, hex, backdrop, density) {
  const bitmap = document.createElement('canvas')
  bitmap.width = size
  const height = bitmap.height = hex ? Math.ceil(size * hexHeight) : size
  const ctx = bitmap.getContext('2d', { alpha: hex || backdrop })
  if (!ctx || ctx.isContextLost?.()) throw Error('Canvas unavailable')
  if (hex) {
    hexPath(ctx, 0, 0, size, height)
    ctx.clip()
  }
  // Keep the author's image legible. Obstacles get a faint tint and
  // hatching, never an opaque terrain sprite over the drawing.
  ctx.fillStyle = !light ? '#091417' : backdrop ? (blocked ? '#0c18232e' : '#06181907') : color
  ctx.fillRect(0, 0, size, height)
  if (light) {
    if (!backdrop) {
      const gradient = ctx.createLinearGradient(0, 0, size, size)
      gradient.addColorStop(0, '#fffceb09')
      gradient.addColorStop(1, '#0616144a')
      ctx.fillStyle = gradient
      ctx.fillRect(0, 0, size, height)
    }
    if (blocked) {
      ctx.strokeStyle = backdrop ? '#0a101946' : '#09111352'
      ctx.lineWidth = backdrop ? Math.max(1, size / 45) : 2
      ctx.beginPath()
      const spacing = backdrop ? Math.max(7, size / 5) : Math.max(6, size / 6)
      for (let i = 0; i <= size + height; i += spacing) {
        ctx.moveTo(0, i)
        ctx.lineTo(i, 0)
      }
      ctx.stroke()
    }
    if (!backdrop && !occupied && kind) {
      ctx.save()
      ctx.translate(0, (height - size) / 2)
      symbol(ctx, kind, blocked, size)
      ctx.restore()
    }
    if (light === 1) {
      ctx.fillStyle = '#0716219e'
      ctx.fillRect(0, 0, size, height)
    }
  }
  if (backdrop) {
    pictureGrid(ctx, size, height, hex, density)
    return bitmap
  }
  ctx.lineWidth = 1
  ctx.strokeStyle = light === 2 ? '#06191272' : '#14212488'
  if (hex) {
    hexPath(ctx, .5, .5, size - 1, height - 1)
    ctx.stroke()
  } else ctx.strokeRect(.5, .5, size - 1, size - 1)
  if (light && size > 35) {
    ctx.strokeStyle = '#eee6bf15'
    if (hex) {
      hexPath(ctx, 1.5, 1.5, size - 3, height - 3)
      ctx.stroke()
    } else ctx.strokeRect(1.5, 1.5, size - 3, size - 3)
  }
  return bitmap
}

function caption(ctx, x, y, size, font, value, light, hex) {
  ctx.font = 'bold ' + font + 'px "Segoe UI", sans-serif'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'right'
  const width = Math.min(size - 7, hex ? size * .72 : size, Math.ceil(ctx.measureText(value).width))
  const right = x + (hex ? (size + width) / 2 : size - 4)
  const bottom = y + (hex ? Math.round(size * hexHeight * .78) : size - 2)
  ctx.fillStyle = '#061819d6'
  ctx.fillRect(right - width - 2, bottom - font - 3, width + 4, font + 3)
  ctx.fillStyle = light === 1 ? '#aabeb8' : '#dfefdc'
  ctx.fillText(value, right, bottom - (font + 3) / 2, width)
}

export function terrainLayer(board, fallback) {
  const blocks = new Map(), stamps = new Map()
  let unit, pixels, hex, backdrop, unavailable = false
  function reset() {
    for (const item of blocks.values()) item.canvas.remove()
    blocks.clear()
    stamps.clear()
    board.classList.remove('rn-raster')
    unit = pixels = 0
  }

  function make(x, y, columns, rows, map) {
    const canvas = document.createElement('canvas')
    canvas.setAttribute('aria-hidden', 'true')
    // Blocks always start on an even row. Their transparent shoulder
    // overlaps the adjacent block without covering its last half cell.
    const origin = cellBox(map, { x, y }, unit)
    const extent = gridSize(map, columns, rows)
    canvas.style.left = origin.x + 'px'
    canvas.style.top = origin.y + 'px'
    canvas.style.width = extent.width * unit + 'px'
    canvas.style.height = extent.height * unit + 'px'
    canvas.width = Math.ceil(extent.width * pixels)
    canvas.height = Math.ceil(extent.height * pixels)
    const ctx = canvas.getContext('2d', { alpha: hex || backdrop })
    if (!ctx || ctx.isContextLost?.()) throw Error('Canvas unavailable')
    canvas.addEventListener('contextlost', () => {
      if (!board.contains(canvas)) return
      unavailable = true
      reset()
      fallback()
    }, { once: true })
    board.append(canvas)
    return { canvas, ctx, painted: [], tiles: hex ? [] : null }
  }

  function draw(viewport, width, height, size, generation, map, legend, pieces, mode, image = false) {
    // Limit both the number of canvases and the backing store on high-DPI screens.
    const raw = Math.max(12, Math.round(size * Math.min(2, window.devicePixelRatio || 1)))
    const enabled = width * height >= 400 && size <= 72 && typeof Path2D === 'function'
    if (unit && (!enabled || unit !== size || raw !== pixels || hex !== isHex(map) || backdrop !== image)) reset()
    if (!enabled) return false
    hex = isHex(map)
    backdrop = image
    unit = size
    pixels = raw
    if (!board.classList.contains('rn-raster')) board.classList.add('rn-raster')
    const visible = new Set()
    const block = span(size)
    const font = Math.round(fontSize(size) * pixels / size)
    const { x0, x1, y0, y1 } = viewport
    for (let by = y0 - y0 % block; by < y1; by += block) {
      for (let bx = x0 - x0 % block; bx < x1; bx += block) {
        const id = by * width + bx
        const columns = Math.min(block, width - bx), rows = Math.min(block, height - by)
        // Uniform fog is part of the grid background. Never allocate or
        // retain a bitmap for an entirely unexplored block.
        if (map.fog && unexplored(map.fog.rows, bx, by, columns, rows)) continue
        visible.add(id)
        let item = blocks.get(id)
        if (!item) {
          item = make(bx, by, columns, rows, map)
          blocks.set(id, item)
        }
        if (item.generation === generation) continue
        const { ctx, painted } = item
        let dirty = false
        for (let j = 0; j < rows; j++) for (let i = 0; i < columns; i++) {
          const x = bx + i, y = by + j
          const light = sight(map, x, y)
          const surface = light ? legend.get(map.landscape?.rows[y]?.[x]) : null
          const cost = light ? map.tiles[y][x] : null
          const entity = light === 2 && pieces.has(x + ',' + y)
          const kind = surface?.kind ?? (!cost ? 'wall' : cost !== 1 ? 'water-base' : '')
          const color = surface?.color ?? (!cost ? '#171e21' : cost !== 1 ? '#25565f' : '#364d44')
          const variant = !light ? 'hidden' : backdrop ? [!cost, light].join('/') : [kind, color, !cost, light, entity].join('/')
          const label = cellLabel(mode, { cost, surface, light, entity, x, y }, size, backdrop)
          const state = variant + ':' + label
          const slot = j * block + i
          if (painted[slot] === state) continue
          if (!stamps.has(variant)) {
            if (stamps.size >= 96) stamps.delete(stamps.keys().next().value)
            stamps.set(variant, stamp(pixels, kind, color, !cost, light, entity, hex, backdrop, pixels / size))
          }
          const sprite = stamps.get(variant)
          if (hex) {
            item.tiles[slot] = { sprite, label, light }
            dirty = true
          } else {
            if (backdrop) ctx.clearRect(i * pixels, j * pixels, pixels, pixels)
            ctx.drawImage(sprite, i * pixels, j * pixels)
            if (label) caption(ctx, i * pixels, j * pixels, pixels, font, label, light)
          }
          painted[slot] = state
        }
        // Clearing the rectangle of one hex would erase parts of its
        // neighbours. Recompose only this dirty block from cached stamps.
        if (dirty) {
          ctx.clearRect(0, 0, item.canvas.width, item.canvas.height)
          for (let j = 0; j < rows; j++) for (let i = 0; i < columns; i++) {
            const { sprite, label, light } = item.tiles[j * block + i]
            const x = (i + (j & 1) / 2) * pixels, y = j * rowStep * pixels
            ctx.drawImage(sprite, x, y, pixels, hexHeight * pixels)
            if (label) caption(ctx, x, y, pixels, font, label, light, true)
          }
        }
        item.generation = generation
      }
    }
    for (const [id, item] of blocks) if (!visible.has(id)) {
      item.canvas.remove()
      blocks.delete(id)
    }
    return true
  }
  return {
    reset,
    draw(...args) {
      if (unavailable) return false
      try { return draw(...args) }
      catch {
        // A failed allocation may coincide with losing control of a hero.
        // Discard all previous pixels before switching to ordinary DOM cells.
        unavailable = true
        reset()
        return false
      }
    },
  }
}
