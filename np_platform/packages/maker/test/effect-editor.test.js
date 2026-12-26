import test from 'node:test'
import assert from 'node:assert/strict'
import { parse } from '../../../desktop/inspect.js'
import { compileProject, describeProject, formatLambda } from '../../../script.js'
import { effectHistory, effectSources, readEffects, writeCommand, writeCondition } from '../effect-model.js'
import { pathHint, scopeFor } from '../effect-input.js'
import { fieldChoices } from '../scope-fields.js'
import { exampleRule, original, params } from '../checks/effect-fixture.mjs'

const api = { parse, format: formatLambda }
const ref = path => ({ var: path })
const run = world => world.run('ира', 'Передать', { цель: 'лев', число: 2 })

test('Соседние строки, let, for_each, литерал дерева и отсутствующее иначе остаются без изменений', async () => {
  const commands = original()
  const before = structuredClone(commands)
  let calls = 0
  const items = await readEffects({ parse(...args) { calls++; return parse(...args) } }, commands)
  assert.equal(calls, 1)
  assert.deepEqual(items.map(item => item.op), ['add', 'opaque', 'opaque', 'log', 'if'])
  assert.equal(await writeCommand(api, 'add', [ref('self.силы'), 1], items[0]), items[0])
  const edited = await writeCommand(api, 'sub', [ref('self.силы'), 2], items[0])
  const draft = effectHistory(items)
  draft.put(0, edited)
  draft.move(0, 1)
  draft.remove(3)
  draft.undo()
  assert.deepEqual(effectSources(draft.items), [commands[1], 'self.силы -= 2', ...commands.slice(2)])
  draft.undo()
  draft.undo()
  assert.deepEqual(effectSources(draft.items), before)
  draft.redo()
  const saved = effectSources(draft.items)
  assert.deepEqual(saved.slice(1), before.slice(1))
  assert.deepEqual(run(compileProject(exampleRule(saved))).log, ['self.силы привет', 'self.силы 2'])
  saved[1].do[0] = 'self.силы += 42'
  assert.deepEqual(commands, before)
  assert.deepEqual(draft.items[1].source, before[1])
})

test('Условие сохраняет формат исходника, отдельную ветку и порядок ключей', async () => {
  const source = { then: original(), if: ' self.готов   == true ' }
  const [before] = await readEffects(api, [source])
  const predicate = { source: 'self.готов == true', tree: before.tree.if }
  const result = await writeCondition(api, predicate, source.then, ["log('Нет')"], before)
  assert.deepEqual(result.source, { ...source, else: ["log('Нет')"] })
  assert.deepEqual(Object.keys(result.source), ['then', 'if', 'else'])
  const noElse = await writeCondition(api, predicate, [], [], before)
  assert.equal(Object.hasOwn(noElse.source, 'else'), false)
  const nested = await readEffects(api, noElse.source.then)
  assert.deepEqual(nested, [])
})

test('Дерево effect сохраняет литералы и новые команды в нативном виде', async () => {
  const originalTree = parse('effect', original())
  const items = await readEffects(api, originalTree)
  const amount = await writeCommand(api, 'add', [ref('self.запас'), -2.5])
  const native = effectSources([...items, amount], originalTree)
  assert.equal(native.category, 'effect')
  assert.deepEqual(native.tree.slice(0, items.length), originalTree.tree)
  assert.deepEqual(native.tree.at(-1), { add: [ref('self.запас'), -2.5] })
  assert.deepEqual(run(compileProject(exampleRule(native))).log, ['self.силы привет', 'self.силы 5'])
})

test('Неизвестный фрагмент и незаконченная формула не портят соседние команды', async () => {
  const raw = ['self.силы = (', 'self.силы += 2', { новое: [1, ref('self')] }, 'apply(выбрать(), "Дозор")']
  const result = await readEffects(api, raw)
  assert.deepEqual(result.map(item => item.op), ['opaque', 'add', 'opaque', 'opaque'])
  assert.ok(result[0].error)
  assert.deepEqual(effectSources(result), raw)
  await assert.rejects(readEffects(api, { if: true }), /список/)
})

test('Назначение, умножение, связь, набор, статусы, событие и журнал выполняются по порядку', async () => {
  const draft = []
  const text = "Путь C:\\Дозор · 'смена' <b>"
  for (const [op, ...args] of [
    ['set', ref('self.записка'), text], ['mul', ref('source.заряд'), 2],
    ['give', ref('self.отряд'), ref('цель')], ['apply', ref('цель'), 'Дозор', 2],
    ['log', ref('self.записка'), ref('source.заряд')],
    ['remove', ref('цель'), 'Дозор'], ['emit', ref('цель'), 'Прибытие', ref('число')],
    ['take', ref('self.отряд'), ref('цель')], ['link', ref('source.владелец'), ref('цель')],
  ]) draft.push(await writeCommand(api, op, args))
  const commands = effectSources(draft)
  assert.ok(commands.every(c => typeof c === 'string'))
  assert.equal(commands[1], 'source.заряд *= 2')
  const world = compileProject(exampleRule(commands))
  assert.deepEqual(run(world).log, [text + ' 6'])
  assert.equal(world.get('лев', 'получено'), 2)
  assert.equal(world.get('лев', 'снято'), 1)
  assert.deepEqual(world.get('ира', 'отряд'), [])
  assert.equal(world.get('ключ', 'владелец'), 'лев')
  assert.ok(world.actions('лев').some(a => a.name === 'Передать'))
  assert.ok(!world.actions('ира').some(a => a.name === 'Передать'))
})

test('Подсказки цели учитывают наследование, вычисляемые поля и необязательные связи', () => {
  const rules = exampleRule(), schema = describeProject(rules)
  const ctx = { source: { rules }, inspection: { schema } }
  const options = { selfType: 'Путник', sourceType: 'Ключ', fields: schema.types.Путник.fields,
    grantedBy: schema.types.Ключ.fields, params }
  const scope = scopeFor(ctx, options, fieldChoices(ctx, options))
  assert.ok(scope.targets.some(f => f.path === 'source.владелец'))
  assert.ok(!scope.targets.some(f => f.path === 'self.итог'))
  assert.ok(scope.accepts('Путник?', scope.paths.get('цель')))
  assert.ok(!scope.accepts('Путник', scope.paths.get('source.владелец')))
  assert.ok(!scope.accepts('Путник?', scope.paths.get('source')))
  assert.match(pathHint(scope, 'self.напарник.силы'), /self\.напарник != null/)
  assert.match(pathHint(scope, 'source.владелец', true), /source\.владелец != null/)
  assert.equal(pathHint(scope, 'source.владелец'), '')
})
