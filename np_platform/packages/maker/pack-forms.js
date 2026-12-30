import { check, entries, get, list, own, projectKey, set } from './model.js'
import { active, area, box, button, dialog, hint, input, jsonDialog,
  labeled, mini, pair, row, section, select, span, stack, toggle } from './ui.js'
import { priorityOf, sections, uniqueId } from './pack-model.js'
import { address } from './pack-report.js'
import { inventoryLinks } from './export-access.js'

export function packTag(node, tag) {
  node.dataset.pack = tag
  return node
}

export const command = (tag, text, glyph, click, cls = '', tip = '') =>
  packTag(button(text, glyph, click, cls, tip), tag)

export function priorityInput(current) {
  const field = input(current ?? '', 'По умолчанию', 'number')
  field.min = -2147483648
  field.max = 2147483647
  field.step = '1'
  return field
}

function requirements(entries) {
  const rows = []
  const body = box('mk-stack')
  function add(entry) {
    const id = packTag(input(entry?.id, 'ID пакета'), 'requires-id')
    const version = packTag(input(entry?.version, 'Любая версия'), 'requires-version')
    id.setAttribute('aria-label', 'ID зависимости')
    version.setAttribute('aria-label', 'Точная версия зависимости')
    const node = row(id, version, mini('Снять зависимость', 'trash', () => {
      rows.splice(rows.indexOf(part), 1)
      node.remove()
      plus.focus()
    }))
    const part = { id, version }
    rows.push(part)
    body.append(node)
    if (!entry) id.focus()
  }
  const plus = command('add-requirement', 'Зависимость', 'plus', () => add())
  for (const entry of list(entries)) add(entry)
  return {
    node: stack(row(plus, hint('Укажите ID и при необходимости точную версию.')), body),
    read() {
      const used = new Set()
      return rows.map(({ id, version }) => {
        const key = projectKey(id.value.trim())
        check(!used.has(key), 'Зависимость «' + key + '» указана дважды.')
        used.add(key)
        return { id: key, ...(version.value.trim() ? { version: version.value.trim() } : {}) }
      })
    },
  }
}

function selectionForm(available, owners) {
  const checked = Object.fromEntries(sections.map(([key]) => [key, new Set()]))
  const help = hint('Подписи и нужные изображения добавятся автоматически. Выберите также связанные типы и объекты, если их нет в другой игре.')
  const notice = packTag(box('mk-pack-warning'), 'owner-notice')
  notice.setAttribute('role', 'status')
  const search = packTag(input('', 'Найти по ID', 'search'), 'selection-query')
  search.setAttribute('aria-label', 'Искать в выбранной группе')
  search.onkeydown = event => { if (event.key === 'Enter' && !event.ctrlKey) event.preventDefault() }
  const rows = box('mk-pack-choices'), counts = span('mk-muted')
  const tabs = box('mk-pack-tabs')
  let category = sections.find(([key]) => list(available[key]).length)?.[0] ?? 'entities'
  const controls = sections.map(([key, title]) => {
    const label = span('')
    const tab = command('choose-' + key, '', '', () => {
      category = key
      search.value = ''
      draw()
    })
    tab.append(label)
    tabs.append(tab)
    return { key, title, tab, label }
  })
  const chosen = () => Object.values(checked).reduce((total, items) => total + items.size, 0)
  function refresh() {
    counts.textContent = 'Всего выбрано · ' + chosen()
    const missing = new Set()
    for (const [item, { owner }] of owners) {
      if (checked.entities.has(item) && !checked.entities.has(owner)) missing.add(owner)
    }
    notice.hidden = !missing.size
    help.hidden = !!missing.size
    notice.replaceChildren()
    if (missing.size) notice.append('Владельцы вне выбора. Проверьте доступ к их инвентарю перед экспортом.',
      box('mk-hint', [...missing].join(', ')))
    for (const { key, title, tab, label } of controls) {
      label.textContent = title + ' · ' + checked[key].size + '/' + list(available[key]).length
      active(tab, key === category)
    }
  }
  function matches() {
    const query = search.value.toLowerCase().trim()
    return list(available[category]).filter(id => id.toLowerCase().includes(query))
  }
  const all = command('choose-all', 'Выбрать найденные', 'check', () => {
    for (const id of matches()) checked[category].add(id)
    draw()
  })
  const clear = command('choose-none', 'Снять выбор в группе', 'minus', () => {
    checked[category].clear()
    draw()
  })
  function draw() {
    const ids = matches()
    rows.replaceChildren()
    const fragment = document.createDocumentFragment()
    for (const id of ids) {
      const field = toggle(id, checked[category].has(id))
      field.control.dataset.packChoice = id
      field.control.onchange = () => {
        if (field.value) checked[category].add(id)
        else checked[category].delete(id)
        refresh()
      }
      fragment.append(field.node)
    }
    if (!ids.length) fragment.append(hint(search.value ? 'Нет совпадений.' : 'В этой сборке группа пуста.'))
    rows.append(fragment)
    rows.scrollTop = 0
    all.disabled = !ids.length
    refresh()
  }
  search.oninput = draw
  draw()
  return {
    node: section('Из итогового проекта', help, notice, tabs, row(search, all, clear), rows, counts),
    read() {
      check(chosen(), 'Сначала выберите данные в одной из групп.')
      return Object.fromEntries(sections.filter(([key]) => checked[key].size)
        .map(([key]) => [key, available[key].filter(id => checked[key].has(id))]))
    },
  }
}

