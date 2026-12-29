// Два сервера Runner Web и одна комната TLS. Отправитель workshop.apply
// и владелец, на диск которого должна попасть копия, живут в разных вкладках.
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { openRules } from '../desktop/open-rules.js'
import { presetGenerator } from '../packages/engine/wilderness.js'
import { buildProject, decodeProject, decodeSave, encodeProject } from '../packages/project/index.js'
import { autosaves, defaults } from '../web/autosave.js'
import { backupStore } from '../web/backup-store.js'
import { decodeMedia, encodeMedia, mediaType, mediaVersion, sha256 } from '../web/media.js'
import { serveRunner } from '../web/server.js'
import { room, roomPort, tab } from './web-client.js'

const disabled = { ...defaults, travelSeconds: 0 }
const enabled = { ...defaults, travelSeconds: 10 }
const fighter = { kind: 'create', source: 'template:fighter', label: 'Дозорная',
  participant: true, position: { x: 1, y: 2 } }
const capture = id => ({ kind: 'capture', id, label: 'Старший дозор' })

async function until(read, reason) {
  const end = Date.now() + 4000
  do {
    const result = await read()
    if (result) return result
    await pause(20)
  } while (Date.now() < end)
  assert.fail(reason)
}

async function seat(app, options) {
  const client = tab(app, options)
  const { token } = await client.start()
  // Эти две операции требуют номера документа и версии медиатранспорта.
  async function post(op, payload, generator = false) {
    const path = generator ? 'generators' : 'exchange'
    const body = generator ? await encodeMedia(path, { op, payload }) :
      JSON.stringify({ op: 'workshop.' + op, payload, sessionId: client.view.sessionId })
    const headers = { origin: new URL(app.url).origin, 'x-np-client': 'runner-v1',
      'x-np-session': token, 'x-np-before': client.last.marker, 'x-np-page': String(client.page),
      'x-np-media': mediaVersion, 'content-type': generator ? mediaType : 'application/json' }
    if (generator) headers['x-np-sha256'] = await sha256(body)
    const response = await fetch(app.url + 'api/' + path, { method: 'POST', headers, body,
      signal: AbortSignal.timeout(10000) })
    if (!response.ok) assert.fail(op + ' · ' + (await response.json()).error)
    if (!generator) return (await response.json()).result
    const bytes = Buffer.from(await response.arrayBuffer())
    assert.equal(response.headers.get('x-np-sha256'), await sha256(bytes))
    return (await decodeMedia('result', bytes)).result
  }
  return Object.assign(client, {
    catalog: () => post('list', {}),
    generators: (op, payload) => post(op, payload, true),
    async preview(edit) {
      const { stamp } = await client.catalog()
      return post('preview', { stamp, edit })
    },
    async apply(plan) {
      const { sessionId, revision } = client.view
      const result = await post('apply', { token: plan.token })
      assert.ok(result.ok)
      assert.notEqual(result.sessionId, sessionId)
      await client.poll(s => s.view?.sessionId === result.sessionId)
      assert.equal(client.view.revision, revision)
    },
    async play(cmd) {
      const { result } = await client.dispatch(cmd, randomUUID())
      assert.ok(result.ok && !result.duplicate, result.message || cmd.kind)
    },
    poll(predicate) {
      return until(async () => {
        const { status } = await client.send('status')
        return predicate(status) && status
      }, 'Вкладка не получила ожидаемое состояние комнаты')
    },
  })
}

