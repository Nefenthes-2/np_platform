import test from 'node:test'
import assert from 'node:assert/strict'
import { buildProject, decodeProject, encodeProject, decodePack, encodePack, writeProject, exportProject, readProject } from '../index.js'
import { upgradePacks, validatePack } from '../src/packs.js'
import { buildForParty } from '../src/build.js'
import { join } from 'node:path'
import { example } from '../../../desktop/examples.js'
import { createSession } from '../../engine/index.js'
import { presetGenerator } from '../../engine/wilderness.js'
import { folder, sample } from './sample.js'

function pack(id, damage, options = {}) {
  const change = damage === undefined ? {} : { entities: { sword: { fields: { damage } } } }
  return { format: 2, id, version: '1.0', ...change, ...options }
}

function demo(...packs) {
  return {
    format: 1, pack_format: 2, id: 'forge', name: 'Мастерская', version: '1',
    rules: { types: {
      Weapon: { fields: { damage: 8, weight: 3, total: 0, color: 'Жёлтый' },
        actions: { Hit: { do: ['self.total += self.damage'] } } },
      Shield: { fields: { weight: 2 } },
    }, entities: { sword: { type: 'Weapon', fields: { damage: 8, weight: 3 } } } },
    packs, campaign: { entities: {}, scene: { id: 'field', mode: 'free', participants: ['sword'] }, ui: {} },
  }
}

function play(build) {
  const table = createSession(build, { seed: 1 })
  const { sessionId, revision } = table.view('gm')
  const result = table.dispatch('gm', { kind: 'action', action: 'Hit', actor: 'sword', args: {}, requestId: 1,
    sessionId, revision })
  assert.ok(result.ok, result.message)
  return result.view.entities.sword.fields
}
const damage = build => play(build).damage
const entry = (build, path = ['entities', 'sword', 'fields', 'damage']) =>
  build.packReport.entries.find(e => JSON.stringify(e.path) === JSON.stringify(path))

test('PK-01 · разные предметы и свойства, ID с точкой, результат действия', () => {
  const a = pack('forge.one', 15), b = pack('forge.two', undefined)
  a.entities['new.sword'] = { type: 'Weapon' }
  b.entities = { sword: { fields: { weight: 1 } }, buckler: { type: 'Shield' } }
  b.entities['new.sword'] = { fields: { damage: 22 } }
  const doc = demo(a, b)
  const copy = structuredClone(doc)
  const result = buildProject(doc)
  assert.deepEqual(play(result), { damage: 15, weight: 1, total: 15, color: 'Жёлтый' })
  assert.equal(result.script.entities.buckler.type, 'Shield')
  assert.equal(result.script.entities['new.sword'].fields.damage, 22)
  assert.equal(entry(result, ['entities', 'new.sword', 'fields', 'damage']).winner, 'forge.two')
  assert.equal(result.packReport.warnings, 0)
  assert.equal(result.packReport.overlaps, 0)
  assert.deepEqual(doc, copy)
})

test('PK-02…05 · равно, ничья, порядок и приоритеты, затем слой кампании', () => {
  const doc = demo(pack('a', 10, { priority: 20, version: '2' }), pack('b', 10, { priority: 20 }))
  let build = buildProject(doc)
  assert.equal(build.packReport.overlaps, 1)
  assert.equal(build.packReport.warnings, 0)
  assert.equal(entry(build).sources.length, 3)
  doc.packs[1].entities.sword.fields.damage = 15
  build = buildProject(doc)
  assert.equal(build.packReport.warnings, 1)
  assert.equal(entry(build).winner, 'b')
  assert.equal(damage(build), 15)
  doc.packs.reverse()
  assert.equal(damage(buildProject(doc)), 10)
  doc.pack_settings = { b: { priority: 21 } }
  build = buildProject(doc)
  assert.equal(damage(build), 15)
  assert.equal(build.packReport.warnings, 0)
  assert.equal(doc.packs[0].priority, 20)
  doc.packs.push(pack('c', 19, { priority: 20 }))
  delete doc.pack_settings
  build = buildProject(doc)
  assert.equal(build.packReport.warnings, 1)
  assert.equal(damage(build), 19)
  doc.campaign.entities.sword = { fields: { damage: 12 } }
  build = buildProject(doc)
  assert.equal(damage(build), 12)
  assert.equal(build.packReport.warnings, 0)
  assert.deepEqual(entry(build).sources.map(row => row.value), [8, 15, 10, 19, 12])
  assert.equal(entry(build).winner, 'campaign')
})

