import test from 'node:test'
import assert from 'node:assert/strict'
import { createSession } from '../index.js'
import { table } from '../qa/table.js'
import { expedition } from '../qa/expedition.js'
import { ship } from '../qa/atlas.js'

const cell = (x, y) => ({ x, y })
const assign = (actor = 'ira', player = 'a') => ({ kind: 'assign', actor, player })
const paint = (visibility, cells, options) => ({ kind: 'paint', cells, visibility, ...options })
const place = (x, y) => ({ kind: 'place', actor: 'ira', x, y })
const target = цель => ({ kind: 'action', actor: 'ira', action: 'Метка', args: { цель } })
const signal = (x, y) => ({ kind: 'action', actor: 'ira', action: 'Сигнал', args: cell(x, y) })
const undo = { kind: 'undoBrush' }

function plain() {
  const p = expedition()
  delete p.campaign.scene.map.fog
  p.campaign.scene.map.background = 'seal'
  p.assets.seal = { name: 'seal.gif', mime: 'image/gif', data: 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==' }
  p.campaign.ui.entities.ira.portrait = 'seal'
  p.campaign.scene.map.landscape.legend.X.badge = 'Склад'
  return p
}

test('Без тумана. Скрыты фон, его дубль, легенда, копии настила, лист, связи, цели и отметка. Авто и отмена', () => {
  for (const grid of ['square', 'hex']) {
    const p = plain()
    p.rules.grid = grid
    const t = table(p)
    t.send(assign())
    t.send({ kind: 'mark', x: 11, y: 3, text: 'Тайная дверь', shared: true })
    assert.equal(t.view().map.background, 'seal')
    assert.ok(t.view().entities.station.fields.настил)
    assert.equal(t.check(target('panel')).ok, true)
    const cells = [cell(11, 3), cell(2, 2)]
    const mask = paint('hide', cells)
    const original = t.save()
    assert.equal(t.check(mask, 'gm').ok, true)
    assert.deepEqual(t.save(), original)
    for (const user of ['a', 'visitor']) {
      assert.equal(t.check(mask, user).code, 'FORBIDDEN')
      assert.equal(t.deny(mask, user).code, 'FORBIDDEN')
    }
    const request = t.request(mask, 'gm')
    const gm = t.send(mask)
    assert.equal(gm.worldTools.visibility[3], '0000000000010')
    assert.equal(gm.map.background, 'seal')
    assert.equal(gm.map.fog, undefined)
    assert.ok(gm.entities.panel)
    assert.equal(t.session.dispatch('gm', request).duplicate, true)
    assert.equal(t.view().revision, original.revision + 1)
    gm.worldTools.visibility[3] = '2222222222222'
    assert.equal(t.view('gm').worldTools.visibility[3][11], '1')
    for (const user of ['a', 'visitor']) {
      const guest = t.view(user)
      assert.equal(guest.map.fog.rows[3], '2222222222202')
      assert.equal(guest.map.tiles[3][11], null)
      assert.equal(guest.map.landscape.rows[3][11], ' ')
      assert.equal(guest.map.landscape.legend.X, undefined)
      assert.equal(guest.map.marks, undefined)
      assert.equal(guest.entities.station.fields.настил, undefined)
      assert.equal(guest.entities.station.fields.архив, undefined)
      assert.equal(guest.entities.station.fields.координата, undefined)
      assert.doesNotMatch(JSON.stringify(guest), /panel|Склад|Тайная дверь|seal|paint|worldTools|witnesses/)
    }
    assert.deepEqual(t.check(target('panel')), t.check(target('unknown')))
    assert.equal(t.check(signal(11, 3)).code, 'RULE')
    assert.equal(t.check(signal(11, 3), 'gm').ok, true)
    const hints = { kind: 'cells', actor: 'ira', action: 'Сигнал', cells: [...cells, cell(3, 2)] }
    assert.deepEqual(t.check(hints).cells, [{ x: 3, y: 2, costs: [] }])
    const move = { kind: 'route', actor: 'ira', action: 'Шаг', args: cell(2, 2) }
    assert.equal(t.check(move).ok, false)
    t.deny(move, 'a')
    assert.equal(t.deny(undo, 'a').code, 'FORBIDDEN')
    t.send(undo)
    assert.equal(t.view().map.background, 'seal')
    assert.equal(t.view().map.fog, undefined)
    t.send(mask)
    t.reopen()
    assert.equal(t.view().map.tiles[3][11], null)
    assert.equal(t.view().entities.panel, undefined)
    assert.deepEqual(t.view('gm').pending, ['ira'])
    t.send(assign())
    t.send(paint('show', cells))
    assert.equal(t.view('gm').worldTools.visibility[3][11], '2')
    assert.equal(t.view().map.background, 'seal')
    assert.equal(t.view().map.fog, undefined)
    t.send(paint('auto', cells))
    assert.equal(t.view('gm').worldTools.visibility, undefined)
    assert.equal(t.check(target('panel')).ok, true)
    t.reopen()
    assert.equal(t.view().map.background, 'seal')
    assert.equal(t.view().map.marks[0].text, 'Тайная дверь')
  }
})

test('Один штрих поверх разведки. Новая цена и оформление скрыты даже после возврата к авто вдали от клетки', () => {
  const t = table(expedition())
  t.send(assign())
  const cells = [cell(2, 2), cell(3, 2)]
  const before = t.save()
  const cmd = paint('hide', cells, { cost: 7, material: 'w' })
  const gm = t.send(cmd)
  assert.equal(gm.revision, before.revision + 1)
  assert.equal(gm.map.tiles[2][2], 7)
  assert.equal(gm.map.landscape.rows[2][2], 'w')
  assert.equal(t.view().map.fog.rows[2].slice(2, 4), '00')
  assert.equal(t.view().map.tiles[2][3], null)
  t.send(undo)
  assert.deepEqual(t.save().world, before.world)
  assert.deepEqual(t.save().explored, before.explored)
  t.send(cmd)
  t.send(place(7, 2))
  t.reopen()
  t.send(assign())
  assert.equal(t.view().map.fog.rows[2][2], '0')
  t.send(paint('auto', cells))
  const old = t.view().map
  assert.equal(old.fog.rows[2][2], '1')
  assert.equal(old.tiles[2][2], 1)
  assert.equal(old.landscape.rows[2][2], 'g')
  t.send(place(1, 2))
  assert.equal(t.view().map.tiles[2][2], 7)
  assert.equal(t.view().map.landscape.rows[2][2], 'w')
})

test('Раскрытие общей клетки не выдаёт закрытые листы и не создаёт постоянную разведку', () => {
  const p = expedition()
  p.campaign.ui.entities.panel.visibility = 'private'
  const t = table(p)
  t.send(assign())
  const cells = [cell(11, 3), cell(11, 2)]
  t.send(paint('show', cells))
  for (const who of ['a', 'visitor']) {
    const view = t.view(who)
    assert.equal(view.map.tiles[3][11], 1)
    assert.equal(view.map.landscape.legend.X.label, 'Скрытый тайник')
    assert.equal(view.entities.panel, undefined)
    assert.ok(view.entities.lev)
    assert.equal(Object.values(view.entities).filter(item => item.anonymous).length, 1)
  }
  t.send({ kind: 'hide', actor: 'lev', hidden: true })
  assert.equal(t.view().entities.lev, undefined)
  t.reopen()
  assert.equal(t.view().map.fog.rows[3][11], '2')
  assert.equal(t.view().entities.ira, undefined)
  t.send(assign())
  t.send(paint('auto', cells))
  assert.equal(t.view().map.fog.rows[3][11], '0')
  assert.equal(t.view().map.landscape.legend.X, undefined)
  assert.equal(Object.values(t.view().entities).some(item => item.anonymous), false)
})

test('Скрытый разведчик не оставляет подсказку радиусом обзора. Команда и личный предмет закрыты', () => {
  const p = ship()
  const t = table(p)
  t.send(assign())
  assert.ok(t.view().entities.key)
  t.send(paint('hide', [cell(1, 2)]))
  assert.equal(t.view().entities.ira, undefined)
  assert.equal(t.view().entities.key, undefined)
  assert.ok(t.view().map.fog.rows.every(row => /^0+$/.test(row)))
  assert.equal(t.check(signal(1, 2)).code, 'CONTROL')
  t.send(paint('auto', [cell(1, 2)]))
  assert.ok(t.view().entities.key)
  t.send(paint('hide', [cell(2, 3)]))
  t.send({ kind: 'action', actor: 'ira', action: 'Спуск' }, 'a')
  assert.equal(t.view().map.board.id, 'hold')
  assert.ok(t.view().entities.crate)
  assert.equal(t.view('gm').worldTools.visibility, undefined)
  t.send(paint('hide', [cell(2, 3), cell(3, 2)]))
  t.reopen()
  t.send(assign())
  assert.equal(t.view().entities.crate, undefined)
  assert.equal(t.view().map.tiles[2][3], null)
  t.send({ kind: 'action', actor: 'ira', action: 'Подъём' }, 'a')
  assert.equal(t.view().map.board.id, 'deck')
  assert.equal(t.view('gm').worldTools.visibility[3][2], '1')
  assert.equal(t.view('gm').worldTools.visibility[2][3], '0')
})

test('Запас из закрытой клетки, события без свидетелей и проверка изменённого журнала', () => {
  const t = table(plain())
  t.send(assign())
  t.send(paint('hide', [cell(11, 3)]))
  const [copy] = t.send({ kind: 'stamp', source: 'panel', count: 1 }).worldTools.created
  assert.equal(t.view().entities[copy], undefined)
  t.send(target('panel'))
  t.send(paint('auto', [cell(11, 3)]))
  assert.ok(t.view().entities.panel)
  assert.equal(t.view().entities[copy], undefined)
  assert.deepEqual(t.view().journal, [])
  t.reopen()
  t.send(assign())
  assert.deepEqual(t.view().journal, [])
  const saved = t.save()
  saved.journal[1].command.visibility = 'show'
  assert.throws(() => createSession(t.build, { state: saved }), { code: 'STATE' })
})

test('Ошибки середины штриха и старой ревизии не меняют карту. 1024 клетки на одной ревизии', () => {
  const p = expedition(128, 96)
  delete p.campaign.scene.map.fog
  const t = table(p)
  const cells = Array.from({ length: 1024 }, (_, n) => cell(n % 128, 16 + Math.floor(n / 128)))
  const stale = t.request(paint('show', cells), 'gm')
  const gm = t.send(paint('hide', cells))
  assert.equal(gm.revision, 1)
  assert.equal(t.session.dispatch('gm', stale).code, 'CONFLICT')
  assert.equal(t.session.dispatch('gm', { ...stale, requestId: 'stale' }).code, 'STALE')
  assert.equal(t.view().map.tiles[23][127], null)
  const current = t.save()
  for (const bad of [paint('hide', cells), paint('hidden', cells), paint('toString', cells), paint(1, cells),
    paint('auto', [...cells, cell(0, 3)]), paint('auto', [cell(0, 16), cell(128, 1)]),
    paint('auto', [cells[0], cells[0]]), paint('show', [cell(1, 2)], { cost: 0 })]) {
    const check = t.check(bad, 'gm')
    assert.equal(check.ok, false)
    assert.equal(t.deny(bad).code, check.code)
  }
  assert.deepEqual(t.save(), current)
  assert.ok(t.view('gm').worldTools.canUndo)
  t.reopen()
  assert.equal(t.view().map.tiles[23][127], null)
  assert.equal(t.view().map.tiles[24][0], 1)
  assert.equal(t.view().entities.station.fields.настил, undefined)
})
