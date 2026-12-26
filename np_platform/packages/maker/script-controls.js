import { check, copy, entries, fieldsOf, get, numeric, own, readJSON, record, referenceType, typedValue } from './model.js'
import { fieldChoices } from './scope-fields.js'
import { structuredValue } from './structured-value.js'
import { authorText } from './structured-model.js'
import {
  area, box, button, dialog, el, hint, input, labeled, markError, mini, pair, parsePosition,
  pretty, row, select, span, spacer, stack, toggle,
} from './ui.js'

export const visibilityOptions = [['public', 'Всем'], ['owner', 'Владельцу персонажа'], ['gm', 'Только ГМу']]

export function valueControl(source, type, value) {
  return structuredValue(source, type, value, scalarControl) || scalarControl(source, type, value)
}

// Composite values own a group of inputs. Moving a single child into a label
// would detach part of a structure and lose its input handlers.
export function valueField(caption, editor) {
  if (editor.structured) {
    editor.control.setAttribute('aria-label', caption)
    return stack(el('strong', '', caption), editor.node)
  }
  const label = labeled(caption, editor.control)
  return stack(label, ...editor.node.children)
}

function scalarControl(source, type, value) {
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
    read: () => optional && none.value ? null : variants ? control.value :
      name === 'String' ? authorText(value, control.value) : typedValue(name, control.value),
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

// Read the current controls at click time. Parameters and grant owners can
// change while the author is editing the enclosing form.
function visualButton(ctx, label, title, category, scope, read, write, fail) {
  const effect = category === 'effect'
  const b = button(label, effect ? 'edit' : 'formula', async () => {
    if (b.disabled) return
    b.disabled = true
    try {
      const options = { ...scope(), category, title, value: copy(read()), allowRoll: effect, onApply: write }
      const open = effect ? (await import('./effect-dialog.js')).openEffects :
        (await import('./formula-dialog.js')).openFormula
      if (b.isConnected) await open(ctx, options)
    } catch (error) { fail(error) }
    finally { b.disabled = false }
  }, label ? '' : 'mk-mini', title)
  b.dataset.visual = category
  return b
}

// Keep the exact author value when an unrelated part of the rule is edited.
// This matters for quoted strings, multi-line commands and mixed trees.
export function expression(ctx, caption, value, category, fields, options = {}) {
  const isEffect = category === 'effect'
  const asTree = raw => isEffect ? !Array.isArray(raw) || raw.some(v => typeof v !== 'string' || /[\r\n]/.test(v)) :
    record(raw) || Array.isArray(raw) || raw === null
  const show = raw => treeMode ? pretty(raw) : isEffect && Array.isArray(raw) ? raw.join('\n') : String(raw ?? '')
  let treeMode = asTree(value)
  const control = area(show(value), isEffect ? 4 : treeMode ? 5 : 2)
  let saved = value, sourceText = control.value
  control.placeholder = options.placeholder || ''
  const note = el('div', 'mk-hint')
  const output = el('pre', 'mk-tree')
  const details = el('details', 'mk-details', el('summary', '', 'Структура выражения'), output)
  const read = () => {
    const text = control.value
    if (text === sourceText && saved !== undefined) return copy(saved)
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
  const write = (raw, forceTree = false) => {
    treeMode = forceTree || (isEffect && typeof raw === 'string' ? false : asTree(raw))
    control.value = show(raw)
    saved = isEffect && typeof raw === 'string' ? undefined : copy(raw)
    sourceText = control.value
    control.rows = treeMode ? 6 : isEffect ? 4 : 2
    mode.textContent = treeMode ? 'JSON' : 'NP Script'
    sync()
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
    write(result.tree, true)
  }, 'mk-subtle', 'Заменить исходную запись редактируемым деревом')
  const asText = button('В текст', 'edit', async () => {
    try {
      check(ctx.api.format, 'Форматирование недоступно в этой оболочке.')
      const before = control.value
      const raw = read()
      const source = await ctx.api.format(raw?.category === category ? raw : { category, tree: raw })
      if (before !== control.value) return
      if (isEffect) {
        check(source.every(s => typeof s === 'string' && !/[\r\n]/.test(s)),
          'Для вложенных команд сохраните JSON.')
        write(source.join('\n'))
      } else write(source)
    } catch (e) { report(e) }
  }, 'mk-subtle')
  const scope = options.scope || (() => ({ fields }))
  const edit = visualButton(ctx, isEffect ? 'Изменить шаги' : category === 'predicate' ? 'Собрать условие' : 'Редактор формулы',
    caption, category, scope, read, write, report)
  const quick = fields && !isEffect && button('Конструктор', 'formula', () => {
    try { arithmetic(ctx, scope().fields, write) } catch (e) { report(e) }
  }, 'mk-subtle', 'Быстрая операция с двумя числами')
  const tools = row(edit, quick, spacer(), mode, convert, asText)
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
        const raw = read()
        const wrapped = raw?.category === 'effect'
        const commands = wrapped ? raw.tree : raw
        check(Array.isArray(commands), 'Нужен массив команд.')
        if (wrapped) {
          const before = control.value
          return ctx.api.parse('effect', [command]).then(({ tree }) => {
            if (control.isConnected && before === control.value) write({ ...raw, tree: [...commands, ...tree] })
          })
        }
        write([...commands, command])
      } else write([...read(), command])
    },
  }
}

