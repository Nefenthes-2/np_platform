import test from 'node:test'
import assert from 'node:assert/strict'
import { compileProject, describeProject, formatLambda } from '../../../script.js'
import { parse } from '../../../desktop/inspect.js'
import { example } from '../../../desktop/examples.js'
import {
  describeFormula, diceText, diceValues, enumChoices, FormulaDraft, formulaOperators, makeOperation, replaceBranch,
} from '../formula-tree.js'
import { formulaResult, readFormula } from '../formula-source.js'

const api = { parse, format: formatLambda }
const ops = formulaOperators({})
const edit = async (value, path, next, category = 'expression') => {
  const tree = await readFormula(api, category, value)
  const result = await formulaResult(api, { category, value }, tree, replaceBranch(tree, path, next))
  return result.value
}

test('construct a nested expression and condition using the real NP Script bridge', async () => {
  const draft = new FormulaDraft(undefined)
  draft.replace([], makeOperation(ops.get('+')), [0])
  draft.replace([0], 10)
  draft.replace([1], makeOperation(ops.get('*')), [1, 0])
  draft.replace([1, 0], { var: 'self.сила' })
  const before = draft.tree
  assert.deepEqual(describeFormula(draft.tree, ops, new Map()).slots.map(n => n.key), ['1.1'])
  draft.replace([1, 1], 2)
  assert.equal((await formulaResult(api, { category: 'expression' }, undefined, draft.tree)).value, '10 + self.сила * 2')
  draft.undo()
  assert.equal(draft.tree, before)
  draft.undo(true)
  assert.equal(draft.tree['+'][1]['*'][1], 2)
  const condition = { and: [{ '>=': [{ var: 'self.силы' }, 2] }, { '>': [{ var: 'цель.здоровье' }, 0] }] }
  const opts = { category: 'predicate' }
  assert.equal((await formulaResult(api, opts, undefined, condition)).value, 'self.силы >= 2 && цель.здоровье > 0')
  assert.equal(describeFormula(condition, ops, new Map(), 'Boolean').problem, undefined)
})

test('retain original source verbatim, including opaque selectors, method calls and string escaping', async () => {
  const source = '  sum(self.вещи, x=> x.цена)  + (self.сила *  2)  '
  assert.equal(await edit(source, [1, 1], 2), source)
  assert.equal(await edit(source, [1, 1], 3), source.replace('  2', '  3'))
  assert.equal(await edit('self.вещи.count()  >   2', [1], 0), 'self.вещи.count()  >   0')
  const ternary = "  self.готов ? \"a, :) ' \\\\ b\" :  (self.готов ? 'сам' : 'она')  "
  assert.equal(await edit(ternary, [2, 2], 'он'), ternary.replace("'она'", "'он'"))
  assert.equal(await edit('self.силы>=2  &&  цель.здоровье > 0', [0, 1], 3, 'predicate'),
    'self.силы>=3  &&  цель.здоровье > 0')
  assert.equal(await edit('min( 2,  3,  4 ) + max(3, 6)', [0, 2], 5), 'min( 2,  3,  5 ) + max(3, 6)')
  assert.equal(await edit('self.сила * 2', [1], { '+': [4, 5] }), 'self.сила * (4 + 5)')
  assert.equal(await edit('2e-6 - -2', [1], { '-': [3] }), '2e-6 - -3')
})

test('changing the operation and wrapping a fragment retain literal spelling and original notation', async () => {
  const comparison = 'self.имя == "Лис"'
  const operands = parse('predicate', comparison).tree['==']
  assert.equal(await edit(comparison, [], { '!=': operands }, 'predicate'), 'self.имя != "Лис"')
  const method = 'self.вещи.count() > 0'
  assert.equal(await edit(method, [], { '>=': parse('predicate', method).tree['>'] }, 'predicate'),
    'self.вещи.count() >= 0')
  const opaque = 'sum(self.вещи, x=> x.цена)'
  const wrapped = { '*': [parse('expression', opaque).tree, 2] }
  assert.equal(await edit(opaque, [], wrapped), opaque + ' * 2')
  const sum = 'self.сила +  2'
  assert.equal(await edit(sum, [], { '*': [parse('expression', sum).tree, 3] }), '(' + sum + ') * 3')
})

test('strings are literals in trees and quoted at the root, never variable paths or expressions', async () => {
  const text = "self.сила + 'имя' \\ строка\nещё"
  const tree = { if: [{ var: 'self.готов' }, 'self.здоровье', 'нет'] }
  const edited = await edit(tree, [2], text)
  assert.deepEqual(edited, { if: [{ var: 'self.готов' }, 'self.здоровье', text] })
  assert.equal(tree.if[2], 'нет')
  for (const root of [tree, undefined, false, 1, null, "'слово'"]) {
    const next = await edit(root, [], text)
    assert.equal(typeof next, 'string')
    assert.equal(parse('expression', next).tree, text)
  }
  assert.equal(await readFormula(api, 'expression', '  '), undefined)
  assert.equal(await readFormula(api, 'expression', "''"), '')
  assert.equal(await readFormula(api, 'expression', 'null'), null)
  const wrapper = { tree, category: 'expression' }
  const changed = await edit(wrapper, [1], 'ветер')
  assert.deepEqual(Object.keys(changed), ['tree', 'category'])
  assert.deepEqual(changed.tree.if.slice(1), ['ветер', 'нет'])
})

