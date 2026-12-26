import test from 'node:test'
import assert from 'node:assert/strict'
import { compileProject, formatLambda } from '../../../script.js'
import { example } from '../../../desktop/examples.js'
import { inspect, parse } from '../../../desktop/inspect.js'
import { buildProject } from '../../project/index.js'
import { formulaScope, makeCollection, renameItem } from '../formula-collections.js'
import { describeFormula, formulaOperators, makeOperation, replaceBranch } from '../formula-tree.js'
import { formulaResult, readFormula } from '../formula-source.js'

const api = { parse, format: formatLambda }
const source = await example('outpost')
const inspection = inspect(source)
const ctx = { source, inspection }
const ops = formulaOperators(source, inspection)
const volley = source.rules.types.Стрелок.actions.Залп
const scopeFor = (selfType = 'Стрелок', params = volley.params) =>
  formulaScope(ctx, { selfType, fields: inspection.schema.types[selfType].fields, params })
const scope = scopeFor()
const show = (tree, within = scope) => describeFormula(tree, ops, within.fields, undefined, false, within)
const field = path => ({ var: path })
const targets = field('цели')

test('Заслон · rebuild the exact volley predicate and strength, run one and two targets', async () => {
  const count = makeOperation(ops.get('count'), targets, scope)
  const blank = makeOperation(ops.get('all'), targets, scope)
  const pending = show(blank)
  assert.deepEqual(pending.slots.map(node => node.key), ['1.1'])
  const named = renameItem(pending.list[0], 'враг')
  const all = replaceBranch(named, [1, 1], { вПрицеле: [field('self'), field('враг')] })
  const lower = { and: [field('self.живойХод'), { '>=': [count, 1] }] }
  const both = { and: [lower, { '<=': [count, 2] }] }
  const predicate = { and: [both, all] }
  const power = { if: [{ '==': [count, 1] }, 5, 3] }
  const script = structuredClone(source)
  const next = script.rules.types.Стрелок.actions.Залп
  next.when = (await formulaResult(api, { category: 'predicate' }, undefined, predicate)).value
  next.do[1].let.сила = (await formulaResult(api, { category: 'expression' }, undefined, power)).value
  assert.deepEqual(next, volley)
  assert.equal(show(predicate).problem, undefined)
  const build = buildProject(script)
  for (const цели of [[], ['reserve'], ['scout'], ['scout', 'thrower']]) {
    const world = compileProject(build.script)
    const valid = цели.length > 0 && !цели.includes('reserve')
    assert.equal(world.check('ira', 'Залп', { цели }).ok, valid)
    if (!valid) continue
    const health = цели.map(id => world.get(id, 'здоровье'))
    const turn = world.run('ira', 'Залп', { цели })
    assert.equal(turn.log.length, цели.length)
    цели.forEach((id, i) => assert.equal(world.get(id, 'здоровье'), health[i] - (цели.length === 1 ? 5 : 3)))
  }
})

test('a selector binds its item only in the body and keeps let, action and nested scopes separate', async () => {
  const options = { ...volley.params, сила: 'Number', элемент: 'Number' }
  const outer = scopeFor('Стрелок', options)
  const text = 'all(цели, враг=> any(цели, другой => другой.здоровье >= враг.здоровье && враг.имя != "враг.имя"))'
  const tree = parse('predicate', text).tree
  const form = show(tree, outer)
  assert.equal(form.problem, undefined)
  const [all, any] = form.list.filter(n => n.kind === 'collection')
  assert.equal(all.itemType, 'Противник')
  assert.equal(all.children[0].scope.fields.has('враг'), false)
  assert.equal(any.scope.fields.get('враг.здоровье').type, 'Number')
  assert.equal(any.children[0].scope.fields.has('другой'), false)
  const inner = any.children[1].scope.fields
  for (const name of ['сила', 'элемент', 'цели', 'self', 'враг', 'другой']) assert.ok(inner.has(name), name)
  assert.equal(outer.fields.has('враг'), false)
  assert.equal(makeOperation(ops.get('filter'), targets, outer).filter[1].lambda[0], 'элемент2')
  for (const name of ['', 'self', 'цели', 'другой', 'сила', 'не имя']) assert.throws(() => renameItem(all, name))
  const changed = renameItem(all, 'противник')
  const result = await formulaResult(api, { category: 'predicate', value: text }, tree, changed)
  assert.equal(result.value, text.replace('враг=>', 'противник=>')
    .replace('враг.здоровье', 'противник.здоровье').replace('враг.имя', 'противник.имя'))
  assert.deepEqual(tree, parse('predicate', text).tree)
  assert.deepEqual(options, { цели: 'Set<Противник>', сила: 'Number', элемент: 'Number' })
})

