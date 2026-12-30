import { ancestry, check, entries, get, identifier, names, referenceType } from './model.js'
import { box, button, el, hint, input, labeled, mini, pair, row, select, span, stack } from './ui.js'
import { operations, writeCommand } from './effect-model.js'
import { blockForm, condition } from './effect-blocks.js'
import { bare, collection, effectValue, element, layerParameter, literalEditor, pathHint, pathSelect, tagged } from './effect-input.js'

let nextEffectList = 0
const assignmentOps = ['set', 'add', 'sub', 'mul']
const symbols = { set: '=', add: '+=', sub: '−=', mul: '×=' }

// A direct row below do for common edits. References, conditions and nested
// effects stay available through the full editor and share its serializer.
export function quickCommand(ctx, effects, fields, trigger) {
  const available = entries(fields).filter(([, field]) => field?.writable && !field.relation &&
    ['Boolean', 'Number', 'String'].includes(bare(field.type)))
  if (!available.length) return
  const target = select(available.map(([name, field]) => [name, name + ' · ' + field.type]))
  target.dataset.quickField = 'target'
  const op = select(assignmentOps.map(key => [key, operations[key]]))
  op.dataset.quickField = 'operation'
  const mode = select([['literal', 'Значение'], ['layer', 'Параметр слоя']])
  mode.dataset.quickField = 'mode'
  const slot = box('mk-quick-value'), alert = box('mk-alert')
  alert.setAttribute('role', 'alert')
  const editors = new Map()
  let current
  function update() {
    alert.textContent = ''
    const type = bare(get(fields, target.value).type)
    for (const option of op.options) option.disabled = type !== 'Number' && option.value !== 'set'
    if (type !== 'Number') op.value = 'set'
    const property = trigger && mode.value === 'layer'
    const key = type + (property ? '.layer' : '')
    if (!editors.has(key)) {
      if (property) editors.set(key, layerParameter(ctx.source, type))
      else {
        const input = literalEditor(type, type === 'String' ? '' : type === 'Number' ? 1 : true)
        input.control.dataset.quickField = 'value'
        editors.set(key, { node: labeled('Значение команды', input.control), read: input.read })
      }
    }
    current = editors.get(key)
    slot.replaceChildren(current.node)
  }
  target.onchange = mode.onchange = update
  update()
  const add = mini('Добавить в последствия', 'plus', async () => {
    alert.textContent = ''
    add.disabled = true
    try {
      const amount = current.read()
      const args = [{ var: 'self.' + target.value }, amount]
      const command = await writeCommand(ctx.api, op.value, args)
      if (!add.isConnected) return
      check(typeof command.source === 'string', 'Для этой команды откройте «Изменить шаги».')
      await effects.append(command.source)
      if (add.isConnected) {
        effects.control.scrollTop = effects.control.scrollHeight
      }
    } catch (error) { alert.textContent = error.message }
    finally { add.disabled = false }
  }, 'mk-primary')
  add.dataset.quickField = 'add'
  const controls = box('mk-quick-effect', labeled('Поле фигуры', target), labeled('Операция', op),
    trigger && labeled('Источник значения', mode), slot, add)
  controls.onkeydown = event => {
    if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey && !event.isComposing && event.target.matches('input')) {
      event.preventDefault()
      if (!event.repeat) add.click()
    }
  }
  return stack(controls, alert)
}

function assignment(scope, kind, before) {
  const link = kind === 'link', group = ['give', 'take'].includes(kind)
  const ops = group ? ['give', 'take'] : link ? ['link'] : assignmentOps
  const operator = tagged(select(ops.map(op => [op, (symbols[op] ? symbols[op] + '  ' : '') + operations[op]]), kind), 'operator')
  const targetSlot = box('mk-effect-target'), amountSlot = box(''), guard = hint('')
  let target, current
  const editors = new Map()
  function setValue() {
    const field = scope.paths.get(target.value)
    guard.textContent = pathHint(scope, target.value)
    const expected = group && field ? element(field.type) : field?.type
    if (!target.value) {
      current = null
      amountSlot.replaceChildren(hint(group ? 'Выберите список или множество.' :
        link ? 'Выберите одиночную связь. В значении появятся объекты подходящего типа.' : 'Сначала выберите изменяемое поле.'))
      return
    }
    if (!editors.has(expected)) {
      const tree = before?.args[0].var === target.value ? before.args[1] : undefined
      editors.set(expected, effectValue(scope, { expected, tree,
        label: group ? 'Элемент' : field?.relation ? 'Новое значение связи' : 'Значение' }))
    }
    current = editors.get(expected)
    amountSlot.replaceChildren(current.node)
  }
  function updateTargets() {
    const fields = scope.targets.filter(f => group ? collection(f.type) : link ? f.relation && !collection(f.type)
      : operator.value === 'set' || bare(f.type) === 'Number')
    const previous = target ? fields.find(f => f.path === target.value)?.path : before?.args[0].var
    target = tagged(pathSelect(fields, previous || (fields.length === 1 ? fields[0].path : '')), 'target')
    target.onchange = setValue
    targetSlot.replaceChildren(labeled(group ? 'Коллекция' : link ? 'Связь' : 'Поле', target))
    setValue()
  }
  operator.onchange = updateTargets
  updateTargets()
  return {
    node: stack(link ? targetSlot : pair(labeled('Операция', operator), targetSlot), guard, amountSlot),
    async read() {
      check(current && target.value, 'Выберите, что изменит команда.')
      const op = operator.value, path = target.value
      const { tree } = await current.read()
      return writeCommand(scope.ctx.api, op, [{ var: path }, tree], before)
    },
  }
}

