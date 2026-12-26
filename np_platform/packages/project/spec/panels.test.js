import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createSession } from '../../engine/index.js'
import {
  buildProject, decodeProject, decodeSave, encodeSave, exportProject, importProject, readProject, writeProject,
} from '../index.js'
import { folder, sample } from './sample.js'

function postOffice() {
  const source = sample()
  const { types } = source.rules
  const { scene, ui, entities } = source.campaign
  scene.practice = ['вика']
  types.Работник.fields.весОтправления = 0
  types.Работник.fields.свободен = { type: 'Boolean', calc: 'self.силы > 0' }
  types.Работник.relations = { почта: 'Set<Письмо>', адресаты: 'List<Курьер>' }
  types.Письмо.fields = { вес: 1, содержание: 'Только для адресата' }
  types.Курьер.actions.Взвесить = {
    params: { письмо: 'Письмо' }, when: 'письмо.owner == self', do: ['self.весОтправления = письмо.вес'],
  }
  entities.вика.relations = { почта: ['письмо.1'], адресаты: ['ник'] }
  ui.fields.Письмо = { содержание: { visibility: 'gm' } }
  ui.fields.Работник.опыт = { compact: false }
  ui.fields.Работник.почта = { visibility: 'owner' }
  ui.actions.Взвесить = { input: { kind: 'entity', param: 'письмо' }, panelOnly: true, hint: 'Уточнить вес письма' }
  ui.actions.Передать.panelOnly = true
  ui.panels = {
    Работник: [{
      id: 'почта', label: 'Доставка', when: 'свободен',
      rows: [
        { title: 'Отправления', text: 'Взвесьте письмо и выберите адресата', fields: ['силы', 'опыт', 'заметка'] },
        { each: 'почта', when: 'свободен', fields: ['вес', 'содержание'], actions: ['Взвесить'] },
        { each: 'адресаты', fields: ['опыт'], actions: ['Передать'] },
      ],
    }],
  }
  return source
}

function send(session, user, command) {
  const { sessionId, revision } = session.view(user)
  const result = session.dispatch(user, { sessionId, revision, requestId: revision + 1, ...command })
  assert.ok(result.ok, result.message)
  return result.view
}

function assign(session) {
  send(session, 'gm', { kind: 'assign', actor: 'вика', player: 'anna' })
  return session.view('anna').entities.вика
}

test('Вкладка доставки переносится в .npprj, показывает почту владельцу и запускает действие с письмом', async t => {
  const source = postOffice()
  const file = join(await folder(t), 'Доставка.npprj')
  await exportProject(file, source)
  const web = buildProject(decodeProject(await readFile(file), 'Доставка.npprj'))
  const desktop = buildProject(await importProject(file))
  assert.deepEqual(web, desktop)
  assert.deepEqual(web.ui.panels, source.campaign.ui.panels)
  assert.deepEqual(web.scene.practice, ['вика'])
  assert.deepEqual(web.ui.fields.Курьер.опыт, { compact: false })

  const session = createSession(web)
  const hero = assign(session)
  assert.equal(hero.fieldInfo.опыт.compact, false)
  const action = hero.actions.find(a => a.name === 'Взвесить')
  assert.equal(action.panelOnly, true)
  assert.equal(action.hint, 'Уточнить вес письма')
  assert.equal(hero.panels[0].id, 'почта')
  const [header, letter, contact] = hero.panels[0].rows
  assert.deepEqual(header.fields, ['силы', 'опыт'])
  assert.deepEqual(letter, { fields: ['вес'], actions: ['Взвесить'], item: 'письмо.1' })
  assert.deepEqual(contact, { fields: ['опыт'], actions: ['Передать'], item: 'ник' })
  assert.equal(session.view('boris').entities.вика.panels, undefined)
  const result = send(session, 'anna', {
    kind: 'action', actor: 'вика', action: letter.actions[0], args: { [action.input.param]: letter.item },
  })
  assert.equal(result.entities.вика.fields.весОтправления, 1)
  const saved = decodeSave(encodeSave(web, session.save()), desktop)
  const reopened = createSession(desktop, { state: saved })
  assert.equal(reopened.view('anna').entities.вика.panels, undefined)
  assert.deepEqual(assign(reopened).panels, hero.panels)
})

