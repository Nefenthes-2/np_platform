import test from 'node:test'
import assert from 'node:assert/strict'
import { buildProject } from '../../project/index.js'
import { expedition } from '../qa/expedition.js'
import { ship } from '../qa/atlas.js'
import { guests } from '../qa/guests.js'
import { table } from '../qa/table.js'

const mark = (x, y, text, shared) => ({ kind: 'mark', x, y, text, ...(shared !== undefined && { shared }) })
const assign = (actor, player) => ({ kind: 'assign', actor, player })
const choose = value => ({ kind: 'set', actor: 'station', field: 'место', value })

test('Отметку можно оставить на стене и занятой клетке. Гость видит только опубликованную в обзоре', () => {
  const source = expedition()
  source.campaign.entities.station.fields.настил[2][2] = 0
  const t = table(source)
  assert.equal(t.view('gm').map.marks, undefined)
  t.send(assign('ira', 'a'))
  const before = t.save()
  const closed = t.send(mark(1, 2, '  Клад под ногами  '))
  assert.deepEqual(closed.map.marks, [{ x: 1, y: 2, text: 'Клад под ногами', shared: false }])
  assert.equal(t.view().map.marks, undefined)
  const request = t.request(mark(2, 2, '  Стена  ', true), 'gm')
  const opened = t.session.dispatch('gm', request)
  assert.equal(opened.ok, true)
  assert.equal(opened.view.map.marks.length, 2)
  assert.equal(t.session.dispatch('gm', request).duplicate, true)
  const player = t.view()
  assert.deepEqual(player.map.marks, [{ x: 2, y: 2, text: 'Стена', shared: true }])
  assert.equal(t.view('b').map.marks, undefined)
  assert.deepEqual(player.journal, [])
  assert.doesNotMatch(JSON.stringify(player), /Клад под ногами|Отметка/)
  player.map.marks[0].text = 'Подмена'
  assert.equal(t.view().map.marks[0].text, 'Стена')
  assert.deepEqual(t.save().world, before.world)
  assert.deepEqual(t.save().explored, before.explored)
  t.send({ kind: 'place', actor: 'ira', x: 7, y: 2 })
  assert.equal(t.view().map.fog.rows[2][2], '1')
  assert.equal(t.view().map.marks, undefined)
  t.send(mark(2, 2, 'Вход', true))
  t.send({ kind: 'place', actor: 'ira', x: 1, y: 2 })
  assert.equal(t.view().map.marks[0].text, 'Вход')
  t.send(mark(2, 2, 'Только мои заметки'))
  assert.equal(t.view().map.marks, undefined)
  t.send(mark(1, 2, ''))
  t.send(mark(2, 2, '    ', true))
  assert.equal(t.view('gm').map.marks, undefined)
  assert.equal(t.save().marks, undefined)
  t.reopen()
  assert.equal(t.view('gm').map.marks, undefined)
})

test('У разных досок независимые подписи одной клетки, включая открытую карту без тумана', () => {
  const t = table()
  t.send(assign('ira', 'a'))
  t.send(mark(1, 2, 'Палуба', true))
  t.send(choose('hold'))
  assert.equal(t.view('gm').map.marks, undefined)
  t.send(mark(1, 2, 'Погрузка', true))
  t.send(mark(3, 3, 'Запасной ключ'))
  assert.deepEqual(t.view().map.marks.map(m => m.text), ['Погрузка'])
  t.send(choose('pier'))
  assert.equal(t.view().map.marks, undefined)
  t.send(mark(1, 2, 'Свободный причал', true))
  assert.equal(t.view('b').map.marks[0].text, 'Свободный причал')
  t.reopen()
  assert.equal(t.view('gm').map.marks.length, 1)
  t.send(choose('hold'))
  assert.deepEqual(t.view('gm').map.marks.map(m => m.text), ['Погрузка', 'Запасной ключ'])
  assert.equal(t.view().map.marks, undefined)
  t.send(assign('ira', 'a'))
  assert.equal(t.view().map.marks[0].text, 'Погрузка')
  t.send(mark(1, 2, ''))
  t.send(choose('deck'))
  assert.equal(t.view().map.marks[0].text, 'Палуба')
  t.send(choose('hold'))
  assert.equal(t.view().map.marks, undefined)
  assert.equal(t.view('gm').map.marks[0].text, 'Запасной ключ')
  assert.doesNotMatch(JSON.stringify(t.view().journal), /Палуба|Погрузка|Запасной ключ|Свободный причал/)
})

