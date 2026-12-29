import test from 'node:test'
import assert from 'node:assert/strict'
import { openRules } from '../desktop/open-rules.js'
import { applyFormula, formulaCatalog } from '../desktop/workshop-formulas.js'
import { blankProject, buildProject, decodeProject, decodeSave, encodeProject, encodeSave } from '../packages/project/index.js'
import { createSession } from '../packages/engine/index.js'
import { contextOffers, inspectOffer } from '../packages/runner/ui/context.js'

// Instantiate the same catalog entry under arbitrary world IDs. Only the table
// chooses which pieces to place and which characters can be assigned.
function add(source, templateId, id, x, y) {
  const { templates, scene, entities, ui } = source.campaign
  const template = structuredClone(templates.find(item => item.id === templateId))
  entities[id] = template.entity
  ui.entities[id] = template.ui
  if (scene.map) {
    Object.assign(entities[id].fields, { x, y })
    scene.map.pieces.push(id)
  }
  if (template.entity.type === 'Character') scene.participants.push(id)
}

let requestId = 0
function command(game, user, body) {
  const { sessionId, revision } = game.view(user)
  return { sessionId, revision, requestId: ++requestId, ...body }
}

function play(game, body, user = 'gm') {
  const result = game.dispatch(user, command(game, user, body))
  assert.ok(result.ok, result.message)
  return result.view
}

function refuse(game, body, user = 'player') {
  const before = game.save()
  const packet = command(game, user, body)
  assert.equal(game.check(user, packet).ok, false)
  assert.equal(game.dispatch(user, packet).ok, false)
  assert.deepEqual(game.save(), before)
}

const assign = { kind: 'assign', actor: 'one', player: 'player' }
const attack = target => ({ kind: 'action', actor: 'one', action: 'attack', args: { target } })
const set = (actor, field, value) => ({ kind: 'set', actor, field, value })

test('Открытые правила · в проекте и его архиве есть только заготовки, мир пуст', () => {
  const source = openRules()
  const { campaign, rules } = source
  assert.equal(source.version, '1.0.0')
  assert.deepEqual(rules.types.NPBlank, { fields: {} })
  assert.deepEqual(campaign.templates.map(row => row.id), ['fighter', 'npc', 'object', 'supplies'])
  assert.equal(campaign.scene.map.grid, 'square')
  assert.deepEqual(campaign.scene.map.pieces, [])
  assert.equal(campaign.scene.map.terrain.length, 16)
  assert.ok(campaign.scene.map.terrain.every(row => row.length === 24 && row.every(cost => cost === 1)))
  const copy = decodeProject(encodeProject(source), 'open.npprj')
  assert.deepEqual(copy, source)
  const build = buildProject(copy)
  assert.deepEqual(build.templates, campaign.templates)
  assert.deepEqual(build.script.entities, {})
  const game = createSession(build)
  const view = game.view('gm')
  assert.deepEqual(view.entities, {})
  assert.deepEqual(view.roster, [])
  assert.equal(view.turns.mode, 'free')
  assert.equal(view.timers, undefined)
  assert.equal(game.view('player').templates, undefined)
  campaign.scene.map.terrain[0][0] = 0
  campaign.templates[0].entity.fields.power = 50
  rules.types.Character.fields.damage.calc = '8'
  assert.equal(campaign.scene.map.terrain[1][0], 1)
  assert.deepEqual(openRules(), copy)
})

test('Выбор языка меняет подписи, оставляя ID, параметры и формулы прежними', () => {
  const ru = openRules(), en = openRules({ language: 'en' })
  assert.deepEqual(en.rules.types, ru.rules.types)
  assert.deepEqual(en.rules.functions, ru.rules.functions)
  assert.deepEqual(en.campaign.templates.map(({ id, entity }) => [id, entity]),
    ru.campaign.templates.map(({ id, entity }) => [id, entity]))
  for (const [source, labels] of [[ru, ['Боец', 'Здоровье', 'Атаковать', 'Идти']], [en, ['Fighter', 'Health', 'Attack', 'Move']]]) {
    add(source, 'fighter', 'one', 2, 1)
    const hero = createSession(buildProject(source)).view('gm').entities.one
    const names = Object.fromEntries(hero.actions.map(a => [a.name, a.label]))
    assert.deepEqual([hero.label, hero.fieldInfo.hp.label, names.attack, names.move], labels)
  }
})

