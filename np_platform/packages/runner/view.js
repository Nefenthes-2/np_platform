import { actionIcon, box, button, el, head, icon, input, meter, note, portrait, readable, resources, span } from './ui/widgets.js'
import { createBoard } from './ui/board.js'
import { actionPicker } from './ui/actions.js'
import { dialogs, endpointText, journalRow } from './ui/dialogs.js'

const empty = () => ({ connection: 'offline', view: null, members: [], chat: [], portraits: {} })

function tool(id, text, glyph, click, cls = '', title = text) {
  const b = button(text, glyph, click, cls, title)
  b.dataset.runner = id
  return b
}

export function mountRunner(root, api) {
  let state = empty(), selected, selectedAction, saved, busy = false, disposed = false
  let dismiss, hoverTimer, peekTimer, peekId, sequence = 0, unread = 0, lastRecovery
  let menuKey, motion, gesture, repainting, lastEnd = -Infinity
  const screen = box('np-runner')
  if (api.web) screen.classList.add('rn-web')
  const welcome = box('rn-welcome')
  const top = el('nav', 'rn-menu')
  const quick = el('aside', 'rn-quick')
  quick.setAttribute('aria-label', 'Быстрые действия')
  const toolbar = box('rn-toolbar')
  const stage = box('rn-sea')
  const caption = box('rn-captionbar')
  const chat = box('rn-chat')
  const peek = box('rn-peek')
  const party = box('rn-party')
  const side = box('rn-side')
  const sheet = box('rn-sheet')
  const actions = box('rn-actions')
  const pickerPanel = box('rn-picker-panel')
  const log = box('rn-log')
  const footer = box('rn-footer')
  const layer = box('rn-overlay')
  const toast = box('rn-toast')
  toast.setAttribute('role', 'status')
  const center = box('rn-center', toolbar, stage, caption, peek)
  const sidebar = el('aside', 'rn-right', side, log, chat, footer)
  toolbar.setAttribute('aria-live', 'polite')
  const game = box('rn-game', top, quick, center, sidebar, party)
  const body = box('rn-body', welcome, game)
  side.append(sheet, pickerPanel, actions)
  screen.append(body, layer, toast)
  root.replaceChildren(screen)
  layer.hidden = chat.hidden = peek.hidden = pickerPanel.hidden = toast.hidden = true
  const board = createBoard(stage, { pick, inspect, hint: target => !repainting && picker.hint(target),
    canDrag: e => !!dragAction(e), beginDrag, preview: target => picker.pick(target, true),
    drop: target => { gesture = null; picker.pick(target) }, cancel })
  const picker = actionPicker({ panel: pickerPanel, board, api, dispatch, cancel, report, inspect: refreshHints })
  const modal = dialogs({ layer, body, status: () => state, api, update, report, dispatch, choose,
    acting, chat: () => { if (chat.hidden) toggleChat(); draft.focus() } })
  const history = box('rn-chat-list')
  history.setAttribute('role', 'log')
  const draft = input('', 'text', 'Сообщение')
  draft.maxLength = 1000
  draft.setAttribute('aria-label', 'Сообщение в чат')
  const send = tool('send', '', 'send', null, 'rn-primary', 'Отправить')
  send.type = 'submit'
  const form = el('form', 'rn-line', draft, send)
  peek.addEventListener('pointerenter', () => clearTimeout(peekTimer))
  peek.addEventListener('pointerleave', hidePeek)
  chat.append(box('rn-line', icon('chat'), head('Чат'), button('', 'close', toggleChat, 'rn-flat rn-push', 'Закрыть чат')), history, form)
  form.addEventListener('submit', async event => {
    event.preventDefault()
    if (!draft.value.trim() || send.disabled) return
    const text = draft.value
    send.disabled = true
    try {
      await api.sendChat(text)
      if (draft.value === text) draft.value = ''
      draft.focus()
    } catch (error) { report(error.message, true) }
    finally { send.disabled = false }
  })

  function report(message, error = false) {
    if (disposed || !message) return
    clearTimeout(dismiss)
    toast.classList.toggle('rn-error', error)
    toast.hidden = false
    toast.replaceChildren(span('', String(message)), button('', 'close', () => { toast.hidden = true }, 'rn-flat', 'Закрыть сообщение'))
    dismiss = setTimeout(() => { toast.hidden = true }, error ? 8500 : 5500)
  }

  async function perform(method) {
    try {
      const before = state.view
      const result = await api[method]()
      if (!result || disposed) return
      if (method === 'saveGame') {
        if (state.view?.sessionId === before.sessionId) {
          saved = { revision: before.revision, path: result.path, turn: turnText(before) }
          renderFooter()
          report('Сохранено · ' + saved.turn + ' · ' + result.path)
        }
      } else if (result.connection) {
        update(result)
        if (method === 'loadGame') report('Партия восстановлена · ' + turnText(state.view))
      }
    } catch (error) { report(error.message, true) }
  }

  async function dispatch(cmd) {
    if (!state.view) return
    if (busy) return report('Дождитесь ответа на предыдущее действие.')
    busy = true
    motion = cmd.kind === 'route' ? { actor: cmd.actor, path: picker.route(), revision: cmd.revision } : null
    game.setAttribute('aria-busy', 'true')
    const { sessionId, revision } = state.view
    try {
      const result = await api.dispatch({ sessionId, revision, requestId: crypto.randomUUID(), ...cmd })
      if (state.view?.sessionId !== sessionId || disposed) return
      if (result.view && result.view.revision > state.view.revision) update(await api.status())
      if (!result.ok) report(result.message || 'Команда отклонена.', true)
      else if (result.duplicate) report('Этот запрос уже выполнен.')
      return result
    } catch (error) { report(error.message, true) }
    finally {
      busy = false
      motion = null
      game.removeAttribute('aria-busy')
    }
  }

  function turnText(view) {
    const { mode, current, round } = view.turns
    if (mode === 'free') return view.mode ? 'Без очереди' : 'Свободный режим'
    if (!current) return view.role === 'gm' ? 'Очередь пуста' : 'Ожидание ведущего'
    return 'Раунд ' + round + ' · ' + (view.entities[current]?.label ?? 'Ожидание хода')
  }

  function landing() {
    const interrupted = state.connection === 'disconnected'
    const card = box('rn-welcome-card', icon(interrupted ? 'group' : 'compass', 64),
      el('h1', '', interrupted ? 'Связь потеряна' : 'NP Runner'),
      note(state.message || (api.web ? 'Откройте кампанию или войдите в комнату на этом компьютере.'
        : 'Откройте кампанию для игры за одним столом или войдите к ведущему по сети.')))
    if (interrupted) {
      card.append(span('rn-address', endpointText(state.endpoint)),
        tool('reconnect', 'Вернуться в комнату', 'load', () => perform('reconnect'), 'rn-primary'),
        tool('leave', 'Выйти', 'back', () => perform('leave')))
    } else {
      card.append(tool('open', 'Открыть кампанию', 'open', () => perform('openGame'), 'rn-primary'),
        tool('showJoin', 'Войти в комнату', 'group', modal.showJoin),
        tool('library', 'Библиотека', 'book', () => perform('library'), 'rn-flat'))
    }
    welcome.replaceChildren(card)
  }

  function renderMenu() {
    const gm = state.view.role === 'gm'
    const requests = state.requests?.length ?? 0
    const title = requests ? 'Запросы · ' + requests : state.connection === 'local' ? 'Комната' : 'В сети · ' + state.members.filter(m => m.online).length
    const key = [gm, title, unread, state.connection].join('/')
    if (menuKey === key) return
    menuKey = key
    const focus = top.contains(document.activeElement) && document.activeElement.dataset.runner
    top.replaceChildren(
      tool('library', '', 'back', () => perform('library'), 'rn-flat', 'В библиотеку'),
      ...(gm ? [tool('open', 'Открыть', 'open', () => perform('openGame')),
        tool('save', 'Сохранить', 'save', () => perform('saveGame'), '', 'Сохранить (Ctrl + S)'),
        tool('load', 'Загрузить', 'load', () => perform('loadGame'))] : []),
      tool('objects', 'Объекты', 'chest', modal.objects, '', 'Все объекты (O)'),
      tool('journal', 'Журнал', 'book', modal.journal, '', 'Журнал партии (J)'),
      ...(gm ? [tool('tools', 'Ведущий', 'crown', modal.tools)] : []),
      tool('chat', unread ? 'Чат · ' + unread : 'Чат', 'chat', toggleChat, 'rn-push', 'Чат (Ctrl + Enter)'),
      tool('room', title, 'group', modal.room, state.connection === 'local' ? '' : 'rn-network'),
      tool('help', '', 'help', modal.help, 'rn-flat', 'Справка (F1)'))
    if (focus) top.querySelector('[data-runner="' + focus + '"]')?.focus({ preventScroll: true })
  }

  // Осмотр чужой фигуры не меняет того, кто выполняет действие.
  function acting(view = state.view) {
    if (!view) return
    const e = view.entities[selected]
    if (view.role === 'gm') return e
    const current = view.entities[view.turns.current]
    if (view.turns.mode === 'turns' && current?.controlled) return current
    return e?.controlled ? e : Object.values(view.entities).find(item => item.controlled)
  }

  function waiting(view, actor) {
    if (view.paused && view.role === 'player') return 'Пауза у ведущего'
    if (!actor && Object.values(view.entities).some(e => e.assigned)) return 'Ваш персонаж вне текущего состава'
    if (view.role === 'player' && !actor) return 'Ждём назначения персонажа'
    if (view.turns.mode === 'free' || view.turns.current === actor?.id) return ''
    const current = view.entities[view.turns.current]
    return current ? 'Сейчас ходит ' + current.label : 'Ожидайте ведущего'
  }

  function explainWait(view, actor) {
    const reason = waiting(view, actor)
    if (!reason) return ''
    if (view.paused) return reason + '. Можно открыть чат или лист.'
    if (actor || Object.values(view.entities).some(e => e.assigned)) return reason + '.'
    if (state.requested) return 'Запрос отправлен. Дождитесь решения ведущего.'
    return reason + (state.pool?.length ? '. Попросите героя в комнате.' : '. Ведущий выдаст управление в комнате.')
  }

  function renderToolbar() {
    const { view } = state
    const actor = acting(), player = view.role === 'player'
    toolbar.dataset.flow = view.turns.mode
    const canSwitch = view.modes?.length && (!player || actor)
    const mode = view.mode?.label ?? (view.turns.mode === 'free' ? 'Путешествие' : 'Бой')
    const tag = canSwitch ? tool('mode', mode, 'compass', modal.modes, 'rn-mode', 'Сменить режим · ' + mode)
      : span('rn-mode rn-line', icon('compass', 18), mode)
    tag.dataset.mode = view.mode?.id ?? view.turns.mode
    const whose = view.paused ? 'Пауза' : !player ? '' : !actor ? Object.values(view.entities).some(e => e.assigned) ? 'Вне состава' : 'Ждём назначения'
      : view.turns.mode === 'turns' && view.turns.current === actor.id ? 'Ваш ход' : 'Вы · ' + actor.label
    const clock = span('rn-time rn-push', icon('time', 16), String(view.time))
    clock.title = 'Игровое время'
    const goal = view.description && tool('goal', 'Цель', 'aim', modal.help, 'rn-flat rn-goal', view.description)
    toolbar.replaceChildren(tag, span('rn-turn-name', turnText(view)),
      ...(whose ? [span('rn-good rn-whose', whose)] : []), clock,
      ...(goal ? [goal] : []),
      ...(view.map ? [button('', 'minus', () => board.scale(0.8), 'rn-flat', 'Уменьшить'),
        button('', 'fit', () => board.scale(0), 'rn-flat', 'Вместить карту'),
        button('', 'plus', () => board.scale(1.25), 'rn-flat', 'Увеличить')] : []))
    inspect(board.inspected())
  }

  function refreshHints() {
    if (repainting) return
    inspect(board.inspected())
    for (const b of party.querySelectorAll('[data-actor]')) {
      const entity = state.view?.entities[b.dataset.actor]
      const hint = entity && (selectedAction?.input?.kind === 'entity' || picker.choosingGroup()) && picker.hint({ entity })
      b.classList.toggle('rn-allowed', hint?.ok === true)
      b.classList.toggle('rn-target', !!hint?.chosen)
    }
  }

  function inspect(target) {
    const { view } = state
    if (!view) return
    const hint = target && picker.hint(target)
    let text
    if (target?.x != null) {
      const name = target.entity?.label ?? (target.cost === 0 ? 'Закрыто' : 'Местность ×' + target.cost)
      text = '(' + target.x + ', ' + target.y + ')  ·  ' + name + (hint?.text ? '  ·  ' + hint.text : '')
    } else if (selectedAction) text = selectedAction.label + '  ·  ' +
      (selectedAction.input?.kind === 'cell' ? 'Выберите клетку' : selectedAction.input?.kind === 'entity' ? 'Выберите цель' : picker.choosingGroup() ? 'Выберите цели' : 'Проверьте параметры') + '  ·  Esc для отмены'
    else if (view.paused) text = 'Пауза. Игроки могут осматривать карту и общаться в чате.'
    else if (view.role === 'player' && !acting()) text = state.requested ? 'Запрос отправлен ведущему.'
      : Object.values(view.entities).some(e => e.assigned) ? 'Персонаж назначен, но сейчас вне состава.' : 'Ведущий ещё не назначил вам персонажа.'
    else if (view.role === 'player' && waiting(view, acting())) text = waiting(view, acting()) + '. Можно осмотреть карту и листы.'
    else if (dragAction(acting())) text = 'Нажмите на клетку или перетащите фигуру. Проверьте путь перед подтверждением.'
    else text = view.map ? 'Выберите объект на карте или действие слева' : 'Выберите объект сцены'
    const label = span('', text)
    label.title = text
    caption.replaceChildren(icon('map', 16), label)
    if (view.map) caption.append(span('rn-push', view.map.tiles[0].length + ' × ' + view.map.tiles.length))
  }

  function cancel() {
    gesture = null
    board.cancelDrag()
    selectedAction = null
    picker.clear()
    actions.hidden = false
    for (const b of quick.querySelectorAll('button')) b.setAttribute('aria-pressed', 'false')
    refreshHints()
  }

  // В узком окне чат занимает место листа и подтверждения. При выборе
  // цели возвращаем эту панель, сохраняя текст ещё не отправленного сообщения.
  function showControls() {
    if (!chat.hidden && !side.getClientRects().length) toggleChat()
  }

  function start(action, keyboard = false) {
    const { view } = state
    const entity = acting()
    action = entity?.actions.find(a => a.name === action.name)
    if (!action || busy) return
    if (selectedAction?.name === action.name) return cancel()
    const block = explainWait(view, entity)
    if (block) return report(block)
    showControls()
    if (selected !== entity.id) choose(entity.id)
    hidePeek()
    selectedAction = action
    actions.hidden = true
    for (const b of quick.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.action === action.name))
    picker.begin(view, entity, action)
    if (keyboard && action.input && view.map && !pickerPanel.querySelector('input,select,textarea')) board.focus()
    inspect(board.inspected())
  }

  function dragAction(entity) {
    if (!entity?.controlled || state.view?.turns.mode !== 'free' || waiting(state.view, entity)) return
    const moves = entity.actions.filter(a => a.input?.movement === true)
    if (selectedAction) return selected === entity.id ? moves.find(a => a.name === selectedAction.name) : null
    if (moves.length === 1) return moves[0]
  }

  function beginDrag(entity) {
    const action = dragAction(entity)
    if (!action || busy || modal.active()) return false
    showControls()
    if (entity.id !== selected) {
      selected = entity.id
      renderScene()
      renderToolbar()
    }
    if (!selectedAction) start(action)
    gesture = picker.active()
    return gesture
  }

  function pick(target) {
    showControls()
    if (picker.active()) return picker.pick(target)
    if (target.entity) return choose(target.entity.id)
    const entity = acting()
    const block = explainWait(state.view, entity)
    if (block) return report(block)
    const moves = entity?.actions.filter(a => a.input?.movement === true) ?? []
    if (moves.length === 1) {
      start(moves[0])
      picker.pick(target)
    } else if (entity?.actions.some(a => a.input?.kind === 'cell')) report('Сначала выберите действие.')
    else inspect(target)
  }

  function choose(id) {
    const e = state.view?.entities[id]
    if (!e) return
    showControls()
    if (picker.active() && (selectedAction?.input?.kind === 'entity' || picker.choosingGroup())) return picker.pick({ entity: e })
    if (picker.active() && selectedAction?.input?.kind === 'cell' && !selectedAction.input.movement && e.position) {
      const { x, y } = e.position
      return picker.pick({ x, y, entity: e, cost: state.view.map.tiles[y][x] })
    }
    selected = id
    cancel()
    renderScene()
    renderToolbar()
  }

  function renderSheet() {
    const { view } = state, e = view.entities[selected]
    const actor = acting(), block = waiting(view, actor)
    const same = sheet.dataset.actorId === selected
    const detailsScroll = same ? sheet.querySelector('.rn-details')?.scrollTop : 0
    const quickScroll = quick.scrollTop, quickLeft = quick.scrollLeft
    sheet.dataset.actorId = selected
    sheet.replaceChildren()
    quick.replaceChildren()
    actions.replaceChildren()
    if (!e) {
      sheet.append(note('Нет доступных объектов.'))
      return
    }
    const show = tool('sheet', '', 'list', () => modal.sheet(e), 'rn-flat rn-push', 'Открыть полный лист')
    const title = box('rn-line rn-profile', portrait(state, e),
      box('rn-identity', span('rn-type', e.type + (e.hidden ? ' · скрыто' : '')), el('h2', '', e.label)), show)
    sheet.append(title)
    const bars = resources(e)
    const represented = new Set(bars.flatMap(([k, m]) => [k, m.maxField]))
    for (const [i, stat] of bars.entries()) sheet.append(meter(e, stat, i))
    const details = box('rn-details')
    for (const [field, value] of Object.entries(e.fields)) {
      if (represented.has(field)) continue
      const label = e.fieldInfo[field].label
      const text = Array.isArray(value) && value.length > 30 ? 'Значений · ' + value.length : readable(view, value)
      const row = box('rn-detail', span('', label), span('', text || '—'))
      if (e.fieldInfo[field].type === 'String' && text.length > 10) row.classList.add('rn-summary')
      row.title = label + ' · ' + text
      details.append(row)
    }
    for (const [key, s] of Object.entries(e.statuses ?? {})) {
      details.append(box('rn-detail', span('', key), span('rn-good', s.remaining ?? 'Постоянно')))
    }
    sheet.append(details)
    details.scrollTop = detailsScroll || 0
    const link = view.assignments?.[e.id]
    const owner = state.members.find(m => m.id === link)?.name ?? (link?.startsWith('local:') ? link.slice(6) : null)
    if (link) {
      const ownerText = view.pending?.includes(e.id) ? 'подтвердите назначение' : owner ?? 'прежний игрок'
      title.querySelector('.rn-type').append(' · ' + ownerText)
    }
    const control = tool('details', view.role === 'gm' ? 'Лист и правка' : 'Полный лист', view.role === 'gm' ? 'edit' : 'list',
      () => modal.sheet(e), 'rn-flat')
    sheet.append(control)
    const offers = actor?.actions ?? []
    if (view.role === 'player' && actor && actor.id !== selected) {
      actions.append(tool('returnActor', 'К персонажу · ' + actor.label, 'back', () => {
        choose(actor.id)
        board.focus(actor.position)
      }, 'rn-return'))
    }
    if (block && view.role === 'player') actions.append(note(explainWait(view, actor)))
    else if (offers.length) actions.append(head(actor.id === selected ? 'Действия' : 'Действует · ' + actor.label))
    for (const [i, action] of offers.entries()) {
      const glyph = actionIcon(action, i)
      const source = view.entities[action.via?.source]?.label
      const text = action.label + (i < 9 ? ' (' + (i + 1) + ')' : '') + (source ? ' · ' + source : '') +
        (block ? ' · ' + block : ' · ' + actor.label)
      const shortcut = button('', '', () => start(action), 'rn-shortcut', text)
      shortcut.dataset.action = action.name
      shortcut.setAttribute('aria-pressed', String(action.name === selectedAction?.name))
      shortcut.disabled = !!block
      shortcut.append(icon(glyph, 26), span('rn-short-label', action.label))
      if (i < 9) shortcut.append(el('kbd', '', i + 1))
      quick.append(shortcut)
      const b = button(action.label, glyph, () => start(action), 'rn-action', text)
      b.disabled = !!block
      b.dataset.offer = action.name
      if (source) b.append(span('rn-via rn-push', source))
      actions.append(b)
    }
    if (!offers.length && !block) {
      const text = view.role === 'player' && !e.controlled ? 'Объект доступен для просмотра.' : 'У объекта нет действий.'
      actions.append(note(text))
    }
    quick.append(tool('catalog', '', 'chest', modal.objects, 'rn-flat rn-last', 'Все объекты (O)'))
    quick.scrollTop = quickScroll
    quick.scrollLeft = quickLeft
  }

  function renderParty() {
    const { view } = state
    const strip = party.querySelector('.rn-strip') ?? box('rn-strip')
    const ids = view.turns.order.length ? view.turns.order : view.turns.participants
    const actor = acting(), player = view.role === 'player'
    const prior = new Map(Array.from(strip.querySelectorAll('[data-actor]'), b => [b.dataset.actor, b]))
    strip.querySelector('.rn-note')?.remove()
    for (const [i, id] of ids.entries()) {
      const e = view.entities[id]
      let b = prior.get(id)
      prior.delete(id)
      if (!b) {
        b = button('', '', () => choose(id), 'rn-hero', e.label)
        b.dataset.actor = id
        b.addEventListener('pointerenter', () => {
          hidePeek()
          hoverTimer = setTimeout(() => showPeek(id, b), 330)
        })
        b.addEventListener('pointerleave', () => {
          clearTimeout(hoverTimer)
          peekTimer = setTimeout(hidePeek, 170)
        })
        b.addEventListener('focus', () => { if (b.matches(':focus-visible')) showPeek(id, b) })
        b.addEventListener('blur', () => { if (!b.matches(':hover')) hidePeek() })
      }
      const mine = player && e.controlled
      const now = view.turns.current === id
      b.title = e.label + (mine ? ' · ваш персонаж' : '') + (now ? ' · текущий ход' : '')
      b.setAttribute('aria-label', b.title)
      b.classList.toggle('rn-mark', selected === id)
      b.classList.toggle('rn-turn', now)
      b.classList.toggle('rn-mine', mine)
      const stats = resources(e).slice(0, 2)
      const name = box('rn-hero-title', e.label, e.hidden && icon('blind', 15))
      const face = b.querySelector('.rn-portrait') ?? portrait(state, e)
      b.replaceChildren(face, box('rn-hero-body', name, ...stats.map((s, i) => meter(e, s, i)),
        !stats.length && span('rn-type', e.type)), ...(mine ? [span('rn-you', 'Вы')] : []))
      if (strip.children[i] !== b) strip.insertBefore(b, strip.children[i] ?? null)
      if (peekId === id) showPeek(id, b)
    }
    for (const b of prior.values()) b.remove()
    if (peekId && !ids.includes(peekId)) hidePeek()
    const current = view.entities[view.turns.current]
    if (!strip.isConnected) party.append(strip)
    party.querySelector(':scope > :not(.rn-strip)')?.remove()
    if (view.paused && player) party.append(span('rn-muted', 'Пауза у ведущего'))
    else if (current?.controlled) {
      const end = tool('endTurn', 'Завершить ход', 'next', event => {
        if (event.detail > 1 || busy || performance.now() - lastEnd < 350) return
        lastEnd = performance.now()
        dispatch({ kind: 'endTurn', actor: current.id })
      }, 'rn-primary rn-end', 'Завершить ход · ' + current.label)
      party.append(end)
    } else if (player && !actor) {
      const label = state.requested ? 'Запрос отправлен' : state.pool?.length ? 'Попросить героя'
        : Object.values(view.entities).some(e => e.assigned) ? 'Вне состава' : 'Ждём назначения'
      party.append(tool('request', label, 'group', modal.room, 'rn-request', 'Открыть комнату и проверить назначение'))
    } else if (!ids.length && !player) {
      strip.append(note('Участников нет. Выберите фигуру на карте или откройте объекты.'))
      party.append(tool('objectsEmpty', 'Объекты', 'chest', modal.objects))
    } else if (view.turns.mode === 'turns') party.append(span('rn-muted', 'Ожидание хода'))
    else party.append(tool('objectsFree', 'Объекты', 'chest', modal.objects))
    if (strip.dataset.selected !== selected) {
      strip.dataset.selected = selected
      strip.querySelector('.rn-mark')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    refreshHints()
  }

  function showPeek(id, b) {
    const e = state.view?.entities[id]
    if (!e || !b.isConnected || modal.active() || gesture || picker.active()) return
    const scroll = peekId === id ? peek.scrollTop : 0
    peekId = id
    const fields = Object.entries(e.fields)
    peek.replaceChildren(box('rn-line', portrait(state, e), box('', head(e.label), span('rn-type', e.type))),
      ...resources(e).slice(0, 2).map((stat, i) => meter(e, stat, i)))
    const listed = new Set(resources(e).flatMap(([k, meta]) => [k, meta.maxField]))
    for (const [field, value] of fields) {
      if (!listed.has(field)) peek.append(box('rn-detail', span('', e.fieldInfo[field].label), span('', readable(state.view, value))))
    }
    peek.append(button('Полный лист', 'list', () => { hidePeek(); modal.sheet(e) }, 'rn-flat'))
    peek.hidden = false
    const left = b.getBoundingClientRect().left - center.getBoundingClientRect().left
    peek.style.left = Math.max(8, Math.min(left, center.clientWidth - peek.offsetWidth - 8)) + 'px'
    peek.scrollTop = scroll
  }

  function hidePeek() {
    clearTimeout(hoverTimer)
    clearTimeout(peekTimer)
    peekId = null
    peek.hidden = true
    peek.replaceChildren()
  }

  function renderLog() {
    const { view } = state
    const old = log.querySelector('.rn-entries')
    const paused = old && old.scrollHeight - old.clientHeight - old.scrollTop > 24
    const offset = old?.scrollTop ?? 0
    const entries = box('rn-entries')
    for (const entry of view.journal.slice(-35)) entries.append(journalRow(entry, view, false, state.members))
    if (!view.journal.length) entries.append(note('Здесь появятся события партии.'))
    log.replaceChildren(box('rn-line', icon('book', 17), head('Журнал'),
      button('Все', '', modal.journal, 'rn-push rn-flat', 'Полный журнал')), entries)
    entries.scrollTop = paused ? offset : entries.scrollHeight
  }

  function renderFooter() {
    const { view } = state
    const role = view.role === 'gm' ? 'Ведущий' : state.members.find(m => m.id === state.me)?.name ?? 'Игрок'
    const stamp = saved ? 'Сохранено · ' + saved.revision : state.connection === 'local' ? 'За столом' : 'В сети'
    footer.replaceChildren(icon(view.role === 'gm' ? 'crown' : 'group'), span('', role),
      span('rn-push', stamp + ' / ' + view.revision),
      tool('dice', 'Кубики', 'dice', modal.dice, 'rn-flat rn-dice-tool', 'Бросить кубики (D)'))
    footer.title = saved ? saved.path + ' · ' + saved.turn : 'Версия состояния · ' + view.revision
  }

  function renderScene(path) {
    const same = sheet.dataset.actorId === selected
    const scroll = side.scrollTop
    board.render(state, selected, path)
    renderSheet()
    renderParty()
    side.scrollTop = same ? scroll : 0
  }

  function toggleChat() {
    chat.hidden = !chat.hidden
    log.hidden = !chat.hidden
    sidebar.classList.toggle('rn-chatting', !chat.hidden)
    if (!chat.hidden) {
      unread = 0
      draft.focus()
      history.scrollTop = history.scrollHeight
    } else {
      const entries = log.querySelector('.rn-entries')
      if (entries) entries.scrollTop = entries.scrollHeight
    }
    renderMenu()
  }

  function renderChat() {
    const bottom = history.scrollHeight - history.clientHeight - history.scrollTop < 30
    history.replaceChildren(...state.chat.map(entry => {
      const line = box('rn-message')
      if (entry.whisper) {
        line.dataset.whisper = 'true'
        const label = state.view.role === 'gm' ? 'Лично → ' + entry.whisper.name : 'Лично вам'
        line.append(box('rn-private', icon('blind', 15), label))
      }
      const name = (entry.from === 'gm' && entry.name !== 'Ведущий' ? 'Ведущий · ' : '') + entry.name
      line.append(el('strong', '', name + '  '))
      if (entry.roll) {
        const { formula, values, bonus, total } = entry.roll
        line.dataset.roll = formula
        line.append(icon('dice', 16), el('strong', 'rn-total', formula + ' = ' + total),
          box('rn-values', 'Кости · ' + values.join(', ') + (bonus ? (bonus < 0 ? ' − ' : ' + ') + Math.abs(bonus) : '')))
      } else line.append(entry.text)
      line.title = new Date(entry.at).toLocaleTimeString('ru')
      return line
    }))
    if (bottom) history.scrollTop = history.scrollHeight
  }

  function changedText(previous, mine) {
    for (const entity of mine) {
      const before = previous?.entities[entity.id]
      if (!before?.controlled) continue
      for (const [field, { label, type }] of Object.entries(entity.fieldInfo)) {
        const text = entity.fields[field]
        if (type !== 'String' || typeof text !== 'string' || !text.trim() ||
          typeof before.fields[field] !== 'string' || before.fields[field] === text) continue
        return label + ' · ' + text
      }
    }
  }

  function update(next) {
    if (disposed || !next) return
    const old = state, view = next.view
    const replacement = view?.sessionId !== old.view?.sessionId || old.me !== next.me
    if (!replacement && view && view.revision < old.view.revision) return
    sequence++
    state = next
    // Повторный ответ о пустой сессии не должен закрывать вход по ссылке.
    if (api.web && !view && state.connection === 'offline' &&
      old.connection === 'offline' && modal.active() === 'join') return
    const change = replacement || view?.revision !== old.view?.revision
    const connection = old.connection !== state.connection
    const roster = JSON.stringify([old.members, old.pool, old.requested, old.requests, old.notice]) !==
      JSON.stringify([state.members, state.pool, state.requested, state.requests, state.notice])
    if (replacement || connection || !view) {
      modal.close()
      hidePeek()
      chat.hidden = toast.hidden = true
      log.hidden = false
      sidebar.classList.remove('rn-chatting')
      toast.replaceChildren()
      menuKey = null
      draft.value = ''
      unread = 0
      if (replacement) {
        saved = lastRecovery = null
        lastEnd = -Infinity
        party.replaceChildren()
      }
    }
    welcome.hidden = !!view
    game.hidden = !view
    if (!view) {
      cancel()
      selected = null
      screen.classList.remove('rn-player')
      delete sheet.dataset.actorId
      footer.removeAttribute('title')
      for (const section of [top, toolbar, caption, sheet, actions, log, quick, party, footer, history])
        section.replaceChildren()
      board.render({ view: { entities: {}, sessionId: '', map: null } }, null)
      landing()
      return
    }
    welcome.replaceChildren()
    screen.classList.toggle('rn-player', view.role === 'player')
    if (change) {
      const previous = old.view
      const modeChanged = view.mode?.id !== previous?.mode?.id || view.turns.mode !== previous?.turns.mode
      const current = view.turns.current
      const mine = Object.values(view.entities).filter(e => e.controlled)
      const own = mine[0]?.id
      const gained = mine.find(e => !previous?.entities[e.id]?.controlled)
      const ownTurn = !!view.entities[current]?.controlled
      const switched = current !== previous?.turns.current
      const player = view.role === 'player'
      const lost = previous?.entities[selected]?.controlled && !view.entities[selected]?.controlled
      if (replacement || !view.entities[selected] || modeChanged || lost ||
          (switched && (!player || ownTurn)) ||
          (player && gained && (!acting(previous) || (ownTurn && !previous?.entities[current]?.controlled)))) {
        // Keep the acting hero when a party returns to free movement. A newly
        // assigned turn still wins, and an unavailable hero must be dropped.
        const lastActor = player && modeChanged && !replacement && view.turns.mode === 'free'
          ? acting(previous)?.id : null
        const retained = lastActor && view.entities[lastActor]?.controlled && lastActor
        selected = (ownTurn && current) || retained || own || current || Object.keys(view.entities)[0]
      }
      const actor = acting()
      const action = actor?.actions.find(a => a.name === selectedAction?.name)
      const keep = picker.active() && !gesture && !modeChanged && !replacement && !connection &&
        selected === actor?.id && action && !waiting(view, actor)
      const dragged = gesture
      board.cancelDrag()
      if (!keep) cancel()
      const path = motion && motion.actor === selected && motion.revision + 1 === view.revision ? motion.path : null
      repainting = true
      renderToolbar()
      renderScene(path)
      repainting = false
      if (keep && !picker.rebase(view, actor, action)) cancel()
      refreshHints()
      const announcement = !replacement && player && changedText(previous, mine)
      toast.hidden = true
      if (announcement) report(announcement)
      else if (dragged && !replacement) report('Партия изменилась. Перетащите фигуру заново.')
      else if (!replacement && player && gained && !previous?.entities[gained.id]?.assigned)
        report('Вам передано управление · ' + gained.label)
      else if (!replacement && player && !own && acting(previous) && !Object.values(view.entities).some(e => e.assigned))
        report('Управление изменилось. Откройте комнату.')
      else if (!replacement && modeChanged) report('Режим · ' + (view.mode?.label ?? turnText(view)))
      renderLog()
    } else if (roster) {
      renderParty()
      if (!picker.active()) renderSheet()
    }
    if (connection || change || roster) {
      renderFooter()
      modal.refresh()
    }
    if (state.notice && state.notice !== old.notice) report(state.notice)
    if (connection || replacement || state.chat.at(-1)?.id !== old.chat.at(-1)?.id) {
      if (!connection && !replacement && chat.hidden && state.chat.at(-1)?.from !== state.me) unread++
      renderChat()
    }
    renderMenu()
    if (state.message && state.message !== old.message) report(state.message)
    if (state.recovery && state.recovery.requestId !== lastRecovery) {
      lastRecovery = state.recovery.requestId
      const ok = state.recovery.ok
      report(ok == null ? 'Подтверждения нет. Проверьте текущее состояние и журнал.'
        : ok ? 'Связь восстановлена. Ведущий подтвердил последнее действие.' : 'Последнее действие отклонено.', !ok)
    }
  }

  function keyboard(event) {
    if (event.defaultPrevented || !screen.getClientRects().length || event.altKey) return
    if (event.repeat) {
      if (event.key === 'Enter' && screen.contains(event.target) && event.target.closest?.('button')) event.preventDefault()
      return
    }
    if (event.key === 'Escape') {
      if (gesture) cancel()
      else if (modal.active()) modal.close()
      else if (!chat.hidden) toggleChat()
      else if (picker.active()) cancel()
      else if (peekId) hidePeek()
      else return
    } else if (!state.view || modal.active()) return
    else if (event.ctrlKey && event.key === 'Enter') toggleChat()
    else if (event.ctrlKey && event.code === 'KeyS' && state.view.role === 'gm') perform('saveGame')
    else if (event.target.closest?.('input,textarea,select,[contenteditable]') || event.ctrlKey || event.metaKey) return
    else if (event.key === 'F1') modal.help()
    else if (event.code === 'KeyJ') modal.journal()
    else if (event.code === 'KeyD') modal.dice()
    else if (event.code === 'KeyO') modal.objects()
    else if (event.code === 'Home' && acting()) {
      cancel()
      choose(acting().id)
      board.focus()
    } else if (picker.active() && state.view.map && /^Arrow(Left|Right|Up|Down)$/.test(event.key)) board.step(event.key)
    // Указатель мыши может находиться над другой клеткой. Подтверждение
    // с клавиатуры опирается на клетку в фокусе и видимую панель действия.
    else if (event.key === 'Enter' && picker.active() && pickerPanel.getClientRects().length &&
      (!event.target.closest?.('button') || (!picker.choosingGroup() && event.target.closest?.('.rn-cell.rn-target')))) picker.submit()
    else if (/^[1-9]$/.test(event.key)) {
      const action = acting()?.actions[Number(event.key) - 1]
      if (action) start(action, true)
    } else return
    event.preventDefault()
  }

  document.addEventListener('keydown', keyboard)
  landing()
  Promise.resolve().then(() => api.status()).then(result => { if (!sequence && !modal.active()) update(result) })
    .catch(error => report(error.message, true))

  return {
    update,
    showJoin: modal.showJoin,
    destroy() {
      disposed = true
      clearTimeout(dismiss)
      modal.close()
      hidePeek()
      picker.clear()
      board.destroy()
      document.removeEventListener('keydown', keyboard)
      screen.remove()
    },
  }
}
