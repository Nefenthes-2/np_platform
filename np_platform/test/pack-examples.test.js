import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { gameController } from '../desktop/game.js'
import { inspect } from '../desktop/inspect.js'
import { inspectPacks } from '../desktop/pack-inspector.js'
import { createSession, transferState } from '../packages/engine/index.js'
import { writePatch } from '../packages/maker/pack-model.js'
import {
  buildForParty, buildProject, decodePack, decodeSave, encodeSave, importPack, importProject,
} from '../packages/project/index.js'
import { folder } from '../packages/project/spec/sample.js'
import { examplePacks, packExamples } from '../tools/pack-examples.js'

const ids = ['light-lens', 'power-meter', 'signal-scale']
const preferLens = { settings: { 'light-lens': { priority: 20 } } }

test('Учебная поставка открывается в Maker и Runner с теми же пакетами и тремя портретами', async t => {
  const dir = await folder(t)
  await packExamples(dir)
  const project = 'lighthouse-packs.npprj'
  const files = ids.map(id => id + '.nppack')
  assert.deepEqual((await readdir(dir)).sort(), [project, ...files].sort())
  for (const name of [project, ...files]) {
    assert.equal((await readFile(join(dir, name))).readUInt32LE(), 0x04034b50, name)
  }
  const source = await importProject(join(dir, project))
  const packs = await Promise.all(files.map(name => importPack(join(dir, name))))
  assert.equal(source.pack_format, 2)
  assert.ok(isDeepStrictEqual(source.packs, packs))
  assert.ok(isDeepStrictEqual({ source, packs }, await examplePacks()))
  const preview = inspectPacks(source)
  assert.deepEqual(preview.errors, [])
  assert.deepEqual(inspect(source).errors, [])
  assert.equal(buildProject({ ...source, packs }).id, preview.buildId)
  const game = gameController({ storage: { root: dir } })
  t.after(() => game.close())
  const { portraits, view, extras } = game.play(source)
  assert.equal(extras.packs.count, 1)
  assert.equal(extras.packs.written, true)
  const { text } = await game.exchange('report.read', {}, view.sessionId)
  assert.match(text, /ценаНастройки/)
  assert.ok(!text.includes(source.campaign.entities.panel.fields.записка))
  assert.ok(!text.includes(packs[2].assets.panel.data))
  for (const id of ['ira', 'lev', 'panel']) {
    const png = await readFile(new URL('../web/portraits/' + id + '.png', import.meta.url))
    assert.equal(view.entities[id].portrait, id)
    assert.ok(portraits[id] === 'data:image/png;base64,' + png.toString('base64'), id)
  }
})

test('Шкала добавляет поле и картинку без конкурентов. Базовый «Маяк» работает и без пакетов', async () => {
  const { source, packs } = await examplePacks()
  const base = buildProject({ ...source, packs: [] })
  const withScale = buildProject({ ...source, packs: [packs[2]] })
  const withoutScale = buildProject({ ...source, pack_settings: { 'signal-scale': { enabled: false } } })
  for (const build of [base, withoutScale]) {
    const panel = createSession(build).view('guest').entities.panel
    assert.equal(panel.fields.процент, undefined)
    assert.equal(panel.portrait, undefined)
    assert.equal(build.assets.panel, undefined)
  }
  assert.equal(withScale.packReport.overlaps, 0)
  const panel = createSession(withScale).view('guest').entities.panel
  assert.equal(panel.fields.процент, 0)
  assert.equal(panel.portrait, 'panel')
})

function checkPrice(build, winner, warnings, price, lens, count) {
  const { entries, overlaps } = build.packReport
  assert.equal(overlaps, 1)
  assert.equal(build.packReport.warnings, warnings)
  const conflict = entries.find(entry => entry.overlap)
  assert.deepEqual(conflict.path, ['rules', 'types', 'Техник', 'fields', 'ценаНастройки', 'calc'])
  assert.equal(conflict.winner, winner)
  const fields = createSession(build).view('guest').entities.lev.fields
  assert.equal(fields.ценаНастройки, price)
  assert.equal(fields.линза, lens)
  assert.equal(fields.настроек, count)
  return conflict
}

