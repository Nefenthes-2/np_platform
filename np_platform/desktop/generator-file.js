import { randomUUID } from 'node:crypto'
import { validateGenerator } from '../packages/project/generators.js'
import { checkAssets } from '../packages/project/src/assets.js'
import { record } from '../packages/project/src/checks.js'
import { commit, fileOperation, readBytes } from '../packages/project/src/files.js'
import { asBytes, checkJson, envelope, parseJson, payload } from '../packages/project/src/json.js'

const format = 'np-generator'

export function imageIds(templates) {
  const ids = new Set()
  for (const t of templates) {
    for (const row of t.backgrounds) ids.add(row.asset)
    for (const row of t.entities) if (row.portrait !== undefined) ids.add(row.portrait)
  }
  return ids
}

export function sameImage(a, b) {
  return a.mime === b.mime && a.data === b.data
}

export function freshImage(asset) {
  const id = 'image-' + randomUUID()
  checkAssets({ [id]: checkJson(asset, 'image') })
  return { id, asset: structuredClone(asset) }
}

// A file is a reusable recipe, not a second campaign. Materialize just
// the chosen visible appearance. Never serialize the source entity or ID.
export function encodeGenerator({ template, assets = {}, entities = {} }) {
  validateGenerator(checkJson(template, 'generator'), { assets })
  const copy = structuredClone(template)
  const occupied = imageIds([copy]), aliases = new Map(), embedded = new Map()
  function publicImage(id) {
    if (occupied.has(id)) return id
    if (aliases.has(id)) return aliases.get(id)
    const image = Object.hasOwn(assets, id) && assets[id]
    if (!image) throw Error('Нет изображения для выбранного облика.')
    let key = 'portrait-' + (aliases.size + 1)
    while (occupied.has(key) || Object.hasOwn(entities, key) || Object.hasOwn(assets, key)) key += '_'
    aliases.set(id, key)
    embedded.set(key, { name: key + '.' + image.mime.split('/')[1], mime: image.mime, data: image.data })
    return key
  }
  for (const row of copy.entities) {
    if (row.source === undefined) continue
    const source = Object.hasOwn(entities, row.source) && entities[row.source]
    if (source && !source.hidden && !row.portrait && !row.icon) {
      if (source.portrait) row.portrait = publicImage(source.portrait)
      else if (source.icon) row.icon = source.icon
    }
    delete row.source
  }
  const art = Object.fromEntries([...imageIds([copy])].map(id => [id, embedded.get(id) ?? assets[id]]))
  validateGenerator(copy, { entities: {}, assets: art })
  checkAssets(art)
  return asBytes(envelope(format, { template: copy, assets: art }), 'template.npgen')
}

function read(bytes, path) {
  const data = payload(parseJson(bytes, path), format, path)
  const { template, assets } = record(data, path, ['template', 'assets'])
  checkAssets(assets)
  validateGenerator(template, { assets, entities: {} })
  if (imageIds([template]).size !== Object.keys(assets).length)
    throw Error('В файле шаблона есть лишние изображения.')
  return data
}

export function decodeGenerator(bytes, existing = {}, path = 'template.npgen') {
  const { template, assets } = read(bytes, path)
  const ids = new Map(), added = new Map()
  for (const [id, asset] of Object.entries(assets)) {
    const original = Object.hasOwn(existing, id) && existing[id]
    if (original && sameImage(original, asset)) { ids.set(id, id); continue }
    const match = Object.keys(existing).find(key => sameImage(existing[key], asset))
    if (match) { ids.set(id, match); continue }
    const target = original ? 'image-' + randomUUID() : id
    ids.set(id, target)
    added.set(target, asset)
  }
  for (const row of template.backgrounds) row.asset = ids.get(row.asset)
  for (const row of template.entities) if (row.portrait) row.portrait = ids.get(row.portrait)
  return { template, assets: Object.fromEntries(added) }
}

export function writeGenerator(path, bytes) {
  return fileOperation(path, file => commit(file, bytes, read))
}

export function readGenerator(path, assets) {
  return fileOperation(path, async file => decodeGenerator(await readBytes(file), assets, file))
}
