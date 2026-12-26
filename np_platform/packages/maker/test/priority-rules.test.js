import test from 'node:test'
import assert from 'node:assert/strict'
import { example } from '../../../desktop/examples.js'
import { compileProject, createTurns } from '../../../script.js'
import { buildProject, decodeProject, encodeProject } from '../../project/index.js'
import { copy, Draft, newProject } from '../model.js'
import { priorityEntries, priorityUses, readPriority, removePriority, writePriority } from '../priority-model.js'

test('Barfight · отрицательный дробный приоритет меняет очередь, без перезаписи типов и других имён', async () => {
  const source = await example('barfight')
  const original = buildProject(source)
  const order = project => {
    const build = buildProject(project)
    return createTurns(compileProject(build.script), build.scene.participants).order
  }
  assert.deepEqual(order(source), ['human', 'goblin', 'bartender'])
  const draft = new Draft(source)
  draft.edit('Первым ходит гоблин', s => writePriority(s, 'goblin', 'goblin', '-0,75'))
  const restored = decodeProject(encodeProject(draft.value))
  assert.deepEqual(order(restored), ['goblin', 'human', 'bartender'])
  assert.equal(restored.rules.priorities.goblin, -0.75)
  assert.equal(priorityEntries(restored)[0][0], 'goblin')
  assert.deepEqual(Object.keys(restored.rules.priorities), Object.keys(source.rules.priorities))
  assert.deepEqual(restored.rules.types, source.rules.types)
  assert.throws(() => removePriority(restored, 'goblin'), /Goblin/)
  draft.travel()
  assert.equal(buildProject(draft.value).id, original.id)
})

test('Общая мастерская · порядок статусов влияет на опыт владельца и рейтинг пропуска', async () => {
  const project = await example('workshop')
  const values = () => {
    const world = compileProject(buildProject(project).script)
    world.apply('а', 'Бонус')
    world.apply('а', 'Удвоение')
    return [world.get('а', 'опыт'), world.get('карта', 'уровень')]
  }
  assert.deepEqual(values(), [16, 42])
  writePriority(project, 'множитель', 'множитель', '−1.25')
  assert.deepEqual(values(), [13, 36])
  assert.deepEqual(priorityUses(project).get('множитель').map(item => item.path),
    ['rules.types.Мастер.statuses.Удвоение.priority'])
  assert.throws(() => removePriority(project, 'множитель'), /Удвоение/)
})

test('Отображаются только исходные ссылки на ход, триггеры, статус и модификатор, включая абстрактный тип', () => {
  const s = newProject('Стража')
  s.rules.priorities = { сначала: -2, одновременно: -2 }
  s.rules.types.Боец = {
    abstract: true, turnPriority: 'сначала', fields: { защита: 4, сигнал: 0 },
    triggers: { Тревога: { event: 'враг', priority: 'сначала', do: ['self.сигнал += 1'] } },
    statuses: {
      Щит: {
        priority: 'сначала',
        modifiers: [{ field: 'защита', add: 2, priority: 'сначала' }, { field: 'защита', mul: 2 }],
        triggers: { Ответ: { event: 'враг', priority: 'сначала', do: ['self.сигнал += 2'] } },
      },
      Свет: { priority: -2, on_apply: ["log('сначала')"] },
    },
  }
  s.rules.types.Страж = { extends: 'Боец', statuses: { Свет: null } }
  s.campaign.entities = { ива: { type: 'Страж' } }
  const paths = priorityUses(s)
  assert.deepEqual(paths.get('сначала').map(item => item.path), [
    'rules.types.Боец.turnPriority',
    'rules.types.Боец.triggers.Тревога.priority',
    'rules.types.Боец.statuses.Щит.priority',
    'rules.types.Боец.statuses.Щит.modifiers[0].priority',
    'rules.types.Боец.statuses.Щит.triggers.Ответ.priority',
  ])
  assert.equal(paths.has('одновременно'), false)
  removePriority(s, 'одновременно')
  const world = compileProject(buildProject(s).script)
  world.apply('ива', 'Щит')
  world.emit('ива', 'враг')
  assert.equal(world.get('ива', 'сигнал'), 3)
  assert.equal(world.get('ива', 'защита'), 12)
  const status = s.rules.types.Боец.statuses.Щит
  delete s.rules.types.Боец.turnPriority
  delete s.rules.types.Боец.triggers.Тревога.priority
  delete status.priority
  delete status.modifiers[0].priority
  assert.throws(() => removePriority(s, 'сначала'), /Ответ/)
  delete status.triggers.Ответ.priority
  removePriority(s, 'сначала')
  assert.equal(Object.hasOwn(s.rules, 'priorities'), false)
  buildProject(s)
})

test('Именованный и числовой приоритеты различаются, ошибочный ввод оставляет проект целым', () => {
  const project = newProject('Лагерь')
  writePriority(project, undefined, 'сбор', '0')
  const values = project.rules.priorities
  assert.equal(readPriority(' сбор ', values), 'сбор')
  assert.equal(readPriority('0', values), 0)
  assert.equal(readPriority(' -4,25 ', values), -4.25)
  assert.equal(readPriority(' ', values), undefined)
  const original = copy(project)
  assert.throws(() => readPriority('сбро', values), /приоритета/)
  assert.throws(() => writePriority(project, undefined, 'сбор', '5'), /уже существует/)
  assert.throws(() => writePriority(project, 'сбор', 'подъём', '5'), /сохранив имя/)
  assert.throws(() => writePriority(project, 'сбор', 'сбор', '1e500'), /число/)
  assert.deepEqual(project, original)
})
