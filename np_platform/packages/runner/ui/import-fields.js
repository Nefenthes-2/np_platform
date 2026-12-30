import { t } from '../locale.js'
import { box, button, el, input, label, select, span } from './widgets.js'

export function marked(node, id) {
  node.dataset.import = id
  return node
}

export const action = (id, name, glyph, click, cls = '') => marked(button(t(name), glyph, click, cls), id)

function toggle(id, name, checked = false) {
  const field = marked(input('', 'checkbox'), id)
  field.checked = checked
  return { field, row: el('label', 'rn-import-toggle', field, t(name)) }
}

function options(id, rows, value, empty) {
  const pairs = rows.map(o => [o.id, o.label === o.id ? o.id : o.label + ' · ' + o.id])
  return marked(select([[ '', t(empty) ], ...pairs], value || ''), id)
}

function coordinate(key, initial, max) {
  const f = marked(input(initial ?? '', 'number'), key)
  f.min = 0
  f.max = max
  f.step = 1
  f.setAttribute('aria-label', key.toUpperCase())
  return f
}

function entityFields(form, row, { cell, view, kind, library }) {
  const name = marked(input(row.label), 'label')
  const id = marked(input(row.id), 'id')
  const toLibrary = toggle('template', 'Сохранить как шаблон', library)
  const hidden = toggle('hidden', 'Скрыть от игроков', !!row.hidden)
  const participant = toggle('participant', 'Добавить в состав сцены', kind !== 'item' && !row.ownerField)
  const place = toggle('place', 'Поставить на карту', !!cell && !!row.canPlace)
  const xy = box('rn-import-xy')
  const x = coordinate('x', cell?.x, (view.map?.tiles?.[0]?.length ?? 0) - 1)
  const y = coordinate('y', cell?.y, (view.map?.tiles?.length ?? 0) - 1)
  xy.append(label('X', x), label('Y', y))
  const position = box('rn-import-placement', place.row, xy)
  const relations = box('rn-import-links')
  form.append(box('rn-import-pair', label(t('Название'), name), label('ID', id)),
    box('rn-import-toggles', toLibrary.row, participant.row, hidden.row), position, relations)
  const ownerLink = marked(select([['', t('Без отдельного владельца')], ...(row.ownerFields ?? []).map(f => [f.name, f.name])]), 'owner-field')
  if (row.ownerFields?.length) form.insertBefore(label(t('Поле владельца'), ownerLink), relations)
  let owner, links
  function redraw() {
    const field = row.ownerField ?? ownerLink.value
    const template = toLibrary.field.checked
    position.hidden = template || !!field || !row.canPlace
    xy.hidden = !place.field.checked
    participant.row.hidden = template || !!field
  }

  function bind() {
    const field = row.ownerField ?? ownerLink.value
    const available = row.ownerFields?.find(entry => entry.name === field)
    relations.replaceChildren()
    links = new Map()
    owner = null
    if (field) {
      const owners = row.owners ?? available?.owners ?? []
      owner = options('owner', owners, owners.some(p => p.id === cell?.entity?.id) ? cell.entity.id : row.owner,
        row.ownerOptional || available?.optional ? 'Без владельца' : 'Выберите владельца')
      relations.append(label(t('Владелец') + ' · ' + field, owner))
    }
    for (const link of row.links) {
      if (field && link.fields.includes(field)) continue
      const control = options('link', link.options, link.value, link.optional ? 'Без связи' : 'Выберите цель')
      control.dataset.reference = link.id
      links.set(link, control)
      relations.append(label(link.fields.join(', ') + ' · ' + link.type, control))
    }
    redraw()
  }

  place.field.onchange = toLibrary.field.onchange = redraw
  ownerLink.onchange = bind
  bind()
  return () => {
    const template = toLibrary.field.checked
    if (!name.value.trim() || !id.value.trim()) throw Error(t('Укажите название и ID.'))
    const edit = { id: id.value.trim(), label: name.value.trim(), hidden: hidden.field.checked, template, links: {} }
    if (ownerLink.value) edit.ownerField = ownerLink.value
    if (owner && (owner.value || !template)) edit.owner = owner.value || null
    for (const [link, control] of links) {
      if (control.value || !template) edit.links[link.id] = control.value || null
    }
    if (!participant.row.hidden) edit.participant = participant.field.checked
    if (!position.hidden && place.field.checked) {
      if (![x, y].every(f => f.value && f.validity.valid)) throw Error(t('Укажите координаты клетки внутри карты.'))
      edit.position = { x: x.valueAsNumber, y: y.valueAsNumber }
    }
    return edit
  }
}

function imageFields(form, { cell, view }) {
  const rows = Object.entries(view.entities).map(([id, row]) => ({ id, label: row.label ?? id }))
  const option = view.map && !cell?.entity ? 'background' : 'portrait'
  const mode = marked(select([...(view.map ? [['background', t('Фон карты')]] : []),
    ...(rows.length ? [['portrait', t('Портрет')]] : [])], option), 'image-mode')
  const target = options('portrait', rows, cell?.entity?.id, 'Выберите сущность')
  const person = label(t('Сущность'), target)
  const mask = !!view.map && (view.worldTools?.visibility?.some(line => line.includes('1')) || !!view.map.fog)
  const hint = span('rn-muted', t(mask ? 'При тумане фон виден только ведущему.' : 'Картинка растянется до границ карты.'))
  function change() {
    person.hidden = mode.value !== 'portrait'
    hint.hidden = mode.value !== 'background'
  }
  mode.onchange = change
  change()
  if (!mode.options.length) {
    form.append(t('Сначала добавьте карту или создайте сущность для портрета.'))
    return
  }
  form.append(label(t('Использовать как'), mode), person, hint)
  return () => {
    if (mode.value === 'background') return { background: true }
    if (!target.value) throw Error(t('Выберите сущность'))
    return { portrait: target.value }
  }
}

export function importFields(form, row, context) {
  if (row.error) {
    form.append(span('rn-negative', t(row.error)))
    return
  }
  if (row.warning) form.append(span('rn-import-warning', t(row.warning)))
  if (row.kind === 'entity') return entityFields(form, row, context)
  if (row.kind === 'image') return imageFields(form, context)
  if (row.kind === 'map') {
    form.append(span('', row.width + ' × ' + row.height + ' · ' + t(row.grid === 'hex' ? 'Гексы' : 'Квадраты')))
    if (context.view.map) {
      const consent = toggle('replace', 'Заменить настил текущей карты')
      form.append(consent.row)
      return () => {
        if (!consent.field.checked) throw Error(t('Подтвердите замену настила карты.'))
        return { replace: true }
      }
    }
  }
  if (row.kind === 'pack') form.append(el('strong', '', row.id + ' · ' + row.version))
  return () => ({})
}
