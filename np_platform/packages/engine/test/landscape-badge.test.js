import test from 'node:test'
import assert from 'node:assert/strict'
import { buildProject } from '../../project/index.js'
import { createSession } from '../index.js'
import { expedition } from '../qa/expedition.js'
import { ship } from '../qa/atlas.js'
import { guests } from '../qa/guests.js'
import { table } from '../qa/table.js'

const assign = (actor, player) => ({ kind: 'assign', actor, player })
const moveAway = { kind: 'place', actor: 'lev', x: 8, y: 2 }
const six = '🧭🌳🌊🧱🏕🌙'

function marked() {
  const source = expedition()
  const { legend } = source.campaign.scene.map.landscape
  legend.g.badge = six
  legend.X.badge = 'Знак7'
  legend.t.badge = 'Лес 2'
  return source
}

test('Подпись меняет только оформление. Без неё прежняя легенда и прогноз сохраняются', () => {
  const original = expedition()
  const plain = table(original)
  const source = marked()
  const t = table(source)
  assert.equal([...six].length, 6)
  assert.equal(six.length, 12)
  assert.deepEqual(plain.view('gm').map.landscape, original.campaign.scene.map.landscape)
  assert.deepEqual(t.view('gm').map.landscape, source.campaign.scene.map.landscape)
  assert.equal(Object.hasOwn(t.view('gm').map.landscape.legend.w, 'badge'), false)
  for (const game of [plain, t]) game.send(assign('ira', 'a'))
  const guest = t.view().map
  assert.deepEqual(Object.keys(guest.landscape.legend), ['g'])
  assert.equal(guest.landscape.legend.g.badge, six)
  assert.equal(guest.landscape.rows[2][1], 'g')
  assert.equal(source.campaign.scene.map.landscape.rows[2][8], 'g')
  assert.equal(guest.landscape.rows[2][8], ' ')
  delete guest.landscape.legend.g.badge
  assert.deepEqual(guest, plain.view().map)
  assert.equal(t.view().map.landscape.legend.g.badge, six)
  const path = { kind: 'route', actor: 'ira', action: 'Шаг', args: { x: 3, y: 2 } }
  assert.equal(t.check(path).ok, true)
  assert.deepEqual(t.check(path), plain.check(path))
  assert.deepEqual(t.save().explored, plain.save().explored)

  delete source.campaign.scene.map.fog
  const clear = table(source)
  assert.deepEqual(clear.view().map.landscape, source.campaign.scene.map.landscape)
})

test('Прямой запуск Engine проверяет кодовые точки и управляющие символы даже на неактивной доске', () => {
  const build = structuredClone(buildProject(ship()))
  const tile = build.scene.atlas.boards.hold.map.landscape.legend.D
  for (const badge of ['🧭', six, 'М 2', 'е\u0301🏕123']) {
    tile.badge = badge
    assert.doesNotThrow(() => createSession(build))
  }
  for (const badge of ['', ' ', ' 1', '1 ', '\u00a0п', 'п\u2009', six + '7', '1234567', 'е\u0301🏕1234',
    'а\u0000б', 'а\tб', 'а\nб', 'а\rб', 'а\u001fб', 'а\u007fб', 'а\u0080б', 'а\u0085б',
    'а\u009fб', 'а\u2028б', 'а\u2029б', null, 3, false, ['X'], { text: 'X' }]) {
    tile.badge = badge
    assert.throws(() => createSession(build), { code: 'MAP' }, JSON.stringify(badge))
  }
})

