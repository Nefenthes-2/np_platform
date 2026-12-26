import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { createRunnerService } from '../packages/runner/index.js'
import { buildProject, decodeProject, decodeSave, encodeProject } from '../packages/project/index.js'
import { gameController } from '../desktop/game.js'
import { example } from '../desktop/examples.js'
import { documentActions } from '../desktop/documents.js'
import { browserTable } from '../web/table.js'
import { signalEdition } from '../desktop/signal-demo.js'

async function open(t, key) {
  const game = gameController()
  t.after(() => game.close())
  game.play(await example(key), { seed: 175 })
  return game
}

function act(game, actor, action, args = {}) {
  const result = game.table.dispatch({ kind: 'action', actor, action, args })
  assert.equal(result.ok, true, result.message)
  return result.view
}

function craft(game) {
  const p = game.project()
  p.version = '1.1.0'
  p.rules.types.Мастер.fields.слава = { type: 'Number', default: 1 }
  p.rules.types.Мастер.actions = { Награда: { do: ['self.слава += 1'] } }
  p.rules.functions.рейтинг.calc = 'мастер.опыт * 3 + мастер.слава'
  p.campaign.entities.печать = { type: 'Пропуск', relations: { owner: null } }
  return p
}

test('Пропуск уже передан. Меняем формулу, добавляем действие и предмет, переносим статус, сохраняем и возвращаем обе позиции', async t => {
  const game = await open(t, 'workshop')
  for (const cmd of [
    { kind: 'set', actor: 'карта', field: 'owner', value: 'б' },
    { kind: 'apply', actor: 'б', status: 'Бонус' },
  ]) assert.equal(game.table.dispatch(cmd).ok, true)
  const before = act(game, 'б', 'Работа.Показать')
  const old = game.download()
  const original = game.editionInfo().current
  const draft = craft(game)
  const files = documentActions({ choose: () => null }, game)
  assert.equal(await files.compareFile(), null)
  const plan = await files.compareDraft(draft)
  assert.equal(plan.from.revision, 3)
  assert.equal(plan.changes.added, 1)
  assert.ok(plan.changes.values.some(line => line.includes('Пропуск · уровень')))
  assert.deepEqual(game.download(), old)
  draft.rules.functions.рейтинг.calc = '1'
  const first = (await files.applyEdition(plan.token)).view
  assert.notEqual(first.sessionId, before.sessionId)
  assert.equal(first.revision, before.revision)
  assert.equal(first.entities.карта.fields.owner, 'б')
  assert.equal(first.entities.карта.fields.уровень, 31)
  assert.equal(first.entities.б.fields.энергия, 2)
  assert.deepEqual(first.entities.б.statuses, before.entities.б.statuses)
  assert.equal(game.dirty, true)
  assert.deepEqual(game.editionInfo().previous, original)
  const last = act(game, 'б', 'Награда')
  assert.equal(last.entities.карта.fields.уровень, 32)
  const after = game.download()
  const changed = decodeProject(encodeProject(game.project()), 'game.npprj')
  assert.throws(() => game.restore(old), { code: 'BUILD_MISMATCH' })
  game.applyEdition(game.comparePrevious().token)
  assert.deepEqual(game.download(), old)
  game.applyEdition(game.comparePrevious().token)
  assert.deepEqual(game.download(), after)
  game.play(changed)
  assert.equal(game.editionInfo().previous, null)
  assert.equal(game.restore(after).view.entities.карта.fields.уровень, 32)
})

test('Автор задал стартовую константу в новой редакции. После следующей правки остаётся значение партии', async t => {
  const game = await open(t, 'workshop')
  act(game, 'а', 'Работа.Показать')
  const source = game.project()
  source.rules.types.Мастер.fields.база = { calc: 'self.опыт * 10', constant: true }
  source.rules.entities.а.constants = { база: 222 }
  const first = game.compareEdition(source)
  assert.ok(first.changes.values.some(s => s.includes('база') && s.includes('222')))
  assert.equal(game.applyEdition(first.token).view.entities.а.fields.база, 222)
  source.rules.entities.а.constants.база = 999
  const second = game.compareEdition(source)
  assert.equal(game.applyEdition(second.token).view.entities.а.fields.база, 222)
  assert.equal(game.restore(game.download()).view.entities.а.fields.база, 222)
})

