import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { example } from '../desktop/examples.js'
import { createSession } from '../packages/engine/index.js'
import {
  buildProject, decodeProject, decodeSave, encodeLegacyProject, encodeProject, encodeSave,
  exportProject, readProject, writeProject,
} from '../packages/project/index.js'
import { folder } from '../packages/project/spec/sample.js'

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

// Эталон из NP Runner Web 0.7.0. Вторая редакция курьера полностью
// заменяет первую. Слияние по отдельным полям ошибочно оставило бы 20 марок.
const courier = {
  format: 1, id: 'почта', name: 'Почта у реки', version: '1.0.0',
  rules: { name: 'Почта', types: {
    Курьер: { fields: { силы: 1, марки: 0 }, actions: {
      Доставить: { cost: { силы: 1 }, do: ["self.марки += roll('1d6')"] },
    } },
  } },
  packs: [
    { id: 'основа', version: '1', entities: { ира: { type: 'Курьер', fields: { силы: 5, марки: 20 } } } },
    { id: 'смена', version: '1', entities: { ира: { type: 'Курьер', fields: { силы: 2 } } } },
  ],
  campaign: {
    scene: { id: 'порт', mode: 'free', participants: ['ира'] },
    ui: { entities: { ира: { portrait: 'почта' } } },
  },
  assets: { почта: {
    name: 'Знаки/Почта.gif', mime: 'image/gif', data: 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
  } },
}
const deliver = { kind: 'action', actor: 'ира', action: 'Доставить', args: {} }

const project070 = Buffer.from(JSON.stringify({
  kind: 'np-project', format: 1,
  checksum: 'ad9753dc13f72b8b6e4d99cf915404702d12bb1ea0309decdc97bd531ec55314',
  value: courier,
}) + '\n')

// Первая доставка в том же выпуске с seed 808. В эталоне зафиксированы
// ID исходной сессии, порядок записей и броски старого движка.
const buildId = '39aae79a826748a4c6636eb8db27dc3fca9bc6110a4c7e8ac61d86936d9057dc'
const save070 = Buffer.from(JSON.stringify({
  kind: 'np-save', format: 1,
  checksum: '296ca1b2f632bc06ce294fefe20e7616da8d4bcfd9f9d0b370749f2e32891a0a',
  value: {
    version: 1, buildId, revision: 1, time: 0, scene: 'порт', mode: 'Travel', roster: ['ира'],
    paused: false, modeAccess: true,
    turns: { mode: 'free', participants: ['ира'], order: [], current: null, round: 0 },
    assignments: {}, pending: [], hidden: [],
    journal: [{
      revision: 1, kind: 'action', text: 'ира — Доставить', user: 'gm',
      command: { sessionId: 'fa87eaa1-5e67-47bd-8af2-8f0d9c142bfc', revision: 0, requestId: 1, ...deliver },
      receipts: [{
        changes: [
          { id: 'ира', field: 'силы', before: 2, after: 1 },
          { id: 'ира', field: 'марки', before: 0, after: 5 },
        ],
        recomputed: ['ира.силы', 'ира.марки'], warnings: [],
        rolls: [{ sides: 6, dice: [5], bonus: 0, total: 5 }], log: [],
        events: [
          { id: 'ира', field: 'силы', before: 2, after: 1, value: null, name: 'change' },
          { id: 'ира', field: 'марки', before: 0, after: 5, value: null, name: 'change' },
        ],
        suppressed: [],
      }],
      refs: ['ира'],
      public: { revision: 1, text: 'ира — Доставить', kind: 'action', actor: 'ира', action: 'Доставить' },
    }],
    world: { entities: { ира: { type: 'Курьер', fields: { силы: 1, марки: 5 } } }, seed: 1831566621 },
  },
}) + '\n')

function send(game, body, user = 'gm') {
  const { sessionId, revision } = game.view(user)
  return game.dispatch(user, { sessionId, revision, requestId: revision + 1, ...body })
}

function continueDelivery(build) {
  assert.equal(build.id, buildId)
  assert.equal(build.origins.ира, 'packs[1]')
  assert.deepEqual(build.overrides, [{ id: 'ира', from: 'packs[0]', to: 'packs[1]' }])
  assert.deepEqual(createSession(build).view('gm').entities.ира.fields, { силы: 2, марки: 0 })
  const game = createSession(build, { state: decodeSave(save070, build) })
  assert.deepEqual(encodeSave(build, game.save()), save070)
  const answer = send(game, deliver)
  assert.ok(answer.ok, answer.message)
  assert.deepEqual(answer.view.entities.ира.fields, { силы: 0, марки: 11 })
  const after = game.save()
  assert.equal(after.revision, 2)
  assert.equal(after.world.seed, 3663132434)
  assert.deepEqual(after.journal.map(row => row.receipts[0].rolls[0].total), [5, 6])
  assert.equal(send(game, deliver).code, 'COST')
  assert.deepEqual(game.save(), after)
}

