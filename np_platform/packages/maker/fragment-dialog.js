import { copyIssues, suggestCopies } from './entity-clones.js'
import { paintTransfer } from './fragment-preview.js'
import { layerNames, selectedLayers } from './fragment-layers.js'
import { suggestNames } from './names.js'
import { box, button, dialog, el, hint, input, labeled, row, span, stack, toggle } from './ui.js'
import { word as w } from './map-words.js'

export function fragmentSummary(clip) {
  return [
    clip.kind === 'area' && w('Клеток', 'Cells') + ' ' + clip.cells.length,
    !!clip.pieces.length && w('Фигур', 'Pieces') + ' ' + clip.pieces.length,
    !!clip.zones.length && w('Зон', 'Zones') + ' ' + clip.zones.length,
  ].filter(Boolean).join(' · ')
}

// The checkboxes belong to this particular operation. Do not silently carry
// a previous choice to another group or change the clipboard when cancelled.
export function duplicateDialog(ctx, clip, at, perform) {
  const header = box('mk-frag-summary', fragmentSummary(clip), '  →  (' + at.x + ', ' + at.y + ')')
  const review = copyReview(ctx, clip.instances, { header, roster: true, links: clip.links.length > 0 })
  const modal = dialog(ctx, w('Копирование', 'Duplicate'), review.body, async () => {
    const options = review.read()
    return options ? perform(options, modal) : false
  }, { cls: 'mk-frag-dialog', ok: w('Вставить', 'Paste'), extra: review.extra, focus: review.focus })
  modal.dataset.maker = 'fragment-copy'
  return modal
}

function layerTitle({ kind, item }) {
  if (kind === 'number') return w('Числа', 'Numbers') + ' · ' + item.field
  if (kind !== 'zones') return w(...layerNames[kind])
  const z = item.zone
  if (!z.id) return w('Переход', 'Trigger') + ' · ' + z.mode + ' №' + (item.index + 1)
  const type = z.logic?.portal ? w('Вход', 'Door') : w('Зона', 'Zone')
  return type + ' · ' + (z.label || z.id)
}

// Resolve the layer choice and any new IDs together. The original bundle is
// kept intact while the author experiments with the preview, even on failure.
export function transferDialog(ctx, plan, mode, at, perform, preview) {
  const copying = mode === 'copy'
  const { entries, clip } = plan
  const fields = new Map()
  const count = span('mk-muted')
  const title = w('Слои', 'Layers')
  const list = box('mk-transfer-list')
  list.setAttribute('role', 'group')
  list.setAttribute('aria-label', title)
  for (const entry of entries) {
    const field = toggle(span('', layerTitle(entry)), plan.checked.has(entry.key))
    field.control.dataset.transferLayer = entry.key
    field.control.onchange = update
    const unit = entry.key === 'pieces' ? w('Фигур', 'Pieces') : w('Клеток', 'Cells')
    const amount = span('mk-transfer-size', entry.count)
    amount.setAttribute('aria-label', unit + ' · ' + entry.count)
    field.node.append(amount)
    if (entry.item?.zone?.id) field.node.dataset.npHint = 'ID · ' + entry.item.zone.id
    list.append(field.node)
    fields.set(entry.key, field)
  }
  function preset(name, label) {
    const b = button(label, '', () => {
      for (const [key, field] of fields) field.control.checked = name === 'all' || name === key
      update()
    }, 'mk-subtle')
    b.dataset.transferPreset = name
    return b
  }
  const shortcuts = row(fields.has('pieces') && preset('pieces', w('Только фигуры', 'Pieces only')),
    preset('all', w('Все', 'All')), preset('none', w('Снять все', 'None')))
  const remember = toggle(w('Запомнить выбор', 'Remember selection'), plan.remembered)
  remember.control.dataset.rememberLayers = ''
  const memory = box('mk-transfer-memory', remember.node,
    hint(w('Пока проект открыт и в выделении есть все отмеченные слои.',
      'While this project is open and all checked layers are present.')))
  const links = copying && clip.links.length && toggle(w('Скопировать переходы порталов', 'Copy portal connections'), false)
  if (links) {
    links.control.dataset.clone = 'links'
    links.node.dataset.npHint = w('У переходов будут новые ID. Без галочки копируются только входы.',
      'Connections get new IDs. Leave off to copy just the doorways.')
  }
  const layers = box('mk-transfer-layers', row(el('strong', '', title), count), shortcuts, list, links ? links.node : null, memory)
  const review = copying && clip.pieces.length ? copyReview(ctx, clip.instances, { roster: true }) : null
  const summary = box('mk-frag-summary')
  summary.setAttribute('role', 'status')
  const canvas = el('canvas', 'mk-transfer-canvas')
  canvas.width = 920
  canvas.height = 456
  canvas.setAttribute('role', 'img')
  const diagram = stack(el('strong', '', w('Расположение на карте', 'Board layout')), canvas,
    hint(w('Пунктир обозначает исходное выделение. Цветом показаны выбранные слои.',
      'The dashed line marks the original selection. Colour shows the selected layers.')))
  const extra = review && row(review.extra)
  let showDiagram = false
  const swap = review && button(w('Схема', 'Layout'), 'frame', () => {
    showDiagram = !showDiagram
    display()
  }, 'mk-subtle')
  if (swap) swap.dataset.transferPreview = ''
  const status = box('mk-transfer-status', summary, row(swap, span('mk-transfer-at', '→ (' + at.x + ', ' + at.y + ')')))
  const body = box('mk-transfer-layout', layers, box('mk-transfer-people', review?.body, diagram))
  const content = box('mk-transfer', status, body)
  content.setAttribute('translate', 'no')
  let active, issue, keys
  const modal = dialog(ctx, copying ? w('Копирование', 'Duplicate') : w('Перенос', 'Move'), content, () => {
    if (!active || issue) return false
    if (showDiagram && active.pieces.length) {
      showDiagram = false
      display()
    }
    const options = review && active.pieces.length ? review.read() : {}
    if (!options) return false
    return perform({ ...options, links: !!active.links.length && !!links?.value }, modal, active,
      { keys, remember: remember.value })
  }, {
    cls: 'mk-frag-dialog mk-transfer-dialog',
    ok: copying ? w('Вставить', 'Paste') : w('Перенести', 'Move'),
    extra, focus: fields.values().next().value.control,
  })
  modal.dataset.maker = 'fragment-' + mode
  function display() {
    const people = !!(review && active?.pieces.length)
    diagram.hidden = people && !showDiagram
    if (review) {
      swap.hidden = !people
      swap.querySelector('span').textContent = showDiagram ? w('Поля копий', 'Copy settings') : w('Схема', 'Layout')
      review.body.hidden = extra.hidden = !diagram.hidden
    }
    if (!diagram.hidden) {
      canvas.setAttribute('aria-label', summary.textContent + ' → (' + at.x + ', ' + at.y + ')')
      paintTransfer(canvas, clip, active, at, issue)
    }
  }
  function update() {
    keys = new Set([...fields].filter(([, field]) => field.value).map(([key]) => key))
    active = selectedLayers(plan, keys)
    issue = preview(active) || (!active && w('Выберите хотя бы один слой.', 'Select at least one layer.'))
    count.textContent = keys.size + ' / ' + entries.length
    if (links) links.node.hidden = !active?.links.length
    summary.textContent = issue || fragmentSummary(active)
    display()
    status.classList.toggle('mk-transfer-error', !!issue)
    modal.querySelector('[type=submit]').disabled = !!issue
    modal.querySelector('.mk-alert').textContent = ''
  }
  update()
  return modal
}

