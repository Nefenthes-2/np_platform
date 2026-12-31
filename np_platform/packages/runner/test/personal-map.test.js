import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createSession } from '../../engine/index.js'
import { blankProject, buildProject, encodeSave } from '../../project/index.js'
import { profileKey } from '../ui/bindings.js'
import { canNote, maxNoteLength, maxNotes, noteScope, noteStore } from '../ui/map-notes-store.js'

const project = name => JSON.parse(readFileSync(new URL('../../../examples/' + name + '.json', import.meta.url), 'utf8'))
const alex = profileKey('player', 'Алекс')
const gm = profileKey('gm', 'Ведущий')
const point = { x: 1, y: 2 }

function device() {
  const values = new Map()
  return {
    values,
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  }
}

function send(game, user, command) {
  const { sessionId, revision } = game.view(user)
  const result = game.dispatch(user, { ...command, sessionId, revision, requestId: 'n-' + revision })
  assert.ok(result.ok, result.message)
}

test('Личные заметки на двух картах · переход, возврат, другая редакция, другое имя профиля и другой проект', () => {
  const source = project('parcel'), build = buildProject(source)
  const game = createSession(build)
  const disk = device(), notes = noteStore(disk)
  const scope = () => noteScope(game.view('gm'), gm)
  const yard = scope()
  assert.equal(yard.persistent, true)
  assert.equal(game.view('gm').map.board.id, 'yard')
  notes.switchTo(yard)
  const before = game.save()
  const text = 'Личный ориентир ✨\nСпросить у курьера'
  assert.equal(notes.change(point, undefined, text), 'saved')
  const original = notes.at(point)
  assert.equal(original.text, text)
  assert.deepEqual(Object.keys(original), ['id', 'x', 'y', 'text'])
  assert.deepEqual(game.save(), before)
  assert.ok(!encodeSave(build, game.save()).includes(Buffer.from('Личный ориентир')))
  assert.ok(!yard.key.includes(game.view('gm').sessionId))
  assert.ok(!yard.key.includes(game.view('gm').name))

  send(game, 'gm', { kind: 'set', actor: 'place', field: 'место', value: 'depot' })
  assert.equal(game.view('gm').map.board.id, 'depot')
  notes.switchTo(scope())
  assert.equal(notes.at(point), undefined)
  assert.equal(notes.change(point, undefined, 'Вход на склад'), 'saved')
  assert.notEqual(notes.at(point).id, original.id)
  assert.equal(notes.change(point, original, null), 'stale')
  send(game, 'gm', { kind: 'set', actor: 'place', field: 'место', value: 'yard' })
  notes.switchTo(scope())
  assert.deepEqual(notes.at(point), original)
  notes.switchTo(noteScope(game.view('gm'), profileKey('gm', 'Новый ведущий')))
  assert.equal(notes.size(), 0)
  notes.switchTo(noteScope(game.view('guest'), alex))
  assert.equal(notes.size(), 0)

  const copy = noteStore(disk)
  source.version = '4.8.2'
  copy.switchTo(noteScope(createSession(buildProject(source)).view('gm'), gm))
  assert.deepEqual(copy.at(point), original)
  source.id = 'other_parcel'
  copy.switchTo(noteScope(createSession(buildProject(source)).view('gm'), gm))
  assert.equal(copy.size(), 0)
  assert.equal(disk.values.size, 2)
})

for (const grid of ['square', 'hex']) {
  test('Отметка доступна только в текущем обзоре · ' + grid, () => {
    const source = project('travel-five')
    source.rules.grid = 'both'
    source.campaign.scene.map.grid = grid
    const game = createSession(buildProject(source))
    const disk = device(), store = noteStore(disk)
    const player = () => game.view('alex')
    assert.ok(!canNote(player(), point))
    send(game, 'gm', { kind: 'assign', actor: 'p1', player: 'alex' })
    assert.ok(canNote(player(), point))
    assert.ok(!canNote(game.view('other'), point))
    for (const bad of [null, {}, { x: -1, y: 1 }, { x: 0.1, y: 1 }, { x: '1', y: 1 }, { x: 36, y: 17 }])
      assert.ok(!canNote(player(), bad))
    store.switchTo(noteScope(player(), alex))
    store.change(point, undefined, 'Проверить при возвращении')
    send(game, 'alex', { kind: 'route', actor: 'p1', action: 'Walk', args: { x: 8, y: 2 } })
    assert.equal(player().map.fog.rows[2][1], '1')
    assert.ok(!canNote(player(), point))
    assert.ok(canNote(game.view('gm'), point))
    send(game, 'alex', { kind: 'route', actor: 'p1', action: 'Walk', args: { x: 2, y: 2 } })
    assert.ok(canNote(player(), point))
    assert.equal(store.at(point).text, 'Проверить при возвращении')
  })
}