function namesFor(scope, path, event) {
  const { source, inspection } = scope.ctx
  const type = referenceType(scope.paths.get(path)?.type)
  const schema = get(inspection?.schema?.types, type)
  if (!event && schema?.statuses) return names(schema.statuses)
  const available = new Set()
  for (const id of ancestry(source, type).reverse()) {
    const def = source.rules.types[id]
    for (const [name, status] of entries(def.statuses)) {
      if (!event) status == null ? available.delete(name) : available.add(name)
      else for (const [, trigger] of entries(status?.triggers)) if (trigger?.event) available.add(trigger.event)
    }
    if (event) for (const [, trigger] of entries(def.triggers)) if (trigger?.event) available.add(trigger.event)
  }
  return [...available]
}

function namedCommand(scope, kind, before) {
  const event = kind === 'emit'
  const actor = tagged(pathSelect(scope.actors, before?.args[0].var || 'self'), 'target')
  const name = tagged(input(before?.args[1], event ? 'Название события' : 'Название статуса'), 'name')
  const list = el('datalist')
  list.id = 'mk-effect-' + (++nextEffectList)
  name.setAttribute('list', list.id)
  const suggestions = row(), guard = hint('')
  function update() {
    guard.textContent = pathHint(scope, actor.value, true)
    const choices = namesFor(scope, actor.value, event)
    list.replaceChildren(...choices.map(value => new Option(value, value)))
    suggestions.replaceChildren(...choices.slice(0, 6).map(value =>
      button(value, '', () => { name.value = value; name.dispatchEvent(new Event('input', { bubbles: true })) }, 'mk-subtle')))
    if (choices.length > 6) suggestions.append(hint('Все названия доступны в поле ввода.'))
    suggestions.hidden = !choices.length
  }
  actor.onchange = () => { name.value = ''; update() }
  update()
  const extra = kind !== 'remove' && effectValue(scope, {
    label: event ? 'Данные события' : 'Количество уровней',
    expected: event ? undefined : 'Number', optional: event ? 'Без данных' : 'Один уровень', tree: before?.args[2],
  })
  return {
    node: stack(pair(labeled('Получатель', actor), labeled(event ? 'Событие' : 'Статус', name)),
      list, guard, suggestions, extra && extra.node),
    async read() {
      check(actor.value, 'Выберите получателя.')
      const key = name.value.trim()
      check(key, event ? 'Введите название события.' : 'Введите название статуса.')
      const args = [{ var: actor.value }, identifier(key)]
      if (extra) {
        const { tree } = await extra.read()
        if (!event && typeof tree === 'number')
          check(Number.isSafeInteger(tree) && tree > 0, 'Укажите целое число уровней больше нуля.')
        if (tree !== undefined) args.push(tree)
      }
      return writeCommand(scope.ctx.api, kind, args, before)
    },
  }
}

function logCommand(scope, before) {
  const list = stack(), parts = []
  function add(tree = '') {
    const value = effectValue(scope, { label: 'Часть сообщения', tree })
    const remove = mini('Убрать часть сообщения', 'trash', () => {
      parts.splice(parts.indexOf(part), 1)
      node.remove()
      sync()
      more.focus()
    })
    const part = { value, remove }
    const node = box('mk-effect-part', value.node, remove)
    parts.push(part)
    list.append(node)
    sync()
    return node
  }
  function sync() {
    parts.forEach(({ remove }, index) => {
      remove.disabled = parts.length === 1
      remove.setAttribute('aria-label', 'Убрать часть сообщения ' + (index + 1))
    })
  }
  const more = tagged(button('Ещё часть сообщения', 'plus', () => add().querySelector('textarea').focus()), 'part')
  for (const arg of before?.args ?? ['']) add(arg)
  return {
    node: stack(hint('Части попадут в одну запись журнала через пробел.'), list, row(more)),
    async read() {
      const values = await Promise.all(parts.map(part => part.value.read()))
      return writeCommand(scope.ctx.api, 'log', values.map(value => value.tree), before)
    },
  }
}

export function commandForm(scope, op, before, openEffects) {
  if (op === 'if') return condition(scope, before, openEffects)
  if (op === 'let' || op === 'for_each') return blockForm(scope, op, before, openEffects)
  if (op === 'log') return logCommand(scope, before)
  if (['apply', 'remove', 'emit'].includes(op)) return namedCommand(scope, op, before)
  return assignment(scope, op, before)
}
