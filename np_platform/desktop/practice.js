import { randomBytes } from 'node:crypto'
import { createSession } from '../packages/engine/index.js'
import { createRunnerService } from '../packages/runner/index.js'

// A private table on the loopback interface. The visible participant uses the
// normal TLS client. No host state, editor or administrative methods cross the bridge.
export async function openPractice(build, { seed, change, leave, opponent }) {
  const host = createRunnerService()
  const heroes = (build.scene.practice ?? build.scene.participants).filter(id => !build.scene.hidden?.includes(id))
  if (!heroes.length) throw Error('Для тренировки нужны участники.')
  let ready, fail, live = false, pending, timer, outcome, checked
  const rounds = []
  const assigned = new Promise((resolve, reject) => { ready = resolve; fail = reject })
  const guest = createRunnerService({ onChange(status) {
    if (live) return change(withBadge(status))
    if (status.connection === 'client' && heroes.every(id => {
      const entity = status.view.entities[id]
      return entity?.assigned ?? entity?.controlled
    })) ready()
    else if (status.connection === 'disconnected') fail(Error('Не удалось подключиться к тренировочному столу.'))
  } })
  function withBadge(status) {
    const result = { ...status, practice: true }
    if (!opponent || !live || !status.view) return result
    const { view } = status
    const { actor, duration } = opponent
    if (pending && view.revision !== pending.revision) {
      clearTimeout(timer)
      const last = view.journal.at(-1)
      if (view.sessionId === pending.sessionId && view.revision === pending.revision + 1 &&
          last?.revision === view.revision && last.kind === 'endTurn' && last.actor === actor) {
        const events = opponent.report(pending.before, view)
        if (events.length) rounds.push({ revision: view.revision, actor, events })
      }
      pending = null
    }
    // The scenario chooses when it is finished. Show only text already
    // available on the player's sheet, attached to the actual last action.
    if (!outcome && opponent.result && checked !== view.revision) {
      const gm = host.status().view
      if (gm.revision === view.revision) {
        checked = view.revision
        const text = opponent.finished(gm) && opponent.result(view)
        if (typeof text === 'string' && text) outcome = { text, revision: view.revision }
      }
    }
    if (outcome) result.practiceResult = { ...outcome }
    if (!pending && view.turns.current === actor) {
      const delay = outcome || opponent.finished(host.status().view) ? 0 : duration
      const turn = pending = { before: view, sessionId: view.sessionId, revision: view.revision, until: Date.now() + delay }
      schedule(turn)
    }
    if (pending && status.intermission) {
      clearTimeout(timer)
      pending.remaining ??= Math.max(0, pending.until - Date.now())
    } else if (pending) {
      if (pending.remaining != null && !pending.failed) {
        pending.until = Date.now() + pending.remaining
        delete pending.remaining
        if (!pending.holds) schedule(pending)
      }
      result.practiceTurn = { actor, until: pending.until, failed: !!pending.failed }
    }
    if (rounds.length) result.practiceReports = structuredClone(rounds)
    return result
  }
  function schedule(turn) {
    timer = setTimeout(() => {
      if (!live || pending !== turn || turn.holds || turn.remaining != null) return
      if (host.status().intermission) {
        turn.remaining = 0
        return
      }
      try {
        const reply = host.dispatch({ kind: 'endTurn', actor: opponent.actor, sessionId: turn.sessionId, revision: turn.revision })
        if (reply.ok) return
      } catch { /* Do not leave a permanent spinner if the host rejects a turn. */ }
      turn.failed = true
      if (live) change(withBadge(guest.status()))
    }, Math.max(0, turn.until - Date.now()))
  }

  // Opening a replacement table is asynchronous. Let a pending AI turn wait
  // for that operation, without discarding the old game on a failed launch.
  function holdOpponent() {
    const turn = pending
    if (!turn || turn.failed) return
    turn.holds = (turn.holds ?? 0) + 1
    clearTimeout(timer)
    return () => {
      if (--turn.holds === 0 && live && turn === pending) schedule(turn)
    }
  }

  function close() {
    live = false
    clearTimeout(timer)
    pending = null
    rounds.length = 0
    guest.close()
    host.close()
  }
  let timeout
  try {
    host.open(createSession(build, { seed }), build)
    const password = randomBytes(24).toString('hex')
    const { endpoint } = await host.host({ host: '127.0.0.1', port: 0, name: 'Тренировка', password })
    const { me } = await guest.join({ ...endpoint, name: 'Игрок', password })
    for (const actor of heroes) {
      const result = host.dispatch({ kind: 'assign', actor, player: me })
      if (!result.ok) throw Error(result.message || 'Не удалось назначить персонажа.')
    }
    timeout = setTimeout(() => fail(Error('Не удалось получить персонажей. Откройте тренировку ещё раз.')), 8000)
    await assigned
    live = true
    return {
      close, holdOpponent, presence: guest.exchange,
      table: {
        status: () => withBadge(guest.status()),
        check: guest.check, dispatch: guest.dispatch, sendChat: guest.sendChat, leave,
        reconnect: async () => withBadge(await guest.reconnect()),
      },
    }
  } catch (error) {
    close()
    throw error
  } finally { clearTimeout(timeout) }
}
