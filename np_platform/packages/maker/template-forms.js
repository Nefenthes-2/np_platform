import { check, copy, entityInfo, entityLabel, entries, fieldUI, list, sceneBoards, set } from './model.js'
import { confirmEntityExport } from './export-access.js'
import { acceptImport, importOptions, previewTemplate } from './templates.js'
import { valueControl } from './script-controls.js'
import { accessDetails, cardAccess, instanceAccess, patchAccess } from './access.js'
import {
  badge, box, button, dialog, display, el, heading, hint, input, labeled, picture,
  row, select, stack, title,
} from './ui.js'

function label(source, id) {
  const name = entityLabel(source, id)
  return name === id ? id : name + ' · ' + id
}

function initialValues(ctx, template, preview) {
  const editors = []
  function valueRow({ key, type, value, writable, required, originalType }) {
    const name = fieldUI(ctx.source, template.type, key).label || key
    const caption = name + (name === key ? '' : ' · ' + key)
    const summary = Array.isArray(value) ? 'элементов · ' + value.length : display(value)
    const reason = originalType ? 'замените значение ' + originalType : 'обязательное'
    if (!writable) return row(caption, badge(type), hint(summary), hint('Проверьте совместимость типа.'))
    const details = el('details', 'mk-details', el('summary', '', caption + ' · ' + type + ' · ' +
      (required ? reason : summary)))
    let editor, edited = false
    function open() {
      if (editor) return
      editor = valueControl(ctx.source, type, value)
      editor.control.setAttribute('aria-label', 'Значение · ' + key)
      editor.node.addEventListener('input', () => { edited = true })
      details.append(editor.node)
    }
    details.ontoggle = () => { if (details.open) open() }
    if (required) { open(); details.open = true }
    editors.push(() => {
      if (!required && !edited) return
      try { return [key, editor.read()] }
      catch (error) {
        details.open = true
        editor.control.focus()
        throw new Error(caption + ' · ' + error.message)
      }
    })
    return details
  }
  const supplied = preview.values.map(valueRow)
  const missing = preview.required.map(valueRow)
  return {
    node: stack(missing.length > 0 && stack(heading('Заполните для этого проекта'), missing),
      supplied.length > 0 && stack(heading('Начальные значения', badge(supplied.length)),
        hint('Откройте поле, чтобы изменить значение для этой копии.'), supplied)),
    read() {
      const result = {}
      for (const read of editors) {
        const pair = read()
        if (pair) set(result, pair[0], pair[1])
      }
      return result
    },
  }
}

function importDialog(ctx, template) {
  const { source, inspection, api } = ctx
  const preview = previewTemplate(source, inspection, template)
  const key = input(preview.id)
  key.maxLength = 256
  const header = box('mk-hero', picture(template.portrait, template.label, template.icon || 'user'),
    stack(title(template.label || template.id),
    hint(template.type + ' · ' + template.id)))
  if (preview.unavailable) {
    return dialog(ctx, 'Заготовка .npent', stack(header,
      hint('В проекте нужен конкретный тип «' + template.type + '». Правила в заготовку не входят.'),
      button('К правилам', 'book', event => {
        event.currentTarget.closest('dialog').close()
        ctx.go({ page: 'rules' })
      })))
  }
  const bindings = new Map()
  const links = preview.links.map(link => {
    const target = select([['', 'Выберите сущность'], ...link.targets.map(id => [id, label(source, id)])],
      link.targets.includes(link.id) ? link.id : '')
    bindings.set(link.id, target)
    const note = link.fields.join(', ') + ' · исходный тип «' + link.type + '»'
    return stack(labeled('Вместо «' + link.id + '»', target, note),
      !link.targets.length && hint('Нет подходящей цели. Создайте её перед импортом.'))
  })
  const self = entries(template.relations).filter(([, value]) =>
    value === template.id || list(value).includes(template.id)).map(([k]) => k)
  const values = initialValues(ctx, template, preview)
  const access = cardAccess(source, template)
  const body = stack(header, labeled('Новый ID сущности', key),
    hint('Копия появится в кампании вне карты и состава. Проверьте доступ и владельца в её карточке.'),
    accessDetails(access, Object.keys(instanceAccess(null, template)).length > 0),
    links.length > 0 && stack(heading('Внешние связи'), links),
    self.length > 0 && hint('Ссылки на себя получат новый ID · ' + self.join(', ')), values.node)
  const modal = dialog(ctx, 'Импорт заготовки .npent', body, async () => {
    const targets = new Map([...bindings].map(([id, field]) => [id, field.value]))
    const options = importOptions(source, preview, key.value.trim(), targets, values.read())
    check(ctx.source === source, 'Проект изменился. Откройте заготовку ещё раз.')
    const next = await api.importEntity(copy(source), patchAccess(copy(template), access.read()), options)
    if (!modal.open || !modal.isConnected || ctx.source !== source) return
    if (!next) return false
    ctx.edit('Импортирована заготовка · ' + options.id, s => acceptImport(s, next, options.id, template.type),
      { page: 'entities', id: options.id, layer: 'campaign', type: template.type })
  }, { focus: key, ok: 'Импортировать', cls: 'mk-wide' })
  key.select()
}

export function importButton(ctx) {
  const { api, source } = ctx
  if (!api.pickEntity || !api.importEntity) return null
  const control = button('Импорт .npent', 'open', async () => {
    control.disabled = true
    try {
      const template = await api.pickEntity()
      if (template && ctx.source === source && ctx.state.page === 'entities' &&
        ctx.root.classList.contains('np-maker') && !ctx.root.querySelector('dialog[open]')) importDialog(ctx, template)
    } catch (e) { ctx.message(e.message, true) }
    finally { control.disabled = false }
  }, 'mk-subtle', 'Добавить сущность из заготовки')
  control.dataset.maker = 'import-entity'
  return control
}

export function exportButton(ctx, id) {
  const { api, source } = ctx
  if (!api.exportEntity) return null
  if (sceneBoards(source.campaign.scene).some(([, b]) => b?.map?.terrain?.id === id))
    return hint('Сущность с сеткой цен переносится вместе с проектом.')
  const control = button('Сохранить .npent', 'export', async () => {
    try {
      const card = entityInfo(source, id)
      if (card?.ownerField && !(await confirmEntityExport(ctx, id, card))) return
      if (ctx.source !== source || !control.isConnected) return
      control.disabled = true
      const done = await api.exportEntity(copy(source), id)
      if (done && ctx.source === source) ctx.message('Сохранена заготовка · ' + entityLabel(source, id))
    } catch (e) { ctx.message(e.message, true) }
    finally { control.disabled = false }
  }, '', 'Сохранить сущность с полями, связями, портретом и настройками доступа')
  control.disabled = source.pack_format === 2 && !!ctx.checking
  control.dataset.maker = 'export-entity'
  return control
}
