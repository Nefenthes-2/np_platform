import { check, names, own, same } from './model.js'
import { box, button, el, hint, input, labeled, mini, pair, row, span, stack } from './ui.js'
import { fieldChoices } from './scope-fields.js'
import { localScope, valueType } from './local-scope.js'
import { typeLabel } from './formula-tree.js'
import { blockValues, operations, writeBlock, writeCondition } from './effect-model.js'
import { collection, effectValue, element, scopeFor, tagged } from './effect-input.js'

// Expressions are evaluated in the enclosing scope. In let, only earlier
// arguments are in scope. A loop's source never sees the loop variable.
export function blockScope(ctx, outer, op, values) {
  let options = outer
  for (const { name, tree } of values) {
    let type = valueType(ctx, options, tree)
    if (op === 'for_each') {
      check(collection(type) || type === 'Any', 'Выберите список или множество. Сейчас выбрано «' + typeLabel(type) + '».')
      if (collection(type)) type = element(type)
    }
    options = localScope(ctx, options, name, type)
  }
  return options
}

function previewText(command) {
  if (typeof command === 'string') return command
  if (own(command, 'if')) return operations.if
  if (own(command, 'let')) return operations.let + ' · ' + names(command.let).join(', ')
  if (own(command, 'for_each')) return operations.for_each + ' · ' + command.as
  const op = names(command)[0]
  return own(operations, op) ? operations[op] : 'Блок NP Script'
}

// The same draft boundary is used for then, else and do. A nested Apply
// updates only this preview until the enclosing command is confirmed.
function sublist(scope, openEffects, key, label, initial = [], prepare) {
  let commands = initial
  const native = scope.options.value?.category === 'effect'
  const caption = span('')
  const preview = el('ol', 'mk-effect-branch')
  const edit = tagged(button('', 'edit', async () => {
    const options = prepare ? await prepare() : scope.options
    if (!options || !edit.closest('dialog')?.open) return
    openEffects(scope.ctx, {
      ...options, value: native ? { category: 'effect', tree: commands } : commands,
      title: 'Последствия · ' + label, category: 'effect',
      onApply(next) {
        commands = native ? next.tree : next
        render()
        edit.dispatchEvent(new Event('input', { bubbles: true }))
      },
    })
  }), key)
  edit.append(caption)
  function render() {
    caption.textContent = label + ' · ' + commands.length
    preview.replaceChildren(...commands.map(command => el('li', '', previewText(command))))
    preview.hidden = !commands.length
  }
  render()
  return { node: stack(edit, preview), get commands() { return commands } }
}

export function condition(scope, before, openEffects) {
  const predicate = effectValue(scope, { label: 'Условие', expected: 'Boolean', category: 'predicate', tree: before?.tree.if })
  const yes = sublist(scope, openEffects, 'then', 'Тогда', before?.source.then)
  const no = sublist(scope, openEffects, 'else', 'Иначе', before?.source.else ?? [])
  return {
    node: stack(predicate.node, pair(yes.node, no.node)),
    async read() {
      return writeCondition(scope.ctx.api, await predicate.read(), yes.commands, no.commands, before,
        scope.options.value?.category === 'effect')
    },
  }
}

