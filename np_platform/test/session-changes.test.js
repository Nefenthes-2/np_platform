import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { createSessionChanges } from '../desktop/session-changes.js'
import { excursion, restoreExcursion } from '../desktop/excursion.js'
import { manageGenerators, restoreLibrary, saveLibrary } from '../desktop/generator-library.js'
import { buildProject, decodePack, decodeSave, encodePack, encodeSave, limits } from '../packages/project/index.js'
import { createSession, transferState } from '../packages/engine/index.js'
import { presetGenerator } from '../packages/engine/wilderness.js'
import { ship } from '../packages/engine/qa/atlas.js'
import { createRunnerService } from '../packages/runner/index.js'

const set = (actor, field, value) => ({ kind: 'set', actor, field, value })
const assign = { kind: 'assign', actor: 'ira', player: 'a' }
const fight = { kind: 'route', actor: 'ira', action: 'Идти', args: { x: 4, y: 2 } }
const shoot = { kind: 'action', actor: 'ira', action: 'Бросок', args: { цель: 'goblin' } }
const author = 'Ольга'
const image = () => ({ name: 'portrait.gif', mime: 'image/gif', data: 'R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==' })

function bridge() {
  const p = JSON.parse(readFileSync(new URL('../examples/crossing.json', import.meta.url), 'utf8'))
  p.campaign.ui.parameters = [
    { id: 'ira', field: 'урон', label: 'Урон камня' },
    { id: 'ira', field: 'силы' },
    { id: 'goblin', field: 'щит' },
  ]
  return p
}

function setup(source = bridge()) {
  const build = buildProject(source)
  const session = createSession(build, { seed: 414 })
  const model = createSessionChanges(build)
  const view = (user = 'gm') => session.view(user)
  function act(body, user = 'gm', who = author) {
    const { sessionId, revision } = view(user)
    const command = { sessionId, revision, requestId: randomUUID(), ...body }
    const result = session.dispatch(user, command)
    const event = { user, author: who, command, result }
    const changed = model.record(event)
    return { ...event, changed }
  }
  function send(body, user, who) {
    const event = act(body, user, who)
    assert.equal(event.result.ok, true, event.result.message)
    return event
  }
  return { build, session, model, view, act, send }
}

test('PK-18. Подтверждение того же значения другим ГМом не присваивает ему правку Нины', () => {
  const p = bridge()
  p.campaign.ui.parameters.push({ id: 'goblin', field: 'секрет', label: 'Запись дозорного' })
  const { build, model, session, send } = setup(p)
  assert.equal(model.history(), undefined)
  const write = (value, who) => send(set('goblin', 'секрет', value), 'gm', who).changed
  assert.ok(write('Секрет Нины', 'Нина'))
  const saved = model.save(), original = model.history()
  const legacy = createSessionChanges(build, saved)
  assert.equal(legacy.history(), undefined)
  assert.deepEqual(legacy.preview(), model.preview())
  assert.equal(write('Секрет Нины', 'Лев'), false)
  assert.deepEqual(model.save(), saved)
  assert.deepEqual(model.history(), original)
  assert.equal(model.revision, 1)
  assert.equal(model.list()[0].author, 'Нина')
  assert.ok(write('Секрет Льва', 'Лев'))
  assert.equal(model.list().length, 1)
  assert.equal(model.list()[0].author, 'Лев')
  assert.deepEqual(model.save(), { ...saved, revision: 2,
    changes: [{ ...saved.changes[0], author: 'Лев', value: 'Секрет Льва' }] })
  assert.doesNotMatch(JSON.stringify(model.preview()), /history|events|author|Нина/)
  const [row] = model.list()
  assert.ok(send(model.undo(row.key).command, 'gm', 'Лада').changed)
  assert.equal(model.save(), undefined)
  const events = [['write', 'Нина'], ['write', 'Лев'], ['remove', 'Лада']].map(([op, author], i) =>
    ({ revision: i + 1, kind: 'parameter', op, author, label: 'Запись дозорного' }))
  const expected = { version: 1, buildId: build.id, revision: 3, events }
  assert.deepEqual(model.history(), expected)
  const bytes = encodeSave(build, { ...session.save(), sessionHistory: model.history() })
  const { sessionChanges, sessionHistory } = decodeSave(bytes, build)
  assert.equal(sessionChanges, undefined)
  const restored = createSessionChanges(build, sessionChanges, sessionHistory)
  sessionHistory.events[0].author = 'Подмена'
  restored.history().events.pop()
  assert.deepEqual(restored.history(), expected)
  assert.equal(restored.revision, 3)
  assert.equal(restored.count, 0)
  assert.equal(restored.save(), undefined)
  const next = restored.fork()
  next.capture({ id: 'goblin', view: session.view('gm'), author })
  assert.equal(next.history().events.at(-1).revision, 4)
  assert.deepEqual(restored.history(), expected)
})

test('Повтор нуля и одинакового ограниченного числа сохраняет автора, подписи загружаются в одну строку', () => {
  const p = bridge()
  p.rules.types.Путник.fields.множитель = 1
  p.campaign.ui.parameters.push({ id: 'ira', field: 'множитель', label: '\u0007' })
  p.campaign.ui.parameters[0].label = 'Урон\r\nкамня'
  const { build, model, send } = setup(p)
  assert.ok(send(set('ira', 'множитель', 0)).changed)
  assert.equal(send(set('ira', 'множитель', -0), 'gm', 'Лев').changed, false)
  assert.ok(send(set('ira', 'урон', 4)).changed)
  assert.equal(send(set('ira', 'урон', 99), 'gm', 'Лев').changed, false)
  const restored = createSessionChanges(build, model.save(), model.history())
  assert.equal(restored.revision, 2)
  assert.deepEqual(restored.history().events.map(e => [e.author, e.label]),
    [[author, 'Параметр'], [author, 'Урон камня']])
})

