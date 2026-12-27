// The map can be much larger than the screen. Rasterise only nearby blocks,
// retaining the HTML buttons for focus, targeting, hover, portraits and marks.
// This layer has no pointer handling, rules, visibility calculation or game state.
import { sight } from './camera.js'
import { cellLabel, fontSize } from './cell-labels.js'
import { symbolPath } from './widgets.js'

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

function stamp(size, kind, color, blocked, light, occupied) {
  const bitmap = document.createElement('canvas')
  bitmap.width = bitmap.height = size
  const ctx = bitmap.getContext('2d', { alpha: false })
  ctx.fillStyle = light ? color : '#091417'
  ctx.fillRect(0, 0, size, size)
  if (light) {
    const gradient = ctx.createLinearGradient(0, 0, size, size)
    gradient.addColorStop(0, '#fffceb09')
    gradient.addColorStop(1, '#0616144a')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, size, size)
    if (blocked) {
      ctx.strokeStyle = '#09111352'
      ctx.lineWidth = 2
      ctx.beginPath()
      for (let i = 0; i <= 2 * size; i += Math.max(6, size / 6)) {
        ctx.moveTo(0, i)
        ctx.lineTo(i, 0)
      }
      ctx.stroke()
    }
    if (!occupied && kind) symbol(ctx, kind, blocked, size)
    if (light === 1) {
      ctx.fillStyle = '#0716219e'
      ctx.fillRect(0, 0, size, size)
    }
  }
  ctx.lineWidth = 1
  ctx.strokeStyle = light === 2 ? '#06191272' : '#14212488'
  ctx.strokeRect(.5, .5, size - 1, size - 1)
  if (light && size > 35) {
    ctx.strokeStyle = '#eee6bf15'
    ctx.strokeRect(1.5, 1.5, size - 3, size - 3)
  }
  return bitmap
}

function caption(ctx, x, y, size, font, value, light) {
  ctx.font = 'bold ' + font + 'px "Segoe UI", sans-serif'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'right'
  const width = Math.min(size - 7, Math.ceil(ctx.measureText(value).width))
  const right = x + size - 4, bottom = y + size - 2
  ctx.fillStyle = '#061819d6'
  ctx.fillRect(right - width - 2, bottom - font - 3, width + 4, font + 3)
  ctx.fillStyle = light === 1 ? '#aabeb8' : '#dfefdc'
  ctx.fillText(value, right, bottom - (font + 3) / 2, width)
}

export function terrainLayer(board, fallback) {
  const blocks = new Map(), stamps = new Map()
  let unit, pixels, unavailable = false
  function reset() {
    for (const item of blocks.values()) item.canvas.remove()
    blocks.clear()
    stamps.clear()
    board.classList.remove('rn-raster')
    unit = pixels = 0
  }

  function make(x, y, columns, rows) {
    const canvas = document.createElement('canvas')
    canvas.setAttribute('aria-hidden', 'true')
    canvas.style.left = x * unit + 'px'
    canvas.style.top = y * unit + 'px'
    canvas.style.width = columns * unit + 'px'
    canvas.style.height = rows * unit + 'px'
    canvas.width = columns * pixels
    canvas.height = rows * pixels
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx || ctx.isContextLost?.()) throw Error('Canvas unavailable')
    canvas.addEventListener('contextlost', () => {
      if (!board.contains(canvas)) return
      unavailable = true
      reset()
      fallback()
    }, { once: true })
    board.append(canvas)
    return { canvas, ctx, painted: [] }
  }

  function draw(viewport, width, height, size, generation, map, legend, pieces, mode) {
    // Limit both the number of canvases and the backing store on high-DPI screens.
    const raw = Math.round(size * Math.min(2, window.devicePixelRatio || 1))
    const enabled = width * height >= 400 && size <= 72 && typeof Path2D === 'function'
    if (unit && (!enabled || unit !== size || raw !== pixels)) reset()
    if (!enabled) return false
    unit = size
    pixels = raw
    if (!board.classList.contains('rn-raster')) board.classList.add('rn-raster')
    const visible = new Set()
    const block = span(size)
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
          item = make(bx, by, columns, rows)
          blocks.set(id, item)
        }
        if (item.generation === generation) continue
        item.generation = generation
        const { ctx, painted } = item
        for (let j = 0; j < rows; j++) for (let i = 0; i < columns; i++) {
          const x = bx + i, y = by + j
          const light = sight(map, x, y)
          const surface = light ? legend.get(map.landscape?.rows[y]?.[x]) : null
          const cost = light ? map.tiles[y][x] : null
          const entity = light === 2 && pieces.has(x + ',' + y)
          const kind = surface?.kind ?? (!cost ? 'wall' : cost !== 1 ? 'water-base' : '')
          const color = surface?.color ?? (!cost ? '#171e21' : cost !== 1 ? '#25565f' : '#364d44')
          const variant = light ? [kind, color, !cost, light, entity].join('/') : 'hidden'
          const label = cellLabel(mode, { cost, surface, light, entity, x, y }, size)
          const state = variant + ':' + label
          if (painted[j * block + i] === state) continue
          painted[j * block + i] = state
          if (!stamps.has(variant)) {
            if (stamps.size >= 96) stamps.delete(stamps.keys().next().value)
            stamps.set(variant, stamp(pixels, kind, color, !cost, light, entity))
          }
          ctx.drawImage(stamps.get(variant), i * pixels, j * pixels)
          if (label) caption(ctx, i * pixels, j * pixels, pixels,
            Math.round(fontSize(size) * pixels / size), label, light)
        }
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
