import { randomUUID } from 'node:crypto'
import { draft, finish, open, sessionBuild, snapshot } from './src/state.js'
import { GM, checkControl, projectView } from './src/view.js'
import { envelope, Refusal, requireThat, token } from './src/protocol.js'
import { execute } from './src/actions.js'
import { cells, preview } from './src/steps.js'
import { route } from './src/routes.js'
import { isHex } from './grid.js'
import { recipient } from './src/audience.js'
import { rememberTravel, revalidateTravel } from './src/travel.js'
import { applyStroke, isBrush, undoBrush } from './src/brushes.js'
import { prepareWorkshop } from './src/transfer.js'
import { pricedPaint } from './src/brush-maps.js'
export { lineOfSight, visibilityMask } from './vision.js'
export { transferState, transferWorkshop } from './src/transfer.js'

function failure(user, error) {
  // Перекрытие после реакции может быть связано с невидимой фигурой.
  const internal = error.code === 'LIMIT' || error.code === 'ATLAS' || error.code === 'MAP'
  if (user === GM || (error instanceof Refusal && !internal))
    return { ok: false, code: error.code ?? 'INVALID', message: error.message }
  return { ok: false, code: 'RULE', message: 'Не удалось выполнить команду' }
}

export function createSession(source, { state, seed, maxSteps, maxEvaluations } = {}) {
  const build = sessionBuild(source)
  const limits = { maxSteps, maxEvaluations }
  return makeSession(build, open(build, state, seed, limits), limits)
}

