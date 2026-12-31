import { t } from '../locale.js'
import { box, button, el, icon, input, label, note, span } from './widgets.js'
import { nextTurn } from './next-turn.js'

const mine = e => !e.anonymous && (e.assigned ?? e.controlled)
const isGM = status => status?.view?.role === 'gm'
const present = status => status.members?.find(m => m.id === status.me)

// The browser connection to Runner and the participant connection to a room
// can fail independently. Neither raw errors nor previous identities belong here.
export function connectionState(status, link = '') {
  if (link === 'closed') return ['closed', t('Связь прервана'), t('Стол закрыт для этой вкладки. Откройте его заново.')]
  if (link === 'retry') return ['retry', t('Восстанавливаем связь…'),
    t('Действия недоступны до восстановления связи. Уже отправленные команды не повторяются.')]
  if (status?.connection === 'disconnected') return ['lost', t('Связь прервана'),
    t('Связь с комнатой потеряна. Повторите вход с этого устройства.')]
  if (!status?.view) return ['offline', t('Вне комнаты'), t('Откройте стол или войдите в комнату.')]
  const title = status.practice ? t('Тренировка') : status.connection === 'local' ? t('Локальная партия')
    : status.connection === 'host' ? t('Владелец комнаты') : t('Подключение к ведущему')
  const latency = status.diagnostics?.latencyMs
  return ['live', link === 'back' ? t('Связь восстановлена') : title,
    Number.isFinite(latency) && latency >= 0 ? t('Время ответа · {ms} мс', { ms: Math.round(latency) }) : '']
}

export function controlState(status) {
  const view = status?.view
  if (!view || status.connection === 'disconnected') return { code: 'offline', heroes: [] }
  const gm = isGM(status)
  const heroes = gm ? [] : Object.values(view.entities).filter(mine)
  const result = (code, message, go) => ({ code, message, go, heroes })
  if (status.intermission)
    return result('break', gm ? t('Перерыв. Чтобы продолжить, снимите общую паузу.') :
      t('Действия и часы приостановлены. Чат доступен.'))
  if (view.paused) return result('paused', gm ? t('Игроки на паузе. Вам доступно управление фигурами.') :
    t('Ведущий управляет фигурами. Игроки ждут, пока он снимет паузу.'))
  if (status.practiceResult) return result('finished', t('Тренировка завершена'))
  if (!gm && !heroes.length) {
    if (status.requested) return result('requested', t('Запрос отправлен. Дождитесь решения ведущего.'))
    return result('unassigned', status.pool?.length
      ? t('Запросите персонажа в комнате или обратитесь к ведущему.') : t('Ведущий назначит вам персонажа в комнате.'), 'room')
  }
  if (!gm && !heroes.some(e => e.controlled))
    return result('outside', t('Персонажи не участвуют в текущем режиме. Уточните состав у ведущего.'), 'room')
  if (view.turns.mode === 'turns') {
    const current = view.turns.current && view.entities[view.turns.current]
    if (gm && !current) return result('empty', t('Героям не назначен ход. Проверьте состав участников.'))
    if (!current?.controlled) return result('waiting', t('Сейчас ход другого участника. Дождитесь своей очереди.'))
    return result('turn', gm ? t('Выберите героя из списка участников.') : t('Ваш ход. Выберите действие героя.'), 'actor')
  }
  if (!gm && !heroes.some(e => e.controlled && e.actions?.length))
    return result('restricted', t('У героя нет доступных действий в этом режиме. Откройте лист или уточните правила у ведущего.'))
  return result('free', t('Свободный режим. Выберите персонажа и действие.'), 'actor')
}

const command = (name, title, glyph, click, cls = '') => {
  const b = button(title, glyph, click, cls)
  b.dataset.table = name
  return b
}

