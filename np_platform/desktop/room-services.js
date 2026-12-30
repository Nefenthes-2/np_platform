import { gameWorkshop } from './workshop.js'
import { randomUUID } from 'node:crypto'
import { copyDesk } from '../packages/runner/src/copy-desk.js'
import { encodeProject } from '../packages/project/index.js'
import { partyBytes, selectedMaterial, previewSelection } from './party-state.js'
import { portalVotes } from './portal-votes.js'
import { priorityDesk } from './priority-desk.js'
import { hostTransfer } from './host-transfer.js'
import { writeCheckpoint } from './material-files.js'
import { prepareParameterUndo } from './parameter-undo.js'

const forbidden = () => { throw Error('Эта операция недоступна для вашей роли.') }
const stale = () => { throw Error('Партия изменилась. Проверьте стол и повторите выбор.') }
const stopped = 'Выполняется передача хоста. Дождитесь её завершения.'
const title = value => String(value).replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ').trim().slice(0, 240)

// All callers come from Runner's seat resolution, never from the renderer's
// payload. The same gates apply to a local GM, remote GM and former owner.
export function roomServices({ storage, table, home, away, install, resetLibrary, stop, flush }) {
  const people = () => table().members?.() ?? []
  const notify = () => table().refreshExtras?.()
  const votes = portalVotes({ session: () => (away() ?? home()).session, people, notify })
  const piles = priorityDesk({ root: storage.root, openPath: storage.openPath, home, away, people, install, notify })
  const workshop = gameWorkshop({ home, away, people, install, proposePack: piles.proposePack,
    takeUpload: (...args) => table().takeUpload(...args) })
  let copies, move, request, writing, checkpoint, game, closed
  const canHost = () => !!storage.root && storage.canHost !== false

  function snapshot() {
    const current = home()
    const { sessionId, revision } = (away() ?? current).session.view('gm')
    const members = people()
    return { sessionId, revision, buildId: current.basis.id, title: title(current.basis.name),
      version: title(current.basis.version), gmId: members.find(p => p.gm)?.id,
      hostId: members.find(p => p.host)?.id,
      stamp: JSON.stringify([current.build.id, current.changes.revision, current.libraryStamp]) }
  }

  function capture() {
    return { project: encodeProject(home().source), save: partyBytes(home(), away()) }
  }

  function produce({ kind, keys }) {
    const current = home()
    const name = 'NP-' + current.basis.id.slice(0, 12)
    if (kind === 'project') return { bytes: encodeProject(current.source), name: name + '.npprj' }
    if (kind === 'save') return { bytes: partyBytes(current, away()), name: name + '.npsave' }
    if (kind === 'pack') return selectedMaterial(current, { keys })
    forbidden()
  }

  function reset() {
    votes.clear()
    workshop.clear()
    request = undefined
    piles.clear()
    copies?.clear()
    move?.clear()
  }

  function dispose() {
    votes.clear()
    workshop.clear()
    copies?.dispose()
    move?.dispose()
    piles.release()
    copies = move = request = checkpoint = game = undefined
    closed = false
  }

  function begin() {
    dispose()
    closed = false
    const scope = game = randomUUID()
    piles.publish()
    copies = copyDesk({ people, produce, snapshot, notify })
    move = hostTransfer({ root: canHost() ? storage.root : undefined, people, snapshot, capture, notify,
      async flush() {
        await writing
        await flush()
        return storage.flush?.()
      },
      committed() {
        // Leave the fence in force until the reply has passed through the
        // transport. A late task cannot tear down a freshly opened game.
        closed = true
        setImmediate(() => { if (scope === game) stop('transferred') })
      },
    })
  }

  // A spectator receives only public seat IDs for visible characters. Do not
  // copy the private assignment ledger, disconnected saves or hot-seat names.
  const controlCache = new WeakMap()
  function visibleControllers(view, members) {
    const session = (away() ?? home()).session
    const { sessionId, revision } = view
    let controls = controlCache.get(session)
    if (!controls || controls.sessionId !== sessionId || controls.revision !== revision) {
      const gm = session.view('gm')
      if (gm.sessionId !== sessionId || gm.revision !== revision) return
      controls = { sessionId, revision, assignments: gm.assignments, pending: new Set(gm.pending) }
      controlCache.set(session, controls)
    }
    const ids = new Set(members.map(member => member.id))
    const result = Object.create(null)
    for (const actor of view.roster ?? []) {
      if (!view.entities[actor] || view.entities[actor].anonymous || controls.pending.has(actor)) continue
      const seat = controls.assignments?.[actor]
      if (ids.has(seat)) result[actor] = seat
    }
    if (Object.keys(result).length) return result
  }

  function summary(seat, view) {
    if (!game || !home()) return
    const extras = {}
    const poll = votes.summary(seat, view)
    if (poll) extras.portal = poll
    const packs = piles.summary(seat, view)
    if (packs) extras.packs = packs
    if (seat.gm) {
      if (!away()) extras.workshop = workshop.summary(view)
      const { count, revision } = home().changes
      extras.changes = { count, revision, away: !!away(), ...(checkpoint && { checkpoint: { ...checkpoint } }) }
    }
    const online = people()
    if (online.length > 1 || table().inRoom?.()) {
      if (!seat.gm) {
        const confirmed = visibleControllers(view, online)
        if (confirmed) extras.controllers = confirmed
      }
      extras.copies = copies.status(seat.id)
      extras.move = move.status(seat.id)
      if (seat.host) {
        extras.hosts = online.filter(member => member.canHost && !member.host).map(p => p.id)
        if (request) extras.checkpoint = { ...request }
      }
    }
    return extras
  }

  function resultOfSave(ok) {
    checkpoint = { time: Math.max(Date.now(), (checkpoint?.time ?? 0) + 1), ok }
    notify()
  }

  async function saveHere() {
    const scope = game
    if (writing) throw Error('Запись уже выполняется.')
    if (!storage.checkpoint && !storage.root) throw Error('На этом компьютере недоступна папка сохранений.')
    try {
      writing = Promise.resolve(storage.checkpoint ? storage.checkpoint() : writeCheckpoint(storage.root, capture()))
      await writing
      if (scope === game) resultOfSave(true)
    } catch {
      if (scope === game) resultOfSave(false)
      throw Error('Не удалось записать контрольное сохранение. Проверьте папку данных NP.')
    } finally { writing = undefined }
  }

  async function changes(seat, op, data) {
    if (op === 'changes.answer') {
      if (!seat.host) forbidden()
      if (!request || request.id !== data.id || typeof data.approve !== 'boolean') stale()
      request = undefined
      if (data.approve) await saveHere()
      else resultOfSave(false)
      return { ok: true }
    }
    if (!seat.gm) forbidden()
    const current = home()
    const { changes: model, session, build } = current
    if (op === 'changes.checkpoint') {
      if (seat.host) await saveHere()
      else if (!request) {
        request = { id: randomUUID(), fromName: seat.name, revision: snapshot().revision }
        notify()
      }
      return { pending: !seat.host }
    }
    if (op === 'changes.list') {
      const templates = away() ? [] : model.templates(session.view('gm'))
      return { revision: model.revision, items: model.list(), templates, history: model.history()?.events ?? [] }
    }
    if (model.revision !== data.revision) stale()
    if (op === 'changes.preview') return previewSelection(current, data.keys)
    if (op === 'changes.export' || op === 'changes.open') {
      if (!seat.host) forbidden()
      return selectedMaterial(current, data)
    }
    if (op === 'changes.undo') {
      const plan = model.undo(data.key)
      if (plan.kind === 'library') resetLibrary(current, seat.name)
      else if (away()) throw Error('Для этой операции вернитесь к кампании.')
      else if (plan.kind === 'parameter') {
        const { body, sessionId, revision } = prepareParameterUndo(session, plan, build)
        const result = table().gmCommand(body, sessionId, revision)
        if (!result.ok) throw Error(result.message || 'Не удалось вернуть значение параметра.')
      } else {
        model.remove(data.key, data.revision, seat.name)
        piles.publish()
        notify()
      }
      return { ok: true }
    }
    // A too-large template must not leave the current party unsaveable.
    const next = model.fork()
    if (op === 'changes.exclude') next.exclude(data.key, data.excluded, seat.name)
    else if (op === 'changes.capture') {
      next.capture({ id: data.id, label: data.label, author: seat.name, view: session.view('gm'), away: !!away() })
    } else forbidden()
    partyBytes({ ...current, changes: next }, away())
    current.changes = next
    piles.publish()
    notify()
    return { ok: true }
  }

  function requireActive() {
    if (closed || move?.frozen()) throw Error(stopped)
  }

  // A read-only Engine projection, drawn without switching seats. No access
  // to another person's chat, files, invitation, or private sketchbook.
  function playerView(seat, { player, revision }) {
    const seats = people()
    if (!seat.gm || !seats.some(m => m.id === seat.id && m.gm)) forbidden()
    const session = (away() ?? home()).session
    const gm = session.view('gm')
    if (revision !== gm.revision) stale()
    if (player !== null) {
      if (typeof player !== 'string' || player === 'gm') forbidden()
      const online = seats.some(m => m.id === player && !m.gm)
      const local = !table().inRoom?.() && player.startsWith('local:') &&
        Object.entries(gm.assignments ?? {}).some(([id, owner]) => owner === player && !gm.pending?.includes(id))
      if (!online && !local) forbidden()
    }
    const view = session.view(player ?? randomUUID())
    if (view.role !== 'player') forbidden()
    return { view }
  }

  async function exchange(seat, op, data) {
    if (!game || !home() || !seat || seat.sessionId !== (away() ?? home()).session.view('gm').sessionId) stale()
    try {
      if (op.startsWith('move.')) return await move.command(seat.id, op.slice(5), data)
      requireActive()
      if (op === 'player.view') return playerView(seat, data)
      if (op === 'portal.vote') return votes.vote(seat, data)
      if (op.startsWith('workshop.')) return await workshop.command(seat, op, data)
      if (op === 'copy.selection') {
        if (!seat.host) forbidden()
        return home().changes.list().map(({ key, label, excluded }) => ({ key, label, excluded }))
      }
      if (op.startsWith('copy.')) return copies.command(seat.id, op.slice(5), data)
      if (op.startsWith('changes.')) return await changes(seat, op, data)
      if (op.startsWith('report.') || op.startsWith('packs.')) return await piles.command(seat, op, data)
      forbidden()
    } catch (error) {
      // Only application messages can cross the room boundary. Never relay
      // internal exceptions, RPC details, filesystem locations or stack traces.
      // Transfer diagnostics may name a private field. Only the GM who
      // requested a preview can see the reason for an incompatible build.
      const incompatible = ['packs.preview','workshop.preview','workshop.apply'].includes(op) && seat.gm && error?.code === 'INCOMPATIBLE' &&
        error.constructor?.name === 'Refusal'
      const formulaError = op.startsWith('workshop.') && seat.gm &&
        ['ScriptSyntaxError', 'NPScriptError'].includes(error?.constructor?.name)
      const expected = incompatible || formulaError || error?.constructor === Error || ['CopyError', 'TransferError', 'ProjectError',
        'EngineError'].includes(error?.constructor?.name)
      const message = expected && typeof error.message === 'string' && !/[a-z]:[\\/]|file:\/\//i.test(error.message)
        ? error.message.slice(0, 1000) : 'Операция недоступна. Проверьте состояние комнаты.'
      throw Object.assign(Error(message), { expose: true })
    }
  }

  return {
    begin, dispose, requireActive,
    publish: piles.publish, failed: piles.failed,
    get busy() { return !!writing },
    async wait() { await writing },
    extensions: {
      canHost, summary, reset, exchange,
      frozen: () => !!(closed || move?.frozen()),
      disconnect(id) {
        votes.disconnect(id)
        copies?.disconnect(id)
        move?.disconnect(id)
        piles.clear()
        workshop.clear()
      },
      accepted(seat, command, result, before) {
        const current = home()
        if (!current || !seat.gm || away() || command.kind !== 'set') return
        if (current.changes.record({ user: 'gm', author: seat.name, command, result, before })) piles.publish()
      },
    },
  }
}
