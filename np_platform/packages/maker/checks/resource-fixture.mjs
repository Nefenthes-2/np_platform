// Deterministic, compressible, single-channel PNG. Verifies that the visual
// path handles a 3840 × 2160 canvas without resizing the original to 384px.
import { deflateSync } from 'node:zlib'
import { example } from '../../../desktop/examples.js'

function chunk(name, body = Buffer.alloc(0)) {
  const block = Buffer.alloc(12 + body.length)
  block.writeUInt32BE(body.length)
  block.write(name, 4)
  body.copy(block, 8)
  let checksum = 0xffffffff
  for (const byte of block.subarray(4, -4)) {
    checksum ^= byte
    for (let bit = 0; bit < 8; bit++) checksum = (checksum >>> 1) ^ (checksum & 1 ? 0xedb88320 : 0)
  }
  block.writeUInt32BE((checksum ^ 0xffffffff) >>> 0, block.length - 4)
  return block
}

export function testImage(name, shade, width = 32, height = 32) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  const pixels = Buffer.alloc((width + 1) * height, shade)
  for (let y = 0; y < height; y++) pixels[y * (width + 1)] = 0
  const bytes = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)), chunk('IEND')])
  return { name, data: bytes.toString('base64'), mime: 'image/png' }
}

export async function illustratedProject() {
  const source = await example('lighthouse')
  const face = testImage('Портрет.png', 100)
  source.assets = {
    face, twin: { ...face, name: 'Другой портрет.png' },
    coast: testImage('Берег.png', 120, 3840, 2160),
  }
  source.campaign.ui.entities.ira.portrait = 'face'
  source.campaign.ui.entities.lev.portrait = 'twin'
  source.campaign.scene.map.background = 'coast'
  source.cover = 'face'
  return source
}
