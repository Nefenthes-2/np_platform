import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { imageLoader } from '../web/media-client.js'
import { imageUrl, pictureBytes, pictureCatalog, pictureIds, pictureIndex } from '../packages/runner/src/pictures.js'

const layer = (texture, x, hidden) => ({ id: texture, visual: { texture }, cells: [{ x, y: 0 }], hidden })
const frame = () => ({
  sessionId: 'live', role: 'player', entities: {},
  map: { background: 'lake', fog: { rows: ['201'] },
    zones: [layer('snow', 0), layer('snow', 0), layer('ash', 2), layer('door', 0, true),
      layer('lake', 0), layer('chasm', 1), { label: 'No texture' }] },
})
const snow = { mime: 'image/png', data: Buffer.from([8, 24, 21, 60]).toString('base64') }

test('Only visible zone textures enter the picture catalogue, once per id', () => {
  const view = frame()
  const catalog = pictureCatalog()
  const assets = { snow }
  for (const id of ['ash', 'lake', 'door', 'chasm'])
    Object.defineProperty(assets, id, { get() { assert.fail(id) } })
  catalog.load(assets)
  assert.deepEqual(catalog.portraits(view), { snow: imageUrl(snow) })
  view.role = 'gm'
  delete view.map.fog
  assert.deepEqual([...pictureIds(view)], ['lake', 'snow', 'ash', 'door', 'chasm'])
})

test('A previous texture cannot be read or published after a visibility change', async () => {
  const view = frame(), local = { view, portraits: { snow: imageUrl(snow) } }
  const visible = pictureIndex(local)
  const { sha256 } = visible.snow
  assert.ok(pictureBytes(local, 'snow', sha256))
  const updates = []
  let finish
  const loader = imageLoader({ read: () => new Promise(resolve => { finish = resolve }),
    update: (...args) => updates.push(args), report: assert.fail })
  assert.deepEqual(loader.show({ view, portraits: visible }, 'a'), {})
  view.map.fog.rows = ['101']
  assert.deepEqual(pictureIndex(local), {})
  assert.equal(pictureBytes(local, 'snow', sha256), undefined)
  assert.deepEqual(loader.show({ view, portraits: {} }, 'b'), {})
  finish(Buffer.from(snow.data, 'base64'))
  await tick()
  assert.deepEqual(updates, [])
  assert.throws(() => loader.show({ view, portraits: visible }, 'c'), /Неизвестное изображение/)
  loader.clear()
})