test('Две вкладки · независимые записи объединяются, устаревшие правки и удаление отклоняются', () => {
  const view = createSession(buildProject(blankProject(undefined, { map: true }))).view('gm')
  const disk = device(), a = noteStore(disk), b = noteStore(disk)
  for (const store of [a, b]) store.switchTo(noteScope(view, gm))
  const other = { x: 2, y: 1 }
  assert.equal(a.change(point, null, '  встречи  '), 'saved')
  assert.equal(b.change(other, null, '<b>Ручей</b>'), 'saved')
  const old = b.at(point)
  assert.equal(old.text, 'встречи')
  assert.equal(a.change(point, old, 'Пристань'), 'saved')
  assert.equal(a.at(point).id, old.id)
  assert.equal(b.change(point, old, 'Другой ответ'), 'stale')
  assert.equal(b.change(point, old, null), 'stale')
  assert.equal(b.at(point).text, 'Пристань')
  assert.equal(a.change(other, null, 'Поляна'), 'stale')
  assert.equal(a.at(other).text, '<b>Ручей</b>')
  for (const bad of [true, '', '  ', 'a'.repeat(maxNoteLength + 1)])
    assert.equal(a.change(point, a.at(point), bad), 'empty')
  assert.equal(a.change(other, a.at(other), null), 'saved')
  assert.equal(b.change(point, b.at(point), null), 'saved')
  assert.equal(disk.values.size, 0)
})

test('Полная доска · можно изменить или удалить свою запись, дубликат координат не перетирает хранилище', () => {
  const project = blankProject(undefined, { width: 128, height: 96, map: true })
  const view = createSession(buildProject(project)).view('gm')
  const scope = noteScope(view, gm)
  const disk = device(), store = noteStore(disk)
  const notes = Array.from({ length: maxNotes }, (_, i) => ({
    id: i.toString(16).padStart(32, '0'), x: i % 128, y: Math.floor(i / 128), text: 'Точка ' + i,
  }))
  disk.setItem(scope.key, JSON.stringify(notes))
  store.switchTo(scope)
  const last = { x: 127, y: 95 }
  assert.equal(store.change(last, null, 'Запасная'), 'full')
  assert.equal(store.change(point, store.at(point), 'А'.repeat(maxNoteLength)), 'saved')
  assert.equal(store.change(point, store.at(point), null), 'saved')
  assert.equal(store.change(last, null, 'У края карты'), 'saved')
  store.reload()
  assert.equal(store.at(last).text, 'У края карты')
  assert.equal(store.size(), maxNotes)

  const conflict = JSON.stringify([notes[0], { ...notes[1], x: 0 }])
  disk.setItem(scope.key, conflict)
  const reader = noteStore(disk)
  reader.switchTo(scope)
  assert.equal(reader.size(), 0)
  assert.equal(reader.change(point, null, 'До закрытия'), 'temporary')
  assert.equal(disk.getItem(scope.key), conflict)
})

test('Нет постоянного хранилища или ключа проекта · заметки ограничены окном и игрой', () => {
  const view = createSession(buildProject(blankProject(undefined, { map: true }))).view('gm')
  const disk = device(), store = noteStore(disk)
  assert.equal(noteScope(null, gm), null)
  assert.equal(noteScope({ ...view, map: null }, gm), null)
  assert.equal(noteScope(view, ''), null)
  const legacy = { ...view, projectId: undefined }
  const key = noteScope(legacy, gm)
  store.switchTo(key)
  assert.equal(store.change(point, null, 'A'), 'temporary')
  store.switchTo(noteScope({ ...legacy, sessionId: 'new' }, gm))
  assert.equal(store.size(), 0)
  store.switchTo(key)
  assert.equal(store.at(point).text, 'A')
  assert.equal(disk.values.size, 0)

  const scope = noteScope(view, gm)
  store.switchTo(scope)
  assert.equal(store.change(point, null, 'Прежняя запись'), 'saved')
  disk.setItem = () => { throw Error('QuotaExceededError') }
  assert.equal(store.change(point, store.at(point), 'В окне'), 'temporary')
  store.switchTo(null)
  store.switchTo(scope)
  assert.equal(store.at(point).text, 'В окне')
  const fresh = noteStore(disk)
  fresh.switchTo(scope)
  assert.equal(fresh.at(point).text, 'Прежняя запись')
  disk.values.set(scope.key, '{broken')
  const bad = noteStore(disk)
  bad.switchTo(scope)
  assert.equal(bad.change(point, null, 'Временная'), 'temporary')
  assert.equal(disk.getItem(scope.key), '{broken')
  disk.getItem = () => { throw Error('SecurityError') }
  const blocked = noteStore(disk)
  blocked.switchTo(scope)
  assert.equal(blocked.change(point, null, 'Временная'), 'temporary')
})
