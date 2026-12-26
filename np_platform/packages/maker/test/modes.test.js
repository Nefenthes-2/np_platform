import test from 'node:test'
import assert from 'node:assert/strict'
import { Draft, copy, newProject, referencesTo, removeEntity, setMembership, writeAction } from '../model.js'
import {
  actionNames, canonical, conditionFields, modeErrors, modeIds, modeName, modeSummary, modeUses, movementNames,
  paintZone, removeMode, removeZone, setStart, writeMode, zoneCells,
} from '../modes.js'

function project() {
  const s = newProject('Фарватер')
  s.rules.types.Моряк = {
    actions: { Шаг: {}, 'Атака.Площадь': {}, Отдых: {} },
    grants: { Ключ: {} }, statuses: { Дозор: { grants: { Сигнал: {} } } },
  }
  s.campaign.ui.actions = {
    Шаг: { input: { kind: 'cell', x: 'x', y: 'y' } },
    'Атака.Площадь': { input: { kind: 'cell', x: 'x', y: 'y' } },
  }
  s.campaign.entities = { а: { type: 'Моряк' }, б: { type: 'Моряк' } }
  Object.assign(s.campaign.scene, { mode: 'turns', participants: ['а', 'б'],
    map: { x: 'x', y: 'y', terrain: [[1, 1, 0], [1, 1, 2]], pieces: [] } })
  return s
}

test('legacy aliases are display-only and no-op editing preserves keys, order and absence of modes', () => {
  const s = project(), scene = s.campaign.scene
  delete scene.turnStart
  const original = JSON.stringify(s)
  assert.deepEqual(modeIds(scene), ['Travel', 'Fight'])
  assert.equal(canonical('free'), 'Travel')
  assert.equal(modeName(scene, 'turns'), 'Бой')
  assert.match(modeSummary(scene), /Бой · По ходам/)
  assert.match(modeSummary(scene, 'Storm'), /Не найден/)
  assert.deepEqual(modeErrors(s), [])
  writeMode(s, null, 'Travel', 'Travel', { flow: 'free' })
  writeMode(s, null, 'Fight', 'Fight', { flow: 'turns' }, true)
  assert.equal(JSON.stringify(s), original)
  assert.throws(() => setStart(scene, 'Неизвестный'), /существующий/)
})

test('Можно запретить проход через фигуры в своём свободном режиме, не меняя правила боя', () => {
  const s = project(), scene = s.campaign.scene
  for (const blockPieces of [true, false]) {
    writeMode(s, null, 'Travel', 'Travel', { flow: 'free', blockPieces })
    assert.equal(scene.modes.Travel.blockPieces, blockPieces)
  }
  writeMode(s, null, null, 'Watch', { flow: 'free', blockPieces: true })
  assert.equal(scene.modes.Watch.blockPieces, true)
  assert.throws(() => writeMode(s, null, 'Fight', 'Fight', { flow: 'turns', blockPieces: false }), /свободном/)
  assert.throws(() => writeMode(s, null, 'Travel', 'Travel', { flow: 'free', blockPieces: 'false' }), /включена/)
})

test('custom modes preserve explicit none, defaults, grants, status actions and participant order', () => {
  const s = project(), scene = s.campaign.scene
  assert.deepEqual(actionNames(s), ['Шаг', 'Атака.Площадь', 'Отдых', 'Ключ', 'Сигнал'])
  assert.deepEqual(movementNames(s), ['Шаг', 'Атака.Площадь'])
  writeMode(s, null, null, 'Порт.1', {
    label: 'Дозор', flow: 'turns', turnStart: null, participants: ['б', 'а'],
    actions: ['Сигнал', 'Ключ', 'Шаг', 'Атака.Площадь'], movement: ['Шаг'], to: ['Travel'],
  }, true)
  writeMode(s, null, null, 'toString', { flow: 'free', stepStart: 'шаг', participants: [], actions: [], movement: [] })
  assert.equal(scene.mode, 'Порт.1')
  assert.equal(modeName(scene, 'Порт.1'), 'Дозор')
  assert.equal(modeName(scene, 'toString'), 'toString')
  assert.deepEqual(scene.modes['Порт.1'].participants, ['б', 'а'])
  assert.deepEqual(scene.modes['Порт.1'].movement, ['Шаг'])
  assert.equal(scene.modes['Порт.1'].turnStart, null)
  assert.equal(Object.hasOwn(scene.modes.toString, 'turnStart'), false)
  assert.deepEqual(modeErrors(s), [])
})