test('Лимит, границы и журнал защищают заметки от неверной команды и повреждённого сохранения', () => {
  const t = table()
  t.send(assign('ira', 'a'))
  for (const body of [
    mark(1, 2, 'x'.repeat(121)), mark(1, 2, 42), mark(1, 2, 'текст', 1),
    mark(13, 0, 'нет'), mark(-1, 0, 'нет'), mark(0, 7, 'нет'), mark(1.5, 1, 'нет'),
    mark(0, 0, 'a\0b'), { ...mark(0, 0, 'нет'), board: 'hold' },
  ]) t.deny(body)
  assert.equal(t.deny(mark(1, 2, 'текст', true), 'a').code, 'FORBIDDEN')
  const label = '🗺'.repeat(120)
  assert.equal(t.send(mark(0, 0, '  ' + label + ' ')).map.marks[0].text, label)
  const original = t.view('gm')
  for (const tamper of [
    s => { s.marks.deck[0].shared = true },
    s => { s.marks.hold = s.marks.deck },
    s => { s.journal[1].user = 'a' },
    s => { s.journal[1].command.text = 'подмена' },
    s => { s.journal[1].command.x = 29 },
    s => { delete s.marks },
  ]) {
    const changed = t.save()
    tamper(changed)
    assert.throws(() => t.session.restore(changed))
    assert.deepEqual(t.view('gm'), original)
  }
  t.reopen()
  assert.deepEqual(t.view('gm').map.marks, original.map.marks)
  const plain = expedition()
  plain.campaign.scene.map = null
  delete plain.campaign.scene.modes.Travel.movement
  delete plain.campaign.ui.actions.Шаг
  delete plain.campaign.ui.actions.Сигнал
  assert.equal(table(plain).deny(mark(0, 0, 'нет')).code, 'MARK')
})

test('256 разных клеток на доску. Замена и удаление доступны даже на пределе', () => {
  const source = expedition(17, 16)
  source.rules.types.Станция.fields.место = { type: 'String', default: 'deck' }
  source.campaign.scene.atlas = { id: 'station', field: 'место', home: 'deck', boards: {
    other: { label: 'Вторая', map: structuredClone(source.campaign.scene.map) },
  } }
  const t = table(source)
  const { sessionId } = t.view('gm')
  for (let i = 0; i < 256; i++) {
    const response = t.session.dispatch('gm', {
      sessionId, requestId: i + 1, revision: i, ...mark(i % 16, Math.floor(i / 16), String(i)),
    })
    assert.equal(response.ok, true, response.message)
  }
  assert.equal(t.deny(mark(16, 0, '257')).code, 'MARK')
  assert.equal(t.send(mark(0, 0, 'замена', true)).map.marks.length, 256)
  t.send(mark(0, 0, ''))
  assert.equal(t.send(mark(16, 0, 'новая')).map.marks.length, 256)
  t.send(choose('other'))
  assert.equal(t.send(mark(16, 0, 'на второй')).map.marks.length, 1)
  t.reopen()
  assert.equal(t.view('gm').map.marks[0].text, 'на второй')
  t.send(choose('deck'))
  assert.equal(t.view('gm').map.marks.length, 256)
  assert.equal(t.view('gm').map.marks.at(-1).text, 'новая')
})

test('По TLS у двух гостей разные отметки. Назначаемые статусы видит только ведущий', async t => {
  const source = ship()
  source.rules.types.Объект.statuses = { След: { duration: 2 } }
  source.rules.types.Техник.statuses = { Бонус: { duration: 3, modifiers: [{ field: 'подготовка', add: 1 }] } }
  const build = buildProject(source)
  const { gm, a, b, one, two, send } = await guests(t, build)
  await send(gm, assign('ira', one.me))
  await send(gm, assign('lev', two.me))
  assert.deepEqual(gm.status().view.entities.ira.availableStatuses, ['След', 'Бонус'])
  assert.deepEqual(gm.status().view.entities.crate.availableStatuses, ['След'])
  assert.equal(gm.status().view.entities.station.availableStatuses, undefined)
  assert.equal((await a.dispatch({ kind: 'apply', actor: 'ira', status: 'Бонус' })).code, 'FORBIDDEN')
  assert.equal((await a.dispatch(mark(0, 2, 'Нет', true))).code, 'FORBIDDEN')
  await send(gm, { kind: 'apply', actor: 'ira', status: 'Бонус' })
  assert.equal(gm.status().view.entities.ira.statuses.Бонус.remaining, 3)
  await send(gm, { kind: 'pause', paused: true })
  await send(gm, mark(0, 2, 'Здесь были', true))
  await send(gm, mark(2, 2, 'Ловушка'))
  assert.equal(a.status().view.map.marks[0].text, 'Здесь были')
  assert.equal(b.status().view.map.marks, undefined)
  for (const guest of [a, b]) {
    assert.doesNotMatch(JSON.stringify(guest.status().view), /availableStatuses|Ловушка/)
    assert.deepEqual(guest.status().view.journal, [])
  }
  await send(gm, choose('hold'))
  assert.equal(a.status().view.map.marks, undefined)
  await send(gm, choose('deck'))
  assert.equal(a.status().view.map.marks[0].text, 'Здесь были')
  await send(gm, mark(0, 2, ''))
  assert.equal(a.status().view.map.marks, undefined)
  assert.equal(b.status().view.map.marks, undefined)
})

test('Изменяемая сетка без тумана не теряет отметки при попытке уменьшить карту', () => {
  const source = expedition()
  delete source.campaign.scene.map.landscape
  delete source.campaign.scene.map.fog
  const t = table(source)
  t.send(mark(12, 6, 'На краю'))
  const smaller = source.campaign.entities.station.fields.настил.map(row => row.slice(0, 12))
  const resize = { kind: 'set', actor: 'station', field: 'настил', value: smaller }
  assert.equal(t.deny(resize).code, 'MARK')
  assert.equal(t.view('gm').map.marks[0].text, 'На краю')
  t.send(mark(12, 6, ''))
  t.send(resize)
  t.reopen()
  assert.equal(t.view().map.tiles[0].length, 12)
  assert.equal(t.view('gm').map.marks, undefined)
})
