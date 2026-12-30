import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'
import { example } from '../desktop/examples.js'
import { gameController } from '../desktop/game.js'
import { buildProject, decodeSave, encodeSave, blankProject } from '../packages/project/index.js'

function game(t, project) {
  const x = gameController()
  t.after(() => x.close())
  if (project) x.play(project)
  return x
}
const status = g => g.table.status()
const view = g => status(g).view
const call = (g, op, data = {}) => g.exchange('workshop.' + op, data, view(g).sessionId)
const stamp = async g => (await call(g, 'list')).stamp
const read = async (g, id) => call(g, 'access', { id, stamp: await stamp(g) })
const plan = async (g, edit) => call(g, 'preview', { stamp: await stamp(g), edit })
const edit = async (g, command) => {
  const { token, id } = await plan(g, command)
  const result = await call(g, 'apply', { token })
  assert.ok(result.ok)
  return id
}
const change = (g, id, card, extra = {}) => edit(g, { kind: 'access', id, card, ...extra })
async function until(condition) {
  for (let i = 0; i < 500; ++i) {
    if (condition()) return
    await pause(10)
  }
  assert.fail('Изменение не дошло до всех мест.')
}
async function room(t, project) {
  const host = game(t, project), gm = game(t), player = game(t), other = game(t)
  const password = randomUUID()
  const { endpoint } = await host.table.host({ host: '127.0.0.1', port: 0, password })
  for (const [g, name] of [[gm, 'Тая'], [player, 'Лея'], [other, 'Соня']])
    await g.table.join({ ...endpoint, name, password })
  const sync = () => until(() => [gm, player, other].every(g =>
    view(g)?.sessionId === view(host).sessionId && view(g)?.revision === view(host).revision))
  async function command(g, body) {
    const result = await g.table.dispatch(body)
    assert.ok(result.ok, result.message)
    await sync()
  }
  await command(host, { kind: 'assign', actor: 'ira', player: status(player).me })
  await command(host, { kind: 'delegate', player: status(gm).me })
  assert.equal(view(gm).role, 'gm')
  return { host, gm, player, other, sync, command }
}

test('Ведущий в сети · карточка, команда и личные вещи меняются вместе, у организатора нет исключения', async t => {
  const source = await example('expedition')
  const { host, gm, player, other, command, sync } = await room(t, source)
  const project = host.project()
  assert.ok(view(player).entities.scope)
  assert.ok(!view(player).entities.shield)
  const tag = await stamp(gm)
  for (const g of [host, player, other])
    await assert.rejects(call(g, 'access', { stamp: tag, id: 'lev' }), /ведущему/)
  await change(gm, 'ira', { team: 'Разведка' })
  await sync()
  await change(gm, 'lev', { team: 'Разведка', description: 'Пароль в дозоре', visibility: 'protected' })
  await sync()
  assert.equal(view(player).entities.lev.description, 'Пароль в дозоре')
  assert.ok(!view(player).entities.shield, 'Командная карточка не открывает инвентарь сама по себе')
  await change(gm, 'lev', { inventoryVisibility: 'protected' })
  await sync()
  assert.ok(view(player).entities.shield)
  for (const g of [host, other]) {
    assert.ok(!view(g).entities.lev)
    assert.ok(!view(g).entities.shield)
    assert.doesNotMatch(JSON.stringify(status(g)), /Пароль в дозоре/)
  }
  await change(gm, 'lev', { visibility: 'private' })
  await sync()
  assert.ok(!view(player).entities.lev && !view(player).entities.shield)
  assert.equal(view(gm).entities.lev.description, 'Пароль в дозоре')
  assert.ok(view(player).entities.ira.controlled)
  assert.deepEqual(host.project(), project)
  const copy = game(t)
  copy.recover(project, host.download())
  const info = await read(copy, 'lev')
  assert.equal(info.card.visibility, 'private')
  assert.equal(info.card.team, 'Разведка')
  assert.equal(info.card.inventoryVisibility, 'protected')
  assert.equal(info.card.description, 'Пароль в дозоре')
  assert.ok(view(copy).pending.includes('ira'))
  await command(gm, { kind: 'delegate', player: status(host).me })
  assert.ok(!view(gm).entities.lev)
  assert.doesNotMatch(JSON.stringify(status(gm)), /Пароль в дозоре/)
  assert.equal(view(host).entities.lev.description, 'Пароль в дозоре')
})

