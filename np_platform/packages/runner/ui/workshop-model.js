import { t } from '../locale.js'
import { changeNumber } from './workshop-number.js'
import { checkedLabel } from '../../shared/npc-names.js'

// A seat can lose its authority without a change of world revision. A new
// session on the same seat is expected only while an apply is in flight.
export function workshopSeat(state) {
  if (!state?.extras?.workshop || state.view?.role !== 'gm' || !state.view.sessionId) return
  return JSON.stringify([state.connection, state.connectionId, state.me, state.hostId, state.gmId,
    state.endpoint?.host, state.endpoint?.port])
}

export function workshopVersion(state) {
  return JSON.stringify([state.view.revision, state.view.map?.board?.id, state.extras.workshop.stamp])
}

export function checkedPayload(payload) {
  if (new TextEncoder().encode(JSON.stringify(payload)).length > 112 * 1024)
    throw Error(t('Правка больше 112 КиБ. Сократите текст или число полей.'))
  return payload
}

export function findRows(rows, query) {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean)
  return words.length ? rows.filter(row => words.every(word => row.search.includes(word))) : rows
}

// Only the host knows when the starter templates form an available group.
// Labels are for display, never IDs or arguments to the edit.
export function groupLabels(data, answer) {
  const labels = answer?.group?.labels ?? data.templateGroup?.labels
  if (!Array.isArray(labels) || !labels.length || !labels.every(name => typeof name === 'string')) return
  return labels
}

export function cellInside(map, point) {
  return !!map && Number.isInteger(point?.x) && point.x >= 0 && point.x < map.width &&
    Number.isInteger(point.y) && point.y >= 0 && point.y < map.height
}

export function mapEdit(grids, width, height, grid) {
  if (!Number.isInteger(width) || width < 2 || width > 128 ||
      !Number.isInteger(height) || height < 2 || height > 96)
    throw Error(t('Укажите ширину от 2 до 128 и высоту от 2 до 96 целыми числами.'))
  if (!grids.includes(grid) || !['square', 'hex'].includes(grid))
    throw Error(t('Выберите доступную сетку.'))
  return { kind: 'map', width, height, grid }
}

export function formulaEdit(formula, expression) {
  if (!expression.trim()) throw Error(t('Введите выражение NP Script.'))
  if (expression === formula.expression) throw Error(t('Выражение не изменилось.'))
  return { kind: 'formula', id: formula.id, expression }
}

export function nameEdit(entity, kind, value) {
  if (kind === 'rename' && entity.authored === false)
    throw Error(t('Чтобы дать копии новое имя, сохраните её как шаблон.'))
  if (kind !== 'rename' && !(kind === 'capture' && entity.capturable))
    throw Error(t('Нельзя сохранить этот объект как шаблон.'))
  const label = value.trim()
  if (!label) throw Error(t('Введите название.'))
  if (kind === 'rename' && label === entity.label) throw Error(t('Введите новое название.'))
  return { kind, id: entity.id, label }
}

export const baseType = field => field.type.replace(/\?$/, '')
export const isMany = field => field.relation && /^(List|Set)</.test(baseType(field))
// The host supplies options for enums and relation targets. A named struct
// can have no initial value when instantiated directly from its type.
export function structured(field) {
  if (field.relation || field.options?.length) return false
  const type = baseType(field)
  return /^(List|Set|Map)</.test(type) || (field.value != null ? typeof field.value === 'object'
    : !['Number', 'Boolean', 'String', 'Null'].includes(type))
}