test('Уточнение задания отображается до подтверждения, даже когда номер версии не изменился', async t => {
  const game = await open(t, 'workshop')
  const draft = game.project()
  draft.description = 'Передайте пропуск второму мастеру.'
  const proposal = game.compareEdition(draft)
  assert.equal(proposal.edits.count, 1)
  assert.match(proposal.edits.names[0], /Описание кампании/)
  assert.equal(proposal.changes.affected, 0)
  assert.equal(game.applyEdition(proposal.token).view.description, draft.description)
})

test('Позывной курьера совпал с ID нового персонажа. Подпись остаётся текстом и после загрузки', async t => {
  const game = await open(t, 'parcel')
  act(game, 'ira', 'Подпись', { имя: 'Сокол' })
  const before = game.download()
  game.restore(before)
  const draft = game.project()
  draft.campaign.entities.Сокол = structuredClone(buildProject(draft).script.entities.postman)
  const plan = game.compareEdition(draft)
  const added = game.applyEdition(plan.token).view.entities
  assert.equal(added.ira.fields.позывной, 'Сокол')
  assert.equal(added.Сокол.type, added.postman.type)
  const next = game.download()
  assert.equal(game.restore(next).view.entities.ira.fields.позывной, 'Сокол')
  assert.deepEqual(game.table.save().journal[0].refs, ['ira'])
  assert.deepEqual(game.download(), next)
})

test('При сравнении прошёл ход. Старое подтверждение и сообщение с прошлой сессии отклонены', async t => {
  const game = await open(t, 'workshop')
  const first = game.compareEdition(craft(game))
  const { sessionId, revision } = act(game, 'а', 'Работа.Показать')
  assert.throws(() => game.applyEdition(first.token), /изменилась/)
  const before = game.table.save()
  const copy = game.compareEdition(craft(game))
  const second = game.compareEdition(craft(game))
  assert.throws(() => game.applyEdition(copy.token))
  assert.deepEqual(game.table.save(), before)
  game.applyEdition(second.token)
  assert.throws(() => game.applyEdition(second.token))
  const stale = game.table.dispatch({ sessionId, revision, requestId: 'old', kind: 'action',
    actor: 'а', action: 'Работа.Показать', args: {} })
  assert.equal(stale.code, 'SESSION')
  assert.equal(game.table.status().view.entities.а.fields.энергия, 2)
})

test('Ошибка переноса. Текущее значение не обрезается новым максимумом, закрытый стол не открывает поля', async t => {
  const game = await open(t, 'workshop')
  const project = game.project()
  project.campaign.ui.fields = { Мастер: { энергия: { visibility: 'gm' } } }
  game.play(project)
  assert.equal(game.table.dispatch({ kind: 'set', actor: 'а', field: 'энергия', value: 17 }).ok, true)
  const previous = game.download()
  const reject = [
    [p => { p.id = 'workshop-other' }, /Другой проект/],
    [p => { p.campaign.scene.participants.reverse() }, /participants/],
    [p => { p.rules.types.Мастер.fields.энергия.max = 8 }, /энергия/],
    [p => { delete p.campaign.ui.fields }, /доступ/],
    [p => { p.rules.types.Пропуск.relations.owner = 'Мастер' }, /owner/],
    [p => { delete p.rules.entities.б }, /participants/],
    [p => { delete p.rules.entities.карта; delete p.campaign.ui.entities.карта }, /Объект «карта»/],
  ]
  for (const [modify, reason] of reject) {
    const changed = game.project()
    modify(changed)
    assert.throws(() => game.compareEdition(changed), reason)
    assert.deepEqual(game.download(), previous)
    assert.equal(game.editionInfo().previous, null)
  }
  assert.equal(act(game, 'а', 'Работа.Показать').entities.а.fields.энергия, 16)
})

