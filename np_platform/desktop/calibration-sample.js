// A self-contained printed plan for the calibration exercise. The learner
// and the desktop capture use exactly the same bytes. No local art is read.
import { deflateSync } from 'node:zlib'

function block(name, bytes = Buffer.alloc(0)) {
  const part = Buffer.alloc(12 + bytes.length)
  part.writeUInt32BE(bytes.length)
  part.write(name, 4)
  bytes.copy(part, 8)
  let crc = -1
  for (const byte of part.subarray(4, -4)) {
    crc ^= byte
    for (let n = 0; n < 8; n++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  part.writeUInt32BE(~crc >>> 0, part.length - 4)
  return part
}

const width = 740, height = 436
const stride = width * 3 + 1
const dark = 0x433e2f
const mix = (a, b) => ((a & 0xfefefe) + (b & 0xfefefe)) >>> 1

function field(x, y, bank, trail) {
  const edge = Math.min(x - 10, y - 8, 730 - x, 428 - y)
  if (edge < 0) return edge === -4 || edge === -7 ? 0xaa8a52 : 0x243b3a
  let color = 0xe9dfb6
  const road = Math.abs(y - trail)
  const river = Math.abs(x - bank)
  if (road < 13) color = road > 10 ? 0xb19a71 : 0xd5b583
  if (river < 43) {
    color = river > 36 ? 0xc3b082 : river > 33 ? 0x496b63 : river > 25 ? 0x87b2a1 : 0x69a1a1
    if (river < 25 && (y + Math.round(bank) + x * 3) % 79 === 0) color = 0xc5ddc1
    if (road < 17) color = road > 13 || (x % 8 === 0 && road <= 12) ? 0x725133 : 0xd59859
  }
  const row = Math.floor((y - 10) / 26)
  const dx = (x + (row % 2) * 11 - 12) % 22 - 11, dy = y - 10 - row * 26
  const cx = x - dx, cy = y - dy + 12
  const corner = Math.min(cx + cy - 20, 750 - cx + cy, cx + 420 - cy, 1150 - cx - cy)
  if (corner < 180 && cx >= 20 && cx < 720 && cy > 12 && cy < 415 && (cx < 500 || cy < 115 || cy > 220)) {
    if (Math.abs(dx) < 2 && dy > 16 && dy < 24) color = 0x6a5939
    for (const peak of [8, 2]) {
      const t = dy - peak
      if (t <= 12 && Math.abs(dx) <= t * .63)
        color = t === 12 || Math.abs(dx) > t * .63 - 1 ? 0x395b45 : dx < 0 ? 0x719353 : 0x577d4f
    }
  }
  const line = (x - 10) % 30 === 0 || (y - 8) % 30 === 0
  if (line) color = mix(color, dark)
  const mark = Math.min((x - 220) ** 2 + (y - 128) ** 2, (x - 370) ** 2 + (y - 278) ** 2)
  if (mark >= 49 && mark <= 144) color = mark <= 64 || mark >= 121 ? 0xfff9d1 : 0xaf3122
  if (mark < 49 && line) return 0x6e1d17
  return color
}

export const gridSteps = ['ca61-file', 'ca61-sample']

export function gridSample() {
  const pixels = Buffer.alloc(stride * height)
  const path = Array.from({ length: width }, (_, x) => 223 - 53 * Math.sin(x / 88) - .13 * (x - 350))
  for (let y = 0; y < height; y++) {
    const bank = 525 + 40 * Math.sin(y / 64) + 10 * Math.cos(y / 27)
    for (let x = 0; x < width; x++) pixels.writeUIntBE(field(x, y, bank, path[x]), y * stride + 1 + x * 3, 3)
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 2
  const bytes = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'),
    block('IHDR', header), block('IDAT', deflateSync(pixels)), block('IEND')])
  return { name: 'field-grid.png', bytes }
}