test('invalid mode settings fail atomically before a history entry is written', () => {
  const d = new Draft(project())
  for (const [id, spec, reason] of [
    ['Travel', {}, /занят/], ['free', {}, /зарезервированы/], ['turns', {}, /зарезервированы/],
    ['__proto__', {}, /ID/], ['Шторм', { flow: 'bad' }, /порядок/], ['Шторм', { participants: ['лодка'] }, /состава/],
    ['Шторм', { participants: ['б', 'б'] }, /дважды/], ['Шторм', { turnStart: 'в начале' }, /имя/],
    ['Шторм', { to: ['Шторм'] }, /в себя/], ['Шторм', { to: ['Fight', 'turns'] }, /Повтор/],
    ['Шторм', { to: ['Буря'] }, /отсутствует/], ['Шторм', { actions: ['Летать'] }, /отсутствует/],
    ['Шторм', { movement: ['Отдых'] }, /отсутствует/],
    ['Шторм', { actions: ['Отдых'], movement: ['Шаг'] }, /Включите/],
  ]) assert.throws(() => d.edit('Проверка', s => writeMode(s, null, null, id, { flow: 'free', ...spec })), reason)
  assert.throws(() => writeMode(d.value, null, 'Travel', 'Travel', { flow: 'turns' }), /встроенного/)
  assert.equal(d.past.length, 0)
  assert.equal(d.dirty, false)
})

test('rename and delete update start, zones and transitions without granting new permissions', () => {
  const s = project(), scene = s.campaign.scene
  scene.modes = {
    Travel: { flow: 'free', to: ['Дозор', 'Fight'] },
    Дозор: { flow: 'turns', to: ['free'] }, Привал: { flow: 'free', to: ['Дозор'] },
  }
  scene.zones = [{ mode: 'Дозор', cells: [{ x: 1, y: 1 }] }]
  scene.mode = 'Дозор'
  const d = new Draft(s)
  d.edit('Переименование', next => writeMode(next, null, 'Дозор', 'Пост', { ...scene.modes.Дозор, label: 'Пост' }))
  const next = d.value.campaign.scene
  assert.deepEqual(Object.keys(next.modes), ['Travel', 'Пост', 'Привал'])
  assert.deepEqual(next.modes.Travel.to, ['Пост', 'Fight'])
  assert.deepEqual(next.modes.Пост.to, ['free'])
  assert.deepEqual(modeUses(next, 'Пост').incoming, ['Travel', 'Привал'])
  assert.equal(next.zones[0].mode, 'Пост')
  assert.equal(next.mode, 'Пост')
  assert.throws(() => removeMode(next, 'Пост'), /замену/)
  d.edit('Удаление', source => removeMode(source.campaign.scene, 'Пост', 'Travel'))
  assert.deepEqual(d.value.campaign.scene.modes.Привал.to, [])
  assert.deepEqual(d.value.campaign.scene.modes.Travel.to, ['Fight'])
  assert.equal(d.value.campaign.scene.zones[0].mode, 'Travel')
  assert.equal(d.value.campaign.scene.mode, 'Travel')
  d.travel()
  d.travel()
  assert.equal(d.dirty, false)
  assert.deepEqual(d.value, s)
  removeMode(scene, 'Travel')
  assert.equal(modeName(scene, 'Travel'), 'Путешествие')
  assert.deepEqual(scene.modes.Дозор.to, ['free'])
})

test('a zone brush stroke is atomic, cannot cross another zone or a wall and erases just its own cells', () => {
  const d = new Draft(project())
  const points = [{ x: 0, y: 0 }, { x: 1, y: 0 }]
  const paint = (index, cells, erase = false) => d.edit('Кисть', s => {
    const scene = s.campaign.scene
    paintZone(scene, scene.map.terrain, cells, index, 'Fight', erase)
  })
  paint(null, [...points, points[0]])
  assert.deepEqual(d.value.campaign.scene.zones, [{ mode: 'Fight', cells: points }])
  assert.equal(paint(0, points), false)
  for (const point of [{ x: 2, y: 0 }, { x: 3, y: 1 }, { x: -1, y: 1 }, { x: 1, y: 0 }]) {
    assert.throws(() => paint(null, [{ x: 0, y: 1 }, point]), /закрыта|вне карты|занимает/)
  }
  assert.equal(d.past.length, 1)
  paint(null, [{ x: 0, y: 1 }])
  paint(0, [{ x: 1, y: 1 }])
  assert.equal(zoneCells(d.value.campaign.scene).size, 4)
  assert.equal(zoneCells(d.value.campaign.scene, 0).size, 1)
  paint(0, [points[1], { x: 0, y: 1 }], true)
  assert.equal(zoneCells(d.value.campaign.scene).size, 3)
  assert.equal(zoneCells(d.value.campaign.scene).get('0,1'), 1)
  paint(1, [{ x: 0, y: 1 }], true)
  assert.equal(d.value.campaign.scene.zones.length, 1)
  d.edit('Удаление', s => removeZone(s.campaign.scene, 0))
  assert.equal(Object.hasOwn(d.value.campaign.scene, 'zones'), false)
  while (d.past.length) d.travel()
  assert.equal(d.dirty, false)
})

