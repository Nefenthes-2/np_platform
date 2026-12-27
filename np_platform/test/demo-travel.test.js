import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildProject, decodeProject, decodeSave, encodeSave } from '../packages/project/index.js'
import { createSession } from '../packages/engine/index.js'

const move = (x, y, kind = 'route') => ({ kind, actor: 'ira', action: 'Идти', args: { x, y } })
const step = (x, y, kind = 'action', actor = 'ira') => ({ kind, actor, action: 'Шаг', args: { x, y } })
const badge = ({ map: { landscape } }, x, y) => landscape.legend[landscape.rows[y][x]]?.badge

// Команды, видимость и цены проверяем от лица гостя. Ведущий задаёт начальные условия.
function trip(name) {
  const file = new URL('../examples/' + name + '.json', import.meta.url)
  const build = buildProject(decodeProject(readFileSync(file)))
  let table = createSession(build, { seed: 1 })
  let requestId = 0
  function request(command, user = 'guest') {
    const { sessionId, revision } = table.view(user)
    return { sessionId, revision, requestId: ++requestId, ...command }
  }
  function play(command, user = 'guest') {
    const result = table.dispatch(user, request(command, user))
    assert.ok(result.ok, JSON.stringify(command) + ' ' + result.message)
    return result.view
  }
  function preview(command) {
    const before = table.save()
    const result = table.check('guest', request(command))
    assert.deepEqual(table.save(), before)
    assert.ok(result.ok, result.message)
    return result
  }
  function refuse(command, code, user = 'guest') {
    const before = table.save()
    const packet = request(command, user)
    for (const result of [table.check(user, packet), table.dispatch(user, packet)]) {
      assert.equal(result.ok, false)
      if (code) assert.equal(result.code, code)
    }
    assert.deepEqual(table.save(), before)
  }
  const assign = () => play({ kind: 'assign', actor: 'ira', player: 'guest' }, 'gm')
  const view = () => table.view('guest')
  const action = (action, цель) => play({ kind: 'action', actor: 'ira', action, args: цель ? { цель } : {} })
  function resume() {
    const saved = encodeSave(build, table.save())
    table = createSession(build, { state: decodeSave(saved, build) })
    return assign()
  }
  assign()
  return { view, play, action, preview, refuse, resume, ira: () => view().entities.ira.fields }
}

test('Мост · привал и вход в бой сохраняют заряд, после победы можно уйти с нулём сил', () => {
  const { play, action, preview, refuse, resume, ira, view } = trip('crossing')
  const change = mode => play({ kind: 'mode', actor: 'ira', mode })
  change('Camp')
  action('Зарядить')
  change('Travel')
  const plan = preview(move(7, 2))
  assert.deepEqual(plan.path.at(-1), { x: 4, y: 2 })
  assert.deepEqual(plan.costs, [])
  const battle = play(move(7, 2))
  assert.equal(battle.mode.id, 'Fight')
  assert.equal(battle.turns.current, 'ira')
  assert.equal(badge(battle, 4, 2), 'Мост')
  assert.equal(badge(battle, 4, 3), 'Мост')
  assert.deepEqual([ira().силы, ira().урон], [4, 4])
  action('Бросок', 'goblin')
  assert.deepEqual([ira().силы, ira().урон], [2, 2])
  action('Бросок', 'goblin')
  assert.equal(view().entities.goblin.fields.щит, 0)
  assert.equal(ira().силы, 0)
  change('Travel')
  resume()
  assert.equal(ira().силы, 0)
  refuse(move(4, 1, 'action')) // Вода
  preview(move(5, 2, 'action'))
  assert.equal(ira().силы, 0)
  play(move(5, 2, 'action'))
  assert.deepEqual([ira().силы, ira().урон], [4, 2])
  play(move(8, 2))
  assert.equal(action('Зажечь', 'panel').entities.panel.fields.горит, true)
})

test('Мост · последний свободный шаг восстанавливает силы Льва, хотя бой начинает Ира', () => {
  const { play, ira } = trip('crossing')
  play({ kind: 'assign', actor: 'lev', player: 'guest' }, 'gm')
  play({ ...move(3, 3), actor: 'lev' })
  play({ kind: 'set', actor: 'lev', field: 'силы', value: 0 }, 'gm')
  const battle = play({ ...move(4, 3, 'action'), actor: 'lev' })
  assert.equal(battle.mode.id, 'Fight')
  assert.equal(battle.turns.current, 'ira')
  assert.equal(battle.entities.lev.fields.силы, 4)
  play({ kind: 'action', actor: 'ira', action: 'Манёвр', args: { x: 1, y: 1 } })
  assert.equal(ira().силы, 3)
  play({ kind: 'action', actor: 'ira', action: 'Манёвр', args: { x: 2, y: 1 } })
  assert.equal(ira().силы, 1)
})