export function headerDialog(ctx, { project, pack, available, report, submit }) {
  const id = packTag(input(pack?.id ?? uniqueId(list(project.packs).map(p => p?.id), 'pack-')), 'id')
  id.readOnly = !!pack
  const name = packTag(input(pack?.name, 'Необязательно'), 'name')
  const version = packTag(input(pack?.version ?? '1.0.0'), 'version')
  const priority = packTag(priorityInput(pack?.priority), 'priority')
  priority.placeholder = '0'
  const policy = packTag(select([
    ['fluid', 'Частично · fluid'], ['atomic', 'Всё или ничего · atomic'],
  ], pack?.conflict_policy ?? 'fluid'), 'policy')
  const explanation = hint('')
  policy.onchange = () => {
    explanation.textContent = policy.value === 'atomic'
      ? 'Если хотя бы одна правка проиграет другому пакету, весь пакет будет пропущен.'
      : 'Независимые правки останутся, даже если другое значение победит в одном из свойств.'
  }
  policy.onchange()
  const dependencies = !available && requirements(pack?.requires)
  const selection = available && selectionForm(available, inventoryLinks(project, report))
  const body = stack(row(labeled('ID пакета', id), labeled('Версия', version), labeled('Название пакета', name)),
    pair(labeled('Приоритет автора', priority), labeled('Политика конфликтов', policy)), explanation,
    !available && dependencies.node, selection?.node)
  const modal = dialog(ctx, pack ? 'Свойства пакета' : available ? 'Новый пакет из проекта' : 'Новый пакет',
    body, async () => {
      const key = pack?.id ?? projectKey(id.value.trim())
      check(pack || !list(project.packs).some(other => other?.id === key), 'Такой ID уже есть. Задайте другой ID.')
      check(version.value.trim(), 'Укажите версию пакета.')
      check(!priority.validity.badInput, 'Проверьте приоритет.')
      const output = pack ? { ...pack } : { id: key }
      output.version = version.value.trim()
      set(output, 'name', name.value.trim() || undefined)
      set(output, 'priority', priorityOf(priority.value))
      if (policy.value !== 'fluid' || own(pack, 'conflict_policy') || !pack) output.conflict_policy = policy.value
      if (available) output.selection = selection.read()
      else {
        const rows = dependencies.read()
        if (rows.length || own(pack, 'requires')) output.requires = rows
      }
      return submit(output, modal)
    }, { cls: available ? 'mk-wide mk-pack-create' : 'mk-wide', focus: pack ? name : id,
      ok: pack ? 'Записать в черновик' : 'Добавить в список' })
  if (!pack) id.select()
  return modal
}


function scalar(type, current) {
  const node = type === 'Boolean' ? select([['true', 'Да'], ['false', 'Нет']], String(current === true))
    : type === 'Number' ? input(current, '', 'number') : area(current, 3)
  packTag(node, 'value')
  return {
    node: labeled('Новое значение', node),
    control: node,
    read() {
      if (type === 'Boolean') return node.value === 'true'
      if (type === 'String') return node.value
      check(node.value !== '' && Number.isFinite(node.valueAsNumber), 'Введите конечное число.')
      return node.valueAsNumber
    },
  }
}

