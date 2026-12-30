import { ancestry, check, get, own, referenceType } from './model.js'
import { area, box, button, el, hint, input, select, span } from './ui.js'
import { variable } from './effect-model.js'
import { typeLabel } from './formula-tree.js'

export const bare = type => type?.replace(/\?$/, '')
export const collection = type => /^(?:Set|List)</.test(type)
export const element = type => bare(type)?.slice(type.indexOf('<') + 1, -1)

export function scopeFor(ctx, options, choices) {
  const { source } = ctx
  const paths = new Map(choices.map(choice => [choice.path, choice]))
  function add(path, type, label) {
    if (!paths.has(path)) paths.set(path, { path, type, label, relation: true, group: 'Участники и параметры' })
  }
  if (options.selfType !== '' || options.fields) add('self', options.selfType, 'Исполнитель')
  if (options.grantedBy) add('source', options.sourceType, 'Источник действия')
  // A local named source can be a number in an ordinary action. Only a
  // typed entity or a single relation can receive a status or an event.
  const isEntity = f => !collection(f.type) && !f.type?.startsWith('Map<') &&
    (!!f.entityType || f.relation === true || own(source.rules.types, referenceType(f.type)))
  function accepts(expected, f) {
    if (!expected || expected === 'Any' || f.type === 'Any') return true
    if (f.type?.endsWith('?') && !expected.endsWith('?')) return false
    if (bare(f.type) === bare(expected)) return true
    if (own(source.rules.enums, bare(expected)) && bare(f.type) === 'String') return true
    if (!isEntity(f) || collection(expected)) return false
    return ancestry(source, referenceType(f.type)).includes(referenceType(expected))
  }
  const all = [...paths.values()]
  return {
    ctx, options, paths, all, accepts,
    actors: all.filter(isEntity),
    targets: all.filter(f => f.writable && f.path.includes('.')),
  }
}

export function pathHint(scope, path, actor = false) {
  const field = scope.paths.get(path)
  const checks = [...(field?.guards ?? [])]
  if (actor && field?.nullable) checks.push(path)
  return checks.length ? 'Проверьте в условии · ' + checks.map(p => p + ' != null').join(' && ') : ''
}

export function tagged(control, key) {
  control.dataset.effect = key
  return control
}

export function pathSelect(items, initial, placeholder = 'Выберите…') {
  const field = select([['', items.length ? placeholder : 'Нет подходящих вариантов']])
  const groups = new Map()
  for (const item of items) {
    const group = item.group || 'Поля'
    if (!groups.has(group)) {
      const node = el('optgroup')
      node.label = group
      field.append(node)
      groups.set(group, node)
    }
    const label = item.label && item.label !== item.path ? item.label + ' · ' + item.path : item.path
    groups.get(group).append(new Option(label, item.path))
  }
  if (initial && !items.some(f => f.path === initial))
    field.add(new Option('Из исходника · ' + initial, initial))
  field.value = initial || ''
  const update = () => { field.dataset.npHint = field.selectedOptions[0]?.textContent || '' }
  field.addEventListener('change', update)
  update()
  return field
}

function initialMode(tree) {
  if (tree === undefined) return
  if (tree === null) return 'null'
  if (variable(tree)) return 'field'
  return { string: 'text', number: 'number', boolean: 'boolean' }[typeof tree] || 'formula'
}

