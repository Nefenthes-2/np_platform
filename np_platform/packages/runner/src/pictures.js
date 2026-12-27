// Only retain URLs for live asset objects. A large backdrop should not
// allocate another base64 string for every camera tick, viewer or action.
const urls = new WeakMap()

export function imageUrl(asset) {
  if (!/^image\/(png|jpeg|gif|webp)$/.test(asset?.mime) || typeof asset.data !== 'string') return
  const cached = urls.get(asset)
  if (cached?.mime === asset.mime && cached.data === asset.data) return cached.url
  const url = 'data:' + asset.mime + ';base64,' + asset.data
  urls.set(asset, { mime: asset.mime, data: asset.data, url })
  return url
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