test('PK-06 · действие и список эффектов заменяются целиком, соседние имена сохраняются', () => {
  const action = (id, actions) => pack(id, undefined, { rules: { types: { Weapon: { actions } } } })
  const a = action('old', { Hit: { when: 'false', do: ['self.total += 5'] }, Other: { do: ['self.total += 1'] } })
  const b = action('new', { Hit: { do: ['self.total += 6', 'self.total += 7'] } })
  const doc = demo(a, b)
  const build = buildProject(doc)
  assert.deepEqual(build.script.types.Weapon.actions.Hit, b.rules.types.Weapon.actions.Hit)
  assert.ok(build.script.types.Weapon.actions.Other)
  assert.equal(play(build).total, 13)
  assert.equal(build.packReport.warnings, 1)
  assert.equal(entry(build, ['rules', 'types', 'Weapon', 'actions', 'Hit']).winner, 'new')
  doc.campaign.rules = { types: { Weapon: { actions: { Hit: { do: ['self.total = 1'] } } } } }
  assert.equal(play(buildProject(doc)).total, 1)
  assert.equal(buildProject(doc).packReport.warnings, 0)
})

test('PK-07 · отсутствующая, поздняя, выключенная, неверная версия, цикл, тип, ссылка и дубликат', () => {
  const a = pack('a', 10)
  const b = pack('b', 11, { requires: [{ id: 'a', version: '1.0' }] })
  const base = demo(a, b)
  const untouched = structuredClone(base)
  const attempts = [
    [demo(b), 'DEPENDENCY'], [demo(b, a), 'ORDER'], [demo(a, a), 'DUPLICATE'],
    [demo({ ...a, version: '1.1' }, b), 'DEPENDENCY'],
    [{ ...base, pack_settings: { a: { enabled: false } } }, 'DEPENDENCY'],
    [demo({ ...a, requires: [{ id: 'b' }] }, b), 'CYCLE'],
    [demo({ ...a, entities: { sword: { type: 'Shield' } } }), 'TYPE'],
    [demo({ ...a, entities: { missing: { fields: { weight: 9 } } } }), 'MISSING_REF'],
    [demo({ ...a, ui: { entities: { sword: { portrait: 'no-image' } } } }), 'MISSING_REF'],
  ]
  for (const [bad, code] of attempts) assert.throws(() => buildProject(bad), error =>
    error.code === code && !!error.path && error.report.errors[0].code === code)
  assert.equal(damage(buildProject(base)), 11)
  assert.deepEqual(base, untouched)
})

test('PK-13 · версия неизменна, скрытое изменение проигравшего пакета меняет сборку', () => {
  const doc = demo(pack('a', 10), pack('b', 15))
  const build = buildProject(doc)
  const archive = encodeProject(doc)
  const copy = decodeProject(archive)
  assert.deepEqual(copy, doc)
  assert.equal(buildProject(copy).id, build.id)
  copy.packs[0].entities.sword.fields.damage = 11
  const changed = buildProject(copy)
  assert.notEqual(changed.id, build.id)
  assert.notEqual(build.packManifest[0].checksum, changed.packManifest[0].checksum)
  assert.equal(damage(changed), damage(build))
  doc.pack_settings = { a: { enabled: false } }
  assert.notEqual(buildProject(doc).id, build.id)
})

test('PK-14 · переход со старой полной замены только на копии', () => {
  const doc = demo()
  delete doc.pack_format
  doc.packs = [{ id: 'old', version: '1', entities: { sword: { type: 'Weapon', fields: { damage: 11 } } } },
    { id: 'last', version: '1', entities: { sword: { type: 'Weapon', fields: { weight: 1 } } } }]
  const old = buildProject(doc)
  assert.equal(damage(old), 8)
  const { upgraded } = upgradePacks(doc)
  assert.equal(damage(buildProject(upgraded)), 11)
  assert.equal(doc.pack_format, undefined)
  assert.equal(doc.packs[0].format, undefined)
  assert.equal(buildProject(doc).id, old.id)
  assert.throws(() => buildProject({ ...doc, pack_format: 2 }), { code: 'VERSION' })
  assert.throws(() => buildProject({ ...doc, packs: upgraded.packs }), { code: 'KEY' })
})

