import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createSession } from '../packages/engine/index.js'
import { buildProject, decodeProject, decodeSave, encodeProject, encodeSave } from '../packages/project/index.js'
import { documentActions } from '../desktop/documents.js'
import { example } from '../desktop/examples.js'
import { gameController } from '../desktop/game.js'
import { pictureStream } from '../packages/runner/src/pictures.js'
import { page, home } from '../desktop/protocol.js'

const raw = () => readFile(new URL('../examples/tidegate.json', import.meta.url), 'utf8').then(JSON.parse)
const picture = (name, buffer) => ({ name, mime: 'image/png', data: buffer.toString('base64') })
const entry = { kind: 'action', actor: 'ira', action: 'Войти', args: {} }
const bridge = { kind: 'route', actor: 'ira', action: 'Идти', args: { x: 20, y: 8 } }
const back = { kind: 'action', actor: 'lev', action: 'Выйти', args: {} }

test('Подложка из файла остаётся в исходном разрешении, путь не выходит из desktop', async () => {
  const paths = ['tidegate-river.png', 'tidegate-court.jpg'].map(file =>
    fileURLToPath(new URL('../examples/art/' + file, import.meta.url)))
  let path = paths[1]
  const choices = []
  const docs = documentActions({ choose: title => { choices.push(title); return path } }, {},
    name => ({ name, portrait: true }))
  const court = await docs.pickImage('background')
  assert.equal(court.name, 'tidegate-court.jpg')
  assert.equal(court.mime, 'image/jpeg')
  assert.deepEqual(Buffer.from(court.data, 'base64'), await readFile(path))
  assert.equal(Object.keys(court).length, 3)
  assert.ok((await docs.pickImage()).portrait)
  path = paths[0]
  const river = await docs.pickImage('background')
  assert.equal(river.mime, 'image/png')
  const png = Buffer.from(river.data, 'base64')
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1672, 941])
  assert.deepEqual(choices, ['Подложка карты', 'Портрет', 'Подложка карты'])
  path = null
  assert.equal(await docs.pickImage('background'), null)
  path = fileURLToPath(new URL('../examples/tidegate.json', import.meta.url))
  await assert.rejects(() => docs.pickImage('background'), { code: 'ASSET_TYPE' })
  const doc = await example('tidegate')
  assert.deepEqual(doc.assets, { riverArt: river, courtArt: court })
  const art = await page({ url: new URL('../examples/art/tidegate-court.jpg', home).href, method: 'GET' })
  assert.notEqual(art.status, 200)
})

test('Одна цепочка сохранений на двух сетках, два хозяина, запрет переезда, печать и выход без сил', async () => {
  const source = await raw()
  const build = buildProject(source)
  let session = createSession(build, { seed: 414 }), serial = 0
  function request(user, body, ok = true) {
    const { sessionId, revision } = session.view(user)
    const cmd = { sessionId, revision, requestId: ++serial, ...body }
    const before = session.save()
    if (cmd.action) {
      const probe = session.check(user, cmd)
      assert.equal(probe.ok, ok, probe.message || body.action)
      assert.deepEqual(session.save(), before)
    }
    const result = session.dispatch(user, cmd)
    assert.equal(result.ok, ok, result.message || body.action)
    assert.equal(result.view.revision, revision + Number(ok))
    if (!ok) assert.deepEqual(session.save(), before)
    return result.view
  }
  function assign() {
    for (const [actor, player] of [['ira', 'one'], ['lev', 'two']]) request('gm', { kind: 'assign', actor, player })
  }
  const reload = () => {
    const state = decodeSave(encodeSave(build, session.save()), build)
    session = createSession(build, { state })
    assert.deepEqual(session.view('gm').pending.sort(), ['ira','lev'])
    assign()
  }
  assign()
  assert.equal(session.view('one').entities.watch, undefined)
  request('one', entry, false)
  request('one', { ...bridge, args: { x: 15, y: 6 } }, false)
  const shore = request('one', bridge)
  assert.equal(shore.entities.ira.fields.силы, 4)
  assert.match(shore.entities.ira.fields.задача, /мост/)
  request('gm', { kind: 'modeAccess', allowed: false })
  request('one', entry, false)
  request('gm', { kind: 'modeAccess', allowed: true })
  request('gm', { kind: 'pause', paused: true })
  request('gm', entry, false)
  request('gm', { kind: 'pause', paused: false })
  const court = request('one', entry)
  assert.equal(court.mode.id, 'Fight')
  assert.equal(court.map.grid, 'hex')
  assert.equal(court.map.board.id, 'court')
  assert.equal(court.turns.current, 'ira')
  assert.equal(court.entities.watch.fields.печать, 6)
  assert.deepEqual(court.entities.lev.position, { x: 3, y: 5 })
  const walk = (actor, x, y) => ({ kind: 'route', action: 'Манёвр', actor, args: { x, y } })
  const shoot = actor => ({ kind: 'action', action: 'Выстрел', actor, args: { цель: 'watch' } })
  // From even row 4, (4,3) is two hexes away although the deltas are both 1.
  request('one', { ...walk('ira', 4, 3), kind: 'action' }, false)
  request('one', walk('ira', 3, 2), false) // crate
  request('one', walk('ira', 5, 3), false) // brazier
  request('one', shoot('ira'), false)
  request('two', walk('lev', 4, 5), false)
  request('one', walk('ira', 5, 4))
  const first = request('one', shoot('ira'))
  assert.equal(first.entities.watch.fields.печать, 3)
  assert.equal(first.entities.ira.fields.силы, 0)
  reload()
  assert.equal(session.view('two').entities.watch.fields.печать, 3)
  request('one', { kind: 'endTurn', actor: 'ira' })
  request('two', walk('lev', 5, 5))
  const second = request('two', shoot('lev'))
  assert.equal(second.entities.watch, undefined)
  assert.equal(second.entities.lev.fields.силы, 0)
  assert.match(second.entities.lev.fields.задача, /снята/)
  reload()
  request('gm', { kind: 'modeAccess', allowed: false })
  request('two', back, false)
  request('gm', { kind: 'modeAccess', allowed: true })
  const home = request('two', back)
  assert.equal(home.map.board.id, 'river')
  assert.equal(home.map.grid, undefined)
  assert.equal(home.mode.id, 'Travel')
  assert.equal(home.entities.ira.fields.силы, 4)
  assert.equal(home.entities.lev.fields.силы, 4)
  request('one', entry, false)
  request('two', { ...bridge, actor: 'lev', args: { x: 30, y: 7 } })
  const finish = { ...back, action: 'Открыть' }
  request('two', finish)
  reload()
  assert.match(session.view('one').entities.ira.fields.задача, /Ворота открыты/)
  request('two', finish, false)
})