export function parseField(field, raw) {
  const type = baseType(field)
  const name = field.label || field.name
  const required = () => Error(t('Заполните поле «{name}».', { name }))
  const choice = field.relation || field.options?.length
  if (raw == null || raw === '' && (type !== 'String' || choice)) {
    if (field.required) throw required()
    if (field.type.endsWith('?') || field.relation || field.value === null) return null
    if (field.value === undefined) return undefined
    throw required()
  }
  if (choice) {
    const allowed = new Set((field.options ?? []).map(item => item.id))
    const ids = isMany(field) ? raw : [raw]
    if (!Array.isArray(ids) || ids.some(id => !allowed.has(id)))
      throw Error(t('Выберите значение для поля «{name}» из списка.', { name }))
    if (type.startsWith('Set<') && new Set(ids).size !== ids.length)
      throw Error(t('Уберите повтор в поле «{name}».', { name }))
    return raw
  }
  if (type === 'Number') return changeNumber(raw, { ...field, label: name })
  if (type === 'Boolean') {
    if (raw !== 'true' && raw !== 'false') throw required()
    return raw === 'true'
  }
  if (structured(field)) {
    try {
      return JSON.parse(raw, (key, value) => {
        if (key === '__proto__' || typeof value === 'number' && !Number.isFinite(value)) throw Error()
        return value
      })
    } catch { throw Error(t('Проверьте JSON в поле «{name}».', { name })) }
  }
  return raw
}

// Only the selected catalogue entry defines writable properties. Coordinates
// are supplied once, through position. Off-map objects can have ordinary
// numeric fields with the same names as the board's axes.
export function objectEdit({ source, target, map }, { label, labels, hidden, participant, position, fields, custom, count = 1 }) {
  if (target && !target.blank) throw Error(t('Преобразовать можно только пустой объект.'))
  const edit = target ? { kind: 'convert', id: target.id } : { kind: 'create' }
  edit.source = source?.id ?? null
  if (!Number.isInteger(count) || count < 1 || count > 64) throw Error(t('Укажите целое количество от 1 до 64.'))
  if (count > 1) {
    if (target || position) throw Error(t('Несколько экземпляров можно создать только вне карты.'))
    edit.count = count
  }
  if (labels !== undefined) {
    if (count === 1 || !Array.isArray(labels) || labels.length !== count) throw Error(t('Проверьте имена всех экземпляров.'))
    edit.labels = Array.from(labels, name => checkedLabel(name, t))
  } else if (label.trim()) edit.label = label.trim()
  edit.hidden = !!hidden
  edit.participant = !!participant
  if (position) {
    if ((source && !source.canPlace) || !cellInside(map, position)) throw Error(t('Клетка за границей карты.'))
    edit.position = { x: position.x, y: position.y }
  }
  if (source) {
    const values = []
    for (const field of source.fields) {
      if (position && (field.name === map.x || field.name === map.y)) continue
      // An omitted, unedited default belongs to the source on the host.
      if (!fields.has(field.name) && (!field.required || field.value !== undefined)) continue
      try {
        const value = parseField(field, fields.get(field.name))
        if (value !== undefined) values.push([field.name, value])
      } catch (reason) {
        reason.workshopField = field.name
        throw reason
      }
    }
    if (values.length) edit.fields = Object.fromEntries(values)
  } else if (custom.length || target?.custom?.length) {
    // The host replaces the whole list. [] explicitly removes the last field.
    const used = new Set()
    edit.custom = custom.map((row, index) => {
      // A filtered or duplicate name cannot identify the invalid control.
      let control = 'custom-name'
      try {
        const name = row.name.trim(), type = row.type
        if (!name) throw Error(t('Укажите имя каждого нового поля.'))
        if (used.has(name)) throw Error(t('Поле «{name}» уже добавлено.', { name }))
        used.add(name)
        control = 'custom-type'
        if (!['Number', 'String', 'Boolean'].includes(type)) throw Error(t('Выберите тип поля.'))
        control = 'custom-value'
        return { name, type, value: parseField({ name, type, value: row.before ?? 0, required: true }, row.raw) }
      } catch (reason) {
        reason.workshopCustom = index
        reason.workshopControl = control
        throw reason
      }
    })
  } else if (target && !position) throw Error(t('Добавьте поле или выберите образец для преобразования.'))
  return edit
}