test('Равенство решает порядок, приоритет убирает предупреждение, у fluid остаётся счётчик', async () => {
  const { source, packs } = await examplePacks()
  const initial = buildProject(source)
  const conflict = checkPrice(initial, 'power-meter', 1, 2, 'Обычная', 2)
  assert.deepEqual(conflict.sources.slice(1).map(s => [s.id, s.value]), [['light-lens', 1], ['power-meter', 2]])
  assert.equal(initial.packReport.layers.find(p => p.id === 'light-lens').skipped.winner, 'power-meter')
  const reversed = buildForParty(source, { order: ['power-meter', 'light-lens', 'signal-scale'] })
  checkPrice(reversed, 'light-lens', 1, 1, 'Лёгкая', 4)
  checkPrice(buildForParty(source, preferLens), 'light-lens', 0, 1, 'Лёгкая', 4)
  // Та же проигравшая линза в режиме fluid сохраняет собственную подпись.
  packs[0].conflict_policy = 'fluid'
  checkPrice(buildProject({ ...source, packs }), 'power-meter', 1, 2, 'Лёгкая', 2)
  assert.equal(buildProject(source).id, initial.id)
  assert.equal(buildForParty(source, { settings: { 'light-lens': { priority: null } } }).id, initial.id)
})

test('Цена из кампании оставляет ничью только в отчёте. Снятие поправки возвращает исходную сборку', async t => {
  const { source } = await examplePacks()
  const original = inspectPacks(source)
  const path = original.report.entries.find(entry => entry.warning).path
  writePatch(source, path, 1)
  checkPrice(buildProject(source), 'campaign', 0, 1, 'Обычная', 4)
  const game = gameController({ storage: { root: await folder(t) } })
  t.after(() => game.close())
  const { view, extras } = game.play(source)
  assert.equal(extras.packs.warning, false)
  assert.equal(extras.packs.written, true)
  const { text } = await game.exchange('report.read', {}, view.sessionId)
  assert.match(text, /ценаНастройки/)
  writePatch(source, path, undefined)
  assert.equal(buildProject(source).id, original.buildId)
})

const step = x => ({ kind: 'action', actor: 'ira', action: 'Шаг', args: { x, y: 1 } })
const passKey = { kind: 'action', actor: 'ira', action: 'Передать', args: { target: 'lev' } }
const finish = { kind: 'endTurn', actor: 'ira' }
const tune = { kind: 'action', actor: 'lev', action: 'Настроить', args: { target: 'panel' } }

function request(game, player, command) {
  const { sessionId, revision } = game.view(player)
  return { ...command, sessionId, revision, requestId: revision + 1 }
}

function send(game, player, command) {
  const result = game.dispatch(player, request(game, player, command))
  assert.equal(result.ok, true, result.message)
  return result.view
}

function assign(game) {
  send(game, 'gm', { kind: 'assign', actor: 'ira', player: 'one' })
  send(game, 'gm', { kind: 'assign', actor: 'lev', player: 'two' })
}

for (const [first, second] of [[2, 1], [1, 2]]) {
  test(`Смена цены ${first} → ${second} между настройками сохраняет ход, расход и ключ Льва`, async () => {
    const { source, packs } = await examplePacks()
    const build = price => buildForParty(source, price === 1 ? preferLens : undefined)
    const from = build(first), to = build(second)
    const game = createSession(from, { seed: 808 })
    assign(game)
    const note = source.campaign.entities.panel.fields.записка
    assert.ok(note && game.view('gm').entities.panel.fields.записка === note)
    for (const data of [packs, from.packReport, game.view('one')]) assert.ok(!JSON.stringify(data).includes(note))
    for (const command of [step(1), step(2), passKey, finish]) send(game, 'one', command)
    const halfway = send(game, 'two', tune)
    assert.equal(halfway.entities.ira.fields.силы, 0)
    assert.equal(halfway.entities.lev.fields.силы, 4 - first)
    assert.equal(halfway.entities.panel.fields.процент, 50)
    assert.equal(halfway.entities.panel.fields.свет, false)
    const saved = game.save()
    assert.throws(() => decodeSave(encodeSave(from, saved), to), { code: 'BUILD_MISMATCH' })
    const { state, changes } = transferState(from, to, saved)
    assert.deepEqual(state, { ...saved, buildId: to.id })
    assert.deepEqual(game.save(), saved)
    assert.ok(!JSON.stringify(changes).includes(note))
    const next = createSession(to, { state: decodeSave(encodeSave(to, state), to) })
    assert.equal(next.check('two', request(next, 'two', tune)).code, 'CONTROL')
    assign(next)
    const resumed = next.view('two')
    assert.equal(resumed.turns.current, 'lev')
    assert.equal(resumed.entities.key.fields.owner, 'lev')
    assert.equal(resumed.entities.lev.fields.силы, 4 - first)
    assert.equal(resumed.entities.lev.fields.настроек, Math.floor((4 - first) / second))
    assert.deepEqual(next.check('two', request(next, 'two', tune)).costs, [{ id: 'lev', field: 'силы', amount: second }])
    const final = send(next, 'two', tune)
    assert.equal(final.entities.panel.fields.процент, 100)
    assert.equal(final.entities.panel.fields.свет, true)
    assert.equal(final.entities.lev.fields.силы, 1)
    assert.ok(!JSON.stringify(final).includes(note))
    assert.equal(next.check('two', request(next, 'two', tune)).ok, false)
  })
}

