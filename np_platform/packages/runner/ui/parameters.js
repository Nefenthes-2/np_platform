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
  return [min != null && 'от ' + min, max != null && 'до ' + max].filter(Boolean).join(' ')
}

export function parameterError(item, value) {
  if (item.type === 'Number') {
    if (!Number.isFinite(value)) return 'Введите число.'
    if (value < item.min || value > item.max) return 'Введите число ' + bounds(item) + '.'
  }
  if (item.type === 'Boolean' && typeof value !== 'boolean') return 'Выберите «Да» или «Нет».'
  if (item.type === 'String' && typeof value !== 'string') return 'Введите текст.'
}

function display(value) {
  if (typeof value === 'boolean') return value ? 'Да' : 'Нет'
  return typeof value === 'string' ? '«' + value + '»' : String(value)
}

function control(view, item) {
  if (item.type === 'String' && /[\r\n]/.test(item.value)) {
    const field = el('textarea')
    field.rows = 3
    field.value = item.value
    return { field, read: () => field.value }
  }
  return editor(view, item.type, item.value)
}

function rowFor(index, initial, status, dispatch) {
  const { view } = status()
  const { sessionId } = view
  const { field, read } = control(view, initial)
  const current = span('rn-parameter-value'), range = span('rn-muted')
  const submit = button('Применить', 'check')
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
    box('rn-form-row', field, submit), feedback)
  row.dataset.parameter = index
  row.noValidate = true

  let revision = view.revision, edited = false, pending = false, changes = 0
  function message(text, error = false) {
    feedback.textContent = text
    feedback.classList.toggle('rn-negative', error)
    feedback.classList.toggle('rn-good', !error)
  }
  function review(stale) {
    submit.title = submit.querySelector('.rn-caption').textContent = stale ? 'Сверить' : 'Применить'
    if (stale) message('Партия изменилась. Ввод сохранён. Нажмите «Сверить», чтобы проверить новое значение.', true)
  }
  function refresh() {
    const now = status().view
    const item = parameterAt(now, index)
    if (!item || now.sessionId !== sessionId || item.id !== initial.id ||
        item.field !== initial.field || item.type !== initial.type) {
      field.disabled = submit.disabled = true
      message('Параметр больше недоступен. Откройте список заново.', true)
      return
    }
    current.textContent = 'Сейчас · ' + display(item.value)
    const limit = bounds(item)
    range.textContent = limit ? 'Допустимо ' + limit : ''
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
        if (read() !== item.value) field.value = item.value
        message('')
      }
    }
    return item
  }
  field.addEventListener('input', () => {
    changes++
    edited = true
    field.removeAttribute('aria-invalid')
    if (revision === status().view.revision) message('')
  })
  row.addEventListener('submit', async event => {
    event.preventDefault()
    if (pending || submit.disabled) return
    const item = refresh()
    if (!item) return
    if (revision !== status().view.revision) {
      revision = status().view.revision
      review(false)
      message('Сейчас в партии ' + display(item.value) + '. Проверьте ввод и нажмите «Применить».')
      field.focus()
      return
    }
    const value = read(), error = parameterError(item, value)
    if (error) {
      field.setAttribute('aria-invalid', 'true')
      message(error, true)
      field.focus()
      return
    }
    if (value === item.value) {
      edited = false
      return message('Значение не изменилось.')
    }
    const change = changes
    pending = true
    submit.setAttribute('aria-disabled', 'true')
    message('Применяем…')
    const result = await dispatch({ kind: 'set', actor: item.id, field: item.field, value, sessionId, revision })
    pending = false
    submit.removeAttribute('aria-disabled')
    if (result?.ok && changes === change) edited = false
    const latest = refresh()
    if (!latest) return
    if (result?.ok && !edited) message('Применено · ' + display(latest.value))
    else if (result?.code === 'STALE') review(true)
    else if (!result?.ok) message(result?.message || 'Нет подтверждения. Проверьте текущее значение перед повтором.', true)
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
  const parts = [box('rn-line rn-wrap', button('Назад', 'back', back),
    note('Каждое значение применяется отдельно.'))]
  if (rows.length > 6) {
    const search = input('', 'search', 'Название, объект или подсказка')
    search.setAttribute('aria-label', 'Поиск по параметрам')
    search.addEventListener('input', () => {
      const term = search.value.toLocaleLowerCase().trim()
      const visible = rows.filter(item => item.match.includes(term))
      list.replaceChildren(...visible.map(item => item.row))
      if (!visible.length) list.append(note('Ничего не найдено. Измените запрос.'))
    })
    parts.push(search)
  }
  if (!rows.length) list.append(note('Доступных параметров нет.'))
  show('parameters', 'Параметры партии', ...parts, list)
  return () => {
    if (status().view?.role !== 'gm') return close()
    for (const item of rows) item.refresh()
  }
}
