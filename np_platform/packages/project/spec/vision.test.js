import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createSession } from '../../engine/index.js'
import { digest } from '../src/json.js'
import {
  buildProject, decodeProject, decodeSave, encodeProject, encodeSave, exportProject, importProject,
  readProject, readSave, writeProject, writeSave,
} from '../index.js'
import { sample, folder } from './sample.js'

function port() {
  const source = sample()
  const { map } = source.campaign.scene
  map.landscape = {
    legend: {
      g: { kind: 'grass', label: 'Луг', color: '#80aD4A' },
      G: { kind: 'forest', label: 'Роща', opaque: true },
      0: { kind: 'water', label: 'Залив', opaque: false },
    },
    rows: ['gG0', 'ggg'],
  }
  map.fog = { radius: 5, field: 'лимит' }
  return source
}

function expedition() {
  const source = port()
  const { scene, entities, ui } = source.campaign
  scene.mode = 'Travel'
  scene.hidden = []
  source.rules.types.Курьер.actions.Идти.when = 'max(abs(self.x - кX), abs(self.y - кY)) == 1'
  const { map } = scene
  const grid = source.rules.entities['порт:почта'].fields.пол
  const width = 128, height = 96
  grid.length = 0
  map.landscape.rows = []
  map.landscape.legend.R = { kind: 'ruins', label: 'Старая башня' }
  for (let y = 0; y < height; y++) {
    const cells = Array(width).fill('g')
    if (y === 2) {
      cells[5] = 'G'
      cells[7] = '0'
    }
    if (y === height - 1) cells[width - 1] = 'R'
    map.landscape.rows.push(cells.join(''))
    grid.push(cells.map(code => code === '0' ? 0 : code === 'G' ? 2 : 1))
  }
  entities.вика.fields = { x: 2, y: 2 }
  entities.ник.fields = { x: width - 2, y: height - 1, заметка: 'Секрет' }
  ui.fields.Район = { пол: { visibility: 'gm' } }
  return source
}

test('Прежняя карта сохраняет метку сборки. Оформление и туман подключаются независимо', () => {
  const source = sample()
  const original = buildProject(source)
  // Метка тестовой кампании до добавления landscape и fog.
  assert.equal(original.id, '787e75d67c4b6eeda4ec2c138c8a4bce8cfebd8b249a987f4e3bd510bd2313a0')
  assert.deepEqual(original.scene.map, source.campaign.scene.map)
  const { landscape, fog } = port().campaign.scene.map
  const map = source.campaign.scene.map
  map.landscape = landscape
  const painted = buildProject(source)
  assert.ok(!Object.hasOwn(painted.scene.map, 'fog'))
  assert.deepEqual(painted.scene.map.terrain, original.scene.map.terrain)
  delete map.landscape
  map.fog = fog
  const masked = buildProject(source)
  assert.ok(!Object.hasOwn(masked.scene.map, 'landscape'))
  assert.ok(!Object.hasOwn(masked.scene.map.fog, 'memory'))
  map.landscape = landscape
  const both = buildProject(source)
  assert.equal(new Set([original.id, painted.id, masked.id, both.id]).size, 4)
  map.landscape.legend.G.opaque = false
  assert.notEqual(buildProject(source).id, both.id)
  assert.equal(both.scene.map.landscape.legend.G.opaque, true)
  assert.equal(both.scene.map.landscape.legend['0'].opaque, false)
  assert.ok(!Object.hasOwn(both.scene.map.landscape.legend.g, 'opaque'))
})