test('Структура источника и геометрия соответствуют blankProject, включая стол без карты', () => {
  for (const options of [{ map: true, grid: 'square' }, { map: true, grid: 'hex', width: 8, height: 5 }, { map: false }]) {
    const source = openRules(options)
    const blank = blankProject(undefined, { ...options, name: source.name, id: source.id })
    assert.deepEqual(Object.keys(source).sort(), Object.keys(blank).sort())
    assert.deepEqual(Object.keys(source.campaign).sort(), Object.keys(blank.campaign).sort())
    assert.deepEqual(source.campaign.scene, blank.campaign.scene)
    assert.deepEqual(source.rules.types.NPBlank, blank.rules.types.NPBlank)
  }
})

test('Неверные параметры карты отклоняются до выделения сетки', () => {
  for (const options of [{ grid: 'both' }, { width: 0 }, { height: 1.5 }, { width: 1e9 }, { width: '12' }, { width: 1, height: 490000 }])
    assert.throws(() => openRules(options), RangeError)
  assert.throws(() => openRules({ map: 'false' }), TypeError)
})

for (const grid of ['square', 'hex']) {
  test(grid + ' · бесплатный шаг по рёбрам, обе чётности ряда, обход стены', () => {
    const source = openRules({ grid, width: 9, height: 6 })
    add(source, 'fighter', 'one', 2, 2)
    const { terrain } = source.campaign.scene.map
    assert.deepEqual([terrain[0].length, terrain.length], [9, 6])
    terrain[3][4] = 0
    const game = createSession(buildProject(source))
    play(game, assign)
    const move = (x, y, kind = 'action') => ({ kind, actor: 'one', action: 'move', args: { x, y } })
    for (const y of [2, 3]) {
      const forecast = game.check('player', command(game, 'player', { kind: 'cells', actor: 'one', action: 'move' }))
      assert.ok(forecast.ok, forecast.message)
      const expected = [[1, y], [3, y], [2, y - 1], [2, y + 1]]
      if (grid === 'hex') {
        const x = y === 2 ? 1 : 3
        expected.push([x, y - 1], [x, y + 1])
      }
      assert.deepEqual(forecast.cells.map(c => [c.x, c.y]).sort(), expected.sort())
      assert.ok(forecast.cells.every(c => c.costs.length === 0))
      refuse(game, move(y === 2 ? 3 : 1, y + 1))
      if (y === 2) play(game, move(2, 3), 'player')
    }
    const route = move(6, 3, 'route')
    const before = game.save()
    const preview = game.check('player', command(game, 'player', route))
    assert.ok(preview.ok, preview.message)
    assert.deepEqual(preview.costs, [])
    assert.ok(preview.path.length > 4 && preview.path.every(cell => terrain[cell.y][cell.x] === 1))
    assert.deepEqual(game.save(), before)
    const hero = play(game, route, 'player').entities.one
    assert.deepEqual(hero.position, route.args)
    assert.equal(hero.fields.hp, 12)
    assert.equal(hero.fields.damage, 4)
  })

  test(grid + ' · ПКМ по персонажу и объекту, смена формулы в начатой партии и загрузка', async () => {
    const source = openRules({ grid })
    const empty = buildProject(source)
    const start = createSession(empty)
    add(source, 'fighter', 'one', 2, 2)
    add(source, 'npc', 'two', 1, 2)
    add(source, 'object', 'wall', 3, 2)
    add(source, 'supplies', 'bag', 2, 1)
    const build = buildProject(source)
    const { session: game } = start.workshop(empty, build)
    assert.deepEqual(start.view('gm').entities, {})
    play(game, assign)
    const view = game.view('player')
    const hero = view.entities.one
    const offers = entity => contextOffers(view, hero, { entity, ...entity.position, cost: 1 })
    for (const target of ['two', 'wall']) {
      const offer = offers(view.entities[target]).find(o => o.action.name === 'attack')
      assert.deepEqual(offer.action.input, { kind: 'entity', param: 'target' })
      assert.deepEqual(offer.args, { target })
      const before = game.save()
      const result = await inspectOffer({ check: packet => game.check('player', packet) }, view, hero, offer, () => true)
      assert.ok(result.ok, result.message)
      assert.deepEqual(game.save(), before)
    }
    assert.ok(!offers(view.entities.bag).some(o => o.action.name === 'attack'))
    refuse(game, attack('one'))
    refuse(game, attack('bag'))
    const hit = offers(view.entities.wall).find(o => o.action.name === 'attack')
    const result = play(game, { kind: 'action', actor: hero.id, action: hit.action.name, args: hit.args }, 'player')
    assert.equal(result.entities.wall.fields.hp, 3)
    const snapshot = game.save()
    const damage = formulaCatalog(build.script).filter(row => row.expression === 'max(0, self.power + self.bonus)')
    assert.equal(damage.length, 1)
    const edit = { id: damage[0].id, expression: 'max(0, 2 * self.power + self.bonus)' }
    source.rules.types = applyFormula(build.script, edit).types
    const next = buildProject(source)
    const { session: updated } = game.workshop(build, next)
    assert.deepEqual(game.save(), snapshot)
    const after = updated.view('gm')
    assert.deepEqual(after.journal, game.view('gm').journal)
    assert.equal(after.entities.wall.fields.hp, 3)
    assert.equal(after.entities.one.fields.damage, 8)
    assert.equal(game.view('gm').entities.one.fields.damage, 4)
    assert.deepEqual(after.pending, [])
    assert.equal(play(updated, attack('two'), 'player').entities.two.fields.hp, 0)
    assert.equal(play(updated, attack('wall'), 'player').entities.wall.fields.hp, 0)
    refuse(updated, attack('wall'))
    const restored = createSession(next, { state: decodeSave(encodeSave(next, updated.save()), next) })
    assert.deepEqual(restored.view('gm').pending, ['one'])
    assert.equal(restored.view('gm').entities.wall.fields.hp, 0)
    assert.equal(restored.view('gm').entities.one.fields.damage, 8)
  })
}

