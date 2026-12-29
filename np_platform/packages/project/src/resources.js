import { createHash } from 'node:crypto'
import { ensure, key, record } from './checks.js'
import { assetPath, checkImage, checkMetadata, imageBytes } from './assets.js'
import { checkJson, limits } from './json.js'

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')

// Order is significant to NP Script and to historical build identifiers.
// Replace the data property in place in the key sequence, including in packs.
function swap(asset, from, to, value) {
  return Object.fromEntries(Object.entries(asset).map(([k, v]) => k === from ? [to, value] : [k, v]))
}

function mapResources(root, transform) {
  let count = 0
  function layer(node, prefix) {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return node
    const copy = { ...node }
    if (node.assets !== undefined) {
      const assets = record(node.assets, prefix + 'assets')
      const entries = Object.entries(assets)
      count += entries.length
      ensure(count <= limits.assetCount, 'LIMIT', prefix + 'assets', 'слишком много изображений во всех слоях')
      copy.assets = Object.fromEntries(entries.map(([id, asset]) => {
        const at = prefix + 'assets.' + id
        key(id, at)
        return [id, transform(asset, at)]
      }))
    }
    // Only the layers have resource dictionaries. A field named "assets" in
    // an ordinary game entity must remain a field, including during import.
    if (node.rules !== undefined) copy.rules = layer(node.rules, prefix + 'rules.')
    if (node.campaign !== undefined) copy.campaign = layer(node.campaign, prefix + 'campaign.')
    if (Array.isArray(node.packs)) copy.packs = node.packs.map((p, i) => layer(p, prefix + 'packs[' + i + '].'))
    return copy
  }
  return layer(root, '')
}

const dataUrl = /data:[^,\s]{0,256};base64,|^\s*data:image\//i
const imageData = /^(?:iVBORw0KGgo|R0lGOD[dl]h|\/9j\/|UklGR.{6}XRUJQ)/

// Unknown branches in unfinished drafts and session pack manifests must not
// become an alternate means of carrying unindexed image data.
function checkText(node, at) {
  if (typeof node === 'string') {
    ensure(!dataUrl.test(node) && !(node.length >= 32 && imageData.test(node)),
      'ASSET_DATA', at, 'добавьте изображение в материалы и укажите его ID')
  } else if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) checkText(node[i], at + '[' + i + ']')
  } else if (node && typeof node === 'object') {
    ensure(!(typeof node.data === 'string' && typeof node.mime === 'string' && node.mime.startsWith('image/')),
      'ASSET_DATA', at, 'вложенные изображения в JSON не допускаются')
    for (const [k, v] of Object.entries(node)) checkText(v, at ? at + '.' + k : k)
  }
}

function addSize(total, size, path) {
  const next = total + size
  ensure(next <= limits.allAssetsBytes, 'LIMIT', path, 'допускается 24 МиБ на все материалы')
  return next
}

// Caller has checked that the input is ordinary JSON. No user path becomes
// a filename. Only names derived from verified bytes can be written.
export function externalize(source, draft = false) {
  const files = new Map(), known = new Map()
  let total = 0
  const manifest = mapResources(source, (asset, at) => {
    if (asset?.missing === true) {
      ensure(draft, 'MISSING_ASSET', at, 'перед экспортом выберите замену потерянному ресурсу')
      const { missing, ...rest } = asset
      checkMetadata(rest, at, true)
      return rest
    }
    const ext = checkMetadata(asset, at)
    let path = known.get(asset.data)
    if (!path) {
      const data = imageBytes(asset, at + '.data')
      path = 'assets/' + sha256(data) + '.' + ext
      files.set(path, data)
      known.set(asset.data, path)
    }
    ensure(path.endsWith('.' + ext), 'ASSET_DATA', at + '.mime', 'тип изображения не соответствует данным')
    total = addSize(total, files.get(path).length, at + '.data')
    return swap(asset, 'data', 'path', path)
  })
  checkText(manifest, '')
  // Reuse already supplied strings while checking the previous working
  // version for .bak. This map never outlives the current operation.
  const encoded = draft ? new Map([...known].map(([data, path]) => [path, data])) : undefined
  return { manifest, files, encoded }
}

// One physical file can supply several logical names. Charge every reference
// against the in-memory limit before creating any Base64 representation.
export function references(manifest) {
  checkText(manifest, '')
  const paths = new Map()
  mapResources(manifest, (asset, at) => {
    checkMetadata(asset, at, true)
    const { path, mime } = asset
    if (!paths.has(path)) paths.set(path, { mime, at, count: 0 })
    paths.get(path).count++
    return asset
  })
  return paths
}

export function hydrate(manifest, refs, files, draft = false, encoded = new Map()) {
  let total = 0
  for (const [path, { mime, at, count }] of refs) {
    const bytes = files.get(path)
    if (!bytes) {
      ensure(draft, 'MISSING_ASSET', at, 'отсутствует файл ' + path)
      continue
    }
    total = addSize(total, bytes.length * count, at + '.path')
    ensure(sha256(bytes) === assetPath.exec(path)[1], 'DAMAGED', at + '.path', 'изменилось содержимое ' + path)
    checkImage(bytes, mime, at + '.path')
  }
  const source = mapResources(manifest, asset => {
    const { path } = asset
    if (!files.has(path)) return { ...asset, missing: true }
    if (!encoded.has(path)) encoded.set(path, files.get(path).toString('base64'))
    return swap(asset, 'path', 'data', encoded.get(path))
  })
  return checkJson(source, 'source')
}
