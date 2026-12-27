import { randomBytes } from 'node:crypto'
import { readSave, writeSave, buildProject, encodeSave, decodeSave } from '../packages/project/index.js'
import { createSession } from '../packages/engine/index.js'
import { createRunnerService } from '../packages/runner/index.js'
import { openPractice } from './practice.js'
import { editions } from './edition.js'

// У сессии есть одна неизменная сборка. Смена выделенной игры в библиотеке
// и любые правки в Maker не могут изменить идентификатор активного сохранения.
export function gameController({ onChange, runner = createRunnerService } = {}) {
  let practice = null, current = null, generation = 0
  const table = runner({ onChange: status => { if (!practice) onChange?.(status) } })
  let storedRevision = 0
  const editing = editions(requireHost, table, next => {
    current = next
    storedRevision = -1
  })

  function stopPractice() {
    editing.clear()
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
    const session = createSession(build, state === undefined
      ? { seed: seed ?? randomBytes(4).readUInt32LE() } : { state })
    // Старое состояние остаётся рабочим, если сборка или снимок не прошли проверку.
    stopPractice()
    const status = table.open(session, build)
    current = { build, session, source, sample }
    storedRevision = status.view.revision
    return status
  }

  function requireHost() {
    if (!current || !['local', 'host'].includes(table.status().connection))
      throw Error('Сначала откройте нужную кампанию как ведущий.')
    return current
  }

  return {
    get table() { return practice?.table ?? table },
    train,
    get dirty() {
      return !!current && current.session.view('gm').revision !== storedRevision
    },
    get name() { return current?.build.name },
    get editionId() { return requireHost().build.id.slice(0, 10) },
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
    download() { return encodeSave(requireHost().build, table.save()) },
    restore(bytes) {
      const { build, source, sample } = requireHost()
      return start(build, decodeSave(bytes, build), undefined, source, sample)
    },
    async save(path) {
      const base = requireHost()
      const state = table.save()
      await writeSave(path, base.build, state)
      if (base === current) storedRevision = state.revision
      return { path }
    },
    async load(path) {
      const base = requireHost()
      const revision = base.session.view('gm').revision
      const state = await readSave(path, base.build)
      if (base !== current || base.session.view('gm').revision !== revision)
        throw Error('Состояние изменилось во время чтения. Повторите загрузку.')
      return start(base.build, state, undefined, base.source, base.sample)
    },
    close,
  }
}