test('У образца и библиотеки видны авторы выбора и отмены, в истории нет рецептов и данных предметов', () => {
  const p = bridge()
  p.campaign.generators = [presetGenerator('cave')]
  const { model, view, build } = setup(p)
  const templates = [presetGenerator('forest')]
  templates[0].entities[0].secret = 'Личная заметка'
  templates[0].backgrounds = [{ asset: 'underground_art', weight: 1 }]
  assert.ok(model.library({ templates, author: 'Нина' }))
  assert.equal(model.library({ templates: structuredClone(templates), author: 'Лев' }), false)
  assert.equal(model.list()[0].author, 'Нина')
  const label = 'Щит ' + '🛡'.repeat(58) + ' дозорного'.repeat(13)
  const key = model.capture({ id: 'goblin', view: view(), author: 'Лев', label })
  assert.equal(model.exclude(key, true, 'Лада'), true)
  assert.equal(model.exclude(key, true, 'Нина'), false)
  assert.equal(model.list()[1].author, 'Лев')
  const active = model.save()
  const fork = model.fork()
  assert.equal(fork.exclude(key, false, 'Нина'), true)
  assert.equal(model.list()[1].excluded, true)
  assert.equal(fork.remove(key, fork.revision, 'Лада'), true)
  const plan = fork.undo('library')
  assert.ok(fork.library({ templates: plan.templates, author: 'Лев' }))
  assert.equal(fork.save(), undefined)
  assert.deepEqual(model.save(), active)
  assert.equal(model.history().events.length, 3)
  const history = fork.history()
  const shortLabel = [...label].slice(0, 179).join('').trimEnd() + '…'
  assert.equal([...shortLabel].length, 180)
  assert.deepEqual(history.events.map(e => [e.revision, e.kind, e.op, e.author, e.label]), [
    [1, 'library', 'write', 'Нина', 'Библиотека генераторов'],
    [2, 'entity', 'write', 'Лев', shortLabel],
    [3, 'entity', 'exclude', 'Лада', shortLabel],
    [4, 'entity', 'include', 'Нина', shortLabel],
    [5, 'entity', 'remove', 'Лада', shortLabel],
    [6, 'library', 'remove', 'Лев', 'Библиотека генераторов'],
  ])
  assert.doesNotMatch(JSON.stringify(history), /Личная заметка|underground_art|gm_template_|goblin|fields|template|data|asset/)
  assert.deepEqual(createSessionChanges(build, undefined, history).history(), history)
  const loaded = createSessionChanges(build, active, model.history())
  assert.deepEqual(loaded.history(), model.history())
  assert.deepEqual(loaded.preview(), model.preview())
  assert.deepEqual(loaded.list(), model.list())
})

test('Смена сборки сохраняет историю, включая правки, совпавшие с новым нижним слоем', () => {
  const p = bridge()
  const { model, send, build } = setup(p)
  send(set('ira', 'урон', 3))
  const before = model.history()
  p.campaign.entities.ira.fields.урон = 3
  p.campaign.ui.parameters[0].label = 'Новая подпись'
  const next = buildProject(p), moved = model.rebase(next)
  assert.equal(moved.save(), undefined)
  assert.deepEqual(moved.history(), { ...before, buildId: next.id, revision: 2 })
  assert.throws(() => createSessionChanges(build, undefined, moved.history()), /сборка/)
  const loaded = createSessionChanges(next, undefined, moved.history())
  assert.equal(loaded.revision, 2)
  assert.deepEqual(loaded.fork().history(), moved.history())
  const again = loaded.rebase(build)
  assert.equal(again.revision, 3)
  assert.equal(again.history().events[0].label, 'Урон камня')
  assert.ok(again.record(send(set('ira', 'урон', 4), 'gm', 'Нина')))
  assert.deepEqual(again.history().events.map(e => e.revision), [1, 4])
  assert.deepEqual(createSessionChanges(build, again.save(), again.history()).history(), again.history())
  assert.deepEqual(moved.history().events, before.events)
})

test('История хранит последние 256 операций. Старая редакция и неподходящий автор не меняют её', () => {
  const { model, send, build } = setup()
  send(set('ira', 'урон', 3))
  const [{ key }] = model.list()
  for (let i = 0; i < 260; i++) model.exclude(key, i % 2 === 0, 'Ведущий ' + i)
  const history = model.history()
  assert.equal(history.revision, 261)
  assert.equal(history.events.length, 256)
  assert.equal(history.events[0].revision, 6)
  assert.equal(history.events[0].author, 'Ведущий 4')
  assert.equal(history.events.at(-1).revision, 261)
  assert.deepEqual(createSessionChanges(build, model.save(), history).history(), history)
  assert.throws(() => model.remove(key, 1, 'Лев'), /изменился/)
  for (const invalid of ['', null, ' \n', 'Лев\u2028Нина', 'А'.repeat(257)]) {
    assert.throws(() => model.exclude(key, true, invalid))
    assert.throws(() => model.remove(key, model.revision, invalid))
  }
  assert.deepEqual(model.history(), history)
  assert.equal(model.remove(key), true)
  assert.equal(model.history().events.at(-1).author, 'Ведущий')
})

test('Перед восстановлением проверяются форма, сборка, авторы и номера закрытой истории', () => {
  const { model, build, send } = setup()
  send(set('ira', 'урон', 3))
  send(set('ira', 'урон', 4))
  const saved = model.save(), history = model.history()
  for (const edit of [
    h => { h.buildId += '0' }, h => { h.version++ }, h => { h.revision++ },
    h => { h.revision = Number.MAX_SAFE_INTEGER }, h => { h.revision = 1.5 },
    h => { h.events = [] }, h => { h.events = {} }, h => { h.events = Array(257).fill(h.events[0]) },
    h => { h.events.reverse() }, h => { h.events[0].revision = 0 }, h => { h.events[0].revision = 0.1 },
    h => { h.events[1].revision = 1 }, h => { h.events[1].revision = 3 },
    h => { h.events[0].kind = 'other' }, h => { h.events[0].op = 'undo' },
    h => { h.events[0].author = 'Лев\nНина' }, h => { h.events[0].author = 'Б'.repeat(257) },
    h => { h.events[0].label = '🛡'.repeat(181) }, h => { h.events[0].label = '\t' },
    h => { h.events[0].label = 'А\u0085Б' }, h => { h.events[0].value = 'секрет' },
    h => { delete h.events[0].author }, h => { h.command = {} },
  ]) {
    const bad = structuredClone(history)
    edit(bad)
    assert.throws(() => createSessionChanges(build, saved, bad))
  }
  assert.throws(() => createSessionChanges(build, undefined, history), /отсутствуют/)
  let touched = false
  const bad = { ...history, get events() { touched = true; return [] } }
  assert.throws(() => createSessionChanges(build, saved, bad), /обычное значение/)
  assert.equal(touched, false)
  assert.deepEqual(model.history(), history)
  assert.deepEqual(createSessionChanges(build, saved).save(), saved)
})

test('Поправка числа сохраняет результат ведущего для переноса даже после броска героя', () => {
  const { model, send, view } = setup()
  send(assign)
  const edit = { kind: 'set', actor: 'ira', field: 'урон', expression: '+1' }
  const event = send(edit)
  assert.equal(event.changed, true)
  assert.equal(model.record({ ...event, command: { ...event.command, expression: '+2' } }), false)
  assert.equal(send({ ...edit, expression: '+0' }, 'gm', 'Лев').changed, false)
  send(fight, 'a')
  send(shoot, 'a')
  assert.equal(view().entities.ira.fields.урон, 2)
  const [change] = model.list()
  assert.equal(change.author, author)
  assert.deepEqual([change.before, change.after], [2, 3])
  assert.deepEqual(model.preview().entities, { ira: { fields: { урон: 3 } } })
})

