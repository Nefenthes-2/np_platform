import { isDeepStrictEqual } from 'node:util'
import { compileProject } from '../script.js'
import { blankProject, buildProject } from '../packages/project/index.js'
import { validFit } from '../packages/shared/map-fit.js'
import { ensure, key, record, reference, text } from '../packages/project/src/checks.js'

const has = Object.hasOwn
const gridFor = (grid, map) => map.grid ?? (grid === 'hex' ? 'hex' : 'square')
const attrs = ['x', 'y', 'terrain', 'pieces', 'presence', 'landscape', 'background', 'backgroundFit', 'fog', 'grid']

function boardOf(scene, board) {
  return board === null || board === scene.atlas?.home ? scene : reference(scene.atlas.boards, board, 'map.board')
}

export function activeMap(build, view) {
  const { scene } = build
  const board = view?.map?.board?.id ?? scene.atlas?.home ?? null
  const current = boardOf(scene, board)
  return { map: current.map, board, zones: current.zones }
}

// Only the surface and its artwork cross between projects. Linked matrices
// become the source world's initial numeric costs, never references to actors.
export function mapEntries({ scene, script, grid, assets, maps }) {
  const rows = []
  let world
  function add(id, label, map, section) {
    if (!map) return
    const terrainId = map.terrain?.id
    const row = { key: section + ':' + id, kind: 'map', id, label, terrainId }
    try {
      // A standalone pack can contain an overlay with only part of a board.
      // Check the surface separately before indexing it as a usable map.
      if (!script) {
        const { background, backgroundFit, ...input } = map
        map = checkSurface(input, grid).scene.map
        if (background !== undefined) map.background = background
        if (backgroundFit !== undefined) map.backgroundFit = backgroundFit
      }
      let terrain = map.terrain
      if (terrainId !== undefined && script) {
        world ??= compileProject(script)
        terrain = world.get(terrainId, terrain.field)
      }
      ensure(Array.isArray(terrain) && terrain.length && Array.isArray(terrain[0]), 'MAP', 'map.terrain',
        'для связанной или неполной карты нужен проект с её сеткой')
      row.surface = { grid: gridFor(grid, map), terrain, landscape: map.landscape, fog: map.fog }
      if (map.backgroundFit !== undefined) {
        ensure(map.background !== undefined && validFit(map.backgroundFit), 'MAP', 'map.backgroundFit',
          'проверьте привязку подложки')
        row.surface.backgroundFit = map.backgroundFit
      }
      if (map.background !== undefined) {
        const image = reference(assets ?? {}, map.background, 'map.background')
        row.image = { id: map.background, ...image }
      }
    } catch (error) {
      row.error = error.message
    }
    rows.push(row)
  }
  if (scene) add(scene.id, scene.id, scene.map, 'map')
  for (const [id, board] of Object.entries(scene?.atlas?.boards ?? {})) add(id, board.label, board.map, 'map')
  for (const [id, board] of Object.entries(maps ?? {})) add(id, board.label ?? id, board.map, 'catalog')
  return rows
}

function checkSurface(input, grid = 'both', assets = {}, id = 'map') {
  const { terrain, pieces = [], presence, ...surface } = record(input, 'map', attrs)
  ensure(Array.isArray(terrain), 'MAP', 'map.terrain', 'для карты со ссылкой на сетку выберите исходный .npprj')
  ensure(Array.isArray(pieces), 'MAP', 'map.pieces', 'ожидается список фигур')
  for (const piece of pieces) key(piece, 'map.pieces')
  if (presence !== undefined) record(presence, 'map.presence')
  const source = blankProject()
  source.rules.grid = grid
  source.assets = record(assets, 'board.assets')
  source.campaign.scene.id = id
  source.campaign.scene.map = { x: 'x', y: 'y', ...surface, pieces: [], terrain }
  return buildProject(source)
}

export function standaloneMap(data, name) {
  const input = Array.isArray(data) ? { terrain: data } : record(data, 'map')
  const board = has(input, 'map') ? record(input, 'board', ['id', 'label', 'map', 'assets']) : { map: input }
  if (board.id !== undefined) key(board.id, 'board.id')
  if (board.label !== undefined) text(board.label, 'board.label', 120)
  const [row] = mapEntries(checkSurface(board.map, 'both', board.assets, board.id))
  row.label = board.label ?? name
  return row
}

export function mapInfo(env, row) {
  const { key, kind, id, label, surface, error } = row
  if (error) return { key, kind, id, label, error }
  const { terrain, grid } = surface
  const width = terrain[0].length, height = terrain.length
  const info = { key, kind, id, label, width, height, grid }
  const scene = env.build.scene
  const flow = env.view?.turns?.mode ?? scene.modes?.[scene.mode]?.flow ??
    (['Fight', 'turns'].includes(scene.mode) ? 'turns' : 'free')
  if (env.map) {
    info.warning = 'Заменится настил активной карты. Фигуры, зоны и настройки обзора сохранятся.'
    const empty = !scene.atlas && flow === 'free' && !env.map.pieces.length && !env.zones?.length
    if (!Array.isArray(env.map.terrain)) info.error = 'Настил связан с правилами. Можно сменить только фон.'
    else if (grid !== gridFor(env.build.grid, env.map) && !(empty && env.build.grid === 'both'))
      info.error = 'Выберите карту с той же сеткой.'
    else if (!empty &&
      (env.map.terrain.length !== height || env.map.terrain[0].length !== width))
      info.error = 'Размеры можно менять только у пустой карты в свободном режиме без атласа.'
  } else if (env.build.grid !== 'both' && grid !== (env.build.grid ?? 'square'))
    info.error = 'Выберите сетку, разрешённую правилами этой кампании.'
  else if (flow === 'turns') info.warning = 'Первая карта добавится к столу с действующей очередью ходов.'
  return info
}

