// An unfinished property edit belongs to one explicit target. The DOM is
// retained while the author navigates, including structured value controls.
// No raw input enters the project, history or resource registry.
import { catalogue, check, copy, get, same } from './model.js'
import { boardPatch } from './atlas.js'
import { chooseIds, pointSelection, selectionIds } from './selection.js'
import { inspectorUI, literal } from './selection-ui.js'
import { box, button, el, mini, row, span, spacer, stack } from './ui.js'

const edits = new WeakMap()
const owner = ctx => ctx.world || ctx

function address(state) {
  const ids = selectionIds(state)
  const map = state.page === 'map'
  const point = !ids.length && state.cursor
  return { page: state.page, ids, board: map ? state.boardKey : null,
    tool: map ? state.tool : null, zone: state.inspectedZone ?? null,
    point: point ? { x: point.x, y: point.y } : null }
}

const matches = (ctx, edit) => same(address(ctx.state), edit.address)
export const hasInspectorInput = ctx => !!edits.get(owner(ctx))?.dirty
export const forgetInspector = ctx => edits.delete(owner(ctx))

function focus(node) {
  if (!node?.isConnected) return
  node.focus({ preventScroll: true })
  node.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

function focusEditor(edit) {
  focus(edit.body.querySelector('input:not(:disabled), textarea:not(:disabled), select:not(:disabled), button:not(:disabled)') || edit.cancel)
}

function resume(ctx, edit) {
  const { board, page, point, ids, tool } = edit.address
  const scene = ctx.source.campaign.scene
  const destination = board == null ? scene : get(scene?.atlas?.boards, board)
  const all = catalogue(ctx.source)
  if (ids.some(id => !all.has(id)) || page === 'map' && !destination?.map) {
    edit.reveal = true
    ctx.render()
    return
  }
  ctx.go({ ...(page === 'map' && ctx.state.boardKey !== board ? boardPatch(ctx.state, board) : {}),
    ...(point ? pointSelection(point) : chooseIds(ids)), page, tool: tool || 'select' })
  if (!matches(ctx, edit)) {
    edit.reveal = true
    ctx.render()
    return
  }
  const pos = ctx.state.cursor
  if (pos && page === 'map') ctx.board?.focusCell(pos.x, pos.y, true)
  focusEditor(edit)
}

export function finishInputFirst(context) {
  const ctx = owner(context)
  const edit = edits.get(ctx)
  if (!edit?.dirty) return false
  if (matches(ctx, edit)) {
    edit.warning.textContent = 'Примените или отмените ввод в инспекторе.'
    focusEditor(edit)
  } else {
    focus(ctx.root.querySelector('[data-maker=resume-inspector]'))
    const bar = ctx.root.querySelector('[data-inspector-draft=pending]')
    if (bar && !bar.querySelector('[role=alert]')) {
      const note = span('mk-muted', 'Примените или отмените ввод в инспекторе.')
      note.setAttribute('role', 'alert')
      bar.append(note)
    }
  }
  return true
}

function abandon(ctx, edit) {
  if (edits.get(ctx) !== edit) return
  edits.delete(ctx)
  if (edit.dirty) ctx.api.changed?.()
  ctx.render()
  focus([...ctx.root.querySelectorAll('[data-inspect-edit]')].find(node => node.dataset.inspectEdit === edit.key))
}

// Opening an editor alone has no dirty state. Leaving a touched control
// detaches the form without blurring away its current, possibly invalid text.
export function draftPanel(ctx) {
  const edit = edits.get(ctx)
  if (!edit) return
  if (matches(ctx, edit)) {
    edit.apply.disabled = !edit.dirty || edit.saving
    edit.reveal = false
    return edit.form
  }
  if (!edit.dirty) {
    edits.delete(ctx)
    return
  }
  // A response cannot apply after navigation, even after a quick trip back.
  if (edit.saving) edit.interrupted = true
  const back = button('Вернуться к вводу', 'undo', () => resume(ctx, edit), 'mk-subtle')
  back.dataset.maker = 'resume-inspector'
  const clear = mini('Отменить ввод', 'close', () => abandon(ctx, edit))
  const bar = inspectorUI(box('mk-inspector-pending',
    row(span('mk-muted', 'Черновик'), literal(edit.title, 'strong')),
    row(back, spacer(), clear)))
  bar.dataset.inspectorDraft = 'pending'
  if (edit.reveal) {
    edit.warning.textContent = 'Цель недоступна. Скопируйте ввод или верните объект отменой.'
    edit.apply.disabled = true
    bar.append(edit.form)
  }
  return bar
}

export function beginInput(context, { key, title, label, node, prepare, verify, count }) {
  const ctx = owner(context)
  if (finishInputFirst(ctx)) return
  const warning = box('mk-alert')
  warning.setAttribute('role', 'alert')
  const body = el('fieldset', 'mk-input-fields', node)
  const apply = button('Применить', 'check', null, 'mk-primary')
  apply.type = 'submit'
  apply.disabled = true
  apply.dataset.maker = 'apply-inspector'
  const cancel = button('Отмена', 'close', () => abandon(ctx, edit), 'mk-subtle')
  cancel.dataset.maker = 'cancel-inspector'
  const form = inspectorUI(el('form', 'mk-inspector-edit',
    stack(literal(title, 'strong'), count > 1 && row(span('mk-muted', 'Выбрано'), literal(count)),
      body, warning, row(apply, cancel))))
  form.noValidate = true
  form.dataset.inspectorDraft = 'active'
  const edit = { address: address(ctx.state), dirty: false, key, title, form, body, cancel, apply, warning }
  edits.set(ctx, edit)
  const touched = () => {
    if (edit.saving || edits.get(ctx) !== edit) return
    warning.textContent = ''
    apply.disabled = !matches(ctx, edit)
    if (!edit.dirty) {
      edit.dirty = true
      ctx.api.changed?.()
    }
  }
  body.oninput = body.onchange = touched
  body.addEventListener('click', event => { if (event.target.closest('button')) touched() }, true)
  form.onkeydown = event => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !event.isComposing) {
      event.preventDefault()
      if (!event.repeat && !apply.disabled) form.requestSubmit()
    }
  }
  form.onsubmit = async event => {
    event.preventDefault()
    if (edit.saving || !edit.dirty || !matches(ctx, edit) || edits.get(ctx) !== edit) return
    edit.saving = true
    edit.interrupted = false
    apply.disabled = true
    const original = ctx.source
    try {
      if (ctx.checking) await ctx.inspected()
      if (edits.get(ctx) !== edit) return
      check(!edit.interrupted && ctx.source === original && matches(ctx, edit),
        'Вернитесь к исходной цели и повторите применение.')
      const mutate = prepare(ctx)
      const candidate = copy(original)
      mutate(candidate)
      body.disabled = true
      const result = await ctx.api.inspect(candidate)
      if (edits.get(ctx) !== edit) return
      check(!edit.interrupted && ctx.source === original && matches(ctx, edit),
        'Вернитесь к исходной цели и повторите применение.')
      check(Array.isArray(result?.errors), 'Не получен результат проверки.')
      const issue = result.errors.find(error => !ctx.inspection?.errors?.some(before =>
        before.code === error.code && before.path === error.path && before.message === error.message))
      check(!issue, issue?.message || 'Проверьте значения и связи.')
      verify?.(result)
      edits.delete(ctx)
      try {
        ctx.edit(label, mutate, {}, result)
      } catch (error) {
        edits.set(ctx, edit)
        throw error
      }
      if (original === ctx.source) ctx.api.changed?.()
      focus([...ctx.root.querySelectorAll('[data-inspect-edit]')].find(button => button.dataset.inspectEdit === key))
    } catch (error) {
      warning.textContent = error.message || String(error)
      if (warning.isConnected) warning.scrollIntoView({ block: 'nearest' })
    } finally {
      body.disabled = false
      edit.saving = false
      apply.disabled = !matches(ctx, edit)
    }
  }
  ctx.render()
  focusEditor(edit)
}