test('У образца сохраняется последнее явное число из группы, повтор на том же значении его не стирает', () => {
  const { model, send, view } = setup()
  const cmd = { kind: 'batch', op: 'set', actors: ['goblin'], field: 'щит' }
  send({ ...cmd, expression: '-1' })
  const value = view().entities.goblin.fields.щит
  send({ ...cmd, expression: '*1' })
  model.capture({ id: 'goblin', view: view(), author, label: 'Дозорный' })
  assert.equal(model.list()[0].after.fields.щит, value)
})

test('PK-10. Бросок меняет три открытых поля, в пакет попадает только явное изменение урона', () => {
  const { build, model, session, send, view } = setup()
  const original = structuredClone(build)
  assert.equal(model.save(), undefined)
  assert.equal(send(assign).changed, false)
  assert.equal(send(set('ira', 'урон', 3)).changed, true)
  assert.equal(send(fight, 'a').changed, false)
  assert.equal(send(shoot, 'a').changed, false)
  assert.equal(view().entities.ira.fields.силы, 2)
  assert.equal(view().entities.ira.fields.урон, 2)
  assert.equal(view().entities.goblin.fields.щит, 3)
  const templates = [presetGenerator('ruins')]
  assert.ok(model.library({ templates, author }))
  const [param, library] = model.list()
  assert.equal(param.label, 'Урон камня')
  assert.equal(param.author, author)
  assert.equal(param.before, 2)
  assert.equal(param.after, 3)
  assert.equal(param.source, 'campaign')
  assert.equal(library.kind, 'library')
  assert.deepEqual(library.after, templates)
  const before = session.save()
  assert.equal(model.exclude(library.key, true), true)
  assert.equal(model.exclude(library.key, true), false)
  assert.deepEqual(model.preview().entities, { ira: { fields: { урон: 3 } } })
  assert.deepEqual(model.preview([library.key]).generators, [])
  assert.deepEqual(model.preview([]).entities, {})
  assert.deepEqual(model.list()[1].after, templates)
  assert.deepEqual(session.save(), before)
  assert.deepEqual(build, original)
  assert.doesNotMatch(JSON.stringify(model.preview()), /журнал|journal|секрет|силы|goblin|щит|Ольга|sessionId/)
  assert.equal(send(set('ira', 'урон', 2)).changed, true)
  assert.deepEqual(model.list().map(r => r.kind), ['library'])
})

test('PK-12. Отмена множителя не лечит стража, следующий бросок идёт по исходным правилам', () => {
  const p = bridge()
  p.rules.types.Путник.fields.множитель = 1
  p.rules.types.Путник.actions.Бросок.do[0] = 'цель.щит -= self.урон * self.множитель'
  p.campaign.ui.parameters.push({ id: 'ira', field: 'множитель' })
  const { model, session, send, view, act } = setup(p)
  send(assign)
  send(set('ira', 'множитель', 2))
  send(fight, 'a')
  send(shoot, 'a')
  const before = session.save(), edits = model.save()
  assert.equal(view().entities.goblin.fields.щит, 2)
  const [{ key }] = model.list()
  const plan = model.undo(key)
  assert.equal(plan.expected, 2)
  assert.deepEqual(plan.command, set('ira', 'множитель', 1))
  assert.equal(act({ ...plan.command, revision: 0 }).result.code, 'STALE')
  assert.deepEqual(session.save(), before)
  assert.deepEqual(model.save(), edits)
  send(plan.command)
  assert.equal(view().entities.goblin.fields.щит, 2)
  assert.equal(model.save(), undefined)
  send(shoot, 'a')
  assert.equal(view().entities.goblin.fields.щит, 0)
  assert.equal(model.save(), undefined)
})

test('PK-16. Отказы, повторы, пакетная операция, вылазка, посторонний лист и подмена ответа ничего не вносят', () => {
  const { model, send, act, session, build } = setup()
  assert.equal(act(set('ira', 'урон', 4), 'a').result.code, 'FORBIDDEN')
  assert.equal(act(set('ira', 'урон', 'четыре')).result.ok, false)
  assert.equal(send(set('lev', 'урон', 3)).changed, false)
  assert.equal(send({ kind: 'batch', op: 'set', actors: ['ira'], field: 'урон', value: 4 }).changed, false)
  assert.equal(model.revision, 0)
  assert.equal(model.history(), undefined)
  assert.equal(model.save(), undefined)
  const legacy = decodeSave(encodeSave(build, session.save()), build)
  assert.deepEqual(createSession(build, { state: legacy }).save(), session.save())
  assert.deepEqual(createSessionChanges(build, legacy.sessionChanges).list(), [])
  const event = send(set('ira', 'урон', 3))
  const old = model.save()
  const again = session.dispatch('gm', event.command)
  assert.ok(again.duplicate)
  for (const extra of [
    { result: again }, { user: 'a' }, { away: true }, { result: { ok: false } },
    { command: { ...event.command, value: 4 } }, { command: { ...event.command, requestId: 'поздно' } },
    { result: { ok: true, view: session.view('a') } },
  ]) assert.equal(model.record({ ...event, author: 'Марк', ...extra }), false)
  assert.deepEqual(model.save(), old)
  const [{ key }] = model.list()
  model.exclude(key, true)
  send(set('ira', 'урон', 4), 'gm', 'Марк')
  assert.equal(model.list()[0].author, 'Марк')
  assert.equal(model.list()[0].excluded, true)
  assert.deepEqual(model.preview().entities, {})
  assert.equal(model.list().length, 1)
  assert.ok(send(set('ira', 'урон', 2)).changed)
  assert.equal(model.save(), undefined)
})

