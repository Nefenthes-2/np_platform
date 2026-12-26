import { check, entries, fieldsOf, get, list, numeric, own, readJSON, record, referenceType, typedValue } from './model.js'
import {
  area, box, button, dialog, el, hint, input, labeled, markError, mini, pair, parsePosition,
  pretty, row, select, span, spacer, stack, toggle,
} from './ui.js'

export const visibilityOptions = [['public', 'Всем'], ['owner', 'Владельцу персонажа'], ['gm', 'Только ГМу']]

export function valueControl(source, type, value) {
  const name = String(type).replace(/\?$/, '')
  const optional = name !== type
  const none = toggle('Пусто', value === null || optional && value === undefined)
  const variants = get(source.rules.enums, name)
  let control
  if (name === 'Boolean') control = select([['true', 'Да'], ['false', 'Нет']], String(value ?? false))
  else if (Array.isArray(variants)) control = select(variants, value)
  else if (name === 'Number') control = input(value, '0', 'number')
  else if (name === 'String') {
    control = area(value ?? '', 2)
    control.className = ''
  } else control = area(pretty(value ?? (name.startsWith('List<') || name.startsWith('Set<') ? [] : {})), 5)
  none.control.onchange = () => { control.disabled = none.value }
  if (optional) none.control.onchange()
  return {
    node: stack(control, optional && none.node), control,
    read: () => optional && none.value ? null : variants ? control.value : typedValue(name, control.value),
  }
}

function operand(options, label) {
  const choose = select([['', 'Число'], ...options])
  const value = input('1', '', 'number')
  value.setAttribute('aria-label', label + ' · число')
  choose.onchange = () => { value.hidden = !!choose.value }
  return {
    node: stack(labeled(label, choose), value),
    read: () => choose.value || String(numeric(value.value)),
  }
}

function arithmetic(ctx, fields, insert) {
  const numbers = entries(fields).filter(([, f]) => f.type === 'Number')
    .map(([key]) => ['self.' + key, key])
  const left = operand(numbers, 'Слева')
  const right = operand(numbers, 'Справа')
  const op = select([['+', 'Плюс'], ['-', 'Минус'], ['*', 'Умножить'], ['/', 'Разделить'],
    ['==', 'Равно'], ['>', 'Больше'], ['<', 'Меньше'], ['>=', 'Не меньше'], ['<=', 'Не больше']])
  dialog(ctx, 'Собрать формулу', row(left.node, labeled('Операция', op), right.node),
    () => insert(left.read() + ' ' + op.value + ' ' + right.read()), { ok: 'Вставить' })
}

// Parse syntax through the bridge. Source stays text unless the author explicitly
// selects the tree representation. Object-valued rules are preserved verbatim.
export function expression(ctx, caption, value, category, fields, options = {}) {
  const isEffect = category === 'effect'
  let treeMode = isEffect ? list(value).some(v => typeof v !== 'string' || /[\r\n]/.test(v)) :
    record(value) || Array.isArray(value) || value === null
  const sourceText = isEffect && !treeMode ? list(value).join('\n') :
    treeMode ? pretty(value) : String(value ?? '')
  const control = area(sourceText, isEffect ? 4 : treeMode ? 5 : 2)
  control.placeholder = options.placeholder || ''
  const note = el('div', 'mk-hint')
  const output = el('pre', 'mk-tree')
  const details = el('details', 'mk-details', el('summary', '', 'Структура выражения'), output)
  const read = () => {
    const text = control.value
    if (text === sourceText && !treeMode && value !== undefined) return value
    if (!text.trim()) return isEffect ? [] : undefined
    if (treeMode) return readJSON(text)
    if (isEffect) return text.split(/\r?\n/).filter(s => s.trim())
    if (options.numeric && /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(text.trim())) return numeric(text)
    return text
  }
  let sequence = 0, timer
  function report(error) {
    const pos = parsePosition(error)
    const index = /\[(\d+)\]/.exec(error.message)?.[1] ?? 0
    const text = control.value
    let at = pos
    if (pos >= 0 && isEffect && !treeMode) {
      const starts = [...text.matchAll(/^.*\S.*$/gm)]
      at += starts[index]?.index ?? 0
    }
    const before = text.slice(Math.max(0, at - 24), at)
    const after = text.slice(at + 1, at + 25)
    control.setAttribute('aria-invalid', 'true')
    note.className = 'mk-alert'
    note.replaceChildren(error.message, at >= 0 ? box('mk-fragment', before, el('mark', '', text[at] || '…'), after) : '')
    note.append(mini('Перейти к ошибке', 'right', () => markError(control, { position: at })))
    output.textContent = ''
  }
  const parse = async () => {
    const token = ++sequence
    try {
      const raw = read()
      if (raw === undefined || !control.value.trim()) {
        note.textContent = options.blank || ''
        output.textContent = ''
        return
      }
      const result = await ctx.api.parse(category, raw)
      if (token !== sequence) return
      output.textContent = pretty(result.tree)
      note.textContent = treeMode ? 'Дерево NP Script · JSON' : 'Синтаксис проверен'
      note.className = 'mk-hint mk-ok'
      return result
    } catch (e) { if (token === sequence) report(e) }
  }
  function changed() {
    ++sequence
    clearTimeout(timer)
    control.removeAttribute('aria-invalid')
    note.className = 'mk-hint'
    note.textContent = ''
    timer = setTimeout(() => { if (control.isConnected) parse() }, 200)
    options.onChange?.()
  }
  const write = raw => {
    treeMode = typeof raw !== 'string'
    control.value = treeMode ? pretty(raw) : raw
    control.rows = treeMode ? 6 : isEffect ? 4 : 2
    mode.textContent = treeMode ? 'JSON' : 'NP Script'
    changed()
    control.focus()
  }
  const mode = span('mk-badge', treeMode ? 'JSON' : 'NP Script')
  const convert = button('В дерево', 'code', async () => {
    const result = await parse()
    if (!result) return
    if (typeof result.tree === 'string') {
      note.textContent = 'Для текстового литерала сохраните кавычки в исходной формуле.'
      return
    }
    write(result.tree)
  }, 'mk-subtle', 'Заменить исходную запись редактируемым деревом')
  const asText = button('В текст', 'edit', async () => {
    try {
      check(ctx.api.format, 'Форматирование недоступно в этой оболочке.')
      const before = control.value
      const source = await ctx.api.format({ category, tree: read() })
      if (before !== control.value) return
      if (isEffect) {
        check(source.every(s => typeof s === 'string' && !/[\r\n]/.test(s)),
          'Для вложенных команд сохраните JSON.')
        write(source.join('\n'))
      } else write(source)
    } catch (e) { report(e) }
  }, 'mk-subtle')
  const tools = row(mode, spacer(), fields && !isEffect &&
    button('Конструктор', 'formula', () => arithmetic(ctx, fields, write), 'mk-subtle'), convert, asText)
  const sync = () => {
    convert.hidden = treeMode
    asText.hidden = !treeMode
  }
  const observer = () => { sync(); changed() }
  control.oninput = observer
  sync()
  // Mode can be changed through the constructor or conversion.
  const node = stack(labeled(caption, control), tools, note, details)
  const update = () => { sync(); if (control.isConnected) parse() }
  node.addEventListener('focusin', sync)
  queueMicrotask(update)
  return {
    node, control, read, report,
    append(command) {
      if (treeMode) {
        const commands = read()
        check(Array.isArray(commands), 'Нужен массив команд.')
        write([...commands, command])
      } else write([control.value, command].filter(Boolean).join('\n'))
    },
  }
}

