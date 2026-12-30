import { check } from './model.js'
import { collectionItem, formulaScope } from './formula-collections.js'
import { active, badge, box, button, dialog, el, hint, mini, row, spacer, stack } from './ui.js'
import {
  branchKey, describeFormula, enumChoices, FormulaDraft, formulaOperators, makeOperation, typeLabel,
} from './formula-tree.js'
import { formulaResult, readFormula } from './formula-source.js'
import { collectionEditor, command, fieldPicker, operationEditor, palette, valueEditor } from './formula-controls.js'

/**
 * Open a private formula draft. The caller owns the surrounding project edit.
 * options.value is NP Script source, an existing tree or undefined for a blank.
 * category is expression or predicate. fields, params, grantedBy, selfType and
 * sourceType define the field picker. Only command values allow roll.
 * Set allowRoll for command editors. Predicates always exclude randomness.
 * onApply(next) receives one source value only when the author confirms.
 * The collections tab and data-formula-op="count" / "all" open a single
 * inline editor. collection-source selects the path, lambda-name names the
 * element and lambda-body navigates into its scoped formula in this dialog.
 * Closing the returned dialog, including during bridge calls, discards edits.
 */
export function openFormula(ctx, options) {
  const category = options.category ?? 'expression'
  const expected = category === 'predicate' ? 'Boolean' : options.expected
  const title = options.title || (category === 'predicate' ? 'Условие' : 'Формула')
  const ops = formulaOperators(ctx.source, ctx.inspection)
  const enums = enumChoices(ctx.source)
  const scope = formulaScope(ctx, options)
  const paths = new Map([...scope.fields, ...enums])
  // An if-command's predicate remains pure even inside an effect block.
  const allowRoll = category === 'expression' &&
    (options.allowRoll ?? !!ctx.root.querySelector('dialog[open][data-effect-editor]'))
  const outline = box('mk-fx-outline')
  const inspector = box('mk-fx-inspector')
  const count = badge('…')
  const note = el('span', 'mk-hint', 'Чтение формулы…')
  const preview = el('pre', 'mk-fx-code')
  const stage = box('mk-fx-stage', box('mk-fx-structure',
    row(el('strong', '', 'Состав'), spacer(), count), outline), inspector)
  const body = box('mk-fx-body', stage, box('mk-fx-preview', note, preview))
  const undo = mini('Отменить в формуле', 'undo', () => travel(false))
  const redo = mini('Повторить в формуле', 'redo', () => travel(true))
  const next = command('next', 'Дальше', 'right', () => advance())
  undo.dataset.formula = 'undo'
  redo.dataset.formula = 'redo'
  undo.disabled = redo.disabled = true
  next.hidden = true
  note.setAttribute('role', 'status')
  preview.dataset.formulaPreview = ''
  const modal = dialog(ctx, title, body, apply, { cls: 'mk-formula',
    ok: 'Применить', extra: row(undo, redo, next) })
  const form = modal.querySelector('form')
  const submit = form.querySelector('button[type=submit]')
  const error = form.querySelector('[role=alert]')
  modal.querySelector('h2').dataset.npHint = title
  submit.disabled = true

  let draft, structure, mode, timer, cache
  let revision = 0
  const buttons = new Map()
  const current = () => structure.byKey.get(draft.selected)

  function invalidName() {
    const invalid = inspector.querySelector('[data-formula="lambda-name"]:invalid')
    invalid?.focus()
    return !!invalid
  }

  function result() {
    if (!cache || cache.tree !== draft.tree) {
      const value = draft.initial === undefined ? undefined : options.value
      cache = { tree: draft.tree, promise: formulaResult(ctx.api, { value, category }, draft.initial, draft.tree) }
    }
    return cache.promise
  }

  function guideSlots() {
    const { slots, problem } = structure
    if (!slots.length || problem) return
    const node = current()
    let action = 'Нажмите «Дальше» или выберите место слева.'
    if (node.kind === 'slot') action = 'Выберите значение или операцию справа.'
    if (node.kind === 'collection' && node.children.some(c => c.kind === 'slot')) {
      action = node.children[0].kind === 'slot' ? 'Укажите набор справа.' :
        node.op.bodyType === 'Boolean' ? 'Нажмите «Условие для каждого».' : 'Нажмите «Формула для каждого».'
    }
    note.textContent = slots[0].key === 'root' ? action : 'Осталось заполнить · ' + slots.length + '. ' + action
  }

  function progress() {
    const version = ++revision
    clearTimeout(timer)
    error.textContent = ''
    const { slots, problem } = structure
    undo.disabled = !draft.past.length
    redo.disabled = !draft.future.length
    next.hidden = !slots.some(n => n.key !== draft.selected)
    count.textContent = slots.length ? 'Заполнить · ' + slots.length : typeLabel(structure.list[0].type || expected)
    count.dataset.npHint = count.textContent
    note.className = problem ? 'mk-alert' : 'mk-hint'
    preview.textContent = ''
    if (problem) { note.textContent = problem.error; return }
    if (slots.length) return guideSlots()
    note.textContent = 'Проверяем запись…'
    timer = setTimeout(async () => {
      try {
        const { preview: text, asTree } = await result()
        if (version !== revision || !modal.open) return
        note.textContent = asTree ? 'NP Script · исходное дерево' : 'NP Script'
        preview.textContent = text
      } catch (e) {
        if (version !== revision || !modal.open) return
        cache = null
        note.className = 'mk-alert'
        note.textContent = e.message
      }
    }, 100)
  }

  async function apply() {
    if (!draft || !modal.open) return false
    const issue = structure.problem || structure.slots[0]
    if (issue) {
      selectNode(issue.key)
      throw new Error(issue.error || 'Заполните место «' + issue.role + '».')
    }
    check(mode === 'edit', 'Завершите выбор или вернитесь к текущему значению.')
    const version = revision
    let value
    try { value = (await result()).value } catch (e) { cache = null; throw e }
    if (!modal.open || !modal.isConnected || invalidName()) return false
    check(version === revision && mode === 'edit', 'Формула изменилась во время проверки. Примените её ещё раз.')
    options.onApply(value)
  }

  function drawNode(node, control) {
    control.classList.toggle('mk-fx-missing', node.kind === 'slot')
    control.classList.toggle('mk-fx-invalid', !!node.error)
    control.dataset.npHint = node.role + ' · ' + node.title + (node.kind === 'field' ? ' · ' + node.value.var : '')
    const role = node.field?.group ? node.role + ' · ' + node.field.group : node.role
    control.replaceChildren(el('small', '', role), el('strong', '', node.title))
  }
  function markSelection(focusList) {
    for (const [key, b] of buttons) {
      active(b, draft.selected === key)
      b.tabIndex = draft.selected === key ? 0 : -1
    }
    const selected = buttons.get(draft.selected)
    if (focusList) selected?.focus({ preventScroll: true })
    selected?.scrollIntoView({ block: 'nearest' })
  }
  function drawList() {
    const scroll = outline.scrollTop
    buttons.clear()
    outline.replaceChildren(...structure.list.map(node => {
      const control = button('', '', () => selectNode(node.key), 'mk-fx-node')
      control.dataset.formulaPath = node.key
      control.style.setProperty('--level', Math.min(7, node.path.length))
      drawNode(node, control)
      buttons.set(node.key, control)
      return control
    }))
    outline.scrollTop = scroll
    markSelection(false)
  }
  function selectNode(key, focusList = false) {
    if (invalidName()) return
    draft.selected = key
    draft.group = null
    error.textContent = ''
    markSelection(focusList)
    show('edit', focusList)
    next.hidden = !structure.slots.some(n => n.key !== draft.selected)
    guideSlots()
  }
  function advance() {
    const start = structure.list.indexOf(current())
    const target = structure.list.slice(start + 1).find(n => n.kind === 'slot') || structure.slots[0]
    if (target) selectNode(target.key)
  }
  outline.onkeydown = event => {
    const node = current()
    const index = structure.list.indexOf(node)
    const target = {
      ArrowUp: structure.list[index - 1]?.key,
      ArrowDown: structure.list[index + 1]?.key,
      ArrowLeft: node.parentKey ?? branchKey(node.path.slice(0, -1)),
      ArrowRight: node.children[0]?.key,
      Home: 'root', End: structure.list.at(-1)?.key,
    }[event.key]
    if (typeof target === 'string') { event.preventDefault(); selectNode(target, true) }
  }
  function refresh(typing = false) {
    structure = describeFormula(draft.tree, ops, paths, expected, allowRoll, scope)
    if (!current()) draft.selected = 'root'
    progress()
    if (typing === 'binding') drawList()
    else if (typing) drawNode(current(), buttons.get(draft.selected))
    else { drawList(); show('edit') }
  }
  function travel(forward) {
    if (!draft) return
    draft.undo(forward)
    refresh()
  }
  function put(value, child, moveOn = false) {
    const { path } = current()
    draft.replace(path, value, child === undefined ? path : path.concat(child))
    refresh()
    if (moveOn && structure.slots.length) advance()
  }
  function useOp(op) {
    const node = current()
    const first = mode === 'wrap' ? node.value : undefined
    const value = makeOperation(op, first, node.scope)
    if (op.group === 'collections') return put(value)
    if (value.if && first !== undefined && node.type !== 'Boolean') {
      value.if[1] = first
      value.if[0] = undefined
    }
    const empty = Object.values(value)[0].indexOf(undefined)
    put(value, empty < 0 ? undefined : empty)
  }
  function choose(kind) {
    if (kind === 'field' || kind === 'enum') { show(kind); return }
    put({ number: 0, text: '', boolean: true, null: null, dice: { roll: ['1d6'] } }[kind])
  }
  function editOperation(node) {
    if (node.kind === 'collection') return collectionEditor(node, {
      current, put, selectBranch: selectNode,
      rename: value => {
        if (draft.replace(node.path, value, node.path, node)) refresh('binding')
      },
    })
    const key = node.op.operator || node.op.key
    const args = node.value[key]
    return operationEditor(node, ops, {
      selectBranch: selectNode,
      change: op => put({ [op.operator || op.key]: args }),
      extend: () => put({ [key]: [...args, undefined] }, args.length),
      remove: index => put({ [key]: args.filter((_, i) => i !== index) }),
    })
  }
  function show(stage, focusList = false) {
    if (stage !== 'edit' && invalidName()) return
    mode = stage
    const node = current()
    const fields = node.collectionInput ?
      new Map([...node.scope.fields].filter(([, field]) => collectionItem(field.type))) : node.scope.fields
    const selecting = stage !== 'edit'
    const type = node.expected || node.type || node.preferred
    const back = command('back', 'Назад', 'undo', () => show('edit'), 'mk-subtle')
    const heading = row(el('strong', '', node.role), spacer(), type && badge(typeLabel(type)), selecting && back)
    heading.dataset.npHint = node.role + (type ? ' · ' + typeLabel(type) : '')
    let content
    if (mode === 'field' || mode === 'enum') {
      content = fieldPicker(mode === 'enum' ? enums : fields, node.value?.var, node.expected || node.preferred,
        path => put({ var: path }, undefined, true), mode === 'enum')
    } else if (selecting || node.kind === 'slot') {
      const wrap = mode === 'wrap'
      content = stack(wrap && hint('Сохранить выбранную часть внутри новой операции.'),
        palette({ node, ops, fields, enums, choose, useOp, wrap, allowRoll }))
    } else {
      const edit = node.op ? editOperation(node) :
        valueEditor(node, value => {
          if (draft.replace(node.path, value, node.path, node)) refresh(true)
        }, () => show(node.field?.enumeration ? 'enum' : 'field'))
      content = stack(edit, row(command('replace', 'Заменить', 'edit', () => show('replace')),
        command('wrap', 'Вложить в операцию', 'formula', () => show('wrap'))))
    }
    inspector.replaceChildren(heading, content)
    inspector.scrollTop = 0
    if (focusList) return
    const control = content.matches('input,textarea,select') ? content :
      content.querySelector('[data-fx-focus]') || content.querySelector('input,textarea,select,button')
    control?.focus({ preventScroll: true })
    if (control?.type === 'number' || control?.dataset.formula === 'lambda-name') control.select()
  }

  // Keep the keyboard in this dialog, even if a parent has its own shortcuts.
  modal.addEventListener('keydown', event => {
    if (event.defaultPrevented || !draft) return
    const { target } = event
    if (event.key === 'Enter' && target.matches('input') && !event.ctrlKey && !event.metaKey) {
      event.preventDefault()
      advance()
    }
    if ((event.ctrlKey || event.metaKey) && !target.matches('input,textarea') &&
        (event.code === 'KeyZ' || event.code === 'KeyY')) {
      event.preventDefault()
      travel(event.shiftKey || event.code === 'KeyY')
    }
  })
  modal.addEventListener('close', () => { revision++; clearTimeout(timer) }, { once: true })

  function start(tree) {
    draft = new FormulaDraft(tree)
    submit.disabled = false
    refresh()
  }
  readFormula(ctx.api, category, options.value).then(tree => {
    if (modal.open) start(tree)
  }).catch(reason => {
    if (!modal.open) return
    count.textContent = 'Ошибка'
    note.textContent = 'Исходная запись сохранена. Можно закрыть окно и исправить её в NP Script.'
    outline.replaceChildren(el('pre', 'mk-fx-code', typeof options.value === 'string' ?
      options.value : JSON.stringify(options.value, null, 2)))
    inspector.replaceChildren(stack(box('mk-alert', reason.message),
      row(command('restart', 'Начать заново', 'plus', () => start(undefined)))))
  })
  return modal
}
