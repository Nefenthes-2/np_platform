import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gameController } from '../desktop/game.js'
import { buildProject, decodeProject, decodeSave, encodeSave } from '../packages/project/index.js'
import { createSession } from '../packages/engine/index.js'

const project = decodeProject(readFileSync(new URL('../examples/outpost.json', import.meta.url)))
const build = buildProject(project)
const action = (actor, name, args = {}) => ({ kind: 'action', actor, action: name, args })
const volley = (...цели) => action('ira', 'Залп', { цели })
const dash = (actor, x, y) => action(actor, 'Рывок', { x, y })
const spear = цель => action('lev', 'Копьё', { цель })
const ram = action('lev', 'Таран', { цель: 'thrower' })
const shield = action('lev', 'Заслон')
const bandage = action('ira', 'Перевязка')
const rescue = action('ira', 'Поднять')
const retreat = actor => action(actor, 'Отход')
const next = { kind: 'endTurn', actor: 'ira' }
const answer = { kind: 'endTurn', actor: 'lev' }
const pair = volley('scout', 'thrower')
const opening = [pair, next, shield, ram, answer]
const second = [pair, next, spear('scout'), answer]
const finish = [volley('reserve'), bandage, next, spear('reserve')]
const linesOf = entry => entry.receipts.flatMap(receipt => receipt.log ?? [])

// Каждый боец закреплён за отдельным игроком. Ведущий нужен для назначения
// ролей и для точной расстановки в тестах пограничных клеток.
function team(options = { seed: 1 }) {
  const session = createSession(build, options)
  let number = 0
  const view = (user = 'gm') => session.view(user)
  const fields = id => view().entities[id].fields
  const save = () => session.save()
  function packet(command, user = command.actor) {
    const { sessionId, revision } = view(user)
    return { sessionId, revision, requestId: ++number, ...command }
  }
  function play(command, user = command.actor) {
    const result = session.dispatch(user, packet(command, user))
    assert.ok(result.ok, (command.action || command.kind) + ' • ' + result.message)
    return result.view
  }
  function refuse(command, user = command.actor) {
    const before = save()
    const result = session.dispatch(user, packet(command, user))
    assert.equal(result.ok, false, JSON.stringify(command))
    assert.deepEqual(save(), before)
    return result.code
  }
  function run(commands) {
    for (const command of commands) play(command)
  }
  const check = command => session.check(command.actor, packet(command))
  const place = (actor, x, y) => play({ kind: 'place', actor, x, y }, 'gm')
  if (options.state) {
    assert.deepEqual(view().pending, ['ira', 'lev'])
    assert.deepEqual(view().assignments, { ira: 'ira', lev: 'lev' })
    assert.ok(!view('ira').entities.ira.controlled && !view('lev').entities.lev.controlled)
  }
  for (const actor of ['ira', 'lev']) play({ kind: 'assign', player: actor, actor }, 'gm')
  return { view, fields, play, run, check, save, refuse, place, packet, dispatch: session.dispatch }
}

test('Заслон · настоящая тренировка по локальному TLS выдаёт обе роли и позволяет сыграть без ведущего', async t => {
  const game = gameController()
  t.after(() => game.close())
  const status = await game.train(project, { seed: 1 })
  assert.equal(status.connection, 'client')
  assert.equal(status.view.role, 'player')
  assert.deepEqual(status.view.turns.order, ['ira', 'lev'])
  assert.deepEqual(Object.values(status.view.entities).filter(e => e.assigned).map(e => e.id), ['ira', 'lev'])
  const hero = status.view.entities.ira
  assert.deepEqual(hero.panels.map(tab => tab.id), ['team', 'foes', 'exit'])
  assert.deepEqual(hero.panels[1].rows.slice(1).map(row => row.item), ['scout', 'thrower', 'reserve'])
  assert.equal(hero.actions.find(a => a.name === 'Залп').params.цели, 'Set<Противник>')
  assert.ok(hero.actions.find(a => a.name === 'Отход').panelOnly)
  assert.equal(status.view.map.tiles.length, 7)
  assert.ok(status.view.map.tiles.every(row => row.length === 9))
  assert.ok(!('настил' in status.view.entities.post.fields))
  for (const actor of ['ira', 'lev']) {
    const quick = status.view.entities[actor].actions.filter(item => !item.panelOnly)
    assert.ok(quick.every(item => item.icon && item.hint))
    assert.equal(new Set(quick.map(item => item.icon)).size, quick.length)
  }
  async function perform(command) {
    assert.equal(game.table.status().view.turns.current, command.actor)
    const result = await game.table.dispatch(command)
    assert.ok(result.ok, result.message)
  }
  for (const command of [...opening, pair]) await perform(command)
  const middle = game.table.status().view.entities
  assert.equal(middle.thrower.fields.здоровье, 0)
  assert.equal(middle.reserve.fields.положение, 'В бою')
  // Оставшийся противник уже не успеет атаковать, перевязку можно пропустить.
  for (const command of [...second.slice(1), volley('reserve'), next, spear('reserve')]) await perform(command)
  const { entities, journal } = game.table.status().view
  assert.equal(entities.ira.fields.монеты, 12)
  assert.equal(entities.lev.fields.монеты, 12)
  assert.ok(!journal.some(entry => 'receipts' in entry))
})

