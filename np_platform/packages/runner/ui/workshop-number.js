import { t } from '../locale.js'
import { numberEdit, numberEditEnglish, numberError } from '../../shared/number-edit.js'
export { numberText } from '../../shared/number-edit.js'

export function numberNotice(message) {
  if (typeof message !== 'string') return message
  if (Object.hasOwn(numberEditEnglish, message) || message === 'Выберите числовое поле.' ||
      message === 'Правило изменило результат. Проверьте ограничения поля и эффекты.') return t(message)
  const limit = /^(Минимум|Максимум) (-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)$/i.exec(message)
  if (limit) return t(limit[1]) + ' ' + limit[2]
  const clamp = /^Правила ограничивают начальное значение «(.+)»\.$/.exec(message)
  return clamp ? t('Правила ограничивают начальное значение «{field}».', { field: clamp[1] }) : message
}

// Only the current view knows which bounds this GM is allowed to see.
// The host still checks the expression against every actual target.
export function numberRow(view, entity, field) {
  const limits = view.parameters?.find(p => p.id === entity.id && p.field === field)
    ?? entity.fieldInfo?.[field] ?? {}
  return { label: entity.label || entity.id, value: entity.fields[field], min: limits.min, max: limits.max }
}

export function changeNumber(raw, row) {
  try { return numberEdit(raw, row.value, row) }
  catch (error) {
    const message = numberError(error, t)
    throw Error(row.label ? row.label + ' · ' + message : message)
  }
}

let previewId = 0

// A text field accepts the leading operator and the comma decimal separator.
// Keep the original value separate, including while editing a negative literal.
export function numberPreview(input, rows, { optional = false, sample = false } = {}) {
  const node = document.createElement('span')
  node.className = 'rn-number-result'
  node.dataset.numberPreview = ''
  node.id = 'rn-number-' + ++previewId
  node.setAttribute('aria-live', 'polite')
  input.type = 'text'
  input.dataset.numberEdit = ''
  input.spellcheck = false
  input.setAttribute('aria-describedby', node.id)
  const tip = t('+5, -7, *2, /3 · =-7 задаёт число')
  input.dataset.npHint = tip
  let dirty = false
  function refresh() {
    const raw = input.value.trim()
    const lines = []
    let error = false
    if (!input.disabled && dirty) {
      for (const row of rows()) {
        const name = row.label ? row.label + ' · ' : ''
        const before = row.value ?? '—'
        try {
          const value = !raw && optional ? '—' : changeNumber(raw, row)
          lines.push(name + before + ' → ' + value)
        } catch (reason) {
          error = true
          lines.push(reason.message)
          if (!sample) break
        }
      }
    }
    node.replaceChildren()
    const bad = error && !sample
    node.classList.toggle('rn-negative', bad)
    if (bad) input.setAttribute('aria-invalid', 'true')
    else input.removeAttribute('aria-invalid')
    if (input.disabled) return
    if (lines.length) {
      const result = document.createElement('span')
      result.textContent = (sample ? t('Примеры на карте') + '\n' : '') + lines.join('\n')
      node.append(result)
    }
    const help = document.createElement('span')
    help.className = 'rn-number-tip'
    help.textContent = tip
    node.append(help)
  }
  function show() { dirty = true; refresh() }
  function reset() { dirty = false; refresh() }
  input.addEventListener('input', show)
  refresh()
  return { node, refresh, reset, show }
}