test('Два гостя TLS получают подписи только известных кодов. Разведка передаётся вместе с героем', async ctx => {
  const { gm, a, b, one, two, send } = await guests(ctx, buildProject(marked()))
  const view = guest => guest.status().view
  for (const guest of [a, b]) assert.deepEqual(view(guest).map.landscape.legend, {})
  await send(gm, assign('ira', one.me))
  await send(gm, assign('lev', two.me))
  assert.equal(view(gm).map.landscape.legend.t.badge, 'Лес 2')
  assert.equal(view(a).map.landscape.rows[3][11], ' ')
  assert.doesNotMatch(JSON.stringify(view(a)), /Знак7|Лес 2/)
  assert.equal(view(b).map.fog.rows[3][11], '2')
  assert.equal(view(b).map.landscape.legend.X.badge, 'Знак7')
  assert.doesNotMatch(JSON.stringify(view(b)), /Лес 2/)
  const hidden = { kind: 'action', actor: 'ira', action: 'Сигнал', args: { x: 11, y: 3 } }
  for (const result of [await a.check(hidden), await a.dispatch(hidden)]) {
    assert.equal(result.code, 'RULE')
    assert.doesNotMatch(JSON.stringify(result), /Знак7|Лес 2/)
  }
  await send(gm, moveAway)
  assert.equal(view(b).map.fog.rows[3][11], '1')
  assert.equal(view(b).map.landscape.legend.X.badge, 'Знак7')
  await send(gm, assign('lev', one.me))
  assert.equal(view(a).map.landscape.legend.X.badge, 'Знак7')
  assert.deepEqual(view(b).map.landscape.legend, {})
  assert.doesNotMatch(JSON.stringify(view(b)), /Знак7|Лес 2/)
  await send(gm, { kind: 'hide', actor: 'station', hidden: true })
  assert.equal(view(a).map, null)
  assert.doesNotMatch(JSON.stringify(view(a)), /Знак7|Лес 2/)
})

test('Без памяти подпись пропадает вместе с последней видимой клеткой своего кода', () => {
  const source = marked()
  source.campaign.scene.map.fog.memory = false
  const t = table(source)
  t.send(assign('lev', 'a'))
  assert.equal(t.view().map.landscape.legend.X.badge, 'Знак7')
  t.send(moveAway)
  assert.equal(t.view().map.fog.rows[3][11], '0')
  assert.equal(t.view().map.landscape.legend.X, undefined)
  assert.doesNotMatch(JSON.stringify(t.view()), /Знак7/)
})

test('Одинаковый код на двух досках имеет разные подписи. Загрузка ждёт подтверждения управления', () => {
  const source = ship()
  const { scene } = source.campaign
  scene.map.landscape.legend.g.badge = 'Палуба'
  const { landscape } = scene.atlas.boards.hold.map
  landscape.legend = {
    g: { ...landscape.legend.D, badge: 'Трюм' },
    X: { label: 'Дверь', kind: 'wall', badge: 'Люк9' },
  }
  landscape.rows = landscape.rows.map((row, i) => i === 2 ? 'ggggggX' : 'ggggggg')
  const t = table(source)
  t.send(assign('ira', 'a'))
  t.send(assign('lev', 'b'))
  assert.equal(t.view().map.landscape.legend.g.badge, 'Палуба')
  assert.doesNotMatch(JSON.stringify(t.view()), /Трюм|Люк9/)
  t.send({ kind: 'action', actor: 'ira', action: 'Спуск' }, 'a')
  assert.equal(t.view().map.landscape.legend.g.badge, 'Трюм')
  assert.doesNotMatch(JSON.stringify(t.view()), /Палуба|Люк9/)
  assert.equal(t.view('b').map.landscape.legend.X.badge, 'Люк9')
  t.reopen()
  for (const user of ['a', 'b']) assert.deepEqual(t.view(user).map.landscape.legend, {})
  t.send(assign('lev', 'b'))
  assert.equal(t.view('b').map.landscape.legend.X.badge, 'Люк9')
  t.send(assign('ira', 'a'))
  assert.doesNotMatch(JSON.stringify(t.view()), /Палуба|Люк9/)
  t.send({ kind: 'action', actor: 'ira', action: 'Подъём' }, 'a')
  assert.equal(t.view('b').map.landscape.legend.g.badge, 'Палуба')
  assert.doesNotMatch(JSON.stringify(t.view('b')), /Трюм|Люк9/)
})