test('Заслон · залп проверяет весь набор до оплаты, не удваивает повторяющуюся цель и учитывает роли', () => {
  const game = team()
  const before = game.save()
  assert.deepEqual(game.check(pair).costs, [{ id: 'ira', field: 'силы', amount: 2 }])
  assert.deepEqual(game.save(), before)
  assert.equal(game.refuse(shield), 'TURN')
  assert.equal(game.refuse(pair, 'lev'), 'CONTROL')
  for (const targets of [[], ['lev'], ['scout', 'reserve'], ['scout', 'thrower', 'reserve']])
    game.refuse(volley(...targets))
  const hit = game.play(volley('scout', 'scout')).entities
  assert.equal(hit.scout.fields.здоровье, 3)
  assert.equal(hit.ira.fields.силы, 1)
  game.refuse(pair)
  const reverse = team().play(volley('thrower', 'scout')).entities
  assert.deepEqual([reverse.scout.fields.здоровье, reverse.thrower.fields.здоровье], [5, 6])
})

test('Заслон · рывок проверяет середину пути, границы и занятость, таран обновляет обе клетки', () => {
  const game = team()
  const cells = [{ x: 4, y: 2 }, { x: 4, y: 0 }, { x: 3, y: 1 }, { x: 3, y: 4 }, { x: 3, y: 3 }]
  const preview = game.check({ kind: 'cells', actor: 'ira', action: 'Рывок', cells })
  assert.deepEqual(preview.cells.map(({ x, y }) => ({ x, y })), [cells[0], cells[4]])
  for (const { x, y } of [...cells.slice(1, 4), { x: -1, y: 2 }, { x: 2, y: 2 }, { x: 4, y: 3 }])
    game.refuse(dash('ira', x, y))
  game.run([next, ram])
  assert.deepEqual(game.view().entities.thrower.position, { x: 5, y: 4 })
  game.refuse(dash('lev', 5, 4))
  game.play(dash('lev', 4, 4))
  assert.equal(game.fields('lev').силы, 0)

  const occupied = team()
  occupied.run([dash('ira', 4, 2), dash('ira', 5, 3), dash('ira', 5, 4), next])
  occupied.refuse(ram)
  const wall = team()
  wall.place('lev', 3, 3)
  wall.play(next)
  wall.refuse(ram)
  wall.place('thrower', 8, 4)
  wall.place('lev', 7, 4)
  wall.refuse(ram)
})

test('Заслон · равная угроза делит цели по расстоянию, перевязка лечит обоих и снимает рану', () => {
  const game = team()
  game.run([dash('ira', 4, 2), next, answer])
  assert.equal(game.fields('scout').цель, 'Ира')
  assert.equal(game.fields('thrower').цель, 'Лев')
  assert.deepEqual([game.fields('ira').здоровье, game.fields('lev').здоровье], [9, 11])
  assert.equal(game.view('lev').entities.lev.statuses.Рана.remaining, 2)
  game.play(bandage)
  assert.deepEqual([game.fields('ira').здоровье, game.fields('lev').здоровье], [11, 13])
  assert.ok(!game.fields('lev').ранен)
  assert.ok(!game.view().entities.lev.statuses.Рана)
  assert.equal(game.fields('ira').бинты, 1)
})

