import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { gameController } from '../desktop/game.js'
import { example } from '../desktop/examples.js'
import { generateLocation, presetGenerator } from '../packages/engine/wilderness.js'
import { buildProject, decodeSave, encodeSave, encodeProject, decodeProject } from '../packages/project/index.js'
import { readZip } from '../packages/project/src/zip.js'
import { createRunnerService } from '../packages/runner/index.js'

const portrait = async name => ({
  name, mime: 'image/png', data: (await readFile(new URL('../web/portraits/' + name, import.meta.url))).toString('base64'),
})

async function setup(t, configure = () => {}) {
  const source = await example('crossing')
  source.rules.grid = 'both'
  source.campaign.generators = [presetGenerator('cave')]
  configure(source)
  const game = gameController()
  t.after(() => game.close())
  game.play(decodeProject(encodeProject(source)), { seed: 414 })
  const commands = (kind, body = {}) => {
    const { sessionId, revision } = game.table.status().view
    return { sessionId, revision, requestId: randomUUID(), kind, ...body }
  }
  const act = (kind, body) => {
    const result = game.table.dispatch(commands(kind, body))
    assert.ok(result.ok, result.message)
    return result.view
  }
  const catalog = () => game.generators('catalog')
  const write = (templates, assets = {}) => game.generators('write', { stamp: catalog().stamp, templates, assets })
  const status = () => game.table.status()
  return { game, source, status, catalog, write, act, commands }
}

function travel(template, grid = 'square', assets = {}) {
  return { options: { template, grid, seed: 'Сторожевой огонь 77', actors: ['ira', 'lev'] }, assets }
}

test('ГМ меняет шаблоны за столом, без изменения проекта, ревизии или карт других столов', async t => {
  const { game, source, catalog, status, write } = await setup(t)
  const archive = encodeProject(game.project()), start = game.download(), original = status().view
  const first = catalog()
  assert.equal(first.policy, 'both')
  assert.deepEqual(first.templates, source.campaign.generators)
  assert.deepEqual(first.actors.map(x => x.id), ['ira', 'lev'])
  assert.equal(game.dirty, false)
  first.templates[0].name = 'Местные пещеры'
  const updated = write(first.templates)
  assert.notEqual(updated.stamp, first.stamp)
  assert.equal(game.dirty, true)
  assert.deepEqual(status().view, original)
  assert.deepEqual(encodeProject(game.project()), archive)
  updated.templates[0].palette.length = 0
  first.templates.length = 0
  assert.ok(catalog().templates[0].palette.length)
  assert.throws(() => game.generators('reset', first), /заново/)
  const saved = game.download()
  assert.throws(() => write([presetGenerator('blank'), presetGenerator('blank')]))
  assert.deepEqual(game.download(), saved)
  const second = await setup(t)
  assert.deepEqual(second.catalog().templates, source.campaign.generators)
  second.game.restore(saved)
  assert.equal(second.catalog().templates[0].name, 'Местные пещеры')
  assert.equal(second.game.dirty, false)
  assert.throws(() => second.game.generators('write', updated), /заново/)
  second.write([])
  assert.deepEqual(second.catalog().templates, [])
  second.game.generators('reset', { stamp: second.catalog().stamp })
  const build = buildProject(source)
  const { sessionHistory, ...reset } = decodeSave(second.game.download(), build)
  assert.deepEqual(sessionHistory.events.map(({ revision, kind, op }) => [revision, kind, op]),
    [[1, 'library', 'write'], [2, 'library', 'write'], [3, 'library', 'remove']])
  assert.deepEqual(encodeSave(build, reset), start)
  assert.deepEqual(second.catalog().templates, source.campaign.generators)
})