test('Базовый слой берётся до первого хода. Ограничения, эффекты статуса, CRLF и ID с точкой учитываются отдельно', () => {
  const p = bridge()
  p.campaign.scene.mode = 'Fight'
  p.campaign.entities.ira.fields.силы = 1
  p.campaign.entities['signal.a'] = { type: 'Фонарь', fields: { x: 0, y: 0 } }
  p.campaign.ui.parameters.push({ id: 'signal.a', field: 'горит' }, { id: 'goblin', field: 'секрет' },
    { id: 'ira', field: 'запас' })
  p.rules.types.Путник.statuses = { Подъём: { duration: 3, modifiers: [{ field: 'запас', add: 2 }] } }
  const { model, send, view, build } = setup(p)
  assert.equal(view().entities.ira.fields.силы, 4)
  send(set('ira', 'силы', 3))
  send({ kind: 'apply', actor: 'ira', status: 'Подъём' })
  send(set('ira', 'запас', 6))
  send(set('ira', 'урон', 123))
  send(set('goblin', 'секрет', 'Сводка\r\nпоста'))
  send(set('signal.a', 'горит', true))
  const [energy, capacity, damage, secret] = model.list()
  assert.equal(energy.before, 1)
  assert.equal(capacity.after, 6)
  assert.equal(view().entities.ira.fields.запас, 8)
  assert.equal(damage.after, 4)
  assert.equal(secret.after, 'Сводка\r\nпоста')
  assert.ok(secret.warnings.length)
  model.exclude(secret.key, true)
  const preview = model.preview()
  assert.deepEqual(preview.entities, {
    ira: { fields: { силы: 3, запас: 6, урон: 4 } },
    'signal.a': { fields: { горит: true } },
  })
  assert.doesNotMatch(JSON.stringify(preview), /Сводка|Подъём/)
  assert.deepEqual(createSessionChanges(build, model.save()).preview(), preview)
})

test('PK-11. Правка общей библиотеки в вылазке и оба мира восстанавливаются без повторной выдачи или броска', () => {
  const p = bridge()
  p.rules.types.Путник.fields.жребий = 0
  p.rules.types.Путник.actions.Жребий = { do: ["self.жребий = roll('1d6')"] }
  p.campaign.scene.modes.Travel.actions.push('Жребий')
  const { build, session, model, send } = setup(p)
  send(set('ira', 'урон', 3))
  let home = { build, session }
  const tripTemplate = { ...presetGenerator('blank'), backgrounds: [{ asset: 'new-art', weight: 100 }] }
  const trip = excursion(home, { actors: ['ira'], template: tripTemplate, grid: 'square', seed: 'Прогулка' },
    undefined, { 'new-art': image() })
  const before = trip.session.save()
  const library = [presetGenerator('forest')]
  library[0].backgrounds = tripTemplate.backgrounds
  const { stamp } = manageGenerators(home, trip, 'catalog')
  const write = (value, version) => manageGenerators(home, trip, 'write', { templates: value, stamp: version }, next => {
    model.library({ templates: next.library.templates, author })
    home = next
  })
  write(library, stamp)
  assert.throws(() => write([], stamp), /изменил/)
  const command = set('ira', 'шаги', 5)
  const { sessionId, revision } = trip.session.view('gm')
  const result = trip.session.dispatch('gm', { ...command, sessionId, revision, requestId: 'trip' })
  assert.ok(result.ok)
  assert.equal(model.record({ user: 'gm', command, result, author, away: true }), false)
  assert.throws(() => model.capture({ id: 'ira', view: result.view, author }), /кампании/)
  assert.equal(trip.session.save().revision, before.revision + 1)
  assert.deepEqual(model.preview().assetIds, ['new-art'])
  const state = saveLibrary({
    ...session.save(), sessionChanges: model.save(), sessionHistory: model.history(),
    excursion: { version: 1, options: trip.details.options, state: trip.session.save() },
  }, home, trip)
  const bytes = encodeSave(build, state)
  const png = Buffer.from(image().data, 'base64')
  assert.equal(bytes.includes(image().data), false)
  assert.ok(bytes.indexOf(png) >= 0)
  assert.equal(bytes.indexOf(png), bytes.lastIndexOf(png))
  const { excursion: side, generatorLibrary, sessionChanges, sessionHistory, ...base } = decodeSave(bytes, build)
  const restored = { build, session: createSession(build, { state: base }) }
  const assets = restoreLibrary(restored, generatorLibrary, side.options.template)
  const away = restoreExcursion(restored, side, assets)
  const loaded = createSessionChanges(build, sessionChanges, sessionHistory)
  assert.deepEqual(loaded.history(), model.history())
  assert.deepEqual(loaded.history().events.map(e => e.kind), ['parameter', 'library'])
  assert.deepEqual(away.session.save(), trip.session.save())
  assert.deepEqual(loaded.save(), model.save())
  assert.deepEqual(restored.library.templates, library)
  assert.deepEqual(restored.session.save(), session.save())
  assert.deepEqual(loaded.list().map(r => r.kind), ['parameter', 'library'])
  assert.equal(loaded.preview().entities.ira.fields.урон, 3)
  const roll = { kind: 'action', actor: 'ira', action: 'Жребий' }
  const first = send(roll).result.view.journal.at(-1).receipts[0].rolls
  const again = restored.session.dispatch('gm', { ...roll, sessionId: restored.session.view('gm').sessionId,
    revision: base.revision, requestId: 'roll' })
  assert.ok(again.ok)
  assert.equal(first.length, 1)
  assert.deepEqual(again.view.journal.at(-1).receipts[0].rolls, first)
})

test('У генераторов устойчивые ID, только новые рецепты и нужные картинки. Отмена библиотеки не редактирует шаблон автора', () => {
  const p = bridge()
  p.campaign.generators = [presetGenerator('cave')]
  const { model, build } = setup(p)
  const old = structuredClone(p.campaign.generators)
  const recipe = presetGenerator('forest')
  recipe.entities[0].source = 'ira'
  recipe.entities[0].portrait = 'face'
  recipe.backgrounds = [{ asset: 'bg', weight: 100 }, { asset: 'face', weight: 0 }]
  const secret = recipe.entities[0].secret
  const fixed = { ...presetGenerator('ruins'), id: 'ruins.v2' }
  const recipes = [...old, recipe, fixed]
  assert.equal(model.library({ templates: recipes, author }), true)
  const first = model.preview()
  assert.equal(first.generators.length, 2)
  assert.deepEqual(first.assetIds, ['bg', 'face'])
  assert.deepEqual(first.suggestedIds, [{ name: recipe.name, id: first.generators[0].id }])
  assert.match(first.generators[0].id, /^generator_[0-9a-f]{16}$/)
  assert.equal(first.generators[1].id, 'ruins.v2')
  assert.ok(!JSON.stringify(first).includes(secret))
  assert.doesNotMatch(JSON.stringify(first), /"source"|"secret"|R0lGOD/)
  assert.ok(first.warnings.length)
  const staged = model.save()
  assert.equal(staged.changes[0].templates[1].entities[0].secret, secret)
  assert.throws(() => model.library({ templates: [fixed, { ...recipe, id: fixed.id }], author }))
  assert.deepEqual(model.save(), staged)
  recipes[1].name = 'Изменено в форме'
  first.generators[0].palette.length = 0
  assert.deepEqual(model.preview(), createSessionChanges(build, staged).preview())
  const plan = model.undo('library')
  assert.deepEqual(plan.templates, old)
  assert.equal(plan.op, 'reset')
  plan.templates[0].sites.pop()
  assert.deepEqual(build.generators, old)
  model.exclude('library', true)
  assert.throws(() => model.remove('library', plan.revision), /список|Список/)
  assert.deepEqual(model.preview().assetIds, [])
  assert.equal(model.library({ templates: old, author }), true)
  assert.equal(model.save(), undefined)
  model.library({ templates: [], author })
  assert.deepEqual(model.preview().generators, [])
  assert.ok(model.preview().warnings.length)
  const undo = model.undo('library')
  model.remove(undo.key, undo.revision)
  assert.equal(model.save(), undefined)
})