async function setup(t) {
  const parent = await realpath(new URL('../', import.meta.url))
  const root = await mkdtemp(join(parent, '.np-workshop-autosave-'))
  const folder = join(root, 'autosaves')
  const servers = []
  t.after(async () => {
    try {
      for (const app of servers.reverse()) await app.close()
    } finally {
      assert.equal(await realpath(root), root)
      assert.equal(dirname(root), parent)
      assert.match(basename(root), /^\.np-workshop-autosave-[a-zA-Z0-9]+$/)
      await rm(root, { recursive: true, force: true, maxRetries: 3 })
    }
  })
  const port = await roomPort()
  async function start(host) {
    const app = await serveRunner({ port: 0, desktopPort: port, returnWindowMs: 100,
      ...(host && { storageRoot: root, backups: autosaves({
        store: backupStore(folder), secondMs: 20, options: disabled,
      }) }) })
    servers.push(app)
    return app
  }
  const app = await start(true), remote = await start(false)
  const owner = await seat(app, { owner: true })
  const project = encodeProject(openRules({ width: 8, height: 6 }))
  const basis = buildProject(decodeProject(project, 'Стол.npprj'))
  // Открытие файла само по себе не запускает таймер создания пустого стола.
  await owner.send('npprj', project)
  assert.equal(owner.view.turns.mode, 'free')
  const opts = { ...room, port, password: randomUUID() }
  await owner.send('host', opts)
  const guest = await seat(remote, { joinPort: port })
  await guest.send('join', { ...opts, name: 'Алёна' })
  const guestId = guest.last.status.me
  await owner.send('status')
  const sync = () => owner.poll(s => s.view?.sessionId === guest.view.sessionId &&
    s.view.revision === guest.view.revision)
  async function delegate() {
    await owner.play({ kind: 'delegate', player: guestId })
    await guest.poll(s => s.view?.role === 'gm' && s.view.sessionId === owner.view.sessionId)
    assert.equal(owner.view.role, 'player')
    assert.equal(owner.last.status.gmId, guestId)
    assert.equal(owner.last.status.extras?.workshop, undefined)
    await guest.list(403)
  }
  async function edit(change) {
    const plan = await guest.preview(change)
    await guest.apply(plan)
    await sync()
    assert.equal(owner.view.role, 'player')
    assert.equal(guest.view.role, 'gm')
    return plan.id
  }
  const store = backupStore(folder)
  return { app, remote, root, owner, guest, project, basis, store, sync, delegate, edit,
    restart: async () => seat(await start(true), { owner: true }) }
}

// Разные редакции мастерской могут иметь одинаковую ревизию мира.
// Нужна копия именно после apply, а не предыдущая с тем же номером.
async function travel({ owner, project, store }, save, message) {
  const seen = new Set()
  return until(async () => {
    const { items } = await owner.list()
    for (const item of items) {
      if (seen.has(item.id) || item.reason !== 'travel') continue
      seen.add(item.id)
      const pair = await store.read(item.id)
      if (!pair.save.equals(save)) continue
      assert.equal(item.room, true)
      assert.equal(item.revision, owner.view.revision)
      assert.deepEqual(pair.project, project)
      return item
    }
  }, message)
}

test('Web · мастерская в free создаёт копию и при локальном, и при удалённом применении без следующего хода', async t => {
  const env = await setup(t)
  const { owner, guest, delegate, edit } = env
  await owner.policy(enabled)
  const plan = await owner.preview(fighter)
  await owner.apply(plan)
  await guest.poll(s => s.view?.sessionId === owner.view.sessionId)
  const local = await owner.send('save')
  const first = decodeSave(local, env.basis)
  assert.equal(first.workshop.layer.objects[0].id, plan.id)
  assert.deepEqual(first.workshop.layer.templates, [])
  await travel(env, local, 'Нет копии после локального создания бойца')
  await delegate()
  await edit(capture(plan.id))
  assert.equal(owner.view.revision, first.revision)
  const remote = await owner.send('save')
  const second = decodeSave(remote, env.basis)
  assert.notEqual(second.workshop.buildId, first.workshop.buildId)
  assert.equal(second.workshop.layer.templates[0].label, capture(plan.id).label)
  assert.deepEqual(second.world, first.world)
  await travel(env, remote, 'Нет копии после сохранения шаблона через удалённый workshop.apply без нового хода')
})