test('Смена подписей и закрытие истории действия сохраняют результат, прежний журнал доступен при возврате', async t => {
  const game = await open(t, 'workshop')
  const action = 'Работа.Показать'
  const original = act(game, 'а', action)
  const bytes = game.download()
  const p = game.project()
  p.campaign.ui.entities.а.label = 'Марина'
  p.campaign.ui.actions[action].label = 'Предъявить карту'
  const compare = game.compareEdition(p)
  assert.deepEqual(game.download(), bytes)
  const updated = game.applyEdition(compare.token).view.journal[0]
  assert.equal(updated.text, 'Марина — Предъявить карту')
  assert.equal(updated.public.text, updated.text)
  assert.deepEqual(updated.receipts, original.journal[0].receipts)
  game.applyEdition(game.comparePrevious().token)
  assert.deepEqual(game.download(), bytes)
  p.campaign.ui.actions[action].visibility = 'gm'
  const hidden = game.applyEdition(game.compareEdition(p).token).view.journal[0]
  assert.equal(hidden.public, undefined)
  assert.equal(hidden.text, updated.text)
  assert.deepEqual(game.restore(game.download()).view.journal[0], hidden)
})

test('В таверне меняем порядок расчёта силы удара. В следующем укусе те же кости и та же очередь', async t => {
  const game = await open(t, 'barfight')
  const move = (x, y) => act(game, 'human', 'Move.Walk', { x, y })
  move(2, 2)
  move(2, 3)
  const result = game.table.dispatch({ kind: 'endTurn', actor: 'human' })
  assert.equal(result.view.turns.current, 'goblin')
  const version = game.project()
  const receipt = () => act(game, 'goblin', 'Attack.Bite', { target: 'human' }).journal.at(-1).receipts[0]
  const desired = gameController()
  t.after(() => desired.close())
  desired.play(version)
  desired.restore(game.download())
  const original = act(desired, 'goblin', 'Attack.Bite', { target: 'human' }).journal.at(-1).receipts[0]
  version.rules.types.Animate.fields.ATK.calc = '2 + floor(self.STR / 3)'
  const upgrade = game.compareEdition(version)
  const applied = game.applyEdition(upgrade.token).view
  assert.deepEqual(applied.turns, result.view.turns)
  assert.deepEqual(applied.journal, result.view.journal)
  const next = receipt()
  assert.deepEqual(next.rolls, original.rolls)
  assert.notDeepEqual(next.changes, original.changes)
})