test('Образец NPC берёт исходные данные и правки цепочки копий без потерь здоровья, координат, инвентаря и статусов', () => {
  const p = bridge()
  p.assets = { art: image() }
  p.campaign.ui.entities.goblin.portrait = 'art'
  const type = p.rules.types.Страж
  type.fields.сумка = { type: 'List<String>', default: ['Личный жетон'] }
  type.fields.метка = { type: 'String', default: 'Рядовой' }
  type.statuses = { Оберег: { duration: 2, modifiers: [{ field: 'прочность', add: 2 }] } }
  const { model, session, send, view, build } = setup(p)
  send(set('goblin', 'метка', 'Караул'))
  send(assign)
  send(fight, 'a')
  send(shoot, 'a')
  assert.equal(view().entities.goblin.fields.щит, 4)
  send({ kind: 'apply', actor: 'goblin', status: 'Оберег' })
  const [first] = send({ kind: 'stamp', source: 'goblin', cells: [{ x: 7, y: 1 }] }).result.view.worldTools.created
  const group = value => ({ kind: 'batch', op: 'set', actors: [first], field: 'метка', value })
  send(group('Дозор'))
  send(group('Отменено'))
  send({ kind: 'undoBrush' })
  const [, second] = send({ kind: 'stamp', source: first, cells: [{ x: 8, y: 2 }] }).result.view.worldTools.created
  send(set(first, 'метка', 'Позже'))
  send({ kind: 'batch', op: 'erase', actors: [first] })
  send(set(second, 'секрет', 'Скрыто от читателя'))
  assert.equal(view().entities[second].fields.прочность, 8)
  const before = session.save()
  const key = model.capture({ id: second, view: view(), author, label: 'Дозорный' })
  assert.deepEqual(session.save(), before)
  const [{ id, kind, before: initial, after }] = model.list()
  assert.equal(kind, 'entity')
  assert.equal(initial, null)
  assert.notEqual(id, second)
  assert.equal(view().entities[id], undefined)
  assert.deepEqual(after, { type: 'Страж', fields: { x: 0, y: 0, прочность: 6, щит: 6, метка: 'Дозор' } })
  const preview = model.preview([key])
  assert.deepEqual(preview.entities, { [id]: after })
  assert.deepEqual(preview.ui.entities[id], { label: 'Дозорный', portrait: 'art' })
  assert.deepEqual(preview.assetIds, ['art'])
  assert.match(preview.warnings.join(' '), /координаты/)
  assert.doesNotMatch(JSON.stringify(preview), /copy_|Оберег|goblin|жетон|Скрыто|Отменено|Караул|Позже|R0lGOD/)
  assert.deepEqual(createSessionChanges(build, model.save()).preview(), preview)
  const draft = structuredClone(p)
  Object.assign(draft.campaign.entities, preview.entities)
  Object.assign(draft.campaign.ui.entities, preview.ui.entities)
  const gm = createSession(buildProject(draft)).view('gm')
  assert.equal(gm.entities[id].position, undefined)
  assert.equal(gm.entities[id].fields.щит, 6)
  const plan = model.undo(key)
  assert.deepEqual(plan, { key, kind: 'entity', revision: model.revision })
  model.remove(key, plan.revision)
  assert.equal(model.save(), undefined)
  assert.deepEqual(session.save(), before)
})

test('Смена редакции переносит правки отдельно от мира, отмена учитывает новый нижний слой', () => {
  const p = bridge()
  p.campaign.generators = [presetGenerator('cave')]
  const { build, session, model, send, view } = setup(p)
  send(set('ira', 'урон', 4))
  const key = model.capture({ id: 'goblin', view: view(), author, label: 'Дозорный' })
  model.exclude(key, true)
  model.library({ templates: [presetGenerator('forest')], author })
  const before = model.save()
  const original = session.save()
  const [parameter, copy] = model.list()
  const next = structuredClone(p)
  next.version = '1.1.0'
  next.campaign.generators = [presetGenerator('ruins')]
  next.campaign.entities.ira.fields.урон = 3
  next.campaign.ui.parameters[0].label = 'Новая цена победы'
  const edition = buildProject(next)
  const { state } = transferState(build, edition, original)
  const after = model.rebase(edition)
  assert.equal(after.revision, before.revision + 1)
  assert.equal(after.save().buildId, edition.id)
  assert.equal(after.list()[0].label, 'Новая цена победы')
  assert.equal(after.undo(parameter.key).command.value, 3)
  assert.equal(after.undo(parameter.key).expected, 4)
  assert.equal(model.undo(parameter.key).command.value, 2)
  assert.equal(after.list()[1].excluded, true)
  assert.deepEqual(after.list()[1].after, copy.after)
  assert.deepEqual(after.undo('library').templates, next.campaign.generators)
  assert.deepEqual(model.undo('library').templates, p.campaign.generators)
  assert.deepEqual(after.preview().entities, { ira: { fields: { урон: 4 } } })
  const bytes = encodeSave(edition, { ...state, sessionChanges: after.save() })
  const { sessionChanges, ...world } = decodeSave(bytes, edition)
  const resumed = createSession(edition, { state: world })
  assert.equal(resumed.view('gm').entities.ira.fields.урон, 4)
  assert.deepEqual(createSessionChanges(edition, sessionChanges).list(), after.list())
  assert.throws(() => createSessionChanges(build, sessionChanges), /сборка/)
  after.exclude(key, false)
  assert.equal(model.list()[1].excluded, true)

  next.campaign.entities.ira.fields.урон = 4
  next.campaign.generators = [presetGenerator('forest')]
  const same = model.rebase(buildProject(next))
  assert.deepEqual(same.list().map(r => r.key), [key])
  assert.deepEqual(same.preview().entities, {})
  for (const [edit, reason] of [
    [draft => { draft.id = 'other' }, /кампании/],
    [draft => { draft.campaign.ui.parameters.shift() }, /не открыт/],
    [draft => { draft.rules.types.Путник.fields.урон.max = 3 }, /границ/],
    [draft => { draft.campaign.entities[copy.id] = copy.after }, /уже занят/],
    [draft => { draft.campaign.scene.hidden.push('goblin') }, /Скрытый/],
  ]) {
    const draft = structuredClone(p)
    edit(draft)
    const incompatible = buildProject(draft)
    assert.throws(() => model.rebase(incompatible), reason)
    assert.deepEqual(model.save(), before)
    assert.deepEqual(session.save(), original)
  }
})