test('Ближайшее описание заменяет родительское. Пустой список отключает вкладки', () => {
  const source = postOffice()
  const { ui, entities } = source.campaign
  source.rules.types.Почтальон = { extends: 'Курьер' }
  entities.вика.type = 'Почтальон'
  ui.panels.Курьер = [{ id: 'почта', label: 'Смена', rows: [{ when: 'свободен', title: 'Выдача' }] }]
  const session = createSession(buildProject(source))
  const hero = assign(session)
  assert.deepEqual(hero.panels.map(tab => tab.label), ['Смена'])
  send(session, 'gm', { kind: 'set', actor: 'вика', field: 'силы', value: 0 })
  assert.equal(session.view('anna').entities.вика.panels, undefined)
  ui.panels.Курьер = []
  const disabled = buildProject(source)
  assert.deepEqual(disabled.ui.panels.Курьер, [])
  assert.equal(assign(createSession(disabled)).panels, undefined)
})

test('В тренировку попадают только выбранные видимые участники, у прежних игр сохраняются прежние настройки', () => {
  const original = buildProject(sample())
  assert.ok(!Object.hasOwn(original.scene, 'practice'))
  assert.ok(!Object.hasOwn(original.ui, 'panels'))
  assert.ok(!Object.hasOwn(original.ui.fields.Курьер.силы, 'compact'))
  assert.ok(!Object.hasOwn(original.ui.actions.Идти, 'panelOnly'))
  assert.ok(!Object.hasOwn(original.ui.actions.Идти, 'hint'))
  const source = sample()
  const { scene } = source.campaign
  scene.practice = ['ник', 'вика']
  assert.deepEqual(buildProject(source).scene.practice, ['ник', 'вика'])
  assert.notEqual(buildProject(source).id, original.id)
  scene.hidden.push('ник')
  for (const [ids, at] of [
    [[], ''], ['вика', ''], [['ник'], '[0]'], [['письмо.1'], '[0]'],
    [['вика', 'вика'], '[1]'], [['вика', 'бывший-курьер'], '[1]'],
  ]) {
    scene.practice = ids
    assert.throws(() => buildProject(source), { path: 'campaign.scene.practice' + at })
  }
})

test('При опечатке в строке указаны вкладка, строка и конкретное поле героя или предмета', () => {
  const head = 'panels.Работник[0]'
  const line = head + '.rows[1]'
  for (const [change, path] of [
    [ui => ui.panels.Архив = [], 'panels.Архив'],
    [ui => ui.panels.Работник = {}, 'panels.Работник'],
    [(ui, tab) => ui.panels.Работник.push(tab), 'panels.Работник[1].id'],
    [(ui, tab) => tab.id = '', head + '.id'],
    [(ui, tab) => tab.label = ' ', head + '.label'],
    [(ui, tab) => tab.when = 'силы', head + '.when'],
    [(ui, tab) => tab.rows = null, head + '.rows'],
    [(ui, tab) => tab.rows[1] = { when: 'свободен', fields: [], actions: [] }, line],
    [(ui, tab, row) => row.when = 'вес', line + '.when'],
    [(ui, tab, row) => row.each = 'опыт', line + '.each'],
    [(ui, tab, row) => row.each = 'сумка', line + '.each'],
    [(ui, tab, row) => row.fields = 'вес', line + '.fields'],
    [(ui, tab, row) => row.fields = ['вес', 'силы'], line + '.fields[1]'],
    [(ui, tab) => tab.rows[0].fields = ['вес'], head + '.rows[0].fields[0]'],
    [(ui, tab, row) => row.actions = 'Взвесить', line + '.actions'],
    [(ui, tab, row) => row.actions.push('Выбросить'), line + '.actions[1]'],
    [(ui, tab, row) => row.html = '<b>текст</b>', line + '.html'],
    [ui => ui.actions.Взвесить.panelOnly = 'true', 'actions.Взвесить.panelOnly'],
    [ui => ui.actions.Взвесить.hint = 1, 'actions.Взвесить.hint'],
    [ui => ui.fields.Работник.опыт.compact = 0, 'fields.Работник.опыт.compact'],
  ]) {
    const source = postOffice()
    const { ui } = source.campaign
    const [tab] = ui.panels.Работник
    change(ui, tab, tab.rows[1])
    assert.throws(() => buildProject(source), { path: 'campaign.ui.' + path })
  }
})