test('Уровни полей и действий распространяются на одноимённые команды, сохраняют ход и допускают возврат', async t => {
  const { host, gm, player, other, sync } = await room(t, await example('crossing'))
  const revision = view(host).revision, old = await read(gm, 'ira')
  const next = { kind: 'access', id: 'ira', fields: { урон: 'owner' }, actions: { Идти: 'private' } }
  const go = { kind: 'action', actor: 'ira', action: 'Идти', args: { x: 2, y: 2 } }
  const preview = await plan(gm, next)
  assert.ok(preview.lines.some(s => s.includes('Путник')))
  assert.ok(preview.lines.some(s => s.includes('всей партии')))
  await call(gm, 'apply', { token: preview.token })
  await sync()
  assert.equal(view(player).entities.ira.fields.урон, view(gm).entities.ira.fields.урон)
  assert.ok(!('урон' in view(other).entities.ira.fields))
  assert.ok(!view(player).entities.ira.actions.some(a => a.name === 'Идти'))
  assert.ok(!(await player.table.check(go)).ok)
  assert.ok(!(await player.table.dispatch(go)).ok)
  assert.equal(view(host).revision, revision)
  const copy = game(t)
  copy.recover(host.project(), host.download())
  const restored = await read(copy, 'ira')
  assert.equal(restored.fields.find(f => f.name === 'урон').visibility, 'owner')
  assert.equal(restored.actions.find(f => f.name === 'Идти').visibility, 'private')
  await edit(gm, { ...next, fields: { урон: null }, actions: { Идти: null } })
  await sync()
  assert.deepEqual(await read(gm, 'ira'), old)
  assert.ok(view(player).entities.ira.actions.some(a => a.name === 'Идти'))
  assert.equal(view(host).revision, revision)
})

test('Сброс карточки возвращает исходные права без записи явных значений по умолчанию', async t => {
  for (const original of [{}, { visibility: 'gm', inventoryVisibility: 'owner' }]) {
    const source = await example('crossing')
    Object.assign(source.campaign.ui.entities.ira, original)
    const base = buildProject(source), g = game(t, source)
    const before = await read(g, 'ira')
    const after = { visibility: original.visibility ? 'private' : 'public', inventoryVisibility: 'owner' }
    await change(g, 'ira', { visibility: 'protected', inventoryVisibility: 'private', team: 'Запад' })
    await change(g, 'lev', { description: 'Писарь' })
    await change(g, 'ira', { ...after, team: null })
    assert.deepEqual(await read(g, 'ira'), before)
    const layer = decodeSave(g.download(), base).workshop.layer
    assert.deepEqual(Object.keys(layer.access.entities), ['lev'])
    const copy = game(t)
    copy.recover(g.project(), g.download())
    assert.deepEqual(await read(copy, 'ira'), before)
    assert.equal((await read(copy, 'lev')).card.description, 'Писарь')
    await change(copy, 'lev', { description: null })
    assert.equal(decodeSave(copy.download(), base).workshop?.layer.access, undefined)
  }
})

test('Правка доступа · данные вне схемы, чужой ID и устаревший запрос не меняют стол', async t => {
  const source = await example('crossing'), base = buildProject(source)
  const g = game(t, source)
  const initial = g.download(), tag = await stamp(g)
  for (const row of [
    { card: { visibility: 'everybody' } }, { card: { team: ' ' } }, { card: { team: 'Я'.repeat(81) } },
    { card: { ownerField: 'target' } }, { card: { description: 'ж'.repeat(2001) } },
    { card: { inventoryVisibility: 1 } }, { card: { description: [1] } }, { card: { label: 'коллизия' } },
    { fields: { хлам: 'owner' } }, { fields: { урон: false } }, { fields: { урон: 'all' } },
    { actions: { Неизвестное: 'owner' } }, { actions: { Идти: 'everyone' } },
    { id: 'constructor', card: { visibility: 'private' } },
  ]) await assert.rejects(plan(g, { kind: 'access', id: 'ira', ...row }))
  assert.deepEqual(g.download(), initial)
  await change(g, 'ira', { description: 'Два слова', team: 'Свои' })
  await assert.rejects(call(g, 'access', { id: 'ira', stamp: tag }), /изменилась/)
  const save = g.download()
  const saved = decodeSave(save, base)
  saved.workshop.layer.access.entities.ira.portrait = 'substitute'
  const malformed = encodeSave(base, saved)
  assert.throws(() => g.recover(g.project(), malformed), /portrait/)
  assert.deepEqual(g.download(), save)
})

