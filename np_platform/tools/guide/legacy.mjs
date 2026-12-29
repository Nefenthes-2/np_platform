// Read the public data records only. Never run the scripts in an old guide,
// embed its HTML, or copy its diagnostics and executable attachments.
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'

const utf8 = new TextDecoder('utf-8', { fatal: true })
const identifier = /^[a-z0-9][a-z0-9_-]*$/i
const stamp = /^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i
const sha = bytes => createHash('sha256').update(bytes).digest('hex')

function requireValue(test, message) {
  if (!test) throw Error(message)
}

function field(value, name) {
  requireValue(typeof value === 'string' && value.trim() && value.length <= 16000, 'Проверьте текст ' + name)
  requireValue(!/(?:file:\/\/|[a-z]:[\\/]users[\\/]|\/(?:home|Users)\/|\\\\[^\\]+\\|[\w.-]+@[\w.-]+\.[a-z]{2,})/i.test(value),
    'В публичном уроке обнаружены личные контакты или локальный путь. Проверьте ' + name)
  return value.trim()
}
const optional = value => value ? field(value, 'подсказки') : ''

// These three generations all contain a JSON script. Earlier readers keep the
// images in separate script tags. Index offsets instead of copying a 100 MB page.
function records(bytes) {
  const blocks = new Map()
  let at = 0
  while ((at = bytes.indexOf('<script', at)) >= 0) {
    const end = bytes.indexOf('>', at)
    const close = bytes.indexOf('</script>', end)
    requireValue(end > at && close > end, 'Оборвано содержимое руководства')
    const tag = bytes.toString('utf8', at, end + 1)
    const id = /\bid=["']([\w-]+)["']/.exec(tag)?.[1]
    if (id && /\btype=["']application\/(?:json|octet-stream)["']/.test(tag)) {
      requireValue(!blocks.has(id), 'Повторился блок ' + id)
      blocks.set(id, bytes.subarray(end + 1, close))
    }
    at = close + 9
  }
  requireValue(blocks.has('data'), 'В HTML нет блока данных NP')
  const header = bytes.toString('utf8', 0, Math.min(16384, bytes.length))
  const title = /<title>([^<]+)<\/title>/.exec(header)?.[1] ?? ''
  const model = JSON.parse(utf8.decode(blocks.get('data')))
  const version = Array.isArray(model) ? title.split(' · ').at(-1) : model.version ?? model.date
  requireValue(typeof version === 'string' && stamp.test(version), 'Не удалось определить версию руководства')
  function binary(id) {
    const block = blocks.get(id)
    requireValue(block?.length, 'Нет вложения ' + id)
    return Buffer.from(block.toString('ascii'), 'base64')
  }
  return { model, version, binary }
}

function pictureSize(bytes) {
  if (bytes.length > 32 && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' &&
      bytes.toString('ascii', 12, 16) === 'IHDR') {
    return ['png', bytes.readUInt32BE(16), bytes.readUInt32BE(20)]
  }
  if (bytes[0] === 255 && bytes[1] === 216) {
    for (let at = 2; at + 9 < bytes.length && bytes[at] === 255;) {
      const kind = bytes[at + 1]
      if (kind === 0xc0 || kind === 0xc1 || kind === 0xc2)
        return ['jpg', bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)]
      if (kind === 0xda) break
      at += 2 + bytes.readUInt16BE(at + 2)
    }
  }
  throw Error('Нужен снимок NP в формате PNG или JPEG')
}

// Store numbers, never arbitrary SVG from a source. The old reader used the
// same geometry as Studio but kept it as JSON in each picture.
function numericArrow(mark, width, height, id) {
  const { rect, x, y, r, tip, points } = mark
  const p = ([a, b]) => Number.isFinite(a) && Number.isFinite(b) && a >= 0 && b >= 0 && a <= width && b <= height
  requireValue(Array.isArray(rect) && Array.isArray(points) && [x, y, r].every(Number.isFinite) &&
    [tip, ...points].every(a => Array.isArray(a) && a.length === 2), 'Неверная геометрия стрелки ' + id)
  const [left, top, w, h] = rect
  requireValue(rect.length === 4 && p(rect) && w > 0 && h > 0 && p([left + w, top + h]) &&
    r >= 6 && r <= 60 && p([x - r, y - r]) && p([x + r, y + r]) && p(tip) &&
    points.length === 3 && points.every(p) && [rect, tip, ...points].every(a => a.every(Number.isFinite)),
    'Указатель за границами кадра ' + id)
  return [left, top, w, h, x, y, r, ...tip, ...points.flat()]
}

function studioArrows(art, w, h, id) {
  const marks = [...art.matchAll(/<g class="target" data-i="(\d+)">([\s\S]*?)<\/g>/g)]
  return marks.map(([, no, body], i) => {
    const rect = /<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/.exec(body)
    const vector = /<path d="M[\d.]+ [\d.]+ L([\d.]+) ([\d.]+)"/.exec(body)
    const polygon = /<polygon points="([0-9., ]+)"/.exec(body)
    const circle = /<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"/.exec(body)
    requireValue(rect && vector && polygon && circle && +no === i + 1, 'Неверная стрелка ' + id)
    return numericArrow({
      rect: rect.slice(1).map(Number), tip: vector.slice(1).map(Number),
      points: polygon[1].trim().split(/ +/).map(xy => xy.split(',').map(Number)),
      x: +circle[1], y: +circle[2], r: +circle[3],
    }, w, h, id)
  })
}

function picture(bytes, id, drawing) {
  const [type, w, h] = pictureSize(bytes)
  requireValue(w && h && w * h <= 16777216, 'Проверьте размер кадра ' + id)
  const marks = typeof drawing === 'string' ? studioArrows(drawing, w, h, id)
    : drawing.ann.map(m => numericArrow(m, w, h, id))
  requireValue(marks.length > 0 && marks.length <= 12, 'Проверьте число стрелок ' + id)
  if (typeof drawing !== 'string')
    requireValue(w === drawing.w && h === drawing.h, 'Не совпадает размер кадра ' + id)
  const image = sha(bytes) + '.' + type
  return { image, w, h, marks, bytes }
}

// Only the lesson projects and three recorded sounds from the published
// workshop. Exclude source tools, measurement files and internal test results.
const resources = {
  observatory: ['observatory.npprj', 'a0bc1abab67b82ea662236925d358478fca5cd7cfaee351916ebabf1130bb184'],
  source: ['observatory.json', '14853fd1c433462104826ffb9e39ad7afcfba4a9dfa78238809f7af26eb15e2b'],
  signal: ['signal.npprj', '9786fcf0debfd630c1652f0c347eb31c5b99aae22938dd7220c6ca60763570a5'],
  every: ['every-hit.npprj', 'a0ea838dea2b13475f518e5224fd2abd34ef5f4b690a749e0e564e460b7d90ed'],
  bundle: ['signal.npaudio', '795fb8a3d4808a7fc0ff3dccc6521283a2e1cb8480364b1ff4a67acc5e8b87ed'],
  bank: ['bank.mp3', '561052d77fa55c542bbdc6c653e6f300f86eba75bc8baba3b1171fc4cf9c48b5'],
  camp: ['camp.mp3', 'ffbaa8b8abde2915acd61b8f555d0aedc41c98f8d0cdcf15964b0d9654d5c39c'],
  chime: ['chime.mp3', 'a96577d07aef5c3331e3ab94c10dedecce04ce1a7d05aecdbf69ea1a1740dee8'],
  badSound: ['broken.npaudio', '48947c06d09a212ca1dcfbdf5a63d18dde8c964dbc66eea033a363eee856de21'],
}

function studioSteps({ model, version }) {
  // Nine IDs in Travel were later given a different meaning in the stacking
  // chapter. Keep the entire earlier sequence addressable in its own scope.
  const travel = model.some(s => s.id === 'library' && s.section === 'Свободное движение')
  return model.map(row => {
    requireValue(typeof row.id === 'string' && identifier.test(row.id) &&
      !['home', 'buttons', 'notes', 'checks', 'files'].includes(row.id), 'Проверьте ID шага')
    const id = travel ? 'travel/' + row.id : row.id
    const prefix = /^data:image\/(?:jpeg|png);base64,/.exec(row.url)?.[0]
    requireValue(prefix, 'Нужен встроенный снимок ' + id)
    const frame = picture(Buffer.from(row.url.slice(prefix.length), 'base64'), id, row.art)
    requireValue(row.actions.length === frame.marks.length, 'Число действий и меток различается у ' + id)
    return {
      id, version, section: field(row.section, id), title: field(row.title, id), role: optional(row.role),
      actions: row.actions.map(a => field(a, id)), expect: field(row.expect, id), note: optional(row.note),
      edge: optional(row.edge), ...frame,
    }
  })
}

function lessons({ model, version, binary }, files) {
  const loaded = new Map()
  function frame(pic, id) {
    requireValue(pic || id === 'lesson/lan/8' || id === 'lesson/lan/9', 'Нет снимка для ' + id)
    if (!pic) return {}
    const i = pic.i ?? pic.blob
    requireValue(Number.isInteger(i) && i >= 0, 'Проверьте снимок ' + id)
    if (!loaded.has(i)) loaded.set(i, binary('pic-' + i))
    return picture(loaded.get(i), id, pic)
  }
  if (model.mode === 'list') {
    return model.checks.map(item => {
      requireValue(typeof item.id === 'string' && identifier.test(item.id) && /^(?:mk|pr|rn|au)$/.test(item.section), 'Неверный ID кнопки')
      const id = 'button/' + item.id
      return {
        id, version, buttons: item.section, section: field(item.group, id), title: field(item.button, id),
        context: field(item.where, id), actions: [field(item.risk, id)], expect: field(item.expect, id),
        ...frame(item.pic, id),
      }
    })
  }
  for (const [key, [name, digest]] of Object.entries(resources)) {
    if (!Object.hasOwn(model.files ?? {}, key)) continue
    const bytes = binary('asset-' + key)
    requireValue(sha(bytes) === digest, 'Изменилось учебное вложение ' + name)
    files.set(key, { name, bytes })
  }
  return model.lessons.flatMap(lesson => lesson.steps.map((row, i) => {
    requireValue(typeof lesson.id === 'string' && identifier.test(lesson.id), 'Проверьте ID урока')
    requireValue(lesson.client == null || ['windows', 'both', 'web'].includes(lesson.client), 'Проверьте клиент урока')
    const id = 'lesson/' + lesson.id + '/' + (i + 1)
    const fileKeys = (row.files ?? []).filter(k => files.has(k))
    const result = {
      id, version, lesson: lesson.id, title: field(row.title, id), section: field(lesson.title, id),
      role: field(lesson.role, id), client: lesson.client, demo: optional(lesson.demo),
      intro: optional(lesson.intro), start: optional(lesson.start), time: optional(lesson.time),
      actions: [field(row.do, id)], expect: field(row.see, id), note: optional(row.hint),
      ...frame(row.pic ?? model.pics?.[row.image], id),
    }
    if (row.jump) {
      requireValue(/^[\w-]+\/\d+$/.test(row.jump[0]), 'Проверьте ссылку ' + id)
      result.jump = ['lesson/' + row.jump[0], field(row.jump[1], id)]
    }
    if (fileKeys.length) result.files = fileKeys
    if (['bank', 'camp', 'chime'].includes(row.audio) && files.has(row.audio)) result.audio = row.audio
    if (row.code) result.code = field(row.code, id)
    return result
  }))
}

// Optional new pictures are still plain data. The old picture stays accessible.
export function addFrame(row, frame) {
  requireValue(typeof frame?.version === 'string' && stamp.test(frame.version) && frame.url?.startsWith('data:image/jpeg;base64,'),
    'Нет дополнительного кадра ' + row.id)
  const image = picture(Buffer.from(frame.url.split(',')[1], 'base64'), row.id, frame)
  requireValue(image.marks.length === row.actions.length, 'Число меток не совпадает с инструкцией ' + row.id)
  if (row.image) {
    const { image, w, h, marks } = row
    row.archive = { ...row.archive, image, w, h, marks }
  }
  Object.assign(row, image, { photoVersion: frame.version, caption: field(frame.caption, row.id) })
}

export async function readGuide(path) {
  const book = records(await readFile(path))
  const files = new Map()
  const rows = Array.isArray(book.model) ? studioSteps(book) : lessons(book, files)
  requireValue(rows.length && new Set(rows.map(s => s.id)).size === rows.length, 'Пустое руководство или повтор ID')
  const checks = book.model.pics ? book.model.checks.filter(c => !c.later && c.links.length).map(c => {
    requireValue(typeof c.id === 'string' && identifier.test(c.id), 'Некорректный номер проверки')
    return {
      id: c.id, title: field(c.title, c.id), group: field(c.group, c.id),
      actions: field(c.how, c.id), expect: field(c.see, c.id), links: c.links.map(link => 'lesson/' + link),
    }
  }) : []
  return { rows, checks, files }
}
