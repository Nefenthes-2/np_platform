import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import {
  buildProject, encodeProject, decodeProject, encodePack, decodePack, exportPack, importPack,
  exportProject, importProject, writeProject, readProject, upgradePacks, encodeSave, decodeSave,
} from '../index.js'
import { makePack } from '../src/make-pack.js'
import { folder, sample } from './sample.js'
import { isPortalZone, layerIssue, zoneAt } from '../../shared/zone-layers.js'
import { portalReport } from '../../shared/portal-network.js'
import { createSession } from '../../engine/index.js'

const cell = (x, y) => ({ x, y })
const end = (board, point) => ({ board, zone: 'лестница', spawn: point })
const door = point => ({ id: 'лестница', label: 'Лестница', cells: [point], logic: { portal: true } })

function depot() {
  const source = sample()
  const { scene, entities } = source.campaign
  source.rules.types.Пост = { fields: { карта: 'pier', ключи: 1, открыто: { type: 'Boolean', calc: 'self.ключи > 0' } } }
  entities.пост = { type: 'Пост' }
  scene.hidden.push('пост')
  scene.zones = [
    { mode: 'Fight', cells: [cell(1, 1)] },
    { id: 'крапива', label: 'Крапива', cells: [cell(1, 1), cell(2, 1)], hidden: true, logic: {
      cost: 2, visibility: 'auto', events: { enter: 'Вход', leave: 'Выход', stay: 'Шаг', turn: 'Утро' },
      properties: { сила: 2, яд: false, описание: 'густая' },
    } },
    door(cell(2, 1)),
  ]
  source.assets.мох = { ...source.assets.аватар, name: 'мох.gif' }
  const visual = { color: '#598250', opacity: 0.35, texture: 'мох' }
  scene.atlas = { id: 'пост', field: 'карта', home: 'pier', boards: {
    'склад.2': {
      label: 'Чердак', map: { x: 'x', y: 'y', terrain: [[1, 1, 0], [1, 1, 1]], pieces: ['вика', 'ник'] },
      zones: [
        { id: 'мох', label: 'Мох', cells: [cell(2, 0), cell(2, 1)], visual },
        { ...door(cell(2, 1)), visual: { color: '#0165ee', opacity: 0 } },
      ],
    },
  } }
  scene.portals = [{ id: 'вверх', label: 'На чердак', from: end('pier', cell(0, 1)),
    to: end('склад.2', cell(1, 1)), twoWay: true, when: { id: 'пост', field: 'открыто' } }]
  scene.boardLayout = { pier: { x: -18.5, y: 30, region: 'Гавань' },
    'склад.2': { x: 200, y: 70, region: 'Гавань', location: 'Склад', floor: 'Верхний' } }
  return source
}

test('Вход рядом с лестницей, несколько слоёв на клетке, скрытая логика и вычисляемое условие', async t => {
  const source = depot(), original = structuredClone(source)
  const { scene } = source.campaign
  const build = buildProject(source)
  assert.deepEqual(build.scene.zones, scene.zones)
  assert.deepEqual(zoneAt(build.scene.zones, 2, 1).map(z => z.id), ['крапива', 'лестница'])
  assert.equal(isPortalZone(build.scene.zones[1]), false)
  assert.deepEqual(portalReport(build.scene).unreachable, [])
  assert.deepEqual(build.scene.boardLayout, scene.boardLayout)
  assert.deepEqual(source, original)
  const root = await folder(t)
  const file = join(root, 'гавань.npprj')
  await writeProject(root, source)
  const opened = await readProject(root)
  assert.deepEqual(opened, original)
  await exportProject(file, opened)
  assert.deepEqual(await importProject(file), original)
  assert.equal(buildProject(decodeProject(encodeProject(opened))).id, build.id)
})

test('Упакованная доска переносит только свои текстуры. Привязка сохраняет источник перехода и порядок слоёв', async t => {
  const source = depot()
  const pack = makePack(source, { id: 'кладовая', version: '1', selection: { maps: ['склад.2'] } })
  assert.ok(pack.assets.мох)
  assert.equal(pack.portals, undefined)
  assert.deepEqual(pack.maps['склад.2'].zones, source.campaign.scene.atlas.boards['склад.2'].zones)
  assert.deepEqual(decodePack(encodePack(pack)), pack)
  const file = join(await folder(t), 'склад.nppack')
  await exportPack(file, pack)
  const { upgraded } = upgradePacks(source)
  delete upgraded.assets.мох
  delete upgraded.campaign.scene.atlas.boards['склад.2'].zones
  upgraded.packs = [await importPack(file)]
  upgraded.campaign.map_bindings = { 'склад.2': 'склад.2' }
  const next = buildProject(decodeProject(encodeProject(upgraded)))
  assert.deepEqual(next.scene.atlas.boards['склад.2'].zones, pack.maps['склад.2'].zones)
  assert.deepEqual(next.assets.мох, source.assets.мох)
  assert.equal(next.scene.portals[0].to.zone, 'лестница')
  const broken = structuredClone(pack)
  broken.maps['склад.2'].zones[0].visual.opacity = '0.5'
  assert.throws(() => encodePack(broken), { path: 'pack.maps.склад.2.zones[0].visual.opacity' })
  // Even a lower-priority image reference should work after disabling the winner.
  upgraded.packs.unshift({ format: 2, id: 'старый', version: '1', maps: {
    'склад.2': { zones: [{ ...door(cell(1, 0)), visual: { color: '#ff00ff', opacity: 1, texture: 'забыто' } }] },
  } })
  assert.throws(() => buildProject(upgraded), { code: 'MISSING_REF', path: 'packs[0].maps.склад.2.zones[0].visual.texture' })
})

