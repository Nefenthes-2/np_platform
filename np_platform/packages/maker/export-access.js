import { bindPackManifest, catalogue, entries, get, layers, list, own } from './model.js'
import { box, dialog, el, hint, stack } from './ui.js'

function ownerOf(entity, field) {
  const owner = field && get(entity?.relations, field)
  return typeof owner === 'string' && owner.length ? owner : undefined
}

// The manager has its own draft and inspection. Its effective layers can
// differ from the open document, including a skipped atomic package.
export function inventoryLinks(project, report) {
  const draft = { ...project, packs: [...list(project.packs)] }
  bindPackManifest(draft, list(report?.layers).filter(layer => layer.kind === 'pack'))
  const fields = new Map()
  for (const { data } of layers(draft)) {
    for (const [id, meta] of entries(data?.ui?.entities)) if (meta?.ownerField) fields.set(id, meta.ownerField)
  }
  const owners = new Map()
  if (!fields.size) return owners
  const all = catalogue(draft)
  for (const [id, field] of fields) {
    const owner = ownerOf(all.get(id)?.entity, field)
    if (owner) owners.set(id, { field, owner })
  }
  return owners
}

// An existing pack may supply just the item. Only use the active project
// if the exact same relationship is marked as a personal item there.
export function externalOwners(pack, project, report) {
  const result = new Map()
  let context
  for (const [id, entity] of entries(pack.entities)) {
    if (!entity?.relations) continue
    const field = get(pack.ui?.entities, id)?.ownerField
    if (field) {
      const owner = ownerOf(entity, field)
      if (!owner || own(pack.entities, owner)) continue
      // A selected board or generator can carry the owner's inventory
      // policy even when the owner remains an external entity.
      if (get(pack.ui?.entities, owner)?.inventoryVisibility === undefined) result.set(id, owner)
    } else if (project) {
      context ??= inventoryLinks(project, report)
      const link = context.get(id)
      if (link && !own(pack.entities, link.owner) && ownerOf(entity, link.field) === link.owner)
        result.set(id, link.owner)
    }
  }
  return result
}

function ask(ctx, kind, title, body) {
  return new Promise(resolve => {
    let confirmed = false
    const modal = dialog(ctx, title, body, () => { confirmed = true },
      { ok: 'Продолжить экспорт', cancel: 'Вернуться' })
    modal.dataset.exportAccess = kind
    modal.querySelector('.mk-modal-foot button[type=button]').focus()
    modal.addEventListener('close', () => resolve(confirmed), { once: true })
  })
}

export function confirmEntityExport(ctx, id, card) {
  const warning = !card.visibility || card.visibility === 'public'
    ? 'После импорта вещь могут увидеть все игроки.'
    : 'После импорта доступ к вещи может измениться.'
  return ask(ctx, 'npent', 'В .npent не будет привязки владельца', stack(
    el('strong', '', card.label || id),
    box('mk-alert', warning),
    hint('Связь сохранится как поле. В карточке импортированной вещи заново укажите владельца до начала партии.')))
}

export function confirmPackExport(ctx, owners) {
  return ask(ctx, 'nppack', 'Владельцы вне пакета', stack(
    box('mk-alert', 'В другом проекте игроки могут получить доступ к этим вещам и их действиям.'),
    hint('Выберите вещи вместе с владельцами или после импорта проверьте привязку владельца и доступ к инвентарю.'),
    el('strong', '', 'Вещь → владелец'),
    [...owners].map(([item, owner]) => el('code', '', item + ' → ' + owner))))
}