test('На гексах досягаемость меняется с чётностью ряда, скрытая цель недоступна', () => {
  const source = openRules({ grid: 'hex' })
  add(source, 'npc', 'one', 2, 2)
  add(source, 'object', 'left', 1, 1)
  add(source, 'object', 'right', 3, 3)
  const game = createSession(buildProject(source))
  play(game, assign)
  refuse(game, attack('right'))
  assert.equal(play(game, attack('left'), 'player').entities.left.fields.hp, 5)
  play(game, { kind: 'place', actor: 'one', x: 2, y: 3 })
  play(game, { kind: 'place', actor: 'left', x: 1, y: 4 })
  play(game, { kind: 'place', actor: 'right', x: 3, y: 4 })
  refuse(game, attack('left'))
  play(game, { kind: 'hide', actor: 'right', hidden: true })
  assert.equal(game.view('player').entities.right, undefined)
  refuse(game, attack('right'))
  play(game, { kind: 'hide', actor: 'right', hidden: false })
  assert.equal(play(game, attack('right'), 'player').entities.right.fields.hp, 5)
})

test('Без карты · ручная правка ведущего, броня, восстановление и учёт припасов', () => {
  const source = openRules({ map: false, language: 'en' })
  add(source, 'fighter', 'one')
  add(source, 'fighter', 'two')
  add(source, 'supplies', 'bag')
  const game = createSession(buildProject(source))
  const view = play(game, assign)
  assert.equal(view.map, null)
  const hero = view.entities.one
  assert.equal(hero.fields.x, undefined)
  assert.deepEqual(hero.actions.map(a => a.name), ['attack'])
  assert.ok(hero.editable.includes('bonus') && !hero.editable.includes('damage'))
  refuse(game, attack('one'))
  assert.equal(game.dispatch('player', command(game, 'player', set('one', 'power', 99))).ok, false)
  play(game, set('bag', 'contents', 'Rope'))
  play(game, set('bag', 'quantity', 2))
  play(game, set('one', 'bonus', -2))
  play(game, set('two', 'armor', 5))
  assert.equal(play(game, attack('two'), 'player').entities.two.fields.hp, 12)
  play(game, set('one', 'power', 10))
  assert.equal(play(game, attack('two'), 'player').entities.two.fields.hp, 9)
  play(game, set('one', 'hp', 0))
  refuse(game, attack('two'))
  play(game, set('one', 'hp', 1))
  const { entities } = play(game, attack('two'), 'player')
  assert.equal(entities.two.fields.hp, 6)
  assert.deepEqual(entities.bag.fields, { contents: 'Rope', quantity: 2 })
})