let listId = 0
export function dictionary(title, initial, keyLabel, valueLabel, suggestions, costs = false) {
  const container = stack()
  const rows = new Set()
  function add(key = '', value = '') {
    const name = input(key, keyLabel)
    name.setAttribute('aria-label', keyLabel)
    const raw = typeof value === 'object'
    const text = raw ? area(pretty(value), 3) : input(value, valueLabel)
    text.setAttribute('aria-label', valueLabel)
    const options = el('datalist')
    options.id = 'mk-choice-' + (++listId)
    for (const v of suggestions) options.append(new Option(v, v))
    const target = costs ? name : text
    target.setAttribute('list', options.id)
    const entry = { name, text, value, raw }
    const node = row(name, text, options, mini('Убрать строку', 'close', () => {
      rows.delete(entry)
      node.remove()
    }))
    rows.add(entry)
    container.append(node)
    return name
  }
  for (const [k, v] of entries(initial)) add(k, v)
  const read = () => {
    const result = {}
    for (const { name, text, raw, value } of rows) {
      const key = name.value.trim(), data = text.value.trim()
      if (!key && !data) continue
      check(key && data && key !== '__proto__', 'Заполните обе колонки · ' + title)
      check(!own(result, key), 'Повтор имени «' + key + '».')
      if (raw) result[key] = readJSON(data)
      else if (text.value === String(value)) result[key] = value
      else if (costs && (value === '' || typeof value === 'number') && /^-?\d+(\.\d+)?$/.test(data))
        result[key] = numeric(data)
      else result[key] = text.value
    }
    return result
  }
  const append = button('Добавить', 'plus', () => add().focus(), 'mk-subtle')
  append.setAttribute('aria-label', 'Добавить · ' + title)
  return {
    node: stack(row(el('strong', '', title), spacer(), append), container), read,
    find: key => [...rows].find(r => r.name.value.trim() === key)?.text,
  }
}

export function effectBuilder(ctx, effects, fields, params, grantedBy) {
  const targets = [], operands = []
  function addFields(prefix, defs) {
    for (const [key, field] of entries(defs)) {
      const path = prefix + '.' + key
      if (field.writable) targets.push(path)
      operands.push(path)
    }
  }
  addFields('self', fields)
  if (grantedBy) addFields('source', grantedBy)
  for (const [name, type] of entries(params)) {
    operands.push(name)
    addFields(name, fieldsOf(ctx.source, ctx.inspection, referenceType(type)))
  }
  const target = select(targets)
  const op = select([['=', 'Установить'], ['+=', 'Прибавить'], ['-=', 'Вычесть'], ['*=', 'Умножить']])
  const value = select([['', 'Число или формула'], ...operands])
  const raw = input('1')
  raw.setAttribute('aria-label', 'Число или формула')
  value.onchange = () => { raw.hidden = !!value.value }
  dialog(ctx, 'Изменить значение', stack(pair(labeled('Поле', target), labeled('Действие', op)),
    labeled('Взять значение', value), raw, !targets.length && hint('Сначала создайте изменяемые поля или выберите тип цели.')),
  () => {
    const v = value.value || raw.value.trim()
    check(target.value && v, 'Выберите поле и значение.')
    effects.append(target.value + ' ' + op.value + ' ' + v)
  }, { ok: 'Добавить команду' })
}
