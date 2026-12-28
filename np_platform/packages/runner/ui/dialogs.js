import { sheetRulings } from './rulings.js'
import { rulesDialog } from './editions.js'
import { showParameters } from './parameters.js'
import { showExcursion } from './excursion.js'
import { bindingPanel, hexKeyHint, keyLabel } from './bindings.js'
import { isHex } from '../../engine/grid.js'
import { labelModes } from './cell-labels.js'
import { travelTitle } from './travel-log.js'
import { box, button, editor, el, head, icon, input, label, note, portrait, readable, select, span } from './widgets.js'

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
  const more = button('Ещё', '', () => {
    opened.set(first, opened.get(first) + 40)
    render()
    ;(more.isConnected ? more : toggle).focus({ preventScroll: true })
  }, 'rn-flat')
  const row = box('rn-log-row rn-travel-run', box('rn-log-title', rev, toggle), list)
  function render() {
    const n = opened.get(first) ?? 0
    toggle.replaceChildren(n ? '▾ ' : '▸ ', phrase())
    toggle.setAttribute('aria-expanded', String(n > 0))
    toggle.title = n ? 'Свернуть перемещения' : 'Показать перемещения'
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

export function journalRow(entry, view, full = false, members = [], opened = new Map(), turns) {
  if (entry.kind === 'travelGroup') return travelRow(entry, view, full, members, opened, turns)
  const name = id => turns?.name(view, id) ?? view.entities[id]?.label ?? ''
  let text = entry.text
  const player = entry.command?.player
  if (entry.kind === 'assign' && player) {
    const name = members.find(m => m.id === player)?.name ?? (player.startsWith('local:') ? player.slice(6) : 'прежний игрок')
    text = (view.entities[entry.command.actor]?.label ?? entry.command.actor) + ' — управляет ' + name
  }
  const title = box('rn-log-title', span('rn-rev', entry.revision),
    turns?.phrase(view, text, entry.actor ?? entry.command?.actor) ?? span('', text))
  const row = box('rn-log-row', title)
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
      for (const roll of receipt.rolls ?? []) row.append(box('rn-change', (roll.notation ?? 'Бросок') + ' · ' + roll.total))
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
  const name = input(hosting ? 'Ведущий' : '', 'text', 'Имя за столом')
  name.maxLength = 32
  const host = hosting ? select((status.addresses ?? ['127.0.0.1']).map(ip =>
    [ip, ip + (ip === '127.0.0.1' || ip === '::1' ? ' · этот компьютер' : '')])) : input('', 'text', 'IP ведущего')
  const port = input(fixedPort ?? 47821, 'number')
  port.min = 1
  port.max = 65535
  const password = input('', 'password', 'Пароль комнаты')
  for (const [key, field] of Object.entries({ name, host, port, password })) field.name = key
  password.maxLength = 256
  password.autocomplete = 'new-password'
  for (const field of [host, port, password, name]) field.required = true
  const submit = button(hosting ? 'Открыть комнату' : 'Подключиться', 'group', null, 'rn-primary')
  submit.dataset.runner = hosting ? 'host' : 'join'
  submit.type = 'submit'
  let endpoint, help
  if (web) {
    const here = 'Только на этом компьютере · 127.0.0.1'
    endpoint = fixedPort != null ? note(here + ' · порт ' + fixedPort)
      : box('rn-endpoint rn-local', note(here), label('Порт', port))
    help = hosting ? 'Задайте пароль. После открытия комнаты вы сможете пригласить игрока в отдельную вкладку.'
      : fixedPort != null ? 'Комната выбрана по ссылке. Введите своё имя и пароль от ведущего.'
        : 'Укажите порт и пароль комнаты ведущего. Каждому игроку нужна своя вкладка.'
  } else {
    endpoint = box('rn-endpoint', label(hosting ? 'Интерфейс ведущего' : 'Адрес ведущего', host), label('Порт', port))
    help = hosting ? 'Выберите адрес LAN или VPN. Адрес 127.0.0.1 доступен только на этом компьютере. Сообщите игрокам адрес, порт и уникальный длинный пароль.'
      : 'Введите IP-адрес ведущего в локальной сети или подключённой VPN. Файлы игры не нужны.'
  }
  const form = el('form', 'rn-form', label('Ваше имя', name), endpoint, label('Пароль', password), note(help), submit)
  form.addEventListener('submit', async event => {
    event.preventDefault()
    if (submit.disabled) return
    submit.disabled = true
    form.setAttribute('aria-busy', 'true')
    submit.querySelector('.rn-caption').textContent = 'Подключение…'
    try {
      await accept({ host: web ? '127.0.0.1' : host.value.trim(), port: fixedPort ?? port.valueAsNumber,
        name: name.value.trim(), password: password.value })
    } finally {
      submit.disabled = false
      form.removeAttribute('aria-busy')
      submit.querySelector('.rn-caption').textContent = hosting ? 'Открыть комнату' : 'Подключиться'
      password.value = ''
    }
  })
  return form
}

function invitation(port) {
  // Не переносим query, hash или путь вкладки ведущего.
  const link = el('a', 'rn-invite', icon('next'), 'Открыть вкладку игрока')
  link.dataset.runner = 'invite'
  link.href = '/?join=' + encodeURIComponent(port)
  link.target = '_blank'
  link.rel = 'noopener noreferrer'
  const url = input(link.href)
  url.readOnly = true
  url.setAttribute('aria-label', 'Ссылка для игрока')
  url.addEventListener('focus', () => url.select())
  const feedback = note('Ссылка действует только на этом компьютере. Пароль сообщите отдельно.')
  feedback.setAttribute('role', 'status')
  const copy = button('Копировать', 'link', async () => {
    try {
      await navigator.clipboard.writeText(link.href)
      feedback.textContent = 'Ссылка скопирована. Она работает только на этом компьютере.'
    } catch {
      url.focus()
      url.select()
      feedback.textContent = 'Ссылка только для этого компьютера. Скопируйте её вручную через Ctrl+C.'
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
    throw Error('Проверьте значения поля, броска, поправки и порога.')
  const sum = value + (sign === '-' ? -roll.total : roll.total) + offset
  if (!Number.isFinite(sum)) throw Error('Слишком большое значение проверки.')
  const tests = { '≥': sum >= threshold, '>': sum > threshold, '≤': sum <= threshold, '<': sum < threshold, '=': sum === threshold }
  if (!Object.hasOwn(tests, operator)) throw Error('Выберите сравнение.')
  const passed = tests[operator]
  const verdict = passed ? 'успех' : 'неудача'
  return {
    math: value + (sign === '-' ? ' − ' : ' + ') + roll.total + ' (' + roll.formula + ')' + adjustment(offset) + ' = ' + sum,
    passed,
    result: (passed ? 'Успех' : 'Неудача') + ' · проверка ' + sum + ' ' + operator + ' ' + threshold,
    publication: 'Проверка ведущего · ' + verdict + '. Бросок ' + roll.formula + ' → ' + roll.total,
  }
}

export function dialogs({ layer, body, status, api, update, report, dispatch, choose, acting, quickActions, bindings, saveBindings, chat }) {
  let active, restore, live, records, rolling = false
  function close() {
    active = live = null
    layer.hidden = true
    body.inert = false
    layer.replaceChildren()
    if (restore?.isConnected) restore.focus({ preventScroll: true })
    restore = null
  }
  function show(key, title, ...parts) {
    if (!active) restore = document.activeElement
    live = null
    active = key
    const heading = el('h2', '', title)
    const panel = box('rn-dialog rn-' + key, box('rn-dialog-title', heading,
      button('', 'close', close, 'rn-flat rn-push', 'Закрыть (Esc)')), box('rn-dialog-body', ...parts))
    panel.setAttribute('role', 'dialog')
    panel.setAttribute('aria-modal', 'true')
    panel.setAttribute('aria-label', title)
    layer.replaceChildren(panel)
    layer.hidden = false
    body.inert = true
    panel.querySelector('button').focus({ preventScroll: true })
  }
  layer.addEventListener('click', event => { if (event.target === layer) close() })
  layer.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return
    const items = layer.querySelectorAll('button:enabled,input:enabled,select:enabled,textarea:enabled,a[href]')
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
    const remove = button('Убрать из очереди', 'minus', () => {
      const confirm = button('Убрать из очереди', 'check',
        () => send({ kind: 'remove', actor: entity.id }), 'rn-primary')
      confirm.dataset.runner = 'confirmRemove'
      show('confirm', 'Убрать из очереди · ' + entity.label + '?',
        note('Управление персонажем будет отозвано. Фигура останется на карте. Вернуть в очередь можно загрузкой сохранения или началом новой партии.'),
        box('rn-line', button('Назад', 'back', back), confirm))
    }, '', 'Убрать из очереди · ' + entity.label)
    remove.dataset.runner = 'remove'
    remove.dataset.remove = entity.id
    return remove
  }

  function statusControls(entity, view) {
    const actor = entity.id, { sessionId } = view
    const list = box('rn-status-list')
    let signature, prompt, pending = false

    function duration(effect) {
      const time = effect.remaining == null ? 'Без таймера' : 'Осталось ' + effect.remaining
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
      if (entries.length) list.append(head('Состояния'))
      for (const [name, effect] of entries) {
        const summary = note(duration(effect))
        const clear = button('Снять', 'minus', () => ask(name, clear, summary), '', 'Снять · ' + name)
        clear.dataset.clearStatus = name
        clear.setAttribute('aria-label', 'Снять · ' + name)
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
      const confirm = button('Снять состояние', 'check', commit, 'rn-primary')
      confirm.dataset.runner = 'confirmClear'
      const back = button('Отмена', 'back', cancel)
      const details = note('')
      const panel = box('rn-status-ask', span('', entity.label + ' · Снять состояние «' + name + '»?'),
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
          summary.textContent = 'Действие завершено'
          details.hidden = true
          feedback.textContent = 'Состояние уже снято или истекло.'
          return
        }
        const effect = effects[name]
        summary.textContent = duration(effect)
        details.textContent = (effect.stacks > 1 ? 'Снимаются все уровни. ' : '') +
          'Сработают правила завершения состояния.'
        if (now.revision !== revision)
          feedback.textContent = 'Партия изменилась. Сверьте состояние перед снятием.'
      }
      async function commit() {
        if (pending || confirm.disabled || !panel.isConnected) return
        refresh()
        if (confirm.disabled || !panel.isConnected) return
        if (revision !== status().view.revision) {
          revision = status().view.revision
          feedback.textContent = 'Проверьте обновлённое состояние и подтвердите снятие ещё раз.'
          return
        }
        pending = true
        panel.setAttribute('aria-busy', 'true')
        feedback.textContent = ''
        const result = await send({ kind: 'clear', actor, status: name, sessionId, revision })
        pending = false
        if (!panel.isConnected) return
        panel.removeAttribute('aria-busy')
        feedback.textContent = result?.code === 'STALE' ? 'Партия изменилась. Проверьте состояние и подтвердите снятие ещё раз.'
          : result?.message || 'Нет подтверждения. Проверьте состояние.'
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
    const state = status(), { view } = state
    const actor = entity.id
    const parts = [box('rn-line', portrait(state, entity), box('', head(entity.type), note(actor)))]
    parts.push(...sheetRulings(entity, view, { show, close, send, status, sheet }))
    for (const [field, value] of Object.entries(entity.fields)) {
      const info = entity.fieldInfo[field]
      if (entity.editable?.includes(field)) {
        const edit = editor(view, info.type, value)
        parts.push(formRow(info.label, edit.field, 'Изменить', () => ({ kind: 'set', actor, field, value: edit.read() })))
      } else parts.push(box(info.type === 'String' ? 'rn-detail rn-summary' : 'rn-detail', span('', info.label), span('', readable(view, value))))
    }
    const statuses = Object.entries(entity.statuses ?? {})
    const effects = view.role === 'gm' && statusControls(entity, view)
    if (effects) parts.push(effects.list)
    else if (statuses.length) parts.push(head('Состояния'), ...statuses.map(([id, s]) =>
      box('rn-detail', span('', id), span('', s.remaining == null ? 'Постоянно' : 'Осталось ' + s.remaining))))
    if (view.role === 'gm') {
      parts.push(head('Инструменты ведущего'))
      const actions = box('rn-line rn-wrap', button(entity.hidden ? 'Показать игрокам' : 'Скрыть от игроков',
        entity.hidden ? 'eye' : 'blind', () => send({ kind: 'hide', actor, hidden: !entity.hidden })))
      if (statuses.length) actions.append(button('Тик состояний', 'time', () => send({ kind: 'tick', actor })))
      if (view.turns.mode === 'turns' && view.turns.participants.includes(actor))
        actions.append(removeButton(entity, () => sheet(entity)))
      parts.push(actions)
      if (entity.position) {
        const x = input(entity.position.x, 'number'), y = input(entity.position.y, 'number')
        x.min = y.min = 0
        x.max = view.map.tiles[0].length - 1
        y.max = view.map.tiles.length - 1
        x.required = y.required = true
        const place = button('Переместить', 'route', null)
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
        const row = formRow('Статус', effect, 'Наложить', () => ({ kind: 'apply', actor, status: effect.value }))
        row.querySelector('button').dataset.runner = 'applyStatus'
        parts.push(row)
      }
    }
    show('sheet', entity.label, ...parts)
    if (effects) live = effects.refresh
    if (view.role === 'player') live = () => {
      const current = status().view.entities[actor]
      if (!current) return close()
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
    const title = 'Отметка · (' + x + ', ' + y + ')'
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
    const save = button('Сохранить', 'check', null, 'rn-primary rn-push')
    save.dataset.runner = 'saveMark'
    save.type = 'submit'
    const erase = button('Стереть метку', 'close', () => commit(true), 'rn-flat')
    erase.dataset.runner = 'eraseMark'
    const form = el('form', 'rn-mark-editor', label('Текст отметки', field),
      el('label', 'rn-check', shared, 'Показывать игрокам в поле зрения'), feedback,
      box('rn-line rn-wrap', previous && erase, save))
    function assess() {
      const length = [...field.value.trim()].length
      const full = !previous && status().view.map?.marks?.length >= 256
      feedback.textContent = full ? 'На этой карте уже 256 отметок. Сотрите одну из них.'
        : (shared.checked ? 'Общая отметка' : 'Только для ведущего') + ' · ' + length + ' из 120'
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
    const parts = [note('Сейчас · ' + (view.mode?.label ?? (view.turns.mode === 'free' ? 'Путешествие' : 'Бой')) + (gm ? '' : ' · ' + actor.label))]
    if (gm && typeof view.paused === 'boolean') {
      const pause = button(view.paused ? 'Снять паузу' : 'Пауза для игроков', 'time', async () => {
        const answer = await dispatch({ kind: 'pause', paused: !view.paused })
        if (answer?.ok && active === 'modes') modes()
      })
      pause.dataset.runner = 'pause'
      const access = button(view.modeAccess ? 'Запретить переходы' : 'Разрешить переходы', 'compass', async () => {
        const answer = await dispatch({ kind: 'modeAccess', allowed: !view.modeAccess })
        if (answer?.ok && active === 'modes') modes()
      })
      access.dataset.runner = 'modeAccess'
      parts.push(box('rn-line rn-wrap', pause, access), note(view.paused
        ? 'Игроки на паузе. Вы можете действовать за любую фигуру по правилам или включить расстановку без затрат.'
        : 'Пауза остановит игроков и позволит вам действовать за любую фигуру. Переходы игроков ограничены правилами кампании.'))
    }
    for (const mode of choices) {
      const b = button(mode.label, mode.flow === 'turns' ? 'aim' : 'compass', () => selectMode(mode),
        'rn-mode-option', mode.label)
      b.dataset.modeId = mode.id
      b.append(span('rn-push rn-muted', mode.flow === 'turns' ? 'По очереди' : 'Без очереди'))
      parts.push(b)
    }
    show('modes', 'Сменить режим', ...parts)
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
      const parts = [note(turns ? 'Начнётся первый раунд. Очерёдность определят правила игры.'
        : 'Персонажи смогут действовать без очереди. Положение фигур на карте сохранится.')]
      if (turns && view.map?.stacks?.length) parts.push(note(
        'В общих клетках первый пришедший останется на месте. Остальные займут ближайшие свободные клетки без платы за шаг.'))
      const confirm = button('Перейти · ' + mode.label, 'check', () => send(cmd), 'rn-primary')
      confirm.dataset.runner = 'confirmMode'
      if (gm && turns) {
        const list = box('rn-choice-list')
        const roster = view.roster ?? view.turns.participants
        const controls = []
        const count = note('')
        function recount() {
          cmd.participants = controls.filter(b => b.checked).map(b => b.value)
          count.textContent = cmd.participants.length ? 'В очереди · ' + cmd.participants.length + ' из ' + controls.length
            : 'Очередь будет пустой. Ходы не начнутся.'
        }
        for (const id of roster) {
          const e = view.entities[id]
          const check = input(id, 'checkbox')
          check.dataset.participant = id
          check.checked = (mode.participants ?? roster).includes(id)
          check.addEventListener('change', recount)
          controls.push(check)
          list.append(el('label', 'rn-check', check, portrait(status(), e), e.label,
            e.hidden && span('rn-muted', 'Скрыт от игроков')))
        }
        const all = button('Все', 'group', () => { for (const c of controls) c.checked = true; recount() })
        if (roster.length) parts.push(box('rn-line', head('Участники'), all), list)
        parts.push(count)
        recount()
      } else if (gm && mode.participants?.length) {
        parts.push(note('Участники · ' + mode.participants.map(id => view.entities[id].label).join(', ')))
      }
      parts.push(box('rn-line', button('Назад', 'back', modes), confirm))
      show('modes', mode.label, ...parts)
      live = check
    }
  }

  function tools() {
    const { turns, time, mode } = status().view
    const amount = input(1, 'number')
    amount.min = 1
    amount.required = true
    const free = turns.mode === 'free'
    const parts = [head((mode?.label ?? '') + (free ? ' · без очереди' : turns.current ? ' · раунд ' + turns.round : ' · очередь пуста')),
      box('rn-line rn-wrap', mode ? button('Сменить режим', 'compass', modes)
        : button(free ? 'Начать ходы' : 'Свободный режим', 'load',
          () => send({ kind: 'mode', mode: free ? 'turns' : 'free' })),
      !free && turns.current && button('Пропустить ход', 'next', () => send({ kind: 'skip' }))),
      formRow('Добавить время · сейчас ' + time, amount, 'Добавить', () => ({ kind: 'time', amount: amount.valueAsNumber })),
      button('Назначить персонажей', 'group', room)]
    if (status().view.role === 'gm') {
      const activeTrip = !!status().excursion
      const trip = button(activeTrip ? 'Подсказки и возврат к кампании' : 'Вне плана · создать локацию', 'map', () => {
        live = showExcursion({ show, dispatch, status, back: tools, generators: api.generators })
      }, activeTrip ? 'rn-primary' : '')
      trip.dataset.runner = 'excursion'
      parts.splice(activeTrip ? 0 : 2, 0, trip)
    }
    if (status().view.role === 'gm' && status().view.parameters?.length) {
      const parameters = button('Параметры партии', 'edit', () => {
        live = showParameters({ show, close, status, dispatch, back: tools })
      })
      parameters.dataset.runner = 'parameters'
      parts.push(parameters)
    }
    if (api.editionInfo && !status().excursion) {
      const rules = button('Правила партии', 'book', () =>
        rulesDialog({ api, show, report, update, back: tools, status }))
      rules.dataset.runner = 'editions'
      parts.push(rules)
    }
    if (!free && turns.order.length) {
      parts.push(head('Очередь хода'))
      for (const id of turns.order) {
        const entity = status().view.entities[id]
        parts.push(box('rn-detail', span('', entity.label + (id === turns.current ? ' · сейчас' : '')),
          removeButton(entity, tools)))
      }
    } else if (!free) parts.push(note('Участников нет. Загрузите более раннее сохранение или начните новую партию.'))
    show('tools', 'Ведущий', ...parts)
  }

  function objects() {
    const find = input('', 'search', 'Имя или тип')
    const list = box('rn-objects')
    let lastList
    function filter() {
      const query = find.value.toLocaleLowerCase().trim()
      const current = status()
      const visible = Object.values(current.view.entities).filter(e =>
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
      if (!list.childElementCount) list.append(note('Совпадений нет.'))
      if (focus && !list.contains(document.activeElement)) find.focus({ preventScroll: true })
    }
    find.addEventListener('input', filter)
    filter()
    show('catalog', 'Объекты сцены', label('Поиск', find), list)
    live = filter
    find.focus()
  }

  function showJoin() {
    if (['client', 'host'].includes(status().connection)) return room()
    if (status().connection === 'disconnected') return close()
    const form = connectionForm(status(), false, async opts => {
      try {
        const result = await api.join(opts)
        close()
        update(result)
      } catch (error) { report(error.message, true) }
    }, api.web)
    show('join', 'Войти в комнату', form)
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
    const apply = button('Готово', 'check', async () => {
      const participants = choices.filter(e => e.checked).map(e => e.value)
      const answer = await dispatch({ kind: 'pool', participants })
      if (answer?.ok && active === 'pool') room()
    }, 'rn-primary')
    apply.dataset.runner = 'savePool'
    show('pool', 'Кого можно попросить',
      note('Отметьте свободных персонажей. Игроки увидят список и смогут отправить вам запрос. Управление выдаёте вы.'),
      choices.length ? list : note('Свободных видимых персонажей нет.'),
      box('rn-line', button('Назад', 'back', room), apply))
    live = () => {
      const next = status().view
      if (JSON.stringify([next.roster, next.assignments]) !== JSON.stringify([view.roster, view.assignments]) ||
        choices.some(c => !next.entities[c.value] || next.entities[c.value].hidden)) room()
    }
  }

  function room() {
    const state = status(), local = state.connection === 'local', hosting = state.connection === 'host'
    const lobby = box('rn-lobby')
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
      const modes = [['host', 'Создать комнату'], ['join', 'Войти к ведущему'], ['table', 'За столом']]
      function switchMode(method) {
        Array.from(tabs.children).forEach((tab, i) => tab.setAttribute('aria-pressed', modes[i][0] === method))
        area.replaceChildren(method === 'table' ? lobby : connectionForm(state, method === 'host',
          opts => connect(method, opts), api.web && { joinPort: null }))
      }
      for (const [key, title] of modes) tabs.append(button(title, '', () => switchMode(key)))
      switchMode('host')
      parts.push(tabs, area)
    } else {
      const address = state.practice ? 'Тренировка' : api.web ? 'Порт комнаты · ' + state.endpoint.port : endpointText(state.endpoint)
      parts.push(box('rn-line', icon('group'), el('strong', 'rn-address', address),
        button(hosting ? 'Закрыть комнату' : state.practice ? 'Завершить' : 'Выйти', 'back', () => {
          show('confirm', hosting ? 'Закрыть комнату?' : state.practice ? 'Завершить тренировку?' : 'Выйти из комнаты?',
            note(hosting ? 'Игроки отключатся. Вы сможете продолжить партию локально.' : state.practice ? 'Текущая тренировка завершится.' :
              'Для нового входа понадобится пароль и повторное назначение персонажа.'),
            box('rn-line', button('Назад', 'back', room), button('Подтвердить', 'check', async () => {
              try { const result = await api.leave(); close(); update(result) }
              catch (error) { report(error.message, true) }
            }, 'rn-primary')))
        }, 'rn-push')))
      if (hosting && api.web) parts.push(invitation(state.endpoint.port))
      parts.push(lobby)
    }
    function refresh() {
      const { view, me, members, requests = [], pool: available = [], requested, notice, practice } = status()
      const content = []
      const roster = view.roster ?? view.turns.participants
      if (hosting || local) {
        const key = JSON.stringify([members, roster, view.assignments, view.pending, requests, available,
          roster.map(id => view.entities[id].hidden)])
        if (key === previousRoster) return
        previousRoster = key
      } else {
        const key = JSON.stringify([members, available, requested, notice, Object.values(view.entities)
          .filter(e => e.controlled || e.assigned).map(e => [e.id, e.controlled])])
        if (key === previousRoster) return
        previousRoster = key
      }
      const focused = document.activeElement?.closest?.('[data-assign]')?.dataset.assign
      let refocus
      if (!local) {
        const heading = box('rn-line', head('Участники'))
        if (hosting) {
          const manage = button('Кого можно попросить · ' + available.length, 'group', pool, 'rn-flat rn-push')
          manage.dataset.runner = 'pool'
          heading.append(manage)
          for (const { actor, player } of requests) {
            const name = members.find(m => m.id === player)?.name
            if (!name || !view.entities[actor]) continue
            const give = button('Назначить', 'check', () => send({ kind: 'assign', actor, player }), 'rn-primary')
            give.dataset.grant = actor
            const decline = button('Отклонить', 'close', () => send({ kind: 'declineControl', actor, player }))
            decline.dataset.decline = actor
            content.push(box('rn-line rn-wrap rn-wish', span('', name + ' просит · ' + view.entities[actor].label), give, decline))
          }
        }
        content.push(heading, ...members.map(m => box('rn-detail',
          span('', m.name + (m.id === me ? ' · вы' : '') + (m.id === 'gm' && m.name !== 'Ведущий' ? ' · ведущий' : '')),
          span(m.online ? 'rn-good' : 'rn-muted', m.online ? 'В сети' : 'Нет связи'))))
      }
      if (view.role === 'gm') {
        let guide = local ? 'Ведущий выполняет команды за всех. Для игры за одним столом можно подписать места игроков.'
          : 'Новому игроку назначьте персонажа. После загрузки сохранения подтвердите назначения заново.'
        if (webHost) {
          guide = members.length === 1 ? 'Когда игрок войдёт в своей вкладке, его имя появится в списке под персонажем.'
            : 'Выберите игрока и нажмите «Назначить». Крестик вернёт управление вам.'
          if (view.pending?.length) guide += ' После загрузки назначьте игроков заново.'
        }
        content.push(head('Управление персонажами'), note(guide))
        for (const actor of roster) {
          const owner = view.assignments?.[actor]
          const member = members.find(m => m.id === owner)
          const seat = owner?.startsWith('local:') ? owner.slice(6) : ''
          const options = [['', 'Ведущий'], ...members.filter(m => m.id !== 'gm').map(m =>
            [m.id, m.name + (!m.online ? ' · нет связи' : '')])]
          const field = local ? input(seat, 'text', 'Ведущий') : select(options, member?.id ?? '')
          field.maxLength = 32
          const pending = view.pending?.includes(actor)
          let labelText = view.entities[actor].label + (pending ? ' · подтвердите' : '') +
            (owner && !member && !seat ? ' · прежний игрок' : '')
          if (hosting) {
            const previous = choices.get(actor)
            if (previous && previous.owner === owner && options.some(([id]) => id === previous.field.value))
              field.value = previous.field.value
            choices.set(actor, { owner, field })
            const control = pending ? 'нужно назначить заново' : !owner ? 'ведёте вы'
              : member ? 'управляет ' + member.name + (member.online ? '' : ' · нет связи')
                : seat ? 'за столом · ' + seat : 'игрок вышел'
            labelText = view.entities[actor].label + ' · ' + control + (view.entities[actor].hidden ? ' · скрыто от игроков' : '')
          }
          const row = formRow(labelText, field, 'Назначить', () => {
            const value = field.value.trim()
            return { kind: 'assign', actor, player: value ? (local ? 'local:' + value : value) : null }
          })
          if (owner) row.append(button('', 'close', () => send({ kind: 'assign', actor, player: null }),
            'rn-flat', 'Отозвать управление · ' + view.entities[actor].label))
          if (hosting) {
            row.dataset.assign = actor
            if (actor === focused) refocus = field
          }
          content.push(row)
        }
      } else {
        const mine = Object.values(view.entities).filter(e => e.controlled || e.assigned)
          .map(e => e.label + (e.controlled ? '' : ' · вне состава'))
        const submit = (actor, text) => {
          const b = button(text, 'group', () => send({ kind: 'requestControl', actor }))
          b.dataset.request = actor ?? ''
          return b
        }
        const waiting = view.map?.fog && !available.length
          ? 'Пока нет обзора. Попросите ведущего назначить персонажа, чтобы открыть карту.'
          : 'Дождитесь назначения ведущим.'
        content.push(note(mine.length ? 'Ваши персонажи · ' + mine.join(', ') : waiting))
        if (requested && view.entities[requested]) {
          content.push(box('rn-line rn-wrap', note('Запрос отправлен · ' + view.entities[requested].label), submit(null, 'Отозвать запрос')))
        } else if (available.length) {
          content.push(head('Попросить персонажа'), note('Запрос увидит ведущий. Управление появится после его согласия.'),
            box('rn-line rn-wrap', ...available.map(id => submit(id, view.entities[id].label))))
        }
        if (notice) content.push(note(notice))
        if (!practice) content.push(button('Написать в чат', 'chat', () => { close(); chat() }))
      }
      if (view.description) content.push(head('Цель партии'), note(view.description))
      lobby.replaceChildren(...content)
      refocus?.focus({ preventScroll: true })
    }
    show('room', local ? api.web ? 'Игра на этом компьютере' : 'Игра за столом и по сети' : 'Комната', ...parts)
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
      const mine = view.role === 'player' && e.controlled
      b.setAttribute('aria-label', e.label + (mine ? ' · ваш персонаж' : ''))
      b.append(portrait(status(), e), box('rn-identity', head(e.label), span('rn-type', e.type)),
        span('rn-push rn-good', mine && 'Вы'))
      if (e.id === selected) b.append(icon('check'))
      options.append(b)
    }
    show('stack', (targeting ? 'Выберите цель' : 'Выберите фигуру') + ' · (' + x + ', ' + y + ')', options)
    live = () => {
      const next = status().view
      const group = next?.map?.stacks?.find(cell => cell.x === x && cell.y === y)
      if (next?.map?.board?.id !== view.map.board?.id || !group || group.ids.length !== ids.length ||
          group.ids.some((id, i) => ids[i] !== id || next.entities[id]?.controlled !== stack[i].controlled)) close()
    }
    options.querySelector('button').focus({ preventScroll: true })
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
    const sign = select([['+', '+ кубик'], ['-', '− кубик']])
    const offset = input('0', 'number')
    const op = select(['≥', '>', '≤', '<', '='].map(symbol => [symbol, symbol]))
    const limit = input('', 'number', 'Порог')
    for (const [field, name] of [[who,'actor'],[stat,'field'],[die,'die'],[sign,'sign'],[offset,'offset'],[op,'comparison'],[limit,'limit']]) {
      field.name = name
      field.required = true
    }
    limit.step = offset.step = 'any'
    const message = box('rn-negative')
    message.setAttribute('role','alert')
    const preview = box('rn-check-preview')
    const perform = button('Проверить', 'dice', null, 'rn-primary')
    perform.type = 'submit'
    perform.dataset.runner = 'checkRoll'
    const pause = button('Пауза для игроков', 'time', toggle)
    pause.removeAttribute('title')
    pause.dataset.runner = 'checkPause'
    const back = button('Общие кубики', 'dice', dice, 'rn-flat')
    const result = box('rn-check-outcome')
    const old = el('details', 'rn-check-history')
    const publicText = box('rn-note')
    const publish = button('Отправить итог в общий чат', 'send', share)
    publish.dataset.runner = 'shareCheck'
    publish.removeAttribute('title')
    const outcome = input('', 'text', 'Что произошло после проверки?')
    outcome.maxLength = 400
    outcome.name = 'note'
    const resultBlock = box('rn-form rn-check-result', result, label('Заметка только для себя', outcome),
      publicText, publish)
    resultBlock.dataset.runner = 'checkResult'
    const form = el('form', 'rn-form', box('rn-line rn-wrap', back, span('rn-push'), pause),
      box('rn-check-fields', label('Персонаж или объект', who), label('Числовое поле', stat)),
      box('rn-check-roll', label('Знак', sign), label('Кубик', die), label('Поправка ±', offset)),
      box('rn-check-fields', label('Сравнение', op), label('Порог', limit)), preview, perform)
    show('gm-check','Разовая проверка', form, message, resultBlock, old,
      note('До 20 последних проверок и их заметки видите только вы, пока стол открыт. Проверка не меняет персонажа или ход. Пауза действует до снятия.'))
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
      pause.querySelector('.rn-caption').textContent = status().view.paused ? 'Снять паузу' : 'Пауза для игроков'
      explain()
    }
    function explain() {
      const field = actor()?.fields[stat.value]
      preview.textContent = Number.isFinite(field)
        ? field + (sign.value === '-' ? ' − ' : ' + ') + die.value + adjustment(offset.valueAsNumber) +
          ' ' + op.value + ' ' + (limit.value || '?') + ' · закрытый бросок'
        : 'Числовых полей нет. Выберите другой объект.'
    }
    function renderOutcome() {
      const item = row()
      resultBlock.hidden = !item
      old.hidden = history.length < 2
      if (!item) return
      result.replaceChildren(head(item.caption), span('', item.math), span(item.passed ? 'rn-good' : 'rn-negative', item.result))
      outcome.value = item.note
      publicText.textContent = 'В общий чат попадёт только «' + item.publication + '»'
      publish.disabled = !!item.sent
      publish.querySelector('.rn-caption').textContent = item.sent === true ? 'Итог отправлен' :
        item.sent ? 'Отправляем…' : 'Отправить итог в общий чат'
      old.replaceChildren(el('summary', '', 'Предыдущие проверки · ' + (history.length - 1)),
        ...history.slice(1).map(item => box('rn-check-outcome', head(item.caption), span('', item.math),
          span(item.passed ? 'rn-good' : 'rn-negative', item.result), item.note && note(item.note))))
    }
    async function toggle() {
      if (waiting || !alive()) return
      waiting = true
      refresh()
      const answer = await dispatch({ kind:'pause', paused: !status().view.paused })
      waiting = false
      if (!answer?.ok) message.textContent = answer?.message ?? 'Не удалось изменить паузу.'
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
        await api.sendChat(item.publication)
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
      const inputs = { value, sign: sign.value, offset: offset.valueAsNumber, operator: op.value, threshold: limit.valueAsNumber }
      const caption = e.label + ' · ' + e.fieldInfo[field].label + ' · состояние №' + status().view.revision
      message.replaceChildren()
      waiting = true
      refresh()
      try {
        // На мост уходит только кубик. Поле, порог и заметка остаются в окне.
        const { roll } = await api.sendChat({ kind:'gmRoll', formula:die.value })
        if (!alive()) return
        const check = compareRoll(inputs, roll)
        history.unshift({ ...check, caption, sent:false, note:'' })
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
    const field = input('d20', 'text', '2d6+3')
    field.name = 'notation'
    field.required = true
    field.maxLength = 40
    const presets = box('rn-line rn-wrap')
    const roll = button('Бросить', 'dice', null, 'rn-primary')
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
    const form = el('form', 'rn-form', presets, label('Формула броска', field),
      note('Пример · 2d6+3. Результат увидят все в чате. Можно отправить /roll d20 прямо в чат.'), error, roll)
    form.addEventListener('submit', async event => {
      event.preventDefault()
      if (rolling) return
      if (!field.value.trim()) { error.textContent = 'Введите формулу броска.'; return }
      rolling = roll.disabled = true
      try {
        await api.sendChat('/roll ' + field.value.trim())
        if (form.isConnected) { close(); chat() }
      } catch (reason) {
        error.textContent = reason.message
        field.focus()
      } finally { rolling = roll.disabled = false }
    })
    if (status().view.role === 'gm') {
      const check = button('Разовая проверка ведущего', 'list', referee)
      check.dataset.runner = 'referee'
      form.append(check)
    }
    show('dice', 'Бросить кубики', form)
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
    show('key-settings', role === 'gm' ? 'Клавиши ведущего' : 'Клавиши игрока',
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
    const cancel = button('Отмена', 'back', close)
    const agree = button('Завершить ход команды', 'flag', () => {
      if (agree.disabled) return
      agree.disabled = true
      send({ kind: 'endTeam', actor: current, sessionId, revision }).finally(() => { agree.disabled = false })
    }, 'rn-primary')
    agree.dataset.runner = 'confirmTeam'
    show('finish-team', 'Завершить ход команды «' + team.label + '»?',
      note((remaining.length === 1 ? 'Пропустит' : 'Пропустят') + ' ход в этом раунде — ' + remaining.join(', ') + '.'),
      note(team.nextLabel ? 'Ход перейдёт к команде «' + team.nextLabel + '».' : 'Игра перейдёт к следующей команде.'),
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
      if (id === 'auto' && status().view.map?.background) detail = 'Поверх иллюстрации остаются подписи автора. При отдалении текст исчезает.'
      if (id === 'terrain' && !entries.length) detail = 'У известных клеток пока нет названий местности.'
      if (id === 'badge' && !entries.some(e => e.badge)) detail = 'На известной части карты пока нет авторских подписей.'
      const option = button('', '', () => { close(); apply(id) })
      option.dataset.cellLabels = id
      option.setAttribute('aria-pressed', String(current === id))
      option.append(span('', icon(current === id ? 'check' : 'labels', 16)), box('',
        el('strong', '', title), span('', detail)))
      return option
    })
    show('cell-labels', 'Подписи на клетках',
      note('Ваш выбор сохраняется на этом устройстве отдельно для каждого имени и роли.'),
      box('rn-label-options', ...choices),
      note('Расход сил зависит от правил персонажа. Для точной цены проверьте действие. Если текст не помещается, приблизьте карту или наведите на клетку.'))
    layer.querySelector('[aria-pressed=true]')?.focus({ preventScroll: true })
  }

  function help() {
    const { view } = status()
    const player = view.role === 'player'
    show('help', 'Как играть', ...(view.description ? [head(view.name), note(view.description)] : []),
      note('Щёлкните правой кнопкой по цели и выберите действие. Проверьте цену и подтвердите под картой или клавишей Enter. Для дополнительных параметров откройте «Действия» или используйте панель быстрых действий.'),
      !player && api.generators && note(status().excursion
        ? 'Откройте «Вылазка» → «Подсказки и возврат к кампании». «Взять за основу» создаст копию настроек. Правки в «Шаблонах стола» не затронут карту до подтверждения замены. Сначала сохраните партию, если хотите вернуться к этой вылазке.'
        : 'Если группа свернула с маршрута, откройте «Ведущий» → «Вне плана» → «Шаблоны стола». Настройте место или импортируйте .npgen. Сохраните партию, чтобы оставить изменения. В файле шаблона есть заметки ведущего.'),
      note('В путешествии щелчок по соседней клетке выполняет свободный шаг после проверки. Для пути, боя или видимых затрат требуется подтверждение. Перетащите фигуру для предварительного просмотра.'),
      note('В путешествии щёлкните по своей фигуре или портрету и двигайтесь стрелками. Можно сразу выбрать другого своего героя. Удержание повторяет шаги до преграды или роста цены. При выборе цели стрелки перемещают курсор.'),
      isHex(view.map) && note('У гекса шесть соседей. Шаги вверх и вниз сохраняют номер столбца. Для второго соседа в ряду используйте диагонали или щёлкните по нему.'),
      isHex(view.map) && note(hexKeyHint(bindings())
        ? 'Диагонали · ' + hexKeyHint(bindings()) + '. Их можно изменить в разделе «Диагонали гексов».'
        : 'Откройте «Настроить клавиши» и назначьте свободные клавиши в разделе «Диагонали гексов».'),
      view.turns.mode === 'turns' && note('В пошаговом режиме действует участник, чей ход сейчас идёт.' + (bindings().endTurn ? ' Клавиша ' + keyLabel(bindings().endTurn) + ' передаёт ход следующему персонажу.' : '')),
      view.turns.team && note('«Передать ход» отдаёт очередь следующему персонажу своей команды. «Завершить ход команды» передаёт ход другой стороне. Пропустить остальных можно только с правом управления всеми оставшимися героями или от лица ведущего.'),
      note('Нажмите «Окна» в верхнем меню, чтобы переместить панели, поменять их местами или вернуть стандартный вид. Раскладка сохраняется на этом устройстве отдельно для каждого имени и роли.'),
      view.map && note('Кнопка «Aa» под картой меняет подписи клеток. ' +
        (view.map.background ? 'На иллюстрации по умолчанию видны только пометки автора.' :
          'По умолчанию видны пометки автора или цена местности, если она отличается от единицы.') +
        ' При отдалении надписи исчезают. Полные сведения доступны при наведении.'),
      view.map && note('Карандаш под картой включает общее рисование. Ведите мышью от руки или удерживайте Shift для прямой линии. Цвет назначается каждому игроку отдельно, его можно сменить. Средняя кнопка двигает карту, Esc возвращает управление героями. Рисунки видны только на разведанной территории и остаются до закрытия партии.'),
      note('Потяните фон, чтобы сдвинуть карту. Пробел с мышью или средняя кнопка двигают карту и за фигуру. Колесо меняет масштаб у указателя. Кнопки под картой возвращают камеру к персонажу и переключают мини-карту.'),
      view.map && note('В путешествии можно встать на клетку видимого участника, если разрешают правила. Число на фишке покажет размер группы. Нажмите на неё и выберите героя. В бою группа разойдётся по ближайшим свободным клеткам.'),
      player && view.turns.mode === 'turns' && note('В чужой ход смотрите на имя над картой. Цветная полоса и надпись «Чужой ход» в журнале выделяют ответ другого участника.'),
      note('Вкладки «Лист», «Действия», «Журнал» и «Чат» занимают всю панель. У чата и журнала кнопка рядом с крестиком выносит вкладку в окно и возвращает её на место. Перетащите окно за заголовок, измените размер за угол. В журнале раскройте «Путь» для подробностей.'),
      note('Наведите на действие, чтобы прочитать описание. Нажмите значок информации или правую кнопку мыши, чтобы оставить описание открытым.'),
      view.map?.fog && note('В тумане видны только открытые участки карты. Затемнённые клетки исследованы, но вы не видите, кто там находится.'),
      view.map && (player ? note('Глаз на клетке обозначает отметку ведущего. Нажмите на глаз, чтобы прочитать её.')
        : note('Нажмите глаз под картой, затем выберите клетку щелчком или стрелками и Enter. На пустой клетке работает правая кнопка мыши. На фигуре удерживайте Shift при щелчке правой кнопкой. Отметку видите только вы, пока не разрешите показ игрокам.')),
      !player && note('На паузе выберите любую фигуру для действий вне очереди. Проверки и затраты сохраняются. Завершение хода всегда относится к текущему участнику.'),
      !player && note('В полном листе нажмите «Добавить запись». Выдайте предмет, опишите состояние или оставьте подсказку. Владелец и остальные игроки увидят только то, что вы откроете.'),
      !player && view.parameters?.length > 0 && note('Откройте «Ведущий» → «Параметры партии». Для каждого значения есть своя кнопка «Применить».'),
      !player && note('Чтобы снять отдельное состояние, откройте полный лист, нажмите «Снять» рядом с его названием и подтвердите.'),
      !player && note('Для расстановки без затрат и очереди включите «Ставить» и двигайте выбранную фигуру клавишами или мышью. Можно также удерживать Shift при перетаскивании. Чтобы идти по правилам, выберите ходьбу.'),
      button('Настроить клавиши', 'keys', keys),
      player && !status().practice && note('В чате нажмите «Ведущему» для личного ответа. Второе нажатие вернёт общий черновик. Команда /gm текст отправляет одно сообщение только ведущему.'),
      player ? note('В комнате можно попросить свободного персонажа из списка ведущего. Он решает, кому передать управление.')
        : note('Для личного сообщения напишите в чат /w Имя текст. Если имя с пробелами, используйте кавычки — /w "Два Слова" текст.'),
      note('Кнопка «Кубики» находится под панелью вкладок. Команда /roll 2d6+3 публикует бросок в чате.'),
      !player && note('В «Кубиках» откройте «Разовая проверка ведущего». Выберите поле, знак, кубик, поправку и порог. При необходимости остановите игроков кнопкой паузы. Запишите исход для себя или отправьте краткий итог в чат отдельно.'),
      note('Тёмная штриховка означает преграду. Золотистая показывает примерную область действия. Число на настиле описывает местность. Затраты появятся после проверки цели. Золотом отмечен выбор, бирюзой — доступная цель.'),
      ...[[['west','north','south','east'].map(id => keyLabel(bindings()[id], true) || '·').join(' '), 'Шаг влево, вверх, вниз, вправо'],
        ['Стрелки', 'Перемещение курсора при выборе цели'], ['Enter', 'Выбор или подтверждение'],
        [view.turns.mode === 'turns' && keyLabel(bindings().endTurn), 'Передать ход следующему'],
        [view.turns.team && keyLabel(bindings().endTeam), 'Завершить ход команды'],
        ['Esc', 'Отмена или закрытие'], ['Ctrl + Enter', 'Чат'], [keyLabel(bindings().journal), 'Журнал'],
        [keyLabel(bindings().objects), 'Объекты'], [keyLabel(bindings().center), 'Вернуться к персонажу'],
        [keyLabel(bindings().dice), 'Кубики'], ...(!player ? [['Ctrl + S', 'Сохранить']] : []), ['F1', 'Справка']].filter(([key]) => key).map(([key, description]) =>
        box('rn-detail', el('kbd', '', key), span('', description))))
  }

  return { close, forgetChecks: () => { records = null }, room, objects, tools, modes, dice, sheet, stack, mark, keys, cellLabels, help, finishTeam, showJoin, active: () => active, refresh: () => live?.() }
}
