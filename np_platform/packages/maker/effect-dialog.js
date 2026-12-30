import { entries, names, own } from './model.js'
import { box, button, dialog, el, hint, icon, mini, pretty, row, select, span, stack } from './ui.js'
import { effectHistory, effectSources, operations, readEffects, variable } from './effect-model.js'
import { collection, scopeFor, tagged } from './effect-input.js'
import { commandForm } from './effect-forms.js'
import { typeLabel } from './formula-tree.js'

function describeValue(tree) {
  if (variable(tree)) return variable(tree)
  if (tree === null) return 'Пусто'
  if (typeof tree === 'boolean') return tree ? 'Да' : 'Нет'
  if (typeof tree === 'string') return '«' + tree + '»'
  if (typeof tree === 'number') return String(tree)
  return Array.isArray(tree) ? 'Коллекция' : 'Формула'
}

function summary(scope, entry) {
  const { op, args, source, tree } = entry
  if (op === 'opaque') {
    const title = own(source, 'let') ? 'Локальные значения · let'
      : own(source, 'for_each') ? 'Цикл · for_each' : 'Исходная команда'
    const text = entry.error || (typeof source === 'string' ? source :
      'Сохраняется целиком · ' + (Array.isArray(source?.do) ? 'команд внутри ' + source.do.length : names(source).join(', ')))
    return { title, text, kind: op }
  }
  if (op === 'let') {
    const bindings = entries(tree.let).map(([name, value]) => {
      const raw = source.let[name]
      return name + ' = ' + (typeof raw === 'string' && !scope.options.value?.category ? raw : describeValue(value))
    })
    return { title: operations.let + ' · команд внутри ' + source.do.length, kind: op,
      text: bindings.join('  ·  ') || 'Нет локальных значений' }
  }
  if (op === 'for_each') {
    const from = typeof source.for_each === 'string' ? source.for_each : describeValue(tree.for_each)
    return { title: operations.for_each + ' · ' + source.as + ' из ' + from, kind: op,
      text: 'Команд на элемент · ' + source.do.length }
  }
  if (op === 'if') {
    const condition = typeof source.if === 'string' ? source.if : describeValue(tree.if)
    return { title: 'Если ' + condition, kind: op,
      text: 'Тогда · ' + source.then.length + '     Иначе · ' + (source.else?.length || 0) }
  }
  const path = variable(args[0]), field = scope.paths.get(path)
  const kind = op === 'set' && field?.relation && !collection(field.type) ? 'link' : op
  const label = op === 'log' ? '' : field?.label || path
  const title = operations[kind] + (label ? ' · ' + label : '')
  const text = typeof source === 'string' ? source : args.map(describeValue).join(' · ')
  return { title, text, kind }
}

function inspectCommand(ctx, entry) {
  const text = typeof entry.source === 'string' ? entry.source : pretty(entry.source)
  dialog(ctx, 'Исходный фрагмент NP Script', stack(
    hint('Этот фрагмент можно перемещать целиком. Для правки откройте исходник правила.'),
    entry.error && box('mk-alert', entry.error), el('pre', 'mk-tree mk-effect-source', text)),
  null, { cls: 'mk-wide mk-effects' })
}

function editCommand(scope, kind, before, accept) {
  const form = commandForm(scope, kind, before, openEffects)
  const modal = dialog(scope.ctx, operations[kind], form.node, async () => {
    const next = await form.read()
    if (!modal.open) return false
    // The parent list must no longer be inert when it focuses the edited row.
    modal.close()
    accept(next)
  }, { cls: 'mk-wide mk-effect-editor', focus: form.focus, ok: before ? 'Сохранить команду' : 'Добавить команду' })
  modal.dataset.effectEditor = kind
  tagged(modal.querySelector('[type=submit]'), 'save')
}