test('Клиенты остаются в комнате, сохраняют чат. Видимость, вещи и назначение каждого проверяются снова', async t => {
  const game = await open(t, 'expedition')
  const password = randomUUID()
  const { endpoint } = await game.table.host({ host: '127.0.0.1', port: 0, password })
  const a = createRunnerService(), b = createRunnerService()
  t.after(() => { a.close(); b.close() })
  const one = await a.join({ ...endpoint, name: 'Оля', password })
  const two = await b.join({ ...endpoint, name: 'Юра', password })
  const sync = async () => {
    const wanted = game.table.status().view
    for (const guest of [a, b]) {
      const until = Date.now() + 7000
      while (true) {
        const { connection, view } = guest.status()
        assert.equal(connection, 'client')
        if (view.sessionId === wanted.sessionId && view.revision === wanted.revision) break
        if (Date.now() > until) assert.fail('Изменение не дошло до гостя')
        await wait(10)
      }
    }
  }
  async function assign() {
    for (const [actor, player] of [['ira', one.me], ['lev', two.me]])
      assert.equal(game.table.dispatch({ kind: 'assign', actor, player }).ok, true)
    await sync()
  }
  await assign()
  await a.sendChat('Проверим линзу')
  assert.equal((await a.dispatch({ kind: 'action', actor: 'ira', action: 'Надеть', args: { цель: 'scope' } })).ok, true)
  await sync()
  const original = a.status().view
  const source = signalEdition(game.project())
  const plan = game.compareEdition(source)
  game.applyEdition(plan.token)
  await sync()
  assert.match(a.status().notice, /обновил правила/)
  assert.equal(a.status().me, one.me)
  assert.equal(b.status().me, two.me)
  assert.equal(a.status().chat.at(-1).text, 'Проверим линзу')
  assert.equal(a.status().view.entities.ira, undefined)
  assert.equal((await b.dispatch({ kind: 'applyEdition', token: plan.token })).code, 'FORBIDDEN')
  assert.throws(() => b.save())
  await assign()
  assert.equal(a.status().notice, '')
  assert.equal(a.status().view.entities.ira.fields.ракеты, 2)
  assert.equal(a.status().view.parameters, undefined)
  assert.equal(b.status().view.parameters, undefined)
  assert.ok(a.status().view.entities.ira.panels.find(p => p.id === 'gear').rows.some(r => r.actions?.includes('Сигнал')))
  assert.equal(b.status().view.entities.flare, undefined)
  assert.equal(b.status().view.entities.lev.fields.ракеты, undefined)
  assert.equal(a.status().view.entities.ira.fields.надето, 'scope')
  assert.equal(b.status().view.entities.scope, undefined)
  assert.deepEqual(a.status().view.map.fog.rows, original.map.fog.rows)
  assert.equal((await a.dispatch({ kind: 'action', actor: 'lev', action: 'Идти', args: { x: 8, y: 48 } })).ok, false)
  const flare = { kind: 'action', actor: 'ira', action: 'Сигнал', args: {} }
  assert.equal((await a.dispatch(flare)).ok, true)
  await sync()
  assert.equal(a.status().view.entities.ira.fields.зрение, 15)
  assert.equal(a.status().view.entities.ira.fields.ракеты, 1)
  assert.equal(b.status().view.entities.flare, undefined)
  const denied = await a.dispatch({ kind: 'clear', actor: 'ira', status: 'Подсветка' })
  assert.equal(denied.code, 'FORBIDDEN')
  assert.equal(game.table.status().view.entities.ira.fields.зрение, 15)
  assert.equal((await a.dispatch(flare)).ok, false)
  assert.equal((await b.dispatch({ ...flare, actor: 'lev' })).ok, false)
  assert.equal(game.table.status().view.entities.flare.fields.заряды, 1)
  game.applyEdition(game.comparePrevious().token)
  await sync()
  assert.equal(a.status().view.entities.ira, undefined)
  await assign()
  assert.equal(a.status().view.entities.ira.fields.ракеты, undefined)
  assert.deepEqual(a.status().view.map.fog.rows, original.map.fog.rows)
})

test('На дороге после пяти шагов загружаем остаток подсветки и передаём ракетницу другому герою', async t => {
  const game = await open(t, 'expedition')
  const road = signalEdition(game.project())
  const plan = game.compareEdition(decodeProject(encodeProject(road), 'edition.npprj'))
  game.applyEdition(plan.token)
  const lit = act(game, 'ira', 'Сигнал')
  assert.equal(lit.entities.ira.fields.зрение, 11)
  const walk = x => game.table.dispatch({ kind: 'route', action: 'Идти', actor: 'ira', args: { x, y: 47 } })
  assert.equal(walk(17).view.entities.ira.fields.сигнал, 1)
  const bytes = game.download()
  game.play(road)
  assert.equal(game.restore(bytes).view.entities.ira.fields.зрение, 11)
  const last = walk(18)
  assert.equal(last.ok, true)
  assert.equal(last.view.entities.ira.fields.зрение, 8)
  assert.deepEqual(last.view.entities.ira.statuses, {})
  const offer = game.table.dispatch({ kind: 'set', actor: 'flare', field: 'владелец', value: 'lev' })
  assert.equal(offer.ok, true, offer.message)
  assert.equal(offer.view.entities.ira.actions.some(a => a.name === 'Сигнал'), false)
  assert.equal(offer.view.entities.lev.fields.ракеты, 1)
  const fired = act(game, 'lev', 'Сигнал')
  assert.equal(fired.entities.lev.fields.ракеты, 0)
  assert.equal(fired.entities.lev.fields.зрение, 10)
})

