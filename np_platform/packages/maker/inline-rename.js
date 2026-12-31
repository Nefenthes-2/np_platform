import { catalogue, check, entityLabel, group, list } from './model.js'
import { inlineEnglish, inlineName, nameGesture } from '../shared/inline-name.js'
import { npcEnglish } from '../shared/npc-names.js'
import { renameTemplate } from './entity-library.js'
import { finishInputFirst } from './inspector-draft.js'
import { word } from './map-words.js'
import { literal } from './selection-ui.js'

const translate = text => word(text, inlineEnglish[text] || npcEnglish[text] || text)
const editors = new WeakMap()

export function stopRename(ctx) {
  editors.get(ctx.root)?.close()
  editors.delete(ctx.root)
}

function canEdit(ctx) {
  const state = ctx.state
  return !ctx.root.closest('[hidden]') && !ctx.board?.busy && !ctx.board?.fragments?.active &&
    !(state.page === 'map' && state.visionId) && !state.multiple && !state.selectedIds?.size
}

export function renameAt(context, id, anchor, { template = false, refresh } = {}) {
  const ctx = context.world || context
  if (!anchor?.isConnected || !canEdit(ctx) || editors.has(ctx.root) || finishInputFirst(ctx)) return false
  const source = ctx.source
  const label = template ? list(source.campaign.templates).find(row => row.id === id)?.label :
    catalogue(source).has(id) && entityLabel(source, id)
  if (!label) return false
  const cell = anchor.closest('[data-cell]')?.dataset.cell
  const area = anchor.dataset.renameArea
  const active = inlineName({ root: ctx.root, anchor, label, translate,
    save(next, token) {
      check(ctx.source === source && canEdit(ctx), word('Проект изменился. Откройте форму ещё раз.',
        'The project changed. Reopen this form.'))
      if (!token.commit()) return false
      ctx.edit((template ? 'Название шаблона · ' : 'Имя сущности · ') + id, draft => {
        if (template) renameTemplate(draft, id, next)
        // Set only the local UI property. Copying an effective record here
        // would pin a package's access, owner, portrait and other metadata.
        else group(draft.campaign, 'ui', 'entities', id).label = next
      })
      refresh?.(id)
      return true
    },
  })
  editors.set(ctx.root, active)
  active.done.then(() => {
    if (editors.get(ctx.root) !== active) return
    editors.delete(ctx.root)
    // A snapshot replaces the list and the grid. Resolve the matching
    // control again so a second keyboard edit acts on the same item.
    if (anchor.isConnected || ctx.root.closest('[hidden]')) return
    if (cell) return ctx.board?.restoreFocus()
    const label = [...ctx.root.querySelectorAll('[data-rename-area]')].find(el =>
      el.dataset.renameArea === area && el.dataset[template ? 'renameTemplate' : 'renameEntity'] === id)
    label?.closest('button, [tabindex]')?.focus({ preventScroll: true })
  })
  return true
}

export function bindName(context, id, area, label, control = label, options = {}) {
  const ctx = context.world || context
  if (ctx.state.visionId && ctx.state.page === 'map') return label
  const template = !!options.template
  label.dataset[template ? 'renameTemplate' : 'renameEntity'] = id
  label.dataset.renameArea = area
  nameGesture({ scope: ctx.source, key: JSON.stringify([area, template, id]), label, control,
    translate, enabled: () => canEdit(ctx),
    open: anchor => renameAt(ctx, id, anchor, options) })
  return label
}

export function headingName(ctx, id, area) {
  return bindName(ctx, id, area, literal(entityLabel(ctx.source, id)))
}

export function listName(ctx, button, id, area, options) {
  const title = button.querySelector('.mk-item-text > strong')
  const label = literal(title.textContent)
  title.replaceChildren(label)
  bindName(ctx, id, area, label, button, options)
}

export function renameSelection(ctx) {
  const { id, page } = ctx.state
  if (!id || !['map', 'entities'].includes(page) || !canEdit(ctx)) return false
  const anchor = [...ctx.root.querySelectorAll('.mk-hero [data-rename-entity], .mk-main [data-rename-entity]')]
    .find(el => el.dataset.renameEntity === id && el.getClientRects().length)
  return renameAt(ctx, id, anchor)
}