test('Предельные размеры вкладок и подписей проверяются до запуска', () => {
  const source = postOffice()
  const { ui } = source.campaign
  const label = 'А'.repeat(120)
  const text = 'Б'.repeat(2048)
  ui.actions.Взвесить.hint = text
  ui.panels.Работник = Array.from({ length: 12 }, (_, i) => ({
    id: 'страница-' + i, label, rows: Array.from({ length: 32 }, () => ({ text: 'Строка' })),
  }))
  const [tab] = ui.panels.Работник
  const [row] = tab.rows
  Object.assign(row, { title: label, text })
  assert.equal(buildProject(source).ui.panels.Работник.length, 12)
  const path = 'campaign.ui.panels.Работник'
  ui.panels.Работник.push(tab)
  assert.throws(() => buildProject(source), { path })
  ui.panels.Работник.pop()
  tab.rows.push(row)
  assert.throws(() => buildProject(source), { path: path + '[0].rows' })
  tab.rows.pop()
  for (const [target, name, at] of [
    [tab, 'label', path + '[0].label'], [row, 'title', path + '[0].rows[0].title'],
    [row, 'text', path + '[0].rows[0].text'], [ui.actions.Взвесить, 'hint', 'campaign.ui.actions.Взвесить.hint'],
  ]) {
    const valid = target[name]
    target[name] += '!'
    assert.throws(() => buildProject(source), { path: at })
    target[name] = valid
  }
})

test('После удаления действия черновик восстанавливается, а рабочая сборка остаётся целой', async t => {
  const dir = await folder(t)
  const file = join(dir, 'Почта.npprj')
  const source = postOffice()
  await exportProject(file, source)
  delete source.rules.types.Курьер.actions.Взвесить
  delete source.campaign.ui.actions.Взвесить
  await writeProject(dir, source)
  assert.deepEqual(await readProject(dir), source)
  await assert.rejects(exportProject(file, source), {
    code: 'MISSING_REF', path: 'campaign.ui.panels.Работник[0].rows[1].actions[0]',
  })
  assert.deepEqual(await importProject(file), postOffice())
})

function privateLetter(fog = false) {
  const source = postOffice()
  const { scene, ui, entities } = source.campaign
  scene.mode = 'Travel'
  scene.hidden = []
  scene.modes = { Дежурство: { flow: 'free', participants: ['вика'] } }
  if (fog) scene.map.fog = { radius: 3 }
  ui.entities['письмо.1'] = { label: 'Личное письмо', ownerField: 'owner' }
  source.rules.types.Письмо.relations.owner = 'Курьер?'
  entities.архивариус = { type: 'Курьер' }
  return source
}

test('Личная вещь может временно остаться без владельца. Ссылка проверяется после замены объекта в кампании', () => {
  const source = privateLetter()
  const { entities, ui, scene } = source.campaign
  const letter = entities['письмо.1']
  source.packs[0].entities['письмо.1'] = { type: 'Письмо', relations: { owner: 'архивариус' } }
  const original = buildProject(source)
  assert.deepEqual(original.ui.entities['письмо.1'], ui.entities['письмо.1'])
  assert.equal(original.script.entities['письмо.1'].relations.owner, 'вика')
  letter.relations.owner = null
  assert.equal(buildProject(source).script.entities['письмо.1'].relations.owner, null)
  delete entities['письмо.1']
  assert.throws(() => buildProject(source), { path: 'campaign.ui.entities.письмо.1.ownerField' })
  scene.participants.push('архивариус')
  scene.hidden.push('архивариус')
  assert.equal(buildProject(source).script.entities['письмо.1'].relations.owner, 'архивариус')
})