function makeSession(build, live, limits) {
  let sessionId = randomUUID()
  const accepted = new Map()
  const travel = new Map()
  // Только успешные пробные исполнения на текущей ревизии. Права,
  // доступность клетки и цену проверяем заново для каждого запроса.
  const rehearsed = new Set()

  function view(user) {
    requireThat(token(user))
    return projectView(live.build, live, sessionId, user)
  }

  function identify(user, cmd) {
    requireThat(token(user))
    const fingerprint = envelope(cmd)
    requireThat(cmd.sessionId === sessionId, 'SESSION', 'Сессия сменилась')
    const key = JSON.stringify([user, cmd.requestId])
    const previous = accepted.get(key)
    requireThat(!previous || previous === fingerprint, 'CONFLICT', 'Номер запроса уже использован')
    return { key, fingerprint, duplicate: !!previous, outdated: cmd.revision !== live.state.revision }
  }

  function brush(user, cmd, preview = false) {
    requireThat(user === GM, 'FORBIDDEN', 'Только для ведущего')
    if (cmd.kind === 'undoBrush') return undoBrush(live, cmd)
    if (cmd.kind === 'paint') cmd = pricedPaint(live, cmd)
    const metadata = cmd.kind === 'zonePaint' || cmd.kind === 'zoneVisibility' ||
      (cmd.kind === 'batch' && (cmd.op === 'hide' || cmd.op === 'show')) ||
      (cmd.kind === 'paint' && (cmd.cost === undefined || Array.isArray(live.build.scene.map?.terrain)))
    const candidate = draft(live, cmd.kind, metadata ? live.world : undefined, { preview })
    applyStroke(candidate, cmd)
    finish(candidate.build, candidate, live)
    if (!preview) {
      // Не держим цепочку исходных миров и массивов журнала.
      const { undo, state, ...before } = live
      candidate.undo = { ...before, state: { ...state, journal: [] } }
    }
    return candidate
  }

  // Путь уже выполнен на отдельной ветви. Для одиночного действия
  // берём его подготовку, а для пакета сохраняем её общей для всех целей.
  function rehearse(user, cmd, prepared, batch) {
    const key = cmd.kind === 'action' && JSON.stringify([user, cmd.actor, cmd.action, cmd.args ?? {}])
    if (key && rehearsed.has(key)) return
    function evaluate(world) {
      const candidate = draft(live, cmd.kind, world, { preview: true })
      execute(live.build, candidate, user, cmd, prepared)
      finish(live.build, candidate)
    }
    if (batch) {
      // Создаём снимок лениво, когда найдена первая непроверенная цель.
      batch.trial ??= prepared.world.createTrial()
      batch.trial(evaluate)
    } else evaluate(prepared.world === live.world ? undefined : prepared.world)
    if (key && key.length <= 2048) {
      if (rehearsed.size >= 256) rehearsed.delete(rehearsed.values().next().value)
      rehearsed.add(key)
    }
  }

  function check(user, cmd) {
    try {
      const { build } = live
      const { duplicate, outdated } = identify(user, cmd)
      requireThat(!duplicate)
      if (outdated) {
        const { prepared } = revalidateTravel(travel, live, user, cmd)
        return cmd.kind === 'route'
          ? { ok: true, path: prepared.path, costs: prepared.costs, revision: cmd.revision }
          : { ok: true, costs: prepared.costs }
      }
      if (isBrush(cmd.kind)) {
        brush(user, cmd, true)
        return { ok: true }
      }
      if (cmd.kind === 'portal' || cmd.kind === 'modifier' || (cmd.kind === 'set' && cmd.expression !== undefined)) {
        requireThat(user === GM, 'FORBIDDEN', 'Только для ведущего')
        const candidate = draft(live, cmd.kind, undefined, { preview: true })
        execute(build, candidate, user, cmd)
        finish(build, candidate)
        return { ok: true }
      }
      const observed = recipient(build, live, user, { sessionId })
      const needsResult = live.index?.stacks || build.conditionalPieces || (build.hasAfter &&
        build.modes.get(live.state.mode).after.some(rule => rule.action === cmd.action))
      const needsStep = prepared => needsResult || prepared.landing || prepared.stepEnd ||
        (prepared.offer.input?.movement && (isHex(live.index) || build.network || build.scene.map.layers?.motion))
      if (cmd.kind === 'cells') {
        const { cells: targets, ...single } = cmd
        const batch = {}
        const test = (prepared, args) => {
          if (needsStep(prepared))
            rehearse(user, { ...single, kind: 'action', args }, prepared, batch)
        }
        return cells(build, observed, user, cmd, test)
      }
      if (cmd.kind === 'route') {
        const prepared = route(build, observed, user, cmd)
        // Шаг в зону может начать ход и вызвать эффекты. Проверяем их
        // на той же пробной ветви, не читая историю партии.
        if (prepared.zone !== undefined || prepared.portals || build.conditionalPieces || prepared.landing || prepared.stepEnd)
          rehearse(user, cmd, prepared)
        return { ok: true, path: prepared.path, costs: prepared.costs, revision: live.state.revision }
      }
      requireThat(cmd.kind === 'action')
      const prepared = preview(build, observed, user, cmd)
      if (needsStep(prepared) || prepared.point) rehearse(user, cmd, prepared)
      const result = { ok: true, costs: prepared.costs }
      if (prepared.point?.applied && !prepared.point.hidden) result.modifier = prepared.point.applied
      return result
    } catch (error) {
      return failure(user, error)
    }
  }

  // Синхронный вызов не уступает управление между проверкой версии и публикацией.
  // Внешний транспорт передаёт команды на один экземпляр сессии по очереди.
  function dispatch(user, cmd) {
    requireThat(token(user))
    try {
      const { build } = live
      const { key, fingerprint, duplicate, outdated } = identify(user, cmd)
      if (duplicate) return { ok: true, duplicate: true, view: view(user) }
      // Отказываем до создания копии мира. Подтверждение заново проверяет
      // команду независимо от того, вызывал ли клиент check.
      let prepared, candidate
      if (outdated) {
        const verified = revalidateTravel(travel, live, user, cmd)
        prepared = verified.prepared
        candidate = verified.candidate
        // Уже исполненная ветвь текущего мира публикуется без второго run.
        candidate.state.journal = [...live.state.journal, ...candidate.state.journal]
      } else if (isBrush(cmd.kind)) {
        candidate = brush(user, cmd)
      } else {
        requireThat(cmd.kind !== 'cells')
        const observed = recipient(build, live, user, { sessionId })
        if (cmd.kind === 'action') prepared = preview(build, observed, user, cmd)
        else if (cmd.kind === 'route') prepared = route(build, observed, user, cmd, { remember: true })
        else if (cmd.kind === 'endTurn' || cmd.kind === 'endTeam' || (cmd.kind === 'mode' && user !== GM))
          checkControl(build, observed.state, user, cmd)
        else requireThat(user === GM, 'FORBIDDEN', 'Только для ведущего')
        candidate = draft(live, cmd.kind, prepared?.world === live.world ? undefined : prepared?.world)
        execute(build, candidate, user, cmd, prepared)
        finish(build, candidate, live, prepared?.trail)
      }
      const result = projectView(candidate.build, candidate, sessionId, user)
      rememberTravel(travel, live, candidate, prepared)
      live = candidate
      rehearsed.clear()
      accepted.set(key, fingerprint)
      return { ok: true, view: result }
    } catch (error) {
      return { ...failure(user, error), view: view(user) }
    }
  }

  // При возврате из отдельной локации мир уже открыт. Смена идентификатора
  // закрывает прежние запросы без перезагрузки и нового подтверждения прав.
  function activate(candidate) {
    const nextId = randomUUID()
    const result = projectView(candidate.build, candidate, nextId, GM)
    live = candidate
    sessionId = nextId
    accepted.clear()
    travel.clear()
    rehearsed.clear()
    return result
  }

  function restore(saved) {
    return activate(open(build, saved, undefined, limits))
  }

  function resume() {
    return activate({ ...live, undo: undefined })
  }

  function workshop(from, to, options = {}) {
    const next = prepareWorkshop(from, to, snapshot(live), options, live, limits)
    return { session: makeSession(next.build, next.live, limits), changes: next.changes }
  }

  return { view, check, dispatch, save: () => snapshot(live), restore, resume, workshop }
}