test('Подписи клеток переносятся без обрезки, после удаления возвращается прежняя метка порта', () => {
  const source = port()
  const { legend } = source.campaign.scene.map.landscape
  const old = buildProject(source)
  // Метка проекта с настроенной легендой до введения badge.
  assert.equal(old.id, '8821f8726ee3a9f05becfffc942859b5203088e53c5ad4aa7431df14524c9e3b')
  const save = encodeSave(old, createSession(old).save())
  legend.G.badge = '🌲 Юг-1'
  legend['0'].badge = '🌊'
  const imported = decodeProject(encodeProject(source), 'Порт.npprj')
  assert.deepEqual(imported, source)
  const marked = buildProject(imported)
  assert.deepEqual(marked.scene.map.landscape.legend, legend)
  assert.ok(!Object.hasOwn(marked.scene.map.landscape.legend.g, 'badge'))
  assert.notEqual(marked.id, old.id)
  assert.throws(() => decodeSave(save, marked), { code: 'BUILD_MISMATCH' })
  delete legend.G.badge
  delete legend['0'].badge
  const restored = buildProject(source)
  assert.deepEqual(restored, old)
  assert.equal(decodeSave(save, restored).buildId, old.id)
})

test('У ошибки короткой подписи есть путь до кода легенды, управляющие знаки запрещены и внутри', () => {
  const source = port()
  const { G } = source.campaign.scene.map.landscape.legend
  for (const badge of [
    null, 3, false, [], {}, '', ' Лес', 'Лес ', '\u00a0Лес', 'Лес\u2003',
    '🌲 Юг-12', 'е\u0308лка А', 'а\0б', 'а\tб', 'а\rб', 'а\nб', 'а\u001fб',
    'а\u007fб', 'а\u0080б', 'а\u0085б', 'а\u009fб', 'а\u2028б', 'а\u2029б',
  ]) {
    G.badge = badge
    assert.throws(() => encodeProject(source), {
      code: 'MAP', path: 'campaign.scene.map.landscape.legend.G.badge',
    }, JSON.stringify(badge))
  }
})

test('У разных фигур радиус берётся из числового поля либо из настроек карты', () => {
  const source = port()
  const { map } = source.campaign.scene
  // У курьеров «лимит» вычисляется родителем. У маяка такого поля нет.
  source.rules.types.Маяк = { fields: { x: 2, y: 1 } }
  source.packs[0].entities.башня = { type: 'Маяк' }
  map.pieces.push('башня')
  assert.deepEqual(buildProject(source).scene.map.fog, { radius: 5, field: 'лимит' })
  source.rules.types.Маяк.fields.лимит = { type: 'Number?' }
  assert.equal(buildProject(source).scene.map.fog.radius, 5)
  source.rules.types.Маяк.fields.лимит = 'близко'
  assert.throws(() => buildProject(source), error => {
    assert.equal(error.path, 'campaign.scene.map.fog.field')
    assert.match(error.message, /башня/)
    return true
  })
  map.fog = { radius: 64, field: 'взор', memory: false }
  assert.deepEqual(buildProject(source).scene.map.fog, map.fog)
  map.pieces = []
  map.fog.radius = 1
  assert.deepEqual(buildProject(source).scene.map.fog, map.fog)
})

test('Проверка указывает строку, клетку, запись легенды или поле тумана, которое надо исправить', () => {
  for (const [modify, path] of [
    [map => map.landscape.rows.pop(), 'landscape.rows'],
    [map => map.landscape.rows[1] = 'gg', 'landscape.rows[1]'],
    [map => map.landscape.rows[1] = ['g', 'g', 'g'], 'landscape.rows[1]'],
    [map => map.landscape.rows[0] = 'g 0', 'landscape.rows[0][1]'],
    [map => map.landscape.rows[1] = 'ggЖ', 'landscape.rows[1][2]'],
    [map => map.landscape.rows[1] = 'gMg', 'landscape.rows[1][1]'],
    [map => map.landscape.legend.gg = { label: 'Трава', kind: 'grass' }, 'landscape.legend.gg'],
    [map => map.landscape.legend.G.label = ' ', 'landscape.legend.G.label'],
    [map => map.landscape.legend.G.label = 'А'.repeat(121), 'landscape.legend.G.label'],
    [map => map.landscape.legend.G.kind = 'woods', 'landscape.legend.G.kind'],
    [map => map.landscape.legend.g.color = '#fe4', 'landscape.legend.g.color'],
    [map => map.landscape.legend.g.color = 'blue', 'landscape.legend.g.color'],
    [map => map.landscape.legend.g.opaque = 1, 'landscape.legend.g.opaque'],
    [map => map.landscape.legend.G.cost = 2, 'landscape.legend.G.cost'],
    [map => map.fog = {}, 'fog.radius'],
    [map => map.fog.radius = 0, 'fog.radius'],
    [map => map.fog.radius = 65, 'fog.radius'],
    [map => map.fog.radius = 2.5, 'fog.radius'],
    [map => map.fog.field = 'self.лимит', 'fog.field'],
    [map => map.fog.memory = 'false', 'fog.memory'],
    [map => map.fog.rows = ['222', '011'], 'fog.rows'],
  ]) {
    const source = port()
    modify(source.campaign.scene.map)
    assert.throws(() => buildProject(source), { path: 'campaign.scene.map.' + path })
  }
})