// Detach only the active binding. A catalog board may also be used elsewhere.
// The workshop's first board has no underlying project map or authored pieces.
export function writableMap(env) {
  const { next, stock, board, map } = env
  const scene = next.campaign.scene
  const target = boardOf(scene, board)
  const id = board ?? scene.id
  if (has(next.campaign.map_bindings ?? {}, id)) {
    const original = boardOf(stock.scene, board)
    target.map = structuredClone(original.map)
    if (original.zones !== undefined) target.zones = structuredClone(original.zones)
    delete next.campaign.map_bindings[id]
    env.lines.push('Для активной доски будет создана отдельная копия карты из каталога.')
  }
  if (!target.map && map && env.workshop?.map) {
    target.map = { ...structuredClone(map), pieces: [] }
    delete env.layer().map
  }
  return target
}

// A brush command and a remembered tile both refer to the old code. The GM
// sees the live legend, including standard paint on an unstyled project.
// Only rename codes in the incoming rows. Never bake a brush stroke into
// the author's rows or rewrite commands in the saved journal.
function setLandscape(env, map, incoming) {
  if (!incoming) {
    if (!map.landscape) return
    const { rows } = map.landscape
    if (rows.length === map.terrain.length && rows[0].length === map.terrain[0].length) {
      env.lines.push('В файле только стоимость клеток. Оформление карты сохранится.')
    } else delete map.landscape
    return
  }
  const { legend, rows } = structuredClone(incoming)
  const old = env.view?.map?.landscape?.legend ?? map.landscape?.legend ?? {}
  const available = [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789']
    .filter(code => !has(old, code) && !has(legend, code))
  const renamed = new Map()
  for (const [code, tile] of Object.entries(old)) {
    if (has(legend, code) && !isDeepStrictEqual(tile, legend[code])) {
      const next = available.shift()
      // The Engine has the full journal and will reject any unsafe conflict.
      if (!next) continue
      renamed.set(code, next)
      legend[next] = legend[code]
    }
    legend[code] = structuredClone(tile)
  }
  map.landscape = { legend, rows: renamed.size
    ? rows.map(row => row.replace(/[a-zA-Z0-9]/g, c => renamed.get(c) ?? c)) : rows }
  if (renamed.size) env.lines.push('Новые коды покрытий для сохранения прежней легенды — ' +
    Array.from(renamed, ([prev, next]) => prev + ' → ' + next).join(', ') + '.')
}

function backgroundNotice(env, map) {
  // A GM sees the entire map even when guests receive a masked view.
  return map.fog || env.view?.worldTools?.backgroundRestricted
    ? 'Новый фон виден только ведущему.' : 'Новый фон виден всем за столом.'
}

export function changeMap(env, row, { replace }) {
  const info = mapInfo(env, row)
  ensure(!info.error, 'MAP', 'map', info.error)
  ensure(replace === undefined || typeof replace === 'boolean', 'INPUT', 'selection.replace', 'ожидается true или false')
  ensure(!env.map || replace === true, 'CONFLICT', 'selection.replace', 'подтвердите замену настила карты')
  const target = writableMap(env)
  const { terrain, landscape, grid, fog } = row.surface
  const map = target.map ??= { x: 'x', y: 'y', pieces: [], grid, ...(fog && { fog: structuredClone(fog) }) }
  if (grid !== gridFor(env.build.grid, map)) map.grid = grid
  map.terrain = structuredClone(terrain)
  setLandscape(env, map, landscape)
  if (row.image) {
    map.background = env.addAsset(row.image)
    if (row.surface.backgroundFit) map.backgroundFit = { ...row.surface.backgroundFit }
    else delete map.backgroundFit
  }
  env.lines.push(info.label + ' · ' + info.width + ' × ' + info.height,
    'Фигуры и сценарии из файла не переносятся.')
  if (info.warning) env.lines.push(info.warning)
  if (row.image) env.lines.push(backgroundNotice(env, map))
  return { title: env.map ? 'Заменить настил карты' : 'Добавить карту', id: row.id }
}

export function changeBackground(env, image) {
  ensure(env.map, 'MAP', 'map', 'сначала добавьте карту')
  const { map } = writableMap(env)
  if (!image) {
    ensure(map.background !== undefined, 'MISSING_REF', 'map.background', 'у карты нет фона')
    delete map.background
    delete map.backgroundFit
    env.lines.push('Изображение останется в материалах проекта.')
    return { title: 'Убрать фон карты' }
  }
  const id = env.addAsset(image)
  ensure(id !== map.background, 'NO_CHANGE', 'map.background', 'это изображение уже служит фоном')
  map.background = id
  delete map.backgroundFit
  env.lines.push(image.name, backgroundNotice(env, map))
  return { title: 'Сменить фон карты', id }
}

export function setPortrait(env, id, image) {
  key(id, 'selection.portrait')
  reference(env.build.script.entities, id, 'selection.portrait')
  const resource = env.addAsset(image)
  ensure(resource !== env.build.ui.entities[id]?.portrait, 'NO_CHANGE', 'selection.portrait',
    'это изображение уже служит портретом')
  if (env.workshop?.objects.some(row => row.id === id)) {
    const row = env.layer().objects.find(row => row.id === id)
    row.ui = { ...row.ui, portrait: resource }
  } else {
    const ui = env.next.campaign.ui ??= {}
    const names = ui.entities ??= {}
    names[id] = { ...(has(names, id) && names[id]), portrait: resource }
  }
  env.lines.push(env.view?.entities?.[id]?.label ?? id, image.name)
  return { title: 'Сменить портрет', id }
}
