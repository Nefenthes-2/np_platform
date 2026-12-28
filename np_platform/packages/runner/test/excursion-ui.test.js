import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { gameController } from '../../../desktop/game.js'
import { example } from '../../../desktop/examples.js'
import { presetGenerator, generateLocation } from '../../engine/wilderness.js'
import { tripActors, tripSelection, tripImages, recoverTripDraft, withTemplate, templateName, templateOptions } from '../ui/excursion.js'

test('Быстрый старт предлагает открытых героев с подтверждённым управлением, затем первых двух', () => {
  const view = {
    roster: ['a', 'b', 'c', 'invisible', 'off', 'missing'], map: {},
    entities: Object.fromEntries(['a', 'b', 'c', 'invisible', 'off'].map(id =>
      [id, { id, label: id, hidden: id === 'invisible', position: id === 'off' ? null : { x: 1, y: 1 } }])),
    assignments: { a: 'p', c: 'q', invisible: 'x' }, pending: ['a'],
  }
  const offered = tripActors(view)
  assert.deepEqual(offered.map(person => person.id), ['a', 'b', 'c'])
  assert.deepEqual(tripSelection(offered), ['c'])
  view.pending.push('c')
  assert.deepEqual(tripSelection(tripActors(view)), ['a', 'b'])
  assert.deepEqual(tripSelection(tripActors(view), []), [])
  assert.deepEqual(tripSelection(tripActors(view), ['c', 'off']), ['c'])
  view.map = null
  assert.ok(tripActors(view).some(person => person.id === 'off'))
  const crowd = Array.from({ length: 10 }, (_, n) => ({ id: n, assigned: true }))
  assert.deepEqual(tripSelection(crowd), [0, 1, 2, 3, 4, 5, 6, 7])
})

test('У новой группы доступны и оставшиеся дома. Управление общими героями берётся с текущей карты', () => {
  const home = [{ id: 'a', assigned: true }, { id: 'b', assigned: false }, { id: 'c', assigned: true }]
  const current = { roster: ['a', 'b', 'spawn'], assignments: { b: 'p', spawn: 's' }, pending: [] }
  const heroes = tripActors(current, home)
  assert.deepEqual(tripSelection(heroes), ['b', 'c'])
  assert.deepEqual(tripSelection(heroes, ['a']), ['a'])
  assert.ok(home[0].assigned)
  assert.ok(!home[1].assigned)
  assert.equal(heroes.length, 3)
})

test('Копия получает уникальное имя в пределах 80 единиц UTF-16. Старые шаблоны не меняются', () => {
  const name = 'Я'.repeat(75) + '𐐷лея'
  const first = { name }
  const second = { name: 'я'.repeat(75) + ' · 2' }
  const list = [first, second]
  const free = templateName(name, list)
  assert.equal(free, 'Я'.repeat(75) + ' · 3')
  assert.ok(free.length <= 80)
  assert.equal(templateName('Лес', [{ name: '  леС ' }]), 'Лес · 2')
  assert.throws(() => withTemplate(list, { name: name.toLowerCase() }), /таким именем/)
  const replacement = { name: 'Замена' }
  const changed = withTemplate(list, replacement, 0)
  assert.deepEqual(changed, [replacement, second])
  assert.deepEqual(list, [first, second])
  const full = Array.from({ length: 24 }, (_, i) => ({ name: 'Строка ' + i }))
  assert.throws(() => withTemplate(full, replacement), /уже 24/)
  assert.equal(withTemplate(full, replacement, 23).at(-1), replacement)
})

test('В команду попадают только нужные добавленные изображения, включая выключенные строки', () => {
  const template = { backgrounds: [{ asset: 'fog', weight: 0 }, { asset: 'project', weight: 45 }],
    entities: [{ portrait: 'owl', source: 'hero' }, { portrait: 'owl' }, { source: 'quest' }] }
  const additions = { fog: {}, unused: {}, owl: {}, quest: {}, hero: {} }
  assert.deepEqual(tripImages(template, additions), { fog: {}, owl: {} })
  assert.equal(Object.keys(additions).length, 5)
})