test('Ведущий меняет длительность следующего сигнала, гасит текущий и снимает вещь без новой редакции', async t => {
  const game = gameController()
  t.after(() => game.close())
  const files = documentActions({ confirm: () => true }, game)
  await files.example('expedition', 'play')
  const original = game.project()
  const before = game.download()
  game.restore(before)
  assert.ok((await files.editionInfo()).sample)
  const preview = await files.compareSample()
  assert.deepEqual(game.download(), before)
  const first = (await files.applyEdition(preview.token)).view
  assert.equal(first.parameters[0].min, 1)
  assert.equal(first.parameters[0].max, 12)
  assert.equal(first.parameters[1].field, 'запуск')
  const buildId = game.editionInfo().current.id
  assert.equal(buildId, buildProject(signalEdition(original)).id.slice(0, 10))
  assert.equal(game.editionInfo().sample, undefined)
  function gm(command) {
    const result = game.table.dispatch(command)
    assert.ok(result.ok, result.message)
    return result.view
  }
  const set = (field, value) => gm({ kind: 'set', actor: 'flare', field, value })
  const fire = () => act(game, 'ira', 'Сигнал').entities.ira.fields
  assert.equal(fire().сигнал, 6)
  assert.equal(set('длительность', 3).entities.ira.fields.сигнал, 6)
  assert.equal(set('запуск', false).entities.ira.fields.зрение, 11)
  const cleared = gm({ kind: 'clear', actor: 'ira', status: 'Подсветка' })
  assert.equal(cleared.entities.ira.fields.сигнал, 0)
  assert.equal(cleared.entities.ira.fields.зрение, 8)
  const disabled = game.download()
  assert.equal(game.table.dispatch({ kind: 'action', actor: 'ira', action: 'Сигнал', args: {} }).ok, false)
  assert.deepEqual(game.download(), disabled)
  assert.equal(game.restore(disabled).view.entities.flare.fields.заряды, 1)
  assert.equal(set('владелец', null).entities.ira.actions.some(a => a.name === 'Сигнал'), false)
  set('владелец', 'ira')
  set('запуск', true)
  assert.equal(fire().сигнал, 3)
  assert.equal(game.editionInfo().current.id, buildId)
  assert.equal(game.project().rules.types.Ракетница.fields.длительность.default, 6)
  game.play(original)
  await assert.rejects(files.compareSample(), /нет встроенного примера/)
})

