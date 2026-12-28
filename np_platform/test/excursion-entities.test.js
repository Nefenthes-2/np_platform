import test from 'node:test'
import assert from 'node:assert/strict'
import { example } from '../desktop/examples.js'
import { excursion, restoreExcursion } from '../desktop/excursion.js'
import { excursionSources } from '../desktop/excursion-entities.js'
import { presetGenerator } from '../packages/engine/wilderness.js'
import { neighbors } from '../packages/engine/grid.js'
import { createSession } from '../packages/engine/index.js'
import { buildProject, decodeSave, encodeSave } from '../packages/project/index.js'
import { contextOffers } from '../packages/runner/ui/context.js'
import { readable } from '../packages/runner/ui/widgets.js'

let requestId = 0
function request(table, body, player = 'gm') {
  const { sessionId, revision } = table.view(player)
  return { sessionId, revision, requestId: ++requestId, ...body }
}

function play(table, body, player = 'gm') {
  const result = table.dispatch(player, request(table, body, player))
  assert.ok(result.ok, JSON.stringify(body) + ' · ' + result.message)
  return result.view
}

const action = (action, цель, actor = 'ira') => ({ kind: 'action', actor, action, args: { цель } })

function denied(table, body, player = 'A') {
  const before = table.save()
  const packet = request(table, body, player)
  const check = table.check(player, packet)
  assert.equal(check.ok, false)
  const rejected = table.dispatch(player, packet)
  assert.equal(rejected.ok, false)
  assert.deepEqual(table.save(), before)
  return [check.code, check.message, rejected.code, rejected.message]
}

function assign(table) {
  play(table, { kind: 'assign', actor: 'ira', player: 'A' })
  play(table, { kind: 'assign', actor: 'lev', player: 'B' })
}

async function home(portraits = false) {
  const picture = (name, data) => ({ name, mime: 'image/png', data: data.toString('base64') })
  const source = await example('lighthouse', portraits ? picture : undefined, new URL('../web/portraits/', import.meta.url))
  source.rules.grid = 'both'
  const build = buildProject(source)
  const session = createSession(build, { seed: 27 })
  assign(session)
  return { build, session, assets: { ...build.assets } }
}

// На открытом поле правые сектора оставлены генератору. В середине ведущий
// затем расставляет нужных участников штатной командой на паузе.
function open(base, rows, options = {}) {
  const heat = Array.from({ length: 25 }, (_, i) => i % 5 === 4 ? 100 : 0)
  const template = {
    ...presetGenerator('blank'), size: 'small', entityCount: rows.length,
    entities: rows.map(row => ({ heat: [...heat], weight: 1, min: 1, max: 1, ...row })), ...options,
  }
  return excursion(base, { template, actors: ['ira', 'lev'], grid: options.grid ?? 'square', seed: 'Три ручья' },
    undefined, base.assets)
}

function arrange(table, positions) {
  play(table, { kind: 'pause', paused: true })
  for (const [actor, [x, y]] of Object.entries(positions)) play(table, { kind: 'place', actor, x, y })
  play(table, { kind: 'pause', paused: false })
}

function resume(base, trip) {
  const state = decodeSave(encodeSave(trip.build, trip.session.save()), trip.build)
  const restored = restoreExcursion(base, { version: 1, options: trip.details.options, state }, base.assets)
  assert.deepEqual(restored.session.save().world, state.world)
  assert.deepEqual(restored.details.spawns, trip.details.spawns)
  assign(restored.session)
  return restored.session
}

