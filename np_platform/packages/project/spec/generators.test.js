import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { createSession } from '../../engine/index.js'
import { generateLocation, presetGenerator } from '../../engine/wilderness.js'
import { validateGenerator, validateGenerators } from '../generators.js'
import { envelope } from '../src/json.js'
import {
  ProjectError, buildProject, decodeProject, decodeSave, encodeProject, encodeSave, exportProject,
  importProject, readProject, writeProject,
} from '../index.js'
import { folder, sample } from './sample.js'

function clearing() {
  return {
    name: 'Поляна', layout: 'open', grid: 'auto', size: 'small', density: 0, fog: false, radius: 1,
    palette: [], backgrounds: [], siteCount: 0, sites: [], entityCount: 0, entities: [],
  }
}

function ruins() {
  return {
    name: 'Затопленная почта', layout: 'rooms', grid: 'hex', size: 'medium', density: 65, fog: true, radius: 6,
    palette: [
      { label: 'Камни', weight: 80, kind: 'ruins', color: '#765A3b', cost: 2, badge: 'Р', zone: 'center' },
      { label: 'Вода', weight: 20, kind: 'water', color: '#2067ab', cost: 0, opaque: false, zone: 'edge' },
    ],
    backgrounds: [{ asset: 'план', weight: 100 }],
    siteCount: 1,
    sites: [
      { label: 'Причал', weight: 10, zone: 'start', secret: 'Под доской спрятан ключ' },
      { label: 'Причал', weight: 5, zone: 'far', heat: Array(20).fill(0).concat(20, 40, 100, 40, 20) },
    ],
    entityCount: 3,
    entities: [
      { label: 'Сторож', weight: 25, min: 1, max: 1, interaction: 'talk', source: 'страж', portrait: 'аватар',
        icon: 'eye', description: 'Он следит за лестницей.', secret: 'Знает пароль' },
      { label: 'Жетон', weight: 75, min: 0, max: 2, interaction: 'take', source: 'письмо.1' },
      { label: 'Башня', weight: 10, min: 0, max: 1, interaction: 'inspect', source: 'башня', zone: 'any' },
      { label: 'Лампа', weight: 0, min: 0, max: 5, interaction: 'toggle', source: 'ник', heat: Array(25).fill(0) },
    ],
  }
}

function project() {
  const source = sample()
  source.rules.grid = 'both'
  source.rules.entities.башня = { type: 'Курьер' }
  source.packs[0].entities.страж = { type: 'Курьер' }
  source.assets.план = { ...source.assets.аватар, name: 'Фоны/Почта.gif' }
  source.campaign.generators = [clearing(), ruins()]
  return source
}

test('В редакторе доступны пустой шаблон, независимая проверка и привязка к материалам и объектам', () => {
  const list = [clearing(), ruins()]
  const before = structuredClone(list)
  assert.equal(validateGenerator(list[0], { policy: 'hex' }), list[0])
  assert.equal(validateGenerators(list), list)
  assert.deepEqual(list, before)
  assert.throws(() => validateGenerator(list[1], { assets: {} }, 'draft'),
    { code: 'MISSING_REF', path: 'draft.backgrounds[0].asset' })
  assert.throws(() => validateGenerators(list, { entities: {} }),
    { code: 'MISSING_REF', path: 'campaign.generators[1].entities[0].source' })
  assert.throws(() => validateGenerators([list[0], { ...list[0], name: ' поляНА ' }], {}, 'templates'),
    { code: 'DUPLICATE', path: 'templates[1].name' })
  assert.throws(() => validateGenerator(list[1], { policy: 'square' }), { code: 'MAP', path: 'generator.grid' })
  assert.throws(() => validateGenerator({ ...list[0], grid: 'square' }, { policy: 'hex' }), { code: 'MAP' })
})

test('Пресеты и отредактированная копия дают те же карты после экспорта и импорта', () => {
  const source = sample()
  source.rules.grid = 'both'
  const custom = presetGenerator('forest')
  custom.name = 'Переправа у пристани'
  custom.backgrounds = [{ asset: 'аватар', weight: 100 }]
  custom.entities[0].heat = Array(25).fill(60)
  custom.entities[0].heat[12] = 0
  const originals = ['forest', 'ruins', 'cave', 'blank'].map(presetGenerator)
  source.campaign.generators = [...originals, custom]
  const build = buildProject(decodeProject(encodeProject(source)))
  for (const [i, template] of build.generators.entries()) {
    for (const grid of ['square', 'hex']) {
      const options = { grid, count: 2, seed: 'Пристань' }
      const expected = generateLocation({ ...options, template: source.campaign.generators[i] })
      const actual = generateLocation({ ...options, template })
      assert.deepEqual(actual, expected)
      assert.equal(actual.spawns.length, template.entityCount)
      assert.equal(actual.sites.length, template.siteCount)
      if (template.name === custom.name) assert.equal(actual.background, 'аватар')
    }
  }
})

