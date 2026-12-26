import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { tryAction } from '../desktop/try-action.js'
import { trialActors, trialInput } from '../packages/maker/trial.js'
import { buildProject } from '../packages/project/index.js'

const read = async name => JSON.parse(await readFile(new URL('../examples/' + name + '.json', import.meta.url), 'utf8'))

test('Предмет из пакета сохраняет свой заряд и остаётся свободным после двух проб с разными героями', async () => {
  const project = await read('guard')
  const { badge } = project.campaign.entities
  delete project.campaign.entities.badge
  project.rules.types.Орден = { extends: 'Знак' }
  badge.type = 'Орден'
  badge.fields = { заряды: 1 }
  project.packs.push({ id: 'watch', version: '1', entities: { badge } })
  const original = structuredClone(project)
  const action = 'Страж.Стойка'
  const choices = trialActors(project, 'Знак', 'grants', action)
  assert.equal(choices.length, 1)
  assert.equal(choices[0].via, 'badge')
  for (const actor of ['ira', 'lev']) {
    const { source, options } = trialInput(project, choices[0], actor, action, {}, 1)
    assert.deepEqual(options, { actor, action, via: 'badge', args: {}, seed: 1 })
    assert.equal(source.campaign.entities.badge.relations.владелец, actor)
    assert.equal(source.packs[0].entities.badge.relations.владелец, null)
    const result = tryAction(source, options)
    assert.ok(result.ok, result.message)
    assert.equal(result.changes.find(row => row.field === 'заряды').after, 0)
    assert.equal(result.changes.find(row => row.field === 'защита').id, actor)
  }
  assert.throws(() => trialInput(project, choices[0], 'badge', action, {}, 1), /владельца/)
  assert.deepEqual(project, original)
})

test('Проба родительского действия исключает героя с личной заменой или явным запретом', async () => {
  const project = await read('guard-shift')
  const action = 'Прикрыть'
  const hero = project.rules.types.Герой
  const change = structuredClone(hero.actions[action])
  change.cost.силы = 2
  const veteran = { extends: 'Герой', actions: { [action]: change } }
  project.rules.types.Ветеран = veteran
  project.campaign.entities.lev.type = 'Ветеран'
  const select = type => trialActors(project, type, 'actions', action)
  assert.deepEqual(select('Герой'), [{ actor: 'ira' }])
  assert.deepEqual(select('Ветеран'), [{ actor: 'lev' }])
  const trial = trialInput(project, select('Ветеран')[0], null, action, { target: 'ira' }, 1)
  const result = tryAction(trial.source, trial.options)
  assert.ok(result.ok, result.message)
  assert.equal(result.costs[0].amount, 2)
  veteran.actions[action] = null
  buildProject(project)
  assert.deepEqual(select('Ветеран'), [])
  assert.deepEqual(select('Герой'), [{ actor: 'ira' }])
  delete veteran.actions[action]
  buildProject(project)
  assert.deepEqual(select('Герой'), [{ actor: 'ira' }, { actor: 'lev' }])
})
