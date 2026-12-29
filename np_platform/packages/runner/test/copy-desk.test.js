import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createSession } from '../../engine/index.js'
import {
  buildProject, decodeProject, decodeSave, decodeSessionPack, encodeProject, encodeSave, encodeSessionPack,
} from '../../project/index.js'
import { gameBuild } from '../qa/fixture.js'
import { copyDesk } from '../src/copy-desk.js'
import { createLobby } from '../src/lobby.js'

const chunkSize = 48 * 1024
const checksum = bytes => createHash('sha256').update(bytes).digest('hex')
const empty = { requests: [], offers: [], history: [] }
const names = { project: 'Игра.npprj', save: 'Партия.npsave', pack: 'Правки.nppack' }
const file = (kind, bytes = Buffer.from('Закрытые данные')) => ({ name: names[kind], bytes })
const gif = { name: 'Лампа.gif', mime: 'image/gif', data: 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==' }

function room(producer = ({ kind }) => file(kind)) {
  const members = [
    { id: 'gm', name: 'Организатор' }, { id: 'a', name: 'Аня' }, { id: 'b', name: 'Борис' },
  ]
  const state = { sessionId: 'session-one', hostId: 'gm', gmId: 'a', revision: 3,
    buildId: 'build-one', title: 'Вахта', version: '1.0', stamp: 'правки-7-библиотека-3' }
  const calls = []
  let notifications = 0
  const desk = copyDesk({
    people: () => members, snapshot: () => state, notify: () => notifications++,
    produce(input) {
      calls.push(structuredClone(input))
      return producer(input, state)
    },
  })
  const owner = (op, data) => desk.command(state.hostId, op, data)
  const preview = (to, kind, extra) => owner('preview', { to, kind, ...extra })
  const grant = (to, kind, persistent = false, extra) =>
    owner('grant', { id: preview(to, kind, extra).id, persistent })
  return { ...desk, members, state, calls, owner, preview, grant, get notifications() { return notifications } }
}

function receive(table, userId, offer) {
  const start = table.command(userId, 'begin', offer)
  assert.deepEqual(Object.keys(start).sort(), ['checksum', 'name', 'size', 'token'])
  const parts = []
  for (let offset = 0; offset < start.size; offset += chunkSize) {
    const part = table.command(userId, 'chunk', { token: start.token, offset })
    assert.deepEqual(Object.keys(part).sort(), ['data', 'done'])
    assert.ok(Buffer.isBuffer(part.data))
    const bytes = part.data
    assert.equal(bytes.length, Math.min(start.size - offset, chunkSize))
    assert.equal(part.done, offset + bytes.length === start.size)
    parts.push(bytes)
  }
  const bytes = Buffer.concat(parts)
  assert.equal(checksum(bytes), start.checksum)
  return bytes
}

test('PK-21 · переданы точная сборка и сейв до второго шага. Получатель продолжает игру с первого шага', () => {
  const { script, scene, ui } = gameBuild()
  const source = { format: 1, id: 'watch', name: script.name, version: script.version,
    rules: script, campaign: { scene, ui }, assets: { lamp: gif, private: { ...gif, name: 'Линза.gif' } } }
  const build = buildProject(source), game = createSession(build, { seed: 7 })
  function walk(session, x) {
    const { sessionId, revision } = session.view('gm')
    const step = session.dispatch('gm', { sessionId, revision, requestId: revision + 1,
      kind: 'action', actor: 'ира', action: 'Шаг', args: { x, y: 1 } })
    assert.ok(step.ok, step.message)
    return step.view
  }
  const view = walk(game, 1)
  const project = encodeProject(source), save = encodeSave(build, game.save())
  const table = room(({ kind }) => file(kind, kind === 'project' ? project : encodeSave(build, game.save())))
  Object.assign(table.state, { sessionId: view.sessionId, revision: view.revision,
    title: build.name, version: build.version, buildId: build.id })
  const { id } = table.command('b', 'request', { kind: 'save' })
  const preview = table.preview('b', 'save', { requestId: id })
  assert.equal(preview.size, save.length)
  assert.equal(preview.buildId, build.id)
  assert.equal(preview.toName, 'Борис')
  assert.equal(preview.revision, 1)
  assert.equal(preview.version, source.version)
  assert.match(preview.warning, /скрытые.*встроенный Session Pack.*сборка/)
  assert.throws(() => table.command('b', 'begin', { id: preview.id }))
  const saving = table.owner('grant', { id: preview.id })
  const edition = table.grant('b', 'project')
  assert.deepEqual(table.status('gm').requests, [])
  assert.equal(table.status('b').offers[0].persistent, false)
  assert.deepEqual(table.status('a'), empty)
  table.state.revision = walk(game, 2).revision
  table.state.stamp = 'новая редакция правок'
  const sentProject = receive(table, 'b', edition), sentSave = receive(table, 'b', saving)
  assert.deepEqual(sentProject, project)
  assert.deepEqual(sentSave, save)
  assert.deepEqual(table.calls, [{ kind: 'save' }, { kind: 'project' }])
  const restored = buildProject(decodeProject(sentProject, names.project))
  const session = createSession(restored, { state: decodeSave(sentSave, restored) })
  assert.equal(session.view('gm').revision, 1)
  assert.deepEqual(walk(session, 2).entities, game.view('gm').entities)
  assert.throws(() => decodeSave(sentSave, buildProject({ ...source, version: '1.0.1' })), { code: 'BUILD_MISMATCH' })
  assert.throws(() => table.command('b', 'begin', saving))
  assert.deepEqual(table.status('b'), empty)
})

test('PK-20 · запрос конкретной правки доступен ГМу, подтверждение только владельцу. Статус выдаётся по месту', () => {
  const selection = ['скрытый-ключ'], labels = ['Вход в тайник']
  const table = room(input => ({ ...file(input.kind, Buffer.from(JSON.stringify(input.keys))), items: labels }))
  table.state.hostId = table.members[0].id = 'owner-after-handoff'
  const request = { kind: 'pack', keys: selection }
  for (const id of ['gm', 'b', table.state.hostId])
    assert.throws(() => table.command(id, 'request', request), { code: 'FORBIDDEN' })
  const { id } = table.command('a', 'request', request)
  selection[0] = 'подмена'
  const owner = table.status(table.state.hostId)
  assert.equal(owner.requests[0].from, 'a')
  assert.equal(owner.requests[0].fromName, 'Аня')
  assert.deepEqual(owner.requests[0].keys, ['скрытый-ключ'])
  owner.requests[0].keys.length = 0
  owner.history[0].to = 'b'
  assert.equal(table.status('a').requests[0].keys, undefined)
  assert.deepEqual(table.status('b'), empty)
  for (const data of [{ to: 'b', kind: 'pack' }, { to: 'a', kind: 'save' },
    { to: 'a', kind: 'pack', keys: ['не выбран'] }])
    assert.throws(() => table.owner('preview', { ...data, requestId: id }))
  assert.deepEqual(table.calls, [])
  const preview = table.preview('a', 'pack', { requestId: id })
  assert.deepEqual(preview.items, labels)
  assert.equal(preview.bytes, undefined)
  assert.equal(preview.requestId, id)
  preview.keys.push('другой')
  preview.items.length = labels.length = 0
  for (const op of ['preview', 'grant', 'revoke'])
    assert.throws(() => table.command('a', op, { id: preview.id }), { code: 'FORBIDDEN' })
  const offer = table.owner('grant', { id: preview.id })
  assert.throws(() => table.owner('grant', { id: preview.id }))
  const granted = table.status(table.state.hostId)
  assert.deepEqual(granted.offers[0].items, ['Вход в тайник'])
  assert.deepEqual(granted.offers[0].keys, ['скрытый-ключ'])
  assert.equal(granted.history.at(-1).to, 'a')
  const guest = table.status('a')
  assert.deepEqual(guest.history, [])
  assert.equal(guest.offers[0].id, offer.id)
  assert.doesNotMatch(JSON.stringify(guest), /скрытый-ключ|Вход в тайник|build-one|правки-7|session-one/)
  assert.deepEqual(table.status('gm'), empty)
  assert.deepEqual(table.status('b'), empty)
  for (const user of ['b', table.state.hostId]) assert.throws(() => table.command(user, 'begin', offer))
  for (const kind of ['project', 'save']) assert.throws(() => table.command('a', 'begin', { ...offer, kind }))
  assert.deepEqual(JSON.parse(receive(table, 'a', offer)), ['скрытый-ключ'])
  assert.throws(() => table.command('a', 'begin', offer))
  assert.deepEqual(table.calls, [{ kind: 'pack', keys: ['скрытый-ключ'] }])
})

test('PK-20 · обычный игрок запрашивает пакет. Владелец выбирает один образец с портретом, без другого образца', () => {
  const sample = { type: 'Техник', fields: { лимит: 8 } }
  const edits = new Map([
    ['public', { label: 'Сторож', template: sample, asset: 'lamp' }],
    ['private', { label: 'Тайник', template: { type: 'Щит' }, asset: 'private' }],
  ])
  const table = room(({ kind, keys }) => {
    const pack = { format: 2, id: 'samples', version: '1', entities: {}, ui: { entities: {} }, assets: {} }
    const items = []
    for (const key of keys) {
      const { label, template, asset } = edits.get(key)
      items.push(label)
      pack.entities[key] = template
      pack.ui.entities[key] = { label, portrait: asset }
      pack.assets[asset] = gif
    }
    return { ...file(kind, encodeSessionPack(pack)), items }
  })
  const { id: requestId } = table.command('b', 'request', { kind: 'pack' })
  const preview = table.preview('b', 'pack', { requestId, keys: ['public'] })
  assert.deepEqual(preview.items, ['Сторож'])
  const offer = table.owner('grant', { id: preview.id })
  assert.doesNotMatch(JSON.stringify(table.status('b')), /Сторож|Тайник|private|lamp|R0lG/)
  const pack = decodeSessionPack(receive(table, 'b', offer))
  assert.deepEqual(pack, { format: 2, id: 'samples', version: '1', entities: { public: sample },
    ui: { entities: { public: { label: 'Сторож', portrait: 'lamp' } } }, assets: { lamp: gif } })
})

test('Отказ в запросе удаляет все его предпросмотры. Участник может отказаться только от своего предложения', () => {
  const table = room()
  const req = table.command('b', 'request', { kind: 'save' })
  assert.throws(() => table.command('b', 'request', { kind: 'save' }))
  const previews = [1, 2].map(() => table.preview('b', 'save', { requestId: req.id }))
  assert.throws(() => table.command('b', 'decline', req))
  assert.throws(() => table.command('a', 'decline', req))
  table.owner('decline', req)
  for (const { id } of previews) assert.throws(() => table.owner('grant', { id }), { code: 'STALE' })
  assert.deepEqual(table.status('b'), empty)
  const offer = table.grant('b', 'save', true)
  assert.throws(() => table.command('a', 'decline', offer))
  table.command('b', 'decline', offer)
  assert.throws(() => table.command('b', 'begin', offer))
  assert.deepEqual(table.status('gm').history.map(e => [e.result, e.by, e.to]), [
    ['declined', 'b', 'b'], ['granted', 'gm', 'b'], ['declined', 'gm', 'b'], ['requested', 'b', 'b'],
  ])
})

test('Подтверждение устаревает при изменении мира, правок, версии, прав или получателя', () => {
  for (const field of ['revision', 'stamp', 'version', 'title', 'buildId', 'sessionId', 'gmId', 'hostId', 'name']) {
    const table = room()
    const { id } = table.preview('b', 'project')
    if (field === 'name') table.members.at(-1).name = 'Новая личность'
    else if (field === 'hostId') table.members[0].id = table.state.hostId = 'new-owner'
    else if (field === 'gmId') table.state.gmId = 'gm'
    else if (field === 'revision') table.state.revision++
    else table.state[field] += '-2'
    assert.throws(() => table.owner('grant', { id }), { code: 'STALE' }, field)
    assert.deepEqual(table.status('b'), empty)
  }
})

test('Двоичные фрагменты без повтора, другой участник с известным токеном не меняет ход передачи', () => {
  const source = Buffer.alloc(chunkSize * 2 + 1)
  for (let i = 0; i < source.length; i++) source[i] = i % 256
  const expected = Buffer.from(source)
  const table = room(() => file('project', source))
  const offer = table.grant('b', 'project')
  source.fill(0)
  const { token, size, checksum: hash } = table.command('b', 'begin', offer)
  assert.equal(hash, checksum(expected))
  assert.equal(size, expected.length)
  assert.equal(table.status('gm').offers[0].active, true)
  assert.equal(table.notifications, 2)
  for (const id of ['gm', 'a', 'b']) {
    const status = JSON.stringify(table.status(id))
    assert.ok(!status.includes(token) && !status.includes(hash) && !status.includes('bytes'))
  }
  assert.throws(() => table.command('b', 'begin', offer), { code: 'BUSY' })
  for (const id of ['a', 'gm', 'чужой']) {
    assert.throws(() => table.command(id, 'cancel', { token }))
    assert.throws(() => table.command(id, 'chunk', { token, offset: 0 }))
  }
  const next = offset => table.command('b', 'chunk', { token, offset })
  for (const offset of [-1, 2.5, '0', null, undefined, chunkSize]) assert.throws(() => next(offset), { code: 'ORDER' })
  const a = next(0)
  assert.throws(() => next(0), { code: 'ORDER' })
  table.state.revision++
  const b = next(chunkSize)
  assert.equal(table.notifications, 2)
  const c = next(2 * chunkSize)
  assert.deepEqual([a.done, b.done, c.done], [false, false, true])
  assert.deepEqual(Buffer.concat([a, b, c].map(p => p.data)), expected)
  assert.equal(table.notifications, 3)
  assert.throws(() => next(2 * chunkSize))
  assert.throws(() => table.command('b', 'begin', offer))
  assert.equal(table.status('gm').history[0].result, 'sent')
})

test('PK-22 · отзыв, переподключение и смена роли останавливают уже начатую передачу', () => {
  for (const action of ['revoke', 'disconnect', 'offline', 'sessionId', 'buildId', 'gmId', 'clear', 'dispose']) {
    const table = room(() => file('save', Buffer.alloc(chunkSize + 1)))
    const offer = table.grant('b', 'save', true)
    const { token } = table.command('b', 'begin', offer)
    assert.equal(table.command('b', 'chunk', { token, offset: 0 }).done, false)
    const { id } = table.preview('b', 'save')
    if (action === 'revoke') table.owner('revoke', offer)
    else if (action === 'disconnect') table.disconnect('b')
    else if (action === 'offline') {
      const peer = table.members.pop()
      assert.deepEqual(table.status('b'), empty)
      table.members.push({ ...peer }) // Тот же билет, ID и имя.
    } else if (action === 'clear') table.clear()
    else if (action === 'dispose') table.dispose()
    else table.state[action] = action === 'gmId' ? 'gm' : 'другой'
    assert.throws(() => table.command('b', 'chunk', { token, offset: chunkSize }), action)
    assert.throws(() => table.command('b', 'begin', offer), action)
    assert.deepEqual(table.status('b'), empty)
    if (action !== 'revoke') assert.throws(() => table.owner('grant', { id }), action)
    if (action === 'revoke') assert.equal(table.status('gm').history[0].result, 'revoked')
    if (action === 'disconnect') assert.equal(table.status('gm').history[0].result, 'disconnected')
    if (action === 'dispose') {
      assert.deepEqual(table.status('gm'), empty)
      assert.throws(() => table.preview('b', 'save'))
      table.dispose()
    }
  }
})

test('Отключение одного игрока снимает его заявки и права, второй получает свой файл', () => {
  const table = room()
  table.command('b', 'request', { kind: 'save' })
  table.grant('b', 'project', true)
  const keep = table.grant('a', 'project')
  table.disconnect('b')
  assert.deepEqual(table.status('b'), empty)
  assert.equal(table.status('gm').offers.length, 1)
  assert.deepEqual(receive(table, 'a', keep), file('project').bytes)
  const fresh = table.grant('b', 'project')
  assert.deepEqual(receive(table, 'b', fresh), file('project').bytes)
})

test('Лобби Runner · после передачи роли разрешения выдаёт владелец со своим новым ID места', () => {
  const peer = { id: 'guest', name: 'Связист', wire: { canLead: true, socket: { writable: true } } }
  const lobby = createLobby('Организатор', new Map([[peer.id, peer]]))
  const session = createSession(gameBuild(), { seed: 8 })
  const desk = copyDesk({
    people: () => lobby.members().filter(m => m.online),
    snapshot() {
      const { sessionId, revision } = session.view('gm')
      return { sessionId, revision, ...lobby.ids(), buildId: 'fixture.1', title: 'Вахта', version: '1', stamp: '' }
    },
    produce: ({ kind }) => file(kind),
  })
  const request = { kind: 'pack', keys: ['баланс'] }
  const preview = { ...request, to: peer.id }
  const { id } = desk.command('gm', 'preview', preview)
  const offer = desk.command('gm', 'grant', { id, persistent: true })
  const { token } = desk.command(peer.id, 'begin', offer)
  assert.throws(() => desk.command(peer.id, 'request', request), { code: 'FORBIDDEN' })
  lobby.reset(peer)
  session.resume()
  assert.notEqual(lobby.owner.id, 'gm')
  assert.equal(lobby.user(peer), 'gm')
  assert.throws(() => desk.command(peer.id, 'chunk', { token, offset: 0 }))
  assert.throws(() => desk.command('gm', 'preview', preview), { code: 'FORBIDDEN' })
  assert.throws(() => desk.command(peer.id, 'preview', preview), { code: 'FORBIDDEN' })
  const { id: requestId } = desk.command(peer.id, 'request', request)
  const approved = desk.command(lobby.owner.id, 'preview', { ...preview, requestId })
  const renewed = desk.command(lobby.owner.id, 'grant', { id: approved.id, persistent: true })
  assert.deepEqual(receive(desk, peer.id, renewed), file('pack').bytes)
  lobby.reset(lobby.owner)
  session.resume()
  assert.throws(() => desk.command(peer.id, 'begin', renewed))
  assert.throws(() => desk.command(peer.id, 'request', request), { code: 'FORBIDDEN' })
  assert.deepEqual(desk.status(peer.id), empty)
  assert.equal(desk.status(lobby.owner.id).history[0].result, 'cleared')
})

test('Постоянный пакет меняется только по выбранным ключам. Пропавшую правку нельзя заменить остатком или всем списком', () => {
  const edits = new Map([['баланс', 5], ['генератор', 12]])
  const table = room(({ kind, keys }) => {
    const selected = (keys ?? [...edits.keys()]).filter(k => edits.has(k))
    return { ...file(kind, Buffer.from(JSON.stringify(selected.map(k => [k, edits.get(k)])))), items: selected }
  })
  const all = table.preview('b', 'pack')
  assert.throws(() => table.owner('grant', { id: all.id, persistent: true }), { code: 'INVALID' })
  const keys = ['баланс']
  const offer = table.grant('b', 'pack', true, { keys })
  keys.push('генератор')
  table.status('gm').offers[0].keys.push('генератор')
  const read = () => JSON.parse(receive(table, 'b', offer))
  assert.deepEqual(read(), [['баланс', 5]])
  edits.set('баланс', 7)
  edits.set('тайник', 13)
  table.state.stamp += '-1'
  assert.deepEqual(read(), [['баланс', 7]])
  assert.deepEqual(table.calls.at(-1), { kind: 'pack', keys: ['баланс'] })
  edits.delete('баланс')
  table.state.stamp += '-2'
  assert.throws(read, { code: 'FAILED' })
  assert.equal(table.status('gm').history[0].result, 'failed')
  assert.equal(table.status('b').offers[0].active, false)
  assert.equal(table.calls.length, 4)
  assert.deepEqual(table.calls.at(-1), { kind: 'pack', keys: ['баланс'] })
  table.owner('revoke', offer)
  assert.throws(read)
})

test('Постоянное разрешение даёт свежий сейв по запросу, начатый поток и проект фиксированы', () => {
  const table = room(({ kind }, state) => file(kind, Buffer.alloc(chunkSize * 2, state.revision)))
  const save = table.grant('b', 'save', true), project = table.grant('b', 'project', true)
  const { token } = table.command('b', 'begin', save)
  const first = table.command('b', 'chunk', { token, offset: 0 })
  assert.throws(() => table.command('b', 'begin', project), { code: 'BUSY' })
  table.state.revision++
  table.state.stamp += '-1'
  const second = table.command('b', 'chunk', { token, offset: chunkSize })
  assert.deepEqual(first.data, Buffer.alloc(chunkSize, 3))
  assert.deepEqual(second.data, Buffer.alloc(chunkSize, 3))
  assert.equal(second.done, true)
  assert.throws(() => table.command('b', 'chunk', { token, offset: 0 }))
  assert.deepEqual(receive(table, 'b', save), Buffer.alloc(chunkSize * 2, 4))
  assert.deepEqual(receive(table, 'b', project), Buffer.alloc(chunkSize * 2, 3))
  assert.equal(table.calls.length, 3)
  assert.deepEqual(table.status('b').offers.map(o => o.revision), [4, 3])
  table.state.buildId += '-другая'
  for (const offer of [project, save]) assert.throws(() => table.command('b', 'begin', offer))
})

test('Отмена аннулирует токен и разовое разрешение. Постоянную выдачу можно начать заново', () => {
  const table = room()
  for (const persistent of [false, true]) {
    const offer = table.grant('b', 'project', persistent)
    const { token } = table.command('b', 'begin', offer)
    table.command('b', 'cancel', { token })
    assert.throws(() => table.command('b', 'chunk', { token, offset: 0 }))
    assert.equal(table.status('gm').history[0].result, 'cancelled')
    if (persistent) assert.deepEqual(receive(table, 'b', offer), file('project').bytes)
    else assert.throws(() => table.command('b', 'begin', offer))
  }
})

test('Команды с подменой роли, произвольными полями, некорректными ключами и неверным типом разрешения отклоняются', () => {
  const table = room()
  for (const arg of [null, [], undefined, 'save', {}, { kind: 'constructor' }, { kind: '__proto__' },
    { kind: 'save', role: 'gm' }, { kind: 'save', from: 'b' }, { kind: 'pack', to: 'b' },
    { kind: 'save', keys: ['a'] }, { kind: 'save', persistent: true }, Object.create({ kind: 'save' })])
    assert.throws(() => table.command('a', 'request', arg))
  for (const keys of [null, 'a', {}, [''], [], [1], ['a', 'a'], ['\0'], ['a'.repeat(1025)],
    [undefined], Array(2), Array.from({ length: 513 }, (_, i) => String(i))]) {
    assert.throws(() => table.preview('b', 'pack', { keys }))
    assert.throws(() => table.command('a', 'request', { kind: 'pack', keys }))
  }
  assert.throws(() => table.preview('gm', 'save'))
  assert.throws(() => table.preview('ушёл', 'save'))
  assert.throws(() => table.command('b', 'download', { kind: 'save' }))
  assert.equal(table.calls.length, 0)
  assert.equal(table.notifications, 0)
  const { id } = table.preview('b', 'save')
  for (const extra of [{ persistent: 'true' }, { persistent: 1 }, { persistent: null },
    { to: 'a' }, { kind: 'project' }, { keys: [] }, { size: 0 }]) {
    assert.throws(() => table.owner('grant', { id, ...extra }), { code: 'INVALID' })
  }
  assert.deepEqual(table.status('b'), empty)
  assert.deepEqual(receive(table, 'b', table.owner('grant', { id })), file('save').bytes)
})

test('Ошибки упаковщика и некорректные имена не выдают путь, секрет или неисправный файл', () => {
  const secret = 'C:\\private\\secret.npprj'
  const bad = [
    () => { throw Error(secret) }, () => ({ get name() { throw Error(secret) } }),
    () => null, () => file('project', 'данные'),
    () => file('project', Buffer.alloc(0)), () => ({ ...file('project'), items: ['\0'] }),
    ...[secret, '../secret.npprj', 'a:b.npprj', 'CON.npprj', 'x?.npprj', 'x.npprj.exe', 'x.npsave',
      'x\n.npprj', 'текст\u202e.npprj', '.npprj', null].map(name => () => ({ name, bytes: Buffer.of(1) })),
  ]
  for (const producer of bad) {
    const table = room(producer)
    assert.throws(() => table.preview('a', 'project'), e =>
      e.code === 'FAILED' && !/private|secret/.test(e.message) && !e.stack && !e.cause)
    assert.deepEqual(table.status('a'), empty)
    assert.doesNotMatch(JSON.stringify(table.status('gm')), /private|secret/)
  }
  const table = room(() => file('save', Buffer.alloc(48 * 1024 * 1024 + 1)))
  assert.throws(() => table.preview('b', 'save'), { code: 'LIMIT' })
})

test('Сброс или изменение снимка в процессе упаковки не возвращает устаревшие права', () => {
  for (const event of ['clear', 'disconnect', 'revision', 'stamp']) {
    const table = room(({ kind }) => {
      if (event === 'clear') table.clear()
      if (event === 'disconnect') table.disconnect('b')
      if (event === 'revision') table.state.revision++
      if (event === 'stamp') table.state.stamp += '-1'
      return file(kind)
    })
    assert.throws(() => table.preview('b', 'save'), { code: 'STALE' })
    assert.deepEqual(table.status('b'), empty)
  }
})

test('При недостоверном составе или недоступном снимке передача прекращается без раскрытия причины сбоя', () => {
  for (const error of ['дубликат', 'ушёл ГМ', 'нет ревизии', 'недоступно']) {
    const table = room()
    const offer = table.grant('b', 'save', true)
    const { token } = table.command('b', 'begin', offer)
    const previous = structuredClone(table.members)
    if (error === 'дубликат') table.members.push({ id: 'b', name: 'Ещё один' })
    if (error === 'ушёл ГМ') table.members.splice(1, 1)
    if (error === 'нет ревизии') delete table.state.revision
    if (error === 'недоступно') Object.defineProperty(table.state, 'revision', {
      get() { throw Error('C:\\private\\session') }, configurable: true,
    })
    assert.throws(() => table.command('b', 'chunk', { token, offset: 0 }),
      e => e.code === 'UNAVAILABLE' && !e.message.includes('private'))
    assert.deepEqual(table.status('gm'), empty)
    table.members.splice(0, table.members.length, ...previous)
    delete table.state.revision
    table.state.revision = 3
    assert.throws(() => table.command('b', 'begin', offer))
    assert.equal(table.status('gm').history[0].result, 'cleared')
  }
  const table = room()
  assert.throws(() => table.command('a', 'request', { get kind() { throw Error('C:\\private\\config') } }),
    e => e.code === 'FAILED' && !e.message.includes('private'))
})

test('Лимиты предпросмотров, истории и одновременных выдач. Старый предпросмотр не вытесняет выданную копию', () => {
  const table = room()
  const granted = table.grant('b', 'project')
  const old = table.preview('a', 'save')
  for (let i = 0; i < 4; i++) table.preview('a', 'save')
  assert.throws(() => table.owner('grant', { id: old.id }), { code: 'STALE' })
  assert.deepEqual(receive(table, 'b', granted), file('project').bytes)
  const sessions = []
  for (let i = 0; i < 9; i++) {
    const id = 'p' + i
    table.members.push({ id, name: 'Участник ' + i })
    const offer = table.grant(id, 'save')
    if (i < 8) sessions.push([id, table.command(id, 'begin', offer).token])
    else {
      assert.throws(() => table.command(id, 'begin', offer), { code: 'LIMIT' })
      const [first, token] = sessions.shift()
      table.command(first, 'cancel', { token })
      assert.deepEqual(receive(table, id, offer), file('save').bytes)
    }
  }
  table.clear()
  for (let i = 0; i < 60; i++) table.owner('decline', table.command('b', 'request', { kind: 'save' }))
  assert.equal(table.status('gm').history.length, 100)
  assert.deepEqual(table.status('b'), empty)
  for (let i = 0; i < 72; i++) table.grant('b', 'project')
  assert.throws(() => table.grant('b', 'project'), { code: 'LIMIT' })
  table.owner('revoke', { id: table.status('gm').offers[0].id })
  assert.deepEqual(receive(table, 'a', table.grant('a', 'project')), file('project').bytes)
})
