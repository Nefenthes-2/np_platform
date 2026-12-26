import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { compileProject } from '../../../script.js'
import { buildProject, decodeProject, encodeProject } from '../../project/index.js'
import { copy, Draft, fieldsOf, move, newProject } from '../model.js'
import {
  countValue, dependentMasks, editModifier, modifierFields, priorityValue, removeStatus, statusRows, writeStatus,
} from '../status-model.js'

const guard = decodeProject(await readFile(new URL('../../../examples/guard.json', import.meta.url)), 'guard.json')

test('Стойка, собранная в форме, меняет вычисляемую защиту и снимается после двух тиков героя', () => {
  const source = copy(guard)
  delete source.rules.types.Герой.statuses
  const fields = fieldsOf(source, null, 'Герой')
  assert.deepEqual(modifierFields(fields), ['активации', 'защита'])
  const definition = {
    duration: countValue('2', 'Длительность'),
    modifiers: [editModifier({ field: 'активации', add: 1 }, 'защита', 'add', 2)],
    on_apply: ['self.активации += 1'],
  }
  writeStatus(source, 'Герой', 'Стойка', definition, true)
  const built = buildProject(decodeProject(encodeProject(source)))
  const world = compileProject(built.script)
  world.set('badge', 'владелец', 'ira')
  assert.equal(world.get('ira', 'защита'), 7)
  world.run('ira', 'Страж.Стойка')
  assert.equal(world.get('ira', 'защита'), 9)
  assert.equal(world.get('ira', 'активации'), 1)
  world.tick('ira')
  world.tick('lev')
  assert.equal(world.get('ira', 'защита'), 9)
  world.tick('ira')
  assert.equal(world.get('ira', 'защита'), 7)
})

test('Правка срока сохраняет дерево, обработчики, триггер и выданное действие в исходном порядке', () => {
  const source = copy(guard)
  source.rules.priorities = { основа: -2, бонус: 1.5 }
  const spec = source.rules.types.Герой.statuses.Стойка
  spec.priority = priorityValue('бонус', source.rules.priorities)
  spec.maxStacks = countValue('3', 'Максимум')
  spec.reapply = 'add'
  spec.modifiers = [
    { field: 'защита', add: { '*': [2, { var: 'stacks' }] } },
    { field: 'защита', priority: 'основа', override: 10 },
  ]
  spec.on_tick = [{ if: 'stacks > 1', then: ['self.активации += stacks'] }]
  spec.on_expire = ['self.активации += 1']
  spec.grants = { Прикрыться: { do: ['self.активации += stacks'] } }
  spec.triggers = { Отметка: { event: 'дозор', do: ['self.активации += 1'] } }
  const draft = new Draft(source)
  const change = copy(spec)
  change.duration = 1
  draft.edit('Срок', s => writeStatus(s, 'Герой', 'Стойка', change))
  const loaded = decodeProject(encodeProject(draft.value))
  assert.equal(JSON.stringify(loaded.rules.types.Герой.statuses.Стойка), JSON.stringify({ ...spec, duration: 1 }))
  const world = compileProject(buildProject(loaded).script)
  world.apply('ira', 'Стойка')
  world.apply('ira', 'Стойка', 3)
  assert.equal(world.get('ira', 'защита'), 16)
  world.emit('ira', 'дозор')
  world.run('ira', 'Прикрыться')
  world.tick('ira')
  assert.equal(world.get('ira', 'активации'), 10)
  assert.equal(world.get('ira', 'защита'), 4)
  assert.equal(world.actions('ira').some(a => a.name === 'Прикрыться'), false)
  draft.travel()
  assert.equal(draft.dirty, false)
  draft.travel(true)
  assert.deepEqual(draft.value, loaded)
})