test('Web · возврат поля заготовки к исходному значению сохраняется даже при той же сборке и ревизии', async t => {
  const env = await setup(t)
  const { owner, guest, delegate, edit, sync } = env
  const blank = { source: null, label: 'Расписка', custom: [{ name: 'долг', type: 'Number', value: 0 }] }
  await delegate()
  const id = await edit({ kind: 'create', ...blank })
  await guest.play({ kind: 'set', actor: id, field: 'долг', value: 7 })
  await sync()
  await owner.policy(enabled)
  const first = await owner.send('save')
  const former = await travel(env, first, 'Нет копии после изменения долга')
  assert.equal(guest.view.entities[id].fields.долг, 7)

  await edit({ kind: 'convert', id, ...blank })
  assert.equal(guest.view.entities[id].fields.долг, 0)
  const second = await owner.send('save')
  const before = decodeSave(first, env.basis)
  const after = decodeSave(second, env.basis)
  assert.equal(after.workshop.buildId, before.workshop.buildId)
  assert.equal(after.revision, before.revision)
  assert.deepEqual(after.journal, before.journal)
  const newest = await travel(env, second, 'Нет копии после сброса долга удалённым ведущим')
  assert.notEqual(newest.id, former.id)
})

test('Web · мастерская удалённого ГМа сохраняет ожидающую копию free с последней правкой', async t => {
  const env = await setup(t)
  const { owner, guest, delegate, sync } = env
  await delegate()
  await guest.play({ kind: 'time', amount: 3 })
  await sync()
  const plan = await guest.preview(fighter)
  // Устанавливаем интервал только после подготовки правки. Никаких
  // изменений мира или повторной настройки таймера после подтверждения.
  assert.deepEqual((await owner.policy(enabled)).items, [])
  await guest.apply(plan)
  await sync()
  const save = await owner.send('save')
  const state = decodeSave(save, env.basis)
  assert.equal(state.time, 3)
  assert.equal(state.workshop.layer.objects[0].id, plan.id)
  await travel(env, save, 'Потеряна ожидающая копия free после удалённого workshop.apply')
})

test('Web · после следующей команды и выхода гостя ГМа владелец получает роль и копию с правкой', async t => {
  const env = await setup(t)
  const { owner, guest, delegate, edit, sync } = env
  await delegate()
  const hero = await edit(fighter)
  await edit(capture(hero))
  await guest.play({ kind: 'time', amount: 1 })
  await sync()
  const save = await owner.send('save')
  await owner.policy(enabled)
  await guest.detach()
  await owner.poll(s => s.view?.role === 'gm' && s.gmId === s.hostId)
  assert.deepEqual(await owner.send('save'), save)
  assert.equal(owner.view.entities[hero].label, fighter.label)
  await travel(env, save, 'Нет копии после следующей команды и возврата роли владельцу')
})