test('Декор на стене допустим. Проходимость важнее цены и учитывает последний явно заданный флаг', () => {
  const source = depot()
  const scene = source.campaign.scene
  const upper = scene.atlas.boards['склад.2']
  const stairs = scene.portals[0]
  stairs.to.spawn = cell(2, 0)
  upper.zones.push({ id: 'пол', label: 'Пол', cells: [cell(2, 0)], logic: { cost: 4 } })
  const blocked = () => assert.throws(() => buildProject(source), { code: 'MAP', path: 'campaign.scene.portals[0].to.spawn' })
  blocked()
  upper.zones.at(-1).logic.passable = true
  buildProject(source)
  upper.zones.push({ id: 'замок', label: 'Замок', hidden: true, cells: [cell(2, 0)], logic: { passable: false } })
  blocked()
  upper.zones.at(-1).cells[0] = cell(0, 0)
  assert.throws(() => buildProject(source), { path: 'campaign.scene.atlas.boards.склад.2.map.pieces[0]' })
  upper.zones.at(-1).logic.passable = true
  scene.portals[0].from.spawn = cell(2, 0)
  assert.throws(() => buildProject(source), { path: 'campaign.scene.portals[0].from.spawn' })
  scene.zones.push({ id: 'мост', label: 'Мост', cells: [cell(2, 0)], logic: { passable: true } })
  buildProject(source)
})

test('Условия, направления и скрытие меняют достижимость, пропущенная карта видна в отчёте', () => {
  const { scene } = depot().campaign
  const edge = scene.portals[0]
  ;[edge.from, edge.to] = [edge.to, edge.from]
  edge.twoWay = false
  assert.deepEqual(portalReport(scene).unreachable, ['склад.2'])
  edge.twoWay = true
  assert.deepEqual(portalReport(scene).unreachable, [])
  scene.zones[2].hidden = true
  assert.deepEqual(portalReport(scene).unreachable, ['склад.2'])
  scene.zones[2].hidden = false
  scene.atlas.boards['склад.2'].zones[1].hidden = true
  assert.deepEqual(portalReport(scene).unreachable, ['склад.2'])
  delete scene.atlas.boards['склад.2']
  const report = portalReport(scene)
  assert.equal(report.edges[0].valid, false)
  assert.deepEqual(report.issues.map(i => i.path), ['boardLayout.склад.2', 'portals[0].from.board'])
})

test('Сборка указывает точный слой, ключ или клетку на каждой доске', () => {
  const upper = 'atlas.boards.склад.2.zones[0]'
  for (const [change, path] of [
    [(s, trap) => { delete trap.logic }, 'zones[1]'],
    [(s, trap) => { trap.hidden = 1 }, 'zones[1].hidden'],
    [(s, trap) => { trap.label = ' ' }, 'zones[1].label'],
    [(s, trap) => { trap.logic.cost = 1.5 }, 'zones[1].logic.cost'],
    [(s, trap) => { trap.logic.passable = 'да' }, 'zones[1].logic.passable'],
    [(s, trap) => { trap.logic.portal = false }, 'zones[1].logic.portal'],
    [(s, trap) => { trap.logic.visibility = 'private' }, 'zones[1].logic.visibility'],
    [(s, trap) => { trap.logic.events.enter = 'Дать опыт' }, 'zones[1].logic.events.enter'],
    [(s, trap) => { trap.logic.events.tick = 'тик' }, 'zones[1].logic.events.tick'],
    [(s, trap) => { trap.logic.properties.яд = { уровень: 1 } }, 'zones[1].logic.properties.яд'],
    [(s, trap) => { trap.cells.push(cell(2, 1)) }, 'zones[1].cells[2]'],
    [(s, trap) => { trap.cells[0].x = -1 }, 'zones[1].cells[0]'],
    [(s, trap) => { trap.cells[0].y = 2 }, 'zones[1].cells[0]'],
    [(s, trap) => { trap.mode = 'Fight' }, 'zones[1].mode'],
    [(s, trap) => { s.zones[2].id = trap.id }, 'zones[2].id'],
    [s => s.zones.push({ mode: 'Travel', cells: [cell(1, 1)] }), 'zones[3].cells[0]'],
    [(s, t, v) => { v.texture = 'пропал' }, upper + '.visual.texture'],
    [(s, t, v) => { v.color = 'olive' }, upper + '.visual.color'],
    [(s, t, v) => { v.opacity = 1.1 }, upper + '.visual.opacity'],
  ]) {
    const source = depot(), { scene } = source.campaign
    change(scene, scene.zones[1], scene.atlas.boards['склад.2'].zones[0].visual)
    assert.throws(() => buildProject(source), { path: 'campaign.scene.' + path }, path)
  }
  assert.equal(layerIssue({ id: 'пусто', label: 'Датчик', cells: [cell(1, 1)], logic: {} }), null)
})

