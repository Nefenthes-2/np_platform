import { randomBytes } from 'node:crypto'
import { readSave, writeSave, buildProject, encodeSave, decodeSave } from '../packages/project/index.js'
import { createSession } from '../packages/engine/index.js'
import { createRunnerService } from '../packages/runner/index.js'
import { openPractice } from './practice.js'
import { editions } from './edition.js'
import { excursion, restoreExcursion } from './excursion.js'
import { generatorAssets, manageGenerators, restoreLibrary, saveLibrary } from './generator-library.js'

// У сессии есть одна неизменная сборка. Смена выделенной игры в библиотеке
// и любые правки в Maker не могут изменить идентификатор активного сохранения.
export function gameController({ onChange, runner = createRunnerService } = {}) {
  let practice = null, current = null, away = null, generation = 0
  const table = runner({ onChange: status => { if (!practice) onChange?.(status) } })
  const controls = { ...table, dispatch: command => {
    if (['excursion', 'replaceTrip', 'returnTrip'].includes(command?.kind)) return changeLocation(command)
    return table.dispatch(command)
  } }
  let storedRevision = 0
  const editing = editions(() => {
    const host = requireHost()
    if (away) throw Error('Для смены правил вернитесь к кампании.')
    return host
  }, table, next => {
    current = next
    storedRevision = -1
  })

  function stopPractice() {
    editing.clear()
    away = null
    generation++
    practice?.close()
    practice = null
  }

  function close() {
    stopPractice()
    current = null
    storedRevision = 0
    return table.close()
  }

  async function train(source, options = {}) {
    const turn = ++generation
    const active = practice?.table ?? table
    const before = active.status()
    const resume = practice?.holdOpponent()
    let next
    try {
      next = await openPractice(buildProject(source), {
        opponent: options.opponent,
        seed: options.seed ?? randomBytes(4).readUInt32LE(),
        change: onChange ?? (() => {}), leave: close,
      })
    } finally { resume?.() }
    const after = active.status()
    if (turn !== generation || before.connection !== after.connection ||
        before.view?.sessionId !== after.view?.sessionId || before.view?.revision !== after.view?.revision) {
      next.close()
      throw Error('Стол изменился. Проверьте партию перед запуском тренировки.')
    }
    stopPractice()
    practice = next
    current = null
    table.close()
    const status = practice.table.status()
    onChange?.(status)
    return status
  }

  function start(build, state, seed, source = current?.source, sample) {
    if (!build.scene.participants.length) throw Error('В кампании нет участников. Добавьте их в NP Maker.')
    const { excursion: side, generatorLibrary, ...base } = state ?? {}
    const session = createSession(build, state === undefined
      ? { seed: seed ?? randomBytes(4).readUInt32LE() } : { state: base })
    const next = { build, session, source, sample }
    const assets = restoreLibrary(next, generatorLibrary, side?.options?.template)
    const trip = side === undefined ? null : restoreExcursion(next, side, assets)
    // Старое состояние остаётся рабочим, если сборка или снимок не прошли проверку.
    stopPractice()
    const status = trip ? table.open(trip.session, trip.build, { excursion: trip.details }) : table.open(session, build)
    current = next
    away = trip
    storedRevision = revision()
    return status
  }

  function revision() {
    // A handoff rotates the command session even when the saved game is unchanged.
    const { revision } = (away ?? current).session.view('gm')
    return (current.libraryStamp ?? '') + '/' + (away ? (table.ownerGameId?.() ?? away.session.view('gm').sessionId) + '/' : '') + revision
  }

  function snapshot(home = current, trip = away) {
    const state = home.session.save()
    if (trip) state.excursion = { version: 1, options: trip.details.options, state: trip.session.save() }
    return saveLibrary(state, home, trip)
  }

  function generators(op, payload = {}) {
    return manageGenerators(requireHost(), away, op, payload, next => {
      // Check the combined save budget before accepting a new library.
      encodeSave(next.build, snapshot(next))
      current = next
      generation++
      onChange?.(table.status())
    })
  }

  // Host-only, outside the rules protocol. Remote commands go directly to
  // the active Engine and cannot create, replace or inspect side sessions.
  function changeLocation(cmd) {
    const { view, connection } = table.status()
    if (!current || !['host', 'local'].includes(connection) || view?.role !== 'gm')
      return { ok: false, code: 'FORBIDDEN', message: 'Только для ведущего на компьютере владельца.' }
    if (cmd.sessionId !== view.sessionId || cmd.revision !== view.revision ||
        typeof cmd.requestId !== 'string' || !cmd.requestId)
      return { ok: false, code: 'STALE', message: 'Стол изменился. Проверьте состав и повторите выбор.', view }
    try {
      if (cmd.kind === 'excursion' || cmd.kind === 'replaceTrip') {
        if (away && cmd.kind !== 'replaceTrip') throw Error('Сначала вернитесь к кампании.')
        if (!away && cmd.kind === 'replaceTrip') throw Error('Вылазка уже завершена.')
        const assets = generatorAssets(current, away, cmd.assets)
        const trip = excursion(current, cmd.options, undefined, assets, away?.session.view('gm'))
        if (cmd.options.template || current.library) encodeSave(current.build, snapshot(current, trip))
        const status = table.replace(trip.session, trip.build, () => { away = trip }, {
          excursion: trip.details, notice: away ? 'Ведущий сменил карту вылазки.' :
            'Ведущий открыл вылазку. Основная партия приостановлена.',
        })
        return { ok: true, view: status.view }
      }
      if (!away) throw Error('Вылазка уже завершена.')
      // The former session was kept alive with its exact assignments.
      // Rotate its id so a request sent before the trip cannot commit now.
      current.session.resume()
      const status = table.replace(current.session, current.build, () => { away = null }, {
        notice: 'Ведущий вернул группу к кампании.',
      })
      return { ok: true, view: status.view }
    } catch (error) {
      return { ok: false, code: 'LOCATION', message: error.message, view }
    }
  }

  function requireHost() {
    if (!current || !['local', 'host'].includes(table.status().connection))
      throw Error('Сначала откройте нужную кампанию как ведущий.')
    return current
  }

  return {
    get table() { return practice?.table ?? controls },
    train, generators,
    get libraryStamp() { return current?.libraryStamp },
    get dirty() {
      return !!current && revision() !== storedRevision
    },
    get name() { return current?.build.name },
    get editionId() { return requireHost().build.id.slice(0, 10) },
    get buildId() { return requireHost().build.id },
    get id() { return current?.build.projectId },
    play(source, options = {}) {
      return start(buildProject(source), undefined, options.seed, structuredClone(source), options.sample)
    },
    project() { return structuredClone(requireHost().source) },
    editionInfo: editing.info,
    compareSample: () => {
      const { source, sample } = requireHost()
      if (!sample) throw Error('Для этой кампании нет встроенного примера смены правил.')
      return editing.preview(sample.create(source))
    },
    compareEdition: source => editing.preview(source),
    comparePrevious: () => editing.preview(null, true),
    applyEdition: editing.apply,
    // Downloading a file cannot confirm a durable write on the user's machine.
    download() { return encodeSave(requireHost().build, snapshot()) },
    // Validate the archived project, state and any excursion together before
    // opening the table. The previous session remains intact on any failure.
    recover(source, bytes) {
      const build = buildProject(source)
      return start(build, decodeSave(bytes, build), undefined, structuredClone(source))
    },
    restore(bytes) {
      const { build, source, sample } = requireHost()
      return start(build, decodeSave(bytes, build), undefined, source, sample)
    },
    async save(path) {
      const base = requireHost()
      const state = snapshot()
      const stamp = revision()
      await writeSave(path, base.build, state)
      if (base === current) storedRevision = stamp
      return { path }
    },
    async load(path) {
      const base = requireHost()
      const before = table.status().view
      const state = await readSave(path, base.build)
      const after = table.status().view
      if (base !== current || !after || before.sessionId !== after.sessionId || before.revision !== after.revision)
        throw Error('Состояние изменилось во время чтения. Повторите загрузку.')
      return start(base.build, state, undefined, base.source, base.sample)
    },
    close,
  }
}
