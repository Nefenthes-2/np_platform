import { randomUUID } from 'node:crypto'
import { digest } from '../packages/project/src/json.js'
import { record } from '../packages/project/src/checks.js'
import { inspectUpload, prepareMaterial } from './table-import.js'
import { proposedParty } from './party-state.js'
import { workshopCatalog } from './workshop-catalog.js'
import { workshopAccess } from './workshop-access.js'
import { editLayer } from './workshop-edits.js'
import { workshopBuild } from './workshop-layer.js'

const stale = () => { throw Error('Партия изменилась. Обновите список и проверьте правку заново.') }

function prepare(current, stamp, edit, people) {
  const env = workshopCatalog(current, stamp)
  const { work, title, id, lines, replace, group } = editLayer(current, edit, env)
  const { stock, source, choices, basis, sample, startSeed } = current
  const build = workshopBuild(stock, current.imports?.source ?? source, choices, work)
  // Значения заготовки за столом могут отличаться от исходных в той же сборке.
  const reset = build.id === current.build.id
  if (reset && edit.kind !== 'convert') throw Error('Правка не меняет партию.')
  const { session } = current.session.workshop(current.build, reset ? current.build : build, { replace: replace ?? [] })
  for (const seat of people()) session.view(seat.gm ? 'gm' : seat.id)
  const next = proposedParty(current, { build, stock, source, choices, basis, sample, startSeed, session, workshop: work },
    { accessEdit: edit.kind === 'access' })
  return { next, preview: { title, lines, ...(group && { group }), ...(id && { id }) } }
}

export function gameWorkshop({ home, away, people, install, takeUpload, proposePack }) {
  let plan, held, generation = randomUUID()
  function clear() { plan = held = undefined; generation = randomUUID() }
  function review(current, tag, seat, edit) {
    if (edit?.kind === 'removeBackground') return prepareMaterial(current, null, edit, people)
    if (edit?.kind !== 'import') return prepare(current, tag, edit, people)
    if (!held || edit.material !== held.id || held.tag !== tag || held.seat !== seat.id) stale()
    return prepareMaterial(current, held.material, edit, people)
  }
  function stamp(view) {
    const current = home()
    return digest([generation, view.sessionId, view.revision, current.build.id,
      current.libraryStamp ?? null, current.changes.revision])
  }
  function command(seat, op, data) {
    if (!seat.gm || !people().some(row => row.gm && row.id === seat.id))
      throw Error('Мастерская доступна только действующему ведущему.')
    if (away()) throw Error('Вернитесь из вылазки, чтобы изменить кампанию.')
    const current = home()
    const view = current.session.view('gm')
    if (seat.sessionId !== view.sessionId) stale()
    const tag = stamp(view)
    if (op === 'workshop.import') {
      record(data, 'Импорт', ['id'])
      const upload = takeUpload(seat, data.id, 'import')
      plan = undefined
      const pending = held = {}
      return inspectUpload(current, upload).then(({ material, catalog }) => {
        // Decoding legacy images checks their hashes asynchronously. Another
        // upload, move or change of GM invalidates the unfinished catalogue.
        if (held !== pending || current !== home() || away() ||
            !people().some(row => row.gm && row.id === seat.id) ||
            stamp(current.session.view('gm')) !== tag) stale()
        const id = randomUUID()
        held = { id, seat: seat.id, tag, material }
        return { ...catalog, material: id, stamp: tag }
      })
    }
    if (op === 'workshop.cancel') {
      record(data, 'Импорт', ['material'])
      if (held && held.id === data.material && held.seat === seat.id) {
        if (plan?.edit?.material === held.id) plan = undefined
        held = undefined
      }
      return { ok: true }
    }
    if (op === 'workshop.list') {
      record(data, 'Мастерская', [])
      return workshopCatalog(current, tag).catalog
    }
    if (op === 'workshop.access') {
      record(data, 'Доступ', ['stamp','id'])
      if (data.stamp !== tag) stale()
      return workshopAccess(current, view, data.id)
    }
    if (op === 'workshop.preview') {
      plan = undefined
      record(data, 'Предпросмотр', ['edit','stamp'])
      if (data.stamp !== tag) stale()
      const { next, preview } = review(current, tag, seat, data.edit)
      const token = randomUUID()
      // Keep the command and expected result, not a second live game.
      plan = { token, tag, seat: seat.id, edit: structuredClone(data.edit), buildId: next.build.id }
      return { token, ...preview }
    }
    if (op === 'workshop.apply') {
      record(data, 'Подтверждение', ['token'])
      const row = plan
      if (!row || row.seat !== seat.id || row.tag !== tag || data.token !== row.token) stale()
      plan = undefined
      const { next, preview } = review(current, tag, seat, row.edit)
      if (row.buildId !== next.build.id) stale()
      if (preview.kind === 'pack' && !seat.host) {
        const { material } = held
        proposePack(seat, next, preview.id, () => prepareMaterial(home(), material, row.edit, people).next)
        held = undefined
        return { ok: true, pending: true }
      }
      const sessionId = next.session.view('gm').sessionId
      // Only a freshly validated, synchronous transition may preserve control.
      install(next, seat)
      return { ok: true, sessionId, ...(preview.id && { id: preview.id }) }
    }
    throw Error('Неизвестное действие мастерской.')
  }
  return { command, clear, summary: view => ({ stamp: stamp(view), projectId: home().build.projectId }) }
}