export function blockForm(scope, op, before, openEffects) {
  const { ctx, options } = scope
  const loop = op === 'for_each', native = options.value?.category === 'effect'
  const values = before ? blockValues(before) : [{ name: '' }]
  const tabs = box('mk-effect-bindings')
  const slot = box('mk-effect-binding')
  const error = box('mk-alert')
  error.setAttribute('role', 'alert')
  const add = tagged(button('Ещё значение', 'plus', () => change(() => {
    values.push({ name: '' })
    show(values.length - 1)
  })), 'addBinding')
  const body = sublist(scope, openEffects, 'do', loop ? 'Команды для каждого элемента' : 'Команды блока',
    before?.source.do, () => change(inner => inner))
  const node = stack(hint(loop ? 'Укажите коллекцию и имя, по которому в командах можно обратиться к одному элементу.' :
    'Значения вычисляются по порядку. Каждое имя доступно следующим значениям и командам этого блока.'),
    tabs, slot, !loop && row(add), error, body.node)
  let current, name, value, busy = false, revision = 0
  node.addEventListener('input', () => { revision++; error.textContent = '' })

  // Keep a single active editor. Opening another binding commits the current
  // draft locally and rebuilds the choices from the exact prefix of the list.
  function show(index, focus = true) {
    const previous = blockScope(ctx, options, op, values.slice(0, index))
    current = index
    const binding = values[index]
    tabs.hidden = values.length < 2
    tabs.replaceChildren(...values.map((entry, i) => {
      const tab = button((i + 1) + '. ' + (entry.name || 'Новое значение'), '', () => {
        if (i !== current) change(() => show(i), i)
        else name.focus()
      }, 'mk-subtle')
      tab.dataset.effectBinding = i
      tab.setAttribute('aria-pressed', i === index)
      return tab
    }))
    if (!binding) {
      slot.replaceChildren()
      name = value = undefined
      return
    }
    const local = index ? scopeFor(ctx, previous, fieldChoices(ctx, previous)) : scope
    name = tagged(input(binding.name, loop ? 'Например, враг' : 'Например, сила'), loop ? 'as' : 'name')
    const warning = hint('')
    name.oninput = () => {
      tabs.children[index].textContent = (index + 1) + '. ' + (name.value.trim() || 'Новое значение')
      warning.textContent = binding.name && binding.name !== name.value.trim() ?
        'После переименования проверьте ссылки на «' + binding.name + '» в формулах и командах.' : ''
    }
    value = effectValue(local, {
      label: loop ? 'Коллекция' : 'Значение', collectionsOnly: loop,
      tree: binding.tree, original: native ? undefined : binding.source,
      preferred: loop ? undefined : 'formula',
    })
    const label = labeled(loop ? 'Имя элемента' : 'Имя значения', name)
    const controls = row(label)
    if (values.length > 1) {
      const move = delta => change(() => {
        const to = index + delta
        values.splice(to, 0, ...values.splice(index, 1))
        show(to)
      })
      const up = tagged(mini('Вычислять раньше', 'up', () => move(-1)), 'bindingUp')
      const down = tagged(mini('Вычислять позже', 'down', () => move(1)), 'bindingDown')
      up.disabled = index === 0
      down.disabled = index === values.length - 1
      const remove = tagged(mini('Убрать это значение', 'trash', () => {
        if (busy) return
        values.splice(index, 1)
        show(Math.min(index, values.length - 1))
        node.dispatchEvent(new Event('input', { bubbles: true }))
      }), 'removeBinding')
      controls.append(up, down, remove)
    }
    slot.replaceChildren(...(loop ? [value.node, controls, warning] : [controls, warning, value.node]))
    if (focus) name.focus()
  }

  async function commit(limit = values.length) {
    check(!busy, 'Дождитесь проверки значения.')
    busy = true
    try {
      if (!name) return options
      const key = name.value.trim(), version = revision
      try {
        localScope(ctx, options, key, 'Any')
        check(!values.some((v, i) => i !== current && v.name === key), 'Имя «' + key + '» уже занято в этом блоке.')
      } catch (e) {
        name.focus()
        throw e
      }
      const result = await value.read()
      check(version === revision, 'Значение изменилось. Повторите действие.')
      const old = values[current]
      const entry = { ...(same(result.tree, old.tree) ? old : result), name: key }
      const next = values.slice()
      next[current] = entry
      // An unfinished later name must not prevent opening its own editor.
      const inner = blockScope(ctx, options, op, next.slice(0, limit))
      values[current] = entry
      return inner
    } finally { busy = false }
  }
  async function change(accept, limit) {
    if (busy) return
    error.textContent = ''
    try {
      const inner = await commit(limit)
      if (node.closest('dialog')?.open) return accept(inner)
    } catch (e) { error.textContent = e.message }
  }
  show(0, false)
  return {
    node, focus: loop ? undefined : name,
    async read() {
      await commit()
      const version = revision
      busy = true
      try {
        const command = await writeBlock(ctx.api, op, values, body.commands, before, native)
        check(revision === version, 'Команда изменилась во время проверки. Сохраните её ещё раз.')
        return command
      } finally { busy = false }
    },
  }
}