test('PK-32 · выбор комнаты не активирует отключённый пакет и не меняет проект', () => {
  const doc = demo(pack('a', 5), pack('b', 7), pack('c', 13))
  doc.pack_settings = { a: { priority: 50 }, c: { enabled: false } }
  const base = buildProject(doc)
  assert.equal(damage(base), 5)
  const options = { order: ['b', 'c', 'a'], settings: { a: { priority: null }, c: { priority: 100 } } }
  const session = buildForParty(doc, options)
  assert.equal(damage(session), 5)
  assert.equal(session.packReport.warnings, 1)
  options.settings.b = { priority: 1 }
  assert.equal(damage(buildForParty(doc, options)), 7)
  assert.equal(buildProject(doc).id, base.id)
  assert.throws(() => buildForParty(doc, { order: ['a', 'b', 'b'] }), { code: 'ORDER' })
  assert.throws(() => buildForParty(doc, { settings: { c: { enabled: true } } }), { code: 'KEY' })
})

test('PK-34…35 · atomic пропускается со всеми разделами, fluid оставляет самостоятельные изменения', () => {
  const a = pack('bundle', 10, { conflict_policy: 'atomic', assets: sample().assets,
    rules: { types: { Weapon: { statuses: { Bright: {} } } } } })
  a.entities.bonus = { type: 'Shield' }
  const b = pack('top', 15)
  const doc = demo(a, b)
  const build = buildProject(doc)
  assert.equal(damage(build), 15)
  assert.ok(!build.script.entities.bonus)
  assert.equal(build.script.types.Weapon.statuses, undefined)
  assert.deepEqual(build.assets, {})
  assert.equal(build.packReport.warnings, 1)
  assert.equal(build.packReport.layers[1].skipped.winner, 'top')
  assert.equal(entry(build).sources[1].skipped, true)
  assert.ok(!JSON.stringify(build.packReport).includes(sample().assets.аватар.data))
  b.priority = 1
  assert.equal(buildProject(doc).packReport.warnings, 0)
  assert.ok(!buildProject(doc).script.entities.bonus)
  for (const mode of ['fluid', undefined]) {
    if (mode === undefined) delete a.conflict_policy
    else a.conflict_policy = mode
    const next = buildProject(doc)
    assert.equal(damage(next), 15)
    assert.ok(next.script.entities.bonus)
    assert.deepEqual(next.script.types.Weapon.statuses.Bright, {})
    assert.deepEqual(next.assets, sample().assets)
  }
  for (const invalid of [{ conflictpolicy: 'fluid' }, { conflictPolicy: 'atomic' }, { conflict_policy: 'Fluid' },
    { priority: 1.5 }, { priority: 2147483648 }, { priority: -2147483649 }, { priority: null }]) {
    assert.throws(() => validatePack({ ...a, ...invalid }))
  }
  for (const priority of [2147483647, -2147483648]) {
    const source = { ...a, priority }
    assert.deepEqual(decodePack(encodePack(source)), source)
  }
})

test('PK-36 · нейтральное совпадение, цепочка отмены и обязательный поставщик', () => {
  const a = pack('a', 10, { conflict_policy: 'atomic' })
  const b = pack('b', 10, { conflict_policy: 'atomic' })
  const doc = demo(a, b)
  assert.ok(buildProject(doc).packManifest.every(x => !x.skipped))
  assert.equal(buildProject(doc).packReport.warnings, 0)
  b.entities.sword.fields = { damage: 14, weight: 2 }
  const c = pack('c', undefined, { entities: { sword: { fields: { weight: 5 } } } })
  doc.packs.push(c)
  const build = buildProject(doc)
  assert.deepEqual(build.packManifest.map(x => x.skipped), [false, true, false])
  assert.equal(damage(build), 10)
  assert.equal(build.packReport.warnings, 1)
  assert.equal(entry(build).warning, false)
  assert.equal(play(build).weight, 5)
  c.requires = [{ id: 'b' }]
  assert.throws(() => buildProject(doc), e => e.code === 'DEPENDENCY' && e.message.includes('пропущена'))
})