test('У личной вещи нужна одиночная связь с участником. Карта, фигура и цепочка владельцев исключены', () => {
  const at = 'campaign.ui.entities.письмо.1.ownerField'
  for (const [change, path = at] of [
    [(source, meta) => meta.ownerField = 'нетПоля'],
    [(source, meta) => meta.ownerField = 'вес'],
    [(source, meta) => meta.ownerField = 1],
    [(source, meta) => {
      source.rules.types.Письмо.relations.адресаты = 'Set<Курьер>'
      meta.ownerField = 'адресаты'
    }],
    [source => source.campaign.scene.participants.push('письмо.1')],
    [source => {
      Object.assign(source.rules.types.Письмо.fields, { x: 0, y: 1 })
      source.campaign.scene.map.pieces.push('письмо.1')
    }],
    [source => {
      source.campaign.ui.entities['порт:почта'] = { ownerField: 'владелец' }
      source.rules.types.Район.relations = { владелец: 'Курьер?' }
    }, 'campaign.ui.entities.порт:почта.ownerField'],
    [source => {
      source.rules.types.Марка = { relations: { конверт: 'Письмо' } }
      source.campaign.entities.марка = { type: 'Марка', relations: { конверт: 'письмо.1' } }
      source.campaign.ui.entities.марка = { ownerField: 'конверт' }
    }, 'campaign.ui.entities.марка.ownerField'],
  ]) {
    const source = privateLetter()
    change(source, source.campaign.ui.entities['письмо.1'])
    assert.throws(() => buildProject(source), { path })
  }
})

for (const fog of [false, true]) {
  test('Передача личного письма меняет доступ к вещи и действию ' + (fog ? 'при тумане' : 'без тумана'), async t => {
    const file = join(await folder(t), 'Личная почта.npprj')
    await exportProject(file, privateLetter(fog))
    const build = buildProject(await importProject(file))
    const game = createSession(build)
    const hasLetter = view => Object.hasOwn(view.entities, 'письмо.1')
    const noTrace = view => assert.doesNotMatch(JSON.stringify(view), /письмо\.1|Личное письмо/)
    noTrace(game.view('anna'))
    assert.ok(hasLetter(game.view('gm')))
    assign(game)
    send(game, 'gm', { kind: 'assign', actor: 'ник', player: 'boris' })
    assert.equal(game.view('anna').entities['письмо.1'].fields.owner, 'вика')
    noTrace(game.view('boris'))

    const previous = send(game, 'anna', { kind: 'action', actor: 'вика', action: 'Передать', args: { кому: 'ник' } })
    noTrace(previous)
    assert.ok(!previous.entities.вика.actions.some(a => a.name === 'Передать'))
    const current = game.view('boris')
    assert.equal(current.entities['письмо.1'].fields.owner, 'ник')
    assert.ok(current.entities.ник.actions.some(a => a.name === 'Передать'))
    send(game, 'gm', { kind: 'mode', mode: 'Дежурство' })
    assert.equal(game.view('boris').entities.ник.assigned, true)
    noTrace(game.view('boris'))
    send(game, 'gm', { kind: 'mode', mode: 'Travel' })
    assert.ok(hasLetter(game.view('boris')))

    const restored = createSession(build, { state: decodeSave(encodeSave(build, game.save()), build) })
    noTrace(restored.view('boris'))
    send(restored, 'gm', { kind: 'assign', actor: 'ник', player: 'boris' })
    assert.ok(hasLetter(restored.view('boris')))
    send(restored, 'gm', { kind: 'hide', actor: 'ник', hidden: true })
    noTrace(restored.view('boris'))
    send(restored, 'gm', { kind: 'hide', actor: 'ник', hidden: false })
    assert.ok(hasLetter(restored.view('boris')))
    for (const owner of ['архивариус', null]) {
      send(restored, 'gm', { kind: 'set', actor: 'письмо.1', field: 'owner', value: owner })
      noTrace(restored.view('boris'))
      assert.equal(restored.view('gm').entities['письмо.1'].fields.owner, owner)
    }
  })
}
