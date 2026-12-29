// Host-only. NP Project has already ordered the layers and chosen the winners.
// Keep a closed, sanitized text snapshot even when the disk is unavailable.
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import { isAbsolute, join, relative, resolve } from 'node:path'

const reportLimit = 4 * 1024 * 1024
const valueLimit = 256 * 1024
const hidden = '[скрыто]'
const omitted = '[значение сокращено]'
const large = Symbol('limit')

function privateKey(key) {
  const name = key.normalize('NFKC').toLowerCase().replace(/[-_.\s]/gu, '')
  return /^(data|base64|directory|folder|пароль|токен|pwd|auth|credentials)$|(?:password|passwd|passphrase|token|apikey|privatekey|accesskey|secret|authorization|cookie|path|filename)$/u.test(name)
}

// With an unknown delimiter (a space in a personal folder, for example),
// redact the whole string. Keep logical addresses, formulas and MIME types.
const localPath = /\\|[a-z]:\/|(?:^|[\s:="'«(<\[])(?:~|\.{1,2})?\/\S|(?:^|\W)(?:assets|logs|packs|maps|rules)\/|\/[\p{L}_.-][^\s/]*\/|\/[^/\s]+\.(?:png|jpe?g|gif|webp|json|txt|zip|np\w+)\b/iu
const credential = /(?:\bdata|password|passwd|passphrase|secret|token|authorization|cookie|(?:access|api|private)[_-]?key|пароль|токен)["']?\s*[:=]|\bbearer\s+\S|\bbase64,/iu
function clean(text) {
  if (text.length > 65536) return omitted
  if (localPath.test(text) || credential.test(text) || /^[A-Za-z0-9+/]{512,}={0,2}$/u.test(text)) return hidden
  return text.toWellFormed()
}

function oneLine(text) {
  return text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu,
    c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
}

function label(value) {
  if (typeof value === 'string') return value.length > 8192 ? omitted : oneLine(clean(value))
  return Number.isFinite(value) || typeof value === 'boolean' ? String(value) : '—'
}

// Never invoke a source's toJSON or follow a getter. Charge for the encoded
// representation while walking it, before allocating the finished value.
function valueText(value, limit) {
  let left = limit
  function take(s) {
    left -= Buffer.byteLength(s)
    if (left < 0) throw large
    return s
  }
  function visit(v, depth) {
    if (depth > 128) throw large
    if (v === null || typeof v === 'boolean' || Number.isFinite(v)) return take(JSON.stringify(v))
    if (typeof v === 'string') return take(oneLine(JSON.stringify(clean(v))))
    if (!v || typeof v !== 'object' || ArrayBuffer.isView(v)) return take(JSON.stringify(hidden))
    const array = Array.isArray(v)
    if (!array && ![null, Object.prototype].includes(Object.getPrototypeOf(v))) return take(JSON.stringify(hidden))
    left -= 2
    if (left < 0 || (array && v.length > left + 1)) throw large
    const parts = []
    let filtered = false
    for (const key of Object.keys(v)) {
      if (key.length > 1024) throw large
      if (!array && (privateKey(key) || clean(key) === hidden)) { filtered = true; continue }
      if (parts.length) take(',')
      const name = array ? '' : take(oneLine(JSON.stringify(key)) + ':')
      const desc = Object.getOwnPropertyDescriptor(v, key)
      parts.push(name + visit(desc?.value, depth + 1))
    }
    if (filtered) {
      if (parts.length) take(',')
      parts.push(take('"…":"[скрыто]"'))
    }
    return (array ? '[' : '{') + parts.join(',') + (array ? ']' : '}')
  }
  try { return visit(value, 0) }
  catch (error) {
    if (error !== large) throw error
    return omitted
  }
}

function address(path) {
  if (!Array.isArray(path)) return { text: label(path), sensitive: true }
  if (path.length > 128) return { text: omitted, sensitive: true }
  let sensitive = false
  const segments = path.map(part => {
    const name = label(part)
    if (name === hidden || name === omitted || privateKey(name)) sensitive = true
    return sensitive ? hidden : name
  })
  return { text: JSON.stringify(segments), sensitive }
}

function format(report, time, compact = false) {
  const lines = []
  let left = reportLimit - 256
  function line(text) {
    left -= Buffer.byteLength(text) + 2
    if (left < 0) throw large
    lines.push(text)
  }
  const { layers = [], entries = [], errors = [] } = report
  try {
    line('NP · Отчёт о пересечениях пакетов')
    line('Сборка ' + label(report.buildId) + ' · ' + time)
    line('Пересечений ' + label(report.overlaps) + ' · Предупреждений ' + label(report.warnings) +
      ' · Ошибок ' + errors.length)
    if (compact) line('Большой отчёт. Значения длиннее 256 байт сокращены.')
    line('')
    line('Слои в порядке сборки')
    for (const [i, layer] of layers.entries()) {
      line((i + 1) + '. ' + label(layer.kind) + ' · ' + label(layer.id) + ' · ' + label(layer.name))
      line('   Версия ' + label(layer.version) + ' · Контрольная сумма ' + label(layer.checksum))
      if (layer.kind === 'pack') {
        line('   Приоритет ' + label(layer.priority ?? 0) + ' · Действующий ' +
          label(layer.effective ?? layer.priority ?? 0) + ' · Порядок ' + label(layer.order) +
          ' · conflict_policy ' + label(layer.conflict_policy ?? 'fluid'))
      }
      if (layer.enabled === false) line('   Отключён')
      if (layer.skipped) {
        const { path, winner, reason } = layer.skipped
        line('   Пропущен целиком · ' + address(path).text + ' · Победитель ' + label(winner) + ' · ' + label(reason))
      }
    }
    if (errors.length) {
      line('')
      line('Блокирующие ошибки')
      for (const { code, path, message } of errors) {
        const at = Array.isArray(path) ? address(path) : { text: label(path) }
        const secret = at.sensitive || at.text.split(/[.\[\]"']/u).some(privateKey)
        line('  ' + label(code) + ' · ' + at.text + ' · ' + (secret ? hidden : label(message)))
      }
    }
    let count = 0
    for (const entry of entries) {
      if (!entry.overlap) continue
      const { text, sensitive } = address(entry.path)
      line('')
      line(++count + '. ' + text + (entry.warning ? ' · Предупреждение' : ' · Пересечение'))
      for (const source of entry.sources) {
        const field = Object.getOwnPropertyDescriptor(source, 'value')
        const value = sensitive ? hidden : valueText(field?.value, compact ? 256 : valueLimit)
        line('   ' + label(source.id) + (source.skipped ? ' (пропущен)' : '') + ' → ' + value)
      }
      line('   Победитель ' + (entry.winner === null ? 'не определён' : label(entry.winner)) +
        ' · Причина ' + label(entry.reason))
    }
  } catch (error) {
    if (error !== large) throw error
    if (!compact) return format(report, time, true)
    lines.push('[Отчёт сокращён. Достигнут предел 4 МиБ.]')
  }
  return lines.join('\r\n') + '\r\n'
}

const stat = path => fs.lstatSync(path, { bigint: true, throwIfNoEntry: false })
const identity = fd => fs.fstatSync(fd, { bigint: true })
const same = (a, b) => a && b && a.dev === b.dev && a.ino === b.ino && a.birthtimeNs === b.birthtimeNs

function ensure(condition) {
  if (!condition) throw Object.assign(Error(), { code: 'UNSAFE' })
}

// Only the application data root is trusted. Never use recursive mkdir below it.
// Pin both directory identities, including across a later request to open a TXT.
function folders(root, expected) {
  if (!expected) fs.mkdirSync(root, { recursive: true, mode: 0o700 })
  const base = fs.realpathSync.native(root)
  const dirs = []
  let path = root
  for (const name of ['logs', 'conflicts']) {
    path = join(path, name)
    if (!expected && !stat(path)) {
      try { fs.mkdirSync(path, { mode: 0o700 }) }
      catch (error) { if (error.code !== 'EEXIST') throw error }
    }
    const dir = stat(path)
    ensure(dir?.isDirectory() && !dir.isSymbolicLink())
    const canonical = join(base, relative(root, path))
    ensure(!relative(canonical, fs.realpathSync.native(path)))
    if (expected) ensure(same(dir, expected[dirs.length]))
    dirs.push(dir)
  }
  return dirs
}

function single(info, original) {
  return info?.isFile() && !info.isSymbolicLink() && info.nlink === 1n && same(info, original)
}

function verify(root, { path, dirs, original }, bytes) {
  folders(root, dirs)
  const start = stat(path)
  function check(info) {
    ensure(single(info, original) && info.size === BigInt(bytes.length) &&
      info.mtimeNs === start.mtimeNs && info.ctimeNs === start.ctimeNs)
  }
  check(start)
  const { O_RDONLY, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = fs.constants
  const fd = fs.openSync(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
  try {
    check(identity(fd))
    const part = Buffer.allocUnsafe(Math.min(bytes.length, 65536))
    for (let pos = 0; pos < bytes.length;) {
      const n = fs.readSync(fd, part, 0, Math.min(bytes.length - pos, part.length), pos)
      ensure(n && part.subarray(0, n).equals(bytes.subarray(pos, pos + n)))
      pos += n
    }
    check(identity(fd))
  } finally { fs.closeSync(fd) }
  folders(root, dirs)
  check(stat(path))
  return path
}

function write(root, prefix, bytes) {
  const dirs = folders(root)
  const path = join(root, 'logs', 'conflicts', prefix + '-' + randomBytes(12).toString('hex') + '.txt')
  const fd = fs.openSync(path, 'wx', 0o600)
  let original
  try {
    try {
      original = identity(fd)
      folders(root, dirs)
      ensure(single(stat(path), original) && original.size === 0n)
      fs.writeFileSync(fd, bytes)
      fs.fsyncSync(fd)
    } finally { fs.closeSync(fd) }
    const saved = { path, dirs, original }
    verify(root, saved, bytes)
    return saved
  } catch (error) {
    // Never delete a replacement, a link, or anything from a redirected folder.
    try {
      folders(root, dirs)
      if (single(stat(path), original)) fs.unlinkSync(path)
    } catch { /* Leave unverifiable files alone. */ }
    throw error
  }
}

function failure(code) {
  switch (code) {
    case 'EACCES': case 'EPERM': case 'ERR_ACCESS_DENIED': return 'Нет прав на запись или чтение отчёта.'
    case 'ENOSPC': case 'EDQUOT': return 'Недостаточно места для отчёта.'
    case 'EROFS': return 'Каталог отчётов доступен только для чтения.'
    case 'EEXIST': return 'Имя файла или каталога уже занято. Повторите запись.'
    case 'EMFILE': case 'ENFILE': return 'Открыто слишком много файлов. Повторите запись позже.'
    case 'ENOTDIR': case 'EISDIR': case 'ELOOP': case 'UNSAFE':
      return 'Не удалось проверить файл или каталог отчётов. Нужны обычные папки и файл без ссылок.'
    default: return 'Не удалось записать или проверить отчёт на диске.'
  }
}

export function reportText(report) {
  return format(report, new Date().toISOString())
}

export function conflictReports(root) {
  if (typeof root !== 'string' || !isAbsolute(root) || root.includes('\0'))
    throw TypeError('Нужен абсолютный путь к каталогу данных NP.')
  root = resolve(root)
  const reports = new Map()

  function file(id) {
    const report = reports.get(id)
    if (!report?.saved) return null
    try { return verify(root, report.saved, Buffer.from(report.text)) }
    catch { return null }
  }

  function retry(id) {
    const report = reports.get(id)
    if (!report) return {
      id: typeof id === 'string' && /^[a-f0-9]{64}$/.test(id) ? id : '',
      written: false, error: 'Отчёт больше недоступен.',
    }
    if (file(id)) return { id, written: true }
    report.saved = null
    try {
      report.saved = write(root, report.prefix, Buffer.from(report.text))
      return { id, written: true }
    } catch (error) {
      return { id, written: false, error: failure(error.code) }
    }
  }

  return {
    create(report) {
      if (!report?.errors?.length && !report?.overlaps && !report?.entries?.some(e => e.overlap)) return null
      const id = randomBytes(32).toString('hex')
      const time = new Date().toISOString()
      const short = typeof report.buildId === 'string' && /^[a-z0-9_-]+$/i.test(report.buildId)
        ? report.buildId.slice(0, 12) : 'no-build'
      const prefix = time.replaceAll(':', '-') + '-' + short
      reports.set(id, { prefix, text: format(report, time) })
      return retry(id)
    },
    retry,
    read: id => reports.get(id)?.text ?? null,
    file,
    release: id => reports.delete(id),
  }
}