test('PK-36 · правка объекта пропущенного поставщика указывает на зависимость, сохраняя цепочку', () => {
  const producer = pack('a', 10, { conflict_policy: 'atomic' })
  producer.entities.relic = { type: 'Weapon' }
  const override = pack('b', 14, { priority: 1 })
  const consumer = pack('c', undefined, { requires: [{ id: 'a' }], priority: 2,
    entities: { relic: { fields: { damage: 15 } } } })
  assert.throws(() => buildProject(demo(producer, override, consumer)), error =>
    error.code === 'DEPENDENCY' && error.path === 'packs[2].requires[0]' &&
    error.message.includes('пропущена') && error.report.overlaps === 1)
  delete consumer.requires
  assert.throws(() => buildProject(demo(producer, override, consumer)), { code: 'MISSING_REF' })
})

test('PK-37 · более высокий приоритет скрывает ничью, отключение возвращает', () => {
  const doc = demo(pack('a', 2), pack('b', 4), pack('c', 7, { priority: 1 }))
  assert.equal(buildProject(doc).packReport.warnings, 0)
  doc.pack_settings = { c: { enabled: false } }
  const build = buildProject(doc)
  assert.equal(entry(build).winner, 'b')
  assert.equal(build.packReport.warnings, 1)
  assert.equal(entry(build).sources.length, 3)
})

test('PK-37 · проигрыш atomic старшему исключает ложную ничью независимо от порядка ключей и пакетов', () => {
  for (const fields of [{ damage: 10, weight: 1 }, { weight: 1, damage: 10 }]) {
    const a = pack('a', undefined, { conflict_policy: 'atomic', entities: { sword: { fields } } })
    const b = pack('b', 15)
    const c = pack('c', undefined, { priority: 1, entities: { sword: { fields: { weight: 4 } } } })
    for (const pair of [[a, b], [b, a]]) {
      const source = demo(...pair, c)
      const build = buildProject(source)
      const lost = build.packReport.layers.find(row => row.id === 'a').skipped
      assert.equal(lost.winner, 'c')
      assert.equal(lost.path.at(-1), 'weight')
      assert.equal(damage(build), 15)
      assert.equal(play(build).weight, 4)
      assert.equal(build.packReport.warnings, 0)
      assert.equal(entry(build).warning, false)
      source.pack_settings = { c: { enabled: false } }
      assert.equal(buildProject(source).packReport.warnings, 1)
    }
  }
})

test('У пропущенной правки отчёт восстанавливает источник унаследованного значения, не меняя проект', () => {
  const a = pack('a', 10, { conflict_policy: 'atomic' })
  a.entities.sword.fields.weight = 1
  const b = pack('b', undefined, { priority: 1, entities: { sword: { fields: { weight: 4 } } } })
  const source = demo(a, b)
  source.rules.entities.sword = { type: 'Blade' }
  source.rules.types.Blade = { extends: 'Weapon' }
  const build = buildProject(source)
  assert.equal(damage(build), 8)
  assert.equal(build.script.entities.sword.fields.damage, undefined)
  assert.equal(entry(build).winner, 'rules')
  assert.deepEqual(entry(build).sources, [{ id: 'rules', value: 8 }, { id: 'a', value: 10, skipped: true }])
  b.rules = { types: { Weapon: { fields: { damage: 9 } } } }
  const changed = buildProject(source)
  assert.equal(damage(changed), 9)
  assert.equal(entry(changed).winner, 'b')
  assert.equal(entry(changed).sources[0].value, 9)
})

test('До первого пакета в цепочке есть начальное значение из типа', () => {
  const source = demo(pack('a', 10), pack('b', 15))
  source.rules.entities.sword = { type: 'Weapon' }
  const build = buildProject(source)
  assert.deepEqual(entry(build).sources.map(({ id, value }) => [id, value]), [['rules', 8], ['a', 10], ['b', 15]])
  assert.equal(entry(build).winner, 'b')
  assert.equal(build.packReport.warnings, 1)
})

test('Адрес ошибки в родителе интерфейса сохраняет однозначный источник свойств', () => {
  for (const [ui, key] of [
    [{ actions: { Gone: { label: 'Удар' } } }, 'actions.Gone'],
    [{ entities: { unknown: { label: 'Волк', icon: 'bolt' } } }, 'entities.unknown'],
    [{ fields: { Weapon: { typo: { label: 'Опечатка' } } } }, 'fields.Weapon.typo'],
  ]) {
    const source = demo(pack('a', 10), pack('b', 15), pack('ui-pack', undefined, { ui }))
    assert.throws(() => buildProject(source), { code: 'MISSING_REF', path: 'packs[2].ui.' + key })
  }
})