// Standalone entity editors can keep their layer, access and team controls.
// All copy entry points share ID reservation, issue focus and ownership review.
export function copyReview(ctx, bundle, config = {}) {
  const rows = [...bundle.rows.values()]
  const gear = rows.length - bundle.people.size
  const mutable = rows.some(item => Object.keys(item.partial).length)
  const members = rows.filter(item => item.member && bundle.people.has(item.id))
  const owners = new Set(rows.filter(item => !bundle.people.has(item.id)).map(item => bundle.items.get(item.id)))
  const allOwners = members.every(item => owners.has(item.id))
  const choices = suggestCopies(ctx.source, bundle)
  const options = { choices }
  const body = stack(config.header)
  body.setAttribute('translate', 'no')
  const detail = span('mk-muted')
  const settings = box('mk-frag-options')
  function option(key, label, note) {
    const field = toggle(label, false)
    field.control.dataset.clone = key
    field.control.onchange = () => {
      options[key] = field.value
      config.change?.(key, field.value)
      refresh()
    }
    settings.append(field.node)
    if (note) settings.append(hint(note))
    return field
  }
  if (mutable || gear) {
    const intro = w('По умолчанию у копий новые значения по правилам типа. Обязательные поля без значения по умолчанию сохранятся.',
      'Copies start with their type defaults. Required fields without defaults keep their values.')
    body.append(hint(intro))
  }
  if (mutable) option('state', w('Скопировать изменяемые поля', 'Copy current field values'),
    w('Сохранить текущие значения и связи. Ссылки между копиями будут обновлены.',
      'Keep current values and links. Links between copies will point to the new copies.'))
  if (gear) option('inventory', w('Скопировать инвентарь', 'Copy inventory') + ' · ' + gear,
    w('У каждой вещи будет новый ID. Владельцем станет копия героя, добавленная в состав.',
      'Each item gets a new ID. Its owner will be the new hero, added to the roster.'))
  const rosterLabel = w('Добавить копии участников в состав', 'Add copies of participants to the roster')
  const roster = members.length && config.roster && option('members', rosterLabel)
  if (config.links) option('links', w('Скопировать переходы порталов', 'Copy portal connections'),
    w('Связи с другой картой получат новые ID. Без галочки копируются только входы.',
      'Links to another board get new IDs. Leave off to copy only the doorways.'))
  body.append(settings)
  const list = box('mk-clone-list')
  const fields = new Map()
  const query = input('', w('Имя или исходный ID', 'Name or original ID'), 'search')
  query.setAttribute('aria-label', query.placeholder)
  query.oninput = () => refresh()
  if (rows.length) {
    body.append(row(el('strong', '', w('Проверьте новые ID и имена', 'Review new IDs and names')), detail))
    // Change only the selected instances. Keep inventory names and the
    // pending ID/link mapping intact, including entries outside the filter.
    const keys = [...bundle.people]
    if (keys.length) body.append(suggestNames(ctx.source, null, bundle.rows.get(keys[0]).label, {
      external: {
        size: keys.length,
        read: () => keys.map(id => fields.get(id).label.value),
        write(labels) {
          keys.forEach((key, index) => {
            fields.get(key).label.value = labels[index]
            choices.get(key).label = labels[index]
          })
          query.value = ''
          refresh()
        },
      },
    }).node)
    if (rows.length > 6) body.append(query)
    body.append(list)
  }
  const reset = button(w('Подобрать заново', 'Suggest again'), 'undo', () => {
    for (const [key, choice] of suggestCopies(ctx.source, bundle)) {
      choices.set(key, choice)
      const part = fields.get(key)
      part.id.value = choice.id
      part.label.value = choice.label
    }
    query.value = ''
    refresh()
  }, 'mk-subtle')
  const issuesLabel = span('mk-clone-error')
  issuesLabel.setAttribute('role', 'status')
  for (const item of rows) {
    const { id: key, partial } = item
    const choice = choices.get(key)
    const primary = config.primary?.key === key ? config.primary : null
    const id = primary?.id || input(choice.id), label = primary?.label || input(choice.label)
    if (primary) {
      if (primary.useSuggestedId) id.value = choice.id
      label.value = choice.label
      choices.set(key, { id: id.value, label: label.value })
    }
    id.dataset.cloneId = key
    label.dataset.cloneLabel = key
    id.maxLength = label.maxLength = 256
    id.spellcheck = false
    const warning = span('mk-clone-error')
    const owner = bundle.items.get(key)
    const state = span('mk-clone-status')
    const article = el('article', 'mk-clone',
      row(el('strong', '', item.label), span('mk-muted', key)),
      box('mk-clone-fields', labeled(primary ? w('ID сущности', 'Entity ID') : 'ID', id),
        labeled(primary?.name || w('Новое имя', 'New name'), label)), warning, state)
    article.dataset.cloneSource = key
    list.append(article)
    fields.set(key, { article, id, label, warning, owner, state, partial })
    id.oninput = label.oninput = () => {
      choices.set(key, { id: id.value, label: label.value })
      refresh()
    }
  }

  function refresh() {
    if (roster) {
      const forced = !!options.inventory && allOwners
      roster.control.checked = forced || !!options.members
      roster.control.disabled = forced
      roster.node.lastChild.textContent = options.inventory && !allOwners ?
        w('Добавить и остальных участников', 'Also add the remaining participants') : rosterLabel
    }
    const issues = copyIssues(ctx.source, bundle, options)
    const search = query.value.trim().toLocaleLowerCase()
    let count = 0
    for (const item of rows) {
      const key = item.id
      const { article, id, label, warning, owner, state, partial } = fields.get(key)
      const included = options.inventory || bundle.people.has(key)
      if (included) count++
      article.hidden = !included || ![item.id, item.label, item.entity.type, id.value, label.value]
        .some(value => value.toLocaleLowerCase().includes(search))
      const issue = issues.get(key)
      warning.textContent = issue || ''
      const badName = issue && !issue.includes('ID')
      id.setAttribute('aria-invalid', !!issue && !badName)
      label.setAttribute('aria-invalid', !!badName)
      const keep = [], init = []
      for (const [field, def] of Object.entries(partial)) {
        const link = item.entity.relations?.[field]
        const local = def.relation && [link].flat().some(id => bundle.people.has(id) ||
          options.inventory && bundle.rows.has(id))
        const chosen = config.primary?.key === key ? config.primary.chosen?.(field) : undefined
        if (chosen ?? (options.state || def.required || local)) keep.push(field)
        else init.push(field)
      }
      const lines = []
      if (owner && !choices.has(owner)) lines.push(w('Владелец', 'Owner') + ' · ' + owner)
      if (owner && choices.has(owner)) lines.push(w('Новый владелец', 'New owner') + ' → ' + choices.get(owner).id)
      if (init.length) lines.push(w('Заново', 'Reset') + ' · ' + init.join(', '))
      if (keep.length) lines.push(w('Проверьте', 'Check') + ' · ' + keep.join(', '))
      state.replaceChildren(...lines.map(line => span('', line)))
    }
    issuesLabel.textContent = issues.size ? w('Исправьте поля', 'Check fields') + ' · ' + issues.size : ''
    detail.textContent = w('Копий', 'Copies') + ' · ' + count
    return issues
  }
  refresh()
  return {
    body, refresh, extra: [rows.length ? reset : null, issuesLabel],
    focus: settings.querySelector('input') || list.querySelector('input'),
    read() {
      const errors = refresh()
      if (!errors.size) return options
      query.value = ''
      refresh()
      fields.get(errors.keys().next().value).article.querySelector('[aria-invalid=true]').focus()
    },
  }
}
