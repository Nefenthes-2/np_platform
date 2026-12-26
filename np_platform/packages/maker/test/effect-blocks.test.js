import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { inspect, parse } from '../../../desktop/inspect.js'
import { compileProject, formatLambda } from '../../../script.js'
import { buildProject, decodeProject, encodeProject } from '../../project/index.js'
import { blockScope } from '../effect-blocks.js'
import { scopeFor } from '../effect-input.js'
import { blockValues, effectSources, readEffects, writeBlock, writeCommand } from '../effect-model.js'
import { fieldChoices } from '../scope-fields.js'

const api = { parse, format: formatLambda }
const project = decodeProject(readFileSync(new URL('../../../examples/outpost.json', import.meta.url)))
const inspection = inspect(project)
const ctx = { source: project, inspection }
const actions = project.rules.types.Стрелок.actions
const outer = { selfType: 'Стрелок', fields: inspection.schema.types.Стрелок.fields, params: actions.Залп.params }
const path = name => ({ var: name })
const binding = (name, source) => ({ name, source, tree: parse('expression', source).tree })
const choices = options => new Map(fieldChoices(ctx, options).map(field => [field.path, field]))

test('Залп · сила → враг → урон, у каждого имени собственная область видимости', async () => {
  const snapshot = structuredClone(outer)
  const [, power] = await readEffects(api, actions.Залп.do)
  const [loop] = await readEffects(api, power.source.do)
  const [damage] = await readEffects(api, loop.source.do)
  assert.deepEqual([power.op, loop.op, damage.op], ['let', 'for_each', 'let'])
  const prepared = blockScope(ctx, outer, power.op, blockValues(power))
  const each = blockScope(ctx, prepared, loop.op, blockValues(loop))
  const hit = blockScope(ctx, each, damage.op, blockValues(damage))
  assert.deepEqual(hit.params, { цели: 'Set<Противник>', сила: 'Number', враг: 'Противник', урон: 'Number' })
  const fields = choices(hit)
  assert.equal(fields.get('враг.здоровье').writable, true)
  assert.equal(fields.get('враг.имя').type, 'String')
  assert.equal(fields.get('урон').writable, false)
  assert.equal(choices(each).has('урон'), false)
  assert.equal(choices(prepared).has('враг'), false)
  assert.equal(choices(outer).has('сила'), false)
  assert.deepEqual(outer, snapshot)
})

test('Последовательные значения, коллекция по формуле, запрет дублирования и неверного типа', () => {
  const values = [binding('отряд', 'self.пост.отряд'), binding('товарищ', 'min_by(отряд, x => x.здоровье)'),
    binding('имя', 'товарищ.имя'), binding('подпись', "'self.пост.отряд'")]
  const inner = blockScope(ctx, outer, 'let', values)
  assert.deepEqual(inner.params, { ...outer.params, отряд: 'List<Боец>', товарищ: 'Боец?', имя: 'String', подпись: 'String' })
  const live = blockScope(ctx, inner, 'for_each', [binding('друг', 'filter(отряд, x => x.жив)')])
  assert.equal(live.params.друг, 'Боец')
  assert.equal(choices(live).get('друг.здоровье').writable, true)
  for (const name of ['self', 'цели', 'отряд', 'не имя', '']) {
    assert.throws(() => blockScope(ctx, inner, 'let', [binding(name, 2)]), /имя|Имя/)
  }
  assert.throws(() => blockScope(ctx, outer, 'let', [...values, values[0]]), /занято/)
  assert.throws(() => blockScope(ctx, inner, 'for_each', [binding('друг', 'self.здоровье')]), /список или множество/)
  assert.equal(blockScope(ctx, outer, 'for_each', [binding('ячейка', 'self.пост.настил')]).params.ячейка, 'List<Number>')
})