test('Почтовый двор · цена шага видна, на обеих картах силы полные, награда однократная', () => {
  const { play, action, preview, refuse, resume, ira, view } = trip('parcel')
  assert.equal(badge(view(), 9, 4), undefined)
  assert.ok(!Object.values(view().map.landscape.legend).some(tile => tile.badge === 'Склад'))
  refuse(move(4, 4, 'action'))
  for (const name of ['Механик', 'Техника', 'Техника', 'Начать']) action(name)
  function travel(x, y, price, kind) {
    const command = move(x, y, kind)
    assert.deepEqual(preview(command).costs, [{ id: 'ira', field: 'силы', amount: price }])
    const after = play(command)
    assert.deepEqual(after.entities.ira.position, { x, y })
    assert.equal(ira().силы, 6)
    return after
  }
  const yard = travel(6, 4, 3)
  assert.equal(badge(yard, 9, 4), 'Склад')
  travel(6, 5, 2, 'action') // Кусты
  travel(6, 4, 1, 'action')
  travel(9, 4, 3)
  const depot = action('Перейти', 'gate')
  assert.equal(depot.map.board.id, 'depot')
  assert.equal(badge(depot, 2, 4), 'Выход')
  assert.equal(badge(travel(4, 5, 3), 4, 5), 'Обход')
  travel(7, 5, 3)
  action('Взять', 'safe')
  resume()
  assert.equal(ira().везу, true)
  assert.equal(ira().силы, 6)
  travel(4, 5, 3)
  travel(2, 4, 3)
  assert.equal(action('Перейти', 'door').map.board.id, 'yard')
  travel(6, 4, 3)
  travel(3, 4, 3)
  action('Сдать', 'postman')
  refuse({ kind: 'action', actor: 'ira', action: 'Сдать', args: { цель: 'postman' } })
  assert.equal(ira().марки, 12)
})

test('Маяк · в путешествии силы вернутся только после шага, ключ остаётся у нового владельца', () => {
  const { play, preview, refuse, resume, ira, view } = trip('lighthouse')
  const tune = { kind: 'action', actor: 'lev', action: 'Настроить', args: { target: 'panel' } }
  assert.equal(view().mode.id, 'Fight')
  assert.equal(view().turns.current, 'ira')
  assert.deepEqual(view().modes, [])
  assert.equal(play(step(2, 1, 'route')).entities.ira.fields.силы, 1)
  play({ kind: 'action', actor: 'ira', action: 'Передать', args: { target: 'lev' } })
  play({ kind: 'mode', mode: 'Travel' }, 'gm')
  play({ kind: 'set', actor: 'ira', field: 'подготовка', value: 3 }, 'gm')
  refuse(step(2, 0)) // Дыра в настиле
  assert.deepEqual(preview(step(1, 1)).costs, [{ id: 'ira', field: 'силы', amount: 2 }])
  assert.deepEqual([ira().силы, ira().лимит], [0, 5])
  assert.equal(play(step(1, 1)).entities.ira.fields.силы, 5)
  assert.equal(play(step(2, 1)).entities.ira.fields.силы, 5)
  resume()
  assert.equal(view().entities.key.fields.owner, 'lev')
  assert.equal(ira().силы, 5)
  assert.equal('записка' in view().entities.panel.fields, false)
  refuse({ ...tune, actor: 'ira' }, 'ACTION')
  play({ kind: 'assign', actor: 'lev', player: 'guest' }, 'gm')
  assert.equal(play(tune).entities.lev.fields.силы, 2)
  play({ kind: 'mode', mode: 'Fight' }, 'gm')
  refuse(tune, 'TURN')
  assert.equal(play({ kind: 'endTurn', actor: 'ira' }).entities.lev.fields.силы, 4)
  const lit = play(tune)
  assert.equal(lit.entities.panel.fields.свет, true)
  assert.equal(lit.entities.lev.fields.силы, 2)
  refuse(tune)
})

test('Два дозора · до поста можно дойти в путешествии, поднять флаг можно только в свой ход', () => {
  const { play, preview, refuse, resume, ira, view } = trip('relay')
  const flag = { kind: 'action', actor: 'ira', action: 'Флаг', args: {} }
  const other = { ...flag, actor: 'lev' }
  const assignLev = { kind: 'assign', actor: 'lev', player: 'guest' }
  play(assignLev, 'gm')
  const opening = view().turns
  assert.equal(view().mode.id, 'Fight')
  assert.equal(opening.team.label, 'Запад')
  assert.equal(opening.current, 'ira')
  assert.deepEqual(view().modes, [])
  assert.equal(play(step(4, 1, 'route')).entities.ira.fields.силы, 0)
  refuse(flag, 'RULE')
  play({ kind: 'mode', mode: 'Travel' }, 'gm')
  assert.equal(ira().силы, 0)
  assert.equal(play(step(3, 1)).entities.ira.fields.силы, 3)
  assert.equal(play(step(4, 1)).entities.ira.fields.силы, 3)
  resume()
  assert.equal(view().mode.id, 'Travel')
  assert.deepEqual(view().entities.ira.actions.map(a => a.name), ['Шаг'])
  refuse(flag, 'ACTION')
  refuse(flag, 'ACTION', 'gm')
  play(assignLev, 'gm')
  const march = step(4, 5, 'route', 'lev')
  assert.deepEqual(preview(march).costs, [{ id: 'lev', field: 'силы', amount: 3 }])
  assert.equal(play(march).entities.lev.fields.силы, 3)
  assert.equal(ira().флаги, 0)
  play({ kind: 'mode', mode: 'Fight' }, 'gm')
  assert.deepEqual(view().turns, opening)
  refuse(other, 'TURN')
  play(flag)
  assert.deepEqual([ira().силы, ira().флаги], [2, 1])
  refuse(flag, 'RULE')
  assert.equal(play({ kind: 'endTurn', actor: 'ira' }).turns.current, 'lev')
  assert.equal(play(other).entities.lev.fields.итог, 'Ваш отряд победил')
  assert.equal(ira().флаги, 2)
})
