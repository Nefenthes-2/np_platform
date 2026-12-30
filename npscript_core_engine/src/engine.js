import { fail, fields, identifier, NPScriptError } from './language/errors.js'
import { validateInput, budget } from './language/limits.js'
import { decode, encode, measure, parseType } from './language/types.js'
import { describeLambda } from './language/index.js'
import { mapReaders } from './language/locations.js'
import { compileProgram } from './compiler/program.js'
import { describeProgram } from './compiler/describe.js'
import { World } from './runtime/world.js'
import {
  applyStatus,
  removeStatus,
  tick,
  prepareAction,
  resolveActions,
  runAction,
  enqueue,
} from './runtime/events.js'

export function describeProject(project) {
  return describeProgram(compileProgram(structuredClone(validateInput(project))))
}

export class Engine {
  #instance
  get #world() {
    if (!this.#instance) fail('TRIAL', 'trial', 'пробная ветвь закрыта')
    return this.#instance
  }
  static #fromProgram = Symbol('fromProgram')

  constructor(project, options = {}) {
    const { state, seed, maxSteps, maxEvaluations } = options
    // Только fork может передать проверенную программу. Обычный вход остаётся строгим JSON.
    const reuse = project === Engine.#fromProgram
    if (reuse && options.borrow) {
      this.#instance = options.borrow
      return
    }
    const source = reuse ? null : structuredClone(validateInput(project))
    if (state !== undefined) {
      validateInput(state, 'state')
      if (!state?.entities || !Number.isSafeInteger(state.seed) || state.seed < 0 || state.seed > 0xffffffff)
        fail('STATE', 'state', 'нужен снимок с entities и seed')
    }
    const program = reuse ? options.program : compileProgram(source)
    this.#instance = new World(program, state?.entities ?? source?.entities ?? {}, {
      seed: seed ?? state?.seed,
      restoring: state !== undefined,
      entityOrder: state?.entityOrder,
      maxSteps,
      maxEvaluations,
    })
  }

  fork() {
    const world = this.#world
    return new Engine(Engine.#fromProgram, {
      program: world.program,
      state: world.save(),
      maxSteps: world.maxSteps,
      maxEvaluations: world.maxEvaluations,
    })
  }

  // Один независимый снимок на серию синхронных проб. Каждая проба
  // получает временную ручку, чтобы старый вызов не изменил следующую.
  createTrial() {
    const baseline = this.fork().#world
    return (fn) => {
      if (typeof fn !== 'function') fail('TRIAL', 'trial', 'ожидается синхронная функция')
      const branch = new Engine(Engine.#fromProgram, { borrow: baseline })
      try {
        return baseline.trial(() => fn(branch))
      } finally {
        branch.#instance = null
      }
    }
  }

  schema() {
    return describeProgram(this.#world.program)
  }

  // Type-check candidate data without writing it into the world. Discard
  // decoded values so references never expose the engine's internal rows.
  validateValue(type, value) {
    const world = this.#world
    const expected = parseType(type, world.model, 'type')
    const data = structuredClone(validateInput(value, 'value'))
    const spend = budget(world.maxEvaluations)
    measure(data, spend, 'value')
    decode(data, expected, world.model, 'value', (id, path) => world.row(id, path), spend)
    return true
  }

  source(path) {
    const unit = this.#world.program.units.get(path)
    if (!unit) fail('PATH', path, 'нет такой функции')
    return structuredClone(unit.source)
  }

  get build() {
    return structuredClone(this.#world.program.report)
  }
  get warnings() {
    return structuredClone(this.#world.warnings)
  }
  get ids() {
    return this.#world.rows.filter(Boolean).map((row) => row.id)
  }

  // Кандидат получает собственное состояние. Живая версия заменяется только
  // после проверки типов, всех экземпляров и связей.
  reload(project) {
    const old = this.#world
    old.requireIdle()
    const program = compileProgram(structuredClone(validateInput(project)), old.program)
    const { entities, entityOrder } = old.save()
    this.#instance = new World(program, entities, {
      entityOrder,
      seed: old.seed,
      maxSteps: old.maxSteps,
      maxEvaluations: old.maxEvaluations,
    })
    return this.build
  }

  save() {
    return this.#world.save()
  }
  get(id, name) {
    return encode(this.#world.field(id, name).value)
  }
  priorityOf(id) {
    return this.#world.row(id).type.turnPriority
  }

  describe(id, name) {
    const cell = this.#world.field(id, name)
    const { def } = cell
    const result = { type: def.type, value: encode(cell.value), inputs: [...cell.inputs].map((x) => x.label) }
    if (def.calc) result.calc = describeLambda(def.calc)
    if (def.min) result.min = cell.min
    if (def.max) result.max = cell.max
    return result
  }

  lambda(path) {
    const compiled = this.#world.program.units.get(path)
    if (!compiled) fail('PATH', path, 'нет такой функции')
    return describeLambda(compiled.fn)
  }

  set(id, name, value) {
    return this.update([{ id, field: name, value }])
  }
  update(changes) {
    validateInput(changes, 'changes')
    if (!Array.isArray(changes)) fail('SHAPE', 'changes', 'нужен список изменений')
    const w = this.#world
    return w.atomic(() => {
      for (const [i, change] of changes.entries()) {
        fields(change, ['id', 'field', 'value'], 'changes[' + i + ']')
        w.write(w.field(change.id, change.field), change.value)
      }
    })
  }
  insert(entities) {
    const w = this.#world
    return w.atomic(() => w.insert(validateInput(entities, 'entities')))
  }
  remove(id, { replaceWith } = {}) {
    const w = this.#world
    return w.atomic(() => w.detach(id, replaceWith))
  }

  actions(id) {
    const w = this.#world
    return [...resolveActions(w.row(id), budget(w.maxEvaluations))].map(([name, { action, via }]) => ({
      name,
      params: Object.fromEntries(action.params),
      via,
    }))
  }
  check(id, name, args = {}, map) {
    const w = this.#world
    try {
      const { costs } = w.preview(() => {
        validateInput(args, 'args')
        return prepareAction(w, w.row(id), name, args, mapReaders(map))
      })
      return {
        ok: true,
        costs: [...costs].map(([field, amount]) => ({ id: field.row.id, field: field.def.name, amount })),
      }
    } catch (e) {
      if (!(e instanceof NPScriptError)) throw e
      return { ok: false, reason: e.message, ...e.toJSON() }
    }
  }
  run(id, name, args = {}, map) {
    const w = this.#world
    return w.atomic(() => runAction(w, w.row(id), name, validateInput(args, 'args')), mapReaders(map))
  }
  apply(id, name, stacks = 1) {
    const w = this.#world
    return w.atomic(() => applyStatus(w, w.row(id), name, stacks))
  }
  clear(id, name) {
    const w = this.#world
    return w.atomic(() => removeStatus(w, w.row(id), name))
  }
  emit(id, name, value = null, map) {
    identifier(name, 'event')
    const w = this.#world
    const data = structuredClone(validateInput(value, 'event.value'))
    return w.atomic(() => enqueue(w, w.row(id), { name, value: data }), mapReaders(map))
  }
  tick(id) {
    const w = this.#world
    return w.atomic(() => tick(w, id === undefined ? w.rows.filter(Boolean) : [w.row(id)]))
  }
}

export function compileProject(project, options) {
  return new Engine(project, options)
}
