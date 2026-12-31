import { t } from '../locale.js'
import { sheetModifiers } from './modifiers.js'
import { box, button, el, head, input, label, note, select, span } from './widgets.js'

function slotFor(entity) {
  const used = new Set(entity.rulings?.map(item => item.slot))
  let slot = 0
  while (used.has(slot)) slot++
  return slot
}

export function sheetRulings(entity, view, controls) {
  const { show, close, send, status, sheet } = controls
  const modifiers = sheetModifiers(entity, view, controls)
  const gm = view.role === 'gm'
  const cards = entity.rulings ?? []
  if (!gm && !cards.length) return modifiers
  const kinds = { item: t('Предмет'), effect: t('Состояние'), note: t('Заметка') }
  const access = { gm: t('Только ведущему'), owner: t('Ведущему и владельцу'), public: t('Всем, кто видит объект') }
  const actor = entity.id
  const next = slotFor(entity)
  const parts = [...modifiers, head(t('Записи ведущего'))]
  const back = () => {
    const current = status().view?.entities[actor]
    return current ? sheet(current) : close()
  }
  function edit(initial) {
    const slot = initial?.slot ?? next
    const form = el('form', 'rn-ruling-form')
    const kind = select(Object.entries(kinds), initial?.kind ?? 'item')
    const title = input(initial?.title, 'text', t('Например, связка ключей'))
    const text = el('textarea')
    text.rows = 2
    text.maxLength = 480
    text.value = initial?.text ?? ''
    title.maxLength = 64
    title.required = true
    const quantity = input(initial?.quantity ?? 1, 'number')
    quantity.min = 1
    quantity.max = 99999
    quantity.required = true
    const count = label(t('Количество'), quantity)
    const visibility = select(Object.entries(access), initial?.visibility ?? 'gm')
    const numbers = (entity.editable ?? []).filter(name =>
      Number.isFinite(entity.fields[name]) && ['Number', 'Number?'].includes(entity.fieldInfo[name]?.type))
    const field = select([['', t('Без изменения полей')], ...numbers.map(name =>
      [name, entity.fieldInfo[name].label + ' (' + entity.fields[name] + ')'])])
    const by = input(1, 'number')
    by.step = 'any'
    const delta = label(t('Прибавить или вычесть'), by)
    const result = note('')
    result.setAttribute('aria-live', 'polite')
    const error = el('p', 'rn-ruling-error')
    error.setAttribute('role', 'alert')
    for (const [name, control] of Object.entries({ kind, title, quantity, visibility, text, field, by }))
      control.dataset.ruling = name
    const operate = button(initial ? t('Сохранить') : t('Добавить'), 'check', null, 'rn-primary')
    operate.type = 'submit'
    operate.dataset.ruling = 'save'
    const footer = box('rn-line rn-wrap', button(t('Назад'), 'back', back), operate)
    const quantityRow = box('rn-line', label(t('Вид'), kind), count)
    form.append(quantityRow, label(t('Название'), title), label(t('Подробности'), text), label(t('Кому показывать запись'), visibility))
    if (!initial && numbers.length) form.append(label(t('Изменить значение поля'), field), delta, result)
    form.append(error, footer)
    function preview() {
      count.hidden = quantity.disabled = kind.value !== 'item'
      delta.hidden = by.disabled = !field.value
      by.required = !!field.value
      const value = entity.fields[field.value]
      const target = value + by.valueAsNumber
      const valid = by.valueAsNumber && Number.isFinite(target) && target !== value
      result.textContent = !field.value ? t('Количество и текст учитывает ведущий вручную.') : !valid
        ? t('Укажите ненулевую поправку со знаком.')
        : t('{value} → {target}. Правила применят изменение один раз. Видимость поля сохранится. Удаление записи поправку не отменит.',
          { value, target })
      operate.disabled = !!field.value && !valid
    }
    form.addEventListener('input', preview)
    preview()
    const commit = async card => {
      if (operate.disabled) return
      const cmd = { kind: 'ruling', actor, slot, card, sessionId: view.sessionId, revision: view.revision }
      if (!initial && field.value) cmd.change = { field: field.value, by: by.valueAsNumber }
      operate.disabled = true
      try {
        const response = await send(cmd)
        if (!response?.ok && form.isConnected) error.textContent =
          response?.code === 'STALE' ? t('Партия изменилась. Вернитесь к листу и проверьте значения.') :
          response?.message ?? t('Запись не сохранена. Проверьте соединение и повторите.')
      } finally { preview() }
    }
    form.addEventListener('submit', event => {
      event.preventDefault()
      if (!title.value.trim()) { title.focus(); return }
      commit({ kind: kind.value, title: title.value.trim(), text: text.value.trim(), visibility: visibility.value,
        quantity: kind.value === 'item' ? quantity.valueAsNumber : 1 })
    })
    if (initial) {
      const remove = button(t('Убрать'), 'minus', () => {
        const confirm = button(t('Убрать запись'), 'check', () => commit(null), 'rn-primary')
        confirm.dataset.ruling = 'confirm'
        show('confirm', t('Убрать «{title}»?', { title: initial.title }),
          note(t('Поля героя останутся без изменений.')), box('rn-line', button(t('Отмена'), 'back', back), confirm))
      })
      remove.dataset.ruling = 'remove'
      footer.insertBefore(remove, operate)
    }
    show('ruling', (initial ? t('Правка') : t('Новая запись')) + ' · ' + entity.label, form)
    title.focus()
  }
  for (const card of cards) {
    const mark = card.kind === 'item' ? ' × ' + card.quantity : ''
    const row = box('rn-ruling-card', box('rn-line', el('strong', '', card.title + mark),
      gm && button('', 'edit', () => edit(card), 'rn-flat rn-push', t('Правка · {title}', { title: card.title }))),
    span('rn-note', kinds[card.kind] + (gm ? ' · ' + access[card.visibility] : '')),
    card.text && el('p', '', card.text))
    row.dataset.ruling = 'entry'
    parts.push(row)
  }
  if (gm && next < 32) {
    const add = button(t('Добавить запись'), 'plus', () => edit())
    add.dataset.ruling = 'add'
    parts.push(add)
  } else if (gm) parts.push(note(t('На листе 32 записи. Для новой уберите одну из старых.')))
  return parts
}