test('Одинаковые подписи точек допускаются. Считаются только строки с положительным весом', () => {
  const t = ruins()
  t.siteCount = 2
  t.backgrounds[0].weight = 0
  t.entities[1].max = 1
  validateGenerator(t)
  t.sites[1].weight = 0
  assert.throws(() => validateGenerator(t), { path: 'generator.siteCount' })
  t.siteCount = 1
  t.entityCount = 4
  assert.throws(() => validateGenerator(t), { path: 'generator.entityCount' })
  t.entityCount = 0
  assert.throws(() => validateGenerator(t), { path: 'generator.entityCount' })
  t.entityCount = 3
  t.entities[3].min = 1
  assert.throws(() => validateGenerator(t), { path: 'generator.entities[3].min' })
  t.entities[3].weight = 25
  assert.throws(() => validateGenerator(t), { path: 'generator.entities[3].heat' })
  t.entities[3].heat[24] = 100
  validateGenerator(t)
  t.entities[2].min = t.entities[2].max = 24
  assert.throws(() => validateGenerator(t), { path: 'generator.entityCount' })
})

test('Предельные размеры библиотеки, палитры и карты частот работают без округления значений', () => {
  const t = ruins()
  t.name = '🌲'.repeat(40)
  t.layout = 'river'
  t.size = 'large'
  t.radius = 32
  t.density = 100
  t.palette = Array.from({ length: 16 }, () => ({ ...t.palette[0], cost: 9, heat: Array(25).fill(100) }))
  t.sites = Array.from({ length: 16 }, () => ({ ...t.sites[0], secret: 'я'.repeat(1024) }))
  t.siteCount = 9
  t.entities = Array.from({ length: 16 }, () => ({ ...t.entities[0], max: 24, description: 'я'.repeat(512) }))
  t.entityCount = 24
  t.backgrounds = Array.from({ length: 8 }, (_, i) => ({ asset: 'фон' + i, weight: 5 }))
  const list = [t, ...Array.from({ length: 23 }, (_, i) => ({ ...clearing(), name: 'Поляна №' + i }))]
  validateGenerators(list)
  list.push(clearing())
  assert.throws(() => validateGenerators(list), { code: 'LIMIT', path: 'campaign.generators' })
  for (const key of ['palette', 'sites', 'entities', 'backgrounds']) {
    assert.throws(() => validateGenerator({ ...t, [key]: [...t[key], t[key][0]] }),
      { code: 'LIMIT', path: 'generator.' + key })
  }
})

test('По ошибке можно найти неверное поле в строке, секторе или загруженном шаблоне', () => {
  for (const [change, path] of [
    [t => t.id = '', 'id'],
    [t => t.unknown = 'first', 'unknown'],
    [t => t.name = 'Руины\nу моря', 'name'],
    [t => t.name = '🌲'.repeat(41), 'name'],
    [t => t.layout = 'forest', 'layout'],
    [t => t.grid = 'both', 'grid'],
    [t => t.size = 50, 'size'],
    [t => t.density = 33.5, 'density'],
    [t => t.fog = 'false', 'fog'],
    [t => t.radius = 33, 'radius'],
    [t => delete t.palette, 'palette'],
    [t => delete t.palette[0].color, 'palette[0].color'],
    [t => t.palette[0].kind = 'ice', 'palette[0].kind'],
    [t => t.palette[0].badge = 'Лестница', 'palette[0].badge'],
    [t => t.palette[0].badge = '🌲🌲🌲🌲', 'palette[0].badge'],
    [t => t.palette[0].cost = -1, 'palette[0].cost'],
    [t => t.palette[0].opaque = 1, 'palette[0].opaque'],
    [t => t.palette[1].zone = 'north', 'palette[1].zone'],
    [t => t.palette[1].heat = Array(25).fill(0), 'palette[1].heat'],
    [t => t.backgrounds[0].weight = 101, 'backgrounds[0].weight'],
    [t => t.backgrounds[0].path = 'фон.png', 'backgrounds[0].path'],
    [t => t.siteCount = 10, 'siteCount'],
    [t => t.sites[0].secret = '', 'sites[0].secret'],
    [t => t.sites[1].heat.pop(), 'sites[1].heat'],
    [t => t.sites[1].heat[17] = 4.5, 'sites[1].heat[17]'],
    [t => t.entityCount = 25, 'entityCount'],
    [t => t.entities[0].max = 0, 'entities[0].max'],
    [t => t.entities[0].icon = 'merchant', 'entities[0].icon'],
    [t => t.entities[0].source = {}, 'entities[0].source'],
    [t => t.entities[0].description = 'а'.repeat(513), 'entities[0].description'],
    [t => t.entities[0].secret = 'а'.repeat(1025), 'entities[0].secret'],
    [t => t.entities[1].interaction = 'attack', 'entities[1].interaction'],
    [t => t.entities[1].do = ['self.опыт += 1'], 'entities[1].do'],
    [t => t.entities[2].label = '  ', 'entities[2].label'],
    [t => t.entities[3].heat[0] = -1, 'entities[3].heat[0]'],
  ]) {
    const t = ruins()
    change(t)
    assert.throws(() => validateGenerator(t),
      e => e instanceof ProjectError && e.path === 'generator.' + path && !!e.detail, path)
  }
})

