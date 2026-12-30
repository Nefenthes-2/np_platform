import { randomUUID } from 'node:crypto'
import { chunkSize, expired, paused } from './exchange.js'
import { createUploads } from './uploads.js'
import { mediaText } from './channel.js'
import { directoryBytes, soundDirectory, withinEarshot } from './music-format.js'

const reject = (message, code = 'INVALID') => { throw Object.assign(Error(message), { expose: true, code }) }
const denied = () => reject('Запись недоступна на этом месте за столом.', 'FORBIDDEN')
const invalid = () => reject('Выберите непустой аудиофайл.')
const keyOf = (key, target) => key + '/' + target
function phrase(view, target) {
  const entity = view.entities?.[target]
  return entity?.greeting && entity.fields[entity.greeting.field]
}
const describe = ({ id, size, mime }) => ({ id, size, mime })

// Never interpret a URL, a playlist or an uploaded file as a local path.
// Browser decoding remains the final test of codec support.
function recording(key, target, label, mime, data, view) {
  const magic = data.toString('latin1', 0, 12)
  if (data.length < 4 || !/^audio\/[a-z0-9.+-]{1,60}$/i.test(mime) ||
      /mpegurl|playlist|scpls/i.test(mime) ||
      !(/^(?:RIFF|RF64|BW64)....WAVE|^OggS|^fLaC|^ID3|^....ftyp|^\x1aE\xdf\xa3|^FORM....AIF[FC]/s.test(magic) ||
        (data[0] === 255 && (data[1] & 224) === 224)))
    reject('Запись не распознана. Выберите аудиофайл, например WAV, MP3 или Ogg.')
  const line = key === 'voice' ? phrase(view, target) : undefined
  return { id: randomUUID(), key, target, label, mime, size: data.length, data, line }
}

function checked(clips, campaign) {
  try {
    directoryBytes(campaign, [...clips.values()].map(({ key, target, label, mime, size }) =>
      ({ key, id: target, label, mime, size })))
  } catch (error) { reject(error.message) }
}

function readSet(file, view) {
  let directory
  try { directory = soundDirectory(file.data, view.name) }
  catch (error) { reject(error.message) }
  const clips = new Map()
  for (const { key, id, label, mime, offset, size } of directory) {
    // A legacy directory may name a speaker on another map. Keep such IDs,
    // but reject embedded media before any of the labels enter a status.
    if (mediaText(id) || mediaText(label)) reject('Набор звука повреждён или имеет неизвестный формат.')
    // Separate backing stores let a removed track actually release its bytes.
    const data = Buffer.from(file.data.subarray(offset, offset + size))
    clips.set(keyOf(key, id), recording(key, id, label, mime, data, view))
  }
  return clips
}

// An in-memory mixer belongs to a game, not a particular GM or command
// session. Only the current, authorised recording is downloadable by a player.
export function roomMusic({ viewFor, frozen, refresh }) {
  const uploads = createUploads(frozen)
  let clips = new Map(), stamp = 0, playing = true
  const allowed = new Map()
  const invalidate = () => allowed.clear()

  function reset() {
    invalidate()
    uploads.cancel()
  }
  function clear() {
    reset()
    clips.clear()
    stamp = 0
    playing = true
  }
  function disconnect(id) {
    allowed.delete(id)
    uploads.cancel(id)
  }

  function summary(seat, view) {
    if (!stamp) return null
    const chosen = clips.get(keyOf('track', view.mode?.id)) ?? clips.get('track/')
    const active = playing && chosen ? describe(chosen) : null
    const info = { stamp, playing, active }
    const ids = new Map()
    if (active) ids.set(active.id, chosen)
    if (seat.gm) {
      info.clips = [...clips.values()].map(clip => {
        ids.set(clip.id, clip)
        const { key, target, label } = clip
        return { ...describe(clip), key, target, label }
      })
    }
    // A visible character is insufficient. Check the recipient's listeners,
    // the current line and its visibility, including after a handoff.
    if ([...clips.values()].some(clip => clip.key === 'voice')) {
      const voices = []
      for (const { id, text } of withinEarshot(view)) {
        const voice = clips.get(keyOf('voice', id))
        // A legacy set can include a speaker on a different board. Bind their
        // line when first visible, using the GM's actual text, never client input.
        if (voice && voice.line == null) voice.line = phrase(seat.gm ? view : viewFor({ gm: true }), id)
        if (voice && voice.line === text) {
          ids.set(voice.id, voice)
          voices.push({ ...describe(voice), target: id })
        }
      }
      if (voices.length) info.voices = voices
    }
    allowed.set(seat.id, { sessionId: seat.sessionId, gm: seat.gm, ids })
    return info
  }

  function portion(seat, { id, offset }) {
    // Rights are invalidated synchronously on every successful Engine change,
    // disconnect, new edition and mixer update. No full view per 48 KiB block.
    if (!allowed.has(seat.id)) summary(seat, viewFor(seat))
    const access = allowed.get(seat.id)
    const clip = access?.ids.get(id)
    if (!clip || access.sessionId !== seat.sessionId || access.gm !== seat.gm) denied()
    if (!Number.isSafeInteger(offset) || offset < 0 || offset >= clip.size || offset % chunkSize)
      reject('Проверьте позицию в записи.')
    const end = Math.min(offset + chunkSize, clip.size)
    return { data: clip.data.subarray(offset, end), offset: end, done: end === clip.size }
  }

  function edit(seat, op, payload) {
    if (op === 'music.chunk') return portion(seat, payload)
    if (!seat.gm) reject('Управлять музыкой комнаты может только ведущий.', 'FORBIDDEN')
    if (frozen()) reject(paused().message, 'PAUSED')
    const { key, target, id } = payload
    if (payload.stamp !== stamp)
      reject('Музыка за столом изменилась. Проверьте записи и повторите.', 'STALE')
    if (op === 'music.play') {
      if (typeof payload.playing !== 'boolean' || ![...clips.values()].some(c => c.key === 'track')) invalid()
      playing = payload.playing
    } else if (op === 'music.clear') {
      if (key === 'set') clips.clear()
      else if (!['voice', 'track'].includes(key) || typeof target !== 'string' ||
          !clips.delete(keyOf(key, target))) denied()
    } else if (op === 'music.set') {
      const view = viewFor(seat)
      if (view.sessionId !== seat.sessionId || view.role !== 'gm') throw expired()
      const upload = uploads.take(seat, id, 'music')
      if (key === 'set') clips = readSet(upload, view)
      else {
        const track = key === 'track' && (target === '' || target === view.mode?.id ||
          view.modes?.some(mode => mode.id === target))
        const voice = key === 'voice' && withinEarshot(view).some(line => line.id === target)
        if (typeof target !== 'string' || (!track && !voice)) denied()
        const clip = recording(key, target, upload.name, upload.mime, upload.data, view)
        const next = new Map(clips)
        next.set(keyOf(key, target), clip)
        checked(next, view.name)
        clips = next
      }
    } else invalid()
    if (![...clips.values()].some(c => c.key === 'track')) playing = true
    ++stamp
    invalidate()
    refresh()
    return { ok: true, stamp }
  }

  return { get active() { return stamp !== 0 }, clear, reset, disconnect, invalidate, summary,
    exchange: (seat, op, body) => op.startsWith('upload.') ? uploads.exchange(seat, op, body) : edit(seat, op, body),
    take: uploads.take }
}