test('Порядок модификаторов при равном приоритете влияет на итог, константы и необязательные числа исключены', () => {
  const s = copy(guard)
  const hero = s.rules.types.Герой
  hero.fields.предел = { calc: 'self.активации + 10', constant: true }
  hero.fields.запас = { type: 'Number?' }
  const spec = hero.statuses.Стойка
  spec.modifiers.push(editModifier({ field: 'защита', add: 2, priority: 0 }, 'защита', 'mul', 2, 0))
  const run = () => {
    const world = compileProject(buildProject(s).script)
    assert.deepEqual(modifierFields(fieldsOf(s, { schema: world.schema() }, 'Герой')), ['активации', 'защита'])
    world.apply('ira', 'Стойка')
    return world.get('ira', 'защита')
  }
  assert.equal(run(), 12)
  move(spec.modifiers, 1, -1)
  assert.equal(run(), 10)
  spec.modifiers[1].priority = priorityValue('-0.5', {})
  assert.equal(run(), 12)
  assert.throws(() => priorityValue('отсутствует', {}), /приоритета/)
  assert.throws(() => countValue('1.5', 'Длительность'), /целое/)
  assert.throws(() => countValue('0', 'Максимум'), /целое/)
})

test('Наследование, локальное переопределение, отключение и восстановление не меняют родителя', () => {
  const source = newProject('Дозор')
  source.rules.types = {
    Боец: { fields: { защита: 4 }, statuses: { Стойка: { duration: 2 }, Защита: {} } },
    Страж: { extends: 'Боец', statuses: { Дозор: {} } },
    Разведчик: { extends: 'Страж', statuses: { Стойка: null } },
    Ветеран: { extends: 'Страж', statuses: { Стойка: { duration: 4 } } },
    Проводник: { extends: 'Ветеран', statuses: { Стойка: null } },
  }
  const draft = new Draft(source)
  const status = () => statusRows(draft.value, 'Страж').get('Стойка')
  const edit = value => draft.edit('Правка', s => writeStatus(s, 'Страж', 'Стойка', value))
  const remove = () => draft.edit('Снять', s => removeStatus(s, 'Страж', 'Стойка'))
  assert.equal(status().owner, 'Боец')
  assert.equal(edit(copy(status().value)), false)
  assert.throws(() => writeStatus(draft.value, 'Страж', 'Стойка', {}, true), /уже есть/)
  assert.throws(() => writeStatus(draft.value, 'Страж', 'Два слова', {}, true), /имя/)
  edit({ duration: 3 })
  assert.equal(status().parent, 'Боец')
  assert.deepEqual([...statusRows(draft.value, 'Страж').keys()], ['Стойка', 'Защита', 'Дозор'])
  assert.deepEqual(buildProject(draft.value).script.types.Боец, source.rules.types.Боец)
  remove()
  assert.equal(draft.dirty, false)
  assert.deepEqual(dependentMasks(draft.value, 'Страж', status()), ['Разведчик'])
  remove()
  assert.equal(status().value, null)
  assert.equal(statusRows(draft.value, 'Разведчик').has('Стойка'), false)
  assert.deepEqual(buildProject(draft.value).script.types.Проводник, source.rules.types.Проводник)
  remove()
  assert.equal(status().owner, 'Боец')
  draft.travel()
  draft.travel()
  assert.deepEqual(draft.value, source)
})

test('В незавершённом черновике неподдерживаемые параметры остаются на своих местах', () => {
  const s = copy(guard)
  const spec = s.rules.types.Герой.statuses.Стойка
  spec.записка = { cue: 'звон щита', text: 'Удар\r\nвторой' }
  spec.modifiers[0] = { priority: 'поздно', field: 'защита', add: ' 2 * stacks ', цвет: 'белый' }
  spec.reapply = 'новое_правило'
  const next = copy(spec)
  next.modifiers[0] = editModifier(next.modifiers[0], 'защита', 'mul', ' 2 * stacks ', 'поздно')
  writeStatus(s, 'Герой', 'Стойка', next)
  assert.equal(JSON.stringify(s.rules.types.Герой.statuses.Стойка),
    JSON.stringify(spec).replace('"add":', '"mul":'))
})