export function entityFieldDialog(ctx, pack, inspection, submit) {
  const byType = new Map()
  const items = entries(inspection.entities).filter(([, item]) => {
    if (!byType.has(item.type)) {
      const fields = get(inspection.schema?.types, item.type)?.fields
      byType.set(item.type, entries(fields).filter(([, f]) =>
        f.writable && !f.relation && ['Number', 'Boolean', 'String'].includes(f.type)))
    }
    return byType.get(item.type).length
  })
  check(items.length, 'Нет доступных полей. Проверьте проект или откройте JSON пакета.')
  const entity = packTag(select(items.map(([id, item]) => [id, id + ' · ' + item.type])), 'entity')
  const fields = box('mk-stack')
  const contents = box('mk-stack')
  let field, editor
  function selectField() {
    const id = entity.value
    const name = field.value
    const item = inspection.entities[id]
    const explicit = get(pack.entities, id)?.fields
    const type = inspection.schema.types[item.type].fields[name].type
    const before = item.fields[name]
    editor = scalar(type, own(explicit, name) ? explicit[name] : before)
    contents.replaceChildren(hint('До изменения · ' + String(before)), editor.node)
  }
  entity.onchange = () => {
    const item = inspection.entities[entity.value]
    field = packTag(select(byType.get(item.type).map(([key, info]) => [key, key + ' · ' + info.type])), 'field')
    field.onchange = selectField
    fields.replaceChildren(labeled('Поле', field))
    selectField()
  }
  entity.onchange()
  dialog(ctx, 'Правка поля · ' + pack.id, stack(
    hint('Сохранится только выбранное поле. Проверьте итог в источниках — значение из кампании имеет приоритет.'),
    pair(labeled('Объект', entity), fields), contents),
  () => submit(entity.value, field.value, editor.read()))
}

export function overrideDialog(ctx, entry, value, submit) {
  const caption = 'Поправка кампании'
  const note = address(entry.path) + '. Эта поправка действует поверх всех пакетов проекта.'
  const type = { number: 'Number', string: 'String', boolean: 'Boolean' }[typeof value]
  if (!type) return jsonDialog(ctx, caption, value, submit, note)
  const editor = scalar(type, value)
  dialog(ctx, caption, stack(hint(note), editor.node), () => submit(editor.read()), { focus: editor.control })
}

export function textReportDialog(ctx, text) {
  const body = area(text, 21)
  body.readOnly = true
  body.setAttribute('aria-label', 'Текст отчёта')
  const copy = command('select-text', 'Выделить текст', 'copy', () => { body.focus(); body.select() })
  dialog(ctx, 'Отчёт по пакетам', stack(hint('Внутренний отчёт для автора. Может содержать скрытые правила и данные кампании.'),
    body, row(copy, hint('Для копирования нажмите Ctrl + C.'))), null, { cls: 'mk-wide', focus: body })
}

export function reportActions(ctx, answer, text) {
  const frame = box('mk-pack-file')
  let file = answer.file
  let working = false
  let error = ''
  const bridge = typeof ctx.api.packReport === 'function'
  async function run(action) {
    if (working) return
    working = true
    error = ''
    draw()
    try {
      if (action === 'text' && !(bridge && file?.id)) {
        textReportDialog(ctx, text())
        return
      }
      const result = await ctx.api.packReport(action === 'text' ? 'read' : action, file.id)
      if (!frame.isConnected) return
      if (action === 'text' || action === 'open' && typeof result?.text === 'string') {
        check(typeof result?.text === 'string', 'Не удалось прочитать отчёт.')
        textReportDialog(ctx, result.text)
      } else if (action === 'retry') {
        check(result?.id, 'Не удалось повторить запись отчёта.')
        file = answer.file = result
      } else check(result?.opened, 'Не удалось открыть файл отчёта.')
    } catch (e) {
      error = e.message || 'Ошибка при чтении отчёта.'
      if (action === 'text' && frame.isConnected) textReportDialog(ctx, text())
    } finally { working = false; draw() }
  }
  function draw() {
    const stored = bridge && file?.id
    const open = stored && file.written &&
      command('report-open', 'Открыть отчёт', 'open', () => run('open'))
    const retry = stored && !file.written &&
      command('report-retry', 'Повторить запись', 'redo', () => run('retry'))
    const read = command('report-text', 'Просмотреть текст', 'file', () => run('text'))
    for (const b of [read, open, retry]) if (b) b.disabled = working
    const message = error || (file && !file.written && (file.error || 'Файл отчёта не записан.'))
    frame.replaceChildren(stack(row(read, open, retry), message && box('mk-alert', message)))
  }
  draw()
  return frame
}
