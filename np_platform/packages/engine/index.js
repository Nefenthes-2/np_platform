import { randomUUID } from 'node:crypto'
import { draft, finish, open, snapshot } from './src/state.js'
import { GM, checkControl, projectView } from './src/view.js'
import { envelope, Refusal, requireThat, token } from './src/protocol.js'
import { execute } from './src/actions.js'
import { cells, preview } from './src/steps.js'
import { route } from './src/routes.js'
import { configureModes } from './src/modes.js'

function failure(user, error) {
  if (user === GM || (error instanceof Refusal && error.code !== 'LIMIT'))
    return { ok: false, code: error.code ?? 'INVALID', message: error.message }
  return { ok: false, code: 'RULE', message: 'Не удалось выполнить команду' }
}

export function createSession(source, { state, seed, maxSteps, maxEvaluations } = {}) {
  // Портреты остаются у Runner. В сессию попадают лишь ключи из ui.
  const { id, name, description, scene, script, ui } = source
  const build = structuredClone({ id, name, description, scene, script, ui })
  requireThat(token(build.id) && token(build.scene?.id), 'BUILD', 'Укажите сборку и сцену')
  configureModes(build)
  const limits = { maxSteps, maxEvaluations }
  let live = open(build, state, seed, limits)
  let sessionId = randomUUID()
  const accepted = new Map()

  function view(user) {
    requireThat(token(user))
    return projectView(build, live, sessionId, user)
  }

  function identify(user, cmd) {
    requireThat(token(user))
    const fingerprint = envelope(cmd)
    requireThat(cmd.sessionId === sessionId, 'SESSION', 'Сессия сменилась')
    const key = JSON.stringify([user, cmd.requestId])
    const previous = accepted.get(key)
    requireThat(!previous || previous === fingerprint, 'CONFLICT', 'Номер запроса уже использован')
    requireThat(previous || cmd.revision === live.state.revision, 'STALE', 'Состояние изменилось')
    return { key, fingerprint, duplicate: !!previous }
  }

  function check(user, cmd) {
    try {
      const { duplicate } = identify(user, cmd)
      requireThat(!duplicate)
      if (cmd.kind === 'cells') return cells(build, live, user, cmd)
      if (cmd.kind === 'route') {
        const prepared = route(build, live, user, cmd)
        // Шаг в зону может начать ход и вызвать эффекты. Проверяем их
        // на той же пробной ветви, не читая историю партии.
        if (prepared.zone !== undefined) {
          const candidate = draft(live, cmd.kind, prepared.world, { preview: true })
          execute(build, candidate, user, cmd, prepared)
          finish(build, candidate)
        }
        return { ok: true, path: prepared.path, costs: prepared.costs, revision: live.state.revision }
      }
      requireThat(cmd.kind === 'action')
      const { costs } = preview(build, live, user, cmd)
      return { ok: true, costs }
    } catch (error) {
      return failure(user, error)
    }
  }

  // Синхронный вызов не уступает управление между проверкой версии и публикацией.
  // Внешний транспорт передаёт команды на один экземпляр сессии по очереди.
  function dispatch(user, cmd) {
    requireThat(token(user))
    try {
      const { key, fingerprint, duplicate } = identify(user, cmd)
      if (duplicate) return { ok: true, duplicate: true, view: view(user) }
      // Отказываем до создания копии мира. Подтверждение заново проверяет
      // команду независимо от того, вызывал ли клиент check.
      requireThat(cmd.kind !== 'cells')
      let prepared
      if (cmd.kind === 'action') prepared = preview(build, live, user, cmd)
      else if (cmd.kind === 'route') prepared = route(build, live, user, cmd)
      else if (cmd.kind === 'mode' && user !== GM) checkControl(live.state, user, cmd.actor)
      else if (cmd.kind === 'endTurn') checkControl(live.state, user, cmd.actor)
      else requireThat(user === GM, 'FORBIDDEN', 'Только для ведущего')
      const candidate = draft(live, cmd.kind, prepared?.world === live.world ? undefined : prepared?.world)
      execute(build, candidate, user, cmd, prepared)
      finish(build, candidate)
      const result = projectView(build, candidate, sessionId, user)
      live = candidate
      accepted.set(key, fingerprint)
      return { ok: true, view: result }
    } catch (error) {
      return { ...failure(user, error), view: view(user) }
    }
  }

  function restore(saved) {
    const candidate = open(build, saved, undefined, limits)
    const nextId = randomUUID()
    const result = projectView(build, candidate, nextId, GM)
    live = candidate
    sessionId = nextId
    accepted.clear()
    return result
  }

  return { view, check, dispatch, save: () => snapshot(live), restore }
}