export function effectValue(scope, {
  label = 'Значение', expected, tree, optional, category = 'expression', collectionsOnly = false, original, preferred,
} = {}) {
  const { ctx, options, all, accepts } = scope
  const type = bare(expected), any = !collectionsOnly && (!type || type === 'Any')
  const variants = get(ctx.source.rules.enums, type)
  const initial = initialMode(tree)
  const available = all.filter(f => collectionsOnly ? collection(f.type) || f.type === 'Any' : accepts(expected, f))
  const choices = [
    optional && ['none', optional],
    (any || type === 'Number' || initial === 'number') && ['number', 'Число'],
    (any || type === 'String' || initial === 'text') && ['text', 'Текст'],
    (any || type === 'Boolean' || initial === 'boolean') && ['boolean', 'Да или нет'],
    Array.isArray(variants) && ['enum', 'Из списка'],
    (available.length || initial === 'field') && ['field', 'Поле или объект'],
    (expected?.endsWith('?') || initial === 'null') && ['null', 'Пусто'],
    ['formula', 'Формула'],
  ].filter(Boolean)
  const mode = tagged(select(choices, initial || preferred || (category === 'predicate' ? 'formula' : choices[0][0])), 'mode')
  mode.setAttribute('aria-label', label + ' · способ')
  const slot = box('mk-effect-input'), guard = hint('')
  const error = box('mk-alert')
  error.setAttribute('role', 'alert')
  const formula = tagged(button('Формула', 'formula', editFormula, 'mk-subtle'), 'formula')
  formula.setAttribute('aria-label', label + ' · открыть конструктор формулы')
  const node = box('mk-effect-value',
    box('mk-effect-controls', el('strong', '', label), expected && span('mk-muted', expected), mode, formula), slot, guard, error)
  // Controls are cached so changing the input method and returning doesn't
  // discard a half-written number, text or expression.
  const inputs = new Map()
  let custom = initial === 'formula' ? original ?? tree : undefined
  function control(kind) {
    if (kind === 'field') {
      const field = pathSelect(available, variable(tree), collectionsOnly ? 'Выберите список или множество…' : undefined)
      field.onchange = () => {
        const type = scope.paths.get(field.value)?.type
        const detail = collectionsOnly && collection(type) && 'Тип элемента · ' + typeLabel(element(type))
        guard.textContent = [detail, pathHint(scope, field.value)].filter(Boolean).join('. ')
      }
      return field
    }
    if (kind === 'number') return input(initial === 'number' ? tree : 1, '', 'number')
    if (kind === 'boolean') return select([['true', 'Да'], ['false', 'Нет']], String(tree ?? true))
    if (kind === 'enum') return select(variants, tree)
    if (kind === 'text') {
      const field = area(initial === 'text' ? tree : '', 2)
      field.className = ''
      field.placeholder = 'Текст без кавычек'
      return field
    }
    const field = area('', 2)
    field.placeholder = category === 'predicate' ? 'Условие NP Script или конструктор формулы' : 'Откройте конструктор «Формула» или введите выражение'
    field.oninput = () => { custom = undefined }
    return field
  }
  async function showFormula(value) {
    const field = inputs.get('formula')
    field.value = ''
    custom = value
    if (typeof value === 'string') field.value = value
    else if (value !== undefined) {
      try {
        const text = await ctx.api.format({ category, tree: value })
        if (custom === value) field.value = text
      } catch {
        if (custom === value) field.placeholder = 'Исходное дерево сохранено. Откройте конструктор формулы.'
      }
    }
  }
  function render() {
    const kind = mode.value
    error.textContent = ''
    guard.textContent = ''
    if (kind === 'none' || kind === 'null') return slot.replaceChildren()
    if (!inputs.has(kind)) {
      const field = tagged(control(kind), 'value')
      field.setAttribute('aria-label', label)
      inputs.set(kind, field)
      if (kind === 'formula') showFormula(custom)
    }
    slot.replaceChildren(inputs.get(kind))
    if (kind === 'field') inputs.get(kind).onchange()
  }
  mode.onchange = render
  render()

  async function source(allowBlank = false) {
    const kind = mode.value, field = inputs.get(kind)
    if (kind === 'none') return undefined
    if (kind === 'null') return null
    if (kind === 'boolean') return field.value === 'true'
    if (kind === 'number') {
      if (allowBlank && !field.value) return undefined
      check(Number.isFinite(field.valueAsNumber), label + ' · введите число.')
      return field.valueAsNumber
    }
    // Text is a literal. The official formatter escapes quotes and slashes.
    if (kind === 'text' || kind === 'enum')
      return ctx.api.format({ category: 'expression', tree: field.value })
    if (kind === 'formula' && custom !== undefined) return custom
    if (allowBlank && !field.value.trim()) return undefined
    check(field.value.trim(), label + (kind === 'field' ? ' · выберите поле или объект.' : ' · укажите формулу.'))
    return field.value
  }
  async function read() {
    try {
      const raw = await source()
      if (raw === undefined) return { source: raw, tree: undefined }
      const parsed = await ctx.api.parse(category, raw)
      return { source: raw, tree: parsed.tree }
    } catch (e) {
      inputs.get(mode.value)?.focus()
      throw e
    }
  }
  async function editFormula() {
    formula.disabled = true
    try {
      const value = await source(true)
      const { openFormula } = await import('./formula-dialog.js')
      if (!node.isConnected) return
      await openFormula(ctx, { ...options, value, category, expected, title: label, onApply(next) {
        if (!node.isConnected) return
        mode.value = 'formula'
        render()
        showFormula(next)
        node.dispatchEvent(new Event('input', { bubbles: true }))
      } })
    } catch (e) { error.textContent = e.message }
    finally { formula.disabled = false }
  }
  return { node, read }
}
