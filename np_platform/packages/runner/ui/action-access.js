import { t } from '../locale.js'
import { targets } from './widgets.js'

export const directAction = action => !action.input && !Object.keys(action.params).length
export const singleTarget = action => action.input?.kind === 'entity' && Object.keys(action.params).length === 1 &&
  Object.hasOwn(action.params, action.input.param) && !action.params[action.input.param].endsWith('?')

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
    case 'NO_TARGET': return t('Нет доступных целей для этого действия.')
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
  const cache = new Map(), candidates = new Map()
  const queue = [], background = []
  let stamp, disposed = false, running = 0, wake, refill = 0, remaining = 0

  function clear() {
    cache.clear()
    candidates.clear()
    clearTimeout(wake)
    wake = undefined
    for (const task of [...queue.splice(0), ...background.splice(0)]) task.finish()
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

  // Explicit choices and direct commands go first. Limit speculative entity
  // checks across the whole table, even when revisions change rapidly.
  function nextTask() {
    if (queue.length) return queue.shift()
    // Reserve a worker for a click even if two background replies are slow.
    if (!background.length || running >= 3) return
    const now = Date.now()
    if (now >= refill) {
      refill = now + 125
      remaining = 12
    }
    if (remaining > 0) {
      remaining--
      return background.shift()
    }
    wake ??= setTimeout(() => { wake = undefined; pump() }, refill - now)
  }

  async function pump() {
    if (running >= 3) return
    running++
    try {
      let task
      while ((task = nextTask())) {
        if (!task.valid()) { task.finish(); continue }
        try { task.finish(await api.check(task.command)) }
        catch { task.finish() }
      }
    } finally { running-- }
  }

  function record(view, actor, action) {
    const key = JSON.stringify([actor.id, action])
    if (cache.has(key)) return cache.get(key)
    const row = { id: actor.id, action: structuredClone(action), checks: new Map(), rejected: 0 }
    cache.set(key, row)
    row.valid = () => {
      const state = status()
      return !disposed && cache.get(key) === row && stamp === identity(state) && !restriction(state, row.id, row.action)
    }
    if (singleTarget(action)) {
      // Exactly the same candidates as the picker, including anonymous pieces.
      const type = action.params[action.input.param]
      if (!candidates.has(type)) candidates.set(type, new Set(targets(view, type, true).map(e => e.id)))
      row.targets = candidates.get(type)
      if (!row.targets.size) row.answer = { ok: false, code: 'NO_TARGET' }
    }
    return row
  }

  function publish(row, answer) {
    row.answer = answer
    // A transport failure leaves a manual retry available.
    const reason = answer.code === 'RETRY' ? '' : actionReason(answer)
    for (const notify of row.listeners?.values() ?? []) notify(reason)
    if (answer.code !== 'RETRY') row.listeners?.clear()
  }

  function probe(view, row, target, automatic = false) {
    const existing = row.checks.get(target)
    if (existing) {
      const index = automatic ? -1 : background.indexOf(existing)
      if (index >= 0) {
        queue.push(...background.splice(index, 1))
        queueMicrotask(pump)
      }
      return existing.promise
    }
    const args = row.targets ? { [row.action.input.param]: target } : {}
    const command = { sessionId: view.sessionId, revision: view.revision, requestId: crypto.randomUUID(),
      kind: 'action', actor: row.id, action: row.action.name, args }
    const task = { valid: row.valid, command }
    row.checks.set(target, task)
    task.promise = new Promise(finish => { task.finish = finish }).then(reply => {
      if (!row.valid()) return { ok: false, code: 'STALE' }
      const answer = typeof reply?.ok === 'boolean' ? reply : { ok: false, code: 'RETRY' }
      if (answer.code === 'RETRY') row.checks.delete(target)
      if (!row.targets) publish(row, answer)
      else if (!row.answer?.ok) {
        if (answer.ok || ['RETRY', 'STALE', 'SESSION', 'CONTROL', 'TURN', 'PAUSED'].includes(answer.code)) publish(row, answer)
        else if (++row.rejected === row.targets.size) publish(row, { ok: false, code: 'NO_TARGET' })
      }
      return answer
    })
    if (automatic) background.push(task)
    else queue.push(task)
    queueMicrotask(pump)
    return task.promise
  }

  // Stop as soon as one legal target is found. Never guess coordinates,
  // optional values, sets or extra arguments to open a command.
  async function scan(view, row) {
    row.started = true
    if (!row.targets) return probe(view, row)
    for (const id of row.targets) {
      if (row.answer || !row.valid()) break
      if (id !== row.id) await probe(view, row, id, true)
    }
    if (!row.answer && row.valid() && row.targets.has(row.id)) await probe(view, row, row.id, true)
  }

  function reason(actor, action, notify, channel = 'panel') {
    const state = status()
    const code = disposed ? 'SESSION' : restriction(state, actor?.id, action)
    if (code) return actionReason({ code })
    if (state.practiceResult) return state.practiceResult.text
    if (!directAction(action) && !singleTarget(action)) return ''
    const row = record(state.view, actor, action)
    if (!row.answer && !row.started) scan(state.view, row)
    if (row.answer && row.answer.code !== 'RETRY') return actionReason(row.answer)
    if (notify) (row.listeners ??= new Map()).set(channel, notify)
    return row.answer ? '' : t('Проверка…')
  }

  async function check(view, actor, action, args = {}) {
    const state = status()
    if (disposed || !state?.view || state.view.sessionId !== view.sessionId || state.view.role !== view.role ||
        state.view.revision !== view.revision) return { ok: false, code: 'STALE' }
    const code = restriction(state, actor?.id, action)
    if (code || state.practiceResult) return { ok: false, code: code || 'ACTION' }
    const single = singleTarget(action)
    if (!single && !directAction(action)) return { ok: false, code: 'ACTION' }
    const target = single ? args[action.input.param] : undefined
    if (Object.keys(args).length !== (single ? 1 : 0)) return { ok: false, code: 'ACTION' }
    const row = record(state.view, actor, action)
    if (single && !row.targets.has(target)) return { ok: false, code: 'ACTION' }
    return probe(state.view, row, target)
  }

  function destroy() {
    disposed = true
    clear()
  }
  update(status())
  return { update, reason, check, destroy }
}
