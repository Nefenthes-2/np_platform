import test from 'node:test'
import assert from 'node:assert/strict'
import {
  Draft, copy, newProject, removeEntity, setHidden, setMembership, writeAction,
} from '../model.js'
import {
  assignPanels, nextTabId, panelBindings, panelSet, practiceChoices, writePractice, writeRow, writeTab,
} from '../panels.js'
import { ownerFields, writeOwnership } from '../items.js'
import { place } from '../board.js'

function story() {
  const s = newProject('Переправа', 'bridge')
  s.rules.types = {
    Герой: {
      fields: { рядом: true, опыт: 2, задание: { type: 'Boolean', calc: 'self.опыт > 0' } },
      relations: { вещи: 'Set<Вещь>', кладь: 'List<Вещь>' },
      actions: { Взять: { do: [] } },
    },
    Следопыт: { extends: 'Герой', fields: { звание: 'Искатель' } },
    Вещь: { fields: { бонус: 1 }, relations: { владелец: 'Герой?', держатель: 'Герой' },
      grants: { Бонус: { do: [] } } },
  }
  s.packs.push({ id: 'gear', version: '1.0', entities: {
    меч: { type: 'Вещь', relations: { владелец: 'лиса', держатель: 'сова' } },
  } })
  s.campaign.entities = { лиса: { type: 'Следопыт' }, сова: { type: 'Герой' }, кто: { type: 'Герой' } }
  s.campaign.scene.participants = ['лиса', 'сова', 'кто']
  s.campaign.scene.hidden = ['кто']
  return s
}

test('absent panels inherit, local copy is independent, [] explicitly blocks inheritance', () => {
  const s = story()
  const main = 'Герой', child = 'Следопыт'
  assert.equal(panelSet(s, child).owner, undefined)
  assert.deepEqual(s.campaign.ui, {})
  writeTab(s, null, main, undefined, { id: 'tab1', label: 'Рюкзак', when: 'рядом' })
  writeRow(s, null, main, 0, undefined, { each: 'вещи', fields: ['бонус'], actions: ['Бонус'], when: 'задание' })
  const before = copy(s)
  assert.equal(panelSet(s, child).owner, main)
  assert.throws(() => writeRow(s, null, child, 0, 0, { title: 'Правка' }), /скопируйте/)
  assert.equal(nextTabId(panelSet(s, child).tabs), 'tab2')
  assignPanels(s, child, panelSet(s, child).tabs)
  writeTab(s, null, child, 0, { id: 'left', label: 'Левая рука' })
  const tab = panelSet(s, child).tabs[0]
  assert.equal(tab.when, undefined)
  assert.equal(tab.rows[0].fields[0], 'бонус')
  assert.deepEqual(s.campaign.ui.panels.Герой, before.campaign.ui.panels.Герой)
  assignPanels(s, child, [])
  assert.deepEqual(panelSet(s, child).tabs, [])
  assert.equal(panelSet(s, child).local, true)
  assignPanels(s, child, undefined)
  assert.deepEqual(s, before)
})

test('row fields belong to the iterated item, conditions and actions to the hero, limits apply', () => {
  const s = story(), type = 'Следопыт'
  const bindings = panelBindings(s, null, type)
  assert.deepEqual(bindings.when, ['рядом', 'задание'])
  assert.deepEqual([...bindings.each.keys()], ['вещи', 'кладь'])
  const add = id => writeTab(s, null, type, undefined, { id, label: id })
  assert.throws(() => add('__proto__'), /ID/)
  add('карман')
  assert.throws(() => add('карман'), /уже есть/)
  for (let n = 1; n < 12; n++) add('tab' + n)
  assert.throws(() => add('too many'), /12/)
  const row = value => writeRow(s, null, type, 0, undefined, value)
  assert.throws(() => row({ each: 'кладь' }), /Добавьте/)
  assert.throws(() => row({ fields: ['бонус'] }), /Следопыт/)
  assert.throws(() => row({ each: 'кладь', fields: ['опыт'] }), /Вещь/)
  assert.throws(() => row({ each: 'опыт', title: 'Опыт' }), /связь/)
  assert.throws(() => row({ when: 'опыт', text: 'Текст' }), /Boolean/)
  assert.throws(() => row({ actions: ['Ничего'] }), /действия/)
  assert.throws(() => row({ text: 'x'.repeat(2049) }), /2048/)
  row({ fields: ['звание', 'опыт'], actions: ['Взять'] })
  row({ each: 'кладь', fields: ['бонус'], when: 'рядом' })
  for (let n = 2; n < 32; n++) row({ text: '<img>' })
  assert.throws(() => row({ title: 'Лишняя' }), /32/)
  writeAction(s, 'Герой', 'actions', 'Взять', 'Поднять', { do: [] }, { panelOnly: true, hint: 'В руки' })
  assert.deepEqual(panelSet(s, type).tabs[0].rows[0].actions, ['Поднять'])
  assert.deepEqual(s.campaign.ui.actions.Поднять, { panelOnly: true, hint: 'В руки' })
})