test('Условие проверяется по итоговым типам, узлы и оба конца перехода должны существовать', () => {
  for (const [change, path] of [
    [(s, p) => { p.to.board = 'нет' }, 'portals[0].to.board'],
    [(s, p) => { p.to.zone = 'мох' }, 'portals[0].to.zone'],
    [(s, p) => { p.to.board = 'pier' }, 'portals[0].to.board'],
    [(s, p) => { p.from.spawn = cell(7, 1) }, 'portals[0].from.spawn'],
    [(s, p) => { p.to.spawn.x = 0.5 }, 'portals[0].to.spawn'],
    [(s, p) => { delete p.to.spawn }, 'portals[0].to.spawn'],
    [(s, p) => { delete p.twoWay }, 'portals[0].twoWay'],
    [(s, p) => { p.when.field = 'ключи' }, 'portals[0].when.field'],
    [(s, p) => { p.when.equals = 'false' }, 'portals[0].when.equals'],
    [(s, p) => { p.when.id = 'никто' }, 'portals[0].when.id'],
    [(s, p) => { s.portals.push(structuredClone(p)) }, 'portals[1].id'],
    [s => { s.boardLayout.pier.x = '2' }, 'boardLayout.pier.x'],
    [s => { s.boardLayout.pier.floor = 2 }, 'boardLayout.pier.floor'],
    [s => { s.boardLayout.удалён = { x: 1, y: 1 } }, 'boardLayout.удалён'],
  ]) {
    const source = depot(), { scene } = source.campaign
    change(scene, scene.portals[0])
    assert.throws(() => buildProject(source), { path: 'campaign.scene.' + path }, path)
  }
})

test('Старое вычисляемое поле атласа допускает сценарные переходы. Для ручной связи нужен записываемый выбор', () => {
  const source = depot(), { scene } = source.campaign
  source.rules.types.Пост.fields.карта = { type: 'String', calc: "self.ключи > 0 ? 'pier' : 'склад.2'" }
  assert.throws(() => buildProject(source), { path: 'campaign.scene.atlas.field' })
  delete scene.portals
  delete scene.boardLayout
  const loaded = buildProject(decodeProject(encodeProject(source)))
  assert.ok(!Object.hasOwn(loaded.scene, 'portals'))
  assert.ok(!Object.hasOwn(loaded.scene, 'boardLayout'))
  assert.equal(buildProject(sample()).id, '787e75d67c4b6eeda4ec2c138c8a4bce8cfebd8b249a987f4e3bd510bd2313a0')
})

test('Архив и партия согласны с графом. Закрытая дверь с любой стороны исключает переход', () => {
  for (const closed of ['from', 'to', 'mask', 'none']) {
    const source = depot(), { scene } = source.campaign
    scene.mode = 'free'
    scene.hidden = ['пост']
    if (closed === 'from') scene.zones[2].hidden = true
    if (closed === 'to') scene.atlas.boards['склад.2'].zones[1].hidden = true
    if (closed === 'mask') scene.zones[1].logic.visibility = 'hide'
    const build = buildProject(decodeProject(encodeProject(source)))
    const report = portalReport(build.scene)
    assert.deepEqual(report.unreachable, closed === 'none' ? [] : ['склад.2'], closed)
    const game = createSession(build)
    const send = command => {
      const { sessionId, revision } = game.view('gm')
      const result = game.dispatch('gm', { ...command, sessionId, revision, requestId: 'переход-' + revision })
      assert.ok(result.ok, result.message)
    }
    send({ kind: 'assign', actor: 'вика', player: 'a' })
    const guest = game.view('a')
    assert.ok(!(guest.map.zones ?? []).some(z => z.id === 'крапива' || z.logic))
    assert.ok(!guest.boardLayout && !guest.portals)
    send({ kind: 'action', actor: 'вика', action: 'Идти', args: { кX: 2, кY: 1 } })
    if (closed !== 'none') {
      assert.equal(game.view('gm').portal, undefined, closed)
      continue
    }
    assert.equal(game.view('gm').portal.id, 'вверх')
    send({ kind: 'portal', id: 'вверх', accept: true })
    const state = decodeSave(encodeSave(build, game.save()), build)
    const restored = createSession(build, { state }).view('gm')
    assert.equal(restored.map.board.id, 'склад.2')
    assert.deepEqual(restored.entities.вика.position, cell(1, 1))
  }
})
