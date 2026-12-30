import { workshopBuild } from './workshop-layer.js'
import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual as same } from 'node:util'
import { buildForParty } from '../packages/project/index.js'
import { comparePackBuilds } from '../packages/project/src/overlays.js'
import { digest } from '../packages/project/src/json.js'
import { createSession, transferState } from '../packages/engine/index.js'
import { conflictReports, reportText } from './conflict-reports.js'
import { proposedParty } from './party-state.js'

const deny = () => { throw Error('Эта операция недоступна для вашей роли.') }
const stale = () => { throw Error('Партия изменилась. Проверьте результат ещё раз.') }
const checksum = data => createHash('sha256').update(data).digest('hex')
const block = 48 * 1024

// The Session Pack is the final layer. Only an explicit edit to the very
// same address can suppress a warning. A hit or a temporary effect cannot.
function effectiveReport(home) {
  const report = home.build.packReport
  if (!report?.overlaps || !home.changes.count) return report
  const overrides = new Map()
  for (const row of home.changes.list()) {
    if (row.kind === 'parameter') overrides.set(JSON.stringify(['entities', row.id, 'fields', row.field]), row.after)
    if (row.kind === 'library') {
      for (const initial of row.before) {
        const updated = row.after.find(g => g.id === initial.id)
        if (!same(initial, updated)) overrides.set(JSON.stringify(['generators', initial.id]), updated ?? null)
      }
    }
  }
  if (!overrides.size) return report
  const ids = new Set(report.layers.map(layer => layer.id))
  let session = 'session'
  while (ids.has(session)) session = '$' + session
  const values = []
  const entries = report.entries.map(entry => {
    const key = JSON.stringify(entry.path)
    if (!entry.overlap || !overrides.has(key)) return entry
    const value = overrides.get(key)
    values.push([key, value])
    return { ...entry, warning: false, winner: session, reason: 'Явная правка ведущего',
      sources: [...entry.sources, { id: session, value }] }
  })
  if (!values.length) return report
  const layer = { id: session, kind: 'session', name: 'Изменения ведущего', version: '1', checksum: digest(values) }
  return { ...report, layers: [...report.layers, layer], entries, warnings: entries.filter(e => e.warning).length }
}

// Only count addresses exposed to this recipient. Do not send the address,
// values, names or even the number of hidden conflicts to a player.
function known(view, [root, id, prop, field]) {
  const entity = view?.entities?.[id]
  if (root === 'entities' && entity)
    return prop === 'fields' && Object.hasOwn(entity.fields ?? {}, field)
  if (root === 'ui' && id === 'entities')
    return !!view?.entities?.[prop] && ['label', 'icon', 'portrait'].includes(field)
  return false
}

function planChoice(home, input) {
  const choices = structuredClone(input)
  const { basis, source, sample } = home
  const effective = home.imports?.source ?? source
  const stock = buildForParty(effective, choices)
  const build = workshopBuild(stock, effective, choices, home.workshop)
  if (home.build.id === build.id) throw Error('Порядок и действующие приоритеты не изменились.')
  const previous = home.session.save()
  const fresh = home.startSeed !== undefined && previous.revision === 0 && !home.changes.count
  // Before the first move use the exact original seed with the new initial
  // values. Once play starts, never replay the first turn or overwrite actors.
  const session = fresh ? createSession(build, { seed: home.startSeed })
    : createSession(build, { state: transferState(home.build, build, previous).state })
  return proposedParty(home, { source, basis, build, stock, workshop: home.workshop, choices, sample, session,
    ...(fresh && { startSeed: home.startSeed }) })
}

function publicLayers(report) {
  return report.layers.filter(l => l.kind === 'pack').map(
    ({ id, name, version, order, enabled, priority, effective, conflict_policy, skipped }) =>
      ({ id, name, version, order, enabled, priority, effective, conflict_policy, ...(skipped && { skipped: true }) }))
}