// Each invocation owns a draft, including invocations for then/else blocks.
// Applying a child edits its parent draft. Closing the parent discards both.
export function openEffects(ctx, options) {
  let scope, history
  const kind = tagged(select(entries(operations)), 'kind')
  kind.setAttribute('aria-label', 'Новая команда')
  const add = tagged(button('Добавить', 'plus', () => edit(history.items.length), 'mk-primary'), 'add')
  const undo = tagged(mini('Отменить правку (Ctrl + Z)', 'undo', () => restore(false)), 'undo')
  const redo = tagged(mini('Повторить правку (Ctrl + Y)', 'redo', () => restore(true)), 'redo')
  const count = span('mk-muted')
  const ready = hint('Читаю команды…')
  ready.setAttribute('role', 'status')
  const list = el('ol', 'mk-effect-list')
  const tools = box('mk-effect-tools', kind, add, undo, redo)
  const params = entries(options.params).map(([name, type]) => name + ' (' + typeLabel(type) + ')').join('     ')
  const context = params && hint('Доступные имена · ' + params)
  if (context) {
    context.classList.add('mk-effect-params')
    context.dataset.effect = 'params'
    context.dataset.npHint = params
  }
  const body = stack(tools, context, ready, list)
  const modal = dialog(ctx, options.title || 'Последствия', body, () => {
    if (!history || !modal.open) return false
    options.onApply(effectSources(history.items, options.value))
  }, { cls: 'mk-wide mk-effects', ok: 'Применить', extra: count })
  modal.dataset.effect = 'list'
  const apply = tagged(modal.querySelector('[type=submit]'), 'apply')
  apply.disabled = kind.disabled = add.disabled = undo.disabled = redo.disabled = true

  function edit(index) {
    const before = history.items[index]
    if (before?.op === 'opaque') return inspectCommand(ctx, before)
    const op = before ? summary(scope, before).kind : kind.value
    editCommand(scope, op, before, next => {
      if (!modal.open) return
      history.put(index, next)
      render(index)
    })
  }
  function restore(forward) {
    if (forward ? !history.canRedo : !history.canUndo) return
    const active = document.activeElement
    const row = active.closest('[data-effect-row]')
    const index = row ? Number(row.dataset.effectRow) : undefined
    const selected = history.items[index]
    if (forward) history.redo()
    else history.undo()
    // The snapshots share unchanged entries. Follow the selected command through a move.
    const position = selected && history.items.indexOf(selected)
    render(position === -1 ? Math.min(index, history.items.length - 1) : position, active.dataset.effect)
    // A just-disabled undo/redo button may stay active until the click returns.
    if (active.disabled || !modal.contains(document.activeElement)) (forward ? undo : redo).focus()
  }
  function move(index, delta, action = delta < 0 ? 'up' : 'down') {
    const to = index + delta
    if (to < 0 || to >= history.items.length) return
    history.move(index, delta)
    render(to, action)
  }
  function card(entry, index) {
    const { title, text, kind } = summary(scope, entry)
    const opaque = kind === 'opaque'
    const prefix = 'Команда ' + (index + 1)
    const open = tagged(button('', '', () => edit(index), 'mk-subtle mk-effect-open',
      (opaque ? 'Просмотреть' : 'Изменить') + ' · ' + title), opaque ? 'inspect' : 'edit')
    open.append(box('mk-effect-caption', el('strong', '', title), span('mk-muted', text)),
      icon(opaque ? 'code' : 'edit', 16))
    const up = tagged(mini(prefix + ' · выше (Alt + ↑)', 'up', () => move(index, -1)), 'up')
    const down = tagged(mini(prefix + ' · ниже (Alt + ↓)', 'down', () => move(index, 1)), 'down')
    up.disabled = index === 0
    down.disabled = index === history.items.length - 1
    const remove = tagged(mini(prefix + ' · удалить', 'trash', () => {
      history.remove(index)
      render(Math.min(index, history.items.length - 1))
      ready.textContent = 'Команда удалена. Вернуть её можно клавишами Ctrl + Z.'
    }), 'delete')
    const item = el('li', 'mk-effect-row', span('mk-effect-index', index + 1), open, row(up, down, remove))
    item.dataset.effectRow = index
    item.dataset.effectKind = kind
    item.onkeydown = event => {
      if (!event.altKey || !['ArrowUp', 'ArrowDown'].includes(event.key)) return
      event.preventDefault()
      move(index, event.key === 'ArrowUp' ? -1 : 1, event.target.dataset.effect)
    }
    return item
  }
  function render(focus, action) {
    const size = history.items.length
    list.replaceChildren(...history.items.map(card))
    undo.disabled = !history.canUndo
    redo.disabled = !history.canRedo
    count.textContent = 'Команд · ' + size
    ready.textContent = size ? 'Порядок сверху вниз. Нажмите на команду, чтобы открыть её.' :
      'Команд пока нет. Выберите действие и нажмите «Добавить».'
    // replaceChildren removes the active button. The next key can arrive before paint.
    if (focus === undefined || !modal.open) return
    const item = list.children[focus]
    const target = action && item?.querySelector('[data-effect="' + action + '"]:enabled')
    const control = target || item?.querySelector('button') || add
    control.focus()
  }
  modal.addEventListener('keydown', event => {
    if (!history || event.defaultPrevented || event.isComposing ||
      !(event.ctrlKey || event.metaKey) || !['KeyZ', 'KeyY'].includes(event.code)) return
    event.preventDefault()
    event.stopPropagation()
    restore(event.code === 'KeyY' || event.shiftKey)
  })

  async function load() {
    try {
      const [{ fieldChoices }, entries] = await Promise.all([
        import('./scope-fields.js'), readEffects(ctx.api, options.value),
      ])
      if (!modal.open) return
      scope = scopeFor(ctx, options, fieldChoices(ctx, options))
      history = effectHistory(entries)
      render()
      apply.disabled = kind.disabled = add.disabled = false
      kind.focus()
    } catch (error) {
      ready.className = 'mk-alert'
      ready.textContent = error.message || 'Не удалось прочитать последствия.'
    }
  }
  load()
  return modal
}
