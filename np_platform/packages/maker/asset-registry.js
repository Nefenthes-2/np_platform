// The only objects stored by Draft are ordinary, portable path descriptors.
// A registry belongs to one open document (including its pack layers). No path
// in the editor is ever fetched, resolved against the machine, or used as a URL.
import { check, copy, Draft, entries, list, own, record } from './model.js'

const extensions = new Map([
  ['image/png', 'png'], ['image/jpeg', 'jpg'], ['image/webp', 'webp'], ['image/gif', 'gif'],
])
const MiB = 1024 * 1024
const owners = new WeakMap()

export function assetGroups(source) {
  const groups = [{ doc: source, at: 'assets', index: -1 }]
  list(source?.packs).forEach((pack, index) => {
    if (record(pack) && own(pack, 'assets')) groups.push({ doc: pack, at: 'packs[' + index + '].assets', index })
  })
  return groups
}

export function hasImageData(source) {
  if (typeof source === 'string') return /data:[^,\s]{0,256};base64,|^\s*data:image\//i.test(source) ||
    source.length >= 32 && /^(?:iVBORw0KGgo|R0lGOD[lh]|\/9j\/|UklGR.{6}XRUJQ)/.test(source)
  if (Array.isArray(source)) return source.some(hasImageData)
  if (!record(source)) return false
  if (typeof source.data === 'string' && typeof source.mime === 'string' && source.mime.startsWith('image/')) return true
  return Object.values(source).some(hasImageData)
}

