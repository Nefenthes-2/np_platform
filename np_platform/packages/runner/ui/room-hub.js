import { t } from '../locale.js'
import { box, button, span } from './widgets.js'
import { packDialogs } from './pack-dialogs.js'
import { sessionDialogs } from './session-dialogs.js'
import { roomFiles } from './room-files.js'

// A room owner may be playing. Only the current GM can see a report or
// capture a template. Never use a previous seat's extras to fill a gap.
function seat(s) {
  if (!s?.extras || !s.view?.sessionId || !['gm', 'player'].includes(s.view.role)) return
  if (s.connection === 'local') return s.view.role === 'gm' ? s : undefined
  if (!['client', 'host'].includes(s.connection) || !s.me || !s.hostId || !s.gmId ||
      (s.me === s.gmId) !== (s.view.role === 'gm') ||
      !s.members?.some(m => m.id === s.me && m.online)) return
  return s
}

const owner = s => s.connection === 'host' && s.me === s.hostId
function approval(s) {
  const proposal = s.extras.packs?.approval
  if (owner(s) && proposal?.id && proposal.revision === s.view.revision) return proposal
}

function checkpoint(s) {
  const request = s?.extras.checkpoint
  if (request?.id && owner(s) && !s.practice && s.gmId !== s.me) return request
}

function entry(id, label, glyph, click, cls = '', opens = true) {
  const b = button(label, glyph, () => { if (b.isConnected) click() }, cls)
  b.dataset.runner = id
  if (opens) b.setAttribute('aria-haspopup', 'dialog')
  return b
}

// Store only opaque notification keys, scoped to this tab. The same key
// survives reconnection and changes of GM, even across a Web page reload.
function notices(layer, status, packs) {
  const storage = 'np.runner.packNotices.v1'
  const seen = new Set()
  try {
    const saved = JSON.parse(sessionStorage.getItem(storage))
    if (Array.isArray(saved)) for (const id of saved) if (typeof id === 'string') seen.add(id)
  } catch { /* An isolated profile may have no storage. */ }
  let frame, observer
  function key() {
    const info = status()?.extras.packs
    if (info?.warning === true && typeof info.key === 'string') return info.key
  }
  function stop() {
    if (frame) cancelAnimationFrame(frame)
    frame = null
    observer?.disconnect()
    document.removeEventListener('visibilitychange', check)
  }
  function open() {
    const id = key()
    if (!packs.notice()) return
    stop()
    if (!id) return
    seen.add(id)
    try { sessionStorage.setItem(storage, JSON.stringify([...seen].slice(-64))) } catch { /* Use memory. */ }
  }
  function check() {
    const id = key()
    if (!id || seen.has(id)) return stop()
    if (!frame) frame = requestAnimationFrame(deliver)
  }
  function deliver() {
    stop()
    const id = key()
    if (!id || seen.has(id) || !layer.isConnected) return
    if (document.hidden) return document.addEventListener('visibilitychange', check, { once: true })
    // Both the Runner overlay and native dialogs (including ones removed
    // directly on close) can finish without a new status from the host.
    const blocker = document.querySelector('dialog[open]') ?? layer.closest('[hidden]:not(.rn-overlay)')
      ?? (!layer.hidden ? layer : null)
    if (blocker) {
      observer ??= new MutationObserver(check)
      observer.observe(blocker, { attributes: true, attributeFilter: ['open', 'hidden'] })
      if (blocker.parentElement) observer.observe(blocker.parentElement, { childList: true })
      return
    }
    if (layer.parentElement.getClientRects().length) open()
  }
  return { check, open, stop }
}

