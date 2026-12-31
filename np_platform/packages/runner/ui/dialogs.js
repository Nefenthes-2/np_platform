import { modeLabel, roomNotice, t } from '../locale.js'
import { manualModifier, modifierText, modifierCommand } from './modifiers.js'
import { sheetRulings } from './rulings.js'
import { playerView } from './player-view.js'
import { roomHub } from './room-hub.js'
import { rulesDialog } from './editions.js'
import { showParameters } from './parameters.js'
import { changeNumber, numberPreview, numberRow, numberText } from './workshop-number.js'
import { showExcursion } from './excursion.js'
import { bindingPanel, hexKeyHint, keyLabel } from './bindings.js'
import { isHex } from '../../engine/grid.js'
import { labelModes } from './cell-labels.js'
import { travelTitle } from './travel-log.js'
import { box, button, editor, el, fieldFinder, head, icon, input, label, note, optionFinder, portrait, readable, select, span } from './widgets.js'

// A grant transfer can change the same field several times in one action.
// The compact GM log needs the final value before it limits the visible rows.
function actionSummary(entry, view) {
  const fields = new Map()
  for (const receipt of entry.receipts) {
    for (const { id, field, before, after } of receipt.changes ?? []) {
      const key = JSON.stringify([id, field])
      const current = fields.get(key)
      if (current) {
        current.after = after
        current.repeated = true
      } else if (Number.isFinite(before)) fields.set(key, { id, field, before, after, repeated: false })
    }
  }
  return [...fields.values()].filter(({ id, field, before, after, repeated }) =>
    Number.isFinite(after) && before !== after &&
    (repeated || id !== entry.command?.actor || view.entities[id]?.fieldInfo?.[field]?.maxField))
    .sort((a, b) => Number(b.repeated) - Number(a.repeated)).slice(0, 3)
}

function travelRow(group, view, full, members, opened, turns) {
  const text = travelTitle(group, view)
  const phrase = () => turns?.phrase(view, text) ?? span('', text)
  const rev = span('rn-rev', group.revision)
  if (!full) return box('rn-log-row rn-travel-run', box('rn-log-title', rev, phrase()))
  const first = group.entries[0].revision
  const list = box('rn-travel-history')
  const toggle = button('', '', () => {
    if (opened.has(first)) opened.delete(first)
    else opened.set(first, 40)
    render()
  }, 'rn-flat')
  toggle.dataset.travelStart = first
  const more = button(t('Ещё'), '', () => {
    opened.set(first, opened.get(first) + 40)
    render()
    ;(more.isConnected ? more : toggle).focus({ preventScroll: true })
  }, 'rn-flat')
  const row = box('rn-log-row rn-travel-run', box('rn-log-title', rev, toggle), list)
  function render() {
    const n = opened.get(first) ?? 0
    toggle.replaceChildren(n ? '▾ ' : '▸ ', phrase())
    toggle.setAttribute('aria-expanded', String(n > 0))
    toggle.dataset.npHint = n ? t('Свернуть перемещения') : t('Показать перемещения')
    list.hidden = !n
    list.replaceChildren()
    if (!n) return
    const items = group.entries.slice(-n).reverse()
    for (const e of items) list.append(journalRow(e, view, true, members, opened, turns))
    if (n < group.entries.length) list.append(more)
  }
  render()
  return row
}

// Use only the command supplied in this viewer's journal. Project messages
// and filtered player entries must never be treated as translation keys.
export function journalText(entry) {
  const cmd = entry.command
  if (!cmd || cmd.kind !== entry.kind) return entry.text
  if (cmd.kind === 'paint') {
    const cost = cmd.cost === undefined ? '' : t(' · цена {cost}', { cost: cmd.cost })
    const material = cmd.material === undefined ? '' : t(' · материал {material}', { material: cmd.material })
    return t('Ведущий изменил клетки · {count}', { count: cmd.cells.length }) + cost + material
  }
  if (cmd.kind === 'stamp')
    return t('Ведущий создал копии «{source}» · {count}', { source: cmd.source, count: cmd.count ?? cmd.cells.length })
  if (cmd.kind === 'undoBrush') return t('Ведущий отменил последний штрих')
  if (cmd.kind === 'batch') {
    const count = cmd.actors.length
    if (cmd.op === 'hide') return t('Ведущий скрыл объекты · {count}', { count })
    if (cmd.op === 'show') return t('Ведущий открыл объекты · {count}', { count })
    if (cmd.op === 'erase') return t('Ведущий удалил копии · {count}', { count })
    if (cmd.op === 'set') return t('Ведущий изменил поле «{field}» · {count}', { field: cmd.field, count })
  }
  return entry.text
}

export function journalRow(entry, view, full = false, members = [], opened = new Map(), turns) {
  if (entry.kind === 'travelGroup') return travelRow(entry, view, full, members, opened, turns)
  const name = id => turns?.name(view, id) ?? view.entities[id]?.label ?? ''
  let text = entry.kind === 'modifier' ? modifierCommand(entry, view) : journalText(entry)
  const player = entry.command?.player
  if (entry.kind === 'assign' && player) {
    const name = members.find(m => m.id === player)?.name ?? (player.startsWith('local:') ? player.slice(6) : t('прежний игрок'))
    text = t('{actor} — управляет {name}', { actor: view.entities[entry.command.actor]?.label ?? entry.command.actor, name })
  }
  const title = box('rn-log-title', span('rn-rev', entry.revision),
    turns?.phrase(view, text, entry.actor ?? entry.command?.actor) ?? span('', text))
  const row = box('rn-log-row', title)
  if (entry.modifier) row.append(box('rn-change', modifierText(entry.modifier)))
  // В журнале игрока могут быть только отфильтрованные изменения Engine.
  for (const { id, field, before, after } of entry.changes ?? []) {
    const e = view.entities[id], info = e?.fieldInfo?.[field]
    if (!info || !Number.isFinite(before) || !Number.isFinite(after)) continue
    row.append(box('rn-change', name(id), ' · ' + info.label + '  ' + before + ' → ' + after))
  }
  for (const receipt of entry.receipts ?? []) {
    for (const text of receipt.log ?? []) row.append(box('rn-result', turns?.phrase(view, String(text)) ?? String(text)))
    if (full) {
      for (const change of receipt.changes ?? []) {
        const entity = view.entities[change.id]
        const label = entity?.fieldInfo?.[change.field]?.label ?? change.field
        if (!label) continue
        const values = readable(view, change.before ?? change.from) + ' → ' + readable(view, change.after ?? change.to)
        row.append(box('rn-change', name(change.id), ' · ' + label + '  ', turns?.phrase(view, values) ?? values))
      }
      for (const roll of receipt.rolls ?? []) row.append(box('rn-change', (roll.notation ?? t('Бросок')) + ' · ' + roll.total))
    }
  }
  if (!full && entry.kind === 'action' && entry.receipts?.length) {
    for (const { id, field, before, after } of actionSummary(entry, view)) {
      const entity = view.entities[id]
      const key = entity?.fieldInfo?.[field]?.label ?? field
      row.append(box('rn-change', name(id), ' · ' + key + '  ' + before + ' → ' + after))
    }
  }
  turns?.highlight(row, entry, view, full)
  return row
}

export function endpointText({ host, port }) {
  return (host.includes(':') ? '[' + host + ']' : host) + ':' + port
}

export function connectionForm(status, hosting, accept, web) {
  const fixedPort = !hosting && web?.joinPort != null ? web.joinPort : null
  // Значение поля отправляется как имя участника и служит ключом его настроек.
  const name = input(hosting ? 'Ведущий' : '', 'text', t('Имя за столом'))
  name.maxLength = 32
  const host = hosting ? select((status.addresses ?? ['127.0.0.1']).map(ip =>
    [ip, ip + (ip === '127.0.0.1' || ip === '::1' ? ' · ' + t('этот компьютер') : '')])) : input('', 'text', t('IP ведущего'))
  const port = input(fixedPort ?? 47821, 'number')
  port.min = 1
  port.max = 65535
  const password = input('', 'password', t('Пароль комнаты'))
  for (const [key, field] of Object.entries({ name, host, port, password })) field.name = key
  password.maxLength = 256
  password.autocomplete = 'new-password'
  for (const field of [host, port, password, name]) field.required = true
  const submit = button(hosting ? t('Открыть комнату') : t('Подключиться'), 'group', null, 'rn-primary')
  submit.dataset.runner = hosting ? 'host' : 'join'
  submit.type = 'submit'
  let endpoint, help
  if (web) {
    const here = t('Только на этом компьютере · 127.0.0.1')
    endpoint = fixedPort != null ? note(here + ' · ' + t('порт {port}', { port: fixedPort }))
      : box('rn-endpoint rn-local', note(here), label(t('Порт'), port))
    help = hosting ? t('Задайте пароль. После открытия комнаты вы сможете пригласить игрока в отдельную вкладку.')
      : fixedPort != null ? t('Комната выбрана по ссылке. Введите своё имя и пароль от ведущего.')
        : t('Укажите порт и пароль комнаты ведущего. Каждому игроку нужна своя вкладка.')
  } else {
    endpoint = box('rn-endpoint', label(hosting ? t('Интерфейс ведущего') : t('Адрес ведущего'), host), label(t('Порт'), port))
    help = hosting ? t('Выберите адрес LAN или VPN. Адрес 127.0.0.1 доступен только на этом компьютере. Сообщите игрокам адрес, порт и уникальный длинный пароль.')
      : t('Введите IP-адрес ведущего в локальной сети или подключённой VPN. Файлы игры не нужны.')
  }
  const form = el('form', 'rn-form', label(t('Ваше имя'), name), endpoint, label(t('Пароль'), password), note(help), submit)
  form.addEventListener('submit', async event => {
    event.preventDefault()
    if (submit.disabled) return
    submit.disabled = true
    form.setAttribute('aria-busy', 'true')
    submit.querySelector('.rn-caption').textContent = t('Подключение…')
    try {
      await accept({ host: web ? '127.0.0.1' : host.value.trim(), port: fixedPort ?? port.valueAsNumber,
        name: name.value.trim(), password: password.value })
    } finally {
      submit.disabled = false
      form.removeAttribute('aria-busy')
      submit.querySelector('.rn-caption').textContent = hosting ? t('Открыть комнату') : t('Подключиться')
      password.value = ''
    }
  })
  return form
}

