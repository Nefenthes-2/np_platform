import { t } from '../locale.js'
import { box, button, el, head, input, label, note, select, span } from './widgets.js'

export function modifierCommand(entry, view) {
  const cmd = entry.command
  if (view?.role !== 'gm' || entry.kind !== 'modifier' || cmd?.kind !== entry.kind) return entry.text
  const hero = view.entities[cmd.actor]
  const row = hero?.actions?.find(a => a.name === cmd.action) ?? hero?.modifiers?.find(a => a.name === cmd.action)
  const names = { actor: hero?.label ?? cmd.actor, action: row?.label ?? cmd.action }
  if (cmd.by === null) return t('{actor} · {action} · поправка снята', names)
  const by = (cmd.by < 0 ? '−' : '+') + Math.abs(cmd.by)
  return t('{actor} · {action} · поправка {by}', { ...names, by }) + (cmd.reason ? ' · ' + cmd.reason : '')
}

export function modifierText(item) {
  if (!item || !item.by) return ''
  return item.base + (item.by < 0 ? ' − ' : ' + ') + Math.abs(item.by) + ' = ' + item.total +
    (item.reason ? ' · ' + item.reason : '')
}

// A private one-off roll sends only the die to the host. A delayed answer
// must not clear input the GM has already prepared for the next roll.
export function manualModifier(offset) {
  const reason = input('', 'text', t('Например, помощь напарника'))
  reason.maxLength = 120
  reason.name = 'modifierReason'
  const node = label(t('Причина поправки · только для себя'), reason)
  node.classList.add('rn-manual-reason')
  let version = 0
  function sync() {
    version++
    node.hidden = reason.disabled = !offset.valueAsNumber
  }
  offset.addEventListener('input', sync)
  reason.addEventListener('input', sync)
  sync()
  function capture() {
    const current = version
    const text = reason.disabled ? '' : reason.value.trim()
    return {
      commit(caption) {
        if (version === current) {
          reason.value = ''
          offset.value = '0'
          offset.dispatchEvent(new Event('input', { bubbles: true }))
        }
        return text ? caption + ' · ' + text : caption
      },
    }
  }
  return { node, capture }
}

function signed(value) {
  const text = value.trim().replace(/^−/u, '-')
  return /^[+-]?\d{1,4}$/u.test(text) ? Number(text) : 0
}

export function sheetModifiers(entity, view, { show, close, send, status, sheet }) {
  const rows = [...(entity.actions ?? []).filter(row => row.modifier), ...(entity.modifiers ?? [])]
  if (!rows.length) return []
  const gm = view.role === 'gm'
  const parts = [head(t('Следующая проверка'))]
  const actor = entity.id
  const fieldLabel = item => entity.fieldInfo[item.field].label
  const visibility = [
    ['gm', t('Только ведущему')], ['owner', t('Ведущему и владельцу')], ['public', t('Всем, кто видит проверку')],
  ]
  function back() {
    const current = status().view?.entities[actor]
    return current ? sheet(current) : close()
  }
  function edit(initial) {
    const form = el('form', 'rn-form rn-modifier-form')
    const action = select(rows.map(row => [row.name, row.label]), initial.name)
    const by = input('', 'text', '+2')
    by.maxLength = 5
    by.required = true
    const reason = input('', 'text', t('Например, помощь напарника'))
    reason.maxLength = 120
    const access = select(visibility)
    const preview = box('rn-modifier-preview')
    preview.setAttribute('role', 'status')
    const error = box('rn-negative')
    error.setAttribute('role', 'alert')
    const apply = button(t('Назначить'), 'check', null, 'rn-primary')
    apply.type = 'submit'
    const remove = button(t('Снять поправку'), 'minus', () => submit(true))
    for (const [key, node] of Object.entries({ action, by, reason, visibility: access, save: apply, remove, preview }))
      node.dataset.modifier = key
    const presets = [-2, -1, 1, 2].map(value => button((value > 0 ? '+' : '−') + Math.abs(value), '', () => {
      by.value = String(value)
      by.dispatchEvent(new Event('input', { bubbles: true }))
      by.select()
    }))
    const row = () => rows[action.selectedIndex]
    let waiting = false
    function update() {
      const item = row().modifier, delta = signed(by.value)
      const valid = delta && Number.isFinite(item.base + delta) && item.base + delta !== item.base
      const math = valid ? modifierText({ base: item.base, by: delta, total: item.base + delta }) : String(item.base)
      preview.textContent = fieldLabel(item) + ' · ' + math
      if (!valid && by.value) preview.append(note(t('Введите целое число от −9999 до 9999, кроме нуля.')))
      apply.disabled = waiting || !valid
      remove.hidden = !item.by
      for (const node of [remove, by, reason, action, access, ...presets]) node.disabled = waiting
    }
    function choose() {
      const item = row().modifier
      by.value = item.by ? String(item.by) : ''
      reason.value = item.reason ?? ''
      access.value = item.visibility ?? 'gm'
      apply.querySelector('.rn-caption').textContent = item.by ? t('Заменить') : t('Назначить')
      update()
    }
    async function submit(cancel) {
      if (waiting || (cancel ? remove.hidden : apply.disabled)) return
      const cmd = {
        kind: 'modifier', actor, action: action.value, by: cancel ? null : signed(by.value),
        revision: view.revision, sessionId: view.sessionId,
      }
      if (!cancel) {
        cmd.visibility = access.value
        if (reason.value.trim()) cmd.reason = reason.value.trim()
      }
      waiting = true
      error.replaceChildren()
      update()
      try {
        const answer = await send(cmd)
        if (!answer?.ok && form.isConnected) error.textContent = answer?.code === 'STALE'
          ? t('Партия изменилась. Вернитесь к листу и проверьте значения.')
          : answer?.code === 'MODIFIER' ? t(answer.message) : answer?.message || t('Не удалось изменить поправку. Повторите попытку.')
      } catch (failure) {
        error.textContent = failure.message
      } finally {
        waiting = false
        update()
      }
    }
    form.append(label(t('Действие героя'), action),
      box('rn-modifier-values', label(t('Поправка ±'), by), box('rn-line rn-wrap', ...presets)), preview,
      label(t('Причина · необязательно'), reason), label(t('Кому видны расчёт и причина'), access),
      note(t('Поправка действует один раз. Отказ и прогноз её сохраняют. Значение поля не меняется.')),
      note(t('Закрытые действия и поля останутся скрытыми.')), error,
      box('rn-line rn-wrap', button(t('Назад'), 'back', back), remove, apply))
    action.addEventListener('change', choose)
    by.addEventListener('input', update)
    form.addEventListener('submit', event => { event.preventDefault(); submit(false) })
    choose()
    show('modifier', t('Поправка к проверке') + ' · ' + entity.label, form)
    by.focus()
    by.select()
  }
  for (const row of rows) {
    const item = row.modifier
    if (!item.by) continue
    const card = box('rn-modifier-card', box('rn-line', el('strong', '', row.label),
      gm && button('', 'edit', () => edit(row), 'rn-flat rn-push', t('Правка · {title}', { title: row.label }))),
    span('', fieldLabel(item) + ' · ' + modifierText(item)),
    gm && note(visibility.find(([key]) => key === item.visibility)[1]))
    card.dataset.modifier = 'entry'
    parts.push(card)
  }
  if (gm) {
    const add = button(t('Поправка к проверке'), 'dice', () => edit(rows.find(row => !row.modifier.by) ?? rows[0]))
    add.dataset.modifier = 'open'
    parts.push(add)
  }
  return parts
}