test('Web · архивы мастерской восстанавливаются после отключения владельца и из выбранной пары файлов', async t => {
  const env = await setup(t)
  const { owner, guest, root, basis, project, store, delegate, edit, sync } = env
  // Реальный фон библиотеки заставляет NP Project создать ZIP .npsave с
  // отдельным PNG. Шаблон из мастерской хранится в другом разделе снимка.
  const png = await readFile(new URL('../web/portraits/goblin.png', import.meta.url))
  const image = { name: 'Страж.png', mime: 'image/png', data: png.toString('base64') }
  const generator = { ...presetGenerator('ruins'), backgrounds: [{ asset: 'guard', weight: 1 }] }
  const { stamp } = await owner.generators('catalog')
  await owner.generators('write', { stamp, templates: [generator], assets: { guard: image } })
  await owner.send('status')
  await delegate()
  for (const method of ['save', 'project']) assert.ok((await guest.send(method, null, 400)).error)
  const hero = await edit(fighter)
  await guest.play({ kind: 'assign', actor: hero, player: owner.last.status.me })
  await sync()
  const formula = (await guest.catalog()).formulas.find(f => f.label.startsWith('Character.damage '))
  const expression = 'max(0, 2 * self.power + self.bonus)'
  await edit({ kind: 'formula', id: formula.id, expression })
  assert.equal(guest.view.entities[hero].fields.damage, 8)
  await edit(capture(hero))
  assert.equal(owner.view.entities[hero].controlled, true)
  const note = 'Тайник у брода'
  await guest.play({ kind: 'mark', x: 2, y: 1, text: note, shared: false })
  await sync()
  assert.ok(!JSON.stringify(owner.last.status).includes(note))
  await owner.policy(enabled)
  const before = await owner.send('save')
  const earlier = decodeSave(before, basis)
  const periodic = await travel(env, before, 'После обычной команды ведущего не записалась копия free')
  assert.equal(earlier.workshop.layer.templates.length, 1)
  await owner.policy(disabled)
  const label = 'Начальница заставы'
  await edit({ kind: 'rename', id: hero, label })
  const finalView = guest.view
  assert.equal(finalView.revision, earlier.revision)
  assert.equal(finalView.entities[hero].label, label)

  const file = join(root, 'Застава.npprj'), slot = join(root, 'Застава.npsave')
  await writeFile(file, await owner.send('project'), { flag: 'wx' })
  await writeFile(slot, await owner.send('save'), { flag: 'wx' })
  assert.deepEqual(await readFile(file), project)
  const bytes = await readFile(slot)
  assert.equal(bytes.subarray(0, 2).toString(), 'PK')
  assert.ok(bytes.includes(png) && !bytes.includes(image.data))
  const saved = decodeSave(bytes, basis)
  assert.equal(saved.buildId, basis.id)
  assert.equal(saved.workshop.stockId, basis.id)
  assert.notEqual(saved.workshop.buildId, earlier.workshop.buildId)
  const { layer } = saved.workshop
  assert.deepEqual(layer.labels, [{ id: hero, label }])
  assert.deepEqual(layer.formulas, [{ id: formula.id, expression }])
  assert.equal(layer.templates[0].label, capture(hero).label)
  assert.equal(layer.templates[0].entity.fields.power, 4)
  assert.deepEqual(saved.generatorLibrary.templates, [generator])
  assert.deepEqual(saved.generatorLibrary.assets.guard, image)

  await owner.detach()
  const lost = await guest.poll(s => !s.view)
  assert.equal(lost.message, 'Ведущий отключился. Ожидайте нового приглашения')
  const item = await until(async () => (await store.list()).find(row => row.reason === 'disconnect'),
    'Владелец отключился без последнего снимка')
  assert.equal(item.room, true)
  assert.equal(item.revision, saved.revision)
  const last = await store.read(item.id)
  assert.deepEqual(last.project, project)
  assert.deepEqual(last.save, bytes)
  await env.app.close()
  const restarted = await env.restart()
  assert.deepEqual((await restarted.list()).items.map(row => row.reason), ['disconnect', 'travel'])
  await restarted.recover(periodic.id)
  assert.equal(restarted.view.entities[hero].label, fighter.label)
  assert.deepEqual(decodeSave(await restarted.send('save'), basis), { ...earlier, pending: [hero] })
  await restarted.recover(item.id)

  // Второй сервер не имеет доступа к папке копий. Выбор неподходящей
  // редакции не должен менять мир, даже если у проектов совпадает ID.
  const imported = await seat(env.remote, { owner: true })
  const source = decodeProject(project, 'Застава.npprj')
  await imported.send('npprj', encodeProject({ ...source, description: 'Другая редакция' }))
  const previous = imported.view.sessionId
  const refused = await imported.send('restore', await readFile(slot), 400)
  assert.match(refused.error, /сборк|проект|кампан/i)
  assert.equal(imported.view.sessionId, previous)
  assert.deepEqual(imported.view.entities, {})
  await imported.send('npprj', await readFile(file))
  await imported.send('restore', await readFile(slot))
  for (const client of [restarted, imported]) {
    const { view } = client
    assert.equal(client.last.status.connection, 'local')
    assert.equal(view.role, 'gm')
    assert.notEqual(view.sessionId, finalView.sessionId)
    assert.deepEqual(view.pending, [hero])
    assert.deepEqual(view.assignments, finalView.assignments)
    assert.equal(view.entities[hero].label, label)
    assert.equal(view.entities[hero].fields.damage, 8)
    assert.deepEqual(view.entities[hero].position, fighter.position)
    assert.deepEqual(view.map.marks, [{ x: 2, y: 1, text: note, shared: false }])
    const restored = decodeSave(await client.send('save'), basis)
    assert.deepEqual(restored, { ...saved, pending: [hero] })
    const local = (await client.catalog()).sources.filter(row => row.kind === 'personal')
    assert.deepEqual(local.map(row => row.label), [capture(hero).label])
    const library = await client.generators('catalog')
    assert.deepEqual(library.templates, [generator])
    assert.deepEqual(library.assets.guard, image)
  }
  assert.deepEqual(await restarted.send('save'), await imported.send('save'))
})