test('Смена цены в Runner, сохранение .npsave и завершение на исходном .npprj в новой сессии', async t => {
  const dir = await folder(t)
  await packExamples(dir)
  const project = join(dir, 'lighthouse-packs.npprj')
  const save = join(dir, 'half.npsave')
  const game = gameController({ storage: { root: dir } })
  t.after(() => game.close())
  game.play(await importProject(project), { seed: 808 })
  for (const command of [step(1), step(2), passKey, finish, tune]) {
    const result = game.table.dispatch(command)
    assert.equal(result.ok, true, result.message)
  }
  const { sessionId } = game.table.status().view
  const plan = await game.exchange('packs.preview', preferLens, sessionId)
  assert.equal(plan.warnings, 0)
  assert.equal(plan.changes.length, 2)
  assert.equal(game.table.status().view.entities.lev.fields.ценаНастройки, 2)
  const reply = await game.exchange('packs.confirm', { id: plan.id }, sessionId)
  assert.equal(reply.pending, false)
  assert.equal(game.project().pack_settings, undefined)
  await game.save(save)
  game.close()

  const resumed = gameController({ storage: { root: dir } })
  t.after(() => resumed.close())
  resumed.play(await importProject(project))
  const { view, extras } = await resumed.load(save)
  assert.equal(extras.packs.warning, false)
  assert.equal(view.entities.lev.fields.ценаНастройки, 1)
  assert.equal(view.entities.lev.fields.силы, 2)
  assert.equal(view.entities.panel.fields.процент, 50)
  const result = resumed.table.dispatch(tune)
  assert.equal(result.ok, true, result.message)
  assert.equal(result.view.entities.lev.fields.силы, 1)
  assert.equal(result.view.entities.panel.fields.свет, true)
})

test('Изменения ведущего в учебном проекте дают отдельный переносимый пакет с выбранным параметром', async t => {
  const { source } = await examplePacks()
  const game = gameController()
  t.after(() => game.close())
  game.play(source)
  const { view } = game.table.status()
  const run = (op, data) => game.exchange('changes.' + op, data, view.sessionId)
  assert.deepEqual(view.parameters.map(item => item.id), ['ira', 'lev'])
  for (const actor of ['ira', 'lev']) assert.ok((await game.table.dispatch({
    kind: 'set', actor, field: 'подготовка', value: actor === 'ira' ? 3 : 4,
  })).ok)
  const { items, revision } = await run('list')
  const keys = [items.find(r => r.id === 'ira').key]
  const { bytes } = await run('export', { keys, revision, name: 'Школа маяка', conflict_policy: 'atomic' })
  const pack = decodePack(bytes)
  assert.equal(pack.name, 'Школа маяка')
  assert.deepEqual(pack.entities, { ira: { fields: { подготовка: 3 } } })
  const next = createSession(buildProject({ ...source, packs: [...source.packs, pack] })).view('gm')
  assert.equal(next.entities.ira.fields.лимит, 5)
  assert.equal(next.entities.lev.fields.лимит, 4)
  assert.equal(game.table.status().view.entities.lev.fields.лимит, 6)
  assert.equal(game.table.status().view.revision, 2)
  assert.deepEqual(game.project(), source)
})