test('Заслон · угроза перетягивает огонь, два удара расходуют щит даже в разных раундах', () => {
  const game = team()
  game.run(opening)
  for (const id of ['scout', 'thrower']) {
    const enemy = game.fields(id)
    assert.deepEqual([enemy.цель, enemy.опасность, enemy.урон], ['Лев', 7, 0])
  }
  assert.equal(game.fields('lev').здоровье, 14)
  assert.equal(game.fields('lev').блоки, 0)
  assert.ok(!game.fields('lev').ранен)
  assert.match(linesOf(game.view().journal.at(-1)).join(' '), /угроза 7.*щит 3.*урон 0/)
  game.play(next)
  game.refuse(shield)

  const later = team()
  later.run([volley('scout'), next, spear('scout'), answer])
  assert.equal(later.fields('reserve').цель, 'Ира')
  later.run([volley('thrower'), bandage, next, shield, spear('thrower'), answer])
  assert.deepEqual([later.fields('lev').здоровье, later.fields('lev').блоки], [13, 1])
  later.run([next, answer])
  assert.deepEqual([later.fields('lev').здоровье, later.fields('lev').блоки], [12, 0])
  assert.ok(!later.view().entities.lev.statuses.Щит)
})

test('Заслон · рана действует на два завершения хода пострадавшего и истекает без перевязки', () => {
  const game = team()
  game.run([volley('thrower'), next, answer])
  assert.equal(game.fields('ira').здоровье, 6)
  assert.equal(game.view().entities.ira.statuses.Рана.remaining, 2)
  game.run([volley('thrower'), next])
  assert.equal(game.fields('ira').здоровье, 4)
  assert.equal(game.view().entities.ira.statuses.Рана.remaining, 1)
  game.run([shield, answer, next])
  assert.equal(game.fields('ira').здоровье, 2)
  assert.ok(!game.view().entities.ira.statuses.Рана)
  assert.ok(!game.fields('ira').ранен)
})

test('Заслон · общий подъём требует близости и доступен один раз, ход раненого можно передать', () => {
  const game = team()
  game.refuse(rescue)
  game.run([next, answer, next, answer])
  assert.deepEqual([game.fields('lev').здоровье, game.fields('lev').силы], [0, 0])
  assert.equal(game.fields('ira').темп, 3)
  const teamTab = game.view('ira').entities.ira.panels[0]
  assert.deepEqual(teamTab.rows[0].actions, ['Поднять'])
  game.play(dash('ira', 0, 2))
  game.refuse(rescue)
  game.run([dash('ira', 2, 2), rescue])
  assert.deepEqual([game.fields('lev').здоровье, game.fields('lev').силы], [7, 2])
  assert.ok(!game.fields('lev').помощь && !game.fields('ira').помощь)
  game.run([next, answer, next, answer])
  assert.equal(game.fields('lev').здоровье, 0)
  assert.equal(game.fields('ira').здоровье, 6)
  game.refuse(rescue)
  assert.ok(!game.view('ira').entities.ira.panels[0].rows.some(row => row.actions.includes('Поднять')))
  game.play(next)
  game.refuse(shield)
  game.play(answer)
  assert.equal(game.view().turns.current, 'ira')
})

test('Заслон · резерв выбирает свободный вход, две одновременные потери не удваивают подкрепление', () => {
  for (const entrance of [6, 7, 8]) {
    const game = team()
    if (entrance >= 7) game.place('lev', 6, 3)
    if (entrance === 8) game.place('ira', 7, 3)
    assert.equal(game.fields('reserve').положение, 'В резерве')
    for (const actor of ['scout', 'thrower'])
      game.play({ kind: 'set', actor, field: 'здоровье', value: 3 }, 'gm')
    game.play(pair)
    const current = game.view()
    assert.equal(game.fields('post').осталось, 1)
    assert.equal(game.fields('post').готовы, 1)
    assert.equal(game.fields('reserve').положение, 'В бою')
    assert.deepEqual(current.entities.reserve.position, { x: entrance, y: 3 })
    const { rows, legend } = game.view('ira').map.landscape
    assert.equal(legend[rows[3][entrance]].badge, 'Р' + (entrance - 5))
    assert.equal(linesOf(current.journal.at(-1)).filter(line => line.includes('Подкрепление')).length, 1)
    assert.equal(game.fields('ira').монеты, 0)
    game.run([next, answer])
    assert.equal(game.fields('reserve').урон, 4)
    game.refuse(volley('scout'))
  }
})