// A numeric limit or cost can be a number, a formula or a source tree. Use
// one compact field for all three and retain the original value on a round trip.
export function numberRule(ctx, label, value, placeholder, scope, onChange) {
  const text = v => typeof v === 'object' ? JSON.stringify(v) : String(v ?? '')
  const control = input(text(value), placeholder)
  control.setAttribute('aria-label', label)
  let saved = value, original = control.value
  const error = box('mk-alert')
  function read() {
    if (control.value === original && saved !== '') return copy(saved)
    const raw = control.value.trim()
    if (!raw) return undefined
    if (/^[\[{]/.test(raw)) return readJSON(raw)
    return /^-?\d+(\.\d+)?$/.test(raw) ? numeric(raw) : control.value
  }
  control.oninput = () => { error.textContent = ''; onChange?.() }
  const edit = visualButton(ctx, '', 'Формула · ' + label, 'expression',
    () => ({ ...scope(), expected: 'Number' }), read, next => {
      saved = copy(next)
      control.value = text(next)
      original = control.value
      control.oninput()
    }, e => { error.textContent = e.message })
  return { control, edit, error, read }
}

let listId = 0
export function dictionary(title, initial, keyLabel, valueLabel, suggestions, costOptions) {
  const costs = !!costOptions
  const container = stack()
  const rows = new Set()
  function add(key = '', value = '') {
    const name = input(key, keyLabel)
    name.setAttribute('aria-label', keyLabel)
    const amount = costs && numberRule(costOptions.ctx, valueLabel, value, valueLabel, costOptions.scope)
    const text = costs ? amount.control : input(value, valueLabel)
    text.setAttribute('aria-label', valueLabel)
    const options = el('datalist')
    options.id = 'mk-choice-' + (++listId)
    for (const v of suggestions) options.append(Array.isArray(v) ? new Option(v[1], v[0]) : new Option(v, v))
    const target = costs ? name : text
    target.setAttribute('list', options.id)
    if (costs) name.addEventListener('focus', () => {
      try {
        const fields = fieldChoices(costOptions.ctx, costOptions.scope())
        const choices = fields.filter(f => f.writable && f.type === 'Number' && f.path.includes('.'))
        amount.error.textContent = ''
        options.replaceChildren(...choices.map(f => new Option(f.label,
          /^self\.[^.]+$/.test(f.path) ? f.path.slice(5) : f.path)))
      } catch (e) { amount.error.textContent = e.message }
    })
    const entry = { name, text, amount }
    const node = stack(row(name, text, options, amount?.edit, mini('Убрать строку', 'close', () => {
      rows.delete(entry)
      node.remove()
    })), amount?.error)
    rows.add(entry)
    container.append(node)
    return name
  }
  for (const [k, v] of entries(initial)) add(k, v)
  const read = () => {
    const result = {}
    for (const { name, text, amount } of rows) {
      const key = name.value.trim(), data = text.value.trim()
      if (!key && !data) continue
      check(key && data && key !== '__proto__', 'Заполните обе колонки · ' + title)
      check(!own(result, key), 'Повтор имени «' + key + '».')
      result[key] = costs ? amount.read() : text.value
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
    if (!/^(?:Set|List|Map)</.test(type))
      addFields(name, fieldsOf(ctx.source, ctx.inspection, referenceType(type)))
  }
  const target = select(targets)
  const op = select([['=', 'Установить'], ['+=', 'Прибавить'], ['-=', 'Вычесть'], ['*=', 'Умножить']])
  const value = select([['', 'Число или формула'], ...operands])
  const raw = input('1')
  raw.setAttribute('aria-label', 'Число или формула')
  value.onchange = () => { raw.hidden = !!value.value }
  dialog(ctx, 'Изменить значение', stack(pair(labeled('Поле', target), labeled('Действие', op)),
    entries(params).some(([, type]) => /^(?:Set|List)</.test(type)) &&
      hint('Для изменения отдельных целей откройте «Изменить шаги» → «Для каждого».'),
    labeled('Взять значение', value), raw, !targets.length && hint('Сначала создайте изменяемые поля или выберите тип цели.')),
  async () => {
    const v = value.value || raw.value.trim()
    check(target.value && v, 'Выберите поле и значение.')
    await effects.append(target.value + ' ' + op.value + ' ' + v)
  }, { ok: 'Добавить команду' })
}