test('Черновик, замена без потери исходной партии и возврат из четырёх вариантов', async t => {
  const { game, catalog, status, act, commands } = await setup(t)
  act('mode', { mode: 'Fight' })
  act('assign', { actor: 'ira', player: 'red' })
  act('assign', { actor: 'lev', player: 'blue' })
  const original = game.download(), requests = [], sessions = new Set([status().view.sessionId])
  for (const [i, preset] of ['forest', 'ruins', 'cave', 'blank'].entries()) {
    const grid = i % 2 ? 'hex' : 'square'
    const template = { ...presetGenerator(preset), grid }
    const body = travel(template, grid)
    const preview = generateLocation({ ...body.options, count: 2 })
    requests.push(commands('returnTrip'))
    const view = act(i ? 'replaceTrip' : 'excursion', body)
    sessions.add(view.sessionId)
    assert.equal(view.map.grid ?? 'square', grid)
    assert.deepEqual(view.map.tiles, preview.terrain)
    assert.deepEqual(status().excursion.sites, preview.sites)
    assert.deepEqual(status().excursion.spawns.map(({ x, y, index }) => ({ x, y, index })), preview.spawns)
    assert.equal(view.entities.ira.actions.some(a => a.name === 'Осмотреть'), preview.sites.length > 0)
    assert.equal(catalog().grid, 'square')
    assert.equal(view.assignments.ira, i ? 'blue' : 'red')
    if (!i) act('assign', { actor: 'ira', player: 'blue' })
    body.options.template.name = 'Запоздалая правка'
    assert.equal(status().excursion.options.template.name, preview.title)
    const before = game.download()
    for (const request of requests) assert.equal(game.table.dispatch(request).code, 'STALE')
    const invalid = travel({ ...template, entityCount: 45 }, grid)
    for (const message of [commands('replaceTrip', invalid), commands('excursion', body)])
      assert.equal(game.table.dispatch(message).ok, false)
    assert.deepEqual(game.download(), before)
  }
  assert.equal(sessions.size, 5)
  const view = act('returnTrip')
  assert.deepEqual(view.assignments, { ira: 'red', lev: 'blue' })
  assert.deepEqual(game.download(), original)
  assert.equal(game.table.dispatch(commands('replaceTrip', travel(presetGenerator('forest')))).ok, false)
})

test('Личный фон остаётся в открытой вылазке после правки, сброса и загрузки, хранится один раз', async t => {
  const { game, source, catalog, status, write, act } = await setup(t)
  const art = await portrait('lev.png')
  const image = game.generators('image', { asset: art })
  const template = { ...presetGenerator('forest'), fog: false, backgrounds: [{ asset: image.id, weight: 85 }] }
  write([template], { [image.id]: image.asset, unused: await portrait('ira.png') })
  assert.deepEqual(Object.keys(catalog().assets), [image.id])
  act('excursion', travel(template))
  const first = status().excursion
  assert.equal(first.background, image.id)
  const savedTrip = game.download()
  const raw = Buffer.from(art.data, 'base64')
  const sha256 = createHash('sha256').update(raw).digest('hex')
  const path = 'assets/' + sha256 + '.png'
  assert.ok(!savedTrip.includes(art.data))
  const files = readZip(savedTrip, 'forest.npsave')
  assert.deepEqual([...files.keys()].filter(name => name.startsWith('assets/')), [path])
  assert.deepEqual(files.get(path), raw)
  assert.deepEqual(JSON.parse(files.get('index.json')).files[path], { size: raw.length, sha256 })
  assert.equal(JSON.parse(files.get('save.json')).value.generatorLibrary.assets[image.id].path, path)
  write([{ ...template, name: 'Затопленный лес', backgrounds: [] }])
  assert.deepEqual(status().excursion, first)
  game.generators('reset', catalog())
  const bytes = game.download()
  const build = buildProject(source), state = decodeSave(bytes, build)
  assert.equal(state.generatorLibrary.templates, undefined)
  assert.deepEqual(state.generatorLibrary.assets, { [image.id]: art })
  game.restore(bytes)
  assert.deepEqual(game.download(), bytes)
  assert.deepEqual(status().excursion, first)
  assert.equal(status().view.map.background, image.id)
  assert.throws(() => write([template], { [image.id]: { ...art, data: 'invalid!' } }))
  const other = await portrait('ira.png')
  assert.throws(() => write([template], { [image.id]: other }), /версия/)
  for (const patch of [
    { version: 2 }, { assets: {} }, { templates: null }, { bad: 0 },
    { assets: { [image.id]: art, unused: other } },
    { templates: [{ ...template, entityCount: -1 }] },
  ]) {
    const corrupted = { ...state, generatorLibrary: { ...state.generatorLibrary, ...patch } }
    assert.throws(() => game.restore(encodeSave(build, corrupted)))
    assert.equal(status().view.map.background, image.id)
  }
  act('returnTrip')
  assert.deepEqual(catalog().assets, {})
  assert.equal(decodeSave(game.download(), build).generatorLibrary, undefined)
})

