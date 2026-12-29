import { randomUUID } from 'node:crypto'

// Only one question is allowed at a time. A stale message cannot authorize a
// new operation. Main validates the sending frame before calling answer().
export function questionBridge(send) {
  let pending
  function answer(id, value) {
    if (!pending || pending.id !== id) return
    const { resolve } = pending
    pending = null
    resolve(value === true)
  }
  function cancel() {
    if (pending) answer(pending.id, false)
  }
  function confirm(message, detail, action, { cancel: back, section } = {}) {
    if (pending) return Promise.resolve(false)
    const id = randomUUID()
    return new Promise(resolve => {
      pending = { id, resolve }
      try { send(id, { message, detail, action, cancel: back, section }) }
      catch { cancel() }
    })
  }
  return { confirm, answer, cancel, get active() { return !!pending } }
}

// Re-read the unsaved work and table after an asynchronous decision. The
// old answer is not permission to close a different table or discard a turn
// received from a guest while the host was deciding.
export function exitState(game, modified) {
  const { connection, view } = game?.table.status() ?? { connection: 'offline' }
  const reasons = []
  if (modified) reasons.push('В редакторе есть несохранённые изменения.')
  if (game?.needsProject) reasons.push('Для открытия сохранения нужен проект .npprj. Сохраните его в «Ведущий» → «Правила партии».')
  else if (game?.dirty) reasons.push('В партии есть несохранённые действия.')
  if (connection === 'host') reasons.push('Комната ведущего закроется. Игроки отключатся.')
  return { detail: reasons.join('\n'), connection, session: view?.sessionId, revision: view?.revision }
}

export async function confirmExit(read, confirm) {
  let state = read()
  let changed = false
  while (state.detail) {
    const prefix = changed ? 'За это время стол изменился. Проверьте, можно ли завершить работу.\n\n' : ''
    if (!await confirm('Выйти из приложения?', prefix + state.detail, 'Выйти',
      { section: 'NP', cancel: 'Вернуться' })) return false
    const latest = read()
    if (latest.session === state.session && latest.revision === state.revision &&
        latest.connection === state.connection && latest.detail === state.detail) return true
    changed = true
    state = latest
  }
  return true
}
