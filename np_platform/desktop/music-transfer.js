// Общий для Electron и Web двоичный обмен. Содержимое файла не входит
// в JSON, не преобразуется в строку и не получает локального пути.
import { encodeImport, isSourceDocument, mediaLimit, sourceType } from '../web/import-media.js'

const limit = 161 * 1024 * 1024
const chunkSize = 48 * 1024
const invalid = () => Error('Передача прервана. Проверьте соединение и выберите файл заново.')

export async function uploadFile(exchange, file, purpose, sessionId, { signal, onProgress } = {}) {
  signal?.throwIfAborted()
  if (!file?.size || !['music', 'import'].includes(purpose)) throw Error('Выберите непустой файл.')
  if (file.size > limit) throw Error('Размер файла превышает 161 МиБ.')
  let mime = file.type || '', content = file
  if (purpose === 'import' && isSourceDocument(file.name)) {
    if (file.size > mediaLimit) throw Error('Выберите файл до 48 МиБ.')
    // ZIP already has separate binary entries. Extract legacy inline artwork
    // locally, before the first block reaches HTTP, IPC or a remote host.
    const head = new Uint8Array(await file.slice(0, 2).arrayBuffer())
    if (head[0] !== 80 || head[1] !== 75) {
      const packet = await encodeImport(new Uint8Array(await file.arrayBuffer()))
      if (packet) content = new Blob([packet])
    }
    mime = content === file ? '' : sourceType
    signal?.throwIfAborted()
  }
  const { id, chunkSize: size } = await exchange('upload.begin', {
    name: file.name || 'Audio.npaudio', mime, size: content.size, purpose,
  }, sessionId)
  if (typeof id !== 'string' || !id) throw invalid()
  try {
    if (size !== chunkSize) throw invalid()
    for (let offset = 0; offset < content.size;) {
      signal?.throwIfAborted()
      const data = new Uint8Array(await content.slice(offset, offset + size).arrayBuffer())
      signal?.throwIfAborted()
      const next = await exchange('upload.chunk', { id, offset, data }, sessionId)
      if (next?.offset !== offset + data.byteLength || !data.byteLength) throw invalid()
      offset = next.offset
      onProgress?.(offset, content.size)
    }
    signal?.throwIfAborted()
    return id
  } catch (error) {
    try { await exchange('upload.cancel', { id }, sessionId) } catch { /* Сессия уже сменилась. */ }
    throw error
  }
}

export async function downloadClip(exchange, clip, sessionId, { signal, onProgress } = {}) {
  if (!clip?.id || !Number.isSafeInteger(clip.size) || clip.size < 1 || clip.size > limit ||
      !/^audio\/[a-z0-9.+-]{1,60}$/i.test(clip.mime)) throw invalid()
  const pieces = []
  for (let offset = 0; offset < clip.size;) {
    signal?.throwIfAborted()
    const part = await exchange('music.chunk', { id: clip.id, offset }, sessionId)
    signal?.throwIfAborted()
    if (!(part?.data instanceof Uint8Array) || part.data.byteLength !== Math.min(chunkSize, clip.size - offset) ||
        part.offset !== offset + part.data.byteLength || part.done !== (part.offset === clip.size)) throw invalid()
    pieces.push(part.data)
    offset = part.offset
    onProgress?.(offset, clip.size)
  }
  return new Blob(pieces, { type: clip.mime })
}