test('Проверяются размеры итоговой сетки после замены слоя, в том числе у встроенной матрицы', () => {
  const source = port()
  const map = source.campaign.scene.map
  const terrain = [[1, 2, 0, 1], [1, 1, 1, 1]]
  source.campaign.entities['порт:почта'] = { type: 'Район', fields: { пол: terrain } }
  assert.throws(() => buildProject(source), { path: 'campaign.scene.map.landscape.rows[0]' })
  map.landscape.rows = ['gG0g', 'gggg']
  assert.deepEqual(buildProject(source).scene.map.landscape.rows, map.landscape.rows)
  map.terrain = terrain
  assert.deepEqual(buildProject(source).scene.map.terrain, terrain)
  map.terrain = [[1, 1, 1], [1, 1, 1]]
  assert.throws(() => buildProject(source), { path: 'campaign.scene.map.landscape.rows[0]' })
})

test('После удаления вида местности черновик сохраняется, а исправная игра остаётся доступной', async t => {
  const root = await folder(t)
  const file = join(root, 'Причал.npprj')
  const source = port()
  await writeProject(root, source)
  await exportProject(file, source)
  delete source.campaign.scene.map.landscape.legend.G
  await writeProject(root, source)
  assert.deepEqual(await readProject(root), source)
  await assert.rejects(exportProject(file, source), {
    code: 'MISSING_REF', path: 'campaign.scene.map.landscape.rows[0][1]',
  })
  assert.deepEqual(await importProject(file), port())
  assert.deepEqual(await readProject(join(root, 'project.json.bak')), port())
})

test('При импорте .npprj карта гостя не может заменить авторские данные даже с верной контрольной суммой', () => {
  const source = expedition()
  const session = createSession(buildProject(source))
  issue(session, { kind: 'assign', actor: 'вика', player: 'anna' })
  const projected = session.view('anna').map
  for (const [field, path] of [['fog', 'fog.rows'], ['landscape', 'landscape.rows[0]']]) {
    const value = structuredClone(source)
    value.campaign.scene.map[field] = projected[field]
    const bytes = Buffer.from(JSON.stringify({ kind: 'np-project', format: 1, checksum: digest(value), value }))
    assert.throws(() => decodeProject(bytes, 'выгрузка.npprj'), error => {
      assert.ok(error.path.startsWith('campaign.scene.map.' + path), error.message)
      return true
    })
  }
})