test('Автоматическое сужение границы при set не подменяет заданное ГМом число', () => {
  const p = bridge()
  p.rules.types.Путник.triggers.Смена = {
    event: 'change', field: 'силы', when: 'self.силы == 3 && self.запас == 4', do: ['self.запас = 2'],
  }
  p.campaign.ui.parameters.push({ id: 'ira', field: 'запас' })
  const { model, send, view, build } = setup(p)
  const before = view()
  const event = send(set('ira', 'силы', 3))
  assert.equal(view().entities.ira.fields.силы, 2)
  assert.equal(view().entities.ira.fields.запас, 2)
  assert.equal(model.list()[0].after, 3)
  assert.deepEqual(model.preview().entities, { ira: { fields: { силы: 3 } } })
  const withBefore = createSessionChanges(build)
  assert.equal(withBefore.record({ ...event, before }), true)
  assert.deepEqual(withBefore.save(), model.save())
  const limited = view()
  const excess = send(set('ira', 'силы', 20))
  assert.equal(withBefore.record({ ...excess, before: limited }), true)
  assert.equal(withBefore.list()[0].after, 2)
  assert.deepEqual(withBefore.save(), model.save())
})

test('PK-16. После передачи роли по TLS меняет параметр только текущий ведущий, подпись берёт хост', async t => {
  const { build, session, model } = setup()
  const owner = createRunnerService(), guest = createRunnerService()
  t.after(() => { guest.close(); owner.close() })
  const password = randomUUID()
  const untilRole = async role => {
    const end = Date.now() + 8000
    while (guest.status().view?.role !== role) {
      assert.ok(Date.now() < end, 'Переход роли не завершился')
      await wait(5)
    }
  }
  // Наблюдатель на границе доверенного движка, без подмены ответа и прав.
  owner.open({ ...session, dispatch(user, command) {
    const status = owner.status()
    const before = session.view(user)
    const result = session.dispatch(user, command)
    const leader = status.members.find(row => row.id === status.gmId)
    model.record({ user, command, before, result, author: leader.name })
    return result
  } }, build)
  const { endpoint } = await owner.host({ host: '127.0.0.1', port: 0, password, name: 'Хозяин' })
  const { me } = await guest.join({ ...endpoint, name: 'Вера', password })
  const change = set('ira', 'урон', 3)
  assert.equal((await guest.dispatch(change)).code, 'FORBIDDEN')
  assert.equal(model.save(), undefined)
  assert.ok(owner.dispatch({ kind: 'delegate', player: me }).ok)
  await untilRole('gm')
  assert.equal(owner.status().view.role, 'player')
  assert.equal(owner.dispatch(change).code, 'FORBIDDEN')
  assert.equal((await guest.dispatch(change)).ok, true)
  assert.equal(model.list()[0].author, 'Вера')
  assert.equal(model.list()[0].after, 3)
  const saved = model.save()
  assert.equal(owner.status().view.parameters, undefined)
  assert.doesNotMatch(JSON.stringify(owner.status()), /sessionChanges|sessionHistory|gm_template_|"excluded"/)
  assert.ok(owner.dispatch({ kind: 'delegate', player: owner.status().hostId }).ok)
  await untilRole('player')
  assert.equal((await guest.dispatch(set('ira', 'урон', 4))).code, 'FORBIDDEN')
  assert.equal(guest.status().view.parameters, undefined)
  assert.deepEqual(model.save(), saved)
  assert.deepEqual(createSessionChanges(build, saved).list(), model.list())
  assert.ok(owner.dispatch(change).ok)
  assert.equal(model.revision, 1)
  assert.equal(model.list()[0].author, 'Вера')
  assert.ok(owner.dispatch(set('ira', 'урон', 2)).ok)
  assert.equal(model.save(), undefined)
  assert.deepEqual(model.history().events.map(e => [e.op, e.author]), [['write', 'Вера'], ['remove', 'Хозяин']])
})

test('Выбор образца ограничен ролью и видимостью, обязательные связи переносим только на себя и общий объект', () => {
  const p = bridge()
  p.rules.types.Цех = { fields: { тариф: 2 } }
  p.campaign.entities.shop = { type: 'Цех' }
  p.rules.types.Страж.relations = { сосед: 'Страж', мастерская: 'Цех', друг: 'Путник?' }
  p.campaign.entities.goblin.relations = { сосед: 'goblin', мастерская: 'shop', друг: 'ira' }
  const { model, view, send } = setup(p)
  assert.throws(() => model.capture({ id: 'goblin', view: view('a'), author }), /ведущий/)
  assert.throws(() => model.capture({ id: 'ira', view: view(), author }), /обязательной связи/)
  assert.throws(() => model.capture({ id: 'goblin', view: view(), author, away: true }), /кампании/)
  assert.equal(model.save(), undefined)
  const key = model.capture({ id: 'goblin', view: view(), author })
  const [{ id, after: template, warnings }] = model.list()
  assert.deepEqual(template.relations, { сосед: id, мастерская: 'shop' })
  assert.match(warnings.join(' '), /связи/)
  assert.deepEqual(model.preview([key]).entities[id].relations, template.relations)
  const saved = model.save()
  send({ kind: 'hide', actor: 'shop', hidden: true })
  assert.throws(() => model.capture({ id: 'goblin', view: view(), author }), /обязательной связи/)
  send({ kind: 'hide', actor: 'goblin', hidden: true })
  assert.throws(() => model.capture({ id: 'goblin', view: view(), author }), /открытый/)
  assert.deepEqual(model.save(), saved)
  const other = structuredClone(p)
  other.campaign.scene.hidden.push('shop')
  assert.throws(() => model.rebase(buildProject(other)), /обязательной связи/)
  const atlas = setup(ship())
  for (const id of ['crate', 'key', 'station', 'tunnel'])
    assert.throws(() => atlas.model.capture({ id, view: atlas.view(), author }), /открытый|Скрытый/)
  assert.equal(atlas.model.save(), undefined)
})