export function priorityDesk({ root, openPath, home, away, people, install, notify }) {
  const files = root ? conflictReports(root) : undefined
  let active, plan, reading
  function clear() { plan = reading = undefined }
  function release() {
    if (active?.file) files?.release(active.file.id)
    clear()
    active = undefined
  }
  function failed(error) {
    if (error?.report) {
      const file = files?.create(error.report)
      if (file) files.release(file.id)
    }
  }

  function publish() {
    const current = home()
    if (!current?.build.packManifest?.length) return release()
    if (active?.build === current.build && active.revision === current.changes.revision) return
    const report = effectiveReport(current)
    const ties = report.entries.filter(e => e.warning).map(({ path, winner }) => ({ path, winner }))
    const sameBuild = active?.build === current.build
    const key = sameBuild && same(ties, active.ties) ? active.key : randomUUID()
    const reuse = sameBuild && same(active.report.layers, report.layers)
    const file = reuse ? active.file : files?.create(report)
    if (!reuse && active?.file) files?.release(active.file.id)
    active = { key, build: current.build, revision: current.changes.revision, report, ties, file,
      ...(report.overlaps && !files && { text: reportText(report) }) }
    clear()
  }

  function token() {
    const current = home()
    const { sessionId, revision } = current.session.view('gm')
    return JSON.stringify([sessionId, revision, current.changes.revision, current.libraryStamp,
      current.build.id, people().map(({ id, name, host, gm }) => [id, name, host, gm])])
  }

  function summary(seat, view) {
    if (plan && (away() || plan.token !== token())) plan = undefined
    if (!active) {
      if (!plan?.sent) return
      if (seat.host) return { enabled: false, approval: { ...plan.request } }
      if (seat.gm && plan.user === seat.id) return { enabled: false, pending: true }
      return
    }
    const { key, report, ties, file } = active
    const count = seat.gm ? ties.length : (ties.filter(t => known(view, t.path)).length || null)
    return {
      key, count, warning: !!ties.length, enabled: seat.gm && !away(),
      ...(seat.gm && { overlaps: report.overlaps, hasReport: !!report.overlaps,
        written: !!file?.written, ...(file?.error && { error: file.error }) }),
      ...(seat.gm && plan?.sent && plan.user === seat.id && { pending: true }),
      ...(seat.host && plan?.sent && { approval: { ...plan.request } }),
    }
  }

  function requirePlan(id) {
    if (!plan || plan.request.id !== id || plan.token !== token()) stale()
    return plan
  }

  function propose(seat, choices) {
    plan = undefined
    const current = home()
    const snapshot = token()
    const next = planChoice(current, choices)
    for (const member of people()) next.session.view(member.gm ? 'gm' : member.id)
    const changes = comparePackBuilds(current.build, next.build)
    const { layers, warnings } = effectiveReport(next)
    const { revision } = current.session.view('gm')
    const request = { id: randomUUID(), fromName: seat.name, count: changes.length, revision }
    plan = { request, user: seat.id, token: snapshot, next, choices: next.choices, warnings }
    return { id: request.id, revision, layers, changes, warnings }
  }

  // A delegated GM cannot install a rules package without the owner's
  // explicit agreement, including the first package on a legacy table.
  function proposePack(seat, next, packId, rebuild) {
    if (plan?.sent) throw Error('Дождитесь решения владельца комнаты.')
    const { revision } = home().session.view('gm')
    const count = comparePackBuilds(home().build, next.build).length
    const request = { id: randomUUID(), fromName: seat.name, count, revision, packId }
    plan = { request, user: seat.id, token: token(), next, warnings: effectiveReport(next).warnings, sent: true, rebuild }
    notify()
  }

  function execute(row) {
    plan = undefined
    // Rebuild and validate against the current world, including the original
    // project. A proposal is not an entitlement to install archived state.
    const next = row.rebuild ? row.rebuild() : planChoice(home(), row.choices)
    if (next.build.id !== row.next.build.id || !same(next.build.packManifest, row.next.build.packManifest)) stale()
    for (const member of people()) next.session.view(member.gm ? 'gm' : member.id)
    install(next, row.rebuild ? { host: true } : undefined)
  }

  function report(seat, op, data) {
    if (!seat.gm || !active?.report.overlaps) deny()
    const { file } = active
    if (op === 'report.retry') {
      if (!file) return { written: false, error: 'Нет доступной папки отчётов. Откройте текст в окне.' }
      active.file = files.retry(file.id)
      notify()
      const { written, error } = active.file
      return { written, ...(error && { error }) }
    }
    if (op === 'report.chunk') {
      if (!reading || reading.user !== seat.id || data.token !== reading.token || data.offset !== reading.offset) stale()
      const end = Math.min(reading.bytes.length, reading.offset + block)
      const part = reading.bytes.subarray(reading.offset, end)
      const done = end === reading.bytes.length
      reading.offset = end
      if (done) reading = undefined
      return { data: part, done }
    }
    const text = file ? files.read(file.id) : active.text
    if (!text) stale()
    if (op === 'report.begin') {
      const bytes = Buffer.from(text)
      reading = { user: seat.id, token: randomUUID(), offset: 0, bytes }
      return { token: reading.token, size: bytes.length, checksum: checksum(bytes) }
    }
    if (!seat.host) deny()
    if (op === 'report.open' && file && openPath) {
      const path = files.file(file.id)
      if (path) return Promise.resolve(openPath(path)).then(error => error ? { text } : { opened: true }, () => ({ text }))
    }
    if (op === 'report.read' || op === 'report.open') return { text }
    deny()
  }

  function command(seat, op, data) {
    if (!active && !plan?.rebuild) deny()
    if (op.startsWith('report.')) return report(seat, op, data)
    if (away()) throw Error('Сначала вернитесь к кампании.')
    if (op === 'packs.answer' || op === 'packs.proposal') {
      if (!seat.host) deny()
      const row = requirePlan(data.id)
      if (!row.sent || row.user === seat.id) deny()
      if (op === 'packs.proposal') return { ...row.request, warnings: row.warnings,
        before: active ? publicLayers(active.report) : [], after: publicLayers(row.next.build.packReport) }
      if (typeof data.approve !== 'boolean') deny()
      if (data.approve) execute(row)
      else { plan = undefined; notify() }
      return { ok: true }
    }
    if (!active || !seat.gm) deny()
    if (op === 'packs.list') {
      return structuredClone({ layers: active.report.layers, ties: active.ties,
        buildId: active.build.id, revision: home().session.view('gm').revision })
    }
    if (op === 'packs.preview') {
      if (plan?.sent) throw Error('Дождитесь решения владельца комнаты.')
      try { return structuredClone(propose(seat, data)) }
      catch (error) { failed(error); throw error }
    }
    if (op !== 'packs.confirm') deny()
    const row = requirePlan(data.id)
    if (row.sent || row.user !== seat.id) deny()
    if (seat.host) execute(row)
    else { row.sent = true; notify() }
    return { pending: !seat.host }
  }

  return { publish, failed, summary, command, clear, release, proposePack }
}

export async function readRoomReport(exchange) {
  const { token, size, checksum: hash } = await exchange('report.begin', {})
  const invalid = () => { throw Error('Не удалось проверить отчёт. Откройте его заново.') }
  if (typeof token !== 'string' || !Number.isInteger(size) || size < 1 || size > 4 * 1024 * 1024) invalid()
  const bytes = Buffer.alloc(size)
  for (let offset = 0; offset < size; offset += block) {
    const { data, done } = await exchange('report.chunk', { token, offset })
    if (!Buffer.isBuffer(data) || data.length !== Math.min(size - offset, block) || done !== (offset + data.length === size)) invalid()
    data.copy(bytes, offset)
  }
  if (checksum(bytes) !== hash) invalid()
  return { text: bytes.toString('utf8') }
}