test('Полный архив → тренировка TLS. Изображения только активной карты. С туманом фон видит только ведущий', async t => {
  const game = gameController()
  t.after(() => game.close())
  const doc = await example('tidegate', picture, new URL('../web/portraits/', import.meta.url))
  const imported = decodeProject(encodeProject(doc))
  assert.equal(buildProject(imported).id, buildProject(doc).id)
  const home = await game.train(imported, { seed: 24 })
  assert.deepEqual(Object.keys(home.portraits).sort(), ['ira', 'lev', 'riverArt'])
  assert.ok(home.portraits.riverArt.endsWith(doc.assets.riverArt.data))
  assert.ok((await game.table.dispatch(bridge)).ok)
  assert.ok((await game.table.dispatch(entry)).ok)
  const court = game.table.status()
  assert.deepEqual(Object.keys(court.portraits).sort(), ['courtArt','ira','lev','panel'])
  assert.ok(court.portraits.courtArt.endsWith(doc.assets.courtArt.data))
  assert.ok(!JSON.stringify(court.view).includes('riverArt'))
  game.close()
  imported.campaign.scene.atlas.boards.court.map.fog = { radius: 5 }
  const host = game.play(imported)
  assert.equal(host.view.map.background, 'riverArt')
  assert.ok(game.table.dispatch(bridge).ok)
  assert.ok(game.table.dispatch(entry).ok)
  assert.equal(game.table.status().view.map.background, 'courtArt')
  await game.train(imported, { seed: 24 })
  assert.ok((await game.table.dispatch(bridge)).ok)
  assert.ok((await game.table.dispatch(entry)).ok)
  const fog = game.table.status()
  assert.equal(fog.view.map.background, undefined)
  assert.ok(fog.view.map.fog)
  assert.equal(fog.portraits.courtArt, undefined)
  assert.equal(fog.portraits.riverArt, undefined)
})

test('Канал окна не повторяет мегабайты при каждом шаге и сбрасывает изображения при смене видимости', () => {
  const stream = pictureStream()
  const first = { view: { sessionId: 'one' }, portraits: { floor: 'x'.repeat(4 * 1024 * 1024) } }
  assert.equal(stream.frame(first), first)
  const moved = { ...first, view: { sessionId: 'one', revision: 1 } }
  assert.deepEqual(stream.frame(moved), { view: moved.view, reuseArt: true })
  const hidden = { view: moved.view, portraits: {} }
  assert.equal(stream.frame(hidden), hidden)
  assert.equal(stream.frame(moved), moved)
  const other = { ...moved, view: { sessionId: 'two' } }
  assert.equal(stream.frame(other), other)
  stream.reset()
  assert.equal(stream.frame(other), other)
})

test('Barfight · свободное путешествие восполняет очки без доступа к атакам. Боевое перемещение оплачивается', async () => {
  const s = createSession(buildProject(await example('barfight')))
  let id = 0
  function run(cmd) {
    const { sessionId, revision } = s.view('gm')
    const result = s.dispatch('gm', { requestId: ++id, sessionId, revision, ...cmd })
    assert.ok(result.ok, result.message)
    return result.view.entities.human
  }
  const walk = x => ({ kind: 'action', actor: 'human', action: 'Move.Walk', args: { x, y: 1 } })
  assert.equal(run(walk(2)).fields.AP, 3)
  const free = run({ kind: 'mode', mode: 'Travel' })
  assert.deepEqual(free.actions.map(a => a.name), ['Move.Walk'])
  run({ kind: 'set', actor: 'human', field: 'AP', value: 0 })
  assert.equal(run(walk(1)).fields.AP, 4)
  assert.equal(run({ kind: 'mode', mode: 'Fight' }).fields.AP, 4)
  assert.equal(run(walk(2)).fields.AP, 3)
})