test('Перед восстановлением проверяются адрес, схема, тип, источник, бюджет, закрытые поля и ссылки', () => {
  const { build, model, send, view } = setup()
  send(set('ira', 'урон', 3))
  model.capture({ id: 'goblin', view: view(), author })
  model.library({ templates: [presetGenerator('forest')], author })
  const original = model.save()
  const check = (edit, pattern) => {
    const saved = structuredClone(original)
    const [param, copy, library] = saved.changes
    edit(saved, param, copy, library)
    assert.throws(() => createSessionChanges(build, saved), pattern)
    assert.deepEqual(model.save(), original)
  }
  check(s => { s.version = 2 }, /сборка/)
  check(s => { s.buildId += '0' }, /сборка/)
  check(s => { s.revision = 2 }, /редакция/)
  check(s => { s.revision = Number.MAX_SAFE_INTEGER }, /редакции/)
  check(s => { s.changes.length = 0 }, /редакция/)
  check((s, p) => { s.revision++; s.changes.push(p) }, /Повтор/)
  check((s, p) => { p.kind = 'pack' }, /вид/)
  check((s, p) => { p.id = '__proto__' }, /ID/)
  check((s, p) => { p.field = 'запас' }, /не открыт/)
  check((s, p) => { p.author = 'А'.repeat(257) }, /длиной/)
  check((s, p) => { p.author = 'А\nБ' }, /строку/)
  check((s, p) => { p.value = '3' }, /тип/)
  check((s, p) => { p.value = 12 }, /границ/)
  check((s, p) => { p.value = 2 }, /лишняя/)
  check((s, p) => { p.excluded = 0 }, /исключение/)
  check((s, p) => { p.before = 1 }, /неизвестное/)
  check((s, p, c) => { c.id = 'ira' }, /уже занят/)
  check((s, p, c) => { c.origin = 'unknown' }, /Скрытый/)
  check((s, p, c) => { c.template.fields.x = 2 }, /закрытое/)
  check((s, p, c) => { c.template.fields.секрет = 'Записка' }, /закрытое/)
  check((s, p, c) => { c.template.relations = { личный: 'ira' } }, /связь/)
  check((s, p, c) => { c.template.statuses = {} }, /неизвестное/)
  check((s, p, c) => { c.template.fields.щит = 42 }, /границы/)
  check((s, p, c, l) => { l.templates[0].backgrounds = [{ asset: 'a', weight: 34, data: 'байты' }] }, /неизвестное/)
  check((s, p, c, l) => { l.templates[0].entities[0].source = 'unknown' }, /ссылк|объект|ID|найден/)
  check(s => { s.extra = JSON.parse('{"__proto__":{}}') }, /__proto__/)
  check(s => { s.extra = Array(limits.nodes + 1) }, /плотный/)
  check(s => { s.extra = Array(64).fill('a'.repeat(Math.ceil(limits.fileBytes / 64))) }, /большой документ/)
  check(s => { s.extra = s }, /уровней/)
  let read = false
  check((s, p) => Object.defineProperty(p, 'value', { get() { read = true; return 3 } }), /свойства/)
  assert.equal(read, false)

  const saved = model.save()
  const restored = createSessionChanges(build, saved)
  saved.changes[0].value = 4
  restored.list()[1].after.fields.щит = 0
  restored.preview().entities.ira.fields.урон = 2
  restored.save().changes[2].templates[0].name = 'Не менять'
  assert.throws(() => restored.preview(['устаревший ключ']), /Обновите/)
  assert.deepEqual(restored.save(), original)
  assert.deepEqual(restored.preview(), model.preview())
})

test('PK-27 и PK-31 со стороны Engine. Фоны и портреты в проекциях и пакете зависят только от ID', () => {
  const p = ship()
  const labels = ['face', 'privateFace', 'deckArt', 'holdArt', 'pierArt']
  p.assets = Object.fromEntries(labels.map(id => [id, image()]))
  p.rules.grid = 'both'
  p.campaign.ui.entities.ira.portrait = 'face'
  p.campaign.ui.entities.crate.portrait = 'privateFace'
  p.campaign.scene.map.background = 'deckArt'
  const { hold, pier } = p.campaign.scene.atlas.boards
  hold.map.grid = 'hex'
  hold.map.background = 'holdArt'
  pier.map.background = 'pierArt'
  const build = buildProject(p)
  const assets = {}
  for (const id of labels) Object.defineProperty(assets, id, {
    enumerable: true, get() { assert.fail('Байты не должны читаться для ' + id) },
  })
  const locked = { ...build, assets }
  const session = createSession(locked)
  const model = createSessionChanges(locked)
  const template = presetGenerator('cave')
  template.backgrounds = [{ asset: 'holdArt', weight: 100 }]
  model.library({ templates: [template], author })
  assert.deepEqual(model.preview().assetIds, ['holdArt'])
  const send = cmd => {
    const { sessionId, revision } = session.view('gm')
    const result = session.dispatch('gm', { ...cmd, sessionId, revision, requestId: randomUUID() })
    assert.ok(result.ok, result.message)
  }
  send(assign)
  assert.equal(session.view('a').entities.ira.portrait, 'face')
  for (const board of ['deck', 'hold', 'pier', 'hold', 'deck', 'pier', 'deck']) {
    send(set('station', 'место', board))
    const gm = session.view('gm'), player = session.view('a')
    assert.equal(gm.map.background, board + 'Art')
    assert.equal(player.map.background, board === 'pier' ? 'pierArt' : undefined)
    assert.doesNotMatch(JSON.stringify(player), /holdArt|deckArt|sessionChanges/)
    if (board !== 'hold') assert.doesNotMatch(JSON.stringify(player), /privateFace/)
    assert.doesNotMatch(JSON.stringify(gm), /base64|portrait\.gif|R0lGOD/)
  }
  const state = { ...session.save(), sessionChanges: model.save() }
  const bytes = encodeSave(build, state)
  assert.equal(bytes.includes(image().data), false)
  const { sessionChanges, ...world } = decodeSave(bytes, build)
  const restored = createSession(locked, { state: world })
  assert.deepEqual(restored.save(), { ...session.save(), pending: ['ira'] })
  assert.equal(restored.view('a').map.background, undefined)
  assert.deepEqual(createSessionChanges(locked, sessionChanges).preview(), model.preview())
  const incomplete = structuredClone(build)
  delete incomplete.assets.holdArt
  assert.throws(() => createSession(incomplete), { code: 'MAP' })
})

test('Источник параметра определяется по полю или его умолчанию, даже если у пакета ID rules', () => {
  const p = bridge()
  p.pack_format = 2
  p.packs = [{ format: 2, id: 'rules', version: '1', entities: { ira: { fields: { силы: 3 } } } }]
  const { model, send } = setup(p)
  send(set('ira', 'урон', 4))
  const origin = m => {
    const [item] = m.list()
    return [item.before, item.sourceKind, item.source]
  }
  assert.deepEqual(origin(model), [2, 'rules', '$rules'])
  p.campaign.rules = { types: { Путник: { fields: { урон: { default: 3 } } } } }
  assert.deepEqual(origin(model.rebase(buildProject(p))), [3, 'campaign', 'campaign'])
  p.packs[0].entities.ira.fields.урон = 1
  // The field's lower bound is 2. Clamping does not change who supplied it.
  assert.deepEqual(origin(model.rebase(buildProject(p))), [2, 'pack', 'rules'])
  p.campaign.entities.ira.fields.урон = 2
  assert.deepEqual(origin(model.rebase(buildProject(p))), [2, 'campaign', 'campaign'])
})