test('practice is explicit, never broadened by removal, hiding or deleting its last hero', () => {
  const s = story()
  assert.deepEqual(practiceChoices(s), ['лиса', 'сова'])
  for (const bad of [[], ['кто'], ['лиса', 'лиса'], ['меч'], ['нет']])
    assert.throws(() => writePractice(s, bad))
  writePractice(s, ['лиса', 'сова'])
  const draft = new Draft(s)
  draft.edit('Скрыть', d => setHidden(d.campaign.scene, 'сова', true))
  assert.deepEqual(draft.value.campaign.scene.practice, ['лиса'])
  assert.throws(() => draft.edit('Исключить', d => setMembership(d.campaign.scene, 'лиса', false)), /последний/)
  assert.throws(() => draft.edit('Удалить', d => removeEntity(d, 'лиса', 'campaign')), /последний/)
  assert.throws(() => draft.edit('Скрыть', d => setHidden(d.campaign.scene, 'лиса', true)), /последний/)
  assert.equal(draft.past.length, 1)
  draft.travel(false)
  assert.deepEqual(draft.value, s)
  setMembership(s.campaign.scene, 'сова', false)
  assert.deepEqual(s.campaign.scene.practice, ['лиса'])
  writePractice(s, undefined)
  assert.equal(Object.hasOwn(s.campaign.scene, 'practice'), false)
})

test('owner metadata accepts single direct relations and overrides imported inventory only on transfer', () => {
  const s = story()
  const meta = { portrait: 'сталь' }
  s.campaign.ui.entities = { меч: meta }
  const assign = (field, id) => writeOwnership(s, null, 'меч', meta, field, id)
  assert.deepEqual([...ownerFields(s, null, 'меч').keys()], ['владелец', 'держатель'])
  assert.throws(() => assign('бонус', 'лиса'), /связь/)
  assert.throws(() => assign('держатель', null), /участника/)
  assert.throws(() => assign('владелец', 'меч'), /участника/)
  assign('владелец', 'лиса')
  assert.equal(s.campaign.entities.меч, undefined)
  assert.throws(() => place(s, null, 'меч', 0, 0), /Личные предметы/)
  assign('владелец', 'сова')
  assert.equal(s.packs[0].entities.меч.relations.владелец, 'лиса')
  assert.equal(s.campaign.entities.меч.relations.владелец, 'сова')
  assign('владелец', null)
  assert.equal(s.campaign.entities.меч.relations.владелец, null)
  assign('', null)
  assert.deepEqual(meta, { portrait: 'сталь' })
  s.campaign.scene.map = { pieces: ['меч'] }
  assert.throws(() => assign('владелец', 'сова'), /вне карты/)
  s.campaign.scene.map = { terrain: { id: 'меч' } }
  assert.throws(() => assign('владелец', 'сова'), /вне карты/)
  s.campaign.scene.map = null
  s.campaign.ui.entities.сова = { ownerField: 'обман' }
  assert.throws(() => assign('владелец', 'сова'), /Цепочки/)
})

test('a change of owner only moves explicitly selected lists and preserves unrelated links', () => {
  const s = story()
  const meta = { ownerField: 'владелец' }
  s.campaign.entities.лиса.relations = { вещи: ['меч'], кладь: ['меч'] }
  s.campaign.entities.сова.relations = { вещи: [], кладь: [] }
  writeOwnership(s, null, 'меч', meta, 'владелец', 'сова', ['вещи'])
  assert.deepEqual(s.campaign.entities.лиса.relations, { вещи: [], кладь: ['меч'] })
  assert.deepEqual(s.campaign.entities.сова.relations, { вещи: ['меч'], кладь: [] })
  assert.equal(s.campaign.entities.меч.relations.владелец, 'сова')
  assert.equal(s.packs[0].entities.меч.relations.владелец, 'лиса')
  assert.throws(() => writeOwnership(s, null, 'меч', meta, 'владелец', 'лиса', ['кладь']), /списки/)
})