test('При конфликте изображения чужого шаблона не меняются, пропавшие остаются у черновика', () => {
  const template = { name: 'Лагерь', backgrounds: [{ asset: 'a' }, { asset: 'b' }],
    entities: [{ portrait: 'a' }, { portrait: 'c' }] }
  const images = { a: { data: 'старый' }, b: { data: 'общий' }, c: { data: 'пропал' }, extra: {} }
  const latest = { templates: [{ name: 'Лагерь' }], assets: { a: { data: 'замена' }, b: { data: 'общий' } } }
  const draft = recoverTripDraft(template, images, latest)
  const id = draft.template.backgrounds[0].asset
  assert.notEqual(id, 'a')
  assert.equal(draft.template.entities[0].portrait, id)
  assert.deepEqual(draft.images, { [id]: images.a, c: images.c })
  assert.equal(template.backgrounds[0].asset, 'a')
  assert.equal(latest.assets.a.data, 'замена')
  assert.notEqual(draft.template.name, template.name)
})

test('Шаблон следует сетке кампании при auto. Противоречащая правилам сетка отклоняется', () => {
  const template = presetGenerator('cave')
  const options = templateOptions(template, { policy: 'both', grid: 'hex' }, '  Эхо  ', ['lev'])
  assert.deepEqual(options, { template, actors: ['lev'], seed: 'Эхо', grid: 'hex' })
  template.grid = 'square'
  assert.equal(templateOptions(template, { policy: 'both', grid: 'hex' }, 'Эхо', ['ira']).grid, 'square')
  assert.throws(() => templateOptions(template, { policy: 'hex', grid: 'hex' }, 'Эхо', ['ira']), /сетк/)
})

test('Предпросмотр совпадает с игрой, а изменение библиотеки, загрузка и замена сохраняют исходную кампанию', async t => {
  const game = gameController()
  t.after(() => game.close())
  const source = await example('crossing')
  const original = presetGenerator('cave')
  source.campaign.generators = [original]
  const before = game.play(source, { seed: 729 })
  const send = async command => {
    const { sessionId, revision } = game.table.status().view
    const reply = await game.table.dispatch({ ...command, sessionId, revision, requestId: randomUUID() })
    assert.equal(reply.ok, true, reply.message)
    return game.table.status()
  }
  const catalog = game.generators('catalog')
  const copy = { ...presetGenerator('forest'), name: 'Большая поляна' }
  const updated = game.generators('write', { stamp: catalog.stamp, templates: withTemplate(catalog.templates, copy), assets: {} })
  assert.throws(() => game.generators('reset', { stamp: catalog.stamp }), /изменилась/)
  const options = templateOptions(copy, updated, ' Берег ', ['ira'])
  const preview = generateLocation({ ...options, count: 1 })
  const opened = await send({ kind: 'excursion', options, assets: {} })
  assert.deepEqual(opened.excursion.sites, preview.sites)
  assert.deepEqual(opened.excursion.spawns.map(({ x, y, index }) => ({ x, y, index })), preview.spawns)
  assert.deepEqual(opened.view.map.tiles, preview.terrain)
  const live = game.generators('catalog')
  assert.notEqual(live.stamp, updated.stamp)
  assert.deepEqual(live.actors.map(x => x.id), ['ira', 'lev'])
  const blank = { ...presetGenerator('blank'), name: copy.name }
  game.generators('write', { stamp: live.stamp, templates: withTemplate(live.templates, blank, 1), assets: {} })
  assert.deepEqual(game.table.status().excursion.options.template, copy)
  const restored = game.restore(game.download())
  assert.deepEqual(restored.excursion.options.template, copy)
  const saved = game.generators('catalog')
  assert.deepEqual(saved.templates, [original, blank])
  const next = await send({ kind: 'replaceTrip', options: templateOptions(saved.templates[1], saved, 'Поляна', ['lev']), assets: {} })
  assert.deepEqual(next.view.roster, ['lev'])
  assert.deepEqual(next.excursion.sites, [])
  assert.deepEqual(next.excursion.spawns, [])
  const { stamp } = game.generators('catalog')
  assert.deepEqual(game.generators('reset', { stamp }).templates, [original])
  assert.equal(game.table.status().excursion.title, blank.name)
  const after = await send({ kind: 'returnTrip' })
  assert.equal(after.excursion, undefined)
  assert.equal(after.view.name, before.view.name)
  assert.deepEqual(after.view.entities.ira.position, before.view.entities.ira.position)
  assert.deepEqual(game.project().campaign.generators, [original])
})