test('Преобразование, группа, шаблон и захват копии кисти сохраняют ограничения карточки', async t => {
  const project = await example('crossing')
  Object.assign(project.campaign.ui.entities.ira, { visibility: 'protected', team: 'Дозор', description: 'Текст образца' })
  const g = game(t, project)
  const result = await g.table.dispatch({ kind: 'stamp', source: 'ira', count: 1 })
  assert.ok(result.ok)
  const copyId = view(g).worldTools.created.at(-1)
  assert.equal((await read(g, 'ira')).copies, 1)
  await change(g, 'ira', { visibility: 'private' })
  assert.equal(view(g).entities[copyId].description, 'Текст образца')
  await edit(g, { kind: 'capture', id: copyId, label: 'Копия' })
  const sample = (await call(g, 'list')).sources.find(s => s.label === 'Копия')
  const created = await edit(g, { kind: 'create', source: sample.id, label: 'Ещё одна' })
  assert.equal((await read(g, created)).card.visibility, 'private')
  const blank = game(t, blankProject(await example('outpost')))
  const id = await edit(blank, { kind: 'create', source: null })
  await change(blank, id, { visibility: 'private', description: 'Только ГМ' })
  await edit(blank, { kind: 'group', source: 'template:ira', id })
  assert.equal((await read(blank, id)).card.visibility, 'private')
  assert.equal(view(blank).entities[id].description, 'Только ГМ')
})

test('Session Pack · после ограничения видимости не выдавать сохранённый ранее образец', async t => {
  const g = game(t, await example('crossing'))
  const ask = (op, body = {}) => g.exchange('changes.' + op, body, view(g).sessionId)
  const capture = async () => ask('capture', { revision: (await ask('list')).revision, id: 'goblin' })
  await capture()
  const key = (await ask('list')).items[0].key
  const inspect = async () => ask('preview', { keys: [key], revision: (await ask('list')).revision })
  assert.equal(Object.keys((await inspect()).entities).length, 1)
  await change(g, 'goblin', { visibility: 'owner' })
  const before = g.download()
  assert.ok(!(await ask('list')).templates.some(row => row.id === 'goblin'))
  await assert.rejects(inspect(), /Исключите/)
  await assert.rejects(capture(), /Скрытый объект/)
  assert.deepEqual(g.download(), before)
  const next = game(t)
  next.recover(g.project(), before)
  assert.equal((await read(next, 'goblin')).card.visibility, 'owner')
  await change(g, 'goblin', { visibility: 'public' })
  assert.equal(Object.keys((await inspect()).entities).length, 1)
})

test('Скрытые образцы · экземпляр, его новый шаблон и группа не открываются при создании', async t => {
  const base = await example('outpost')
  delete base.campaign.scene.practice
  base.campaign.scene.hidden = ['ira', 'lev']
  const g = game(t, blankProject(base))
  assert.equal((await call(g, 'list')).sources.find(s => s.id === 'template:ira').hidden, true)
  const root = await edit(g, { kind: 'group', source: 'template:ira' })
  assert.equal(view(g).entities[root].hidden, true)
  assert.ok(Object.values(view(g).entities).filter(row => row.hidden).length >= 2)
  await edit(g, { kind: 'capture', id: root, label: 'Тайный шаблон' })
  const sample = (await call(g, 'list')).sources.find(row => row.label === 'Тайный шаблон')
  assert.equal(sample.hidden, true)
  const id = await edit(g, { kind: 'create', source: sample.id, label: 'Любопытный образец' })
  assert.equal(view(g).entities[id].hidden, true)
  const copy = game(t)
  copy.recover(g.project(), g.download())
  assert.equal(view(copy).entities[id].hidden, true)
  const open = await edit(copy, { kind: 'create', source: sample.id, hidden: false })
  assert.equal(view(copy).entities[open].hidden, false, 'Отдельное решение показать допустимо')
})

test('Смена команды при заполнении не открывает ранее закрытые карточки', async t => {
  const base = await example('crossing')
  Object.assign(base.campaign.ui.entities.goblin, { visibility: 'protected', team: 'Первый' })
  const g = game(t, base)
  const id = await edit(g, { kind: 'create', source: null })
  await change(g, id, { visibility: 'protected', team: 'Второй', description: 'Сигнал' })
  await edit(g, { kind: 'convert', id, source: (await call(g, 'list')).sources.find(s => s.id.endsWith(':goblin')).id })
  const { card } = await read(g, id)
  assert.equal(card.visibility, 'private')
  assert.equal(card.description, 'Сигнал')
  assert.equal(card.team, 'Второй')
})