export function roomHub({ status, layer, refreshRoom, ...shell }) {
  const current = () => seat(status())
  const exchange = typeof shell.api?.exchange === 'function'
  const controls = { ...shell, status: current }
  const packs = packDialogs({ ...controls, setLive(refresh) {
    // The configuration key can stay the same when the last overlap
    // disappears. Retire a displayed or pending report on that update.
    const page = layer.querySelector('[data-pack-page]')
    const available = () => {
      const info = current()?.extras.packs
      return !!(info?.hasReport || info?.error)
    }
    let report = available()
    shell.setLive(() => {
      const next = available()
      if (report && !next && page?.isConnected && (page.dataset.packPage === 'report' ||
          (['list', 'notice'].includes(page.dataset.packPage) && page.hasAttribute('aria-busy')))) return shell.close()
      report = next
      refresh()
    })
  } })
  const changes = sessionDialogs(controls)
  const files = roomFiles(controls)
  const notice = notices(layer, current, packs)
  let answering

  function badge(control, title) {
    const s = current()
    const labels = []
    let total = 0
    if (s && exchange && !s.practice) {
      const { copies, move } = s.extras
      if (approval(s)) {
        labels.push(t('Ведущий предлагает изменить приоритеты пакетов.'))
        total++
      }
      if (checkpoint(s)) {
        labels.push(t('Запрос на сохранение'))
        total++
      }
      if (move?.phase === 'offered' && move.to === s.me && s.connection === 'client') {
        labels.push(t('Вам предлагают принять хост'))
        total++
      }
      if (copies && !['committed', 'uncertain'].includes(move?.phase)) {
        const count = owner(s) ? copies.requests?.length : copies.offers?.filter(o => o.to === s.me && !o.active).length
        if (count) {
          labels.push(owner(s) ? t('Запросы на копии · {count}', { count }) : t('Доступные копии · {count}', { count }))
          total += count
        }
      }
    }
    const label = [title, ...labels].join(' · ')
    if (control.getAttribute('aria-label') === label) return
    control.dataset.npHint = label
    control.setAttribute('aria-label', label)
    control.setAttribute('aria-haspopup', 'dialog')
    control.querySelector('.rn-room-badge')?.remove()
    if (total) {
      const marker = span('rn-room-badge', total > 99 ? '99+' : total)
      marker.setAttribute('aria-hidden', 'true')
      control.append(marker)
    }
  }

  function checkpointRow({ id, fromName, revision }, currentRevision) {
    const feedback = span('', t('Ведущий «{name}» просит сохранить партию.', { name: fromName }))
    feedback.setAttribute('role', 'status')
    if (revision !== currentRevision) feedback.append(' ', t('Запрос поступил на ревизии {from}. Сохранится текущая ревизия {to}.',
      { from: revision, to: currentRevision }))
    const save = entry('saveCheckpoint', t('Сохранить'), 'save', () => answer(true), 'rn-primary', false)
    const decline = entry('declineCheckpoint', t('Отклонить'), 'close', () => answer(false), '', false)
    const row = box('rn-line rn-wrap rn-room-proposal', feedback, save, decline)
    if (answering?.id === id) {
      save.disabled = decline.disabled = !answering.failed
      feedback.append(' ', span(answering.failed ? 'rn-negative' : 'rn-good', answering.message))
    }

    async function answer(approve) {
      const { revision: at, sessionId } = current()?.view ?? {}
      if (save.disabled || checkpoint(current())?.id !== id || at !== currentRevision) return
      const pending = answering = { id, message: t('Ожидаем ответа…') }
      refreshRoom()
      try {
        const reply = await shell.api.exchange('changes.answer', { id, approve }, sessionId)
        if (reply?.ok !== true) throw Error()
        // Only a status from the host can confirm a successful disk write.
        pending.message = t('Решение отправлено.')
      } catch {
        pending.failed = true
        pending.message = t('Не удалось передать решение. Проверьте запрос и повторите попытку.')
      }
      if (answering === pending && checkpoint(current())?.id === id) refreshRoom()
    }
    return row
  }

  function capture(row, id) {
    const s = current(), entity = s?.view.entities[id]
    const offered = exchange && s?.view.role === 'gm' && s.extras.changes && !s.extras.changes.away &&
      entity && !entity.hidden && (entity.position || !s.view.worldTools?.coordinates?.pieces.includes(id))
    const old = row.querySelector('[data-runner=captureTemplate]')
    if (!offered) old?.remove()
    else if (!old) row.append(entry('captureTemplate', t('Сохранить как шаблон'), 'plus', () => changes.capture(id), 'rn-push'))
  }

  function section() {
    const node = box('rn-room-hub')
    let last
    function refresh() {
      const s = current()
      const { packs: info, changes: edits, copies, move, hosts } = s?.extras ?? {}
      const gm = s?.view.role === 'gm' && exchange
      const proposal = s && exchange && approval(s)
      const request = exchange && checkpoint(s)
      // Refresh only the room tools. Background transfers must not reset
      // the local host form, assignment choices, scroll or keyboard focus.
      const actions = s && exchange && owner(s) && !s.practice && (copies || move)
        ? [!!copies, !!move, move?.phase, move?.available, hosts] : null
      const key = JSON.stringify([gm, !!info, info?.key, info?.warning, info?.error, info?.count,
        info?.pending, proposal?.id, request, request && s.view.revision, answering?.message, !!edits, edits?.count,
        !!copies, move?.phase, s?.practice,
        copies?.requests?.length, copies?.offers?.length])
      if (last === key) return actions
      last = key
      const focus = node.contains(document.activeElement) && document.activeElement.dataset
      const tools = box('rn-line rn-wrap rn-room-tools')
      if (gm && info) {
        tools.append(entry('packs', t('Пакеты'), 'book', packs.open))
        if (info.error) tools.append(span('rn-negative', t('Не удалось записать отчёт.')))
      }
      if (info?.warning) {
        const label = gm && Number.isInteger(info.count) ? t('Конфликт пакетов · {count}', { count: info.count }) : t('Конфликт пакетов')
        tools.append(entry('packNotice', label, 'info', notice.open, 'rn-room-warning'))
      }
      if (gm && edits) {
        const text = edits.count ? t('Изменения ГМа · {count}', { count: edits.count }) : t('Изменения ГМа')
        tools.append(entry('changes', text, 'edit', changes.open))
      }
      node.replaceChildren()
      if (tools.childElementCount) node.append(tools)
      if (request) node.append(checkpointRow(request, s.view.revision))
      if (proposal) node.append(box('rn-line rn-wrap rn-room-proposal',
        span('', t('Ведущий предлагает изменить приоритеты пакетов.')),
        entry('packApproval', t('Предложение ведущего'), 'eye', packs.approval, 'rn-primary')))
      if (gm && s.connection === 'client' && info?.pending)
        node.append(span('rn-good', t('Владелец рассматривает предложенные приоритеты.')))
      const panel = s && files.panel()
      if (panel) node.append(panel)
      node.hidden = !node.childElementCount
      if (focus) {
        const same = Array.from(node.querySelectorAll('button:enabled')).find(b => focus.runner
          ? b.dataset.runner === focus.runner : b.dataset.roomFiles === focus.roomFiles)
        const target = same ?? layer.querySelector('.rn-dialog-title button')
        target?.focus({ preventScroll: true })
      }
      return actions
    }
    return { node, refresh }
  }
  function update() {
    if (answering && checkpoint(current())?.id !== answering.id) answering = null
    notice.check()
  }
  return { badge, capture, section, actions: member => current() && files.actions(member),
    update, reset() { answering = null; notice.stop() } }
}
