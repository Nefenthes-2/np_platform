import { freeLabel, namePicker } from '../shared/npc-names.js'
import { autoIds } from './entity-library.js'
import { catalogue, entityLabel } from './model.js'
import { input, labeled, stack } from './ui.js'
import { word as w } from './map-words.js'

export function projectNames(source) {
  return Array.from(catalogue(source).keys(), id => entityLabel(source, id))
}

export function instanceName(source, label) {
  return freeLabel(label, projectNames(source))
}

export function suggestNames(source, field, base, extra) {
  return namePicker({ field, base, used: projectNames(source), language: w('ru', 'en'), buttonClass: 'mk-button', ...extra })
}

// The proposed IDs deliberately ignore generated names. Changing the first
// ID can move it into a gap which would otherwise be used by a later copy.
export function seriesIds(reserved, first, count) {
  const keys = [first]
  for (let i = 0; keys.length < count; ++i) {
    const id = 'entity_' + i
    if (id !== first && !reserved.has(id)) keys.push(id)
  }
  return keys
}

export function instanceNames(source, key, field, base, many) {
  const count = many && input('1', '', 'number')
  const reserved = many && autoIds(source)
  const ids = n => seriesIds(reserved, key.value.trim(), n)
  const picker = suggestNames(source, field, base, { count, marks: many ? ids : undefined })
  if (!many) return { node: picker.node, read: () => undefined }
  count.min = '1'
  count.max = '64'
  count.step = '1'
  count.dataset.npcCount = ''
  key.addEventListener('input', picker.refresh)
  const amount = labeled(w('Экземпляров · 1–64', 'Copies · 1–64'), count)
  amount.setAttribute('translate', 'no')
  return {
    node: stack(amount, picker.node),
    read() {
      const labels = picker.read()
      return labels && ids(labels.length).map((id, i) => ({ id, label: labels[i] }))
    },
  }
}