test('Обновление правил учитывает локальные шаблоны, несовместимая сетка и старый просмотр блокируются', async t => {
  const { game, source, catalog, write } = await setup(t)
  const proposed = structuredClone(source)
  proposed.campaign.generators[0].name = 'Пещеры автора'
  const before = game.compareEdition(proposed)
  assert.ok(before.edits.names.some(s => s.includes('generators')))
  const template = { ...presetGenerator('blank'), grid: 'hex' }
  write([template])
  assert.throws(() => game.applyEdition(before.token), /изменилась/)
  const valid = game.compareEdition(proposed)
  game.applyEdition(valid.token)
  assert.deepEqual(catalog().templates, [template])
  const bytes = game.download()
  proposed.rules.grid = 'square'
  assert.throws(() => game.compareEdition(proposed), /grid/)
  assert.deepEqual(game.download(), bytes)
  game.generators('reset', catalog())
  assert.equal(catalog().templates[0].name, 'Пещеры автора')
})

test('Двое по TLS получают новый мир один раз, с актуальными правами и без библиотеки, фона и записок за туманом', async t => {
  const { game, status, write, act, commands } = await setup(t)
  const clients = [createRunnerService(), createRunnerService()]
  t.after(() => clients.forEach(client => client.close()))
  const password = randomUUID()
  const { endpoint } = await game.table.host({ host: '127.0.0.1', port: 0, password })
  const seats = await Promise.all(clients.map((client, i) => client.join({ ...endpoint, name: ['Аня', 'Миша'][i], password })))
  const sync = async () => {
    const expected = status().view
    for (const client of clients) {
      const end = Date.now() + 7000
      while (client.status().view.sessionId !== expected.sessionId || client.status().view.revision !== expected.revision) {
        if (Date.now() > end) assert.fail('Изменения не дошли игроку')
        await delay(15)
      }
    }
  }
  for (const [i, actor] of ['ira', 'lev'].entries()) act('assign', { actor, player: seats[i].me })
  const template = presetGenerator('forest')
  template.sites[0].secret = 'Под стеной тайный лаз'
  template.entities[0].secret = 'Пароль семнадцать'
  template.backgrounds.push({ asset: 'fogOnly', weight: 100 })
  write([template], { fogOnly: await portrait('lev.png') })
  const before = game.download()
  act('excursion', travel(template))
  await sync()
  await clients[0].sendChat('Держимся рядом')
  const old = commands('returnTrip')
  act('assign', { actor: 'ira', player: seats[1].me })
  const next = act('replaceTrip', travel({ ...template, grid: 'hex' }, 'hex'))
  assert.equal(game.table.dispatch(old).code, 'STALE')
  await sync()
  assert.equal(next.map.grid, 'hex')
  assert.equal(next.map.background, 'fogOnly')
  for (const [i, client] of clients.entries()) {
    const peer = client.status()
    assert.equal(peer.me, seats[i].me)
    assert.equal(peer.chat.at(-1).text, 'Держимся рядом')
    assert.equal(!!peer.view.entities.ira?.controlled, i === 1)
    assert.ok(peer.view.map.fog.rows.length)
    assert.equal(peer.view.map.background, undefined)
    assert.doesNotMatch(JSON.stringify(peer), /fogOnly|тайный лаз|Пароль семнадцать|Сторожевой огонь|generatorLibrary|\.npgen/)
    assert.equal((await client.dispatch({ kind: 'replaceTrip' })).ok, false)
  }
  act('returnTrip')
  await sync()
  assert.ok(clients[0].status().view.entities.ira.controlled)
  assert.deepEqual(game.download(), before)
})
