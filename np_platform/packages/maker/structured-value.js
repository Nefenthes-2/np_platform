import { move } from './model.js'
import { area, box, button, el, mini, select, span } from './ui.js'
import { authorText, collectionValue, structuredPlan } from './structured-model.js'
import { typeLabel } from './type-choices.js'

function setLabel(control, label) {
  control.setAttribute('aria-label', label)
}

function invalid(control, error) {
  control.setAttribute('aria-invalid', 'true')
  control.focus()
  throw error
}

function optional(editor, value, canOmit) {
  // У поля записи есть три разных представления в исходнике. У аргумента
  // или элемента коллекции нельзя пропустить само значение.
  const options = [['value', 'Значение'], ['null', 'Пусто']]
  if (canOmit) options.unshift(['skip', 'Не задано'])
  const mode = select(options, canOmit && value === undefined ? 'skip' : value == null ? 'null' : 'value')
  mode.dataset.structuredPresence = ''
  const body = el('fieldset', 'mk-structured-body', editor.node)
  function sync() { body.disabled = body.hidden = mode.value !== 'value' }
  mode.addEventListener('input', sync)
  sync()
  return {
    node: box('mk-structured-optional', mode, body),
    get control() { return mode.value === 'value' ? editor.control : mode },
    label(name) {
      setLabel(mode, 'Заполнение · ' + name)
      editor.label(name)
    },
    read: () => mode.value === 'skip' ? undefined : mode.value === 'null' ? null : editor.read(),
  }
}

function collection(plan, scalar) {
  const { kind, item } = plan
  const map = kind === 'Map'
  const rows = []
  const list = box('mk-structured-rows')
  const count = span('mk-muted')
  const add = button('Добавить строку', 'plus', () => {
    const row = insert('', undefined)
    update(row.key ?? row.editor.control)
  }, 'mk-subtle')
  add.dataset.structuredAction = 'add'
  const node = box('mk-structured-list',
    box('mk-structured-caption', el('strong', '', typeLabel(plan.name)), count), list, add)

  function update(focus) {
    count.textContent = rows.length ? String(rows.length) : 'Нет строк'
    for (const [i, row] of rows.entries()) {
      row.node.dataset.structuredRow = i
      row.index.textContent = i + 1
      row.editor.label('Значение ' + (i + 1))
      if (map) setLabel(row.key, 'Ключ ' + (i + 1))
      else {
        row.up.hidden = row.down.hidden = rows.length === 1
        row.up.disabled = i === 0
        row.down.disabled = i === rows.length - 1
      }
      for (const b of row.buttons.children) setLabel(b, b.dataset.npHint + ' · ' + (i + 1))
    }
    list.replaceChildren(...rows.map(row => row.node))
    if (focus) {
      focus.focus()
      node.dispatchEvent(new Event('input', { bubbles: true }))
    }
  }

  function insert(originalKey, value) {
    const key = map ? area(originalKey, /[\r\n]/.test(originalKey) ? 2 : 1) : null
    if (map) {
      key.className = 'mk-structured-key'
      key.placeholder = 'Ключ'
      key.wrap = 'off'
      key.dataset.structuredKey = ''
    }
    const input = scalar(item, value)
    const editor = item.optional ? optional(input, value, false) : input
    const index = span('mk-muted')
    const buttons = box('mk-structured-buttons')
    const line = box('mk-structured-row', index, key, editor.node, buttons)
    const row = { node: line, key, originalKey, editor, index, buttons }
    rows.push(row)
    function action(label, icon, run) {
      const control = mini(label, icon, run)
      control.dataset.structuredAction = icon === 'close' ? 'remove' : icon
      buttons.append(control)
      return control
    }
    function shift(offset) {
      move(rows, rows.indexOf(row), offset)
      update(editor.control)
    }
    if (!map) {
      row.up = action('Переместить выше', 'up', () => shift(-1))
      row.down = action('Переместить ниже', 'down', () => shift(1))
    }
    action('Удалить строку', 'close', () => {
      const i = rows.indexOf(row)
      rows.splice(i, 1)
      const next = rows[i] ?? rows[i - 1]
      update(next?.key ?? next?.editor.control ?? add)
    })
    return row
  }

  for (const [key, value] of plan.rows) insert(key, value)
  update()
  return {
    node,
    read() {
      const values = rows.map(row => ({
        key: map ? authorText(row.originalKey, row.key.value) : undefined,
        value: row.editor.read(),
      }))
      try { return collectionValue(kind, values) }
      catch (error) {
        const row = rows[error.index]
        if (!row) throw error
        invalid(row.key ?? row.editor.control, error)
      }
    },
  }
}

function structure(plan, render) {
  const node = box('mk-structured-fields')
  const fields = plan.members.map(([key, member]) => {
    const editor = render(member, true)
    editor.label(key)
    const type = typeLabel(member.name)
    const details = (member.kind === 'struct' || member.kind === 'scalar') && type.toLowerCase() !== key.toLowerCase()
    const caption = box('mk-structured-caption', el('strong', '', key), details && span('mk-muted', type))
    const field = box('mk-structured-field', caption, editor.node)
    field.dataset.structuredField = key
    node.append(field)
    return [key, editor]
  })
  if (!fields.length) node.append(span('mk-muted', 'В структуре нет полей'))
  return {
    node,
    read: () => Object.fromEntries(fields.map(([k, editor]) => [k, editor.read()]).filter(([, v]) => v !== undefined)),
  }
}

export function structuredValue(source, type, value, scalar) {
  const plan = structuredPlan(source, type, value)
  if (!plan) return null

  function simple(item, initial) {
    const editor = scalar(source, item.name, initial ?? item.initial)
    const { node, control } = editor
    control.dataset.structuredValue = ''
    return {
      node, control, label: name => setLabel(control, name),
      read() {
        try {
          const result = editor.read()
          return item.name === 'String' ? authorText(initial, result) : result
        } catch (error) { invalid(control, error) }
      },
    }
  }

  function render(item, member) {
    let editor
    if (item.kind === 'scalar') editor = simple(item, item.value)
    else {
      const content = item.kind === 'struct' ? structure(item, render) : collection(item, simple)
      const node = box('mk-structured', content.node)
      node.dataset.structured = item.kind
      node.tabIndex = -1
      node.setAttribute('role', 'group')
      editor = { node, control: node, label: name => setLabel(node, name), read: content.read }
    }
    return item.optional ? optional(editor, item.value, member) : editor
  }

  const editor = render(plan, false)
  editor.label(typeLabel(plan.name))
  const { node, read } = editor
  node.tabIndex = -1
  node.setAttribute('role', 'group')
  node.addEventListener('input', () => {
    for (const field of node.querySelectorAll('[aria-invalid]')) field.removeAttribute('aria-invalid')
  })
  return { node, control: node, read, structured: true }
}