function invitation(port) {
  // Не переносим query, hash или путь вкладки ведущего.
  const link = el('a', 'rn-invite', icon('next'), t('Открыть вкладку игрока'))
  link.dataset.runner = 'invite'
  link.href = '/?join=' + encodeURIComponent(port)
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  const url = input(link.href)
  url.readOnly = true
  url.setAttribute('aria-label', t('Ссылка для игрока'))
  url.addEventListener('focus', () => url.select())
  const feedback = note(t('Ссылка действует только на этом компьютере. Пароль сообщите отдельно.'))
  feedback.setAttribute('role', 'status')
  const copy = button(t('Копировать'), 'link', async () => {
    try {
      await navigator.clipboard.writeText(link.href)
      feedback.textContent = t('Ссылка скопирована. Она работает только на этом компьютере.')
    } catch {
      url.focus()
      url.select()
      feedback.textContent = t('Ссылка только для этого компьютера. Скопируйте её вручную через Ctrl+C.')
    }
  })
  copy.dataset.runner = 'copyInvite'
  return box('rn-invitation', link, box('rn-line', url, copy), feedback)
}

function adjustment(value) {
  return !Number.isFinite(value) || !value ? '' : (value < 0 ? ' − ' : ' + ') + Math.abs(value)
}

export function compareRoll({ value, sign, offset, operator, threshold }, roll) {
  if (![value, offset, threshold, roll?.total].every(Number.isFinite) || !['+', '-'].includes(sign))
    throw Error(t('Проверьте значения поля, броска, поправки и порога.'))
  const sum = value + (sign === '-' ? -roll.total : roll.total) + offset
  if (!Number.isFinite(sum)) throw Error(t('Слишком большое значение проверки.'))
  const tests = { '≥': sum >= threshold, '>': sum > threshold, '≤': sum <= threshold, '<': sum < threshold, '=': sum === threshold }
  if (!Object.hasOwn(tests, operator)) throw Error(t('Выберите сравнение.'))
  const passed = tests[operator]
  // Общий чат получает прежнюю строку при любом языке окна ведущего.
  const verdict = passed ? 'успех' : 'неудача'
  return {
    math: value + (sign === '-' ? ' − ' : ' + ') + roll.total + ' (' + roll.formula + ')' + adjustment(offset) + ' = ' + sum,
    passed,
    result: t('{outcome} · проверка {sum} {operator} {threshold}', {
      outcome: passed ? t('Успех') : t('Неудача'), sum, operator, threshold,
    }),
    publication: 'Проверка ведущего · ' + verdict + '. Бросок ' + roll.formula + ' → ' + roll.total,
  }
}

// An active turn, a reaction and GM oversight do not imply ownership.
export function controller(state, id) {
  const { view, me, members = [] } = state
  const e = view.entities[id]
  if (!e || e.anonymous || view.pending?.includes(id)) return
  const gm = view.role === 'gm'
  const seat = gm ? view.assignments?.[id] : (state.extras?.controllers?.[id] ?? (e.assigned && me))
  if (!seat || typeof seat !== 'string') return
  if (gm && seat.startsWith('local:')) return { id: seat, name: seat.slice(6) }
  return members.find(m => m.id === seat)
}

