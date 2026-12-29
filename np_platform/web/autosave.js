import { encodeProject } from '../packages/project/index.js'

export const defaults = Object.freeze({ turns: true, travelSeconds: 30, keep: 10 })
export function policy(value) {
  const { turns, travelSeconds, keep } = value ?? {}
  if (typeof turns !== 'boolean' || ![0, 10, 30, 60, 120, 300].includes(travelSeconds) ||
      !Number.isInteger(keep) || keep < 1 || keep > 50)
    throw Error('Проверьте интервал и число копий от 1 до 50.')
  return { turns, travelSeconds, keep }
}

function turnEnded(before, view) {
  const last = view.journal?.at(-1)
  if (before.flow !== 'turns' || last?.revision !== view.revision) return false
  return ['endTurn', 'endTeam', 'skip'].includes(last.kind) ||
    last.kind === 'remove' && last.command?.actor === before.turns.current
}

// One installation, one ordered write queue, one timer per GM. Capture a commit
// synchronously before a second TLS command can change the world. Disk I/O may
// finish later and is always drained before the launcher exits.
export function autosaves({ store, options = defaults, configure = () => {}, secondMs = 1000 }) {
  const timers = new Set()
  let rules = policy(options), tail = Promise.resolve()
  const enqueue = operation => {
    const next = tail.then(operation)
    tail = next.catch(() => {})
    return next
  }

  function follow(game, alert) {
    let previous, changed = false, timer, project, buildId, lastWrite, disposed = false
    function cancel() {
      clearTimeout(timer)
      timer = null
    }
    function schedule() {
      if (!rules.travelSeconds || !changed || previous?.flow !== 'free' || disposed) return cancel()
      if (timer) return // periodic from the first edit, not a debounce on every step
      timer = setTimeout(() => {
        timer = null
        void save('travel').catch(() => {})
      }, rules.travelSeconds * secondMs)
      timer.unref()
    }
    function reset() { cancel(); schedule() }
    timers.add(reset)

    async function save(reason) {
      if (!previous || disposed) return
      const basis = previous
      const write = lastWrite = {}
      changed = false
      cancel()
      try {
        if (game.buildId !== buildId) {
          project = encodeProject(game.project())
          buildId = game.buildId
        }
        const data = { project, save: game.download(), name: game.name, revision: basis.revision, reason, room: basis.room }
        const keep = rules.keep
        const result = await enqueue(() => store.write(data, keep))
        if (lastWrite === write && !disposed) alert('')
        return result
      } catch {
        const message = 'Не удалось создать автосохранение. Проверьте свободное место и права на папку. Скачайте .npsave вручную.'
        if (lastWrite === write && !disposed && previous?.gameId === basis.gameId) {
          changed = true
          alert(message)
          schedule()
        }
        throw Error(message)
      }
    }

    // Observe the authoritative GM projection, not just commands from this browser.
    // The first status for a new session can be emitted before the controller installs
    // its source. Its journal belongs to the loaded game and must not be replayed.
    function observe({ view, connection, practice }) {
      if (disposed) return
      // Only this server-side observer needs the unfiltered end-of-turn entry.
      // Never replace the public host status when a guest is leading the game.
      if (!practice && connection === 'host' && view?.role === 'player') view = game.table.ownerView()
      const before = previous
      if (practice || view?.role !== 'gm' || !['host', 'local'].includes(connection)) {
        previous = null
        changed = false
        project = buildId = null
        cancel()
        return
      }
      const { revision, mode, turns } = view
      // The command session rotates on handoff. A pending Travel interval or
      // a failed write still belongs to the same game until open/replace.
      const gameId = game.table?.ownerGameId?.() ?? view.sessionId
      const library = (game.changesStamp ?? game.libraryStamp)
      const flow = mode?.flow ?? turns?.mode
      previous = { gameId, revision, flow, turns, library, room: connection === 'host' }
      if (!before || gameId !== before.gameId) {
        const baseline = previous
        queueMicrotask(() => { if (previous === baseline) baseline.library = (game.changesStamp ?? game.libraryStamp) })
        changed = false
        cancel()
        return
      }
      if (before.revision === revision && before.library === library) return
      changed = true
      if (rules.turns && revision > before.revision && turnEnded(before, view))
        void save('turn').catch(() => {})
      else if (rules.travelSeconds && before.flow === 'free' && flow !== 'free')
        void save('travel').catch(() => {})
      else schedule()
    }
    return {
      observe, save,
      moved() {
        if (previous && !disposed) { changed = true; schedule() }
      },
      close() { disposed = true; timers.delete(reset); cancel(); project = previous = null },
    }
  }

  return {
    follow,
    drain: () => tail,
    async list() { return { items: await enqueue(() => store.list()), options: { ...rules } } },
    read: id => enqueue(() => store.read(id)),
    update(value) {
      const next = policy(value)
      configure(next)
      rules = next
      for (const reset of timers) reset()
      return this.list()
    },
  }
}
