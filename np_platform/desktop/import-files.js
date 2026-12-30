// Host-only import. Keep file contents here, send just the catalogue to the GM,
// and re-evaluate the selection against the current source before installation.
import {
  buildProject, buildForParty, decodeEntity, decodePack, decodeProject, limits, upgradePacks,
} from '../packages/project/index.js'
import { checkImage, checkMetadata } from '../packages/project/src/assets.js'
import { ensure, record, text } from '../packages/project/src/checks.js'
import { checkJson, parseJson } from '../packages/project/src/json.js'
import { emptyLayer } from './workshop-layer.js'
import { entityEntry, entityInfo, insertEntity } from './import-entities.js'
import {
  activeMap, mapEntries, standaloneMap, mapInfo, changeMap, changeBackground, setPortrait,
} from './import-maps.js'

const materials = new WeakMap()
const types = new Map([
  ['png', 'image/png'], ['jpeg', 'image/jpeg'], ['jpg', 'image/jpeg'], ['webp', 'image/webp'],
])
const entries = obj => Object.entries(obj ?? {})
const has = Object.hasOwn

function checkName(name) {
  text(name, 'file.name')
  ensure(!/[\\/:*?"<>|\u0000-\u001f]/u.test(name) && !/[. ]$/.test(name),
    'PATH', 'file.name', 'передайте имя файла без пути')
}

function material(name, kind, rows) {
  const token = Object.freeze({ name, kind })
  const items = new Map(rows.map(row => [row.key, row]))
  ensure(items.size === rows.length, 'DUPLICATE', 'file', 'повторяется идентификатор материала')
  ensure(items.size, 'EMPTY', 'file', 'в проекте нет доступных объектов, карт или изображений')
  materials.set(token, items)
  return token
}

function images(assets) {
  return entries(assets).map(([id, image]) => ({ key: 'image:' + id, kind: 'image', id, label: image.name, image }))
}

// For a project folder the caller resolves companion files with readProject.
// The file picker and this module never follow paths from a dropped manifest.
export function projectImport(name, source) {
  checkName(name)
  const build = buildProject(source)
  const maps = mapEntries(build)
  const matrix = new Set(maps.map(row => row.terrainId).filter(Boolean))
  const hidden = new Set(build.scene.hidden)
  return material(name, 'project', [
    ...entries(build.script.entities).filter(([id]) => !matrix.has(id))
      .map(([id, entity]) => entityEntry(id, entity, build.ui.entities, build.assets, hidden.has(id))),
    ...(build.templates ?? []).map(row => entityEntry(row.id, row.entity,
      { [row.id]: { ...row.ui, label: row.label } }, build.assets, row.hidden, 'template')),
    ...maps, ...images(build.assets),
  ])
}

function packImport(name, pack) {
  // A partial overlay is meaningful only as part of the complete pack.
  const cards = entries(pack.entities).filter(([, entity]) => typeof entity.type === 'string')
    .map(([id, entity]) => ({ ...entityEntry(id, entity, pack.ui?.entities, pack.assets), portable: true }))
  return material(name, 'pack', [
    { key: 'pack:' + pack.id, kind: 'pack', id: pack.id, label: pack.name ?? pack.id, pack },
    ...cards, ...mapEntries({ maps: pack.maps, assets: pack.assets, grid: pack.rules?.grid }),
    ...images(pack.assets),
  ])
}

export function readImport(name, bytes) {
  checkName(name)
  ensure(bytes instanceof Uint8Array && bytes.byteLength, 'FORMAT', 'file', 'нужен непустой файл')
  ensure(bytes.byteLength <= limits.fileBytes, 'LIMIT', 'file', 'размер файла превышает 48 МиБ')
  const dot = name.lastIndexOf('.')
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
  if (ext === 'npprj') return projectImport(name, decodeProject(bytes, name))
  if (ext === 'nppack') return packImport(name, decodePack(bytes))
  if (ext === 'npent') {
    const t = decodeEntity(bytes)
    const { id, fields, relations, type, fieldTypes, relationTypes, portrait, ...ui } = t
    delete ui.links
    const row = entityEntry(id, { type, fields, relations }, { [id]: ui })
    Object.assign(row, { fieldTypes, relationTypes, portrait, portable: true })
    return material(name, 'entity', [row])
  }
  if (ext === 'json') {
    const json = parseJson(bytes, name)
    if (json?.campaign && json.rules) return projectImport(name, decodeProject(bytes, name))
    return material(name, 'map', [standaloneMap(json, name)])
  }
  const mime = types.get(ext)
  ensure(mime, 'FORMAT', 'file', 'выберите .npent, .npprj, .nppack, карту .json, PNG, JPEG или WebP')
  const raw = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  checkImage(raw, mime, 'file')
  const asset = { mime, name, data: raw.toString('base64') }
  checkMetadata(asset, 'file')
  const id = name.slice(0, -ext.length - 1) || 'image'
  return material(name, 'image', images({ [id === '__proto__' ? 'image' : id]: asset }))
}

function target(source, { build, stock, view, choices, workshop } = {}) {
  if (view) ensure(view.role === 'gm', 'FORBIDDEN', 'view', 'импорт доступен только ведущему')
  stock ??= buildForParty(source, choices)
  build ??= stock
  const used = new Set([source.rules, ...(source.packs ?? []), source.campaign, build.script, view]
    .flatMap(row => Object.keys(row?.entities ?? {})))
  for (const t of build.templates ?? []) used.add(t.id)
  const scene = activeMap(build, view)
  return { source, stock, build, view, choices, workshop, used, ...scene }
}

function destination(source, context) {
  const env = target(source, context)
  env.next = structuredClone(source)
  if (env.choices !== undefined) env.choices = structuredClone(env.choices)
  env.lines = []
  env.layer = () => (env.work ??= env.workshop ? structuredClone(env.workshop) : emptyLayer())
  env.addAsset = ({ id, ...image }) => {
    const assets = env.next.assets ??= {}
    const fromPacks = new Set((source.packs ?? []).flatMap(p => Object.keys(p.assets ?? {})))
    // Do not bind a new portrait to a resource that disappears or changes
    // when an unrelated pack is disabled or moved in the priority order.
    for (const [otherId, other] of Object.entries(assets)) {
      if (!fromPacks.has(otherId) && other.mime === image.mime && other.data === image.data) return otherId
    }
    const stem = id.length > 240 ? 'image' : id
    let name = id
    for (let n = 2; has(assets, name) || fromPacks.has(name); ++n) name = stem + '-' + n
    assets[name] = image
    return name
  }
  return env
}

const migration = 'Для подключения создаётся копия с пакетами версии 2. Совпадающие сущности объединяются по полям.'
const shared = 'Пакет может изменить общие правила и доступ к данным для всех участников.'

function packInfo(env, row) {
  const { id, label, pack } = row
  const entry = { key: row.key, kind: row.kind, label, id, version: pack.version }
  const warnings = [shared]
  if (env.source.pack_format !== 2) warnings.unshift(migration)
  if (env.source.packs?.some(p => p.id === id)) entry.error = 'Уже подключён пакет «' + id + '».'
  entry.warning = warnings.join(' ')
  return entry
}

function attachPack(env, row) {
  const info = packInfo(env, row)
  ensure(!info.error, 'DUPLICATE', 'pack.id', info.error)
  if (env.next.pack_format !== 2) {
    env.next = upgradePacks(env.next).upgraded
    env.lines.push(migration)
  }
  ;(env.next.packs ??= []).push(structuredClone(row.pack))
  if (env.choices?.order) env.choices.order.push(row.id)
  env.lines.push(row.label + ' · ' + row.pack.version, shared)
  return { title: 'Подключить пакет', id: row.id }
}

function itemsOf(material) {
  const items = materials.get(material)
  ensure(items, 'MISSING_REF', 'file', 'выберите файл заново')
  return items
}

export function importCatalog(source, material, context) {
  const env = target(source, context)
  const items = Array.from(itemsOf(material).values(), row => {
    const { key, kind, label, id } = row
    try {
      if (kind === 'entity') return entityInfo(env, row)
      if (kind === 'pack') return packInfo(env, row)
      if (kind === 'map') return mapInfo(env, row)
      return { key, kind, label, id }
    } catch (error) {
      return { key, kind, label, id, error: error.message }
    }
  })
  // The number of link choices can exceed the number of input rows.
  return checkJson({ name: material.name, items }, 'catalog')
}

function finish(env, kind, summary) {
  const { next: source, choices, lines, work } = env
  const basis = buildProject(source)
  const build = choices === undefined ? basis : buildForParty(source, choices)
  ensure(work || build.id !== env.stock.id, 'NO_CHANGE', 'selection', 'выбранный материал уже используется без изменений')
  if (kind === 'pack') {
    const report = build.packReport
    for (const row of report.layers) {
      if (row.skipped) lines.push('«' + row.id + '» · ' + row.skipped.reason)
    }
    if (report.overlaps) lines.push('Пересечений пакетов — ' + report.overlaps + '. Предупреждений — ' + report.warnings + '.')
  }
  return { source, build, kind, ...summary, lines,
    ...(choices !== undefined && { choices }), ...(work !== undefined && { workshop: work }) }
}

export function prepareImport(source, material, selection, context) {
  record(checkJson(selection, 'selection'), 'selection')
  // The token includes the section prefix in addition to the complete ID.
  text(selection.key, 'selection.key', 280)
  const row = itemsOf(material).get(selection.key)
  ensure(row, 'MISSING_REF', 'selection.key', 'выберите материал из открытого файла')
  const env = destination(source, context)
  if (row.kind === 'entity') return finish(env, row.kind, insertEntity(env, row, selection))
  if (row.kind === 'pack') {
    record(selection, 'selection', ['key'])
    return finish(env, row.kind, attachPack(env, row))
  }
  if (row.kind === 'map') {
    record(selection, 'selection', ['key', 'replace'])
    return finish(env, row.kind, changeMap(env, row, selection))
  }
  record(selection, 'selection', ['key', 'background', 'portrait'])
  const asset = { id: row.id, ...row.image }
  if (selection.portrait !== undefined) {
    ensure(selection.background === undefined || selection.background === false, 'INPUT', 'selection.background',
      'выберите портрет или фон')
    return finish(env, row.kind, setPortrait(env, selection.portrait, asset))
  }
  ensure(selection.background === true, 'INPUT', 'selection.background', 'выберите фон или портрет')
  return finish(env, row.kind, changeBackground(env, asset))
}

export function removeBackground(source, context) {
  const env = destination(source, context)
  return finish(env, 'image', changeBackground(env))
}