test('Заслон · удачный, равный и сорванный отход, одна попытка на отряд в раунд', () => {
  for (const seed of [1, 5]) {
    const game = team({ seed })
    const before = game.save()
    assert.equal(game.check(retreat('ira')).ok, true)
    assert.deepEqual(game.save(), before)
    game.play(retreat('ira'))
    const post = game.fields('post')
    assert.equal(post.итог, 'Отряд ушёл без награды')
    assert.equal(post.ходОтряда, post.скоростьОтряда + post.бросокОтряда)
    assert.equal(post.погоня, post.скоростьПогони + post.бросокПогони)
    assert.ok(seed === 5 ? post.ходОтряда === post.погоня : post.ходОтряда > post.погоня)
    assert.equal(game.fields('ira').монеты + game.fields('lev').монеты, 0)
    game.refuse(pair)
  }
  const game = team({ seed: 8 })
  game.play(retreat('ira'))
  assert.deepEqual([game.fields('ira').нашИтог, game.fields('ira').ихИтог], [6, 9])
  assert.equal(game.fields('ira').силы, 2)
  game.refuse(retreat('ira'))
  game.play(next)
  game.refuse(retreat('lev'))
  game.play(answer)
  assert.ok(game.fields('ira').побег)
  assert.ok(game.check(retreat('ira')).ok)
})

test('Заслон · сохранение между тараном и ответом сохраняет роли, щит, позицию и дальнейший исход', () => {
  const first = team()
  first.run(opening.slice(0, -1))
  const state = decodeSave(encodeSave(build, first.save()), build)
  const again = team({ state })
  assert.equal(again.view().turns.current, 'lev')
  assert.equal(again.fields('lev').блоки, 2)
  assert.equal(again.fields('thrower').x, 5)
  assert.deepEqual(again.save().world, first.save().world)
  for (const command of [answer, ...second, ...finish]) {
    first.play(command)
    again.play(command)
    assert.deepEqual(again.save().world, first.save().world)
    assert.deepEqual(linesOf(again.view().journal.at(-1)), linesOf(first.view().journal.at(-1)))
  }
  assert.equal(again.fields('post').итог, 'Победа · каждому 12 монет')
})

test('Заслон · повтор того же запроса, смена сессии и дополнительный ход не дублируют награду', () => {
  const game = team()
  game.run([...opening, ...second, ...finish.slice(0, -1)])
  assert.equal(game.fields('post').раунд, 3)
  const command = game.packet(finish.at(-1))
  const first = game.dispatch('lev', command)
  assert.ok(first.ok)
  assert.equal(first.view.entities.lev.fields.монеты, 12)
  assert.equal(game.view('ira').entities.ira.fields.монеты, 12)
  const won = game.save()
  const repeated = game.dispatch('lev', command)
  assert.ok(repeated.ok && repeated.duplicate)
  assert.equal(game.dispatch('lev', { ...command, args: { цель: 'scout' } }).code, 'CONFLICT')
  assert.deepEqual(game.save(), won)
  game.refuse(finish.at(-1))
  game.play(answer)
  assert.deepEqual(game.save().world, won.world)
  assert.equal(game.view().journal.flatMap(linesOf).filter(line => line.includes('Финал')).length, 1)

  const loaded = team({ state: decodeSave(encodeSave(build, won), build) })
  assert.equal(loaded.dispatch('lev', command).code, 'SESSION')
  loaded.refuse(finish.at(-1))
  assert.deepEqual(loaded.save().world, won.world)
})

test('Заслон · потеря обоих бойцов и истечение шестого раунда завершают оборону без награды', () => {
  for (const [start, expected] of [[[], 'Отряд выбыл'], [[...opening, ...second], 'Пост потерян']]) {
    const game = team()
    game.run(start)
    for (let n = 0; n < 6 && !game.fields('post').конец; n++) game.run([next, answer])
    assert.equal(game.fields('post').итог, expected)
    assert.equal(game.fields('ira').монеты + game.fields('lev').монеты, 0)
    assert.ok(!game.view().entities.lev.statuses.Вахта)
    game.refuse(retreat('ira'))
  }
})
