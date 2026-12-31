import { check, copy } from './model.js'
import { verifyPositions } from './board.js'
import { clearSelection, chooseIds, pointSelection } from './selection.js'
import { selectionPatch } from './fragment-selection.js'
import { editFragment } from './map-fragment.js'
import { rememberLayers } from './fragment-layers.js'
import { duplicateDialog, fragmentSummary, transferDialog } from './fragment-dialog.js'
import { dialog, hint, stack } from './ui.js'
import { word as w } from './map-words.js'

function after(result, mode) {
  const shape = result.shape
  if (mode === 'delete') return { ...clearSelection(), multiple: false }
  if (shape.kind === 'zone') return { ...pointSelection(shape.anchor, null, shape.zone), tool: 'select' }
  if (shape.kind === 'pieces')
    return { ...chooseIds(result.ids), mapFocus: shape.anchor, tool: 'select', multiple: false }
  return selectionPatch(shape)
}

export function fragmentActions(ctx, wrap) {
  const world = ctx.world || ctx
  const { state, source, inspection } = world
  const key = state.boardKey
  let pending

  function ready() {
    check(!pending && !world.checking && inspection && !inspection.errors?.length,
      w('Дождитесь успешной проверки проекта.', 'Wait for the project to pass validation.'))
    check(world.source === source && state.boardKey === key && wrap.isConnected,
      w('Карта изменилась. Выберите область ещё раз.', 'The board changed. Select the area again.'))
  }
  function cancel() {
    if (!pending) return false
    pending = null
    wrap.removeAttribute('aria-busy')
    return true
  }
  function run(clip, mode, point, plan, preview) {
    ready()
    const label = mode === 'copy' ? w('Вставка', 'Paste') :
      mode === 'move' ? w('Перенос', 'Move') : w('Очистка', 'Clear')
    async function apply(options, modal, active = clip, choice) {
      const summary = fragmentSummary(active)
      ready()
      const candidate = { ...source, campaign: copy(source.campaign) }
      const result = editFragment(candidate, inspection, key, active, mode, point, options)
      const task = pending = {}
      wrap.setAttribute('aria-busy', 'true')
      const body = modal?.querySelector('.mk-modal-body')
      if (body) body.inert = true
      try {
        const verified = await world.api.inspect(candidate)
        if (task !== pending || !wrap.isConnected || world.source !== source || key !== state.boardKey ||
            ctx.root.closest('[hidden]') || (modal ? !modal.open : document.querySelector('dialog[open]'))) return false
        check(Array.isArray(verified?.errors), w('Нет результата проверки.', 'No validation result.'))
        check(!verified.errors.length, verified.errors[0]?.message || w('Проверьте расстановку.', 'Check placement.'))
        if (result.placed?.length)
          verifyPositions(verified, { x: active.axes[0], y: active.axes[1] }, result.placed)
        cancel()
        world.edit(label + ' · ' + summary, s => { s.campaign = candidate.campaign }, after(result, mode), verified)
        if (choice) rememberLayers(state, plan, choice.keys, choice.remember)
        world.board?.restoreFocus()
        const added = Array.from(result.mapping.values())
        world.message(label + ' · ' + (added.length && added.length < 4 ? 'ID ' + added.join(', ') : summary))
        return true
      } catch (error) {
        if (pending === task) throw error
      } finally {
        if (pending === task) cancel()
        if (body) body.inert = false
      }
    }
    const { instances, links } = clip
    let modal
    if (mode === 'delete') {
      const body = stack(hint(fragmentSummary(clip)),
        !!clip.pieces.length && hint(w('Фигуры останутся в каталоге со своими вещами.',
          'Pieces and their belongings will stay in the catalogue.')),
        clip.kind === 'area' && hint(w('Будут очищены только отмеченные слои в рамке.',
          'Only the checked layers within the selection will be cleared.')))
      body.setAttribute('translate', 'no')
      modal = dialog(world, w('Убрать с карты?', 'Remove from board?'), body,
        () => apply({}, modal), { ok: w('Убрать', 'Remove'), danger: true })
      modal.dataset.maker = 'fragment-delete'
    } else if (plan) {
      modal = transferDialog(world, plan, mode, point, apply, preview)
    } else if (mode === 'copy' && (links.length || instances.rows.size > instances.people.size ||
        [...instances.rows.values()].some(item => item.member || Object.keys(item.partial).length))) {
      modal = duplicateDialog(world, clip, point, apply)
    }
    if (modal) {
      modal.addEventListener('close', () => {
        cancel()
        if (plan) preview()
        if (!document.querySelector('dialog[open]')) world.board?.restoreFocus()
      }, { once: true })
    } else apply({}).catch(error => world.message(error.message, true))
  }
  ctx.dispose.push(cancel)
  return { ready, cancel, run, get busy() { return !!pending } }
}