export function tableStatus({ screen, stage, status, api, report, start, room, choose }) {
  const cue = nextTurn(stage, report)
  const title = t('Состояние стола')
  const trigger = button('', 'info', show, 'rn-flat rn-status-trigger', t('Связь, управление и перерыв'))
  trigger.setAttribute('aria-haspopup', 'dialog')
  trigger.dataset.runner = 'tableStatus'
  const heading = el('h2', '', title)
  heading.id = 'rn-table-status-title'
  const closeButton = command('close', t('Закрыть'), 'close', close, 'rn-flat rn-push')
  const transport = span('rn-status-connection'), role = span('rn-status-role')
  const heroes = box('rn-status-heroes')
  const reason = box('rn-status-reason')
  const go = command('go', '', 'next', correct, 'rn-flat')
  const offline = box('rn-status-away')
  const away = command('away', '', 'time', () => send('room.away', { away: !present(status())?.away }))
  const message = input('', 'text')
  message.maxLength = 240
  message.dataset.table = 'message'
  const pause = command('break', t('Начать перерыв'), 'time',
    () => send('room.break', { active: true, text: message.value.trim() }), 'rn-primary')
  const resume = command('resume', t('Продолжить игру'), 'next', () => send('room.break', { active: false }), 'rn-primary')
  const compose = box('rn-break-compose', label(t('Сообщение для всех · необязательно'), message), pause)
  const currentBreak = box('rn-break-current')
  const breakTitle = el('h3')
  const commands = box('rn-status-break', breakTitle,
    note(t('Действия и часы приостановлены. Чат доступен.')), compose, resume)
  const enabled = input('', 'checkbox')
  enabled.dataset.table = 'next'
  enabled.addEventListener('change', () => cue.enable(enabled.checked))
  const notices = el('label', 'rn-status-notify', enabled, span('', t('Подсказывать, когда я следующий')))
  const ping = note(t('Подать сигнал · Alt + ЛКМ по клетке или меню по ПКМ'))
  const attendance = box('rn-status-presence', offline, away, note(t('Отметка не передаёт героя и не пропускает ход.')))
  const error = box('rn-status-error')
  error.setAttribute('role', 'alert')
  const dialog = el('dialog', 'rn-status-dialog', box('rn-line', heading, closeButton),
    box('rn-line rn-wrap', transport, role), heroes, reason, go, currentBreak, commands, attendance, notices, ping, error)
  dialog.dataset.tableStatus = ''
  dialog.setAttribute('aria-labelledby', heading.id)
  const banner = button('', 'time', show, 'rn-intermission')
  banner.dataset.runner = 'intermission'
  banner.hidden = true
  const pauseText = span('')
  banner.append(pauseText)
  banner.setAttribute('aria-haspopup', 'dialog')
  const updateText = box('rn-connection-note')
  updateText.setAttribute('role', 'status')
  updateText.hidden = true
  stage.append(banner, updateText)
  screen.append(dialog)
  let context, active, forgotten, restored, retrying = '', disposed = false
  let gate = 0

  function close() {
    if (dialog.open) dialog.close()
    error.textContent = message.value = ''
    heroes.replaceChildren()
    currentBreak.replaceChildren()
    role.textContent = reason.textContent = offline.textContent = ''
  }
  function show() {
    if (dialog.open || !status().view || !start()) return
    render(status())
    dialog.showModal()
    closeButton.focus()
  }
  function correct() {
    const next = status(), info = controlState(next)
    if (!next.view || !info.go) return
    close()
    if (info.go === 'room') return room()
    const { entities, turns } = next.view
    const actor = turns.mode === 'turns' ? entities[turns.current] : Object.values(entities).find(e => e.controlled && !e.anonymous)
    if (actor?.controlled) choose(actor.id)
  }
  function render(next) {
    const { view, intermission } = next, gm = isGM(next)
    const [, link, lag] = connectionState(next, retrying)
    transport.textContent = [link, lag].filter(Boolean).join(' · ')
    const info = controlState(next)
    role.textContent = t('Ваша роль') + ' · ' + (gm ? t('Ведущий') :
      info.heroes.length ? t('Игрок') : t('Участник без персонажа'))
    heroes.textContent = gm ? t('Вы управляете всеми участниками в пределах правил.') :
      info.heroes.length ? t('Ваши персонажи') + ' · ' + info.heroes.map(e => e.label).join(', ') : t('Управление ещё не назначено')
    reason.dataset.reason = info.code
    reason.textContent = info.message
    go.hidden = !info.go
    go.textContent = info.go === 'room' ? t('Комната') : t('Перейти к герою')
    const supported = next.diagnostics?.presence && !!api.exchange
    commands.hidden = !gm || !supported
    breakTitle.textContent = intermission ? t('Общая пауза') : t('Приостановить игру для всех')
    currentBreak.hidden = !intermission
    currentBreak.textContent = intermission ? pauseText.textContent : ''
    compose.hidden = !!intermission
    resume.hidden = !intermission
    attendance.hidden = !supported || !present(next)
    away.textContent = present(next)?.away ? t('Я на месте') : t('Отошёл')
    away.setAttribute('aria-pressed', String(!!present(next)?.away))
    const absent = next.members.filter(m => m.away).map(m => m.name)
    offline.textContent = absent.length ? t('Отсутствуют') + ' · ' + absent.join(', ') : t('Участники на месте')
    for (const b of [pause, resume, away, message]) b.disabled = !!active
    notices.hidden = gm
    enabled.checked = cue.enabled()
    ping.hidden = !next.diagnostics?.canPing || !view?.map
  }

  async function send(op, data) {
    const next = status()
    if (active || !dialog.open || !next.view || !next.diagnostics?.presence) return
    if (op === 'room.break' && !isGM(next)) return
    const task = active = ++gate
    error.replaceChildren()
    render(next)
    try {
      const result = await api.exchange(op, data, next.view.sessionId)
      if (active !== task || disposed) return
      if (!result?.ok) throw Error(result?.message || 'Не удалось изменить состояние стола.')
      if (dialog.open && op === 'room.break') close()
    } catch (problem) {
      if (active !== task || disposed) return
      const msg = t(problem.message || 'Не удалось изменить состояние стола.')
      if (dialog.open) error.textContent = msg
      else report(msg, true)
    } finally {
      if (active === task) {
        active = undefined
        if (dialog.open && status().view) render(status())
      }
    }
  }

  function connection(link) {
    if (!link && retrying === 'retry') link = 'back'
    retrying = link
    clearTimeout(restored)
    if (link === 'back') {
      updateText.textContent = t('Связь восстановлена')
      updateText.hidden = false
      restored = setTimeout(() => {
        retrying = ''
        updateText.hidden = true
        if (dialog.open) render(status())
      }, 4200)
    } else updateText.hidden = true
    if (dialog.open && status().view) render(status())
    return connectionState(status(), link)
  }

  function update(next, profile) {
    const key = next.view && JSON.stringify([next.view.sessionId, next.view.role, next.me, profile])
    if (context !== key) {
      close()
      active = undefined
      context = key
    }
    if (next.connection === 'disconnected') forgotten = true
    if (forgotten && next.connection === 'client') connection('back')
    if (next.connection !== 'disconnected') forgotten = false
    cue.update(next, profile)
    const pause = next.view && next.intermission
    banner.hidden = !pause
    pauseText.textContent = pause ? t('Общая пауза · {name}', { name: pause.name }) + (pause.text ? ' · ' + pause.text : '') : ''
    if (pause) banner.dataset.npHint = pauseText.textContent
    else delete banner.dataset.npHint
    const absent = next.members?.filter(m => m.away) ?? []
    trigger.classList.toggle('rn-paused', !!pause)
    trigger.classList.toggle('rn-away', !!absent.length)
    const hint = isGM(next) ? t('Связь, управление и перерыв') : t('Связь и управление')
    trigger.dataset.npHint = absent.length ? hint + ' · ' + t('Отсутствуют') + ' · ' + absent.map(m => m.name).join(', ') : hint
    trigger.setAttribute('aria-label', trigger.dataset.npHint)
    if (dialog.open) render(next)
  }
  dialog.addEventListener('cancel', event => { event.preventDefault(); close() })
  message.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.repeat && !event.isComposing) {
      event.preventDefault()
      pause.click()
    }
  })
  return { trigger, show, update, connection, destroy() {
    disposed = true
    active = undefined
    close()
    cue.destroy()
    clearTimeout(restored)
    dialog.remove()
    banner.remove()
    updateText.remove()
    trigger.remove()
  } }
}