test('Числовой source в обычном действии не подменяет объект выдачи способности', () => {
  const values = [binding('source', 2), binding('event', 'source + 1'), binding('stacks', 'event + 1')]
  const inner = blockScope(ctx, outer, 'let', values)
  const scope = scopeFor(ctx, inner, fieldChoices(ctx, inner))
  for (const key of ['source', 'event', 'stacks']) {
    assert.equal(scope.paths.get(key).type, 'Number')
    assert.ok(!scope.actors.some(field => field.path === key))
  }
  const doc = structuredClone(project)
  doc.rules.types.Стрелок.actions.Залп.do = [
    { let: { source: 2, event: 'source + 1', stacks: 'event + 1' }, do: ['log(stacks)'] },
  ]
  assert.deepEqual(compileProject(buildProject(doc).script).run('ira', 'Залп', { цели: ['scout'] }).log, ['4'])
  const granted = { ...outer, sourceType: 'Стрелок', grantedBy: outer.fields }
  assert.throws(() => blockScope(ctx, granted, 'let', values), /занято/)
  assert.ok(scopeFor(ctx, granted, fieldChoices(ctx, granted)).actors.some(f => f.path === 'source'))
  const each = blockScope(ctx, outer, 'for_each', [binding('source', 'цели')])
  const entity = scopeFor(ctx, each, fieldChoices(ctx, each))
  assert.ok(entity.actors.some(f => f.path === 'source' && f.type === 'Противник'))
  assert.ok(entity.targets.some(f => f.path === 'source.здоровье'))
})

test('Порядок имён, строка с пробелами и ключи блока сохраняются при правке соседнего значения', async () => {
  const input = [{ do: ["log(подпись, сила)"], let: { подпись: '  "self.силы"   ', сила: '( 2 )' } }]
  const [before] = await readEffects(api, input)
  const values = blockValues(before)
  assert.equal(await writeBlock(api, 'let', values, input[0].do, before), before)
  const edit = await writeBlock(api, 'let', [values[0], binding('сила', 4)], input[0].do, before)
  assert.deepEqual(Object.keys(edit.source), ['do', 'let'])
  assert.deepEqual(Object.keys(edit.source.let), ['подпись', 'сила'])
  assert.equal(edit.source.let.подпись, input[0].let.подпись)
  assert.equal(edit.tree.let.подпись, 'self.силы')
  const moved = await writeBlock(api, 'let', values.slice().reverse(), input[0].do, before)
  assert.deepEqual(Object.keys(moved.source.let), ['сила', 'подпись'])
  assert.deepEqual(effectSources([before]), input)
  await assert.rejects(writeBlock(api, 'let', [values[0], values[0]], []), /своё имя/)
})

test('Дерево effect · литерал остаётся текстом, блоки не превращаются в строки', async () => {
  const wrapped = parse('effect', [{ let: { имя: "'друг.имя'" }, do: [
    { for_each: 'self.пост.отряд', as: 'друг', do: ["log(имя, друг.имя)"] },
  ] }])
  const [before] = await readEffects(api, wrapped)
  const [loop] = await readEffects(api, { category: 'effect', tree: before.source.do })
  const message = await writeCommand(api, 'log', [path('имя'), path('друг.имя'), 'готов'])
  const edited = await writeBlock(api, 'for_each', blockValues(loop), [message.tree], loop, true)
  const result = await writeBlock(api, 'let', blockValues(before), [edited.tree], before, true)
  const expected = structuredClone(wrapped)
  expected.tree[0].do[0].do[0].log.push('готов')
  assert.deepEqual(effectSources([result], wrapped), expected)
  assert.deepEqual(effectSources([before], wrapped), wrapped)
  const [unknown] = await readEffects(api, { category: 'effect', tree: [{ let: {}, do: [], extra: 'оставить' }] })
  assert.equal(unknown.op, 'opaque')
})

test('Изменённый Залп в .npprj компилируется и исполняется с новой силой', async () => {
  const [noise, power] = await readEffects(api, actions.Залп.do)
  const replacement = await writeBlock(api, 'let', [binding('сила', 'count(цели) == 1 ? 6 : 2')], power.source.do, power)
  const doc = structuredClone(project)
  doc.rules.types.Стрелок.actions.Залп.do = effectSources([noise, replacement])
  const build = buildProject(decodeProject(encodeProject(doc), 'outpost.npprj'))
  for (const [targets, health] of [[['scout'], [2, 9]], [['scout', 'thrower'], [6, 7]]]) {
    const world = compileProject(build.script)
    const result = world.run('ira', 'Залп', { цели: targets })
    assert.deepEqual(['scout', 'thrower'].map(id => world.get(id, 'здоровье')), health)
    assert.equal(result.log.length, targets.length)
  }
  assert.equal(actions.Залп.do[1].let.сила, 'count(цели) == 1 ? 5 : 3')
})
