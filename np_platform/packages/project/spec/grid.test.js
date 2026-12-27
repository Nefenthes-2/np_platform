import test from 'node:test'
import assert from 'node:assert/strict'
import { createSession } from '../../engine/index.js'
import { buildProject, decodeProject, encodeProject, fromScript } from '../index.js'
import { envelope } from '../src/json.js'
import { sample } from './sample.js'

test('Сетку выбирает проект. Исходные правила, порядок ключей и сборка NP Script сохраняются', () => {
  const source = sample()
  const original = buildProject(source)
  assert.ok(!Object.hasOwn(original, 'grid'))
  assert.ok(!Object.hasOwn(original.scene.map, 'background'))
  const editions = new Set([original.id])
  for (const grid of ['square', 'both', 'hex']) {
    source.rules.grid = grid
    const copy = structuredClone(source)
    const build = buildProject(source)
    assert.equal(build.grid, grid)
    assert.equal(JSON.stringify(build.script), JSON.stringify(original.script))
    assert.equal(createSession(build).view('gm').map.grid, grid === 'hex' ? 'hex' : undefined)
    assert.ok(!Object.hasOwn(build.scene.map, 'grid'))
    assert.deepEqual(source, copy)
    assert.deepEqual(decodeProject(encodeProject(source)), copy)
    editions.add(build.id)
  }
  assert.equal(editions.size, 4)
  assert.throws(() => fromScript(source.rules), { code: 'KEY', path: 'rules.grid' })
  source.rules.types.Работник.fields.grid = 3
  assert.equal(buildProject(source).script.types.Работник.fields.grid, 3)
})

test('Явную сетку можно выбрать только среди разрешённых, в том числе в полученном архиве', () => {
  for (const [policy, allowed] of [
    [undefined, ['square']], ['square', ['square']], ['hex', ['hex']], ['both', ['square', 'hex']],
  ]) {
    const source = sample()
    if (policy !== undefined) source.rules.grid = policy
    for (const grid of ['square', 'hex', 'both', null]) {
      source.campaign.scene.map.grid = grid
      if (allowed.includes(grid)) {
        assert.equal(buildProject(source).scene.map.grid, grid)
      } else {
        const error = { code: 'MAP', path: 'campaign.scene.map.grid' }
        assert.throws(() => encodeProject(source), error)
        const bytes = Buffer.from(JSON.stringify(envelope('np-project', source)))
        assert.throws(() => decodeProject(bytes, 'Порт.npprj'), error)
      }
    }
  }
  const empty = fromScript({ types: {} })
  for (const invalid of ['HEX', ['hex', 'square'], null, false]) {
    empty.rules.grid = invalid
    assert.throws(() => buildProject(empty), { code: 'MAP', path: 'rules.grid' })
  }
})

// У GIF размер холста указывается отдельно от размера первого кадра.
// Оставляем тестовый кадр маленьким и меняем только размеры холста.
function canvas(asset, width, height) {
  const bytes = Buffer.from(asset.data, 'base64')
  bytes.writeUInt16LE(width, 6)
  bytes.writeUInt16LE(height, 8)
  return { name: 'Фоны/Почта.gif', mime: asset.mime, data: bytes.toString('base64') }
}

test('Фон 4K переносится по ID материала, с проверкой ссылки, формата и размеров', () => {
  const source = sample()
  const { map } = source.campaign.scene
  const path = 'campaign.scene.map.background'
  for (const invalid of [null, '', 4, 'Фоны/Почта.gif', 'нет-плана']) {
    map.background = invalid
    assert.throws(() => buildProject(source), { path })
  }
  map.background = 'план'
  const { assets } = source
  for (const [width, height] of [[3840, 2160], [4096, 2160], [4096, 4096], [8192, 2048]]) {
    assets.план = canvas(assets.аватар, width, height)
    const build = buildProject(decodeProject(encodeProject(source)))
    assert.deepEqual(build.assets[build.scene.map.background], assets.план)
  }
  for (const [width, height] of [[4097, 4096], [8193, 1024], [1024, 8193]]) {
    assets.план = canvas(assets.аватар, width, height)
    assert.throws(() => buildProject(source), { code: 'LIMIT', path: 'assets.план.data' })
  }
  assets.план = { ...canvas(assets.аватар, 4096, 2160), mime: 'image/png' }
  assert.throws(() => encodeProject(source), { code: 'ASSET_DATA', path: 'assets.план.data' })
})