test('PK-07 · atomic не скрывает несовместимую замену типа', () => {
  const a = pack('a', undefined, { conflict_policy: 'atomic',
    entities: { sword: { type: 'Shield', fields: { weight: 99 } } } })
  const b = pack('b', undefined, { priority: 1, entities: { sword: { fields: { weight: 1 } } } })
  assert.throws(() => buildProject(demo(a, b)), { code: 'TYPE', path: 'packs[0].entities.sword.type' })
  const source = demo(a, b)
  source.pack_settings = { a: { enabled: false } }
  assert.equal(play(buildProject(source)).weight, 1)
})

test('Карты в каталоге не меняют старт, выбор явный. ID генератора устойчив к переименованию', () => {
  const map = { x: 'x', y: 'y', terrain: [[1, 0], [1, 1]], pieces: [] }
  const g = { id: 'forest', ...presetGenerator('forest') }
  const packA = pack('a', undefined, { maps: { wild: { label: 'Дикий лес', map } }, generators: [g] })
  const doc = demo(packA)
  assert.equal(buildProject(doc).scene.map, null)
  assert.deepEqual(buildProject(doc).maps.wild.map, map)
  doc.campaign.map_bindings = { field: 'wild' }
  doc.campaign.generators = [{ ...g, name: 'Поляна' }]
  const build = buildProject(doc)
  assert.deepEqual(build.scene.map, map)
  assert.equal(build.generators.length, 1)
  assert.equal(build.generators[0].name, 'Поляна')
  doc.campaign.map_bindings.field = 'unknown'
  assert.throws(() => buildProject(doc), { code: 'MISSING_REF' })
  delete doc.campaign.map_bindings
  map.background = 'missing'
  assert.throws(() => buildProject(doc), e => e.code === 'MISSING_REF' && e.path.includes('packs[0]'))
})

test('PK-14 · переход на новый механизм запрещено записывать поверх прежней папки или ZIP', async t => {
  const parent = await folder(t)
  const doc = demo()
  delete doc.pack_format
  const path = join(parent, 'Прежняя редакция.npprj')
  await writeProject(parent, doc)
  await exportProject(path, doc)
  const { upgraded } = upgradePacks(doc)
  await assert.rejects(writeProject(parent, upgraded), { code: 'MIGRATION_REQUIRED' })
  await assert.rejects(exportProject(path, upgraded), { code: 'MIGRATION_REQUIRED' })
  assert.deepEqual(await readProject(parent), doc)
  assert.deepEqual(await readProject(path), doc)
})

test('У пакета с опечаткой нет пути через архив. Ошибки адресуются до конкретного источника', () => {
  const bad = pack('неверный', 9, { conflictPolicy: 'fluid' })
  assert.throws(() => encodePack(bad), e => e.path === 'pack.conflictPolicy')
  assert.throws(() => buildProject(demo(bad)), e => e.path === 'packs[0].conflictPolicy')
  const broken = pack('Действия', undefined, { rules: { types: {
    Weapon: { actions: { Hit: { do: ['self.unknown += 1'] } } },
  } } })
  assert.throws(() => buildProject(demo(broken)), e =>
    e.path.startsWith('packs[0].rules.types.Weapon.actions.Hit') && e.message.includes('Действия'))
})

test('Семантика стартовых позиций, значений и очереди у всех штатных игр без старых перекрытий', async () => {
  for (const key of ['tidegate', 'expedition', 'barfight', 'outpost', 'crossing', 'lighthouse',
    'workshop', 'travel-five', 'arena', 'relay', 'parcel']) {
    const source = await example(key)
    const current = buildProject(source)
    const updated = buildProject(upgradePacks(source).upgraded)
    const start = build => {
      const session = createSession(build, { seed: 33 })
      const { world, turns } = session.save()
      const { entities, map } = session.view('gm')
      return { world, turns, entities, map }
    }
    assert.deepEqual(start(updated), start(current), key)
    assert.equal(updated.packReport.warnings, 0)
  }
})