export function dialogs({ layer, body, toast, status, api, update, report, dispatch, choose, acting, quickActions, bindings, saveBindings, chat }) {
  let active, restore, live, records, rolling = false
  const hub = roomHub({ layer, status, api, show, close, room, report, connectionForm, setLive(fn) { live = fn },
    refreshRoom() { if (active === 'room') live?.() } })
  const servicePage = () => ['packs', 'changes', 'copies', 'player-view'].includes(active)
  function detach() {
    // Let each exchange page retire its detached content immediately, even
    // when an old request will not settle until after another GM takes over.
    const retire = servicePage() && live
    active = live = null
    if (toast && layer.contains(toast)) layer.after(toast)
    layer.replaceChildren()
    if (retire) retire()
  }
  function close() {
    detach()
    layer.hidden = true
    body.inert = false
    const origin = restore
    restore = null
    if (!origin) return
    // A chat badge, role change or remote edit can replace the launcher
    // while the player is typing. Recover the same command from the live UI.
    const focus = node => {
      if (!node?.isConnected || node === document.body || node.disabled || !node.getClientRects().length) return false
      node.focus({ preventScroll: true })
      return document.activeElement === node
    }
    if (focus(origin)) return
    for (const key of ['runner', 'actor', 'cell', 'tab']) {
      const value = origin.dataset?.[key]
      if (!value) continue
      const candidates = body.querySelectorAll('[data-' + key + ']')
      if (Array.from(candidates).some(node => node.dataset[key] === value && focus(node))) return
    }
    if (!focus(body.querySelector('.rn-side [role=tab][aria-selected=true]')))
      focus(body.querySelector('.rn-menu [data-runner=objects]'))
  }
  function show(key, title, ...parts) {
    // Older, transient notices must not cover the next dialog's controls.
    if (toast && !toast.classList.contains('rn-error')) toast.hidden = true
    if (!active) restore = document.activeElement
    detach()
    active = key
    const heading = el('h2', '', title)
    const panel = box('rn-dialog rn-' + key, box('rn-dialog-title', heading,
      button('', 'close', close, 'rn-flat rn-push', t('Закрыть (Esc)'))), box('rn-dialog-body', ...parts))
    panel.setAttribute('role', 'dialog')
    panel.setAttribute('aria-modal', 'true')
    panel.setAttribute('aria-label', title)
    // New errors occupy their own row, without covering controls or
    // introducing a close button outside the keyboard focus loop.
    if (toast) panel.firstElementChild.after(toast)
    layer.replaceChildren(panel)
    layer.hidden = false
    body.inert = true
    panel.querySelector('button').focus({ preventScroll: true })
  }
  layer.addEventListener('click', event => { if (event.target === layer) close() })
  layer.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return
    const items = [...layer.querySelectorAll('button:enabled,input:enabled,select:enabled,textarea:enabled,a[href],summary')]
      .filter(node => node.getClientRects().length)
    const first = items[0], last = items[items.length - 1]
    if ((event.shiftKey && document.activeElement === first) || (!event.shiftKey && document.activeElement === last)) {
      event.preventDefault()
      ;(event.shiftKey ? last : first).focus()
    }
  })

  async function send(command) {
    const dialog = layer.firstElementChild
    const answer = await dispatch(command)
    if (answer?.ok && active !== 'room' && layer.firstElementChild === dialog) close()
    return answer
  }
  function formRow(title, control, labelText, command) {
    const submit = button(labelText, 'check', null)
    submit.type = 'submit'
    const form = el('form', 'rn-form-row', label(title, control), submit)
    form.addEventListener('submit', async event => {
      event.preventDefault()
      if (submit.disabled) return
      submit.disabled = true
      try { await send(command()) }
      catch (error) { report(error.message, true) }
      finally { submit.disabled = false }
    })
    return form
  }

  function removeButton(entity, back) {
    const remove = button(t('Убрать из очереди'), 'minus', () => {
      const confirm = button(t('Убрать из очереди'), 'check',
        () => send({ kind: 'remove', actor: entity.id }), 'rn-primary')
      confirm.dataset.runner = 'confirmRemove'
      show('confirm', t('Убрать из очереди · {name}?', { name: entity.label }),
        note(t('Управление персонажем будет отозвано. Фигура останется на карте. Вернуть в очередь можно загрузкой сохранения или началом новой партии.')),
        box('rn-line', button(t('Назад'), 'back', back), confirm))
    }, '', t('Убрать из очереди · {name}', { name: entity.label }))
    remove.dataset.runner = 'remove'
    remove.dataset.remove = entity.id
    return remove
  }

  function statusControls(entity, view) {
    const actor = entity.id, { sessionId } = view
    const list = box('rn-status-list')
    let signature, prompt, pending = false

    function duration(effect) {
      const time = effect.remaining == null ? t('Без таймера') : t('Осталось {count}', { count: effect.remaining })
      return effect.stacks > 1 ? time + ' · ×' + effect.stacks : time
    }
    function refresh() {
      const now = status().view
      if (now?.role !== 'gm' || now.sessionId !== sessionId || !now.entities[actor]) return close()
      if (pending) return
      const effects = now.entities[actor].statuses ?? {}
      if (prompt) return prompt.update(now, effects)
      const key = JSON.stringify(effects)
      if (signature === key) return
      signature = key
      list.replaceChildren()
      const entries = Object.entries(effects)
      list.hidden = !entries.length
      if (entries.length) list.append(head(t('Состояния')))
      for (const [name, effect] of entries) {
        const summary = note(duration(effect))
        const title = t('Снять · {name}', { name })
        const clear = button(t('Снять'), 'minus', () => ask(name, clear, summary), '', title)
        clear.dataset.clearStatus = name
        clear.setAttribute('aria-label', title)
        list.append(box('rn-status-row',
          box('rn-line', box('rn-status-info', span('', name), summary), clear)))
      }
    }
    function ask(name, clear, summary) {
      if (pending) return
      prompt?.cancel()
      if (!clear.isConnected) return
      let revision = status().view.revision
      const feedback = box('rn-negative')
      feedback.setAttribute('role', 'status')
      const confirm = button(t('Снять состояние'), 'check', commit, 'rn-primary')
      confirm.dataset.runner = 'confirmClear'
      const back = button(t('Отмена'), 'back', cancel)
      const details = note('')
      const panel = box('rn-status-ask', span('', t('{actor} · Снять состояние «{name}»?', { actor: entity.label, name })),
        details, feedback, box('rn-line rn-wrap', back, confirm))
      panel.addEventListener('keydown', event => {
        if (event.key === 'Escape') { event.preventDefault(); cancel() }
      })
      clear.hidden = true
      clear.parentNode.after(panel)
      function cancel() {
        if (pending) return
        panel.remove()
        clear.hidden = false
        prompt = null
        refresh()
        if (clear.isConnected) clear.focus()
        else layer.querySelector('button')?.focus()
      }
      function update(now, effects) {
        if (confirm.disabled) return
        if (!Object.hasOwn(effects, name)) {
          if (document.activeElement === confirm) back.focus()
          confirm.disabled = true
          summary.textContent = t('Действие завершено')
          details.hidden = true
          feedback.textContent = t('Состояние уже снято или истекло.')
          return
        }
        const effect = effects[name]
        summary.textContent = duration(effect)
        details.textContent = (effect.stacks > 1 ? t('Снимаются все уровни.') + ' ' : '') +
          t('Сработают правила завершения состояния.')
        if (now.revision !== revision)
          feedback.textContent = t('Партия изменилась. Сверьте состояние перед снятием.')
      }
      async function commit() {
        if (pending || confirm.disabled || !panel.isConnected) return
        refresh()
        if (confirm.disabled || !panel.isConnected) return
        if (revision !== status().view.revision) {
          revision = status().view.revision
          feedback.textContent = t('Проверьте обновлённое состояние и подтвердите снятие ещё раз.')
          return
        }
        pending = true
        panel.setAttribute('aria-busy', 'true')
        feedback.textContent = ''
        const result = await send({ kind: 'clear', actor, status: name, sessionId, revision })
        pending = false
        if (!panel.isConnected) return
        panel.removeAttribute('aria-busy')
        feedback.textContent = result?.code === 'STALE' ? t('Партия изменилась. Проверьте состояние и подтвердите снятие ещё раз.')
          : result?.message || t('Нет подтверждения. Проверьте состояние.')
        revision = status().view.revision
        refresh()
      }
      prompt = { update, cancel }
      refresh()
      back.focus()
    }
    refresh()
    return { list, refresh }
  }

  function sheet(entity) {
    if (!entity || entity.anonymous) return
    const state = status(), { view } = state
    const actor = entity.id
    const heading = box('rn-line rn-wrap', portrait(state, entity), box('', head(entity.type), note(actor)))
    const parts = [heading]
    if (entity.description) parts.push(el('p', 'rn-bio', entity.description))
    parts.push(...sheetRulings(entity, view, { show, close, send, status, sheet }))
    const rows = Object.entries(entity.fields).map(([field, value]) => {
      const info = entity.fieldInfo[field]
      const key = [field, info.label, info.type].join(' ')
      if (entity.editable?.includes(field)) {
        if (view.role === 'gm' && /^Number\??$/.test(info.type)) {
          const control = input(numberText(value))
          control.setAttribute('aria-label', info.label || field)
          let base = numberRow(view, entity, field)
          const optional = info.type === 'Number?'
          const preview = numberPreview(control, () => [base], { optional })
          const form = formRow(info.label, control, t('Изменить'), () => {
            const now = status().view, item = now?.entities?.[actor]
            if (now?.role !== 'gm' || now.sessionId !== view.sessionId ||
                !item?.editable?.includes(field) || item.fieldInfo[field]?.type !== info.type) {
              close()
              throw Error(t('Параметр больше недоступен. Откройте список заново.'))
            }
            const latest = numberRow(now, item, field)
            if (latest.value !== base.value || latest.min !== base.min || latest.max !== base.max) {
              base = latest
              preview.show()
              control.focus()
              throw Error(t('Значение изменилось. Проверьте результат и снова нажмите «Изменить».'))
            }
            const expression = control.value.trim()
            const unset = optional && !expression
            if (!unset) changeNumber(expression, base)
            return { kind: 'set', actor, field, sessionId: now.sessionId, revision: now.revision,
              ...(unset ? { value: null } : { expression }) }
          })
          form.firstElementChild.append(preview.node)
          return { key, node: form, text: () => control.value }
        }
        const edit = editor(view, info.type, value)
        const form = formRow(info.label, edit.field, t('Изменить'), () => ({ kind: 'set', actor, field, value: edit.read() }))
        return { key, node: optionFinder(edit.field, field, info.label, form),
          text: () => [edit.field.value, edit.field.selectedOptions?.[0]?.text].join(' ') }
      }
      const text = readable(view, value)
      const node = box(info.type === 'String' ? 'rn-detail rn-summary' : 'rn-detail', span('', info.label), span('', text))
      return { key, node, text: () => text }
    })
    const filter = fieldFinder('sheet', () => rows)
    if (!filter.node.hidden) parts.push(filter.node)
    parts.push(...rows.map(row => row.node))
    const statuses = Object.entries(entity.statuses ?? {})
    const effects = view.role === 'gm' && statusControls(entity, view)
    if (effects) parts.push(effects.list)
    else if (statuses.length) parts.push(head(t('Состояния')), ...statuses.map(([id, s]) =>
      box('rn-detail', span('', id), span('', s.remaining == null ? t('Постоянно') : t('Осталось {count}', { count: s.remaining })))))
    if (view.role === 'gm') {
      hub.capture(heading, actor)
      parts.push(head(t('Инструменты ведущего')))
      const actions = box('rn-line rn-wrap', button(entity.hidden ? t('Показать игрокам') : t('Скрыть от игроков'),
        entity.hidden ? 'eye' : 'blind', () => send({ kind: 'hide', actor, hidden: !entity.hidden })))
      if (statuses.length) actions.append(button(t('Тик состояний'), 'time', () => send({ kind: 'tick', actor })))
      if (view.turns.mode === 'turns' && view.turns.participants.includes(actor))
        actions.append(removeButton(entity, () => sheet(entity)))
      parts.push(actions)
      if (entity.position) {
        const x = input(entity.position.x, 'number'), y = input(entity.position.y, 'number')
        x.min = y.min = 0
        x.max = view.map.tiles[0].length - 1
        y.max = view.map.tiles.length - 1
        x.required = y.required = true
        const place = button(t('Переместить'), 'route', null)
        place.type = 'submit'
        const form = el('form', 'rn-form-row', label('X', x), label('Y', y), place)
        form.addEventListener('submit', event => {
          event.preventDefault()
          send({ kind: 'place', actor, x: x.valueAsNumber, y: y.valueAsNumber })
        })
        parts.push(form)
      }
      if (entity.availableStatuses?.length) {
        const effect = select(entity.availableStatuses.map(name => [name, name]))
        effect.dataset.runner = 'statusName'
        const row = formRow(t('Статус'), effect, t('Наложить'), () => ({ kind: 'apply', actor, status: effect.value }))
        row.querySelector('button').dataset.runner = 'applyStatus'
        parts.push(optionFinder(effect, 'status', t('Статус'), row))
      }
    }
    show('sheet', entity.label, ...parts)
    if (effects) live = () => {
      effects.refresh()
      if (heading.isConnected) hub.capture(heading, actor)
    }
    if (view.role === 'player') live = () => {
      const current = status().view.entities[actor]
      if (!current || current.anonymous) return close()
      if (JSON.stringify(current) !== JSON.stringify(entity)) {
        const scroll = layer.querySelector('.rn-dialog-body').scrollTop
        sheet(current)
        layer.querySelector('.rn-dialog-body').scrollTop = scroll
      }
    }
  }

  function mark({ x, y }) {
    const { view } = status()
    const find = map => map?.marks?.find(m => m.x === x && m.y === y)
    const previous = find(view.map)
    const title = t('Отметка · ({x}, {y})', { x, y })
    const gm = view.role === 'gm'
    let pending = false
    const refresh = () => {
      const current = status().view
      if (!current?.map || current.sessionId !== view.sessionId ||
          current.map.board?.id !== view.map.board?.id || current.role !== view.role ||
          current.map.tiles[y]?.[x] == null) return close()
      const now = find(current.map)
      if (!gm && (!now?.shared || (current.map.fog && current.map.fog.rows[y]?.[x] !== '2'))) return close()
      if (!pending && (previous?.text !== now?.text || previous?.shared !== now?.shared)) close()
    }
    if (!gm) {
      if (!previous?.shared || (view.map.fog && view.map.fog.rows[y]?.[x] !== '2')) return
      show('map-note', title, el('p', 'rn-mark-body', previous.text))
      live = refresh
      return
    }
    const field = el('textarea')
    field.rows = 3
    field.value = previous?.text ?? ''
    field.dataset.runner = 'markText'
    field.required = true
    const shared = input('', 'checkbox')
    shared.checked = !!previous?.shared
    shared.dataset.runner = 'markShared'
    const feedback = note('')
    feedback.setAttribute('role','status')
    const save = button(t('Сохранить'), 'check', null, 'rn-primary rn-push')
    save.dataset.runner = 'saveMark'
    save.type = 'submit'
    const erase = button(t('Стереть метку'), 'close', () => commit(true), 'rn-flat')
    erase.dataset.runner = 'eraseMark'
    const form = el('form', 'rn-mark-editor', label(t('Текст отметки'), field),
      el('label', 'rn-check', shared, t('Показывать игрокам в поле зрения')), feedback,
      box('rn-line rn-wrap', previous && erase, save))
    function assess() {
      const length = [...field.value.trim()].length
      const full = !previous && status().view.map?.marks?.length >= 256
      feedback.textContent = full ? t('На этой карте уже 256 отметок. Сотрите одну из них.')
        : (shared.checked ? t('Общая отметка') : t('Только для ведущего')) + ' · ' + t('{length} из 120', { length })
      feedback.classList.toggle('rn-negative', length > 120 || full)
      save.disabled = pending || full || !length || length > 120
      erase.disabled = pending
    }
    async function commit(remove) {
      if (pending || active !== 'map-note' || !form.isConnected || (!remove && save.disabled)) return
      pending = true
      assess()
      try {
        await send({kind:'mark', x, y, text:remove ? '' : field.value.trim(), shared:!remove && shared.checked})
      } finally {
        pending = false
        if (form.isConnected) { refresh(); if (form.isConnected) assess() }
      }
    }
    form.addEventListener('input', assess)
    form.addEventListener('submit', event => { event.preventDefault(); commit(false) })
    field.addEventListener('keydown', event => {
      if (event.ctrlKey && event.key === 'Enter' && !event.repeat) { event.preventDefault(); commit(false) }
    })
    show('map-note', title, form)
    live = () => { refresh(); if (form.isConnected) assess() }
    assess()
    field.focus()
  }

  function modes() {
    const { view } = status()
    const gm = view.role === 'gm'
    const actor = acting()
    const choices = view.modes?.filter(m => m.id !== view.mode?.id) ?? []
    if ((!choices.length && !(gm && typeof view.paused === 'boolean')) || (!gm && !actor)) return
    const current = modeLabel(view.mode) ?? (view.turns.mode === 'free' ? t('Путешествие') : t('Бой'))
    const parts = [note(t('Сейчас · {value}', { value: current }) + (gm ? '' : ' · ' + actor.label))]
    if (gm && typeof view.paused === 'boolean') {
      const pause = button(view.paused ? t('Снять паузу') : t('Пауза для игроков'), 'time', async () => {
        const answer = await dispatch({ kind: 'pause', paused: !view.paused })
        if (answer?.ok && active === 'modes') modes()
      })
      pause.dataset.runner = 'pause'
      const access = button(view.modeAccess ? t('Запретить переходы') : t('Разрешить переходы'), 'compass', async () => {
        const answer = await dispatch({ kind: 'modeAccess', allowed: !view.modeAccess })
        if (answer?.ok && active === 'modes') modes()
      })
      access.dataset.runner = 'modeAccess'
      parts.push(box('rn-line rn-wrap', pause, access), note(view.paused
        ? t('Игроки на паузе. Вы можете действовать за любую фигуру по правилам или включить расстановку без затрат.')
        : t('Пауза остановит игроков и позволит вам действовать за любую фигуру. Переходы игроков ограничены правилами кампании.')))
    }
    for (const mode of choices) {
      const b = button(modeLabel(mode), mode.flow === 'turns' ? 'aim' : 'compass', () => selectMode(mode),
        'rn-mode-option', modeLabel(mode))
      b.dataset.modeId = mode.id
      b.append(span('rn-push rn-muted', mode.flow === 'turns' ? t('По очереди') : t('Без очереди')))
      parts.push(b)
    }
    show('modes', t('Сменить режим'), ...parts)
    const check = () => {
      const next = status().view
      if (next.mode?.id !== view.mode?.id || JSON.stringify(next.modes) !== JSON.stringify(view.modes) ||
        (!gm && acting()?.id !== actor.id) || JSON.stringify(next.roster) !== JSON.stringify(view.roster)) close()
    }
    live = check
    function selectMode(mode) {
      const cmd = { kind: 'mode', mode: mode.id }
      if (!gm) cmd.actor = actor.id
      const turns = mode.flow === 'turns'
      const parts = [note(turns ? t('Начнётся первый раунд. Очерёдность определят правила игры.')
        : t('Персонажи смогут действовать без очереди. Положение фигур на карте сохранится.'))]
      if (turns && view.map?.stacks?.length) parts.push(note(
        t('В общих клетках первый пришедший останется на месте. Остальные займут ближайшие свободные клетки без платы за шаг.')))
      const confirm = button(t('Перейти · {mode}', { mode: modeLabel(mode) }), 'check', () => send(cmd), 'rn-primary')
      confirm.dataset.runner = 'confirmMode'
      if (gm && turns) {
        const list = box('rn-choice-list')
        const roster = view.roster ?? view.turns.participants
        const controls = []
        const count = note('')
        function recount() {
          cmd.participants = controls.filter(b => b.checked).map(b => b.value)
          count.textContent = cmd.participants.length
            ? t('В очереди · {count} из {total}', { count: cmd.participants.length, total: controls.length })
            : t('Очередь будет пустой. Ходы не начнутся.')
        }
        for (const id of roster) {
          const e = view.entities[id]
          const check = input(id, 'checkbox')
          check.dataset.participant = id
          check.checked = (mode.participants ?? roster).includes(id)
          check.addEventListener('change', recount)
          controls.push(check)
          list.append(el('label', 'rn-check', check, portrait(status(), e), e.label,
            e.hidden && span('rn-muted', t('Скрыт от игроков'))))
        }
        const all = button(t('Все'), 'group', () => { for (const c of controls) c.checked = true; recount() })
        if (roster.length) parts.push(box('rn-line', head(t('Участники')), all), list)
        parts.push(count)
        recount()
      } else if (gm && mode.participants?.length) {
        parts.push(note(t('Участники · {names}', { names: mode.participants.map(id => view.entities[id].label).join(', ') })))
      }
      parts.push(box('rn-line', button(t('Назад'), 'back', modes), confirm))
      show('modes', modeLabel(mode), ...parts)
      live = check
    }
  }

  function tools() {
    const { view, connection, excursion } = status()
    if (view?.role !== 'gm') return
    const { turns, time, mode } = view
    const owner = connection === 'local' || connection === 'host'
    const amount = input(1, 'number')
    amount.min = 1
    amount.required = true
    const free = turns.mode === 'free'
    const order = free ? t('без очереди') : turns.current ? t('раунд {round}', { round: turns.round }) : t('очередь пуста')
    const parts = [head((modeLabel(mode) ?? '') + ' · ' + order),
      box('rn-line rn-wrap', mode ? button(t('Сменить режим'), 'compass', modes)
        : button(free ? t('Начать ходы') : t('Свободный режим'), 'load',
          () => send({ kind: 'mode', mode: free ? 'turns' : 'free' })),
      !free && turns.current && button(t('Пропустить ход'), 'next', () => send({ kind: 'skip' }))),
      formRow(t('Добавить время · сейчас {time}', { time }), amount, t('Добавить'), () => ({ kind: 'time', amount: amount.valueAsNumber })),
      button(t('Назначить персонажей'), 'group', room)]
    if (owner) {
      const activeTrip = !!excursion
      const trip = button(activeTrip ? t('Подсказки и возврат к кампании') : t('Вне плана · создать локацию'), 'map', () => {
        live = showExcursion({ show, dispatch, status, back: tools, generators: api.generators })
      }, activeTrip ? 'rn-primary' : '')
      trip.dataset.runner = 'excursion'
      parts.splice(activeTrip ? 0 : 2, 0, trip)
    }
    if (view.parameters?.length) {
      const parameters = button(t('Параметры партии'), 'edit', () => {
        live = showParameters({ show, close, status, dispatch, back: tools })
      })
      parameters.dataset.runner = 'parameters'
      parts.push(parameters)
    }
    if (owner && api.editionInfo && !excursion) {
      const rules = button(t('Правила партии'), 'book', () =>
        rulesDialog({ api, show, report, update, back: tools, status }))
      rules.dataset.runner = 'editions'
      parts.push(rules)
    }
    if (!free && turns.order.length) {
      parts.push(head(t('Очередь хода')))
      for (const id of turns.order) {
        const entity = status().view.entities[id]
        parts.push(box('rn-detail', span('', entity.label + (id === turns.current ? ' · ' + t('сейчас') : '')),
          removeButton(entity, tools)))
      }
    } else if (!free) parts.push(note(t('Участников нет. Загрузите более раннее сохранение или начните новую партию.')))
    show('tools', t('Ведущий'), ...parts)
  }

  function objects() {
    const find = input('', 'search', t('Имя или тип'))
    const list = box('rn-objects')
    let lastList
    function filter() {
      const query = find.value.toLocaleLowerCase().trim()
      const current = status()
      const visible = Object.values(current.view.entities).filter(e => !e.anonymous &&
        [e.label, e.id, e.type].some(s => s.toLocaleLowerCase().includes(query)))
      const key = JSON.stringify(visible.map(e => [e.id, e.label, e.type, e.portrait, e.hidden]))
      if (key === lastList) return
      lastList = key
      const focus = document.activeElement?.closest?.('[data-object]')?.dataset.object
      list.replaceChildren()
      for (const e of visible) {
        const b = button('', '', () => { close(); choose(e.id) }, 'rn-object', e.label)
        b.dataset.object = e.id
        b.append(portrait(current, e), box('', span('rn-type', e.type), box('rn-name', e.label)))
        if (e.hidden) b.append(icon('blind'))
        list.append(b)
        if (focus === e.id) b.focus({ preventScroll: true })
      }
      if (!list.childElementCount) list.append(note(t('Совпадений нет.')))
      if (focus && !list.contains(document.activeElement)) find.focus({ preventScroll: true })
    }
    find.addEventListener('input', filter)
    filter()
    show('catalog', t('Объекты сцены'), label(t('Поиск'), find), list)
    live = filter
    find.focus()
  }

  function showJoin() {
    if (['client', 'host'].includes(status().connection)) return room()
    if (status().connection === 'disconnected') return close()
    const form = connectionForm(status(), false, async opts => {
      try {
        const result = await api.join(opts)
        // The first status can arrive before join resolves. Only dismiss
        // this form, never the pack notice opened by that earlier update.
        if (active === 'join' && layer.contains(form)) close()
        update(result)
      } catch (error) { report(error.message, true) }
    }, api.web)
    show('join', t('Войти в комнату'), form)
    form.querySelector('input').focus()
  }

  function pool() {
    const { view, pool = [] } = status()
    const list = box('rn-choice-list')
    const choices = []
    for (const id of view.roster ?? view.turns.participants) {
      const e = view.entities[id]
      if (e.hidden || view.assignments?.[id]) continue
      const field = input(id, 'checkbox')
      field.checked = pool.includes(id)
      field.dataset.pool = id
      choices.push(field)
      list.append(el('label', 'rn-check', field, portrait(status(), e), e.label))
    }
    const apply = button(t('Готово'), 'check', async () => {
      const participants = choices.filter(e => e.checked).map(e => e.value)
      const answer = await dispatch({ kind: 'pool', participants })
      if (answer?.ok && active === 'pool') room()
    }, 'rn-primary')
    apply.dataset.runner = 'savePool'
    show('pool', t('Кого можно попросить'),
      note(t('Отметьте свободных персонажей. Игроки увидят список и смогут отправить вам запрос. Управление выдаёте вы.')),
      choices.length ? list : note(t('Свободных видимых персонажей нет.')),
      box('rn-line', button(t('Назад'), 'back', room), apply))
    live = () => {
      const next = status().view
      if (JSON.stringify([next.roster, next.assignments]) !== JSON.stringify([view.roster, view.assignments]) ||
        choices.some(c => !next.entities[c.value] || next.entities[c.value].hidden)) room()
    }
  }

  function canDelegate({ connection, practice, view, me, gmId, hostId }, member) {
    if (practice || !view || !gmId || !hostId || !member?.online || member.id === gmId) return false
    if (view.role === 'gm') return me === gmId && member.canLead && (connection === 'host' || connection === 'client')
    return view.role === 'player' && connection === 'host' && me === hostId && member.id === hostId
  }

  function delegate(player) {
    const state = status()
    const { connection, me, hostId, gmId, view, members } = state
    const target = members.find(m => m.id === player)
    if (!canDelegate(state, target)) return room()
    const { name } = target
    const { sessionId, revision, role } = view
    const reclaim = role === 'player'
    const leader = members.find(m => m.id === gmId)?.name
    // Фиксируем выбор до подтверждения. Смена ведущего не увеличивает revision.
    const command = { kind: 'delegate', player, sessionId, revision, requestId: crypto.randomUUID() }
    const error = box('rn-negative')
    error.setAttribute('role', 'alert')
    const cancel = button(t('Отмена'), 'back', () => {
      room()
      Array.from(layer.querySelectorAll('[data-delegate]')).find(b => b.dataset.delegate === player)?.focus()
    })
    const confirm = button(t('Подтвердить'), 'check', async () => {
      if (!current()) return
      confirm.disabled = true
      try {
        const result = await send(command)
        if (confirm.isConnected && !result?.ok)
          error.textContent = result?.message || t('Проверьте, кто ведёт партию, и повторите выбор в комнате.')
      } catch (reason) {
        if (confirm.isConnected) error.textContent = reason.message
      }
    }, 'rn-primary')
    confirm.dataset.runner = 'confirmDelegate'
    cancel.dataset.runner = 'cancelDelegate'
    function current() {
      if (confirm.disabled || !confirm.isConnected) return false
      const next = status()
      const member = next.members?.find(m => m.id === player)
      if (next.view && next.view.sessionId === sessionId && next.view.revision === revision && next.view.role === role &&
          next.connection === connection && next.me === me && next.hostId === hostId && next.gmId === gmId &&
          member?.name === name && canDelegate(next, member)) return true
      confirm.disabled = true
      error.textContent = t('Партия или состав комнаты изменились. Выберите участника заново.')
      cancel.focus({ preventScroll: true })
      return false
    }
    show('confirm', reclaim ? t('Вернуть роль ведущего?') : t('Передать роль ведущего?'),
      note(reclaim
        ? t('Вы снова будете вести партию и увидите её секреты. «{name}» вернётся к роли игрока.', { name: leader })
        : t('Участник «{name}» получит управление партией и увидит секреты ведущего. Вы станете игроком.', { name })),
      note(t('Доступ к файлам и право закрыть комнату остаются у владельца. Он может вернуть себе роль в любой момент.')),
      note(t('Личные сообщения, рисунки и запросы на персонажей будут удалены.')),
      error, box('rn-line', cancel, confirm))
    live = current
    cancel.focus({ preventScroll: true })
  }

  function players(restoreView) {
    const list = box('rn-player-list')
    const canInspect = () => api.exchange && status().view.role === 'gm' && status().extras?.changes
    function preview(member) {
      if (!canInspect()) return
      const player = member?.id ?? null
      live = playerView({ player, name: member?.name ?? t('Зритель без героя'),
        status, api, show, close, back: () => players(player ?? '') })
    }
    const spectator = button(t('Вид зрителя'), 'eye', () => preview(), 'rn-flat')
    spectator.dataset.playerView = ''
    const manage = button(t('Открыть комнату'), 'link', room)
    manage.dataset.runner = 'playersRoom'
    show('players', t('Игроки'), list, box('rn-line rn-wrap', manage, canInspect() && spectator))
    let snapshot
    live = () => {
      const current = status()
      const { view, members = [], me, hostId, gmId, connection } = current
      const seats = new Map(members.map(m => [m.id, { ...m, characters: [] }]))
      if (connection === 'local' && !seats.size) {
        seats.set('gm', { id: 'gm', name: t('Ведущий'), online: true, characters: [] })
      }
      for (const id of view.roster ?? view.turns.participants) {
        const owner = controller(current, id)
        if (!owner) continue
        if (!seats.has(owner.id)) seats.set(owner.id, { ...owner, online: true, characters: [] })
        seats.get(owner.id).characters.push([id, view.entities[id].label])
      }
      spectator.hidden = !canInspect()
      const signature = JSON.stringify([me, hostId, gmId, connection, spectator.hidden, [...seats.values()]])
      if (snapshot === signature) return
      snapshot = signature
      const focus = document.activeElement?.dataset.character
      const prior = restoreView ?? document.activeElement?.dataset.playerView
      restoreView = undefined
      const rows = []
      let next
      for (const m of seats.values()) {
        const roles = []
        const local = connection === 'local'
        const leader = m.id === gmId || (local && !m.id.startsWith('local:'))
        if (m.id === me || (local && leader)) roles.push(t('вы'))
        if (leader && m.name !== t('Ведущий')) roles.push(t('ведущий'))
        if (!local && m.id === hostId) roles.push(t('владелец комнаты'))
        const row = box('rn-player-row', box('rn-line rn-wrap',
          icon(leader ? 'crown' : 'group'), el('strong', '', m.name),
          roles.length > 0 && span('rn-muted', roles.join(' · ')),
          local ? span('rn-push rn-muted', t('За столом')) : span('rn-push ' + (m.online ? 'rn-good' : 'rn-muted'),
            m.online ? m.away ? t('Отошёл') : t('В сети') : t('Нет связи'))))
        const team = box('rn-line rn-wrap')
        for (const [id, label] of m.characters) {
          const open = button(label, 'book', () => sheet(status().view.entities[id]), 'rn-flat')
          open.dataset.character = id
          if (focus === id) next = open
          team.append(open)
        }
        if (!leader && m.online && !spectator.hidden) {
          const look = button(t('Вид игрока'), 'eye', () => preview(m), 'rn-push rn-flat',
            t('Вид игрока · {name}', { name: m.name }))
          look.dataset.playerView = m.id
          look.setAttribute('aria-label', t('Вид игрока · {name}', { name: m.name }))
          team.append(look)
          if (prior === m.id) next = look
        }
        if (team.childElementCount) row.append(team)
        rows.push(row)
      }
      if (!rows.length) rows.push(note(t('Нет связи')))
      list.replaceChildren(...rows)
      if (focus || typeof prior === 'string') (next ?? (prior === '' && !spectator.hidden ? spectator : manage)).focus({ preventScroll: true })
      const key = current.view.role === 'gm' ? t('Назначить героев') : t('Открыть комнату')
      manage.querySelector('.rn-caption').textContent = key
      manage.dataset.npHint = key
    }
    live()
  }

  function room() {
    const state = status(), local = state.connection === 'local', hosting = state.connection === 'host'
    if (!state.view || !['local', 'host', 'client'].includes(state.connection)) return
    const lobby = box('rn-lobby')
    const tools = hub.section()
    const webHost = hosting && api.web
    let previousRoster
    const choices = new Map()
    const parts = []
    const connect = async (method, opts) => {
      try {
        const result = await api[method](opts)
        update(result)
        if (method === 'host') room()
        else close()
      } catch (error) { report(error.message, true) }
    }
    if (local) {
      const tabs = box('rn-line')
      const area = box('')
      const modes = [['host', t('Создать комнату')], ['join', t('Войти к ведущему')], ['table', t('За столом')]]
      function switchMode(method) {
        Array.from(tabs.children).forEach((tab, i) => tab.setAttribute('aria-pressed', modes[i][0] === method))
        area.replaceChildren(method === 'table' ? lobby : connectionForm(state, method === 'host',
          opts => connect(method, opts), api.web && { joinPort: null }))
      }
      for (const [key, title] of modes) tabs.append(button(title, '', () => switchMode(key)))
      switchMode('host')
      parts.push(tools.node, tabs, area)
    } else {
      const address = state.practice ? t('Тренировка') : api.web ? t('Порт комнаты · {port}', { port: state.endpoint.port }) : endpointText(state.endpoint)
      parts.push(box('rn-line', icon('group'), el('strong', 'rn-address', address),
        button(hosting ? t('Закрыть комнату') : state.practice ? t('Завершить') : t('Выйти'), 'back', () => {
          show('confirm', hosting ? t('Закрыть комнату?') : state.practice ? t('Завершить тренировку?') : t('Выйти из комнаты?'),
            note(hosting ? t('Игроки отключатся. Вы сможете продолжить партию локально.') : state.practice ? t('Текущая тренировка завершится.') :
              t('Для нового входа понадобится пароль и повторное назначение персонажа.')),
            box('rn-line', button(t('Назад'), 'back', room), button(t('Подтвердить'), 'check', async () => {
              try { const result = await api.leave(); close(); update(result) }
              catch (error) { report(error.message, true) }
            }, 'rn-primary')))
        }, 'rn-push')))
      parts.push(tools.node)
      if (hosting && api.web) parts.push(invitation(state.endpoint.port))
      parts.push(lobby)
    }
    function refresh() {
      const current = status()
      const { view, me, gmId, hostId, members, requests = [], pool: available = [], requested, notice, practice } = current
      const seatName = member => member.name +
        (member.id === hostId && hostId !== gmId ? ' · ' + t('владелец комнаты') : '')
      const gm = view.role === 'gm'
      const materials = !practice && !!(current.extras?.copies || current.extras?.move)
      const content = []
      const roster = view.roster ?? view.turns.participants
      const controls = gm ? [roster, view.assignments, view.pending, requests, roster.map(id => view.entities[id].hidden)]
        : [requested, notice, Object.values(view.entities).filter(e => e.controlled || e.assigned).map(e => [e.id, e.controlled])]
      const actions = tools.refresh()
      const key = JSON.stringify([gm, gmId, me, hostId, members, available, controls, materials, actions])
      if (key === previousRoster) return
      previousRoster = key
      const focusedDelegate = document.activeElement?.dataset.delegate
      const focusedFile = document.activeElement?.dataset.roomFiles
      const focusedMember = document.activeElement?.dataset.member
      const focused = document.activeElement?.closest?.('[data-assign]')?.dataset.assign
      let refocus
      if (!local) {
        const heading = box('rn-line', head(t('Участники')))
        if (gm) {
          const manage = button(t('Кого можно попросить · {count}', { count: available.length }), 'group', pool, 'rn-flat rn-push')
          manage.dataset.runner = 'pool'
          heading.append(manage)
          for (const { actor, player } of requests) {
            const name = members.find(m => m.id === player)?.name
            if (!name || !view.entities[actor]) continue
            const give = button(t('Назначить'), 'check', () => send({ kind: 'assign', actor, player }), 'rn-primary')
            give.dataset.grant = actor
            const decline = button(t('Отклонить'), 'close', () => send({ kind: 'declineControl', actor, player }))
            decline.dataset.decline = actor
            content.push(box('rn-line rn-wrap rn-wish', span('', t('{name} просит · {actor}', { name, actor: view.entities[actor].label })), give, decline))
          }
        }
        content.push(heading)
        for (const m of members) {
          const tags = [m.name]
          if (m.id === me) tags.push(t('вы'))
          if (m.id === gmId && m.name !== t('Ведущий')) tags.push(t('ведущий'))
          if (m.id === hostId && (hostId !== gmId || materials)) tags.push(t('владелец комнаты'))
          const online = span(m.online && !m.away ? 'rn-good' : 'rn-muted',
            !m.online ? t('Нет связи') : m.away ? t('Отошёл') : t('В сети'))
          const row = box('rn-detail rn-wrap', span('', tags.join(' · ')))
          const files = m.online && hub.actions(m)
          const buttons = files ? box('rn-line rn-wrap rn-member-actions', online) : null
          if (canDelegate(current, m)) {
            const title = materials ? t('Передать роль ведущего') : t('Передать роль')
            const pass = button(gm ? title : t('Вернуть роль ведущего'), 'crown', () => {
              if (pass.isConnected) delegate(m.id)
            })
            pass.dataset.delegate = m.id
            if (gm) pass.setAttribute('aria-label', t('Передать роль · {name}', { name: m.name }))
            if (gm && materials) {
              const description = t('Файлы останутся у владельца комнаты.')
              pass.dataset.npHint = title + '. ' + description
              pass.setAttribute('aria-description', description)
            }
            if (focusedDelegate === m.id) refocus = pass
            if (buttons) buttons.append(pass)
            else row.append(box('rn-line rn-wrap', online, pass))
          } else if (!buttons) row.append(online)
          if (files) {
            buttons.append(files)
            row.append(buttons)
            if (focusedFile && focusedMember === m.id)
              refocus = Array.from(files.children).find(b => b.dataset.roomFiles === focusedFile && !b.disabled)
          }
          content.push(row)
        }
      }
      if (gm) {
        let guide = local ? t('Ведущий выполняет команды за всех. Для игры за одним столом можно подписать места игроков.')
          : t('Новому игроку назначьте персонажа. После загрузки сохранения подтвердите назначения заново.')
        if (webHost) {
          guide = members.length === 1 ? t('Когда игрок войдёт в своей вкладке, его имя появится в списке под персонажем.')
            : t('Выберите игрока и нажмите «Назначить». Крестик вернёт управление вам.')
          if (view.pending?.length) guide += ' ' + t('После загрузки назначьте игроков заново.')
        }
        content.push(head(t('Управление персонажами')), note(guide))
        for (const actor of roster) {
          const owner = view.assignments?.[actor]
          const member = members.find(m => m.id === owner)
          const seat = owner?.startsWith('local:') ? owner.slice(6) : ''
          const options = [['', t('Ведущий')], ...members.filter(m => m.id !== gmId).map(m =>
            [m.id, seatName(m) + (!m.online ? ' · ' + t('нет связи') : '')])]
          const field = local ? input(seat, 'text', t('Ведущий')) : select(options, member && member.id !== gmId ? member.id : '')
          field.maxLength = 32
          const pending = view.pending?.includes(actor)
          let labelText = view.entities[actor].label + (pending ? ' · ' + t('подтвердите') : '') +
            (owner && !member && !seat ? ' · ' + t('прежний игрок') : '')
          if (!local) {
            const previous = choices.get(actor)
            if (previous && previous.owner === owner && options.some(([id]) => id === previous.field.value))
              field.value = previous.field.value
            choices.set(actor, { owner, field })
            const control = pending ? t('нужно назначить заново') : !owner ? t('ведёте вы')
              : member ? t('управляет {name}', { name: seatName(member) }) + (member.online ? '' : ' · ' + t('нет связи'))
                : seat ? t('за столом · {name}', { name: seat }) : t('игрок вышел')
            labelText = view.entities[actor].label + ' · ' + control + (view.entities[actor].hidden ? ' · ' + t('скрыто от игроков') : '')
          }
          const row = formRow(labelText, field, t('Назначить'), () => {
            const value = field.value.trim()
            return { kind: 'assign', actor, player: value ? (local ? 'local:' + value : value) : null }
          })
          if (owner) row.append(button('', 'close', () => send({ kind: 'assign', actor, player: null }),
            'rn-flat', t('Отозвать управление · {actor}', { actor: view.entities[actor].label })))
          if (!local) {
            row.dataset.assign = actor
            if (actor === focused) refocus = field
          }
          content.push(row)
        }
      } else {
        const mine = Object.values(view.entities).filter(e => e.controlled || e.assigned)
          .map(e => e.label + (e.controlled ? '' : ' · ' + t('вне состава')))
        const submit = (actor, text) => {
          const b = button(text, 'group', () => send({ kind: 'requestControl', actor }))
          b.dataset.request = actor ?? ''
          return b
        }
        const waiting = view.map?.fog && !available.length
          ? t('Пока нет обзора. Попросите ведущего назначить персонажа, чтобы открыть карту.')
          : t('Дождитесь назначения ведущим.')
        content.push(note(mine.length ? t('Ваши персонажи · {names}', { names: mine.join(', ') }) : waiting))
        if (requested && view.entities[requested]) {
          content.push(box('rn-line rn-wrap', note(t('Запрос отправлен · {actor}', { actor: view.entities[requested].label })),
            submit(null, t('Отозвать запрос'))))
        } else if (available.length) {
          content.push(head(t('Попросить персонажа')), note(t('Запрос увидит ведущий. Управление появится после его согласия.')),
            box('rn-line rn-wrap', ...available.map(id => submit(id, view.entities[id].label))))
        }
        if (notice) content.push(note(roomNotice(current)))
        if (!practice) content.push(button(t('Написать в чат'), 'chat', () => { close(); chat() }))
      }
      if (view.description) content.push(head(t('Цель партии')), note(view.description))
      lobby.replaceChildren(...content)
      refocus?.focus({ preventScroll: true })
    }
    show('room', local ? api.web ? t('Игра на этом компьютере') : t('Игра за столом и по сети') : t('Комната'), ...parts)
    live = refresh
    refresh()
  }

  function stack({ x, y, stack }, selected, targeting) {
    const { view } = status()
    const options = box('rn-stack-list')
    const ids = stack.map(e => e.id)
    for (const e of [...stack].reverse()) {
      const b = button('', '', () => {
        close()
        choose(e.id, false)
      }, 'rn-stack-choice')
      b.dataset.stackActor = e.id
      if (e.anonymous && !targeting) {
        b.disabled = true
        b.dataset.npHint = t('Карточка недоступна.')
        b.setAttribute('aria-description', b.dataset.npHint)
      }
      const mine = view.role === 'player' && e.controlled
      b.setAttribute('aria-label', e.label + (mine ? ' · ' + t('ваш персонаж') : ''))
      b.append(portrait(status(), e), box('rn-identity', head(e.label), span('rn-type', e.type)),
        span('rn-push rn-good', mine && t('Вы')))
      if (e.id === selected) b.append(icon('check'))
      options.append(b)
    }
    show('stack', (targeting ? t('Выберите цель') : t('Выберите фигуру')) + ' · (' + x + ', ' + y + ')', options)
    live = () => {
      const next = status().view
      const group = next?.map?.stacks?.find(cell => cell.x === x && cell.y === y)
      if (next?.map?.board?.id !== view.map.board?.id || !group || group.ids.length !== ids.length ||
          group.ids.some((id, i) => ids[i] !== id || next.entities[id]?.controlled !== stack[i].controlled)) close()
    }
    options.querySelector('button:enabled')?.focus({ preventScroll: true })
  }

  function referee() {
    const { view } = status()
    if (view?.role !== 'gm') return
    const { sessionId } = view
    if (records?.sessionId !== sessionId) records = { sessionId, history: [] }
    const { history } = records
    const actors = Object.values(view.entities)
    const who = select(actors.map(e => [e.id, e.label]), acting()?.id)
    const stat = select([])
    const die = select([4,6,8,10,12,20,100].map(n => ['d' + n, 'd' + n]), 'd20')
    const sign = select([['+', t('+ кубик')], ['-', t('− кубик')]])
    const offset = input('0', 'number')
    const manual = manualModifier(offset)
    const op = select(['≥', '>', '≤', '<', '='].map(symbol => [symbol, symbol]))
    const limit = input('', 'number', t('Порог'))
    for (const [field, name] of [[who,'actor'],[stat,'field'],[die,'die'],[sign,'sign'],[offset,'offset'],[op,'comparison'],[limit,'limit']]) {
      field.name = name
      field.required = true
    }
    limit.step = offset.step = 'any'
    const message = box('rn-negative')
    message.setAttribute('role','alert')
    const preview = box('rn-check-preview')
    const perform = button(t('Проверить'), 'dice', null, 'rn-primary')
    perform.type = 'submit'
    perform.dataset.runner = 'checkRoll'
    const pause = button(t('Пауза для игроков'), 'time', toggle)
    pause.removeAttribute('data-np-hint')
    pause.dataset.runner = 'checkPause'
    const back = button(t('Общие кубики'), 'dice', dice, 'rn-flat')
    const result = box('rn-check-outcome')
    const old = el('details', 'rn-check-history')
    const publicText = box('rn-note')
    const publish = button(t('Отправить итог в общий чат'), 'send', share)
    publish.dataset.runner = 'shareCheck'
    publish.removeAttribute('data-np-hint')
    const outcome = input('', 'text', t('Что произошло после проверки?'))
    outcome.maxLength = 400
    outcome.name = 'note'
    const resultBlock = box('rn-form rn-check-result', result, label(t('Заметка только для себя'), outcome),
      publicText, publish)
    resultBlock.dataset.runner = 'checkResult'
    const form = el('form', 'rn-form', box('rn-line rn-wrap', back, span('rn-push'), pause),
      box('rn-check-fields', label(t('Персонаж или объект'), who), label(t('Числовое поле'), stat)),
      box('rn-check-roll', label(t('Знак'), sign), label(t('Кубик'), die), label(t('Поправка ±'), offset)),
      manual.node,
      box('rn-check-fields', label(t('Сравнение'), op), label(t('Порог'), limit)), preview, perform)
    show('gm-check',t('Разовая проверка'), form, message, resultBlock, old,
      note(t('До 20 последних проверок и их заметки видите только вы, пока стол открыт. Проверка не меняет персонажа или ход. Пауза действует до снятия.')))
    let waiting = false
    const alive = () => form.isConnected && status().view?.sessionId === sessionId && status().view?.role === 'gm'
    const actor = () => status().view?.entities[who.value]
    const row = () => history[0]
    function refresh() {
      if (!alive()) return
      const e = actor(), chosen = stat.value
      const fields = Object.keys(e?.fields ?? {}).filter(field => Number.isFinite(e.fields[field]))
      stat.replaceChildren(...fields.map(field => {
        const option = el('option', '', (e.fieldInfo[field]?.label ?? field) + ' · ' + e.fields[field])
        option.value = field
        return option
      }))
      if (fields.includes(chosen)) stat.value = chosen
      stat.disabled = !fields.length
      perform.disabled = waiting || !fields.length
      pause.disabled = waiting
      pause.querySelector('.rn-caption').textContent = status().view.paused ? t('Снять паузу') : t('Пауза для игроков')
      explain()
    }
    function explain() {
      const field = actor()?.fields[stat.value]
      preview.textContent = Number.isFinite(field)
        ? field + (sign.value === '-' ? ' − ' : ' + ') + die.value + adjustment(offset.valueAsNumber) +
          ' ' + op.value + ' ' + (limit.value || '?') + ' · ' + t('закрытый бросок')
        : t('Числовых полей нет. Выберите другой объект.')
    }
    function renderOutcome() {
      const item = row()
      resultBlock.hidden = !item
      old.hidden = history.length < 2
      if (!item) return
      result.replaceChildren(head(item.caption), span('', item.math), span(item.passed ? 'rn-good' : 'rn-negative', item.result))
      outcome.value = item.note
      publicText.textContent = t('В общий чат попадёт только «{message}»', { message: item.publication })
      publish.disabled = !!item.sent
      publish.querySelector('.rn-caption').textContent = item.sent === true ? t('Итог отправлен') :
        item.sent ? t('Отправляем…') : t('Отправить итог в общий чат')
      old.replaceChildren(el('summary', '', t('Предыдущие проверки · {count}', { count: history.length - 1 })),
        ...history.slice(1).map(item => box('rn-check-outcome', head(item.caption), span('', item.math),
          span(item.passed ? 'rn-good' : 'rn-negative', item.result), item.note && note(item.note))))
    }
    async function toggle() {
      if (waiting || !alive()) return
      waiting = true
      refresh()
      const answer = await dispatch({ kind:'pause', paused: !status().view.paused })
      waiting = false
      if (!answer?.ok) message.textContent = answer?.message ?? t('Не удалось изменить паузу.')
      else message.replaceChildren()
      refresh()
    }
    async function share() {
      const item = row()
      if (!item || item.sent || !alive()) return
      item.sent = 'pending'
      publish.disabled = true
      message.replaceChildren()
      try {
        await api.sendChat(item.publication, sessionId)
        item.sent = true
      } catch (error) {
        item.sent = false
        message.textContent = error.message
      }
      if (alive() && item === row()) renderOutcome()
    }
    form.addEventListener('submit', async event => {
      event.preventDefault()
      if (waiting || !alive()) return
      const e = actor(), field = stat.value, value = e?.fields[field]
      if (!Number.isFinite(value)) return refresh()
      const used = manual.capture()
      const inputs = { value, sign: sign.value, offset: offset.valueAsNumber, operator: op.value, threshold: limit.valueAsNumber }
      const caption = t('{actor} · {field} · состояние №{revision}', {
        actor: e.label, field: e.fieldInfo[field].label, revision: status().view.revision,
      })
      message.replaceChildren()
      waiting = true
      refresh()
      try {
        // На мост уходит только кубик. Поле, порог и заметка остаются в окне.
        const { roll } = await api.sendChat({ kind:'gmRoll', formula:die.value }, sessionId)
        if (!alive()) return
        const check = compareRoll(inputs, roll)
        history.unshift({ ...check, caption:used.commit(caption), sent:false, note:'' })
        history.length = Math.min(history.length, 20)
        renderOutcome()
        resultBlock.scrollIntoView({ block:'nearest' })
      } catch (error) { message.textContent = error.message }
      finally { waiting = false; refresh() }
    })
    live = refresh
    who.addEventListener('change',refresh)
    form.addEventListener('input',explain)
    outcome.addEventListener('input',() => { if (row()) row().note = outcome.value })
    refresh()
    renderOutcome()
    who.focus({ preventScroll:true })
  }

  function dice() {
    const sessionId = status().view?.sessionId
    const field = input('d20', 'text', '2d6+3')
    field.name = 'notation'
    field.required = true
    field.maxLength = 40
    const presets = box('rn-line rn-wrap')
    const roll = button(t('Бросить'), 'dice', null, 'rn-primary')
    roll.dataset.runner = 'roll'
    roll.type = 'submit'
    const error = box('rn-negative')
    error.setAttribute('role', 'alert')
    function highlight() {
      error.replaceChildren()
      for (const b of presets.children) b.setAttribute('aria-pressed', String(b.dataset.die === field.value.trim()))
    }
    for (const notation of ['d6', 'd8', 'd10', 'd12', 'd20']) {
      const b = button(notation, '', () => { field.value = notation; highlight() })
      b.dataset.die = notation
      presets.append(b)
    }
    field.addEventListener('input', highlight)
    highlight()
    const form = el('form', 'rn-form', presets, label(t('Формула броска'), field),
      note(t('Пример · 2d6+3. Результат увидят все в чате. Можно отправить /roll d20 прямо в чат.')), error, roll)
    form.addEventListener('submit', async event => {
      event.preventDefault()
      if (rolling) return
      if (!field.value.trim()) { error.textContent = t('Введите формулу броска.'); return }
      rolling = roll.disabled = true
      try {
        await api.sendChat('/roll ' + field.value.trim(), sessionId)
        if (form.isConnected) { close(); chat() }
      } catch (reason) {
        error.textContent = reason.message
        field.focus()
      } finally { rolling = roll.disabled = false }
    })
    if (status().view.role === 'gm') {
      const check = button(t('Разовая проверка ведущего'), 'list', referee)
      check.dataset.runner = 'referee'
      form.append(check)
    }
    show('dice', t('Бросить кубики'), form)
    field.focus()
    field.select()
  }

  function keys() {
    const { view } = status()
    const actor = acting()
    const actions = quickActions(actor)
    const role = view.role
    const list = JSON.stringify(actions.map(a => [a.name, a.label]))
    const apply = draft => {
      if (active !== 'key-settings' || status().view.role !== role) return
      close()
      saveBindings(draft)
    }
    show('key-settings', role === 'gm' ? t('Клавиши ведущего') : t('Клавиши игрока'),
      bindingPanel(status(), bindings(), actor, actions, apply))
    live = () => {
      if (status().view.role !== role || isHex(view.map) !== isHex(status().view.map) || acting()?.id !== actor?.id ||
        JSON.stringify(quickActions(acting()).map(a => [a.name, a.label])) !== list) close()
    }
  }

  function finishTeam(view) {
    const { sessionId, revision, turns } = view
    const { current, team } = turns
    if (!team?.canEnd || !team.nextActor) return
    const remaining = team.members.slice(team.members.indexOf(current) + 1)
      .map(id => view.entities[id]?.label).filter(Boolean)
    const cancel = button(t('Отмена'), 'back', close)
    const agree = button(t('Завершить ход команды'), 'flag', () => {
      if (agree.disabled) return
      agree.disabled = true
      send({ kind: 'endTeam', actor: current, sessionId, revision }).finally(() => { agree.disabled = false })
    }, 'rn-primary')
    agree.dataset.runner = 'confirmTeam'
    show('finish-team', t('Завершить ход команды «{team}»?', { team: team.label }),
      note(remaining.length === 1 ? t('Пропустит ход в этом раунде — {name}.', { name: remaining[0] })
        : t('Пропустят ход в этом раунде — {names}.', { names: remaining.join(', ') })),
      note(team.nextLabel ? t('Ход перейдёт к команде «{team}».', { team: team.nextLabel }) : t('Игра перейдёт к следующей команде.')),
      box('rn-line rn-wrap', cancel, agree))
    cancel.focus()
    live = () => {
      const current = status().view
      if (current?.sessionId !== sessionId || current.revision !== revision) close()
    }
  }

  function cellLabels(current, apply) {
    const entries = Object.values(status().view.map?.landscape?.legend ?? {})
    const choices = labelModes.map(([id, title, detail]) => {
      if (id === 'auto' && status().view.map?.background) detail = t('Поверх иллюстрации остаются подписи автора. При отдалении текст исчезает.')
      if (id === 'terrain' && !entries.length) detail = t('У известных клеток пока нет названий местности.')
      if (id === 'badge' && !entries.some(e => e.badge)) detail = t('На известной части карты пока нет авторских подписей.')
      const option = button('', '', () => { close(); apply(id) })
      option.dataset.cellLabels = id
      option.setAttribute('aria-pressed', String(current === id))
      option.append(span('', icon(current === id ? 'check' : 'labels', 16)), box('',
        el('strong', '', title), span('', detail)))
      return option
    })
    show('cell-labels', t('Подписи на клетках'),
      note(t('Ваш выбор сохраняется на этом устройстве отдельно для каждого имени и роли.')),
      box('rn-label-options', ...choices),
      note(t('Расход сил зависит от правил персонажа. Для точной цены проверьте действие. Если текст не помещается, приблизьте карту или наведите на клетку.')))
    layer.querySelector('[aria-pressed=true]')?.focus({ preventScroll: true })
  }

  function help() {
    const { view, connection } = status()
    const player = view.role === 'player'
    const owner = connection === 'host' || connection === 'local'
    show('help', t('Как играть'), ...(view.description ? [head(view.name), note(view.description)] : []),
      note(t('Щёлкните правой кнопкой по цели и выберите действие. Проверьте цену и подтвердите под картой или клавишей Enter. Для дополнительных параметров откройте «Действия» или используйте панель быстрых действий.')),
      owner && !player && api.generators && note(status().excursion
        ? t('Откройте «Вылазка» → «Подсказки и возврат к кампании». «Взять за основу» создаст копию настроек. Правки в «Шаблонах стола» не затронут карту до подтверждения замены. Сначала сохраните партию, если хотите вернуться к этой вылазке.')
        : t('Если группа свернула с маршрута, откройте «Ведущий» → «Вне плана» → «Шаблоны стола». Настройте место или импортируйте .npgen. Сохраните партию, чтобы оставить изменения. В файле шаблона есть заметки ведущего.')),
      note(t('В путешествии соседний бесплатный шаг выполняется после проверки. Двойной щелчок по одной клетке подтверждает движение после проверки. Можно выбрать клетку один раз и нажать Enter. Перетаскивание только показывает путь.')),
      note(t('В путешествии щёлкните по своей фигуре или портрету и двигайтесь стрелками. Можно сразу выбрать другого своего героя. Удержание повторяет шаги до преграды или роста цены. При выборе цели стрелки перемещают курсор.')),
      isHex(view.map) && note(t('У гекса шесть соседей. Шаги вверх и вниз сохраняют номер столбца. Для второго соседа в ряду используйте диагонали или щёлкните по нему.')),
      isHex(view.map) && note(hexKeyHint(bindings())
        ? t('Диагонали · {keys}. Их можно изменить в разделе «Диагонали гексов».', { keys: hexKeyHint(bindings()) })
        : t('Откройте «Настроить клавиши» и назначьте свободные клавиши в разделе «Диагонали гексов».')),
      view.turns.mode === 'turns' && note(t('В пошаговом режиме действует участник, чей ход сейчас идёт.') +
        (bindings().endTurn ? ' ' + t('Клавиша {key} передаёт ход следующему персонажу.', { key: keyLabel(bindings().endTurn) }) : '')),
      view.turns.team && note(t('«Передать ход» отдаёт очередь следующему персонажу своей команды. «Завершить ход команды» передаёт ход другой стороне. Пропустить остальных можно только с правом управления всеми оставшимися героями или от лица ведущего.')),
      note(t('Нажмите «Окна» в верхнем меню, чтобы переместить панели, поменять их местами или вернуть стандартный вид. Раскладка сохраняется на этом устройстве отдельно для каждого имени и роли.')),
      view.map && note(t('Кнопка «Aa» под картой меняет подписи клеток.') + ' ' +
        (view.map.background ? t('На иллюстрации по умолчанию видны только пометки автора.') :
          t('По умолчанию видны пометки автора или цена местности, если она отличается от единицы.')) +
        ' ' + t('При отдалении надписи исчезают. Полные сведения доступны при наведении.')),
      view.map && note(t('Карандаш под картой включает общее рисование. Ведите мышью от руки или удерживайте Shift для прямой линии. Цвет назначается каждому игроку отдельно, его можно сменить. Средняя кнопка двигает карту, Esc возвращает управление героями. Рисунки видны только на разведанной территории и остаются до смены ведущего или закрытия партии.')),
      note(t('Потяните фон, чтобы сдвинуть карту. Пробел с мышью или средняя кнопка двигают карту и за фигуру. Колесо меняет масштаб у указателя. Кнопки под картой возвращают камеру к персонажу и переключают мини-карту.')),
      view.map && note(t('В путешествии можно встать на клетку видимого участника, если разрешают правила. Число на фишке покажет размер группы. Нажмите на неё и выберите героя. В бою группа разойдётся по ближайшим свободным клеткам.')),
      player && view.turns.mode === 'turns' && note(t('В чужой ход смотрите на имя над картой. Цветная полоса и надпись «Чужой ход» в журнале выделяют ответ другого участника.')),
      note(t('Вкладки «Лист», «Действия», «Журнал» и «Чат» занимают всю панель. У чата и журнала кнопка рядом с крестиком выносит вкладку в окно и возвращает её на место. Перетащите окно за заголовок, измените размер за угол. В журнале раскройте «Путь» для подробностей.')),
      note(t('Наведите на действие, чтобы прочитать описание. Нажмите значок информации или правую кнопку мыши, чтобы оставить описание открытым.')),
      view.map?.fog && note(t('В тумане видны только открытые участки карты. Затемнённые клетки исследованы, но вы не видите, кто там находится.')),
      view.map && (player ? note(t('Глаз на клетке обозначает отметку ведущего. Нажмите на глаз, чтобы прочитать её.'))
        : note(t('Нажмите глаз под картой, затем выберите клетку щелчком или стрелками и Enter. На пустой клетке работает правая кнопка мыши. На фигуре удерживайте Shift при щелчке правой кнопкой. Отметку видите только вы, пока не разрешите показ игрокам.'))),
      !player && note(t('На паузе выберите любую фигуру для действий вне очереди. Проверки и затраты сохраняются. Завершение хода всегда относится к текущему участнику.')),
      !player && note(t('В полном листе нажмите «Добавить запись». Выдайте предмет, опишите состояние или оставьте подсказку. Владелец и остальные игроки увидят только то, что вы откроете.')),
      !player && view.parameters?.length > 0 && note(t('Откройте «Ведущий» → «Параметры партии». Для каждого значения есть своя кнопка «Применить».')),
      !player && note(t('Чтобы снять отдельное состояние, откройте полный лист, нажмите «Снять» рядом с его названием и подтвердите.')),
      !player && note(t('Для расстановки без затрат и очереди включите «Ставить» и двигайте выбранную фигуру клавишами или мышью. Можно также удерживать Shift при перетаскивании. Чтобы идти по правилам, выберите ходьбу.')),
      button(t('Настроить клавиши'), 'keys', keys),
      !player && connection !== 'local' && note(t('В комнате нажмите «Передать роль» рядом с именем участника. Новый ведущий увидит секреты партии. Доступ к файлам останется у владельца.')),
      player && owner && note(t('В комнате нажмите «Вернуть роль ведущего» рядом со своим именем, чтобы снова вести партию.')),
      player && !status().practice && note(t('В чате нажмите «Ведущему» для личного ответа. Второе нажатие вернёт общий черновик. Команда /gm текст отправляет одно сообщение только ведущему.')),
      player ? note(t('В комнате можно попросить свободного персонажа из списка ведущего. Он решает, кому передать управление.'))
        : note(t('Для личного сообщения напишите в чат /w Имя текст. Если имя с пробелами, используйте кавычки — /w "Два Слова" текст.')),
      note(t('Кнопка «Кубики» находится под панелью вкладок. Команда /roll 2d6+3 публикует бросок в чате.')),
      !player && note(t('В «Кубиках» откройте «Разовая проверка ведущего». Выберите поле, знак, кубик, поправку и порог. При необходимости остановите игроков кнопкой паузы. Запишите исход для себя или отправьте краткий итог в чат отдельно.')),
      note(t('Тёмная штриховка означает преграду. Золотистая показывает примерную область действия. Число на настиле описывает местность. Затраты появятся после проверки цели. Золотом отмечен выбор, бирюзой — доступная цель.')),
      ...[[['west','north','south','east'].map(id => keyLabel(bindings()[id], true) || '·').join(' '), t('Шаг влево, вверх, вниз, вправо')],
        [t('Стрелки'), t('Перемещение курсора при выборе цели')], ['Enter', t('Выбор или подтверждение')],
        [view.turns.mode === 'turns' && keyLabel(bindings().endTurn), t('Передать ход следующему')],
        [view.turns.team && keyLabel(bindings().endTeam), t('Завершить ход команды')],
        ['Esc', t('Отмена или закрытие')], ['Ctrl + Enter', t('Чат')], [keyLabel(bindings().journal), t('Журнал')],
        [keyLabel(bindings().objects), t('Объекты')], [keyLabel(bindings().center), t('Вернуться к персонажу')],
        [keyLabel(bindings().dice), t('Кубики')], ...(owner ? [['Ctrl + S', t('Сохранить партию')]] : []), ['F1', t('Справка')]].filter(([key]) => key).map(([key, description]) =>
        box('rn-detail', el('kbd', '', key), span('', description))))
  }

  return { close, forgetChecks: () => { records = null }, room, players, objects, tools, modes, dice, sheet, stack, mark, keys, cellLabels, help, finishTeam, showJoin,
    active: () => active, roomBadge: hub.badge, updateHub: hub.update, resetHub: hub.reset,
    refresh(extrasOnly = false) {
      if (!extrasOnly || active === 'players' || active === 'room' || active === 'sheet' || servicePage()) live?.()
    } }
}