test('ordinary action locals can use source, event or stacks when no contextual binding exists', () => {
  const tree = parse('predicate', 'all(цели, враг => вПрицеле(self, враг))').tree
  const root = show(tree).list[0]
  const contexts = {
    source: { sourceType: 'Противник', grantedBy: inspection.schema.types.Противник.fields },
    event: { trigger: true },
    stacks: { params: { ...volley.params, stacks: 'Number' } },
  }
  for (const [name, context] of Object.entries(contexts)) {
    const changed = renameItem(root, name)
    const inside = show(changed).list[0].children[1].scope.fields
    assert.equal(inside.get(name + '.здоровье').type, 'Number')
    const script = structuredClone(source)
    script.rules.types.Стрелок.actions.Залп.when = changed
    assert.ok(compileProject(buildProject(script).script).check('ira', 'Залп', { цели: ['scout'] }).ok)
    const reserved = formulaScope(ctx, { selfType: 'Стрелок', params: volley.params, ...context })
    assert.throws(() => renameItem(show(tree, reserved).list[0], name), /занят/)
  }
})

test('indexing after filter/sort keeps original syntax and independent sibling names', async () => {
  const post = scopeFor('Пост', {})
  const value = source.rules.types.Пост.fields.скоростьПогони.calc
  const category = 'expression'
  const tree = await readFormula(api, category, value)
  const form = show(tree, post)
  const sort = form.list.find(n => n.op?.key === 'sort_by')
  const filter = form.list.find(n => n.op?.key === 'filter')
  assert.equal(sort.type, 'List<Противник>')
  assert.equal(filter.itemType, 'Противник')
  const next = replaceBranch(tree, filter.path, renameItem(filter, 'кто'))
  const edited = await formulaResult(api, { category, value }, tree, next)
  assert.equal(edited.value, value.replace('враг => враг.активен', 'кто => кто.активен'))
  assert.match(edited.value, /\[0\]\.скорость/)
  const project = structuredClone(source)
  project.rules.types.Пост.fields.скоростьПогони.calc = edited.value
  assert.deepEqual(inspect(project).errors, [])
  for (const original of [tree, { category, tree }]) {
    const saved = await formulaResult(api, { category, value: original }, tree, next)
    assert.deepEqual(saved.value, original === tree ? next : { category, tree: next })
  }
})

test('optional count and sum bodies, type diagnostics and unsupported shapes', async () => {
  const count = makeCollection(ops.get('count'), targets, scope)
  const sum = makeCollection(ops.get('sum'), targets, scope)
  assert.equal(show(count).slots.length, 0)
  assert.equal(show(sum).slots[0].expected, 'Number')
  const predicate = makeCollection(ops.get('count'), targets, scope, null, true)
  assert.equal(show(predicate).slots[0].expected, 'Boolean')
  assert.match(show({ count: [false] }).problem.error, /список/)
  assert.match(show({ all: [targets, { lambda: ['кто', 1] }] }).problem.error, /Да \/ нет/)
  assert.match(show({ sum: [targets] }).problem.error, /число/)
  assert.equal(show({ sum: [[1, 2, 3]] }).problem, undefined)
  const unsupported = { all: [targets, { lambda: ['друг', true], extra: 2 }] }
  assert.equal(show(unsupported).list[0].kind, 'opaque')
  const tree = { and: [unsupported, true] }
  const changed = replaceBranch(tree, [1], false)
  const { value } = await formulaResult(api, { category: 'predicate', value: tree }, tree, changed)
  assert.deepEqual(value.and[0], unsupported)
})

test('all supported selectors round-trip and run together in the actual outpost rules', async () => {
  const script = structuredClone(source)
  const tests = [
    'all(цели, враг => вПрицеле(self, враг))',
    'any(цели, кто => кто.здоровье == 8)',
    'count(цели, кто => кто.здоровье == 8) == 1',
    'sum(цели, кто => кто.здоровье) == 17',
    'sum(map(цели, кто => кто.здоровье)) == 17',
    'count(filter(цели, кто => кто.активен)) == 2',
    'get(sort_by(цели, кто => кто.здоровье), 0) == min_by(цели, кто => кто.здоровье)',
    'get(sort_by(цели, кто => кто.здоровье), 1) == max_by(цели, кто => кто.здоровье)',
  ]
  const when = tests.join(' && ')
  const tree = parse('predicate', when).tree
  const form = show(tree)
  assert.equal(form.problem, undefined)
  assert.equal(form.list.some(n => n.kind === 'opaque'), false)
  assert.equal(new Set(form.list.filter(n => n.kind === 'collection').map(n => n.op.key)).size, 9)
  const result = await formulaResult(api, { category: 'predicate' }, undefined, tree)
  script.rules.types.Стрелок.actions.Залп.when = result.value
  const game = compileProject(buildProject(script).script)
  assert.ok(game.check('ira', 'Залп', { цели: ['scout', 'thrower'] }).ok)
  assert.ok(!game.check('ira', 'Залп', { цели: ['thrower'] }).ok)
})