test('invalid pasted documents produce targeted diagnostics without mutating their contents', () => {
  const s = project(), scene = s.campaign.scene
  scene.mode = 'fog'
  scene.modes = { Travel: { flow: 'free', to: ['free'] }, Fog: { flow: 'turns', actions: ['нет'] } }
  scene.zones = [{ mode: 'Fight', cells: [{ x: 0, y: 0 }] },
    { mode: 'free', cells: [{ x: 0, y: 0 }] }, { mode: 'Travel', cells: [{ x: 2, y: 0 }] },
    { mode: 'Fight', participants: ['нет'], cells: [] }, null]
  const before = copy(s)
  const errors = modeErrors(s)
  assert.equal(errors[0].path, 'campaign.scene.mode')
  assert.deepEqual(errors.map(e => e.modeId).filter(Boolean), ['Travel', 'Fog'])
  assert.deepEqual(errors.map(e => e.zoneIndex).filter(Number.isInteger), [1, 2, 3, 4])
  assert.deepEqual(s, before)
  scene.zones = false
  scene.modes = []
  assert.deepEqual(modeErrors(s).map(e => e.path), ['campaign.scene.mode', 'campaign.scene.modes', 'campaign.scene.zones'])
})

test('membership and final action rename keep scene, zone and mode references consistent', () => {
  const s = project(), scene = s.campaign.scene
  scene.modes = { Бой: { flow: 'turns', actions: ['Шаг'], movement: ['Шаг'], participants: ['б', 'а'] },
    Travel: { flow: 'free' } }
  scene.zones = [{ mode: 'Бой', participants: ['а'], cells: [{ x: 1, y: 0 }] }]
  assert.ok(referencesTo(s, 'а').includes('Состав режима · Бой'))
  assert.ok(referencesTo(s, 'а').includes('Состав зоны № 1'))
  writeAction(s, 'Моряк', 'actions', 'Шаг', 'Марш', {}, s.campaign.ui.actions.Шаг)
  assert.deepEqual(scene.modes.Бой.actions, ['Марш'])
  assert.deepEqual(scene.modes.Бой.movement, ['Марш'])
  setMembership(scene, 'а', false)
  assert.deepEqual(scene.modes.Бой.participants, ['б'])
  assert.deepEqual(scene.zones[0].participants, [])
  removeEntity(s, 'б', 'campaign')
  assert.deepEqual(scene.modes.Бой.participants, [])
  assert.deepEqual(scene.modes.Travel, { flow: 'free' })
  assert.deepEqual(modeErrors(s), [])
})

test('transition conditions accept a computed Boolean, preserve false and reject stale references', () => {
  const s = project(), scene = s.campaign.scene
  const inspection = { schema: { types: { Моряк: { fields: {
    очки: { type: 'Number' }, видим: { type: 'Boolean' }, отступил: { type: 'Boolean', computed: true },
  } } } } }
  assert.deepEqual(conditionFields(s, inspection).get('б'), ['видим', 'отступил'])
  const condition = { id: 'б', field: 'отступил' }
  const spec = { flow: 'turns', enterWhen: { ...condition, equals: false }, exitWhen: condition }
  writeMode(s, inspection, 'Fight', 'Fight', spec)
  assert.deepEqual(scene.modes.Fight, spec)
  assert.ok(referencesTo(s, 'б').includes('Условие входа · Fight'))
  assert.deepEqual(modeErrors(s, inspection), [])
  for (const bad of [null, { ...condition, field: 'очки' }, { ...condition, id: 'в' }, { ...condition, equals: 1 }]) {
    assert.throws(() => writeMode(s, inspection, 'Fight', 'Fight', { ...spec, exitWhen: bad }), /условии выхода/)
  }
  removeEntity(s, 'б', 'campaign')
  assert.equal(modeErrors(s, inspection)[0].modeId, 'Fight')
  assert.deepEqual(scene.modes.Fight.exitWhen, condition)
})
