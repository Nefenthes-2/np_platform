import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compileProject, describeProject } from '../script.js'
import { inspect } from '../desktop/inspect.js'
import { buildProject, decodeProject } from '../packages/project/index.js'
import { fieldChoices } from '../packages/maker/scope-fields.js'

test('Знак стража · пути выданного действия принимаются компилятором и работают в партии', () => {
  const source = decodeProject(readFileSync(new URL('../examples/guard.json', import.meta.url)))
  const { types } = source.rules
  types.Участник = { abstract: true, fields: { здоровье: 5, запас: { calc: 'self.здоровье', constant: true } } }
  types.Герой.extends = 'Участник'
  types.Герой.relations.отряд = 'List<Герой>'
  source.campaign.entities.badge.relations.владелец = 'ira'
  const params = { цель: 'Герой', сила: 'Number', другой: 'Герой?', группа: 'Set<Герой>' }
  types.Знак.grants.Помочь = {
    params, do: ['цель.здоровье += сила', 'source.заряды -= 1', "apply(цель, 'Стойка')"],
  }
  const inspection = inspect(source)
  assert.deepEqual(inspection.errors, [])
  const { Герой, Знак } = inspection.schema.types
  const rows = fieldChoices({ source, inspection }, {
    selfType: 'Герой', sourceType: 'Знак', fields: Герой.fields, grantedBy: Знак.fields, params,
  })
  const at = Object.fromEntries(rows.map(row => [row.path, row]))
  assert.equal(Object.keys(at).length, rows.length)
  for (const path of ['self', 'source', 'цель', 'сила', 'self.запас', 'self.защита'])
    assert.equal(at[path].writable, false, path)
  for (const path of ['цель.здоровье', 'source.заряды', 'self.знак.владелец', 'self.отряд'])
    assert.equal(at[path].writable, true, path)
  assert.equal(at.цель.entityType, 'Герой')
  assert.equal(at.source.entityType, 'Знак')
  assert.equal(at['self.знак.владелец'].type, 'Герой?')
  assert.match(at['self.знак.владелец'].label, /может отсутствовать/)
  assert.deepEqual(at['self.знак.владелец.здоровье'].guards, ['self.знак.владелец'])
  assert.deepEqual(at['другой.здоровье'].guards, ['другой'])
  assert.equal(at['self.знак.владелец.знак'], undefined)
  assert.equal(at['self.отряд.здоровье'], undefined)
  assert.equal(at['группа.здоровье'], undefined)

  // Проверяем все пути в настоящем контексте grants без исполнения чтений через пустые связи.
  const probe = structuredClone(source.rules)
  probe.types.Знак.grants.Помочь.do = rows.map(({ path, writable }) =>
    writable ? path + ' = ' + path : 'log(' + path + ')')
  describeProject(probe)
  const world = compileProject(buildProject(source).script)
  world.run('ira', 'Помочь', { цель: 'lev', сила: 2, другой: null, группа: [] })
  assert.equal(world.get('lev', 'здоровье'), 7)
  assert.equal(world.get('badge', 'заряды'), 1)
  assert.equal(world.save().entities.lev.statuses.Стойка.remaining, 2)
})

test('Черновик без схемы · цикл наследования, подпись, пустая связь и незаконченная формула', () => {
  const source = {
    rules: { types: {
      Боец: { extends: 'Герой', fields: { жизни: 5, броня: { calc: 'self.' } } },
      Герой: { extends: 'Боец', relations: { друг: 'EntityRef<Герой>?' } },
    } },
    campaign: { ui: { fields: { Боец: { жизни: { label: 'Очки жизни' } } } } },
  }
  const rows = fieldChoices({ source, inspection: null }, {
    selfType: 'Герой', fields: {}, params: { stacks: 'Number', 'цель.': 'Герой' },
  })
  const at = Object.fromEntries(rows.map(row => [row.path, row]))
  assert.equal(at['self.жизни'].label, 'Очки жизни')
  assert.equal(at['self.броня'].writable, false)
  assert.equal(at['self.друг'].relation, true)
  assert.equal(at['self.друг.друг.жизни'].type, 'Number')
  assert.deepEqual(at['self.друг.друг.жизни'].guards, ['self.друг', 'self.друг.друг'])
  assert.equal(at.stacks.writable, false)
  assert.equal(at['цель.'], undefined)
  assert.equal(at.source, undefined)
})

test('Широкая циклическая схема · прямые поля доступны до обхода связей, длинный путь цел', () => {
  const name = 'переход'.repeat(20)
  const relations = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [name + i, 'Узел?']))
  const source = { rules: { types: { Узел: { relations } } } }
  const params = { цель: 'Узел', союзник: 'Узел', противник: 'Узел' }
  const rows = fieldChoices({ source }, { selfType: 'Узел', params })
  assert.ok(rows.length <= 1024)
  for (const root of ['self', ...Object.keys(params)]) {
    const field = rows.find(row => row.path === root + '.' + name + '199')
    assert.ok(field.label.length < 60)
    assert.equal(field.type, 'Узел?')
  }
})
