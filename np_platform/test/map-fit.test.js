import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fitMatrix, imageCutout, imageTransform, validFit } from '../packages/shared/map-fit.js'
import { blankProject, buildProject, decodeProject, decodeSave, encodeProject } from '../packages/project/index.js'
import { sample } from '../packages/project/spec/sample.js'
import { partyBytes, prepareParty } from '../desktop/party-state.js'
import { importLayer, restoreImports } from '../desktop/party-imports.js'
import { prepareImport, readImport, removeBackground } from '../desktop/import-files.js'

const fit = { x: .2, y: .1, width: .75, height: .6, angle: -12 }
const nearly = (a, b) => assert.ok(Math.abs(a - b) < 1e-10, a + ' ≠ ' + b)
function chart() {
  const source = blankProject(undefined, { width: 3, height: 2 })
  source.assets = sample().assets
  Object.assign(source.campaign.scene.map, { background: 'аватар', backgroundFit: { ...fit } })
  return source
}

test('Прямоугольник под углом занимает ровно карту, включая отличающиеся масштабы осей', () => {
  for (const angle of [0, -180, 90, 2.75, -16.3]) {
    const f = { ...fit, angle }
    const w = 2029, h = 1497
    const [a, b, c, d, x, y] = fitMatrix(f, w, h)
    for (const u of [0, .5, 1]) for (const v of [0, .45, 1]) {
      const t = angle * Math.PI / 180
      const px = f.x + u * f.width * Math.cos(t) - v * f.height * Math.sin(t) * h / w
      const py = f.y + v * f.height * Math.cos(t) + u * f.width * Math.sin(t) * w / h
      nearly(a * px + c * py + x, u)
      nearly(b * px + d * py + y, v)
    }
    const css = imageTransform(f, { naturalWidth: w, naturalHeight: h }, { width: 24, height: 18 })
    const mat = css.split('matrix(')[1].slice(0, -1).split(',').map(Number)
    nearly(mat[1] * 24, b * 18)
    nearly(mat[2] * 18, c * 24)
  }
  assert.deepEqual(fitMatrix(null, 10, 5), [1, 0, 0, 1, 0, 0])
})

test('Край рисунка учитывает поворот, смещение и контур крайних гексов', () => {
  const image = { naturalWidth: 1024, naturalHeight: 768 }
  const exact = { x: 0, y: 0, width: 1, height: 1, angle: 0 }
  assert.equal(imageCutout(undefined, image, {}, 15, 15), undefined)
  assert.equal(imageCutout(exact, image, {}, 15, 15), undefined)
  assert.equal(imageCutout({ ...exact, width: 2, x: -.5 }, image, {}, 15, 15), undefined)
  assert.equal(imageCutout(fit, { naturalWidth: 0 }, {}, 15, 15), undefined)
  const crop = { x: 42 / 1024, y: 42 / 768, width: 960 / 1024, height: 704 / 768, angle: 0 }
  for (const [i, [x, y]] of imageCutout(crop, image, {}, 15, 11).entries()) {
    nearly(x * 1024, [42, 1002, 1002, 42][i])
    nearly(y * 768, [42, 42, 746, 746][i])
  }
  for (const angle of [-90, 0, 7.5, 180]) {
    const binding = { ...fit, angle }
    const [a, b, c, d, x, y] = fitMatrix(binding, 1024, 768)
    const points = imageCutout(binding, image, { grid: 'hex' }, 4, 3)
    const ratio = 4.5
    const outline = points.map(([u, v]) => [(a * u + c * v + x) * ratio, b * u + d * v + y])
    assert.equal(outline.length, 2 * 4 + 2 * 3 + 2 * 4 + 2 * 2)
    for (const [i, left, top] of [[0, 0, .1], [1, .5, 0], [8, 4, .1], [10, 4.5, .4], [14, 3.5, 1]]) {
      nearly(outline[i][0], left)
      nearly(outline[i][1], top)
    }
  }
})

test('Оригинал подложки и привязка входят в .npprj и .npsave, гость под туманом не получает ни того ни другого', () => {
  const source = chart()
  const restored = decodeProject(encodeProject(source))
  assert.equal(restored.assets.аватар.data, source.assets.аватар.data)
  const basis = buildProject(restored)
  const { home } = prepareParty({ source: restored, basis })
  const { session } = home
  assert.deepEqual(session.view('guest').map.backgroundFit, fit)
  const { sessionId, revision } = session.view('gm')
  const result = session.dispatch('gm', { kind: 'paint', cells: [{ x: 1, y: 1 }], visibility: 'hide',
    revision, sessionId, requestId: 1 })
  assert.equal(result.ok, true, result.message)
  const state = decodeSave(partyBytes(home), basis)
  const loaded = prepareParty({ source: restored, basis, state }).home
  for (const room of [home, loaded]) {
    assert.equal(room.session.view('guest').map.background, undefined)
    assert.equal(room.session.view('guest').map.backgroundFit, undefined)
    assert.deepEqual(room.session.view('gm').map.backgroundFit, fit)
  }
})

test('Изменение картинки сбрасывает привязку, перенос всей карты и восстановление слоя сохраняют её', async () => {
  const source = chart()
  const next = readImport('other.png', await readFile(new URL('../examples/art/lighthouse.png', import.meta.url)))
  const changed = prepareImport(source, next, { key: 'image:other', background: true })
  const removed = removeBackground(source)
  for (const result of [changed, removed]) {
    const layer = importLayer(source, result.source)
    const recovered = restoreImports(source, layer.saved).source
    assert.deepEqual(recovered, result.source)
    assert.equal(recovered.campaign.scene.map.backgroundFit, undefined)
  }
  const doc = { map: source.campaign.scene.map, assets: source.assets }
  const file = readImport('map.json', Buffer.from(JSON.stringify(doc)))
  const fresh = blankProject()
  const copy = prepareImport(fresh, file, { key: 'map:map' })
  assert.deepEqual(copy.source.campaign.scene.map.backgroundFit, fit)
  const layer = importLayer(fresh, copy.source)
  assert.deepEqual(restoreImports(fresh, layer.saved).source, copy.source)
})

test('Невозможные параметры, лишние поля и привязка без изображения отклоняются до игры', () => {
  for (const bad of [false, null, {}, { ...fit, angle: 181 }, { ...fit, x: Infinity }, { ...fit, width: -1 },
    { ...fit, y: 1e6 }, { ...fit, height: 0 }, { ...fit, path: 'image' }]) {
    assert.equal(validFit(bad), false)
    const doc = chart()
    doc.campaign.scene.map.backgroundFit = bad
    assert.throws(() => buildProject(doc))
  }
  const doc = chart()
  delete doc.campaign.scene.map.background
  assert.throws(() => buildProject(doc), { code: 'MAP' })
})
