import { box, button, el, icon, input, label, note, select, span } from './widgets.js'

// Count accepted commands only. Sleep, lag and time spent editing a command
// must never turn into a burst of missed ticks on return.
export function gameTime({ available, advance, change, schedule = setTimeout, cancel = clearTimeout }) {
  let timer, generation = 0, stride
  const stop = () => {
    generation++
    if (timer !== undefined) cancel(timer)
    timer = undefined
    if (stride) {
      stride = null
      change(null)
    }
  }
  function start(seconds) {
    if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 3600)
      throw Error('Укажите целое число секунд от 1 до 3600.')
    stop()
    const ticket = generation
    const next = () => { timer = schedule(tick, seconds * 1000) }
    const tick = async () => {
      if (ticket !== generation) return
      timer = undefined
      if (available()) {
        let result
        try { result = await advance() }
        catch { result = null }
        if (ticket !== generation) return
        if (!result?.ok && result?.code !== 'STALE') return stop()
      }
      next()
    }
    stride = seconds
    change(stride)
    next()
  }
  return { start, stop, get seconds() { return stride } }
}

export function tableClock({ screen, dispatch, report, blocked }) {
  let session, current, dialog, face
  const loop = gameTime({
    available: () => !document.hidden && screen.getClientRects().length > 0 &&
      current?.role === 'gm' && !current.paused && !blocked(),
    advance: () => dispatch({ kind: 'time', amount: 1 }),
    change: () => refresh(),
  })

  function refresh() {
    if (!face || !current) return
    const active = loop.seconds
    face.replaceChildren(icon('time', 16), String(current.time))
    face.classList.toggle('np-clock-running', !!active)
    face.title = 'Игровое время · ' + current.time +
      (active ? ' · +1 каждые ' + active + ' с · нажмите для остановки' : ' · продвинуть или включить часы')
    face.setAttribute('aria-label', face.title)
  }

  function dismiss() {
    if (!dialog) return
    dialog.close()
    dialog.remove()
    dialog = null
    if (face?.isConnected) face.focus({ preventScroll: true })
  }

  function open() {
    if (dialog || current?.role !== 'gm') return
    const amount = input(1, 'number')
    amount.min = 1
    amount.step = 1
    amount.required = true
    const rate = select([[1,'1 секунда'],[2,'2 секунды'],[5,'5 секунд'],[10,'10 секунд'],
      [30,'30 секунд'],[60,'1 минута']], loop.seconds || 5)
    const go = button('Продвинуть', 'time', async () => {
      if (!amount.reportValidity()) return
      dismiss()
      await dispatch({ kind:'time', amount:amount.valueAsNumber })
    })
    const toggle = button(loop.seconds ? 'Остановить часы' : 'Запустить часы','time', () => {
      if (loop.seconds) loop.stop()
      else loop.start(Number(rate.value))
      dismiss()
      report(loop.seconds ? 'Часы запущены. Интервал ' + loop.seconds + ' с.' : 'Часы остановлены.')
    })
    toggle.dataset.clock = loop.seconds ? 'stop' : 'start'
    go.dataset.clock = 'advance'
    go.disabled = toggle.disabled = !!current.paused
    const modeNames = new Map(current.modes.map(m => [m.id, m.label]))
    const details = current.timers?.map(t => t.event + ' · шаг ' + t.every +
      (t.modes ? ' · ' + t.modes.map(id => modeNames.get(id) ?? id).join(', ') : '')) ?? []
    const title = 'Игровое время · ' + current.time
    dialog = el('dialog', 'np-sheet-dialog np-clock-dialog',
      box('np-sheet-heading', el('h2','', title), button('Закрыть','close',dismiss,'rn-flat')),
      box('np-sheet-content',
        current.paused && note('Сейчас пауза. Чтобы двигать часы, продолжите игру.'),
        box('np-sheet-row', label('Добавить единиц времени', amount), go),
        box('np-sheet-row', label('Интервал для шага на 1', rate), toggle,
          note('Пока идёт выбор действия, открыто окно или стол скрыт, часы ждут. Пауза и загрузка партии останавливают часы.')),
        details.length > 0 && box('np-sheet-row', el('h3','','События кампании'), ...details.map(note))))
    dialog.dataset.clock = 'panel'
    dialog.setAttribute('aria-label', title)
    dialog.addEventListener('keydown', e => e.stopPropagation())
    dialog.addEventListener('cancel', e => { e.preventDefault(); dismiss() })
    rate.disabled = !!loop.seconds
    screen.append(dialog)
    dialog.showModal()
    const primary = loop.seconds ? toggle : amount
    primary.focus()
  }

  function close() {
    loop.stop()
    dismiss()
    face = current = session = null
  }
  function observe({ view, connection }) {
    if (view?.role !== 'gm' || !['local','host'].includes(connection)) return close()
    if (view.sessionId !== session) close()
    if (view.paused) loop.stop()
    if (dialog && view.revision !== current?.revision) dismiss()
    session = view.sessionId
    current = view
    refresh()
  }
  function control(view) {
    if (view.role !== 'gm') {
      const field = span('rn-time rn-push', icon('time',16), String(view.time))
      field.title = 'Игровое время'
      return field
    }
    current = view
    face = button('', '', open, 'rn-time rn-push rn-flat np-clock')
    face.dataset.runner = 'clock'
    refresh()
    return face
  }
  return { observe, control, close }
}
