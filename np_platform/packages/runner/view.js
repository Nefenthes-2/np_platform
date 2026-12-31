import { entityPreview } from './ui/entity-preview.js'
import { actionAccess, actionButton } from './ui/action-access.js'
import { importWindow } from './ui/imports.js'
import { workshopWindow } from './ui/workshop.js'
import { saveNotice } from './ui/editions.js'
import { portalVote } from './ui/portal-vote.js'
import { paperWindow } from './ui/paper.js'
import { modeLabel, roomNotice, t } from './locale.js'
import { actionIcon, box, button, el, head, icon, input, meter, note, portrait, completePortraits, readable, resources, span } from './ui/widgets.js'
import { worldPalette } from './ui/world-palette.js'
import { worldStrokes } from './ui/world-strokes.js'
import { numberNotice } from './ui/workshop-number.js'
import { connectionState, tableStatus } from './ui/table-status.js'
import { tablePings } from './ui/table-ping.js'
import { commandSearch } from './ui/command-search.js'
import { focusMode } from './ui/focus-mode.js'
import { mapNotes } from './ui/map-notes.js'
import { mapLayers } from './ui/map-layers.js'
import { createBoard } from './ui/board.js'
import { boardLeader, distance, overBoard } from './ui/camera.js'
import { isHex } from '../engine/grid.js'
import { labelModes, readLabelMode, writeLabelMode } from './ui/cell-labels.js'
import { sheetTabs } from './ui/sheets.js'
import { tableClock } from './ui/clock.js'
import { actionKey, directions, hexKeyHint, higherCost, keyLabel, ownerOf, profileKey, profileName, readKeys, writeKeys, stepRepeater } from './ui/bindings.js'
import { actionPicker, canShare, costText, directionPath, occupants, refusal, samePath, sameTravel, travelAction } from './ui/actions.js'
import { controller, dialogs } from './ui/dialogs.js'
import { floatingWindows } from './ui/floating.js'
import { floatingJournal } from './ui/journal.js'
import { actionDescriptions } from './ui/descriptions.js'
import { sideTabs } from './ui/sidebar.js'
import { turnControls } from './ui/turn-feedback.js'
import { turnDisplay } from './ui/turns.js'
import { targetMenu } from './ui/context.js'
import { createInk } from './ui/ink.js'
import { tableLayout } from './ui/layout.js'

// Вмешательство разрешает только те действия, которые хост предложил
// выбранной сущности. Передать ход всё равно может лишь текущий участник.
const intervention = view => view?.role === 'gm' && !!view.paused
const canAct = (view, entity) => !!entity && (view.paused
  ? intervention(view) && !!entity.actions.length : !!entity.controlled)
const quickActions = entity => entity?.actions.filter(a => !a.panelOnly) ?? []
const panelOpen = () => !!document.querySelector('dialog[open]')
const empty = () => ({ connection: 'offline', view: null, members: [], chat: [], portraits: {} })

function tool(id, text, glyph, click, cls = '', title = text) {
  const b = button(text, glyph, click, cls, title)
  b.dataset.runner = id
  return b
}

