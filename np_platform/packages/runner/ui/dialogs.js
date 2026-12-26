import { box, button, editor, el, head, icon, input, label, note, portrait, readable, select, span } from './widgets.js'

export function journalRow(entry, view, full = false, members = []) {
  let text = entry.text
  const player = entry.command?.player
  if (entry.kind === 'assign' && player) {
    const name = members.find(m => m.id === player)?.name ?? (player.startsWith('local:') ? player.slice(6) : 'прежний игрок')
    text = (view.entities[entry.command.actor]?.label ?? entry.command.actor) + ' — управляет ' + name
  }
  const title = box('rn-log-title', span('rn-rev', entry.revision), span('', text))
  const row = box('rn-log-row', title)
  // В журнале игрока могут быть только отфильтрованные изменения Engine.
  for (const { id, field, before, after } of entry.changes ?? []) {
    const e = view.entities[id], info = e?.fieldInfo?.[field]
    if (!info || !Number.isFinite(before) || !Number.isFinite(after)) continue
    row.append(box('rn-change', e.label + ' · ' + info.label + '  ' + before + ' → ' + after))
  }
  for (const receipt of entry.receipts ?? []) {
    for (const text of receipt.log ?? []) row.append(box('rn-result', String(text)))
    if (!full && entry.kind === 'action') {
      const changes = (receipt.changes ?? []).filter(({ id, field, before, after }) =>
        Number.isFinite(before) && Number.isFinite(after) && before !== after &&
        (id !== entry.command?.actor || view.entities[id]?.fieldInfo?.[field]?.maxField))
      for (const { id, field, before, after } of changes.slice(0, 3)) {
        const entity = view.entities[id]
        const key = entity?.fieldInfo?.[field]?.label ?? field
        row.append(box('rn-change', (entity?.label ?? id) + ' · ' + key + '  ' + before + ' → ' + after))
      }
    }
    if (full) {
      for (const change of receipt.changes ?? []) {
        const entity = view.entities[change.id]
        const name = entity?.fieldInfo?.[change.field]?.label ?? change.field
        if (!name) continue
        row.append(box('rn-change', (entity?.label ?? '') + ' · ' + name + '  ' +
          readable(view, change.before ?? change.from) + ' → ' + readable(view, change.after ?? change.to)))
      }
      for (const roll of receipt.rolls ?? []) row.append(box('rn-change', (roll.notation ?? 'Бросок') + ' · ' + roll.total))
    }
  }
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

export function dialogs({ layer, body, status, api, update, report, dispatch, choose, acting, chat }) {
  let active, restore, live, rolling = false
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

  function sheet(entity) {
    const state = status(), { view } = state
    const actor = entity.id
    const parts = [box('rn-line', portrait(state, entity), box('', head(entity.type), note(actor)))]
    for (const [field, value] of Object.entries(entity.fields)) {
      const info = entity.fieldInfo[field]
      if (entity.editable?.includes(field)) {
        const edit = editor(view, info.type, value)
        parts.push(formRow(info.label, edit.field, 'Изменить', () => ({ kind: 'set', actor, field, value: edit.read() })))
      } else parts.push(box(info.type === 'String' ? 'rn-detail rn-summary' : 'rn-detail', span('', info.label), span('', readable(view, value))))
    }
    const statuses = Object.entries(entity.statuses ?? {})
    if (statuses.length) parts.push(head('Состояния'), ...statuses.map(([id, s]) =>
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
      const effect = input('', 'text', 'Имя статуса из правил')
      effect.required = true
      parts.push(formRow('Статус', effect, 'Наложить', () => ({ kind: 'apply', actor, status: effect.value.trim() })))
    }
    show('sheet', entity.label, ...parts)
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

  function modes() {
    const { view } = status()
    const gm = view.role === 'gm'
    const actor = acting()
    const choices = view.modes?.filter(m => m.id !== view.mode.id) ?? []
    if (!choices.length || (!gm && !actor)) return
    const parts = [note('Сейчас · ' + view.mode.label + (gm ? '' : ' · ' + actor.label))]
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
        ? 'Игра на паузе. Расставьте фигуры через их листы. После подготовки снимите паузу.'
        : 'Пауза остановит игроков на время расстановки. Переходы игроков ограничены правилами кампании.'))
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
      if (next.mode?.id !== view.mode.id || JSON.stringify(next.modes) !== JSON.stringify(view.modes) ||
        (!gm && acting()?.id !== actor.id) || JSON.stringify(next.roster) !== JSON.stringify(view.roster)) close()
    }
    live = check
    function selectMode(mode) {
      const cmd = { kind: 'mode', mode: mode.id }
      if (!gm) cmd.actor = actor.id
      const turns = mode.flow === 'turns'
      const parts = [note(turns ? 'Начнётся первый раунд. Очерёдность определят правила игры.'
        : 'Персонажи смогут действовать без очереди. Положение фигур на карте сохранится.')]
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
        content.push(note(mine.length ? 'Ваши персонажи · ' + mine.join(', ') : 'Дождитесь назначения ведущим.'))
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

  function journal() {
    const { view } = status()
    show('journal', 'Журнал партии',
      ...(view.journal.length ? [...view.journal].reverse().map(e => journalRow(e, view, true, status().members)) : [note('Записей пока нет.')]))
    live = () => {
      if (status().view.revision === view.revision) return
      const body = layer.querySelector('.rn-dialog-body')
      const delta = body.scrollTop && body.scrollHeight - body.scrollTop
      journal()
      const next = layer.querySelector('.rn-dialog-body')
      if (delta) next.scrollTop = next.scrollHeight - delta
    }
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
    show('dice', 'Бросить кубики', form)
    field.focus()
    field.select()
  }

  function help() {
    const { view } = status()
    const player = view.role === 'player'
    show('help', 'Как играть', ...(view.description ? [head(view.name), note(view.description)] : []),
      note('Выберите персонажа внизу и действие слева или справа. Укажите цель на карте, в списке или по портрету внизу. Проверьте затраты и подтвердите действие.'),
      note('В путешествии перетащите свою фигуру или нажмите на клетку. Отпускание показывает путь. Подтвердите его в панели действий, чтобы пойти. В бою дождитесь своего хода.'),
      note('Чтобы сдвинуть карту, потяните за пустую клетку. Ctrl и колесо мыши меняют масштаб. Нажмите на название режима над картой для доступных переходов.'),
      player ? note('В комнате можно попросить свободного персонажа из списка ведущего. Он решает, кому передать управление.')
        : note('Для личного сообщения напишите в чат /w Имя текст. Если имя с пробелами, используйте кавычки — /w "Два Слова" текст.'),
      note('Кубики доступны внизу справа. Команда /roll 2d6+3 публикует бросок в чате.'),
      note('Штриховка означает закрытую клетку. Число на настиле описывает местность. Затраты появятся после проверки цели. Золотом отмечен выбор, бирюзой — доступная цель.'),
      ...[['1–9', 'Быстрые действия'], ['Стрелки', 'Переход между клетками'], ['Enter', 'Выбор или подтверждение'],
        ['Esc', 'Отмена или закрытие'], ['Ctrl + Enter', 'Чат'], ['J', 'Журнал'], ['O', 'Объекты'],
        ['Home', 'Вернуться к персонажу'], ['D', 'Кубики'], ...(!player ? [['Ctrl + S', 'Сохранить']] : []), ['F1', 'Справка']].map(([key, description]) =>
        box('rn-detail', el('kbd', '', key), span('', description))))
  }

  return { close, room, objects, tools, modes, dice, journal, sheet, help, showJoin, active: () => active, refresh: () => live?.() }
}