test('Изменение награды на складе. Обе карты, следы разведки, заметка и следующий бросок сохраняются', async t => {
  const game = await open(t, 'parcel')
  const send = cmd => {
    const response = game.table.dispatch(cmd)
    assert.equal(response.ok, true, response.message)
    return response.view
  }
  send({ kind: 'assign', actor: 'ira', player: 'guest' })
  const walk = (x, y) => send({ kind: 'route', actor: 'ira', action: 'Идти', args: { x, y } })
  for (const action of ['Механик', 'Техника', 'Техника', 'Начать']) act(game, 'ira', action)
  walk(6, 4)
  walk(9, 4)
  act(game, 'ira', 'Перейти', { цель: 'gate' })
  walk(4, 5)
  walk(7, 5)
  send({ kind: 'mark', x: 8, y: 4, text: 'Остался сейф', shared: true })
  const before = game.table.save()
  assert.ok(before.boardExplored.depot.ira.length && before.boardExplored.yard.ira.length)
  const p = game.project()
  const reward = p.rules.types.Курьер.actions.Сдать.do
  const i = reward.indexOf('self.марки += 12')
  assert.notEqual(i, -1)
  reward[i] = 'self.марки += 14'
  p.rules.types.Курьер.fields.рейтинг = { calc: 'self.марки + 2' }
  const plan = game.compareEdition(p)
  const after = game.applyEdition(plan.token).view
  assert.deepEqual(after.entities.ira.position, { x: 7, y: 5 })
  assert.equal(after.map.board.id, 'depot')
  assert.deepEqual(game.table.save().boardExplored, before.boardExplored)
  assert.deepEqual(game.table.save().marks, before.marks)
  const roll = () => act(game, 'ira', 'Взять', { цель: 'safe' }).journal.at(-1).receipts[0].rolls
  const first = roll()
  assert.equal(first.length, 1)
  game.applyEdition(game.comparePrevious().token)
  assert.deepEqual(roll(), first)
  game.applyEdition(game.comparePrevious().token)
  walk(4, 5)
  walk(2, 4)
  act(game, 'ira', 'Перейти', { цель: 'door' })
  walk(6, 4)
  walk(3, 4)
  const returned = act(game, 'ira', 'Сдать', { цель: 'postman' })
  assert.equal(returned.entities.ira.fields.марки, 14)
  assert.equal(game.restore(game.download()).view.entities.ira.fields.рейтинг, 16)
})

test('У нового предмета числовой id, у героя появилось обязательное поле. Старый порядок сохранён', async t => {
  const game = await open(t, 'workshop')
  const p = game.project()
  p.rules.types.Мастер.fields.мастерская = { type: 'String' }
  p.rules.entities.а.fields = { мастерская: 'Южная' }
  p.rules.entities.б.fields.мастерская = 'Северная'
  p.campaign.entities['12'] = { type: 'Пропуск', relations: { owner: null } }
  const plan = game.compareEdition(p)
  game.applyEdition(plan.token)
  const snapshot = game.table.save()
  assert.deepEqual(snapshot.world.entityOrder, ['а', 'б', 'карта', '12'])
  const after = game.restore(game.download())
  assert.equal(after.view.entities.б.fields.мастерская, 'Северная')
  assert.deepEqual(game.table.save().world.entityOrder, snapshot.world.entityOrder)
})

test('В браузере обновление проекта и обе копии доступны только ведущему, откат не теряет следующую партию', async t => {
  const table = browserTable({})
  const guest = browserTable({ joinPort: 48011 })
  t.after(() => { table.close(); guest.close() })
  const key = () => table.snapshot().marker
  await table.call('example', 'workshop', key())
  const old = table.download(key())
  const source = decodeProject(table.project(key()), 'backup.npprj')
  const build = buildProject(source)
  decodeSave(old, build)
  source.rules.types.Мастер.fields.опыт = 16
  const bytes = encodeProject(source)
  const plan = await table.call('editionProject', bytes, key())
  for (const method of ['editionProject', 'editionInfo', 'comparePrevious', 'compareSample', 'applyEdition'])
    await assert.rejects(guest.call(method, method === 'applyEdition' ? plan.token : bytes, guest.snapshot().marker))
  assert.throws(() => guest.project(guest.snapshot().marker))
  assert.deepEqual(table.download(key()), old)
  await table.call('applyEdition', plan.token, key())
  assert.equal(table.snapshot().status.view.entities.а.fields.опыт, 5)
  const archive = decodeProject(table.project(key()), 'updated.npprj')
  assert.equal(archive.rules.types.Мастер.fields.опыт, 16)
  decodeSave(table.download(key()), buildProject(archive))
  const revert = await table.call('comparePrevious', null, key())
  await table.call('applyEdition', revert.token, key())
  assert.deepEqual(table.download(key()), old)
})
