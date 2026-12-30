import { t } from '../locale.js'

// Null, an empty set and a position are choices. Only a command with no
// inputs is complete before the player opens its form.
export const directAction = action => !action.input && !Object.keys(action.params).length

export function actionReason(answer) {
  if (answer.ok) return ''
  switch (answer.code) {
    case 'PAUSED': return t('Ведущий поставил игру на паузу.')
    case 'TURN': return t('Дождитесь своего хода.')
    case 'CONTROL': return t('Управление изменилось. Проверьте персонажа в комнате.')
    case 'SESSION':
    case 'STALE': return t('Состояние изменилось. Выберите действие заново.')
    case 'ACTION':
    case 'FORBIDDEN': return t('Действие больше недоступно для этого персонажа.')
    case 'WHEN': return t('Условия действия не выполнены.')
    case 'COST': return t('Недостаточно ресурсов для действия.')
    case 'RETRY': return t('Не удалось проверить действие. Повторите попытку.')
    // Guests may receive only RULE. Never infer a cost, a hidden condition or
    // a specific turn-ending effect from a caption, field or script message.
    default: return t('Действие сейчас недоступно. Проверьте условия и ресурсы.')
  }
}

export function actionButton(button, reason, description = '') {
  button.disabled = !!reason
  if (reason) button.dataset.npHint = reason
  else delete button.dataset.npHint
  const text = [description, reason].filter(Boolean).join(' · ')
  if (text) button.setAttribute('aria-description', text)
  else button.removeAttribute('aria-description')
}

function identity(state) {
  const view = state?.view
  return view && JSON.stringify([view.sessionId, view.revision, view.role, state.me, state.connection,
    state.connectionId, state.hostId, state.gmId, view.scene, view.map?.board?.id, view.mode?.id,
    view.turns.mode, view.turns.current, !!view.paused, state.practiceResult?.text])
}

function restriction(state, id, action) {
  const view = state?.view
  if (!view || ['offline', 'disconnected'].includes(state.connection)) return 'SESSION'
  if (view.paused && view.role !== 'gm') return 'PAUSED'
  const live = view.entities[id]
  if (!live?.controlled) return 'CONTROL'
  if (view.turns.mode === 'turns' && view.turns.current !== id &&
      !(view.paused && view.role === 'gm' && live.position)) return 'TURN'
  if (!live.actions.some(item => item === action ||
    (item.name === action.name && JSON.stringify(item) === JSON.stringify(action)))) return 'ACTION'
}

// One instance per Runner. The toolbar, side panel, keyboard, self menu and
// confirmation form share the same in-flight check. Dispatch stays authoritative.
export function actionAccess({ api, status }) {
  const cache = new Map()
  const queue = []
  let stamp, disposed = false, running = 0

  function clear() {
    cache.clear()
    for (const task of queue.splice(0)) task.finish()
  }

  function update(next) {
    const key = identity(next)
    if (key !== stamp) {
      clear()
      stamp = key
    } else {
      // A host can withdraw an offer or control without a world revision.
      for (const [key, row] of cache)
        if (restriction(next, row.id, row.action)) cache.delete(key)
    }
  }

  // Leave room in the transport for a real turn, target checks and chat.
  async function pump() {
    if (running >= 3) return
    running++
    try {
      while (queue.length) {
        const { valid, command, finish } = queue.shift()
        if (!valid()) { finish(); continue }
        try { finish(await api.check(command)) }
        catch { finish() }
      }
    } finally { running-- }
  }

  function probe(view, actor, action, retry = false) {
    const key = JSON.stringify([actor.id, action])
    const known = cache.get(key)
    if (known && (!retry || known.answer?.code !== 'RETRY')) return known
    const row = { id: actor.id, action: structuredClone(action), notify: known?.notify }
    cache.set(key, row)
    const valid = () => {
      const state = status()
      return !disposed && cache.get(key) === row && stamp === identity(state) && !restriction(state, row.id, row.action)
    }
    const command = { sessionId: view.sessionId, revision: view.revision, requestId: crypto.randomUUID(),
      kind: 'action', actor: actor.id, action: action.name, args: {} }
    row.promise = new Promise(finish => queue.push({ valid, command, finish })).then(reply => {
      if (!valid()) return { ok: false, code: 'STALE' }
      const answer = typeof reply?.ok === 'boolean' ? reply : { ok: false, code: 'RETRY' }
      row.answer = answer
      // An interruption is not a rules refusal. Let the user open the form
      // and request a fresh check, without retrying on every repaint.
      row.notify?.(answer.code === 'RETRY' ? '' : actionReason(answer))
      if (answer.code !== 'RETRY') row.notify = null
      return answer
    })
    queueMicrotask(pump)
    return row
  }

  function reason(actor, action, notify) {
    const state = status()
    const code = disposed ? 'SESSION' : restriction(state, actor?.id, action)
    if (code) return actionReason({ code })
    if (state.practiceResult) return state.practiceResult.text
    if (!directAction(action)) return ''
    const row = probe(state.view, actor, action)
    if (row.answer && row.answer.code !== 'RETRY') return actionReason(row.answer)
    if (notify) row.notify = notify
    return row.answer ? '' : t('Проверка…')
  }

  async function check(view, actor, action) {
    const state = status()
    if (disposed || !state?.view || state.view.sessionId !== view.sessionId || state.view.role !== view.role ||
        state.view.revision !== view.revision) return { ok: false, code: 'STALE' }
    const code = restriction(state, actor?.id, action)
    if (code || state.practiceResult || !directAction(action)) return { ok: false, code: code || 'ACTION' }
    return probe(view, actor, action, true).promise
  }

  function destroy() {
    disposed = true
    clear()
  }
  update(status())
  return { update, reason, check, destroy }
}
