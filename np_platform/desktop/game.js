import { createHash, randomBytes } from 'node:crypto'
import { readSave, writeSave, buildProject, encodeSave, decodeSave, decodeProject } from '../packages/project/index.js'
import { prepareParty, partyBytes, partySnapshot } from './party-state.js'
import { createRunnerService } from '../packages/runner/index.js'
import { options as roomOptions } from '../packages/runner/src/channel.js'
import { presenceOp, intermissionDenial } from '../packages/runner/src/presence.js'
import { exchangeRequest } from '../packages/runner/src/exchange.js'
import { roomServices } from './room-services.js'
import { readRoomReport } from './priority-desk.js'
import { receiveTransfer } from './host-transfer.js'
import { receiveCopy } from './material-files.js'
import { openPractice } from './practice.js'
import { editions } from './edition.js'
import { excursion } from './excursion.js'
import { generatorAssets, manageGenerators } from './generator-library.js'

// У сессии есть одна неизменная сборка. Смена выделенной игры в библиотеке
// и любые правки в Maker не могут изменить идентификатор активного сохранения.
export function gameController({ onChange, runner = createRunnerService, storage = {} } = {}) {
  let practice = null, current = null, away = null, generation = 0
  const writes = new Set()
  let receiving = false
  const services = roomServices({
    storage, table: () => table, home: () => current, away: () => away,
    flush: () => Promise.all([...writes]), stop: close,
    resetLibrary(home, author) {
      const { stamp } = manageGenerators(home, away, 'catalog', {})
      return editLibrary(home, 'reset', { stamp, reuseAssets: true }, author)
    },
    install(next, workshopSeat) {
      table.replace(next.session, next.build, () => {
        editing.clear()
        changeEdition(next)
      }, workshopSeat ? { keepLeader: true, notice: '', ...(workshopSeat.host ? { workshop: true } : { workshopSeat }) }
        : { keepLeader: true, notice: 'Приоритеты пакетов изменены. Подтвердите назначения персонажей.' })
    },
  })
  const table = runner({ extensions: services.extensions, onChange: status => { if (!practice) onChange?.(status) } })
  const controls = { ...table, dispatch: command => {
    if (['excursion', 'replaceTrip', 'returnTrip'].includes(command?.kind)) return changeLocation(command)
    return table.dispatch(command)
  } }
  // A matching campaign is needed to open the saved progress. While its
  // export is outstanding, keep the exact saved revision and file identity.
  let checkpoint
  const digest = bytes => createHash('sha256').update(bytes).digest('hex')
  function changeEdition(next) {
    current = next
    checkpoint = undefined
    generation++
    services.publish()
  }

  const editing = editions(() => {
    services.requireActive()
    const host = requireHost()
    if (away) throw Error('Для смены правил вернитесь к кампании.')
    return host
  }, table, changeEdition)

  function stopPractice() {
    editing.clear()
    away = null
    generation++
    practice?.close()
    practice = null
  }

  function close(reason) {
    stopPractice()
    current = null
    checkpoint = undefined
    services.dispose()
    return table.close(reason)
  }

  async function train(source, options = {}) {
    available()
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
    if (turn !== generation || services.extensions.frozen() || receiving || before.connection !== after.connection ||
        before.view?.sessionId !== after.view?.sessionId || before.view?.revision !== after.view?.revision) {
      next.close()
      throw Error('Стол изменился. Проверьте партию перед запуском тренировки.')
    }
    stopPractice()
    practice = next
    current = null
    services.dispose()
    table.close()
    const status = practice.table.status()
    onChange?.(status)
    return status
  }

  function available() {
    services.requireActive()
    if (receiving) throw Error('Дождитесь окончания передачи партии.')
  }

  function compile(source) {
    try { return buildProject(source) }
    catch (error) { services.failed(error); throw error }
  }

  function start(basis, state, seed, source = current?.source, sample) {
    available()
    return activate(prepareParty({ source, basis, state, seed, sample }))
  }

  function activate({ home, trip }) {
    // Publish the new metadata together with the first world update. In
    // particular an autosave observer must never see the previous project.
    stopPractice()
    current = home
    away = trip
    services.begin()
    const status = trip ? table.open(trip.session, trip.build, { excursion: trip.details }) :
      table.open(home.session, home.build)
    checkpoint = { stamp: revision() }
    return status
  }

  function revision() {
    // A handoff rotates the command session even when the saved game is unchanged.
    const { revision } = (away ?? current).session.view('gm')
    return current.changes.revision + '/' + (current.libraryStamp ?? '') + '/' + (away ? (table.ownerGameId?.() ?? away.session.view('gm').sessionId) + '/' : '') + revision
  }

  function generators(op, payload = {}) {
    const home = requireHost()
    const { view, me, members } = table.status()
    if (view?.role !== 'gm') throw Error('Библиотекой вылазок управляет действующий ведущий.')
    const author = members.find(member => member.id === me)?.name ?? 'Ведущий'
    return editLibrary(home, op, payload, author)
  }

  function editLibrary(home, op, payload, author) {
    available()
    return manageGenerators(home, away, op, payload, next => {
      next.changes = home.changes.fork()
      next.changes.library({ templates: next.library?.templates ?? next.build.generators ?? [], author })
      partyBytes(next, away)
      current = next
      generation++
      services.publish()
      if (table.refreshExtras) table.refreshExtras()
      else onChange?.(table.status())
    })
  }

  // Host-only, outside the rules protocol. Remote commands go directly to
  // the active Engine and cannot create, replace or inspect side sessions.
  function changeLocation(cmd) {
    const { view, connection, intermission } = table.status()
    if (intermission) return intermissionDenial()
    if (!current || !['host', 'local'].includes(connection) || view?.role !== 'gm')
      return { ok: false, code: 'FORBIDDEN', message: 'Только для ведущего на компьютере владельца.' }
    if (cmd.sessionId !== view.sessionId || cmd.revision !== view.revision ||
        typeof cmd.requestId !== 'string' || !cmd.requestId)
      return { ok: false, code: 'STALE', message: 'Стол изменился. Проверьте состав и повторите выбор.', view }
    try {
      available()
      if (cmd.kind === 'excursion' || cmd.kind === 'replaceTrip') {
        if (away && cmd.kind !== 'replaceTrip') throw Error('Сначала вернитесь к кампании.')
        if (!away && cmd.kind === 'replaceTrip') throw Error('Вылазка уже завершена.')
        const assets = generatorAssets(current, away, cmd.assets)
        const trip = excursion(current, cmd.options, undefined, assets, away?.session.view('gm'))
        if (cmd.options.template || current.library) partyBytes(current, trip)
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

  async function takeOver({ id, host }, sessionId) {
    if (receiving || !services.extensions.canHost()) throw Error('Передача хоста недоступна на этом компьютере.')
    const config = roomOptions(host, true)
    const turn = generation
    const expected = () => {
      const status = table.status()
      if (generation !== turn || status.connection !== 'client' || status.view?.sessionId !== sessionId ||
          status.extras?.move?.id !== id || status.extras.move.to !== status.me)
        throw Error('Предложение о передаче недоступно.')
    }
    expected()
    receiving = true
    try {
      const address = await table.probeHost(config)
      expected()
      let next
      await receiveTransfer({
        root: storage.root, id,
        exchange: (op, payload) => table.exchange('move.' + op, payload, sessionId),
        async verify({ project, save }) {
          expected()
          const source = decodeProject(project, 'campaign.npprj')
          const basis = buildProject(source)
          next = prepareParty({ source, basis, state: decodeSave(save, basis) })
          await table.probeHost(address)
          expected()
        },
      })
      // The reply itself closes the old connection. Its disappearance after
      // receipt is normal. An explicit local close still cancels auto-start.
      if (generation !== turn) throw Error('Партия передана. Загрузите копию из папки transfers.')
      activate(next)
      try { await table.host({ ...config, ...address }) }
      catch { throw Error('Партия передана и открыта локально. Откройте комнату заново на свободном порту.') }
      return { ok: true }
    } finally { receiving = false }
  }

  // UI operations never expose the low-level block or handshake methods.
  // Local downloads return bytes directly to the trusted file/HTTP adapter.
  async function exchange(op, payload = {}, sessionId) {
    if (presenceOp(op)) {
      if (practice) return practice.presence(op, payload, sessionId)
      return table.exchange(op, payload, sessionId)
    }
    if (practice) throw Error('В тренировке материалы комнаты недоступны.')
    // Runner binds these operations to the active seat and rechecks every
    // chunk. Do not copy the full game view or portraits for each 48 KiB.
    if (typeof op === 'string' && /^(?:upload\.(?:begin|chunk|cancel)|music\.(?:set|clear|play|chunk))$/.test(op))
      return table.exchange(op, payload, sessionId)
    const status = table.status()
    const { payload: data } = exchangeRequest(op, payload, sessionId, status.view?.sessionId)
    const guest = status.connection === 'client'
    const send = (method, body) => table.exchange(method, body, sessionId)
    if (op === 'move.receive') return takeOver(data, sessionId)
    if (op === 'copy.receive') {
      if (!guest) throw Error('Для получения копии нужно подключиться к комнате.')
      return receiveCopy({ id: data.id, exchange: (method, body) => send('copy.' + method, body) })
    }
    if (guest && ['report.open', 'report.read'].includes(op)) return readRoomReport(send)
    // Local confirmation intentionally changes the command session. Do not
    // consider its success a stale response or pass a file through JSON RPC.
    if (!guest && ['changes.open', 'changes.export', 'workshop.apply', 'packs.confirm', 'packs.answer'].includes(op)) {
      const seat = table.members().find(row => row.host)
      if (!seat || seat.id !== status.me) throw Error('Сначала откройте кампанию.')
      return services.extensions.exchange({ ...seat, sessionId }, op, data)
    }
    if (!/^(?:player\.view|portal\.vote|workshop\.(?:list|access|preview|apply|import|cancel)|copy\.(?:selection|request|preview|grant|revoke|decline)|move\.(?:offer|cancel)|packs\.(?:list|preview|proposal|confirm|answer)|changes\.(?:list|undo|exclude|capture|preview|checkpoint|answer)|report\.(?:open|read|retry))$/.test(op))
      throw Error('Неизвестная операция с материалами комнаты.')
    return send(op, data)
  }

  return {
    get table() { return practice?.table ?? controls },
    train, generators, exchange,
    get transferring() { return receiving || services.extensions.frozen() },
    flush: () => Promise.all([...writes, services.wait()]),
    get libraryStamp() { return current?.libraryStamp },
    get changesStamp() {
      if (current?.workshop || current?.imports) return current.build.id + '/' + generation + '/' + (current.libraryStamp ?? '') + '/' + current.changes.revision
      if (!current?.changes.revision) return current?.libraryStamp
      return (current.libraryStamp ?? '') + '/' + current.changes.revision
    },
    get dirty() {
      return !!current && (!!checkpoint?.pending || revision() !== checkpoint?.stamp)
    },
    get needsProject() { return !!current && !!checkpoint?.pending },
    // A Maker draft can be overwritten after a successful save, even while
    // Runner is hidden. Recheck the approved local file before discarding it.
    watchSave(path, available) {
      if (current && checkpoint) checkpoint.project = { path, available }
    },
    get hasSaveCheck() { return writes.size > 0 || !!(current && checkpoint?.project) },
    async verifySave() {
      if (writes.size) await Promise.allSettled([...writes])
      const saved = checkpoint, home = current
      if (!home || !saved?.project || saved.pending || revision() !== saved.stamp) return
      if (!await saved.project.available() && saved === checkpoint && current === home &&
          revision() === saved.stamp) {
        saved.pending = { path: saved.project.path, digest: digest(partyBytes(home, away)) }
      }
    },
    confirmProject(path, bytes) {
      const pending = checkpoint?.pending
      if (!current || !pending || pending.path !== path) return false
      if (!bytes || digest(bytes) !== pending.digest) {
        checkpoint = undefined
        return false
      }
      delete checkpoint.pending
      return true
    },
    get name() { return current?.build.name },
    get editionId() { return requireHost().build.id.slice(0, 10) },
    get buildId() { return requireHost().basis.id },
    get id() { return current?.build.projectId },
    play(source, options = {}) {
      return start(compile(source), undefined, options.seed, structuredClone(source), options.sample)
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
    download() { return partyBytes(requireHost(), away) },
    // Validate the archived project, state and any excursion together before
    // opening the table. The previous session remains intact on any failure.
    recover(source, bytes) {
      const build = compile(source)
      return start(build, decodeSave(bytes, build), undefined, structuredClone(source))
    },
    restore(bytes) {
      const { basis: build, source, sample } = requireHost()
      return start(build, decodeSave(bytes, build), undefined, source, sample)
    },
    async save(path, checkProject) {
      const base = requireHost()
      const state = partySnapshot(base, away)
      const stamp = revision()
      available()
      const write = writeSave(path, base.basis, state).then(async () => {
        if (base === current) checkpoint = undefined
        const missing = checkProject && !await checkProject()
        if (base === current) {
          checkpoint = missing
            ? { stamp, pending: { path, digest: digest(encodeSave(base.basis, state)) } }
            : { stamp }
        }
        if (base === current && checkProject) checkpoint.project = { path, available: checkProject }
        return missing ? { path, needsProject: true } : { path }
      })
      writes.add(write)
      try { return await write } finally { writes.delete(write) }
    },
    async load(path) {
      const base = requireHost()
      const before = table.status().view
      const stamp = revision()
      const state = await readSave(path, base.basis)
      const after = table.status().view
      if (base !== current || revision() !== stamp || !after || before.sessionId !== after.sessionId || before.revision !== after.revision)
        throw Error('Состояние изменилось во время чтения. Повторите загрузку.')
      return start(base.basis, state, undefined, base.source, base.sample)
    },
    close,
  }
}
