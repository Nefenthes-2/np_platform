import { createHash } from 'node:crypto'

// Лимиты проекта для изображений в памяти. Сеть не принимает пути,
// имена файлов или чужие data URL в качестве источника картинки.
const MiB = 1024 * 1024
export const pictureVersion = 2
export const pictureLimits = Object.freeze({
  count: 512, file: 8 * MiB, total: 24 * MiB,
  chunk: 96 * 1024, inline: 64 * 1024,
})
export const pictureMime = mime => typeof mime === 'string' && /^image\/(png|jpeg|gif|webp)$/.test(mime)
export const pictureId = id => typeof id === 'string' && id.length > 0 && id.length <= 256
export const encodedLength = size => 4 * Math.ceil(size / 3)
export const pictureKey = ({ mime, sha256 }) => mime + '/' + sha256

export function pictureIds(view) {
  const keys = new Set()
  for (const entity of Object.values(view.entities ?? {}))
    if (pictureId(entity.portrait)) keys.add(entity.portrait)
  if (pictureId(view.map?.background) && !view.map.fog) keys.add(view.map.background)
  return keys
}

// Сумма исходных байтов совпадает с индексом проекта. Проверяем каноническую
// последнюю группу отдельно, без второй полной строки Base64 для фона 4K.
export function describePicture(mime, data) {
  if (!pictureMime(mime)) return
  if (Buffer.isBuffer(data)) {
    if (!data.length || data.length > pictureLimits.file) return
    return { mime, size: data.length, sha256: createHash('sha256').update(data).digest('hex') }
  }
  if (typeof data !== 'string' || !data.length || data.length % 4 ||
      data.length > encodedLength(pictureLimits.file) || /[^A-Za-z0-9+/]/.test(data.slice(0, -4))) return
  const tail = data.slice(-4)
  if (Buffer.from(tail, 'base64').toString('base64') !== tail) return
  const size = Buffer.byteLength(data, 'base64')
  if (size > pictureLimits.file) return
  const sha256 = createHash('sha256').update(data, 'base64').digest('hex')
  return { mime, size, sha256 }
}

export function imageUrl(asset) {
  if (!pictureMime(asset?.mime)) return
  const data = Buffer.isBuffer(asset.data) ? asset.data.toString('base64') : asset.data
  if (typeof data === 'string') return 'data:' + asset.mime + ';base64,' + data
}

// Метаданные уже проверенных строк принадлежат конкретной проекции.
// В реестр не попадают сетевые полномочия, строки живут вместе с проекцией.
const verified = new WeakMap()

export function portraitSet(entries) {
  const portraits = Object.fromEntries(entries)
  verified.set(portraits, new Map(entries.map(([id, url, ref]) => [id, { url, ref }])))
  return portraits
}

export function copyPortraits(current) {
  const portraits = { ...current }
  const sources = verified.get(current)
  if (sources) verified.set(portraits, sources)
  return portraits
}

// Адаптер для доверенного процесса Web. Даже при совпадении хеша клиент
// получает байты только по ID из текущего представления именно своей вкладки.
function localSource(portraits, id) {
  if (!Object.hasOwn(portraits ?? {}, id)) return
  const url = portraits[id]
  if (typeof url !== 'string') return
  const source = verified.get(portraits)?.get(id)
  if (source?.url === url) return source
  // После структурного клонирования служебной записи уже нет.
  const match = /^data:(image\/(?:png|jpeg|gif|webp));base64,/.exec(url)
  if (!match) return
  const data = url.slice(match[0].length)
  const ref = describePicture(match[1], data)
  if (ref) return { ref, url }
}

export function pictureIndex({ view, portraits }) {
  const entries = []
  if (view) for (const id of pictureIds(view)) {
    const source = localSource(portraits, id)
    if (source) entries.push([id, { ...source.ref }])
  }
  return Object.fromEntries(entries)
}

export function pictureBytes({ view, portraits }, id, sha256) {
  if (!view || !pictureId(id) || !pictureIds(view).has(id)) return
  const source = localSource(portraits, id)
  if (!source || source.ref.sha256 !== sha256) return
  const { mime } = source.ref
  return { mime, data: Buffer.from(source.url.slice(('data:' + mime + ';base64,').length), 'base64') }
}

// Лимит в байтах ASCII включает префиксы data URL и дополнен лимитом
// записей. По содержимому кэшируются только байты, ни одного ID или права.
export function pictureCache(maxBytes = 32 * MiB + 65536, maxCount = pictureLimits.count) {
  const items = new Map()
  let used = 0

  function get(ref) {
    const key = pictureKey(ref)
    const value = items.get(key)
    if (value) {
      items.delete(key)
      items.set(key, value)
    }
    return value
  }

  function put(ref, data) {
    const found = get(ref)
    if (found) return found
    const url = imageUrl({ mime: ref.mime, data })
    if (!url || url.length > maxBytes || maxCount < 1) return url
    while (items.size >= maxCount || used + url.length > maxBytes) {
      const oldest = items.keys().next().value
      used -= items.get(oldest).length
      items.delete(oldest)
    }
    items.set(pictureKey(ref), url)
    used += url.length
    return url
  }

  return { get, put, clear() { items.clear(); used = 0 } }
}

// Один каталог на локальный стол. Только ID из проекции Engine могут
// вызвать чтение ресурса. Переход на другую карту не перебирает атлас.
export function pictureCatalog() {
  const urls = pictureCache()
  let assets, session, checked = new WeakMap()

  function clear() {
    urls.clear()
    checked = new WeakMap()
    session = undefined
  }

  function load(next) {
    clear()
    assets = next ?? {}
  }

  function read(id) {
    if (!Object.hasOwn(assets, id)) return
    const asset = assets[id]
    if (!pictureMime(asset?.mime)) return
    const { mime, data } = asset
    const prior = checked.get(asset)
    if (typeof data === 'string' && prior?.ref.mime === mime && prior.data === data) return prior
    const ref = describePicture(mime, data)
    if (!ref) return
    // Буфер, предоставленный непосредственно приложением, может измениться.
    const image = { ref, data: Buffer.isBuffer(data) ? Buffer.from(data) : data }
    checked.set(asset, image)
    return image
  }

  function project(view, only) {
    if (session !== view.sessionId) {
      clear()
      session = view.sessionId
    }
    const selected = new Map()
    for (const id of pictureIds(view)) {
      if (only !== undefined && id !== only) continue
      const image = read(id)
      if (image) selected.set(id, image)
    }
    return selected
  }

  function portraits(view) {
    const list = []
    for (const [id, { ref, data }] of project(view)) list.push([id, urls.put(ref, data), ref])
    return portraitSet(list)
  }

  return { clear, load, project, portraits }
}

export function sameArt(a, b) {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b, k) && a[k] === b[k])
}

// Each renderer receives an ordered stream of status events. On a board
// switch or a change of visibility send the complete, newly filtered set.
export function pictureStream() {
  let session, last
  return {
    reset() { session = last = undefined },
    frame(status) {
      const { portraits, ...rest } = status
      const id = status.view?.sessionId
      const reuse = id && session === id && last && portraits && sameArt(portraits, last)
      session = id
      last = portraits
      return reuse ? { ...rest, reuseArt: true } : status
    },
  }
}
