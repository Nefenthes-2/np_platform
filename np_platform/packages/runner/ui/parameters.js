import { t } from '../locale.js'
import { changeNumber, numberNotice, numberPreview, numberText } from './workshop-number.js'
import { box, button, editor, el, input, note, span } from './widgets.js'

// Определение приходит с представлением ведущего. Значение и границы
// могут меняться в ходе игры, даже пока ведущий вводит число.
export function parameterAt(view, index) {
  const item = view?.role === 'gm' && view.parameters?.[index]
  if (!item) return
  const { id, field, min, max } = item
  const entity = view.entities[id], info = entity?.fieldInfo?.[field]
  if (!info || !Object.hasOwn(entity.fields, field) ||
    (entity.editable && !entity.editable.includes(field))) return
  const value = entity.fields[field]
  const valid = info.type === 'Number' && Number.isFinite(value) ||
    info.type === 'Boolean' && typeof value === 'boolean' ||
    info.type === 'String' && typeof value === 'string'
  if (!valid) return
  return {
    id, field, type: info.type, value, owner: entity.label || id,
    label: item.label || info.label || field, hint: item.hint,
    min: Number.isFinite(min) ? min : undefined, max: Number.isFinite(max) ? max : undefined,
  }
}

function bounds({ min, max }) {
  if (min != null && max != null) return t('от {min} до {max}', { min, max })
  if (min != null) return t('от {min}', { min })
  return max != null ? t('до {max}', { max }) : ''
}

export function parameterError(item, value) {
  if (item.type === 'Number') {
    if (!Number.isFinite(value)) return t('Введите число.')
    if (value < item.min || value > item.max) return t('Введите число {range}.', { range: bounds(item) })
  }
  if (item.type === 'Boolean' && typeof value !== 'boolean') return t('Выберите «Да» или «Нет».')
  if (item.type === 'String' && typeof value !== 'string') return t('Введите текст.')
}

function display(value) {
  if (typeof value === 'boolean') return value ? t('Да') : t('Нет')
  return typeof value === 'string' ? t('«{value}»', { value }) : String(value)
}

function control(view, item) {
  if (item.type === 'String' && /[\r\n]/.test(item.value)) {
    const field = el('textarea')
    field.rows = 3
    field.value = item.value
    return { field, read: () => field.value }
  }
  if (item.type === 'Number') return { field: input(numberText(item.value)) }
  return editor(view, item.type, item.value)
}