test('Вылазка · одно действие по правой кнопке, личный ответ, повтор и положение механизма', async () => {
  const base = await home()
  const before = base.session.save()
  const text = "Знак 'А'\nself.шаги = 100"
  const trip = open(base, [
    { interaction: 'inspect', label: 'Плита', description: text, secret: 'Под землёй второй вход' },
    { interaction: 'talk', label: 'Боцман', description: 'Прилив к вечеру.' },
    { interaction: 'toggle', label: 'Сигнальная лампа' },
  ])
  const { session: t, details, build } = trip
  const [stone, sailor, lamp] = details.spawns.map(row => row.id)
  assert.deepEqual(details.options.actors, ['ira', 'lev'])
  assert.deepEqual(t.view('A').roster, ['ira', 'lev'])
  assert.equal(details.spawns[0].secret, 'Под землёй второй вход')
  assert.equal(details.spawns[1].secret, '')
  assert.ok(!JSON.stringify(build).includes(details.spawns[0].secret))
  arrange(t, { ira: [6, 5], lev: [6, 4], [stone]: [5, 5], [sailor]: [7, 5], [lamp]: [6, 6] })
  const view = t.view('A')
  for (const [id, name] of [[stone, 'Изучить'], [sailor, 'Поговорить'], [lamp, 'Переключить']]) {
    const offers = contextOffers(view, view.entities.ira, { entity: view.entities[id] })
    assert.deepEqual(offers.map(o => [o.action.name, o.args]), [[name, { цель: id }]])
    assert.equal(view.entities[id].controlled, false)
  }
  assert.ok(!JSON.stringify(view).includes('Прилив к вечеру.'))
  denied(t, action('Поговорить', stone))
  const first = play(t, action('Изучить', stone), 'A').entities.ira.fields
  assert.equal(first.итог, 'Осмотрено · Плита\n' + text)
  assert.equal(first.шаги, 0)
  assert.match(play(t, action('Изучить', stone), 'A').entities.ira.fields.итог, /Повторный осмотр/)
  assert.match(play(t, action('Изучить', stone), 'A').entities.ira.fields.итог, /Ещё один осмотр/)
  const greeting = play(t, action('Поговорить', sailor), 'A').entities.ira.fields.итог
  assert.equal(greeting, 'Разговор · Боцман\nПрилив к вечеру.')
  assert.equal(t.view('B').entities.ira.fields.итог, undefined)
  assert.equal(play(t, action('Поговорить', sailor, 'lev'), 'B').entities.lev.fields.итог, greeting)
  assert.equal(play(t, action('Переключить', lamp), 'A').entities[lamp].fields.включено, true)
  const again = resume(base, trip)
  assert.equal(again.view('B').entities[lamp].fields.включено, true)
  const off = play(again, action('Переключить', lamp), 'A')
  assert.equal(off.entities[lamp].fields.включено, false)
  assert.equal(off.entities.ira.fields.итог, 'Выключено · Сигнальная лампа')
  assert.match(play(again, action('Поговорить', sailor), 'A').entities.ira.fields.итог, /Повторный разговор/)
  assert.match(play(again, action('Поговорить', sailor), 'A').entities.ira.fields.итог, /Ещё один разговор/)
  assert.deepEqual(base.session.save(), before)
})

test('Вылазка · два одинаковых предмета, одна выдача за экземпляр, свободная клетка и загрузка', async () => {
  const base = await home()
  const trip = open(base, [{ interaction: 'take', label: 'Фляга', min: 2, max: 2 }], { entityCount: 2 })
  const { session: t, details } = trip
  const [one, two] = details.spawns.map(row => row.id)
  assert.notEqual(one, two)
  arrange(t, { ira: [6, 5], lev: [6, 4], [one]: [7, 5], [two]: [5, 5] })
  const take = action('Подобрать', one)
  const packet = request(t, take, 'A')
  const competing = request(t, action('Подобрать', one, 'lev'), 'B')
  const before = t.save()
  assert.equal(t.check('A', packet).ok, true)
  assert.deepEqual(t.save(), before)
  const result = t.dispatch('A', packet)
  assert.ok(result.ok)
  assert.equal(result.view.entities.ira.fields.итог, 'Подобрано · Фляга')
  assert.equal(result.view.entities[one], undefined)
  assert.equal(t.view('gm').entities[one].position, undefined)
  assert.equal(t.view('B').entities.ira.fields.вещи, undefined)
  const after = t.save()
  assert.equal(t.dispatch('A', packet).duplicate, true)
  assert.equal(t.dispatch('B', competing).code, 'STALE')
  assert.deepEqual(t.save(), after)
  denied(t, action('Подобрать', one, 'lev'), 'B')
  denied(t, take, 'gm')
  const again = resume(base, trip)
  denied(again, take)
  const bag = play(again, action('Подобрать', two), 'A').entities.ira.fields
  assert.equal(bag.итог, 'Подобрано ещё · Фляга')
  assert.equal(bag.подобрано, 2)
  assert.deepEqual(bag.вещи, ['«Фляга»', '«Фляга»'])
  const cell = { x: 7, y: 5 }
  const move = { kind: 'action', actor: 'ira', action: 'Идти', args: cell }
  assert.deepEqual(play(again, move, 'A').entities.ira.position, cell)
})