test('edits preserve unsupported trees, multi-operand operators and branch identities without reformatting', async () => {
  const opaque = { custom: { original: ['путь', false] } }
  const tree = { '+': [opaque, 10, 3] }
  const value = await edit(tree, [2], 4)
  assert.deepEqual(value, { '+': [opaque, 10, 4] })
  assert.deepEqual(tree, { '+': [opaque, 10, 3] })
  assert.equal(describeFormula(tree, ops, new Map()).byKey.get('0').kind, 'opaque')
  const history = new FormulaDraft(tree)
  const group = {}
  for (const n of [1, 14, 147]) history.replace([1], n, [1], group)
  assert.equal(history.tree['+'][0], opaque)
  history.undo()
  assert.equal(history.tree, tree)
  history.undo(true)
  assert.equal(history.tree['+'][1], 147)
  history.replace([1], 10)
  assert.equal(history.changed, false)
})

test('function argument order, visible type errors and valid dice boundaries', async () => {
  const source = await example('lighthouse')
  const project = formulaOperators(source)
  assert.deepEqual(project.get('call:рядом').roles, ['кто', 'x', 'y'])
  const fn = { рядом: [{ var: 'self' }, 2, 0] }
  assert.equal((await edit(undefined, [], fn, 'predicate')), 'рядом(self, 2, 0)')
  assert.equal(describeFormula(fn, project, new Map(), 'Boolean').list[0].type, 'Boolean')
  assert.equal(describeFormula({ '*': [false, 2] }, ops, new Map()).problem.key, '0')
  assert.equal(describeFormula({ if: [true, null, 2] }, ops, new Map(), 'Number?').problem, undefined)
  assert.equal(describeFormula({ '==': [null, { var: 'цель' }] }, ops, new Map(), 'Boolean').problem, undefined)
  assert.deepEqual(diceValues('d8-3'), [1, 8, -3])
  assert.equal(diceText(100, 2, 0), '100d2')
  assert.equal(diceText(2, 6, 1), '2d6+1')
  for (const args of [[0, 6, 0], [101, 6, 0], [1, 0, 0], [1, 6, 0.1]]) assert.throws(() => diceText(...args))
})

test('real enum constants and text with the same spelling remain distinct across edits', async () => {
  const arena = await example('arena')
  const enums = enumChoices(arena)
  assert.equal(enums.get('Тактика.Защита').type, 'Тактика')
  const node = parse('expression', 'Тактика.Защита').tree
  assert.deepEqual(node, { var: 'Тактика.Защита' })
  assert.equal(describeFormula(node, ops, enums).list[0].field.enumeration, true)
  assert.equal(describeFormula('Тактика.Защита', ops, enums).list[0].kind, 'text')
  assert.equal(await edit(undefined, [], node), 'Тактика.Защита')
  assert.equal(await edit(undefined, [], 'Тактика.Защита'), "'Тактика.Защита'")
})

test('predicates remain pure inside do, while ordinary effect values can roll once', () => {
  const rules = { name: 'Проба', version: '1.0.0', types: { Боец: { fields: { сила: 2 } } },
    entities: { герой: { type: 'Боец' } } }
  const when = "roll('d6') > 0"
  const tree = parse('predicate', when).tree
  assert.match(describeFormula(tree, ops, new Map(), 'Boolean', false).problem.error, /Бросок/)
  rules.types.Боец.actions = { Проба: { do: [{ if: when, then: ['self.сила += 1'] }] } }
  assert.throws(() => describeProject(rules), e => e.code === 'RANDOM')
  rules.types.Боец.actions.Проба.do = [{ let: { бросок: "roll('d6')" },
    do: [{ if: 'бросок > 0', then: ['self.сила += 1'] }] }]
  const world = compileProject(rules)
  assert.equal(world.run('герой', 'Проба', {}).rolls.length, 1)
  assert.equal(world.get('герой', 'сила'), 3)
})

test('bridge parse failures cannot silently swap the expression for a different tree', async () => {
  await assert.rejects(() => readFormula(api, 'expression', '10 +'))
  const broken = { parse, format: () => '0' }
  await assert.rejects(() => formulaResult(broken, { value: '10', category: 'expression' }, 10, 11), /структуру/)
  await assert.rejects(() => formulaResult(api, { category: 'expression' }, undefined, undefined), /Заполните/)
})
