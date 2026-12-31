import { checkedLabel, freeLabel, namePicker, numberedNames } from '../../shared/npc-names.js'
import { readLanguage, t } from '../locale.js'
import { box, input, label } from './widgets.js'

const taken = entities => entities.map(item => item.label ?? item.id)

export function workshopNames(entities, field, base, count, initial) {
  return namePicker({ field, base, count, initial, used: taken(entities), language: readLanguage(), translate: t })
}

export function multipleNames(view, source, count) {
  const name = input(source?.label || t('Персонаж'))
  name.dataset.npcBase = ''
  const picker = workshopNames(Object.values(view.entities), name, source?.label, count)
  return { node: box('rn-ws-stack', label(t('Название объекта'), name), picker.node), read: picker.read }
}

export function suggestedName(entities, base) {
  return base && freeLabel(base, taken(entities))
}

export function plannedNames(entities, source, placement, count) {
  if (placement?.labels) return { labels: placement.labels.map(name => checkedLabel(name, t)) }
  const base = placement?.previous?.label || source?.label
  if (!base) return {}
  if (count > 1) return { labels: numberedNames(base, count, taken(entities), 1, t) }
  const label = suggestedName(entities, base)
  return label === source?.label ? {} : { label }
}