test('Вылазка · название предмета совпало с ID путника в поле зрения или за туманом', async () => {
  const base = await home()
  const rows = ['ira', 'lev'].map(label => ({ interaction: 'take', label }))
  const { session: t, details } = open(base, rows, { fog: true, radius: 1 })
  const [one, two] = details.spawns.map(row => row.id)
  arrange(t, { ira: [6, 5], lev: [9, 5], [one]: [7, 5], [two]: [5, 5] })
  play(t, action('Подобрать', one), 'A')
  const view = play(t, action('Подобрать', two), 'A')
  assert.equal(view.entities.lev, undefined)
  assert.equal(view.entities.ira.fields.подобрано, 2)
  assert.equal(readable(view, view.entities.ira.fields.вещи), '«ira», «lev»')
})

test('Вылазка · предмет в тумане, в поле зрения и рядом, затем скрыт ведущим', async () => {
  const base = await home(true)
  const row = { interaction: 'inspect', label: 'Медный диск', source: 'panel',
    description: 'На ободе три риски.', secret: 'Под третьей спрятан крючок.' }
  const { session: t, details } = open(base, [row], { fog: true, radius: 2 })
  const { id } = details.spawns[0]
  arrange(t, { ira: [5, 5], lev: [9, 5], [id]: [8, 5] })
  const look = action('Изучить', id)
  const other = play(t, action('Изучить', id, 'lev'), 'B')
  assert.ok(other.entities.lev.fields.итог.includes(row.description))
  assert.ok(!JSON.stringify(other).includes(row.secret))
  const hidden = t.view('A')
  assert.equal(hidden.entities[id], undefined)
  for (const word of [row.label, row.secret, row.description, id, other.entities[id].portrait])
    assert.ok(!JSON.stringify(hidden).includes(word), word)
  const unknown = denied(t, action('Изучить', 'пусто'))
  assert.deepEqual(denied(t, look), unknown)
  const walk = x => play(t, { kind: 'action', actor: 'ira', action: 'Идти', args: { x, y: 5 } }, 'A')
  const far = walk(6)
  assert.equal(far.entities[id].label, row.label)
  assert.ok(!JSON.stringify(far).includes(row.description))
  assert.deepEqual(denied(t, look), unknown)
  walk(7)
  const before = t.save()
  assert.equal(t.check('A', request(t, look, 'A')).ok, true)
  assert.deepEqual(t.save(), before)
  play(t, { kind: 'hide', actor: id, hidden: true })
  assert.equal(t.view('A').entities[id], undefined)
  assert.deepEqual(denied(t, look), unknown)
  play(t, { kind: 'hide', actor: id, hidden: false })
  const visible = play(t, look, 'A')
  assert.equal(visible.entities.ira.fields.итог, 'Осмотрено · ' + row.label + '\n' + row.description)
  assert.ok(!JSON.stringify(visible).includes(row.secret))
  assert.ok(!JSON.stringify(t.save()).includes(row.secret))
})

test('Вылазка · соседство по диагонали без видимости не открывает цель', async () => {
  const base = await home()
  const { session: t, details } = open(base, [
    { interaction: 'talk', label: 'Пилот', description: 'Пустите сигнальную ракету.' },
  ], { grid: 'square', fog: true, radius: 1 })
  const { id } = details.spawns[0]
  arrange(t, { ira: [6, 5], [id]: [7, 4] })
  const talk = action('Поговорить', id)
  assert.equal(t.check('gm', request(t, talk)).ok, true)
  assert.equal(t.view('A').entities[id], undefined)
  assert.deepEqual(denied(t, talk), denied(t, action('Поговорить', 'пусто')))
  play(t, { kind: 'action', actor: 'ira', action: 'Идти', args: { x: 7, y: 5 } }, 'A')
  assert.match(play(t, talk, 'A').entities.ira.fields.итог, /сигнальную ракету/)
})

test('Вылазка · восемь соседей квадрата и шесть соседей гекса на чётной и нечётной строке', async () => {
  const base = await home()
  for (const grid of ['square', 'hex']) for (const y of [4, 5]) {
    const center = { x: 6, y }
    const cells = neighbors({ grid: 'square' }, center)
    const near = neighbors({ grid }, center)
    const { session: t, details } = open(base, [
      { interaction: 'inspect', label: 'Курган', min: 8, max: 8 },
    ], { grid, entityCount: 8, fog: false })
    const positions = { ira: [center.x, y] }
    for (const [i, { id }] of details.spawns.entries()) positions[id] = [cells[i].x, cells[i].y]
    arrange(t, positions)
    const before = t.save()
    let count = 0
    for (const { id } of details.spawns) {
      const [x, y] = positions[id]
      const look = action('Изучить', id)
      const check = t.check('A', request(t, look, 'A'))
      assert.equal(check.ok, near.some(p => p.x === x && p.y === y), [grid, center.y, x, y].join(' '))
      if (check.ok) count++
      else denied(t, look)
    }
    assert.equal(count, grid === 'square' ? 8 : 6)
    assert.deepEqual(t.save(), before)
  }
})

