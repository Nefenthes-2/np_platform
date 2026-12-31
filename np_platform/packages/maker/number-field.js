import { numberEdit, numberError, numberText } from '../shared/number-edit.js'
import { check, get, own } from './model.js'
import { valueControl } from './script-controls.js'
import { word as w } from './map-words.js'
import { el, hint, input, stack, toggle } from './ui.js'

export const numberType = type => type === 'Number' || type === 'Number?'

// Keep authoring expressions, rule constants and nested lists on their
// existing editors. A relative operation needs a specific initial value.
export function entityValue(source, def, value) {
  return numberType(def.type) ? numberField(def.type, [value], [def]) : valueControl(source, def.type, value)
}

export function numberField(type, values, limits, labels = []) {
  const mixed = values.some(n => n !== values[0])
  const control = input(mixed ? '' : numberText(values[0]), mixed ? w('Разные значения', 'Mixed values') : '0')
  const none = type === 'Number?' && toggle('Пусто', !mixed && values[0] == null)
  const help = hint(w('+5, -7, *2, /3 · =-7 задаёт число', '+5, -7, *2, /3 · =-7 sets a number'))
  const result = el('output', 'mk-number-result')
  const node = stack(control, none && none.node, help, result)
  if (labels.length > 5) result.tabIndex = 0
  node.classList.add('mk-number-field')
  result.dataset.numberPreview = ''
  result.setAttribute('translate', 'no')
  result.setAttribute('aria-live', 'polite')
  control.dataset.numberEdit = ''
  control.setAttribute('aria-description', help.textContent)
  control.dataset.npHint = help.textContent
  control.autocomplete = 'off'
  control.spellcheck = false
  const prefix = i => labels.length > 1 ? labels[i] + ' · ' : ''
  function readAll() {
    return values.map((value, i) => {
      if (none?.value) return null
      try { return numberEdit(control.value, value, limits[i]) }
      catch (error) {
        throw Error(prefix(i) + numberError(error, w(text => text, 'en')))
      }
    })
  }
  function preview() {
    control.disabled = !!none?.value
    control.removeAttribute('aria-invalid')
    try {
      const after = readAll()
      result.textContent = after.map((n, i) => prefix(i) + (values[i] ?? '—') + ' → ' + (n ?? '—')).join('\n')
      result.classList.remove('mk-number-error')
    } catch (error) {
      result.textContent = error.message
      result.classList.add('mk-number-error')
      control.setAttribute('aria-invalid', 'true')
    }
  }
  control.addEventListener('input', preview)
  if (none) {
    control.disabled = none.value
    none.control.addEventListener('change', preview)
  }
  return { node, control, readAll, read: () => readAll()[0] }
}

// A dynamic min/max may be evaluated only by the complete project. NP Script
// can clamp an initial value without reporting an error. Reject the entire
// operation before recording it if the resulting value differs from preview.
export function checkNumbers(inspection, id, fields) {
  const actual = get(inspection?.entities, id)?.fields
  if (!actual) return
  for (const [key, number] of Object.entries(fields)) {
    if (!Number.isFinite(number) || !own(actual, key)) continue
    check(actual[key] === number, id + ' · ' + key + ' · ' +
      w('Правила ограничивают значение', 'Rules limit the value') + ' · ' + number + ' → ' + actual[key])
  }
}