test('0.7.0 · исходный порядок пакетов и сыгранная доставка сохраняются после переупаковки', () => {
  assert.equal(sha256(project070),
    '4426e3abbaf26ac1cafb8955f87319e85c1180a842c96ef0f87d14daed7c149d')
  const original = decodeProject(project070, 'Почта.npprj')
  continueDelivery(buildProject(original))
  const zip = encodeProject(original)
  assert.equal(zip.readUInt32LE(0), 0x04034b50)
  const copy = decodeProject(zip, 'Почта — копия.npprj')
  assert.deepEqual(copy, courier)
  assert.deepEqual(encodeLegacyProject(copy), project070)
  continueDelivery(buildProject(copy))
})

test('0.7.0 · после перестановки пакетов или замены изображения прежнее сохранение отклоняется', () => {
  const reordered = decodeProject(project070)
  reordered.packs.reverse()
  const changed = decodeProject(project070)
  // Один цвет в палитре того же GIF. Имя, размер и ID остаются прежними.
  const gif = Buffer.from(changed.assets.почта.data, 'base64')
  gif[16] = 0
  changed.assets.почта.data = gif.toString('base64')
  for (const source of [reordered, changed]) {
    const build = buildProject(decodeProject(encodeProject(source)))
    assert.equal(build.projectId, courier.id)
    assert.notEqual(build.id, buildId)
    assert.throws(() => decodeSave(save070, build), { code: 'BUILD_MISMATCH' })
  }
})

test('0.7.0 · копия папки с прежним project.json открывает сохранение и не меняет исходник', async t => {
  const dir = await folder(t)
  const root = join(dir, 'Исходник')
  await mkdir(root)
  const file = join(root, 'project.json')
  const original = Buffer.from(JSON.stringify(courier, null, 2) + '\n')
  await writeFile(file, original)
  const archive = join(dir, 'Почта.npprj')
  await writeFile(archive, project070)
  const draft = await readProject(root)
  await assert.rejects(writeProject(root, draft), { code: 'MIGRATION_REQUIRED' })
  await assert.rejects(exportProject(archive, draft), { code: 'MIGRATION_REQUIRED' })
  assert.deepEqual(await readFile(archive), project070)
  const copy = join(dir, 'Копия')
  await writeProject(copy, draft)
  const manifest = JSON.parse(await readFile(join(copy, 'project.json'), 'utf8'))
  const image = Buffer.from(courier.assets.почта.data, 'base64')
  assert.equal(manifest.assets.почта.data, undefined)
  assert.equal(manifest.assets.почта.path, 'assets/' + sha256(image) + '.gif')
  assert.deepEqual(await readFile(join(copy, manifest.assets.почта.path)), image)
  const source = await readProject(copy)
  assert.deepEqual(source, courier)
  continueDelivery(buildProject(source))
  assert.deepEqual(await readdir(root), ['project.json'])
  assert.deepEqual(await readFile(file), original)
})

test('0.7.0 · «Ворота прилива» сохраняют оба фона и позицию, герой ждёт повторной выдачи', async () => {
  // Полный файл из поставки с двумя подложками и тремя портретами.
  const portrait = (name, bytes) => ({ name, mime: 'image/png', data: bytes.toString('base64') })
  const source = await example('tidegate', portrait, new URL('../web/portraits/', import.meta.url))
  const previous = encodeLegacyProject(source)
  assert.equal(sha256(previous), '4e45ae2ab049fed56c1f9957269a14d757a457528ea6119636f2f7f05a2f0eb1')
  const old = decodeProject(previous, 'tidegate.npprj')
  const build = buildProject(old)
  assert.equal(build.id, 'b0880f779f3fffff775f02d67c92e7733f7cf51bdae88671e266203f620eab30')
  const game = createSession(build, { seed: 808 })
  const assign = { kind: 'assign', actor: 'ira', player: 'one' }
  const bridge = { kind: 'route', actor: 'ira', action: 'Идти', args: { x: 20, y: 8 } }
  assert.ok(send(game, assign).ok)
  assert.ok(send(game, bridge, 'one').ok)
  const save = encodeSave(build, game.save())

  const copy = decodeProject(encodeProject(old))
  assert.equal(Object.keys(copy.assets).length, 5)
  for (const [id, asset] of Object.entries(source.assets)) {
    assert.ok(copy.assets[id].data === asset.data, id + ' · изменились байты изображения')
  }
  const migrated = buildProject(copy)
  assert.equal(migrated.id, build.id)
  const restored = createSession(migrated, { state: decodeSave(save, migrated) })
  const shore = restored.view('one')
  assert.equal(shore.map.background, 'riverArt')
  assert.deepEqual(shore.entities.ira.position, bridge.args)
  assert.equal(shore.entities.watch, undefined)
  assert.deepEqual(restored.view('gm').pending, ['ira'])
  const enter = { kind: 'action', actor: 'ira', action: 'Войти', args: {} }
  const before = restored.save()
  assert.equal(send(restored, enter, 'one').code, 'CONTROL')
  assert.deepEqual(restored.save(), before)
  assert.ok(send(restored, assign).ok)
  const court = send(restored, enter, 'one')
  assert.ok(court.ok, court.message)
  assert.equal(court.view.mode.id, 'Fight')
  assert.equal(court.view.map.grid, 'hex')
  assert.equal(court.view.map.background, 'courtArt')
  assert.ok(court.view.entities.watch)
  assert.deepEqual(court.view.entities.ira.position, { x: 3, y: 4 })
})