test('Источники · только открытый вид, без личных предметов, резерва и фигур на другой карте', async () => {
  const base = await home(true)
  const view = base.session.view('gm')
  const original = excursionSources(base, view)
  assert.deepEqual(original.panel, { label: 'Щит маяка', portrait: 'panel' })
  original.panel.label = 'Чужое имя'
  assert.equal(view.entities.panel.label, 'Щит маяка')
  play(base.session, { kind: 'hide', actor: 'panel', hidden: true })
  assert.equal(excursionSources(base).panel, undefined)
  const trip = open(base, [{ interaction: 'talk', label: 'Сторож', source: 'panel' }])
  const figure = trip.session.view('A').entities[trip.details.spawns[0].id]
  assert.equal(figure.portrait, undefined)
  assert.equal(figure.icon, 'chat')
  for (const [name, ids] of [['expedition', ['watch', 'scope']], ['tidegate', ['watch']]]) {
    const build = buildProject(await example(name))
    const session = createSession(build)
    const source = excursionSources({ build, session })
    assert.ok(source.ira)
    for (const id of ids) {
      assert.ok(session.view('gm').entities[id])
      assert.equal(source[id], undefined, name + ' · ' + id)
    }
  }
})

test('Источники · приоритет своего знака и портрета, один экземпляр общего изображения без ID источника', async () => {
  const base = await home(true)
  base.assets.guestArt = { ...base.assets.panel, name: 'Фонарь.png' }
  const row = { interaction: 'talk', source: 'panel', label: 'Страж' }
  const trip = open(base, [row, { ...row, label: 'Второй страж' },
    { ...row, icon: 'leaf' }, { ...row, portrait: 'guestArt', icon: 'flag' },
    { ...row, portrait: 'panel', min: 0, max: 0, weight: 0 }], { entityCount: 4 })
  const view = trip.session.view('A')
  const [one, two, sign, custom] = trip.details.spawns.map(row => view.entities[row.id])
  assert.equal(one.label, 'Страж')
  assert.equal(two.label, 'Второй страж')
  assert.equal(one.portrait, two.portrait)
  assert.notEqual(one.portrait, row.source)
  const image = trip.build.assets[one.portrait]
  assert.equal(image.data, base.assets.panel.data)
  assert.equal(image.mime, base.assets.panel.mime)
  assert.ok(!image.name.includes('panel'))
  assert.ok(!JSON.stringify(view).includes('panel'))
  assert.ok(!JSON.stringify(view).includes('запасная линза'))
  assert.equal(sign.icon, 'leaf')
  assert.equal(sign.portrait, undefined)
  assert.equal(custom.portrait, 'guestArt')
  assert.equal(custom.icon, 'flag')
  base.assets[one.portrait] = base.assets.lev // Иная картинка появилась в библиотеке после запуска
  assert.equal(resume(base, trip).view('A').entities[one.id].portrait, one.portrait)
})

test('Лес, руины и пещера · дойти до объектов без расстановки и выполнить команду по месту', async () => {
  const base = await home()
  for (const grid of ['square', 'hex']) for (const preset of ['forest', 'ruins', 'cave']) {
    const template = { ...presetGenerator(preset), grid, size: 'small', fog: false }
    const { session: t, details } = excursion(base, { template, grid, seed: 'Колокольная тропа', actors: ['ira'] })
    assert.ok(details.spawns.length)
    for (const spawn of details.spawns) {
      const view = t.view('A')
      const [offer] = contextOffers(view, view.entities.ira, { entity: view.entities[spawn.id] })
      const command = action(offer.action.name, spawn.id)
      if (!t.check('A', request(t, command, 'A')).ok) {
        const routes = neighbors(view.map, spawn)
          .filter(({ x, y }) => view.map.tiles[y]?.[x] > 0)
          .map(args => ({ kind: 'route', actor: 'ira', action: 'Идти', args }))
        const route = routes.find(step => t.check('A', request(t, step, 'A')).ok)
        assert.ok(route, grid + ' · ' + spawn.label)
        play(t, route, 'A')
      }
      const result = play(t, command, 'A')
      assert.ok(result.entities.ira.fields.итог.includes(spawn.label))
      if (spawn.secret) assert.ok(!JSON.stringify(result).includes(spawn.secret))
    }
  }
})