test('Карта 128×96 с туманом и разным покрытием переносится в .npprj и запускается из веб-байтов', async t => {
  const root = await folder(t)
  const file = join(root, 'Переправа.npprj')
  const save = join(root, 'Почта.npsave')
  const source = expedition()
  const expected = buildProject(source)
  await writeProject(root, source)
  await exportProject(file, await readProject(root))
  const desktop = buildProject(await importProject(file))
  const web = buildProject(decodeProject(await readFile(file), 'Переправа.npprj'))
  assert.deepEqual(desktop, expected)
  assert.deepEqual(web, expected)
  const session = createSession(web, { seed: 912 })
  const view = session.view('gm')
  assert.equal(view.map.tiles.length, 96)
  assert.equal(view.map.tiles[0].length, 128)
  assert.equal(view.map.tiles[2][5], 2)
  assert.equal(view.map.tiles[2][7], 0)
  assert.deepEqual(view.map.landscape, web.scene.map.landscape)
  assert.equal(view.map.landscape.rows[95][127], 'R')
  assert.ok(!Object.hasOwn(view.map, 'fog'))
  const state = session.save()
  await writeSave(save, desktop, state)
  assert.deepEqual(await readFile(save), encodeSave(web, state))
  assert.deepEqual(await readSave(save, web), state)
  const restored = createSession(desktop, { state: decodeSave(await readFile(save), desktop) })
  assert.deepEqual(restored.view('gm').map, view.map)
  source.campaign.scene.map.fog.memory = false
  await assert.rejects(readSave(save, buildProject(source)), { code: 'BUILD_MISMATCH' })
})

function gmCommand(session, data) {
  const { sessionId, revision } = session.view('gm')
  return { sessionId, revision, requestId: revision + 1, ...data }
}

function issue(session, data) {
  const result = session.dispatch('gm', gmCommand(session, data))
  assert.ok(result.ok, result.message)
}

for (const memory of [true, false]) {
  const title = memory ? 'Разведанный маршрут переходит с фигурой' : 'Без памяти виден только конец маршрута'
  test(title + ' после загрузки .npsave', async t => {
    const source = expedition()
    if (!memory) source.campaign.scene.map.fog.memory = false
    const build = buildProject(source)
    const session = createSession(build, { seed: 39 })
    issue(session, { kind: 'assign', actor: 'вика', player: 'anna' })
    const before = session.view('anna')
    assert.equal(before.map.fog.rows[2][5], '2')
    assert.equal(before.map.fog.rows[2][6], '0')
    assert.equal(before.map.tiles[2][6], null)
    assert.equal(before.map.landscape.rows[2][6], ' ')
    assert.ok(!Object.hasOwn(before.map.landscape.legend, 'R'))
    assert.ok(!Object.hasOwn(before.entities, 'ник'))

    // Ведущий проводит фигуру через ранее неизведанные клетки.
    const route = { kind: 'route', actor: 'вика', action: 'Идти', args: { кX: 2, кY: 16 } }
    const plan = session.check('gm', gmCommand(session, route))
    assert.ok(plan.ok, plan.message)
    const mid = plan.path[Math.floor(plan.path.length / 2)]
    assert.equal(before.map.fog.rows[mid.y][mid.x], '0')
    issue(session, route)
    const explored = session.view('anna').map
    assert.equal(explored.fog.rows[2][2], memory ? '1' : '0')
    assert.equal(explored.fog.rows[mid.y][mid.x], memory ? '1' : '0')
    assert.equal(explored.fog.rows[16][2], '2')

    const file = join(await folder(t), 'Дозор.npsave')
    const state = session.save()
    await writeSave(file, build, state)
    const restored = decodeSave(await readFile(file), build)
    assert.deepEqual(restored, state)
    const reopened = createSession(build, { state: restored })
    assert.ok(reopened.view('anna').map.fog.rows.every(row => /^0+$/.test(row)))
    issue(reopened, { kind: 'assign', actor: 'вика', player: 'boris' })
    assert.deepEqual(reopened.view('boris').map, explored)
    assert.ok(reopened.view('anna').map.fog.rows.every(row => /^0+$/.test(row)))
    issue(reopened, { kind: 'assign', actor: 'ник', player: 'boris' })
    assert.equal(reopened.view('boris').map.landscape.rows[95][127], 'R')
    issue(reopened, { kind: 'assign', actor: 'ник', player: null })
    assert.deepEqual(reopened.view('boris').map, explored)
  })
}