function rowFor(index, initial, status, dispatch) {
  const { view } = status()
  const { sessionId } = view
  const { field, read } = control(view, initial)
  let baseline = initial
  const numeric = initial.type === 'Number'
  const preview = numeric && numberPreview(field, () => [baseline])
  const current = span('rn-parameter-value'), range = span('rn-muted')
  const submit = button(t('Применить'), 'check')
  submit.type = 'submit'
  submit.setAttribute('aria-description', initial.owner + ' · ' + initial.label)
  const feedback = box('rn-parameter-feedback')
  feedback.setAttribute('role', 'status')
  const title = el('label', 'rn-parameter-title', initial.label)
  title.htmlFor = field.id = 'rn-parameter-' + crypto.randomUUID()
  const row = el('form', 'rn-parameter',
    box('rn-line rn-wrap', title, span('rn-muted', initial.owner)),
    initial.hint && note(initial.hint),
    box('rn-line rn-wrap', current, range),
    box('rn-form-row', field, submit), preview?.node, feedback)
  row.dataset.parameter = index
  row.noValidate = true

  let revision = view.revision, edited = false, pending = false, changes = 0
  function message(text, error = false) {
    feedback.textContent = text
    feedback.classList.toggle('rn-negative', error)
    feedback.classList.toggle('rn-good', !error)
  }
  function review(stale) {
    submit.dataset.npHint = submit.querySelector('.rn-caption').textContent = stale ? t('Сверить') : t('Применить')
    if (stale) message(t('Партия изменилась. Ввод сохранён. Нажмите «Сверить», чтобы проверить новое значение.'), true)
  }
  function refresh() {
    const now = status().view
    const item = parameterAt(now, index)
    if (!item || now.sessionId !== sessionId || item.id !== initial.id ||
        item.field !== initial.field || item.type !== initial.type) {
      field.disabled = submit.disabled = true
      message(t('Параметр больше недоступен. Откройте список заново.'), true)
      return
    }
    current.textContent = t('Сейчас · {value}', { value: display(item.value) })
    const limit = bounds(item)
    range.textContent = limit ? t('Допустимо {range}', { range: limit }) : ''
    field.setAttribute('aria-description', [initial.owner, initial.hint, current.textContent, range.textContent].filter(Boolean).join('. '))
    if (item.type === 'Number') {
      for (const key of ['min', 'max']) {
        if (item[key] == null) field.removeAttribute(key)
        else field[key] = item[key]
      }
    }
    if (!pending && now.revision !== revision) {
      if (edited) review(true)
      else {
        revision = now.revision
        if (numeric) {
          baseline = item
          field.value = numberText(item.value)
          preview.reset()
        } else if (read() !== item.value) field.value = item.value
        message('')
      }
    }
    return item
  }
  field.addEventListener('input', () => {
    changes++
    edited = true
    if (!numeric) field.removeAttribute('aria-invalid')
    if (revision === status().view.revision) message('')
  })
  row.addEventListener('submit', async event => {
    event.preventDefault()
    if (pending || submit.disabled) return
    const item = refresh()
    if (!item) return
    if (revision !== status().view.revision) {
      revision = status().view.revision
      baseline = item
      if (numeric) preview.show()
      review(false)
      message(t('Сейчас в партии {value}. Проверьте ввод и нажмите «Применить».', { value: display(item.value) }))
      field.focus()
      return
    }
    let value, error
    try {
      value = numeric ? changeNumber(field.value, { value: item.value }) : read()
      error = parameterError(item, value)
    } catch (reason) { error = reason.message }
    if (error) {
      field.setAttribute('aria-invalid', 'true')
      message(error, true)
      field.focus()
      return
    }
    if (value === item.value) {
      edited = false
      return message(t('Значение не изменилось.'))
    }
    const change = changes
    pending = true
    submit.setAttribute('aria-disabled', 'true')
    message(t('Применяем…'))
    const amount = numeric ? { expression: field.value.trim() } : { value }
    const result = await dispatch({ kind: 'set', actor: item.id, field: item.field, ...amount, sessionId, revision })
    pending = false
    submit.removeAttribute('aria-disabled')
    if (result?.ok && changes === change) edited = false
    const latest = refresh()
    if (!latest) return
    if (result?.ok && !edited) message(t('Применено · {value}', { value: display(latest.value) }))
    else if (result?.code === 'STALE') review(true)
    else if (!result?.ok) message(numberNotice(result?.message) || t('Нет подтверждения. Проверьте текущее значение перед повтором.'), true)
  })
  refresh()
  return { row, refresh, match: [initial.label, initial.owner, initial.field, initial.hint].join(' ').toLocaleLowerCase() }
}

export function showParameters({ show, close, status, dispatch, back }) {
  const { view } = status()
  if (view?.role !== 'gm' || !view.parameters?.length) return close()
  const rows = view.parameters.map((_, i) => {
    const item = parameterAt(view, i)
    return item && rowFor(i, item, status, dispatch)
  }).filter(Boolean)
  const list = box('rn-parameter-list', ...rows.map(item => item.row))
  const parts = [box('rn-line rn-wrap', button(t('Назад'), 'back', back),
    note(t('Каждое значение применяется отдельно.')))]
  if (rows.length > 6) {
    const search = input('', 'search', t('Название, объект или подсказка'))
    search.setAttribute('aria-label', t('Поиск по параметрам'))
    search.addEventListener('input', () => {
      const term = search.value.toLocaleLowerCase().trim()
      const visible = rows.filter(item => item.match.includes(term))
      list.replaceChildren(...visible.map(item => item.row))
      if (!visible.length) list.append(note(t('Ничего не найдено. Измените запрос.')))
    })
    parts.push(search)
  }
  if (!rows.length) list.append(note(t('Доступных параметров нет.')))
  show('parameters', t('Параметры партии'), ...parts, list)
  return () => {
    if (status().view?.role !== 'gm') return close()
    for (const item of rows) item.refresh()
  }
}
