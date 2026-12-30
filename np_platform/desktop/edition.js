import { rebaseImports } from './party-imports.js'
import { workshopBuild } from './workshop-layer.js'
import { randomUUID } from 'node:crypto'
import { buildProject, encodeProject } from '../packages/project/index.js'
import { createSession, transferState } from '../packages/engine/index.js'
import { partyBytes, proposedParty } from './party-state.js'

// Сводку получает только локальный ведущий. Объекты проекта и снимки
// остаются на стороне хоста, в том числе при просмотре через браузер.
function identify(build, revision) {
  return { name: build.name, version: build.version, id: build.id.slice(0, 10), revision }
}

function edits(a, b) {
  const names = []
  let count = 0
  function visit(path, left, right) {
    if (JSON.stringify(left) === JSON.stringify(right)) return
    const both = left && right && [left, right].every(value => typeof value === 'object' && !Array.isArray(value))
    if (both && path.length < 4) {
      // Порядок при равных приоритетах влияет на исполнение.
      if (Object.keys(left).join('\0') !== Object.keys(right).join('\0') &&
          Object.keys(left).length === Object.keys(right).length &&
          Object.keys(left).every(key => Object.hasOwn(right, key))) record(path, 'порядок')
      for (const key of new Set([...Object.keys(left), ...Object.keys(right)]))
        visit([...path, key], left[key], right[key])
    } else record(path, left === undefined ? '+' : right === undefined ? '−' : 'изменено')
  }
  function record(path, mark) {
    if (count++ < 24) names.push(mark + ' · ' + (path.join('.') || 'правила'))
  }
  function parts(build) {
    const { entities, ...script } = build.script
    return { ...script, entities, scene: build.scene, ui: build.ui, grid: build.grid, generators: build.generators }
  }
  for (const [key, title] of [['name', 'Название кампании'], ['version', 'Версия кампании'],
    ['description', 'Описание кампании'], ['cover', 'Обложка']]) {
    if (a[key] !== b[key]) record([title], a[key] === undefined ? '+' : b[key] === undefined ? '−' : 'изменено')
  }
  visit([], parts(a), parts(b))
  if (JSON.stringify(a.assets) !== JSON.stringify(b.assets)) record(['портреты и изображения'], 'изменено')
  // Метка учитывает и порядок источников, даже если итоговые поля совпали.
  if (!count && a.id !== b.id) record(['Исходные слои проекта при той же итоговой схеме'], 'изменено')
  return { count, names }
}

export function editions(requireHost, table, activate) {
  let standby, proposal

  function clear() { standby = proposal = null }

  function info() {
    const host = requireHost()
    return {
      current: identify(host.build, host.session.view('gm').revision),
      ...(host.sample && { sample: host.sample.label }),
      previous: standby ? identify(standby.build, standby.state.revision) : null,
    }
  }

  function preview(input, undo = false) {
    const base = requireHost()
    proposal = null
    if (undo && !standby) throw Error('Нет предыдущей версии в этой партии.')
    const before = table.save()
    const source = undo ? standby.source : structuredClone(input)
    const basis = undo ? standby.previous.basis : buildProject(source)
    const imports = undo ? standby.previous.imports : rebaseImports(source, base.imports)
    const stock = undo ? standby.previous.stock : imports?.basis ?? basis
    const build = undo ? standby.build : workshopBuild(stock, imports?.source ?? source, undefined, base.workshop)
    const { state, changes } = undo ? { state: standby.state, changes: null } :
      transferState(base.build, build, before)
    // Проверяем переносимость и весь журнал до любой перемены на столе.
    encodeProject(source)
    const session = createSession(build, { state })
    const restored = session.save()
    const next = undo ? { ...standby.previous, session } : proposedParty(base, { stock, basis, build, workshop: base.workshop, session, source, imports })
    if (undo) partyBytes(next)
    const view = session.view('gm')
    const { connection, members } = table.status()
    for (const member of members) if (member.id !== 'gm') session.view(member.id)
    const token = randomUUID()
    const report = {
      token, undo, from: identify(base.build, before.revision), to: identify(build, view.revision),
      changes, edits: edits(base.build, build), assigned: Object.keys(restored.assignments).length,
      mode: view.mode?.label ?? view.turns.mode, round: view.turns.round, time: view.time,
    }
    proposal = { token, base, before, connection, next, changes: base.changes.revision, sessionId: table.status().view.sessionId }
    return report
  }

  function apply(token) {
    const current = requireHost()
    const plan = proposal
    if (!plan || plan.token !== token) throw Error('Откройте сравнение версий заново.')
    proposal = null
    const { connection, view } = table.status()
    if (current !== plan.base || current.changes.revision !== plan.changes || plan.sessionId !== view.sessionId ||
        plan.before.revision !== view.revision || connection !== plan.connection)
      throw Error('Партия изменилась во время сравнения. Проверьте стол и откройте сравнение заново.')
    // replace проверяет возможности подключённых клиентов до смены движка.
    // Сохраняем ровно одну обратимую копию, в том числе при возврате.
    const { next, before } = plan
    return table.replace(next.session, next.build, () => {
      const { session, ...previous } = current
      standby = { source: current.source, build: current.build, state: before, previous }
      activate(next)
    })
  }

  return { clear, info, preview, apply }
}