test('Оформление из трёх слоёв доступно шаблону. В правила и представление игрока библиотека не попадает', () => {
  const source = project()
  const original = structuredClone(source)
  const build = buildProject(source)
  assert.deepEqual(source, original)
  assert.deepEqual(build.generators, original.campaign.generators)
  assert.equal(build.origins.башня, 'rules')
  assert.equal(build.origins.страж, 'packs[0]')
  assert.equal(build.origins['письмо.1'], 'campaign')
  assert.equal(build.origins.ник, 'campaign')
  assert.ok(!Object.hasOwn(build.script, 'generators'))
  const game = createSession(build)
  const { sessionId, revision } = game.view('gm')
  const result = game.dispatch('gm', {
    sessionId, revision, requestId: 1, kind: 'assign', actor: 'вика', player: 'anna',
  })
  assert.ok(result.ok, result.message)
  assert.equal(game.view('anna').entities.вика.controlled, true)
  assert.doesNotMatch(JSON.stringify(game.view('anna')), /generators|Затопленная почта|Знает пароль|спрятан ключ/)
  source.campaign.generators[1].sites[1].heat[24] = 19
  assert.deepEqual(build.generators, original.campaign.generators)
  assert.notEqual(buildProject(source).id, build.id)
})

test('Проверяются даже отключённые строки, ID портрета и ограничения сетки из правил', () => {
  const source = project()
  const [first, second] = source.campaign.generators
  delete source.rules.grid
  assert.throws(() => buildProject(source), { code: 'MAP', path: 'campaign.generators[1].grid' })
  second.grid = first.grid
  buildProject(source)
  second.entities[3].source = 'отсутствует'
  assert.throws(() => buildProject(source), { code: 'MISSING_REF', path: 'campaign.generators[1].entities[3].source' })
  delete second.entities[3].source
  second.entities[0].portrait = 'нет-портрета'
  assert.throws(() => encodeProject(source), { code: 'MISSING_REF', path: 'campaign.generators[1].entities[0].portrait' })
  second.entities[0].portrait = 'аватар'
  delete source.packs
  assert.throws(() => buildProject(source), { code: 'MISSING_REF', path: 'campaign.generators[1].entities[0].source' })
})

test('Шаблоны переживают перенос папки и архива. Правка битой ссылки не портит последний рабочий экспорт', async t => {
  const dir = await folder(t)
  const file = join(dir, 'Руины.npprj')
  const source = project()
  const original = buildProject(source)
  await writeProject(dir, source)
  await exportProject(file, await readProject(dir))
  const bytes = await readFile(file)
  assert.deepEqual(await importProject(file), source)
  assert.deepEqual(buildProject(decodeProject(bytes, 'Руины.npprj')), original)
  const broken = structuredClone(source)
  delete broken.assets.план
  await writeProject(dir, broken)
  assert.deepEqual(await readProject(dir), broken)
  assert.deepEqual(await readProject(join(dir, 'project.json.bak')), source)
  const error = { code: 'MISSING_REF', path: 'campaign.generators[1].backgrounds[0].asset' }
  await assert.rejects(exportProject(file, broken), error)
  assert.deepEqual(await readFile(file), bytes)
  assert.throws(() => decodeProject(Buffer.from(JSON.stringify(envelope('np-project', broken))), 'Чужой.npprj'), error)
})

test('Пустой список сохраняется явно, старые проекты и сохранения без списка сохраняют исходную метку', () => {
  const source = sample()
  const legacy = buildProject(source)
  assert.equal(legacy.id, '787e75d67c4b6eeda4ec2c138c8a4bce8cfebd8b249a987f4e3bd510bd2313a0')
  const bytes = encodeSave(legacy, createSession(legacy).save())
  const copy = decodeProject(encodeProject(source))
  assert.ok(!Object.hasOwn(copy.campaign, 'generators'))
  assert.ok(!Object.hasOwn(legacy, 'generators'))
  assert.equal(decodeSave(bytes, buildProject(copy)).buildId, legacy.id)
  copy.campaign.generators = []
  const empty = buildProject(decodeProject(encodeProject(copy)))
  assert.deepEqual(empty.generators, [])
  assert.throws(() => decodeSave(bytes, empty), { code: 'BUILD_MISMATCH' })
  copy.campaign.generators = null
  assert.throws(() => buildProject(copy), { code: 'SHAPE', path: 'campaign.generators' })
})