test('Смена приоритета у пакетов меняет источник именно поля, даже если координаты задала кампания', () => {
  const p = bridge()
  p.pack_format = 2
  p.packs = [2, 3].map(урон => ({
    format: 2, id: 'damage.' + урон, version: '1', priority: урон, conflict_policy: 'fluid',
    entities: { ira: { fields: { урон } } },
  }))
  const { build, model, session, send } = setup(p)
  assert.equal(build.origins.ira, 'campaign')
  send(set('ira', 'урон', 4))
  const [first] = model.list()
  assert.equal(first.source, 'damage.3')
  assert.equal(first.before, 3)
  const target = buildProject({ ...p, pack_settings: { 'damage.2': { priority: 10 } } })
  const { state } = transferState(build, target, session.save())
  const next = model.rebase(target)
  assert.equal(next.list()[0].source, 'damage.2')
  assert.equal(next.undo(first.key).command.value, 2)
  assert.equal(model.undo(first.key).command.value, 3)
  const passed = createSession(target, { state })
  assert.equal(passed.view('gm').entities.ira.fields.урон, 4)
  assert.equal(next.preview().entities.ira.fields.урон, 4)
  assert.equal(p.pack_settings, undefined)
  const rules = structuredClone(p)
  rules.packs = [{ format: 2, id: 'default', version: '2', rules: { types: {
    Путник: { fields: { урон: { default: 3 } } },
  } } }]
  const defaults = model.rebase(buildProject(rules))
  assert.equal(defaults.list()[0].before, 3)
  assert.equal(defaults.list()[0].source, 'default')
})

test('PK-15. Обычный пакет с образцом, изменением параметра, рецептом и фоном открывается в другой совместимой кампании', () => {
  const p = bridge()
  p.assets = { art: image(), bg: image(), unused: image() }
  p.campaign.ui.entities.goblin.portrait = 'art'
  const { build, view, model, send } = setup(p)
  send(set('ira', 'урон', 3))
  send(set('goblin', 'секрет', 'Пароль поста'))
  send(assign)
  send(fight, 'a')
  send(shoot, 'a')
  assert.equal(view().entities.goblin.fields.щит, 3)
  const key = model.capture({ id: 'goblin', view: view(), author, label: 'Дозорный' })
  const { id } = model.list().find(row => row.key === key)
  const recipe = presetGenerator('forest')
  recipe.backgrounds = [{ asset: 'bg', weight: 100 }]
  recipe.entities[0].secret = 'Тайна вылазки'
  recipe.entities[0].source = 'ira'
  model.library({ templates: [recipe], author })
  const { entities, ui, generators, assetIds } = model.preview()
  const assets = Object.fromEntries(assetIds.map(id => [id, build.assets[id]]))
  const pack = decodePack(encodePack({
    format: 2, id: 'post', version: '1.0', conflict_policy: 'fluid', entities, ui, generators, assets,
  }))
  assert.deepEqual(Object.keys(pack.assets).sort(), ['art', 'bg'])
  assert.doesNotMatch(JSON.stringify(pack), /Пароль поста|Тайна вылазки|sessionId|journal|unused|Ольга/)
  const fresh = bridge()
  fresh.pack_format = 2
  fresh.id = 'other-bridge'
  fresh.packs = [pack]
  const target = buildProject(fresh)
  const next = createSession(target).view('gm')
  assert.equal(next.entities.ira.fields.урон, 3)
  assert.equal(next.entities.goblin.fields.щит, 6)
  assert.equal(next.entities[id].fields.щит, 6)
  assert.equal(next.entities[id].position, undefined)
  assert.equal(next.entities[id].portrait, 'art')
  assert.equal(next.entities[id].label, 'Дозорный')
  assert.equal(target.generators[0].id, generators[0].id)
  assert.equal(target.generators[0].backgrounds[0].asset, 'bg')
  assert.equal(target.assets.bg.data, p.assets.bg.data)
  assert.equal(next.journal.length, 0)
})

test('Перенос сохраняет состав снимка и не расширяет доступ к скрытым параметрам и обязательным ссылкам', () => {
  const p = bridge()
  const { model, view } = setup(p)
  model.capture({ id: 'goblin', view: view(), author })
  const before = model.preview()
  const more = structuredClone(p)
  more.rules.types.Страж.fields.новое = 'Добавлено в новой редакции'
  const next = buildProject(more)
  const rebased = model.rebase(next)
  assert.deepEqual(rebased.preview(), before)
  assert.deepEqual(createSessionChanges(next, rebased.save()).preview(), before)
  const hidden = bridge()
  hidden.campaign.scene.hidden.push('goblin')
  const gm = setup(hidden)
  gm.send(set('goblin', 'щит', 5))
  assert.ok(gm.model.preview().warnings.length)
  assert.throws(() => gm.model.rebase(buildProject(p)), /Расширен доступ/)
  const terrain = bridge()
  terrain.rules.types.Страж.relations = { мост: 'Берег' }
  terrain.campaign.entities.goblin.relations = { мост: 'shore' }
  const risky = setup(terrain)
  assert.throws(() => risky.model.capture({ id: 'goblin', view: risky.view(), author }), /обязательной связи/)
  assert.equal(risky.model.save(), undefined)
})

test('Шаблон вне доски сохраняет одноимённое текстовое поле и не несёт ID личной вещи', () => {
  const p = ship()
  p.rules.types.Табличка = { fields: { x: { type: 'String' }, ссылка: { type: 'String', default: '' } } }
  p.campaign.entities.sign = { type: 'Табличка', fields: { x: 'Часы приёма' } }
  p.campaign.ui.parameters = [{ id: 'sign', field: 'ссылка' }]
  const { view, send, model, build } = setup(p)
  send(set('sign', 'ссылка', 'key'))
  const key = model.capture({ id: 'sign', view: view(), author, label: 'Расписание' })
  const [parameter, copy] = model.list()
  assert.ok(parameter.warnings.length)
  assert.deepEqual(copy.after.fields, { x: 'Часы приёма' })
  assert.equal(copy.warnings.length, 0)
  assert.doesNotMatch(JSON.stringify(model.preview([key])), /"key"|координаты/)
  const restored = createSessionChanges(build, model.save())
  assert.deepEqual(restored.preview([key]), model.preview([key]))
})
