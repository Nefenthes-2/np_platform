import { list, record } from './model.js'
import { formatSource } from './matrix-json.js'
import { issuesOf } from './pack-model.js'

const redacted = '⟨скрыто⟩'
function secret(key) {
  const name = key.normalize('NFKC').toLowerCase().replace(/[-_.\s]/gu, '')
  return /^(data|base64|directory|folder|пароль|токен|ключ|pwd|pass|auth|credentials)$|(?:password|passwd|passphrase|token|apikey|privatekey|accesskey|secret|authorization|cookie|path|filename)$/u.test(name)
}

function protect(text) {
  // Hide personal directories, data URLs and credentials even inside messages.
  // Leave ordinary numeric divisions and logical IDs visible.
  if (text.length > 65536) return '⟨длинное значение⟩'
  if (/\\|[a-z]:\/|(?:^|[\s:="'«(<\[])(?:~|\.{1,2})?\/\S|(?:^|\W)(?:assets|logs|packs|maps|rules)\/|\/[\p{L}_.-][^\s/]*\//iu.test(text) ||
      /(?:\bdata|password|passwd|passphrase|secret|token|authorization|cookie|(?:access|api|private)[_-]?key|пароль|токен)["']?\s*[:=]|\bbearer\s+\S|\bbase64,/iu.test(text) ||
      /^[A-Za-z0-9+/]{512,}={0,2}$/u.test(text)) return redacted
  return text
}

export const cleanText = value => protect(String(value)).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu, ' ')
export const address = path => path.map(cleanText).join(' → ')
export const layerLabel = layer => layer?.kind === 'rules' ? 'Правила' :
  layer?.kind === 'campaign' ? 'Кампания' : layer?.kind === 'session' ? 'Партия' : layer?.id

function clean(value) {
  if (typeof value === 'string') return protect(value)
  if (Array.isArray(value)) return value.map(clean)
  if (record(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) =>
    [cleanText(k), secret(k) ? redacted : clean(v)]))
  return value
}

export function shownValue(path, value) {
  if (value === undefined) return 'Нет явного значения'
  if (path[0] === 'assets') return 'SHA-256 · ' + cleanText(value?.checksum ?? '—')
  if (path.some(secret)) return redacted
  return formatSource(clean(value))
}

export function entryValue(entry) {
  return entry.sources.find(item => item.id === entry.winner && !item.skipped)?.value
}

// The host owns the canonical file. This readable in-memory version is also
// available in a standalone Maker and does not rely on a user-supplied path.
export function reportText(answer) {
  const report = answer.report ?? {}
  const lines = [
    'NP Maker · отчёт по пакетам', 'Сборка · ' + cleanText(answer.buildId || report.buildId || 'не собрана'),
    'Пересечений · ' + (report.overlaps || 0) + '     Предупреждений · ' + (report.warnings || 0),
    '', 'Порядок применения',
  ]
  for (const layer of list(report.layers)) {
    const parts = [layerLabel(layer), layer.name, layer.id, layer.version]
    lines.push([...new Set(parts.filter(Boolean))].map(cleanText).join(' · '))
    if (layer.kind === 'pack') {
      lines.push('  Подключение № ' + (layer.order + 1) + ' · приоритет ' + layer.priority + ' → ' + layer.effective +
        ' · ' + cleanText(layer.conflict_policy || 'fluid') + (layer.enabled === false ? ' · выключен' : ''))
      if (layer.skipped) lines.push('  ' + cleanText(layer.skipped.reason) + ' · ' + address(layer.skipped.path))
    }
    lines.push('  SHA-256 · ' + cleanText(layer.checksum || '—'))
  }
  for (const error of issuesOf(answer))
    lines.push('', 'Ошибка · ' + cleanText(error.path || error.code) + ' · ' + cleanText(error.message))
  for (const entry of list(report.entries)) {
    lines.push('', address(entry.path) + (entry.warning ? ' · равный приоритет' : ''))
    for (const source of entry.sources)
      lines.push('  ' + cleanText(source.id) + (source.skipped ? ' · пропущен' : '') + ' · ' +
        shownValue(entry.path, source.value))
    lines.push('  Победитель · ' + cleanText(entry.winner ?? '—') + ' · ' + cleanText(entry.reason))
  }
  return lines.join('\n')
}
