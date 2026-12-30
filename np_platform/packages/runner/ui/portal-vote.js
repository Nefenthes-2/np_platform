import { t } from '../locale.js'
import { box, button, el, icon, span } from './widgets.js'

const identity = ({ view, me }) => view?.portal && JSON.stringify([view.sessionId, me, view.role, view.portal.revision])

// Only the GM sends a game command. Changing a vote never consumes an
// action. A compact tab lets the viewer inspect the map and return to it.
export function portalVote({ screen, status, api, report, dispatch }) {
  const title = el('h2')
  title.tabIndex = -1
  title.autofocus = true
  const subtitle = el('p', 'rn-portal-summary')
  subtitle.setAttribute('aria-live', 'polite')
  const error = el('p', 'rn-portal-error')
  error.setAttribute('role', 'alert')
  const list = box('rn-portal-options')
  const hint = el('p', 'rn-portal-note')
  const tab = button('', 'compass', open, 'rn-portal-tab', t('Голосование за переход'))
  const caption = span('')
  tab.append(caption)
  tab.hidden = true
  tab.dataset.portal = 'open'
  tab.setAttribute('aria-haspopup', 'dialog')
  const collapse = button('', 'minus', fold, 'rn-flat', t('Свернуть голосование'))
  collapse.dataset.portal = 'fold'
  const close = button('', 'close', dismiss, 'rn-flat', t('Закрыть голосование'))
  close.dataset.portal = 'close'
  const bar = el('header', '', icon('compass', 21), span('', t('Переход между картами')), collapse, close)
  const dialog = el('dialog', 'rn-portal-vote', bar, box('rn-portal-body', title, subtitle, list, hint, error))
  dialog.dataset.portal = 'dialog'
  screen.append(tab, dialog)
  let current, pending, drawn, waiting, disposed = false
  let buttons = []

  function stopWaiting() {
    waiting?.disconnect()
    waiting = undefined
  }

  function open() {
    stopWaiting()
    if (!current || disposed || current !== identity(status()) || dialog.open || !screen.isConnected) return
    const other = document.querySelector('dialog[open]')
    if (other || !screen.getClientRects().length) {
      // Wait for this particular tool to close, or the inactive board to
      // become visible. An explicit fold is never an invitation to reopen.
      const watch = waiting = new ResizeObserver(() => {
        if (waiting !== watch || other?.isConnected && other.open || !screen.getClientRects().length) return
        open()
      })
      watch.observe(screen)
      if (other) watch.observe(other)
      return
    }
    tab.hidden = true
    dialog.showModal()
  }

  function fold() {
    stopWaiting()
    if (!current) return
    tab.hidden = false
    dialog.close()
  }

  function dismiss() {
    if (status().view?.role === 'gm') void choose(null)
    else fold()
  }

  async function choose(choice) {
    const state = status()
    const { view } = state
    if (pending || !current || current !== identity(state)) return
    const question = current
    const { sessionId, portal } = view
    if (choice !== null && !portal.choices.some(item => item.id === choice)) return
    const task = pending = {}
    error.textContent = ''
    lock()
    try {
      if (view.role === 'gm') {
        const response = await dispatch({ kind: 'portal', id: choice ?? portal.id, accept: choice !== null })
        if (current === question && pending === task && !response?.ok)
          error.textContent = response?.message || t('Не удалось подтвердить переход. Проверьте стол.')
      } else {
        const result = await api.exchange('portal.vote', { revision: portal.revision, choice }, sessionId)
        if (!result?.ok) throw Error(t('Это голосование уже недоступно.'))
        if (current === question && pending === task) fold()
      }
    } catch (problem) {
      if (current !== question || pending !== task) return
      error.textContent = t(problem.message || 'Это голосование уже недоступно.')
      if (!dialog.open) report(error.textContent, true)
    } finally {
      if (pending === task) {
        pending = undefined
        lock()
      }
    }
  }

  function lock() {
    for (const { control } of buttons) control.disabled = !!pending
    close.disabled = !!pending && status().view?.role === 'gm'
    dialog.setAttribute('aria-busy', String(!!pending))
  }

  function draw(view) {
    const gm = view.role === 'gm', { choices, label } = view.portal
    const single = choices.length === 1
    title.textContent = single ? t('Перейти в «{name}»?', { name: label }) : t('Куда направиться группе?')
    dialog.setAttribute('aria-label', title.textContent)
    close.dataset.npHint = gm ? t('Закрыть вопрос для всех без перехода') : t('Свернуть голосование')
    close.setAttribute('aria-label', close.dataset.npHint)
    collapse.hidden = !gm
    const options = choices.map(item => ({
      id: item.id, label: single ? (gm ? t('Перевести группу') : t('За переход')) : item.label,
    }))
    options.push({ id: null, label: gm ? t('Остаться здесь') : t('Против перехода') })
    buttons = options.map(({ id, label }) => {
      const control = button(label, id === null ? 'close' : 'next', () => choose(id), 'rn-portal-option', '')
      control.dataset.portal = id === null ? 'stay' : 'go'
      if (id !== null) control.dataset.choice = id
      const count = span('rn-portal-count')
      control.append(count)
      return { id, control, count }
    })
    list.replaceChildren(...buttons.map(item => item.control))
    error.textContent = ''
  }

  function update() {
    if (disposed) return
    const state = status()
    const { view, extras } = state
    const key = identity(state)
    const gm = view?.role === 'gm'
    const stats = extras?.portal?.revision === view?.portal?.revision ? extras?.portal : undefined
    if (!key || (!gm && (!stats || !api.exchange))) {
      if (!current) return
      stopWaiting()
      current = pending = drawn = undefined
      tab.hidden = true
      if (dialog.open) dialog.close()
      list.replaceChildren()
      title.textContent = caption.textContent = subtitle.textContent = hint.textContent = error.textContent = ''
      dialog.removeAttribute('aria-label')
      buttons = []
      return
    }
    const first = key !== current
    if (first) {
      stopWaiting()
      current = key
      pending = drawn = undefined
    }
    const labels = JSON.stringify(view.portal.choices)
    if (drawn !== labels) {
      draw(view)
      drawn = labels
    }
    const votes = new Map((stats?.choices ?? []).map(item => [item.id, item.votes]))
    votes.set(null, stats?.against ?? 0)
    const total = [...votes.values()].reduce((a, b) => a + b, 0)
    const alone = gm && !stats?.eligible
    const voted = !gm && Object.hasOwn(stats, 'own')
    for (const { id, control, count } of buttons) {
      count.hidden = alone
      const n = votes.get(id) ?? 0
      count.textContent = String(n)
      count.setAttribute('aria-label', t('Голосов · {n}', { n }))
      control.style.setProperty('--share', (total ? 100 * n / total : 0) + '%')
      if (!gm) control.setAttribute('aria-pressed', String(voted && stats.own === id))
    }
    subtitle.hidden = alone
    subtitle.textContent = gm
      ? t('Проголосовали · {count} из {total}', { count: total, total: stats?.eligible ?? 0 })
      : t('Голосов · {n}', { n: total })
    hint.textContent = gm ? (alone ? t('Перейти всей группой или остаться на этой карте.')
      : t('Вы принимаете решение за группу. Можно не ждать всех голосов.'))
      : t('Решает ведущий. Пока вопрос открыт, свой голос можно изменить.')
    caption.textContent = (voted ? t('Голос принят') : t('Голосование за переход')) + (alone ? '' : ' · ' + total)
    lock()
    if (first && !dialog.open) {
      tab.hidden = false
      if (!voted) queueMicrotask(() => { if (key === current) open() })
    }
  }

  dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss() })
  dialog.addEventListener('keydown', event => event.stopPropagation())
  function destroy() {
    stopWaiting()
    disposed = true
    current = pending = undefined
    dialog.close()
    dialog.remove()
    tab.remove()
  }
  return { update, destroy }
}