function portable(path) {
  return typeof path === 'string' && path.startsWith('assets/') &&
    !/[\\:*?"<>|\u0000-\u001f\u007f]/.test(path) && path.split('/').every(part => part && !/[. ]$/.test(part))
}

function identity(asset, where) {
  check(record(asset) && typeof asset.name === 'string' && asset.name.trim() &&
    !/[\\:*?"<>|\u0000-\u001f]/u.test(asset.name) && asset.name.split('/').every(part => part && !/[. ]$/.test(part)),
    where + ' · укажите переносимое имя изображения.')
  check(extensions.has(asset.mime), where + ' · поддерживаются PNG, JPEG, GIF и WebP.')
}

async function hashData(data, where) {
  check(typeof data === 'string' && data.length && data.length % 4 === 0, where + ' · повреждены данные изображения.')
  check(globalThis.crypto?.subtle, 'Для проверки изображений откройте проект в приложении NP Maker или на localhost.')
  let bytes
  try {
    if (Uint8Array.fromBase64) bytes = Uint8Array.fromBase64(data, { lastChunkHandling: 'strict' })
    else {
      const binary = atob(data)
      bytes = new Uint8Array(binary.length)
      for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
    }
  } catch { throw Error(where + ' · не удалось прочитать изображение.') }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  const hash = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
  return { hash, size: bytes.length }
}

// Replace in place in the key order. Legacy build IDs can depend on that
// order, even when a desktop adapter supplies { name, data, mime }.
function exchange(asset, key, replacement, content) {
  return Object.fromEntries(Object.entries(asset).map(([k, v]) => k === key ? [replacement, content] : [k, v]))
}

function filesIn(source) {
  const paths = new Set()
  for (const { doc } of assetGroups(source))
    for (const [, asset] of entries(doc.assets)) if (!asset.missing) paths.add(asset.path)
  return paths
}

export class AssetRegistry {
  #files = new Map()
  #known = new Map()
  #missing = new Map()
  #previews = new Map()
  #previewBytes = 0
  #background
  #closed = false
  #historyBudget
  #previewBudget

  constructor({ historyBytes = 64 * MiB, previewBytes = 16 * MiB } = {}) {
    this.#historyBudget = historyBytes
    this.#previewBudget = previewBytes
  }

  get size() { return this.#files.size }
  get cacheSize() { return this.#previews.size }
  byteLength(asset) { return !asset?.missing ? this.#files.get(asset?.path)?.size : undefined }

  async stage(asset, where = 'Изображение') {
    identity(asset, where)
    if (asset.missing === true) {
      check(portable(asset.path) && !own(asset, 'data'), where + ' · некорректная ссылка на потерянный файл.')
      this.#missing.set(asset.path, asset.mime)
      return { ...asset }
    }
    const { data, mime } = asset
    let path = this.#known.get(data)
    if (!path) {
      const { hash, size } = await hashData(data, where)
      check(!this.#closed, 'Проект уже закрыт.')
      path = 'assets/' + hash + '.' + extensions.get(mime)
      if (!this.#files.has(path)) {
        this.#files.set(path, { data, size, mime })
        this.#known.set(data, path)
      }
    }
    check(this.#files.get(path).mime === mime, where + ' · тип не соответствует изображению.')
    const result = exchange(asset, 'data', 'path', path)
    owners.set(result, this)
    return result
  }

  async ingest(source) {
    // Limit temporary byte buffers to one hash operation at a time.
    const result = { ...source }
    if (Array.isArray(source.packs)) result.packs = source.packs.map(pack => record(pack) ? { ...pack } : pack)
    for (const { doc, at } of assetGroups(result)) {
      if (!own(doc, 'assets')) continue
      check(record(doc.assets), at + ' · нужен словарь изображений.')
      const assets = {}
      for (const [id, asset] of entries(doc.assets)) {
        const value = await this.stage(asset, at + '.' + id)
        Object.defineProperty(assets, id, { value, enumerable: true, writable: true, configurable: true })
      }
      doc.assets = assets
    }
    return result
  }

  validate(source) {
    check(!hasImageData(source), 'В исходнике не должно быть встроенных изображений. Выберите файл в разделе «Изображения».')
    for (const { doc, at } of assetGroups(source)) {
      if (!own(doc, 'assets')) continue
      check(record(doc.assets), at + ' · нужен словарь изображений.')
      for (const [id, asset] of entries(doc.assets)) {
        const where = at + '.' + id
        identity(asset, where)
        check(Object.keys(asset).every(k => ['name', 'mime', 'path', 'missing'].includes(k)),
          where + ' · в исходнике допустимы только сведения о файле. Добавьте его через «Изображения».')
        check(portable(asset.path), where + ' · верните относительный путь assets/… или замените изображение.')
        const file = this.#files.get(asset.path)
        const valid = asset.missing === true ? this.#missing.get(asset.path) === asset.mime :
          !own(asset, 'missing') && file?.mime === asset.mime
        check(valid, where + ' · неизвестный путь или тип. Выберите файл в разделе «Изображения».')
      }
    }
  }

  // Bind the final shared descriptors after Draft has reused unchanged objects.
  // Weak keys carry no hidden properties into JSON, copy() or structuredClone.
  bind(source) {
    for (const { doc } of assetGroups(source))
      for (const [, asset] of entries(doc.assets)) owners.set(asset, this)
  }

  restoreAsset(asset) {
    if (asset.missing === true) return { ...asset }
    const file = this.#files.get(asset.path)
    check(file && file.mime === asset.mime, 'Ресурс недоступен. Выберите файл в разделе «Изображения».')
    return exchange(asset, 'path', 'data', file.data)
  }

  restoreAssets(assets) {
    return Object.fromEntries(entries(assets).map(([id, asset]) => [id, this.restoreAsset(asset)]))
  }

  restore(source) {
    const result = copy(source)
    for (const { doc } of assetGroups(result)) if (own(doc, 'assets')) doc.assets = this.restoreAssets(doc.assets)
    return result
  }

  // The host CSP allows data: images. Build those strings only for the
  // requested content and share a bounded LRU between aliases.
  url(asset) {
    if (asset?.missing) return ''
    const path = asset?.path
    const file = this.#files.get(path)
    if (!file || file.mime !== asset.mime) return ''
    const cached = this.#previews.get(path)
    const url = cached ?? 'data:' + file.mime + ';base64,' + file.data
    if (cached) this.#previews.delete(path)
    else this.#previewBytes += url.length
    this.#previews.set(path, url)
    while (this.#previews.size > 48 || this.#previewBytes > this.#previewBudget)
      this.#forgetPreview(this.#previews.keys().next().value)
    return url
  }

  // Only keep the active backdrop decoded, never one per undo snapshot.
  backdrop(asset) {
    if (this.#background?.path === asset.path) return this.#background.image
    const url = this.url(asset)
    if (!url) return
    const image = new Image()
    image.decoding = 'async'
    image.src = url
    this.#background = { path: asset.path, image }
    return image
  }

  #forgetPreview(path) {
    const old = this.#previews.get(path)
    if (old) this.#previewBytes -= old.length
    this.#previews.delete(path)
  }

  collect(draft, protectedDraft) {
    const retained = filesIn(draft.value)
    if (retained.size === this.#files.size) return
    // A package proposal uses the document's registry. Evicting old steps in
    // that dialog must never invalidate the parent document, undo or redo.
    if (protectedDraft) {
      for (const step of [protectedDraft, ...protectedDraft.past, ...protectedDraft.future])
        for (const path of filesIn(step.value)) retained.add(path)
    }
    // The normal 50-entry text history is unchanged. For very large media
    // replacements preserve the latest undo and evict only the oldest tail.
    let bytes = 0
    for (const step of draft.future) for (const path of filesIn(step.value)) retained.add(path)
    for (let i = draft.past.length - 1; i >= 0; i--) {
      const extra = [...filesIn(draft.past[i].value)].filter(path => !retained.has(path))
      for (const path of extra) bytes += this.#files.get(path)?.size ?? 0
      if (!draft.future.length && i < draft.past.length - 1 && bytes > this.#historyBudget) {
        draft.past.splice(0, i + 1)
        break
      }
      for (const path of extra) retained.add(path)
    }
    for (const [path, file] of this.#files) {
      if (retained.has(path)) continue
      this.#files.delete(path)
      this.#known.delete(file.data)
      this.#forgetPreview(path)
      if (this.#background?.path === path) this.#background = undefined
    }
  }

  close() {
    this.#closed = true
    this.#files.clear()
    this.#known.clear()
    this.#missing.clear()
    this.#previews.clear()
    this.#previewBytes = 0
    this.#background = undefined
  }
}

// The active JSON, both history stacks and the saved comparison snapshot can
// all be copied and stringified without media. Existing non-media Draft users
// keep their synchronous API.
export class ResourceDraft extends Draft {
  #registry
  get registry() { return this.#registry }

  constructor(source, saved = true, registry = new AssetRegistry()) {
    super(source, saved)
    this.#registry = registry
    registry.validate(this.value)
    registry.bind(this.value)
  }

  static async open(source, saved = true) {
    const registry = new AssetRegistry()
    const clean = await registry.ingest(source)
    return new ResourceDraft(clean, saved, registry)
  }

  edit(label, mutate) {
    const changed = super.edit(label, next => {
      mutate(next)
      this.#registry.validate(next)
    })
    if (changed) {
      this.#registry.bind(this.value)
      this.#registry.collect(this)
    }
    return changed
  }

  document() { return this.#registry.restore(this.value) }
}

export function previewURL(asset) {
  if (!extensions.has(asset?.mime)) return ''
  // Raw records occur only in isolated external previews, e.g. .npent.
  if (typeof asset.data === 'string') return 'data:' + asset.mime + ';base64,' + asset.data
  return owners.get(asset)?.url(asset) || ''
}

export function backgroundImage(asset) {
  if (!asset || asset.missing) return
  const registry = owners.get(asset)
  if (registry) return registry.backdrop(asset)
  const url = previewURL(asset)
  if (!url) return
  const image = new Image()
  image.decoding = 'async'
  image.src = url
  return image
}

// Keep optional capabilities optional and consult the current adapter on
// every invocation (the shell can install additional methods after mounting).
export function resourceAPI(api, current) {
  const wrapped = Object.create(api)
  function adapt(method, invoke) {
    Object.defineProperty(wrapped, method, {
      get() {
        const run = api[method]
        if (typeof run !== 'function') return undefined
        return (...args) => invoke(current(), run.bind(api), ...args)
      },
    })
  }
  for (const key of ['inspect', 'blankProject', 'saveDraft', 'exportProject', 'preview', 'tryAction', 'exportEntity', 'exportGenerator'])
    adapt(key, (registry, run, source, ...rest) => run(registry.restore(source), ...rest))

  adapt('importEntity', async (registry, run, source, ...rest) => {
    const result = await run(registry.restore(source), ...rest)
    if (!result || current() !== registry) return null
    return registry.ingest(result)
  })
  adapt('importGenerator', async (registry, run, assets) => {
    const result = await run(registry.restoreAssets(assets))
    if (!result || current() !== registry) return null
    return registry.ingest(result)
  })
  adapt('inspectPacks', async (registry, run, source, options = {}) => {
    const request = { ...options }
    if (request.base) request.base = registry.restore(request.base)
    const result = await run(registry.restore(source), request)
    if (!result || current() !== registry) return null
    return result.upgraded ? { ...result, upgraded: await registry.ingest(result.upgraded) } : result
  })
  adapt('importPack', async (registry, run) => {
    const pack = await run()
    return pack && current() === registry ? registry.ingest(pack) : null
  })
  adapt('makePack', async (registry, run, source, options) => {
    const pack = await run(registry.restore(source), options)
    return pack && current() === registry ? registry.ingest(pack) : null
  })
  adapt('exportPack', (registry, run, pack) => run(registry.restore(pack)))
  adapt('pickImage', async (registry, run, ...rest) => {
    const file = await run(...rest)
    if (!file || current() !== registry) return null
    return registry.stage(file)
  })
  return wrapped
}