export function mountRunner(root, api) {
  let state = empty(), selected, selectedAction, saved, busy, disposed = false
  let dismiss, sequence = 0, unread = 0, lastRecovery
  let menuKey, gesture, repainting, lastEnd = -Infinity, placing = false, marking = false
  let keys, lastControlled, checkingStep
  const profiles = new Map()
  const mapLabels = new Map()
  let mapProfile
  const steps = stepRepeater()
  const shortcut = id => keyLabel(keys?.[id])
  const withKey = (label, id) => label + (shortcut(id) ? ' (' + shortcut(id) + ')' : '')
  const screen = box('np-runner')
  const workshop = workshopWindow({ screen, api, status: () => state, report,
    select: id => choose(id), openSheet: id => modal.sheet(state.view?.entities[id]) })
  function studio() {
    suspendInput()
    return workshop.open({ id: selected })
  }
  const paper = paperWindow({ screen, api, status: () => state })
  const vote = portalVote({ screen, status: () => state, api, report, dispatch })
  if (api.web) screen.classList.add('rn-web')
  const welcome = box('rn-welcome')
  const top = el('nav', 'rn-menu')
  // Hide whole low-priority captions before the remaining words get cut
  // short. Labels depend on language and the number of people in the room.
  function fitMenu() {
    if (!top.clientWidth) return
    const buttons = [...top.children]
    for (const b of buttons) {
      b.classList.remove('rn-icon-only')
      const label = b.querySelector('.rn-caption')
      if (label && !b.hasAttribute('aria-label')) b.setAttribute('aria-label', label.textContent)
    }
    const byId = new Map(buttons.map(b => [b.dataset.runner, b]))
    const groups = [
      ['open', 'save', 'load'], ['paper', 'journal'], ['objects', 'chat'],
      ['workshop', 'tools'], ['room', 'players'], ['import'],
    ]
    for (const group of groups) {
      if (top.scrollWidth <= top.clientWidth + 1) return
      for (const key of group) byId.get(key)?.classList.add('rn-icon-only')
    }
  }
  const menuSize = new ResizeObserver(fitMenu)
  menuSize.observe(top)
  const quick = el('aside', 'rn-quick')
  quick.setAttribute('aria-label', t('Быстрые действия'))
  const toolbar = box('rn-toolbar')
  const stage = box('rn-sea')
  const mapLabel = span('rn-map-label')
  const mapSize = span('rn-push')
  const overview = tool('overview', '', 'map', toggleOverview, 'rn-flat', t('Мини-карта'))
  const layerTool = tool('mapLayers', '', 'layers', null, 'rn-flat', t('Слои карты'))
  const labelTool = tool('tileLabels', '', 'labels', openLabels, 'rn-flat', t('Подписи на клетках'))
  labelTool.setAttribute('aria-haspopup', 'dialog')
  const centerMap = tool('center', '', 'aim', returnToActor, 'rn-flat', t('К персонажу'))
  const markTool = tool('mark', '', 'eye', event => setMarking(!marking, !event.detail), 'rn-flat',
    t('Отметить клетку · также правой кнопкой мыши'))
  markTool.hidden = true
  const confirmTarget = tool('confirmTarget', t('Выполнить'), 'check', () => picker.submit(), 'rn-primary', t('Подтвердить (Enter)'))
  confirmTarget.setAttribute('aria-keyshortcuts', 'Enter')
  const orderLabel = span('rn-aim-label')
  const order = box('rn-aim-order', orderLabel, confirmTarget, tool('cancelTarget', '', 'close', cancel, 'rn-flat', t('Отмена (Esc)')))
  order.tabIndex = -1
  order.hidden = true
  const caption = box('rn-captionbar', icon('map', 16), mapLabel, mapSize, layerTool, labelTool, markTool, overview, centerMap, order)
  overview.hidden = centerMap.hidden = true
  const chat = box('rn-chat')
  const peek = box('rn-peek')
  const party = box('rn-party')
  const handover = box('rn-handover')
  const side = box('rn-side')
  const sheet = box('rn-sheet')
  const actions = box('rn-actions')
  const pickerPanel = box('rn-picker-panel')
  const footer = box('rn-footer')
  const layer = box('rn-overlay')
  const toast = box('rn-toast')
  toast.setAttribute('role', 'status')
  const mapArea = box('rn-map-area', stage)
  const center = box('rn-center', toolbar, mapArea, caption)
  const sidebar = el('aside', 'rn-right', side, footer)
  toolbar.setAttribute('aria-live', 'polite')
  const game = box('rn-game', top, quick, center, sidebar, party)
  const body = box('rn-body', welcome, game)
  const access = actionAccess({ api, status: () => state })
  const context = targetMenu(screen, api, access)
  const tabs = sideTabs(side, sheet, actions, pickerPanel, id => {
    context.close()
    order.hidden = (id !== 'actions' && !tabs.detached('actions')) || !order.hasAttribute('data-aimed')
    description.dismiss()
    hidePeek()
  })
  screen.append(body, peek, layer, toast)
  root.replaceChildren(screen)
  layer.hidden = chat.hidden = peek.hidden = pickerPanel.hidden = toast.hidden = true
  const windows = floatingWindows(body)
  const turns = turnDisplay(center, () => tabs.select('journal'))
  const journal = floatingJournal(windows, { status: () => state, tabs, menu: top, turns })
  const description = actionDescriptions(windows, () => !state.view || modal.active() || panelOpen() || gesture || windows.moving(), access)
  const board = createBoard(stage, { pick, inspect, hint: target => !repainting && picker.hint(target),
    choosing: () => !repainting && picker.active(),
    area: () => !repainting && picker.area(), dragKind, beginDrag, preview, drop, cancel, mapControls,
    note: (tile, target) => notes.decorate(tile, target), nameTag,
    placing: () => placing, canMark, mark: openMark, context: openContext })
  const ink = createInk({ stage, ...board.surface, windows, report, send: sketch, begin() {
    if (busy || gesture || modal.active() || panelOpen() || !state.view?.map) return false
    layers.reveal('ink')
    palette.cancel()
    arrange.close()
    context.close()
    suspendInput()
    if (picker.active()) cancel()
    if (placing) setPlacement(false)
    if (marking) setMarking(false)
    hidePeek()
    description.dismiss()
    return true
  } })
  function beginPersonalTool() {
    if (disposed || !state.view || gesture || modal.active() || panelOpen() ||
        board.panning() || windows.moving() || arrange.active()) return false
    suspendInput()
    context.close()
    layers.close()
    hidePeek()
    description.dismiss()
    return true
  }
  const tableInfo = tableStatus({ screen, stage, status: () => state, api, report,
    start: beginPersonalTool, room: () => modal.room(), choose(id) { pointer(); choose(id) } })
  const signals = tablePings({ stage, board: board.surface.board, status: () => state, api, report })
  const notes = mapNotes({ screen, board, status: () => state, report, start: beginPersonalTool })
  const mapOnly = focusMode({ screen, board, start: beginPersonalTool })
  centerMap.after(mapOnly.button)
  layerTool.before(notes.button)
  markTool.before(ink.button)
  const layers = mapLayers({
    screen, anchor: layerTool, board, report,
    start() {
      if (!state.view?.map || modal.active() || panelOpen()) return false
      suspendInput()
      context.close()
      hidePeek()
      description.dismiss()
      return true
    },
    beforeHide(key) {
      if (key === 'ink') ink.cancel()
      if (key === 'labels' && marking) setMarking(false)
    },
  })
  const picker = actionPicker({ access, panel: pickerPanel, board, api, dispatch, cancel, report, inspect: refreshHints,
    canWalk: id => !busy && !disposed && !modal.active() && !panelOpen() && !!screen.getClientRects().length &&
      !document.hidden && !chat.contains(document.activeElement) && !state.view?.paused && !gesture &&
      selected === id && acting()?.id === id && !waiting(state.view, acting()) && canAct(state.view, acting()) })
  const modal = dialogs({ layer, body, toast, status: () => state, api, update, report, dispatch, choose,
    acting, quickActions, bindings: () => keys, saveBindings, chat: () => { if (chat.hidden) toggleChat(); chatWindow.raise(); draft.focus() } })
  const timer = tableClock({ screen, dispatch, report,
    blocked: () => !!state.intermission || busy || picker.active() || !!modal.active() || panelOpen() })
  const arrange = tableLayout({ screen, game, center, toolbar, party, quick, sidebar, handover, windows, tabs,
    begin() {
      if (modal.active() || panelOpen() || gesture) return false
      context.close()
      suspendInput()
      ink.cancel()
      palette.cancel()
      hidePeek()
      description.dismiss()
      return true
    }, report })
  function pointer() {
    ink.cancel()
    if (marking) setMarking(false)
    if (placing) setPlacement(false)
    if (picker.active()) cancel()
  }

  const search = commandSearch({
    root: screen, status: () => state, acting, offers: quickActions,
    profile: () => mapProfile, project: () => state.view?.projectId ?? state.view?.sessionId,
    notes: () => notes.list(), openNote: item => notes.open(item.id),
    reason: (actor, action, notify, channel = 'search') => explainWait(state.view, actor) ||
      access.reason(actor, action, notify, channel),
    invoke(actor, action) {
      const current = acting()
      if (busy || gesture || modal.active() || panelOpen() || !current || current.id !== actor.id ||
          !canAct(state.view, current) || waiting(state.view, current) ||
          !quickActions(current).some(a => a.name === action.name)) return
      pointer()
      if (selected !== current.id) choose(current.id, false)
      start(action, { keyboard: true })
      if (picker.active()) pickerPanel.querySelector('[data-target-member]:enabled')?.focus()
    },
    locate(entity) {
      if (state.view?.entities[entity.id] !== entity || entity.anonymous) return
      pointer()
      choose(entity.id, true)
    },
    changed: renderSheet, focusTable: () => board.focus(), report,
  })

  function findAtTable() {
    if (beginPersonalTool()) search.open()
  }

  function nameTag(node, entity) {
    if (!entity.anonymous) node.dataset.renameActor = entity.id
    return node
  }

  function canRename() {
    return typeof workshop.rename === 'function' && state.view?.role === 'gm' && state.extras?.workshop && !state.intermission &&
      !disposed && !busy && !gesture && !picker.active() && !placing && !marking &&
      !ink.active() && !palette.active && !board.panning() && !arrange.active() && !windows.moving() &&
      !panelOpen() && !modal.active()
  }

  function renameAt(tag) {
    const id = tag?.dataset.renameActor
    if (!id || !state.view?.entities[id] || !canRename() || !beginPersonalTool()) return false
    void workshop.rename(id, tag).catch(error => report(error.message, true))
    return true
  }

  // Choosing a character can replace the caption before the second click.
  // Match the exact surface, seat and id. A second press on the portrait
  // or an active action target never starts text entry.
  let captionClick
  function pressCaption(event) {
    const tag = event.target.closest?.('[data-rename-actor]')
    const prior = captionClick
    captionClick = null
    if (!tag || event.defaultPrevented || event.button || event.detail < 1 || event.ctrlKey ||
      event.shiftKey || event.altKey || event.metaKey || !canRename()) return
    const id = tag.dataset.renameActor, part = tag.className || tag.tagName
    const repeat = event.detail === 2 && prior && prior.id === id && prior.part === part &&
      Math.hypot(prior.x - event.clientX, prior.y - event.clientY) < 6
    if (repeat && renameAt(tag)) {
      event.preventDefault()
      event.stopPropagation()
    } else captionClick = { id, part, x: event.clientX, y: event.clientY }
  }

  function renameFromFocus(node) {
    if (!canRename()) return false
    const nearby = node?.closest?.('.rn-cell,.rn-object,.rn-hero,.rn-profile')?.querySelector('[data-rename-actor]')
    if (nearby?.getClientRects().length) return renameAt(nearby)
    const tag = [...screen.querySelectorAll('[data-rename-actor]')].find(item =>
      item.dataset.renameActor === selected && item.getClientRects().length)
    return renameAt(tag)
  }

  async function createAt(source, cell) {
    if (disposed || busy || panelOpen() || modal.active() || !state.extras?.workshop) return false
    pointer()
    suspendInput()
    const ok = await workshop.create(source, cell)
    if (ok) palette.remember(source)
    return ok
  }
  const palette = worldPalette({
    pointer, catalog: workshop.list, create: createAt, rename: workshop.rename, canCreate: () => !!state.extras?.workshop,
    placement: {
      screen, board: board.surface.board, scale: board.scale,
      ready: () => !disposed && !busy && !gesture && !modal.active() && !panelOpen() &&
        !arrange.active() && !windows.moving() && !board.panning() && !!state.view?.map,
      begin() {
        pointer()
        suspendInput()
        context.close()
        hidePeek()
        description.dismiss()
      },
      cell: event => overBoard(board.surface.board, event) ? board.point(event) : undefined,
    },
    library: studio, importFile: kind => files.open(kind), draw: mode => {
      pointer()
      return mode === 'mark' ? setMarking(true) : ink.pick(mode)
    },
    status: () => state, dispatch, report, select: id => choose(id),
    change() {
      strokes.update()
      if (!palette.active) return
      suspendInput()
      context.close()
      arrange.close()
      ink.cancel()
      if (picker.active()) cancel()
      if (placing) setPlacement(false)
      if (marking) setMarking(false)
      hidePeek()
      description.dismiss()
    },
  })
  center.prepend(palette.node)
  const files = importWindow({ screen, api, status: () => state, stage, palette: palette.node,
    at: board.point, apply: workshop.applyImport, report,
    ready: () => !disposed && !busy && !gesture && !modal.active() && !panelOpen() && !arrange.active(),
    begin() {
      context.close()
      palette.cancel()
      pointer()
      suspendInput()
      hidePeek()
      description.dismiss()
    } })
  const strokes = worldStrokes({ ...board.surface, step: board.step, focus: board.focus, palette, status: () => state,
    blocked: () => disposed || !!busy || modal.active() || panelOpen() || arrange.active() })
  const history = box('rn-chat-list')
  history.setAttribute('role', 'log')
  const draft = input('', 'text', t('Сообщение'))
  draft.maxLength = 1000
  draft.setAttribute('aria-label', t('Сообщение в чат'))
  const send = tool('send', '', 'send', null, 'rn-primary', t('Отправить'))
  send.type = 'submit'
  const form = el('form', 'rn-line', draft, send)
  const chatTitle = head(t('Чат'))
  let personal = false, spareDraft = ''
  const ownsTable = () => !state.practice && ['host', 'local'].includes(state.connection)
  const canReply = () => ['client', 'host'].includes(state.connection) && state.view?.role === 'player' && !state.practice
  const replyGM = tool('replyGM', t('Ведущему'), 'blind', () => changeRecipient(!personal), 'rn-reply')
  replyGM.hidden = true

  function changeRecipient(privateMode, reset = false) {
    if (privateMode && !canReply()) return
    if (reset) {
      draft.value = spareDraft = ''
    } else if (personal !== privateMode) {
      const current = draft.value
      draft.value = spareDraft
      spareDraft = current
    }
    personal = privateMode
    chat.classList.toggle('rn-chat-private', personal)
    chatTitle.textContent = personal ? t('Лично') : t('Чат')
    replyGM.setAttribute('aria-pressed', String(personal))
    replyGM.dataset.npHint = personal ? t('Вернуться в общий чат. Личный черновик сохранится.') :
      t('Написать только ведущему. Общий черновик сохранится.')
    replyGM.setAttribute('aria-label', personal ? t('Вернуться в общий чат') : t('Написать только ведущему'))
    draft.maxLength = personal ? 996 : 1000
    draft.placeholder = personal ? t('Только ведущему') : t('Сообщение')
    draft.setAttribute('aria-label', personal ? t('Личное сообщение ведущему') : t('Сообщение в чат'))
    send.dataset.npHint = personal ? t('Отправить только ведущему') : t('Отправить')
    send.setAttribute('aria-label', send.dataset.npHint)
    if (!reset) draft.focus()
  }
  changeRecipient(false, true)
  const previewCard = entityPreview({
    screen, peek, board, status: () => state, open: modal.sheet,
    blocked: () => disposed || !state.view || modal.active() || panelOpen() ||
      gesture || picker.active() || marking || placing || ink.active() || palette.active ||
      arrange.active() || windows.moving() || board.panning() || screen.querySelector('.rn-target-menu'),
  })
  function hidePeek() { previewCard.close() }
  chat.append(history, form)
  const chatWindow = windows.create(chat, {
    name: 'chat', glyph: 'chat', caption: chatTitle, label: t('Чат'), tools: [replyGM], close: toggleChat,
    switchDock: dock => {
      if (dock) tabs.select('chat')
      else tabs.showWindow('chat')
    },
    min: { w: 256, h: 132 },
    defaults: area => {
      const w = Math.min(365, area.width - 12), h = Math.min(306, area.height * .45)
      return { w, h, x: Math.max(6, area.width - w - 12), y: Math.max(6, area.height - h - 38) }
    },
  })
  tabs.register('chat', { show: showChat, hide: hideChat, floating: () => !chat.hidden && !chatWindow.docked,
    float: focus => showChat(undefined, focus) })
  form.addEventListener('submit', async event => {
    event.preventDefault()
    if (!draft.value.trim() || send.disabled) return
    const text = draft.value, trimmed = text.trim()
    const recipient = personal, session = state.view?.sessionId
    if (personal && !canReply()) return report(t('Личный ответ сейчас недоступен.'), true)
    let message = text
    if (personal && !/^\/gm\s/i.test(trimmed)) {
      if (/^[\p{Cf}\s]*[\/\\／∕⁄]/u.test(trimmed)) {
        report(t('Для личного ответа напишите только текст. Чтобы бросить кубики, вернитесь в общий чат.'), true)
        return draft.focus()
      }
      message = '/gm ' + trimmed
    }
    replyGM.disabled = send.disabled = true
    try {
      await api.sendChat(message, session)
      if (session !== state.view?.sessionId || disposed || recipient !== personal) return
      if (draft.value === text) draft.value = ''
      if (!chat.hidden && !modal.active() && !panelOpen()) draft.focus()
    } catch (error) {
      if (session === state.view?.sessionId) report(error.message, true)
    } finally { replyGM.disabled = send.disabled = false }
  })

  function report(message, error = false) {
    if (disposed || !message) return
    clearTimeout(dismiss)
    toast.classList.toggle('rn-error', error)
    toast.hidden = false
    toast.replaceChildren(span('', String(message)), button('', 'close', () => { toast.hidden = true }, 'rn-flat', t('Закрыть сообщение')))
    dismiss = setTimeout(() => { toast.hidden = true }, error ? 8500 : 5500)
  }

  async function perform(method) {
    try {
      const before = state.view
      const result = await api[method]()
      if (!result || disposed) return
      if (method === 'saveGame') {
        if (state.view?.sessionId === before.sessionId) {
          const turn = turnText(before)
          saved = result.needsProject ? null : { revision: before.revision, path: result.path, turn }
          renderFooter()
          const written = api.web ? t('Передано для скачивания · {path}', { path: result.path })
            : t('Сохранено · ') + turn + ' · ' + result.path
          report([saveNotice(result), written].filter(Boolean).join(' '), !!result.needsProject)
        }
      } else if (result.connection) {
        update(result)
        if (method === 'loadGame') report(t('Партия восстановлена · ') + turnText(state.view))
      }
    } catch (error) {
      report(method === 'reconnect' ? connectionState({ connection: 'disconnected' })[2] : error.message, true)
    }
  }

  function finishCommand() {
    board.settle()
    busy = null
    game.removeAttribute('aria-busy')
    syncHandover()
  }

  // Drawing shares the authenticated table. It must not lock movement,
  // dismiss a turn report or cancel an action in another player's hand.
  async function sketch(command) {
    const view = state.view
    if (!view?.map || disposed) return { ok: false, message: t('Карта недоступна.') }
    try {
      const { ok, message } = await api.dispatch({ ...command, sessionId: view.sessionId,
        revision: view.revision, requestId: crypto.randomUUID() })
      if (disposed || state.view?.sessionId !== view.sessionId) return { ok: true }
      return { ok, message }
    } catch (error) { return { ok: false, message: error.message } }
  }

  async function dispatch(cmd, path) {
    if (!state.view) return
    if (state.intermission && !['delegate', 'requestControl', 'declineControl', 'pool', 'paper', 'sketch'].includes(cmd.kind)) {
      const message = t('Идёт перерыв. Дождитесь продолжения игры.')
      report(message)
      return { ok: false, code: 'INTERMISSION', message }
    }
    if (busy) return report(t('Дождитесь ответа на предыдущее действие.'))
    if (cmd.kind === 'endTurn' || cmd.kind === 'endTeam') lastEnd = performance.now()
    const { sessionId, revision } = state.view
    turns.dismiss()
    const travel = (cmd.kind === 'action' || cmd.kind === 'route') && travelAction(state.view, cmd.actor, cmd.action)
    const pending = busy = { cmd, path, travel }
    game.setAttribute('aria-busy', 'true')
    syncHandover()
    try {
      if (travel) {
        toast.hidden = true
        board.predict(cmd, path)
        inspect(board.inspected())
      }
      const result = await api.dispatch({ sessionId, revision, requestId: crypto.randomUUID(), ...cmd })
      if (busy !== pending || disposed) return
      if (result.view && result.view.revision > state.view.revision) {
        const frame = sequence
        const latest = await api.status()
        // A pushed status wins a tie (it can carry a newer approval), but
        // a push for the old turn must not hide a later world revision.
        if (busy === pending && (sequence === frame || latest?.view?.revision > state.view.revision)) update(latest)
      }
      if (busy !== pending || disposed) return
      if (!result.ok) {
        const message = cmd.expression != null ? numberNotice(result.message) : result.message
        report(travel ? refusal(result, true) : message || t('Команда отклонена.'), true)
      }
      else if (result.duplicate) report(t('Этот запрос уже выполнен.'))
      // Protect against double-clicking the handover button, but a successful
      // action by the next character already proves this is a new intent.
      else if (cmd.kind === 'action' || cmd.kind === 'route') lastEnd = -Infinity
      return result
    } catch (error) {
      if (busy === pending) report(travel ? t('Нет подтверждения движения. Проверьте связь и журнал.') : error.message, true)
    } finally {
      if (busy === pending) {
        finishCommand()
        if (travel && !disposed) inspect(board.inspected())
      }
    }
  }

  function turnText(view) {
    const { mode, current, round } = view.turns
    if (mode === 'free') return view.mode ? t('Без очереди') : t('Свободный режим')
    if (!current) return view.role === 'gm' ? t('Очередь пуста') : t('Ждём окончания хода')
    return t('Раунд ') + round + ' · ' + (view.entities[current]?.label ?? t('Ожидание хода'))
  }

  function landing() {
    const interrupted = state.connection === 'disconnected'
    const card = box('rn-welcome-card', icon(interrupted ? 'group' : 'compass', 64),
      el('h1', '', interrupted ? t('Связь потеряна') : 'NP Runner'),
      note(interrupted ? connectionState(state)[2] : state.message ? t(state.message) : (api.web ? t('Откройте кампанию или войдите в комнату на этом компьютере.')
        : t('Откройте кампанию для игры за одним столом или войдите к ведущему по сети.'))))
    if (interrupted) {
      const retry = tool('reconnect', t('Вернуться в комнату'), 'load', async () => {
        if (retry.disabled) return
        retry.disabled = true
        const title = card.querySelector('h1')
        title.textContent = tableInfo.connection('retry')[1]
        await perform('reconnect')
        if (card.isConnected) {
          title.textContent = tableInfo.connection('lost')[1]
          retry.disabled = false
        }
      }, 'rn-primary')
      card.append(retry,
        tool('leave', t('Выйти'), 'back', () => perform('leave')))
    } else {
      card.append(tool('open', t('Открыть кампанию'), 'open', () => perform('openGame'), 'rn-primary'),
        tool('showJoin', t('Войти в комнату'), 'group', modal.showJoin),
        tool('library', t('Библиотека'), 'book', () => perform('library'), 'rn-flat'))
    }
    welcome.replaceChildren(card)
  }

  function renderMenu() {
    const gm = state.view.role === 'gm'
    const requests = state.requests?.length ?? 0
    const title = requests ? t('Запросы · ') + requests : state.connection === 'local' ? t('Комната') : t('В сети · ') + state.members.filter(m => m.online).length
    const key = [gm, title, unread, state.connection, !!state.excursion, !!state.paper, !!state.extras?.workshop].join('/')
    if (menuKey === key) return modal.roomBadge(top.querySelector('[data-runner=room]'), title)
    menuKey = key
    const focus = top.contains(document.activeElement) && document.activeElement.dataset.runner
    top.replaceChildren(
      tool('library', '', 'back', () => perform('library'), 'rn-flat', t('В библиотеку')),
      ...(ownsTable() ? [tool('open', t('Открыть кампанию'), 'open', () => perform('openGame')),
        tool('save', t('Сохранить партию'), 'save', () => perform('saveGame'), '', t('Сохранить партию (Ctrl + S)')),
        tool('load', t('Загрузить сохранение'), 'load', () => perform('loadGame'))] : []),
      tool('search', '', 'search', findAtTable, 'rn-flat', t('Поиск за столом') + ' (Ctrl + K)'),
      tool('objects', t('Объекты'), 'chest', modal.objects, '', withKey(t('Все объекты'), 'objects')),
      tool('journal', t('Журнал'), 'book', journal.toggle, '', withKey(t('Журнал партии'), 'journal')),
      ...(gm ? [state.excursion
        ? tool('tools', t('Вылазка'), 'compass', modal.tools, 'rn-primary', t('Ведущий · подсказки и возврат к кампании'))
        : tool('tools', t('Ведущий'), 'crown', modal.tools)] : []),
      ...(gm && state.extras?.workshop ? [tool('workshop', t('Мастерская'), 'hammer', studio),
        tool('import', t('Импорт'), 'import', () => files.open())] : []),
      ...(state.paper ? [tool('paper', t('Листочек'), 'edit', () => { suspendInput(); paper.open() })] : []),
      tool('chat', unread ? t('Чат · ') + unread : t('Чат'), 'chat', toggleChat, 'rn-push', t('Чат (Ctrl + Enter)')),
      tool('players', t('Игроки'), 'group', modal.players),
      tableInfo.trigger,
      tool('room', title, 'link', modal.room, state.connection === 'local' ? '' : 'rn-network'),
      arrange.button,
      tool('bindings', '', 'keys', modal.keys, 'rn-flat', withKey(t('Настроить клавиши'), 'bindings')),
      tool('help', '', 'help', modal.help, 'rn-flat', t('Справка (F1)')))
    journal.sync()
    fitMenu()
    modal.roomBadge(top.querySelector('[data-runner=room]'), title)
    top.querySelector('[data-runner="chat"]').setAttribute('aria-expanded', String(!chat.hidden))
    if (focus) top.querySelector('[data-runner="' + focus + '"]')?.focus({ preventScroll: true })
  }

  // Осмотр чужой фигуры не меняет того, кто выполняет действие.
  function acting(view = state.view) {
    if (!view) return
    const e = view.entities[selected]
    if (view.role === 'gm') return e
    const current = view.entities[view.turns.current]
    if (view.turns.mode === 'turns' && current?.controlled) return current
    if (e?.controlled) return e
    const prior = view.entities[lastControlled]
    if (view.turns.mode === 'free' && prior?.controlled) return prior
    return Object.values(view.entities).find(item => item.controlled)
  }

  function inspecting(view, actor) {
    return !!selected && view.role === 'player' && view.turns.mode === 'free' && actor && selected !== actor.id
  }

  function waiting(view, actor) {
    if (state.intermission) return t('Общая пауза')
    if (state.practiceResult) return state.practiceResult.text
    if (view.paused) return intervention(view) ? '' : t('Пауза у ведущего')
    if (!actor && Object.values(view.entities).some(e => e.assigned)) return t('Ваш персонаж вне текущего состава')
    if (view.role === 'player' && !actor) return t('Ждём назначения персонажа')
    if (view.turns.mode === 'free' || view.turns.current === actor?.id) return ''
    const current = view.entities[view.turns.current]
    return current ? t('Сейчас ходит ') + current.label : t('Ждём окончания хода')
  }

  function explainWait(view, actor) {
    const reason = waiting(view, actor)
    if (!reason) return ''
    if (state.intermission) return t('Общая пауза. Можно общаться в чате.')
    if (view.paused) return reason + t('. Можно открыть чат или лист.')
    if (actor || Object.values(view.entities).some(e => e.assigned)) return reason + '.'
    if (state.requested) return t('Запрос отправлен. Дождитесь решения ведущего.')
    return reason + (state.pool?.length ? t('. Попросите героя в комнате.') : t('. Ведущий выдаст управление в комнате.'))
  }

  function renderToolbar() {
    const { view } = state
    const actor = acting(), player = view.role === 'player'
    toolbar.dataset.flow = view.turns.mode
    const canSwitch = (!player && typeof view.paused === 'boolean') || (view.modes?.length && (!player || actor))
    const mode = modeLabel(view.mode) ?? (view.turns.mode === 'free' ? t('Путешествие') : t('Бой'))
    const tag = canSwitch ? tool('mode', mode, 'compass', modal.modes, 'rn-mode', t('Сменить режим · ') + mode)
      : span('rn-mode rn-line', icon('compass', 18), mode)
    tag.dataset.mode = view.mode?.id ?? view.turns.mode
    const finished = state.practiceResult
    const away = !finished && player && !view.paused && actor && view.turns.mode === 'turns' && !view.entities[view.turns.current]?.controlled
    toolbar.classList.toggle('rn-other-turn', !!away)
    const whose = state.intermission ? t('Общая пауза') : finished ? '' : view.paused ? t('Пауза') : !player ? '' : away ? t('Чужой ход') : !actor ? Object.values(view.entities).some(e => e.assigned) ? t('Вне состава') : t('Ждём назначения')
      : inspecting(view, actor) ? t('Осмотр · ') + view.entities[selected]?.label
      : view.turns.mode === 'turns' && view.turns.current === actor.id ? t('Ваш ход') : t('Вы · ') + actor.label
    const clock = timer.control(view)
    const goal = view.description && tool('goal', t('Цель игры'), 'aim', modal.help, 'rn-flat rn-goal', t('Открыть описание партии'))
    toolbar.replaceChildren(tag, span('rn-turn-name', finished ? t('Тренировка завершена') : turnText(view)),
      ...(whose ? [span('rn-good rn-whose', whose)] : []), clock,
      ...(goal ? [goal] : []),
      ...(view.map ? [tool('zoomOut', '', 'minus', () => board.scale(0.8), 'rn-flat', withKey(t('Уменьшить'), 'zoomOut')),
        tool('zoomFit', '', 'fit', () => board.scale(0), 'rn-flat', t('Исходный масштаб и центр')),
        tool('zoomIn', '', 'plus', () => board.scale(1.25), 'rn-flat', withKey(t('Увеличить'), 'zoomIn'))] : []))
    const tiles = view.map?.tiles
    const size = tiles ? tiles[0].length + ' × ' + tiles.length : ''
    const currentBoard = view.map?.board
    if (currentBoard) {
      mapSize.dataset.board = currentBoard.id
      mapSize.dataset.npHint = currentBoard.label + ' · ' + size
      mapSize.replaceChildren(span('rn-board-name', currentBoard.label), span('', size))
    } else {
      mapSize.removeAttribute('data-np-hint')
      delete mapSize.dataset.board
      mapSize.textContent = size
    }
    markTool.hidden = player || !tiles
    labelTool.hidden = !tiles
    markTool.setAttribute('aria-pressed', String(marking))
    centerMap.hidden = !tiles || !(actor?.position ?? view.entities[selected]?.position)
    for (const [b, label, id] of [[centerMap, t('К персонажу'), 'center'], [overview, t('Мини-карта'), 'minimap']]) {
      b.dataset.npHint = withKey(label, id)
      b.setAttribute('aria-label', b.dataset.npHint)
    }
    inspect(board.inspected())
  }

  function applyLabels(mode, redraw) {
    mapLabels.set(mapProfile, mode)
    board.labels(mode, redraw)
    labelTool.dataset.labels = mode
    labelTool.dataset.npHint = t('Подписи на клетках · ') + labelModes.find(([id]) => id === mode)[1]
    labelTool.setAttribute('aria-label', labelTool.dataset.npHint)
  }

  function openLabels() {
    if (!state.view?.map || modal.active()) return
    suspendInput()
    context.close()
    hidePeek()
    description.dismiss()
    const profile = mapProfile
    modal.cellLabels(mapLabels.get(profile), mode => {
      if (profile !== mapProfile || !state.view?.map) return
      if (mode !== 'off') layers.reveal('labels')
      applyLabels(mode, true)
      if (!writeLabelMode(profile, mode)) report(t('Настройка действует до закрытия окна. Сохранить её на устройстве не удалось.'))
    })
  }

  function mapControls(large, visible) {
    if (overview.hidden !== !large) overview.hidden = !large
    const pressed = String(!!visible)
    if (overview.getAttribute('aria-pressed') !== pressed) overview.setAttribute('aria-pressed', pressed)
  }

  function toggleOverview() {
    if (!board.toggleOverview()) report(t('Карта уже помещается целиком.'))
  }

  function returnToActor() {
    const actor = acting() ?? state.view?.entities[selected]
    if (!actor) return
    if (actor.id !== selected) {
      cancel()
      choose(actor.id)
    }
    board.focus(actor.position, true)
  }

  function saveBindings(next) {
    const role = state.view.role
    keys = next
    const profile = profileName(state)
    profiles.set(profileKey(role, profile), keys)
    const saved = writeKeys(role, keys, undefined, profile)
    mapOnly.update(state, shortcut('focusMode'))
    menuKey = null
    renderMenu()
    renderToolbar()
    renderSheet()
    renderFooter()
    report(saved ? t('Клавиши сохранены на этом устройстве.') : t('Хранилище недоступно. Клавиши действуют до закрытия приложения.'), !saved)
  }

  function refreshHints() {
    if (repainting) return
    inspect(board.inspected())
    const summary = order.hasAttribute('data-aimed') && picker.summary()
    if (summary && (confirmTarget.disabled === summary.ready ||
        confirmTarget.querySelector('.rn-caption').textContent !== summary.label || orderLabel.textContent !== summary.text ||
        (!summary.ready && confirmTarget.dataset.npHint !== (summary.reason || summary.text)))) {
      actionButton(confirmTarget, summary.ready ? '' : summary.reason || summary.text)
      if (summary.ready) confirmTarget.dataset.npHint = t('Подтвердить (Enter)')
      confirmTarget.querySelector('.rn-caption').textContent = summary.label
      confirmTarget.setAttribute('aria-label', summary.label)
      orderLabel.textContent = orderLabel.dataset.npHint = summary.text
    }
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
    if (busy?.travel) {
      text = (busy.cmd.kind === 'route' ? t('Маршрут') : t('Шаг')) + t(' · ждём подтверждения ведущего')
    } else if (checkingStep) {
      text = checkingStep.kind === 'route' ? t('Проверяем прямой путь…') : t('Проверяем шаг…')
    } else if (target?.x != null) {
      const name = target.label ?? target.entity?.label ?? t('Клетка')
      text = '(' + target.x + ', ' + target.y + ')  ·  ' + name + (hint?.text ? '  ·  ' + hint.text : '')
      if (marking) text = t('Отметка · ') + text
      else if (placing || gesture === 'place') text = t('Расстановка · ') + text
    } else if (marking) text = t('Выберите клетку мышью или стрелками и Enter. Esc для отмены.')
    else if (placing) text = t('Расстановка · выберите фигуру и свободную клетку. Esc для выхода.')
    else if (picker.area()?.choice) {
      const {x,y} = picker.area().choice
      text = selectedAction.label + t(' · центр (') + x + ', ' + y + t(') · Esc для отмены')
    } else if (selectedAction) text = selectedAction.label + '  ·  ' +
      (selectedAction.input?.kind === 'cell' ? t('Выберите клетку') : selectedAction.input?.kind === 'entity' ? t('Выберите цель') :
        picker.choosingGroup() ? picker.groupPrompt() : t('Проверьте параметры')) + t('  ·  Esc для отмены')
    else if (intervention(view)) text = t('Пауза · выберите любую фигуру и действуйте за неё по правилам.')
    else if (view.paused) text = t('Пауза. Игроки могут осматривать карту и общаться в чате.')
    else if (view.role === 'player' && !acting()) text = state.requested ? t('Запрос отправлен ведущему.')
      : Object.values(view.entities).some(e => e.assigned) ? t('Персонаж назначен, но сейчас вне состава.') : t('Ведущий ещё не назначил вам персонажа.')
    else if (view.role === 'player' && waiting(view, acting())) text = waiting(view, acting()) + t('. Можно осмотреть карту и листы.')
    else if (inspecting(view, acting())) text = t('Осмотр. Для движения выберите своего персонажа или нажмите «К персонажу».')
    else if (isHex(view.map) && dragAction(acting())) {
      const diagonals = hexKeyHint(keys)
      text = t('Шаг · стрелки') + (diagonals ? '  ' + diagonals : '') +
        (view.turns.mode === 'turns' ? t('  ·  Enter подтвердить') : t('  ·  Маршрут перетаскиванием'))
    }
    else if (view.turns.mode === 'turns' && dragAction(view.entities[selected]))
      text = t('Выберите шаг стрелкой или перетащите фишку. Enter подтверждает, Esc отменяет.')
    else if (dragAction(acting()) && acting().id === selected) {
      const row = ['west','north','south','east'].map(id => keyLabel(keys[id], true)).filter(Boolean).join(' ')
      text = t('Шаг · щелчок') + (row ? t(' или ') + row : '') + t('. Маршрут · перетащите фигуру.')
    }
    else if (view.map && state.extras?.workshop) text = t('ЛКМ · выбрать   ПКМ · добавить или отметить')
    else text = view.map ? t('ЛКМ · лист персонажа    ПКМ · действия по цели') : t('Выберите объект сцены. ПКМ · действия по цели')
    if (mapLabel.textContent !== text) {
      mapLabel.dataset.npHint = text
      mapLabel.textContent = text
    }
  }

  function cancel() {
    gesture = null
    board.cancelPiece()
    selectedAction = null
    order.hidden = true
    delete order.dataset.aimed
    orderLabel.textContent = orderLabel.dataset.npHint = ''
    picker.clear()
    syncHandover()
    actions.hidden = false
    tabs.finish()
    for (const b of quick.querySelectorAll('[data-action]')) b.setAttribute('aria-pressed', 'false')
    refreshHints()
  }

  function showControls() {
    description.dismiss()
  }

  function openContext(target, anchor, event) {
    if (palette.active) return palette.cancel()
    if (ink.active()) return ink.cancel()
    if (!state.view || busy || gesture || modal.active() || panelOpen()) return
    if (marking && target.x != null) return openMark(target)
    stopSteps()
    turns.dismiss()
    showControls()
    hidePeek()
    const { view } = state
    const actor = acting(view)
    const blocked = waiting(view, actor) || (!canAct(view, actor) && t('Выберите своего персонажа.'))
    const existing = !blocked && picker.choosingGroup() && {
      name: selectedAction.name,
      matches: entity => !!picker.hint({ entity }),
      label: entity => picker.hint({ entity }).text + ' · ' + selectedAction.label,
      use(entity) {
        tabs.select('actions')
        picker.pick({ entity })
        if (!order.hidden) order.focus({ preventScroll: true })
      },
    }
    const manage = view.role === 'gm' && !picker.active()
    const liveMenu = () => !disposed && !busy && !gesture && !modal.active() && !panelOpen() &&
      state.view?.sessionId === view.sessionId && state.view?.role === 'gm' && state.view.revision === view.revision
    context.show({
      view, actor, target, anchor, event, existing,
      visibility: manage && (command => {
        if (!liveMenu()) return report(t('Партия изменилась. Проверьте выбор заново.'), true)
        return dispatch(command)
      }),
      edit: manage && state.extras?.workshop && (entity => {
        if (!liveMenu() || !state.extras?.workshop) return
        pointer()
        suspendInput()
        return workshop.open({ id: entity.id })
      }),
      blocked: view.role === 'gm' && !actor ? '' : blocked,
      importFile: state.extras?.workshop && view.role === 'gm' && !picker.active()
        ? () => files.open(undefined, target.x != null ? target : undefined) : null,
      creation: state.extras?.workshop && view.role === 'gm' && target.x != null && !picker.active()
        ? { create: createAt, catalog: workshop.list, favorites: palette.favorites } : null,
      choose(entity) {
        if (state.view?.sessionId !== view.sessionId || state.view?.role !== view.role) return
        if (picker.active()) cancel()
        choose(entity.id, false)
        modal.sheet(state.view.entities[entity.id])
      },
      ping: signals.can(target) && (() => {
        if (state.view?.sessionId === view.sessionId && state.view?.map?.board?.id === view.map?.board?.id)
          return signals.send(target)
      }),
      note: notes.can(target) && { label: notes.has(target) ? t('Моя заметка') : t('Добавить заметку'),
        open: () => notes.edit(target) },
      mark: canMark() && target.x != null && (view.role === 'gm' || target.mark) ? () => openMark(target) : null,
      use(offer, point) {
        const live = acting()
        if (busy || !live || live.id !== actor.id || state.view.sessionId !== view.sessionId ||
            state.view.revision !== view.revision || waiting(state.view, live) || !canAct(state.view, live) ||
            !live.actions.some(a => JSON.stringify(a) === JSON.stringify(offer.action))) return
        if (picker.active()) cancel()
        if (inspecting(view, actor)) choose(actor.id, false)
        start(offer.action, { aim: { ...offer, point } })
      },
    })
  }

  function start(action, { keyboard = false, dragging = false, aim } = {}) {
    palette.cancel()
    ink.cancel()
    const { view } = state
    const entity = acting()
    action = entity?.actions.find(a => a.name === action.name)
    if (!action || busy || inspecting(view, entity)) return
    if (selectedAction?.name === action.name) return cancel()
    const block = explainWait(view, entity) || access.reason(entity, action)
    if (block) return report(block)
    showControls()
    if (placing) setPlacement(false)
    if (marking) setMarking(false)
    if (selected !== entity.id) choose(entity.id)
    hidePeek()
    if (!dragging && !action.input?.movement) mapOnly.toggle(false)
    selectedAction = action
    tabs.begin()
    actions.hidden = true
    for (const b of quick.querySelectorAll('[data-action]')) b.setAttribute('aria-pressed', String(b.dataset.action === action.name))
    picker.begin(view, entity, action, { focusInput: !dragging && !aim, prefill: aim?.pick ? undefined : aim?.args })
    syncHandover()
    if (aim) {
      order.hidden = false
      order.dataset.aimed = action.name
      orderLabel.textContent = action.label + t(' · Проверка…')
      confirmTarget.disabled = true
      if (aim.pick) picker.pick(aim.point)
      refreshHints()
      order.focus({ preventScroll: true })
    }
    if (keyboard && action.input && view.map && !pickerPanel.querySelector('input,select,textarea')) board.focus()
    inspect(board.inspected())
  }

  function dragAction(entity) {
    const { view } = state
    if (!canAct(view, entity) || waiting(view, entity)) return
    const moves = entity.actions.filter(a => a.input?.kind === 'cell' && a.input.movement === true)
    if (selectedAction) return selected === entity.id ? moves.find(a => a.name === selectedAction.name) : null
    const quick = moves.filter(a => !a.panelOnly)
    if (quick.length === 1) return quick[0]
  }

  function canMark() {
    return !!state.view?.map && !busy && !gesture && !picker.active() && !placing && !modal.active() && !panelOpen()
  }

  function setMarking(value, keyboard = false) {
    if (value) {
      palette.cancel()
      ink.cancel()
      if (state.view?.role !== 'gm' || !state.view.map || busy) return
      if (gesture || picker.active() || placing)
        return report(t('Для отметки завершите текущее действие или отмените его клавишей Esc.'))
      layers.reveal('labels')
      stopSteps()
      hidePeek()
    }
    marking = value
    syncHandover()
    game.classList.toggle('rn-marking', value)
    markTool.setAttribute('aria-pressed', String(value))
    markTool.dataset.npHint = value ? t('Отменить выбор клетки (Esc)') : t('Отметить клетку · также правой кнопкой мыши')
    markTool.setAttribute('aria-label', markTool.dataset.npHint)
    if (value && keyboard) board.focusCursor()
    inspect(board.inspected())
  }

  function openMark(target) {
    if (!canMark() || target?.x == null || (state.view.role !== 'gm' && !target.mark)) return
    stopSteps()
    hidePeek()
    if (marking) setMarking(false)
    modal.mark(target)
  }

  function setPlacement(value) {
    if (value) {
      palette.cancel()
      ink.cancel()
    }
    if (state.view?.role !== 'gm' || !state.view.map || busy) return
    if (marking) setMarking(false)
    cancel()
    hidePeek()
    placing = value
    game.classList.toggle('rn-placing', value)
    renderScene()
    if (value) report(t('Расстановка включена. Перенесите фигуру или укажите клетку для выбранной. Esc для выхода.'))
  }

  function place(entity, target) {
    if (state.view?.role !== 'gm' || !entity?.position || busy) return
    if (target.entity?.id === entity.id) return
    if (target.entity || !target.cost) return report(target.entity ? t('Клетка занята. Выберите свободную.') : t('Сюда нельзя поставить фигуру.'), true)
    return dispatch({ kind: 'place', actor: entity.id, x: target.x, y: target.y })
  }

  function dragKind(entity, shift) {
    if (marking) return
    if (state.view?.role === 'gm' && (placing || (shift && !picker.active()))) return 'place'
    if (dragAction(entity)) return 'walk'
    if (state.view?.role === 'gm' && state.view.turns.mode === 'free' && !picker.active() &&
        entity.position && !entity.actions.some(a => a.input?.movement)) return 'place'
  }

  function beginDrag(entity, kind) {
    if (busy || modal.active() || panelOpen() || kind !== dragKind(entity, kind === 'place')) return false
    const action = kind === 'walk' && dragAction(entity)
    showControls()
    hidePeek()
    if (entity.id !== selected) {
      selected = entity.id
      renderScene()
      renderToolbar()
    }
    if (action && !selectedAction) start(action, { dragging: true })
    if (action && !picker.active()) return false
    gesture = kind
    return true
  }

  function preview(target, kind) {
    if (kind === 'walk') picker.pick(target, true)
    inspect(target)
  }

  function drop(target, kind) {
    if (gesture !== kind) return
    gesture = null
    if (kind === 'place') place(state.view.entities[selected], target)
    else selectStep(target)
    inspect(target)
  }

  // Удержание не запускает действие в бою. Фокус на выбранной клетке
  // позволяет подтвердить проверенную цену одним отдельным нажатием Enter.
  function selectStep(target) {
    picker.pick(target)
    const field = pickerPanel.querySelector('input,select,textarea')
    if (field) field.focus()
    else if (picker.active()) board.focus(target)
  }

  function pick(target, event) {
    if (busy || ink.active() || palette.active || (event?.detail > 1 && !picker.active())) return
    if (event?.altKey && target.x != null) {
      if (event.detail <= 1 && !event.ctrlKey && !event.shiftKey && !event.metaKey) return signals.send(target)
      return
    }
    if (marking) return openMark(target)
    showControls()
    const pickActor = selectedAction?.input?.kind === 'entity' || picker.choosingGroup()
    if (target.stack && (!picker.active() || pickActor)) return modal.stack(target, selected, pickActor)
    if (target.entity && state.view.turns.mode === 'free' && selectedAction?.input?.movement &&
        !canShare(state.view, selected, selectedAction, target))
      return choose(target.entity.id, false)
    if (picker.active()) {
      picker.pick(target, false, false, event)
      if (!order.hidden) order.focus({ preventScroll: true })
      return
    }
    if (target.entity) return choose(target.entity.id, false)
    const entity = acting()
    if (placing && state.view.role === 'gm') {
      if (!entity?.position) return report(t('Сначала выберите фигуру на карте.'))
      return place(entity, target)
    }
    const block = explainWait(state.view, entity)
    if (block) return report(block)
    if (inspecting(state.view, entity)) return report(t('Для движения выберите своего персонажа на карте или в отряде.'))
    if (target.cost == null) return report(t('Клетка ещё не разведана.'))
    const moves = quickActions(entity).filter(a => a.input?.movement === true)
    if (moves.length === 1) {
      const auto = entity.id === selected && canAct(state.view, entity) && state.view.turns.mode === 'free' &&
        target.light === 2 && entity.position &&
        distance(state.view.map, entity.position, target) === 1
      start(moves[0])
      picker.pick(target, false, auto, event)
    } else if (entity?.actions.some(a => a.input?.kind === 'cell')) report(t('Сначала выберите действие.'))
    else inspect(target)
  }

  function choose(id, locate = true) {
    palette.cancel()
    ink.cancel()
    const e = state.view?.entities[id]
    if (!e) return
    showControls()
    if (picker.active() && (selectedAction?.input?.kind === 'entity' || picker.choosingGroup())) return picker.pick({ entity: e })
    if (picker.active() && selectedAction?.input?.kind === 'cell' && !selectedAction.input.movement && e.position) {
      const { x, y } = e.position
      return picker.pick({ x, y, entity: e, cost: state.view.map.tiles[y][x] })
    }
    if (e.anonymous) return report(t('Карточка недоступна.'))
    selected = id
    cancel()
    tabs.select('sheet')
    renderScene()
    renderToolbar()
    if (locate && e.position) board.focus(e.position, true)
  }

  function renderSheet() {
    const { view } = state, e = view.entities[selected]
    const actor = acting(), block = waiting(view, actor)
    const same = sheet.dataset.actorId === selected
    const detailsScroll = same ? tabs.pages.sheet.scrollTop : 0
    const quickScroll = quick.scrollTop, quickLeft = quick.scrollLeft
    description.begin()
    sheet.dataset.actorId = selected
    sheet.replaceChildren()
    quick.replaceChildren()
    actions.replaceChildren()
    if (!e) {
      description.hide()
      if (selected === '' && Object.values(view.entities).some(item => !item.anonymous)) {
        sheet.append(note(t('Выберите фигуру на карте или в списке.')))
        quick.append(tool('catalog', t('Все объекты'), 'chest', modal.objects))
        return
      }
      sheet.append(note(view.role === 'player' && view.map?.fog
        ? t('Карта откроется после назначения персонажа ведущим.') : t('Нет доступных объектов.')))
      if (view.role === 'player') actions.append(tool('openRoom', t('Открыть комнату'), 'group', modal.room))
      return
    }
    const show = tool('sheet', '', 'list', () => modal.sheet(e), 'rn-flat rn-push', t('Открыть полный лист'))
    const title = box('rn-line rn-profile', portrait(state, e),
      box('rn-identity', span('rn-type', e.type,
        e.position && (' · ' + e.position.x + ', ' + e.position.y), e.hidden && t(' · скрыто')), nameTag(el('h2', '', e.label), e)), show)
    sheet.append(title)
    if (e.description) sheet.append(el('p', 'rn-bio', e.description))
    const bars = resources(e)
    const represented = new Set(bars.flatMap(([k, m]) => [k, m.maxField]))
    for (const [i, stat] of bars.entries()) sheet.append(meter(e, stat, i))
    const panels = sheetTabs({ actor: e, status: state, api, access, dispatch, start, report, blocked: block })
    if (panels) sheet.append(panels)
    const details = box('rn-details')
    for (const [field, value] of Object.entries(e.fields)) {
      if (represented.has(field) || e.fieldInfo[field].compact === false) continue
      const label = e.fieldInfo[field].label
      const text = Array.isArray(value) && value.length > 30 ? t('Значений · ') + value.length : readable(view, value)
      const row = box('rn-detail', span('', label), span('', text || '—'))
      if (e.fieldInfo[field].type === 'String' && text.length > 10) row.classList.add('rn-summary')
      row.dataset.npHint = label + ' · ' + text
      details.append(row)
    }
    for (const [key, s] of Object.entries(e.statuses ?? {})) {
      details.append(box('rn-detail', span('', key), span('rn-good', s.remaining ?? t('Постоянно'))))
    }
    sheet.append(details)
    const link = view.assignments?.[e.id]
    const owner = state.members.find(m => m.id === link)?.name ?? (link?.startsWith('local:') ? link.slice(6) : null)
    if (link) {
      const ownerText = view.pending?.includes(e.id) ? t('подтвердите назначение') : owner ?? t('прежний игрок')
      title.querySelector('.rn-type').append(' · ' + ownerText)
    }
    const control = tool('details', view.role === 'gm' ? t('Лист и правка') : t('Полный лист'), view.role === 'gm' ? 'edit' : 'list',
      () => modal.sheet(e), 'rn-flat')
    if (e.rulings?.length) control.append(span('rn-muted', t(' · Записей ') + e.rulings.length))
    sheet.append(control)
    tabs.pages.sheet.scrollTop = detailsScroll || 0
    const offers = inspecting(view, actor) ? [] : quickActions(actor)
    if (actor) {
      actions.append(box('rn-line rn-profile', portrait(state, actor),
        box('rn-identity', span('rn-type', block ? t('Персонаж') : t('Действует')), el('h2', '', actor.label))))
      const meters = resources(actor)
      if (meters.length) actions.append(box('rn-action-pool', ...meters.map(([field, meta]) =>
        span('', meta.label + ' ', el('b', '', actor.fields[field] + ' / ' + actor.fields[meta.maxField])))))
    }
    if (view.role === 'player' && actor && actor.id !== selected) {
      const back = id => tool(id, t('К персонажу · ') + actor.label, 'back', () => choose(actor.id), 'rn-return')
      title.after(back('returnActor'))
      if (inspecting(view, actor)) actions.append(back('resumeActor'))
    }
    if (view.role === 'gm' && view.map) {
      const placeTool = tool('place', t('Ставить'), 'place', () => setPlacement(!placing), 'rn-place',
        withKey(t('Расстановка без затрат и очереди · также Shift + перетаскивание'), 'place'))
      placeTool.setAttribute('aria-pressed', String(placing))
      quick.append(placeTool)
      if (placing) actions.append(note(t('Расстановка без затрат и очереди. Нажмите на свободную клетку или перетащите любую фигуру.')))
      else if (block && e.position) actions.append(note(block + t('. Для расстановки перетащите с Shift.')))
    }
    if (intervention(view) && !placing) actions.append(note(t('Пауза · можно действовать за любую фигуру. Затраты сохраняются.')))
    if (offers.length) actions.append(search.panel(actor, offers))
    if (block && view.role === 'player') actions.append(note(explainWait(view, actor)))
    else if (offers.length) actions.append(head(t('Действия')))
    for (const [i, action] of offers.entries()) {
      const glyph = actionIcon(action, i)
      const source = view.entities[action.via?.source]?.label
      const direct = keys[actionKey(view, actor, action)], slot = keys['slot' + (i + 1)]
      const code = direct || slot
      const names = [direct, slot].filter(Boolean).map(key => keyLabel(key)).join(t(' или '))
      const shortcut = button('', '', () => start(action), 'rn-shortcut')
      shortcut.dataset.action = action.name
      shortcut.setAttribute('aria-pressed', String(action.name === selectedAction?.name))
      const caption = span('rn-short-label', action.label)
      if (/\S{10}/u.test(action.label)) caption.classList.add('rn-long-word')
      shortcut.append(icon(glyph, 26), caption)
      if (code) shortcut.append(el('kbd', '', keyLabel(code, true)))
      quick.append(shortcut)
      const b = button(action.label, glyph, () => start(action), 'rn-action', null)
      b.dataset.offer = action.name
      if (source) b.append(span('rn-via rn-push', source))
      else if (code) b.append(el('kbd', 'rn-push', keyLabel(code, true)))
      const info = description.bind({ actor, action, glyph, names, source, reason: block }, shortcut, b)
      actions.append(box('rn-offer-row', b, info, search.pin(actor, action)))
    }
    description.refresh()
    if (!offers.length && !block && !panels) {
      const text = view.role === 'player' && !e.controlled ? t('Объект доступен для просмотра.') : t('У объекта нет действий.')
      actions.append(note(text))
    }
    quick.append(tool('catalog', '', 'chest', modal.objects, 'rn-flat rn-last', withKey(t('Все объекты'), 'objects')))
    quick.scrollTop = quickScroll
    quick.scrollLeft = quickLeft
  }

  // Mouse and keyboard share the same turn controls. The current turn belongs
  // to the active hero even when Escape has cleared the inspected card.
  function syncHandover() {
    const wait = state.intermission ? t('Идёт перерыв. Дождитесь продолжения игры.')
      : busy ? t('Дождитесь ответа на предыдущее действие.')
      : picker.active() || placing || marking ? t('Завершите действие или отмените его клавишей Esc.') : ''
    for (const b of handover.querySelectorAll('[data-runner=endTurn],[data-runner=endTeam]')) {
      const reason = b.dataset.runner === 'endTeam' && !state.view?.turns.team?.canEnd
        ? t('Вы не можете пропускать ходы других игроков') : wait
      b.dataset.turnHint ??= b.dataset.npHint
      actionButton(b, reason)
      if (!reason) b.dataset.npHint = b.dataset.turnHint
    }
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
      }
      const owner = controller(state, id)
      const mine = player && (owner ? owner.id === state.me : e.assigned)
      const now = !state.practiceResult && view.turns.current === id
      b.dataset.npHint = e.label + (owner ? ' · ' + owner.name : '') + (mine ? t(' · ваш персонаж') : '') + (now ? t(' · текущий ход') : '')
      b.setAttribute('aria-label', b.dataset.npHint)
      b.classList.toggle('rn-mark', selected === id)
      b.classList.toggle('rn-turn', now)
      b.classList.toggle('rn-mine', mine)
      const stats = resources(e).slice(0, 2)
      const name = nameTag(box('rn-hero-title', e.label, e.hidden && icon('blind', 15)), e)
      const face = b.querySelector('.rn-portrait') ?? portrait(state, e)
      b.replaceChildren(face, box('rn-hero-body', name, ...stats.map((s, i) => meter(e, s, i)),
        !stats.length && span('rn-type', e.type)), ...(owner || mine ? [span('rn-you', (owner?.name ?? t('Вы')) + (owner?.away ? ' · ' + t('Отошёл') : ''))] : []))
      if (strip.children[i] !== b) strip.insertBefore(b, strip.children[i] ?? null)
    }
    for (const b of prior.values()) b.remove()
    previewCard.refresh()
    const current = view.entities[view.turns.current]
    if (!strip.isConnected) party.append(strip)
    handover.replaceChildren()
    const team = view.turns.team
    const controls = turnControls(view)
    if (team && !state.practiceResult) handover.append(span('rn-team-label', team.label))
    if (state.practiceResult) {
      const done = tool('result', state.practiceResult.text, 'flag', () => tabs.select('journal'), 'rn-result',
        state.practiceResult.text + t(' · Открыть журнал'))
      handover.append(done)
    } else if (view.paused && player) handover.append(span('rn-muted', t('Пауза у ведущего')))
    else if (view.turns.mode === 'turns' && current?.controlled) {
      const { last, label } = controls
      const end = tool('endTurn', label, last ? 'flag' : 'next', event => {
        if (event.detail > 1 || busy || performance.now() - lastEnd < 350) return
        dispatch({ kind: last ? 'endTeam' : 'endTurn', actor: current.id })
      }, 'rn-primary rn-end', withKey(controls.title, 'endTurn'))
      end.setAttribute('aria-label', label)
      end.dataset.turn = last ? 'team' : 'actor'
      handover.append(end)
      if (team && !last) {
        const label = controls.allLabel
        const all = tool('endTeam', label, 'flag', event => {
          if (busy || !team.canEnd || event.detail > 1 || performance.now() - lastEnd < 350) return
          modal.finishTeam(view)
        }, 'rn-end rn-end-team', withKey(controls.allTitle, 'endTeam'))
        all.setAttribute('aria-label', label)
        handover.append(all)
      }
      syncHandover()
    } else if (player && !actor) {
      const label = state.requested ? t('Запрос отправлен') : state.pool?.length ? t('Попросить героя')
        : Object.values(view.entities).some(e => e.assigned) ? t('Вне состава') : t('Ждём назначения')
      handover.append(tool('request', label, 'group', modal.room, 'rn-request', t('Открыть комнату и проверить назначение')))
    } else if (!ids.length && !player) {
      strip.append(note(view.map && state.extras?.workshop ? t('Чтобы добавить героя, щёлкните правой кнопкой по клетке.') : t('Выберите героя в списке объектов.')))
      if (state.extras?.workshop) handover.append(tool('addActor', t('Добавить'), 'plus', studio))
      handover.append(tool('objectsEmpty', t('Объекты'), 'chest', modal.objects))
    } else if (view.turns.mode === 'turns') {
      const notice = box('rn-waiting', icon('time', 20),
        box('', span('', controls.waiting), turns.name(view, current?.id, controls.unknown)))
      notice.setAttribute('role', 'status')
      handover.append(notice)
    }
    else handover.append(tool('objectsFree', t('Объекты'), 'chest', modal.objects))
    if (strip.nextSibling !== handover && !arrange.floating('turn')) party.append(handover)
    if (strip.dataset.selected !== selected) {
      strip.dataset.selected = selected
      strip.querySelector('.rn-mark')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    refreshHints()
  }

  function renderFooter() {
    const { view } = state
    const role = view.role === 'gm' ? t('Ведущий') : state.members.find(m => m.id === state.me)?.name ?? t('Игрок')
    const stamp = saved ? t('Сохранено · ') + saved.revision : state.connection === 'local' ? t('За столом') : t('В сети')
    footer.replaceChildren(icon(view.role === 'gm' ? 'crown' : 'group'), span('', role),
      span('rn-push', stamp + ' / ' + view.revision),
      tool('dice', t('Кубики'), 'dice', modal.dice, 'rn-flat rn-dice-tool', withKey(t('Бросить кубики'), 'dice')))
    footer.dataset.npHint = saved ? saved.path + ' · ' + saved.turn : t('Версия состояния · ') + view.revision
  }

  function renderScene(path) {
    if (state.view.entities[selected]?.controlled) lastControlled = selected
    const same = sheet.dataset.actorId === selected
    const scroll = tabs.pages.actions.scrollTop
    board.render(state, selected, path)
    renderSheet()
    renderParty()
    tabs.pages.actions.scrollTop = same ? scroll : 0
  }

  function showChat(slot, focus = true) {
    mapOnly.toggle(false)
    const bottom = chat.hidden || history.scrollHeight - history.clientHeight - history.scrollTop < 30
    unread = 0
    tabs.chatCount(0)
    chatWindow.attach(slot)
    chatWindow.show()
    if (bottom) history.scrollTop = history.scrollHeight
    renderMenu()
    top.querySelector('[data-runner="chat"]')?.setAttribute('aria-expanded', 'true')
    if (focus && (!slot || !side.querySelector('[role=tab]:focus-visible'))) draft.focus({ preventScroll: true })
  }
  function hideChat() {
    chatWindow.hide()
    top.querySelector('[data-runner="chat"]')?.setAttribute('aria-expanded', 'false')
  }
  function toggleChat() {
    if (chat.hidden) return showChat()
    const restoreFocus = chat.contains(document.activeElement)
    tabs.leave('chat')
    hideChat()
    if (restoreFocus) top.querySelector('[data-runner="chat"]')?.focus({ preventScroll: true })
  }

  function renderChat() {
    replyGM.hidden = !canReply()
    const bottom = history.scrollHeight - history.clientHeight - history.scrollTop < 30
    history.replaceChildren(...state.chat.map(entry => {
      const line = box('rn-message')
      if (entry.whisper) {
        line.dataset.whisper = 'true'
        const outgoing = entry.from === state.me
        const label = !outgoing ? t('Лично вам') : entry.whisper.id === state.gmId ? t('Лично → ведущему') : t('Лично → ') + entry.whisper.name
        const badge = box('rn-private', icon('blind', 15), label)
        if (!outgoing && canReply()) {
          const answer = button(t('Ответить'), '', () => changeRecipient(true), 'rn-flat rn-push', t('Лично ответить ведущему'))
          answer.dataset.replyGm = 'true'
          badge.append(answer)
        }
        line.append(badge)
      }
      const name = (entry.from === state.gmId && entry.name !== 'Ведущий' ? t('Ведущий · ') : '') + entry.name
      line.append(el('strong', '', name + '  '))
      if (entry.roll) {
        const { formula, values, bonus, total } = entry.roll
        line.dataset.roll = formula
        line.append(icon('dice', 16), el('strong', 'rn-total', formula + ' = ' + total),
          box('rn-values', t('Кости · ') + values.join(', ') + (bonus ? (bonus < 0 ? ' − ' : ' + ') + Math.abs(bonus) : '')))
      } else line.append(entry.text)
      line.dataset.npHint = new Date(entry.at).toLocaleTimeString('ru')
      return line
    }))
    if (!history.childElementCount) history.append(note(t('Здесь появятся сообщения.')))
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
    const replacement = view?.sessionId !== old.view?.sessionId || old.me !== next.me ||
      view?.role !== old.view?.role || old.gmId !== next.gmId || old.hostId !== next.hostId ||
      old.connectionId !== next.connectionId
    if (!replacement && view && view.revision < old.view.revision) return
    sequence++
    state = next
    if (replacement || next.intermission || old.view?.revision !== view?.revision) captionClick = null
    screen.toggleAttribute('data-can-rename', view?.role === 'gm' && !!next.extras?.workshop && !next.intermission)
    access.update(next)
    paper.update(next)
    vote.update()
    workshop.update(next)
    files.update(next)
    timer.observe(next)
    // Повторный ответ о пустой сессии не должен закрывать вход по ссылке.
    if (api.web && !view && state.connection === 'offline' &&
      old.connection === 'offline' && modal.active() === 'join') return
    const boardChanged = !replacement && view?.map?.board?.id !== old.view?.map?.board?.id
    const connection = old.connection !== state.connection
    // A player remaining in the same room can review their own unsent
    // whisper. Never put it in the public field or retry it automatically.
    const readdress = !connection && old.me === next.me && old.gmId && next.gmId &&
      old.gmId !== next.gmId && old.view?.role === 'player' && view?.role === 'player'
    const personalDraft = readdress && (personal ? draft.value :
      /^\/gm\s/i.test(draft.value.trim()) ? draft.value : spareDraft)
    const breakChanged = !!old.intermission !== !!state.intermission
    const change = replacement || boardChanged || connection || breakChanged || view?.revision !== old.view?.revision
    palette.update()
    if (change || !view || view.role !== old.view?.role) {
      strokes.update()
      context.close()
    }
    if (replacement || !view || connection) finishCommand()
    if (marking && (replacement || boardChanged || !view?.map || view.role !== 'gm' || old.connection !== state.connection)) setMarking(false)
    if (boardChanged) {
      stopDirection()
      board.cancelDrag()
      placing = false
      game.classList.remove('rn-placing')
      hidePeek()
    }
    const roster = JSON.stringify([old.members, old.pool, old.requested, old.requests, old.notice, old.extras?.controllers]) !==
      JSON.stringify([state.members, state.pool, state.requested, state.requests, state.notice, state.extras?.controllers])
    if (replacement || connection || !view) {
      modal.resetHub()
      ink.cancel()
      arrange.close()
      stopDirection()
      placing = false
      game.classList.remove('rn-placing')
      modal.close()
      hidePeek()
      chatWindow.hide()
      description.hide()
      tabs.reset()
      journal.reset()
      turns.reset()
      toast.hidden = true
      toast.replaceChildren()
      menuKey = null
      changeRecipient(false, true)
      unread = 0
      if (replacement) {
        modal.forgetChecks()
        saved = lastRecovery = lastControlled = null
        lastEnd = -Infinity
        party.querySelector('.rn-strip')?.remove()
        handover.replaceChildren()
      }
    }
    welcome.hidden = !!view
    game.hidden = !view
    if (!view) {
      layers.update(null)
      cancel()
      selected = null
      screen.classList.remove('rn-player')
      delete sheet.dataset.actorId
      footer.removeAttribute('data-np-hint')
      mapLabel.textContent = mapLabel.dataset.npHint = mapSize.textContent = ''
      mapSize.removeAttribute('data-np-hint')
      delete mapSize.dataset.board
      arrange.clear()
      tableInfo.update(next, mapProfile)
      signals.update(next)
      notes.update(next, mapProfile)
      search.update()
      mapOnly.update(next, shortcut('focusMode'))
      ink.update(next)
      for (const section of [top, toolbar, sheet, actions, quick, handover, footer, history])
        section.replaceChildren()
      board.render({ view: { entities: {}, sessionId: '', map: null } }, null)
      landing()
      return
    }
    welcome.replaceChildren()
    const profile = profileName(state), key = profileKey(view.role, profile)
    layers.update(key, view)
    if (mapProfile !== key) {
      mapProfile = key
      applyLabels(mapLabels.get(key) ?? readLabelMode(key), false)
    }
    const profileChanged = windows.profile(key)
    if (profileChanged && !replacement && !connection) {
      context.close()
      tabs.reset()
      journal.reset()
      turns.reset()
      changeRecipient(false, true)
    }
    if (replacement || connection || profileChanged) arrange.profile(key)
    if (!profiles.has(key)) profiles.set(key, readKeys(view.role, undefined, profile))
    if (keys !== profiles.get(key)) {
      menuKey = null
      stopDirection()
      keys = profiles.get(key)
    }
    notes.update(next, mapProfile)
    mapOnly.update(next, shortcut('focusMode'))
    screen.classList.toggle('rn-player', view.role === 'player')
    if (change || state.practiceTurn?.failed) {
      const announced = turns.update(replacement || connection || profileChanged ? null : old.view, state)
      if (announced && !journal.visible()) tabs.flash('journal')
    }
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
      if (replacement || (selected !== '' && !view.entities[selected]) || modeChanged || lost ||
          (switched && (!player || ownTurn)) ||
          (player && gained && (!acting(previous) || (ownTurn && !previous?.entities[current]?.controlled)))) {
        // Keep the acting hero when a party returns to free movement. A newly
        // assigned turn still wins, and an unavailable hero must be dropped.
        const lastActor = player && modeChanged && !replacement && view.turns.mode === 'free'
          ? acting(previous)?.id : null
        const retained = lastActor && view.entities[lastActor]?.controlled && lastActor
        selected = (ownTurn && current) || retained || own || current || Object.values(view.entities).find(item => !item.anonymous)?.id
      }
      if (view.map?.board && (replacement || boardChanged)) {
        const leader = boardLeader(view, selected)
        if (leader && !view.entities[leader]?.anonymous) selected = leader
      }
      const pauseChanged = breakChanged || !!previous?.paused !== !!view.paused
      if (lost || pauseChanged || modeChanged) stopSteps()
      const actor = acting()
      const action = actor?.actions.find(a => a.name === selectedAction?.name)
      const dragged = gesture
      const keep = picker.active() && (!gesture || gesture === 'walk') &&
        !pauseChanged && !modeChanged && !boardChanged && !replacement && !connection &&
        selected === actor?.id && action && !waiting(view, actor)
      if (!keep && (gesture || picker.active())) cancel()
      else if (!keep && (lost || pauseChanged || modeChanged || replacement || connection)) board.cancelPiece()
      const path = !boardChanged && busy?.cmd.actor === selected && busy?.cmd.revision + 1 === view.revision
        ? busy.path : null
      repainting = true
      renderToolbar()
      renderScene(path)
      repainting = false
      if (keep && !picker.rebase(view, actor, action)) cancel()
      refreshHints()
      const announcement = !replacement && player && changedText(previous, mine)
      if (!toast.classList.contains('rn-error')) toast.hidden = true
      if (boardChanged && view.map?.board)
        report(t('Карта · ') + view.map.board.label + (announcement ? ' · ' + announcement : ''))
      else if (announcement && !state.practiceTurn && !state.practiceResult) report(announcement)
      else if (dragged && !gesture && !replacement) report(t('Партия изменилась. Перетащите фигуру заново.'))
      else if (!replacement && player && gained && !previous?.entities[gained.id]?.assigned)
        report(t('Вам передано управление · ') + gained.label)
      else if (!replacement && player && !own && acting(previous) && !Object.values(view.entities).some(e => e.assigned))
        report(t('Управление изменилось. Откройте комнату.'))
      else if (!replacement && modeChanged) report(t('Режим · ') + (modeLabel(view.mode) ?? turnText(view)))
      journal.render()
    } else if (roster) {
      renderParty()
      if (!picker.active()) renderSheet()
    }
    // The second frame of a large handoff changes only the art. Updating
    // the pictures in place keeps focus, open forms and pending actions.
    if (!replacement && old.portraits !== next.portraits && next.portraits &&
        Object.keys(next.portraits).some(key => !Object.hasOwn(old.portraits ?? {}, key))) {
      if (!change) board.art(next)
      completePortraits(root, next)
    }
    // A grant, a host transfer or an approval can arrive between two
    // commands with the same Engine revision and the same member list.
    if (change || roster) renderFooter()
    if (change || roster || old.extras || next.extras) modal.refresh(!change && !roster)
    if (personalDraft) {
      spareDraft = personalDraft
      report(t('Ведущий сменился. В чате нажмите «Ведущему» и проверьте черновик перед отправкой.'), true)
    } else if (state.notice && state.notice !== old.notice) report(roomNotice(state))
    if (connection || replacement || state.chat.at(-1)?.id !== old.chat.at(-1)?.id) {
      if (!connection && !replacement && chat.hidden && state.chat.at(-1)?.from !== state.me) unread++
      tabs.chatCount(unread)
      renderChat()
    }
    renderMenu()
    modal.updateHub()
    tableInfo.update(next, mapProfile)
    signals.update(next)
    if (change || roster || old.extras !== next.extras) search.update()
    ink.update(next)
    if (state.message && state.message !== old.message) report(state.message)
    if (state.recovery && state.recovery.requestId !== lastRecovery) {
      lastRecovery = state.recovery.requestId
      const ok = state.recovery.ok
      report(ok == null ? t('Подтверждения нет. Проверьте текущее состояние и журнал.')
        : ok ? t('Связь восстановлена. Ведущий подтвердил последнее действие.') : t('Последнее действие отклонено.'), !ok)
    }
  }

  function inputCaptured(node) {
    return !!node?.closest?.('input,textarea,select,[contenteditable],[role=menu],.rn-window:not(.rn-rack),.rn-window-bar,.rn-overlay,.rn-layer-picker,dialog[open]')
  }

  function canStep(actorId, setup, aiming = false) {
    const { view } = state
    if (disposed || !view?.map || marking || ink.active() || arrange.active() || (view.paused && !intervention(view)) || gesture || board.panning() || !screen.getClientRects().length ||
      inputCaptured(document.activeElement) || modal.active() || panelOpen() || (picker.active() && !aiming) ||
      selected !== actorId || setup !== placing) return false
    const actor = view.entities[actorId]
    if (!actor?.position) return false
    return setup ? view.role === 'gm' : !!dragAction(actor)
  }

  function walkKey(code, direction) {
    const id = selected, setup = placing
    const battle = !setup && state.view.turns.mode === 'turns' && !state.view.paused
    const aiming = battle && selectedAction?.input?.movement && !picker.chosen()
    if (busy || !canStep(id, setup, aiming)) return false
    const vector = directions[direction]
    const first = !setup && dragAction(state.view.entities[id])
    if (battle) {
      const { target, message } = directionPath(state.view.entities[id].position, vector, board.at, false, undefined, state.view.map)
      if (!target) report(message)
      else {
        if (!picker.active()) start(first)
        selectStep(target)
      }
      return true
    }
    const session = state.view.sessionId, mode = state.view.mode?.id
    let previousCosts, expected = state.view.entities[id].position
    const valid = () => state.view?.sessionId === session && state.view.mode?.id === mode && canStep(id, setup)
    steps.press(code, async current => {
      if (!valid() || busy) return false
      const { view } = state, actor = view.entities[id]
      if (actor.position.x !== expected.x || actor.position.y !== expected.y ||
          (!setup && JSON.stringify(dragAction(actor)) !== JSON.stringify(first))) return false
      const travel = !setup && travelAction(view, id, first.name)
      const share = target => canShare(view, id, travel, target)
      const scan = through => directionPath(actor.position, vector, board.at, travel?.input?.passThrough, through ? null : share, view.map)
      let { target, path, message } = scan(false)
      if (!target) return report(message)
      let { x, y } = target
      let result
      if (setup) result = await place(actor, target)
      else {
        const action = dragAction(actor), input = action.input
        if (Object.keys(action.params).some(key => key !== input.x && key !== input.y)) {
          start(action)
          picker.pick(target)
          return false
        }
        let cmd, answer, jump = false
        const check = () => {
          cmd = { kind: path.length > 1 ? 'route' : 'action', actor: id, action: action.name, sessionId: session,
            revision: view.revision, requestId: crypto.randomUUID(), args: { [input.x]: x, [input.y]: y } }
          checkingStep = cmd
          inspect(board.inspected())
          return api.check(cmd)
        }
        try {
          answer = await check()
          // Отказ сценария, гонка за пустую клетку и скрытое препятствие
          // никогда не превращаются в команду идти ещё на одну клетку.
          if (!answer.ok && answer.code === 'OCCUPIED' && current() && valid() && !busy &&
              state.view.revision === view.revision && input.passThrough && share(target)) {
            const next = scan(true)
            if (!next.target) return report(next.message, true)
            jump = true
            target = next.target
            path = next.path
            x = target.x
            y = target.y
            answer = await check()
          }
        }
        catch {
          if (current() && valid()) report(t('Не удалось проверить движение. Проверьте связь с ведущим.'), true)
          return false
        } finally {
          if (checkingStep === cmd) {
            checkingStep = null
            inspect(board.inspected())
          }
        }
        if (!current() || !valid() || busy) return false
        if (!answer.ok) return report(refusal(answer, true), true)
        if (state.view.revision !== cmd.revision && !sameTravel(view, state.view, id, action.name))
          return report(refusal({ code: 'STALE' }, true), true)
        const ids = occupants(board.at(x, y)), prior = occupants(target)
        if (ids.length !== prior.length || ids.some((who, i) => who !== prior[i]))
          return report(refusal({ code: ids.length ? 'OCCUPIED' : 'STALE' }, true), true)
        const latest = scan(jump)
        if (!latest.target) return report(latest.message, true)
        if (!samePath(path, latest.path) || (cmd.kind === 'route' && !samePath(path, answer.path)))
          return report(t('Путь изменился или требует обхода. Выберите маршрут на карте.'), true)
        const costs = answer.costs ?? []
        if (higherCost(previousCosts, costs))
          return report(t('Дальше дороже · ') + costText(view, costs, true) + t('. Для шага нажмите направление ещё раз.'))
        previousCosts = costs
        result = await dispatch(cmd, answer.path)
      }
      if (!current() || !result?.ok || result.duplicate || !valid()) return false
      const after = state.view.entities[id].position
      if (previousCosts?.length) {
        // Шаг уже состоялся. В правилах с пополнением цена пути и
        // оставшийся запас могут отличаться. Берём только видимые итоги.
        const balances = previousCosts.flatMap(({ id: payer, field }) => {
          const entity = state.view.entities[payer]
          const value = entity?.fields?.[field]
          if (!Number.isFinite(value)) return []
          const label = entity.fieldInfo?.[field]?.label ?? field
          return [(payer === id ? '' : entity.label + ' · ') + label + ' ' + value]
        })
        const summary = balances.length ? t('После шага · ') + balances.join(' · ') : costText(view, previousCosts, true)
        mapLabel.textContent = mapLabel.dataset.npHint = actor.label + ' · (' + after.x + ', ' + after.y + ') · ' + summary
      }
      expected = { x, y }
      const concurrent = travel && state.view.revision > view.revision
      return (concurrent || state.view.revision === view.revision + 1) && after.x === x && after.y === y
    }, error => report(error.message, true))
    return true
  }

  function releaseStep(event) {
    steps.release(event.code || event.key)
  }

  function stopDirection() {
    steps.stop()
    if (checkingStep) {
      checkingStep = null
      inspect(board.inspected())
    }
  }

  function pressTable(event) {
    if (!event.target.closest?.('.rn-turn-cue')) turns.dismiss()
    stopSteps(event.button === 0 && board.surface.board.contains(event.target))
  }

  function stopSteps(keepPress = false) {
    stopDirection()
    picker.stopAuto(keepPress)
  }

  function suspendInput() {
    strokes.cancel()
    stopSteps()
    board.panKey(false)
    if (gesture) cancel()
    else board.cancelDrag()
  }

  function focusChanged(event) {
    if (inputCaptured(event.target) || !screen.contains(event.target)) suspendInput()
  }

  function keyboard(event) {
    captionClick = null
    if (layers.active()) {
      if (event.key === 'Escape') {
        event.preventDefault()
        if (!event.repeat) layers.close(true)
      }
      return
    }
    if (panelOpen()) return suspendInput()
    if (!event.repeat) stopSteps()
    if (event.defaultPrevented || !screen.getClientRects().length || event.altKey || event.isComposing) return
    if (event.repeat) {
      if (event.key === 'Enter' && screen.contains(event.target) && event.target.closest?.('button')) event.preventDefault()
      if (keys && !inputCaptured(event.target) && !modal.active() && Object.hasOwn(directions, ownerOf(keys, event.code, state.view?.map))) event.preventDefault()
      return
    }
    const editing = inputCaptured(event.target)
    if (event.key === 'Escape') {
      if (windows.moving()) windows.cancelDrag()
      else if (gesture) cancel()
      else if (board.panning()) board.cancelDrag()
      else if (modal.active()) modal.close()
      else if (arrange.active()) arrange.close()
      else if (strokes.cancel() || palette.cancel()) { /* Escape cancels the stroke first. */ }
      else if (ink.active()) ink.cancel()
      else if (marking) setMarking(false)
      else if (mapOnly.active()) mapOnly.toggle(false)
      else if (chat.contains(event.target) && !chat.hidden) toggleChat()
      else if (description.visible()) description.hide(true)
      else if (picker.active()) cancel()
      else if (journal.escape()) { /* Closed the detailed log. */ }
      else if (!chat.hidden) toggleChat()
      else if (placing) setPlacement(false)
      else if (selected && state.view?.entities[selected]) {
        hidePeek()
        // Keep an explicit deselection across chat, timer and movement updates.
        selected = ''
        cancel()
        renderScene()
        renderToolbar()
      } else if (previewCard.visible()) hidePeek()
      else return
    } else if (!state.view || modal.active() || arrange.active()) return
    else if (event.ctrlKey && event.key === 'Enter' && (!editing || event.target.closest?.('.rn-window'))) {
      if (mapOnly.active()) showChat()
      else toggleChat()
    }
    else if (!event.ctrlKey && !event.shiftKey && !event.metaKey && event.code === keys.journal && event.target.closest?.('.rn-log')) journal.toggle()
    else if (editing || (event.target !== document && event.target !== document.body && !screen.contains(event.target))) return
    else if (!event.ctrlKey && !event.shiftKey && !event.metaKey && event.code === 'F2') {
      if (!renameFromFocus(event.target)) return
    }
    else if (event.ctrlKey && !event.shiftKey && !event.metaKey && event.code === 'KeyK') findAtTable()
    else if (event.ctrlKey && event.code === 'KeyS' && ownsTable()) perform('saveGame')
    else if (event.ctrlKey || event.metaKey || event.shiftKey) return
    else if (event.key === 'F1') modal.help()
    else if (event.code === 'Space' && state.view.map) {
      board.panKey(true)
      if (event.target.closest?.('button')) return
    }
    else if (ink.active() || palette.active) return
    else if ((marking || picker.active()) && state.view.map && /^Arrow(Left|Right|Up|Down)$/.test(event.key)) {
      const direction = ownerOf(keys, event.code || event.key, state.view.map)
      if (!Object.hasOwn(directions, direction) || !walkKey(event.code, direction)) board.step(event.key)
    }
    else if (event.key === 'Enter' && picker.active() && pickerPanel.getClientRects().length &&
      (!event.target.closest?.('button') || (!picker.choosingGroup() && event.target.closest?.('.rn-cell.rn-target')))) picker.submit()
    else {
      if (gesture || board.panning()) return
      const code = event.code || (/^[1-9]$/.test(event.key) ? 'Digit' + event.key : event.key)
      const id = ownerOf(keys, code, state.view.map)
      if (id && Object.hasOwn(directions, id) && walkKey(code, id)) {
        event.preventDefault()
        return
      }
      if ((!id || Object.hasOwn(directions, id)) && event.target.closest?.('.rn-cell') && /^Arrow(Left|Right|Up|Down)$/.test(event.key)) {
        board.step(event.key)
        event.preventDefault()
        return
      }
      if (!id) return
      const { view } = state
      const actor = acting()
      if (id === 'bindings') modal.keys()
      else if (id === 'journal') {
        mapOnly.toggle(false)
        journal.toggle()
      }
      else if (id === 'dice') modal.dice()
      else if (id === 'objects') modal.objects()
      else if (id === 'center') returnToActor()
      else if (id === 'minimap' && view.map) toggleOverview()
      else if (id === 'focusMode' && view.map) mapOnly.toggle()
      else if (id === 'zoomIn' && view.map) board.scale(1.25)
      else if (id === 'zoomOut' && view.map) board.scale(.8)
      else if (busy || state.intermission || (view.paused && !intervention(view))) return
      else if (id === 'place' && view.role === 'gm') setPlacement(!placing)
      else if ((id === 'endTurn' || id === 'endTeam') && view.turns.mode === 'turns' &&
        view.entities[view.turns.current]?.controlled) {
        const control = id === 'endTeam' ? '[data-runner=endTeam],[data-turn=team]' : '[data-runner=endTurn]'
        const end = handover.querySelector(control)
        if (end?.disabled) report(end.dataset.npHint)
        else end?.click()
      } else if (marking || (selected === '' && id !== 'next')) return
      else if (id === 'next') {
        const choices = Object.values(view.entities).filter(e => view.role === 'gm' ? e.position || e.controlled : e.controlled)
        if (!choices.length) return
        const index = choices.findIndex(e => e.id === selected)
        cancel()
        choose(choices[(index + 1) % choices.length].id)
      } else if (!canAct(view, actor) || waiting(view, actor) || inspecting(view, actor)) return
      else if (id === 'walk') {
        const steps = quickActions(actor).filter(a => a.input?.movement)
        if (steps.length === 1) start(steps[0], { keyboard: true })
        else report(steps.length ? t('Выберите способ перемещения на панели.') : t('У этой фигуры нет действия ходьбы.'))
      } else if (id.startsWith('action:')) {
        const action = quickActions(actor).find(action => actionKey(view, actor, action) === id)
        // actionKey already includes the acting hero. The inspected card can belong to a target.
        if (action) start(action, { keyboard: true })
      } else if (id.startsWith('slot')) {
        const action = quickActions(actor)[Number(id.slice(4)) - 1]
        if (action) start(action, { keyboard: true })
      } else return
    }
    event.preventDefault()
  }

  screen.addEventListener('click', pressCaption, true)
  window.addEventListener('blur', suspendInput)
  window.addEventListener('keyup', releaseStep, true)
  document.addEventListener('pointerdown', pressTable, true)
  document.addEventListener('focusin', focusChanged)
  document.addEventListener('visibilitychange', suspendInput)
  document.addEventListener('keydown', keyboard)
  landing()
  Promise.resolve().then(() => api.status()).then(result => { if (!sequence && !modal.active()) update(result) })
    .catch(error => report(error.message, true))

  return {
    update,
    showPaper: () => { suspendInput(); paper.open() },
    showJoin: modal.showJoin,
    showRoom: modal.room,
    transport: tableInfo.connection,
    destroy() {
      disposed = true
      modal.resetHub()
      timer.close()
      clearTimeout(dismiss)
      modal.close()
      menuSize.disconnect()
      previewCard.destroy()
      picker.clear()
      stopDirection()
      screen.removeEventListener('click', pressCaption, true)
      window.removeEventListener('blur', suspendInput)
      window.removeEventListener('keyup', releaseStep, true)
      document.removeEventListener('pointerdown', pressTable, true)
      context.close()
      description.hide()
      turns.reset()
      palette.cancel()
      access.destroy()
      files.destroy()
      workshop.destroy()
      tableInfo.destroy()
      signals.destroy()
      search.destroy()
      mapOnly.destroy()
      notes.destroy()
      vote.destroy()
      paper.destroy()
      strokes.destroy()
      layers.destroy()
      ink.destroy()
      arrange.destroy()
      windows.destroy()
      board.destroy()
      document.removeEventListener('keydown', keyboard)
      document.removeEventListener('focusin', focusChanged)
      document.removeEventListener('visibilitychange', suspendInput)
      screen.remove()
    },
  }
}
