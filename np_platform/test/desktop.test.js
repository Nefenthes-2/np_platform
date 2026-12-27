import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readJSON, readProject, writeProject } from '../packages/project/index.js'
import { gameController } from '../desktop/game.js'
import { questionBridge, exitState, confirmExit } from '../desktop/question-bridge.js'
import { documentActions } from '../desktop/documents.js'
import { example } from '../desktop/examples.js'
import { home, page } from '../desktop/protocol.js'

async function scratch(t) {
  const dir = await mkdtemp(join(tmpdir(), 'NP-документ-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return dir
}

test('Заготовка в NP Maker переносит связь и оставляет состав партии на усмотрение автора', async t => {
  const dir = await scratch(t)
  const source = await example('lighthouse')
  const target = await example('lighthouse')
  target.id = 'night-watch'
  const file = join(dir, 'Техник.npent')
  const editor = documentActions({
    destination: (_title, _name, ext) => ext === 'npent' && file,
    choose: (_title, filters) => filters[0].extensions.includes('npent') && file,
  })
  assert.ok(await editor.exportEntity(source, 'ira'))
  const template = await editor.pickEntity()
  assert.deepEqual(template.links.map(x=>x.id), ['station'])
  const draft = await editor.importEntity(target, template, { id:'third' })
  assert.equal(draft.campaign.entities.third.relations.станция,'station')
  assert.equal(target.campaign.entities.third,undefined)
  assert.deepEqual(draft.campaign.scene,target.campaign.scene)
  const cancel = documentActions({destination:()=>null, choose:()=>null})
  assert.equal(await cancel.exportEntity(source, 'ira'),false)
  assert.equal(await cancel.pickEntity(),null)
})

const step = x => ({ kind: 'action', action: 'Шаг', actor: 'ira', args: { x, y: 1 } })

test('Учебная копия открывается независимо от прежнего пути даже у двух проектов с тем же ID', async t => {
  const folder = await scratch(t)
  const user = join(folder, 'Мой знак'), lesson = join(folder, 'Учебная копия')
  const editor = documentActions({
    choose: () => join(user, 'project.json'), directory: () => lesson,
  })
  const original = await editor.example('guard', 'edit')
  const saved = structuredClone(original)
  saved.name = 'Мой отряд'
  await writeProject(user, saved)
  assert.deepEqual(await editor.open(), saved)
  const fresh = await editor.example('guard', 'edit')
  fresh.rules.types.Герой.statuses.Стойка.duration = 4
  await editor.saveDraft(fresh)
  assert.deepEqual(await readProject(user), saved)
  assert.deepEqual(await readProject(lesson), fresh)
  assert.deepEqual(await editor.example('guard', 'edit'), original)
})

test('Два открытых редактора сохраняют разные правки, исходник и копия остаются доступны', async t => {
  const dir = await scratch(t)
  const copy = join(dir, 'Другая расстановка')
  const template = await example('lighthouse')
  await writeProject(dir, template)
  const dialogs = { choose: () => join(dir, 'project.json'), directory: () => copy }
  const first = documentActions(dialogs)
  const second = documentActions(dialogs)
  const a = await first.open()
  const b = await second.open()
  a.rules.types.Техник.fields.лимит.calc = '3 + self.подготовка'
  b.campaign.entities.ira.fields.y = 2
  await first.saveDraft(a)
  await assert.rejects(second.saveDraft(b), /изменился на диске/)
  assert.deepEqual(await readProject(dir), a)
  await second.saveDraft(b, true)
  assert.deepEqual(await readProject(copy), b)
  assert.deepEqual(await readProject(join(dir, 'project.json.bak')), template)
  b.name = 'Запасной путь'
  await second.saveDraft(b)
  assert.deepEqual(await readProject(copy), b)
  assert.deepEqual(await readProject(dir), a)
})

test('Открытие игры из библиотеки и отмена выбора не перепривязывают черновик Maker', async t => {
  const dir = await scratch(t)
  const source = await example('workshop')
  await writeProject(dir, source)
  let selection = join(dir, 'project.json')
  const game = gameController()
  t.after(() => game.close())
  const files = documentActions({ choose: () => selection, directory: () => null, confirm: () => false }, game)
  const current = await files.open()
  await files.example('barfight', 'play')
  selection = null
  assert.equal(await files.open(), null)
  assert.equal(await files.saveDraft(current, true), null)
  current.name = 'Ремонтная мастерская'
  await files.saveDraft(current)
  assert.deepEqual(await readProject(dir), current)
  assert.equal(game.name, 'Barfight')
  await files.example('workshop', 'edit')
  assert.equal(await files.saveDraft(source), null)
  assert.deepEqual(await readProject(dir), current)
})

test('Во время подтверждения смены стола принят ещё один ход. Игра остаётся открытой', async t => {
  const game = gameController()
  t.after(() => game.close())
  const events = []
  const files = documentActions({
    confirm: async () => {
      events.push('dialog')
      assert.equal(game.table.dispatch(step(2)).ok, true)
      return true
    },
  }, game)
  await files.example('lighthouse', 'play')
  assert.equal(game.table.dispatch(step(1)).ok, true)
  await assert.rejects(files.example('barfight', 'play'), /партия изменилась/)
  assert.equal(events.length, 1)
  assert.equal(game.table.status().view.entities.ira.fields.силы, 1)
  assert.equal(game.table.status().view.entities.ira.position.x, 2)
  assert.equal(game.dirty, true)
})

test('Отмена загрузки и отказ от смены партии не теряют незаписанный ход', async t => {
  const game = gameController()
  t.after(() => game.close())
  const files = documentActions({ confirm: () => false, choose: () => null, destination: () => null }, game)
  await files.example('lighthouse', 'play')
  assert.ok(game.table.dispatch(step(1)).ok)
  const snapshot = game.table.save()
  assert.equal(await files.loadGame(), null)
  assert.equal(await files.saveGame(), null)
  assert.equal(await files.preview(await example('workshop')), null)
  assert.equal(await files.example('barfight', 'play'), null)
  assert.deepEqual(game.table.save(), snapshot)
  assert.equal(game.dirty, true)
})

test('Окна NP принимают ответ только на один текущий вопрос и отменяют запрос при закрытии страницы', async () => {
  const shown = []
  const modal = questionBridge((id, question) => shown.push({ id, question }))
  const open = modal.confirm('Открыть?', 'Это текст', 'Открыть', { section: 'NP Maker' })
  assert.equal(await modal.confirm('Ещё?'), false)
  assert.equal(shown.length, 1)
  assert.equal(shown[0].question.section, 'NP Maker')
  modal.answer('other', true)
  assert.ok(modal.active)
  modal.answer(shown[0].id, true)
  assert.equal(await open, true)
  const replace = modal.confirm('Заменить?')
  modal.answer(shown[0].id, true)
  assert.ok(modal.active)
  modal.answer(shown[1].id, 'true')
  assert.equal(await replace, false)
  const late = modal.confirm('Сохранить?')
  modal.cancel()
  modal.answer(shown[2].id, true)
  assert.equal(await late, false)
  assert.equal(modal.active, false)
  assert.equal(await questionBridge(() => { throw Error('Закрыто') }).confirm('Выйти?'), false)
})

test('При выходе ведущего новый ход требует нового решения. Отмена сохраняет комнату и черновик', async t => {
  const game = gameController()
  t.after(() => game.close())
  const read = () => exitState(game, true)
  assert.ok(await confirmExit(() => exitState(game, false), () => assert.fail('Пустой стол')))
  game.play(await example('lighthouse'))
  await game.table.host({ name: 'Ведущий', password: 'testing-exit', host: '127.0.0.1', port: 0 })
  const shown = []
  const allowed = await confirmExit(read, async (message, detail, action, { cancel }) => {
    assert.equal(message, 'Выйти из приложения?')
    assert.equal(action, 'Выйти')
    assert.equal(cancel, 'Вернуться')
    shown.push(detail)
    if (shown.length === 1) {
      assert.equal(game.table.dispatch(step(1)).ok, true)
      return true
    }
    return false
  })
  assert.equal(allowed, false)
  assert.equal(shown.length, 2)
  assert.match(shown[0], /редакторе.*\nКомната/)
  assert.match(shown[1], /стол изменился/)
  assert.match(shown[1], /несохранённые действия/)
  assert.equal(game.table.status().connection, 'host')
  assert.equal(game.table.status().view.entities.ira.position.x, 1)
  assert.ok(await confirmExit(read, async () => true))
})

test('Отказ заменить project.json оставляет проект и его резервную копию без изменений', async t => {
  const dir = await scratch(t)
  const original = await example('workshop')
  const second = { ...original, name: 'Вторая версия' }
  await writeProject(dir, original)
  await writeProject(dir, second)
  const asked = []
  const files = documentActions({
    directory: () => dir, confirm: (...args) => { asked.push(args); return false },
  })
  assert.equal(await files.saveDraft(original, true), null)
  assert.equal(asked.length, 1)
  assert.ok(asked[0][1].includes(join(dir, 'project.json')))
  assert.equal(asked[0][3].section, 'NP Maker')
  assert.deepEqual(await readProject(dir), second)
  assert.deepEqual(await readProject(join(dir, 'project.json.bak')), original)
})

test('Вставка двух одноимённых полей не теряет первое объявление при разборе JSON', () => {
  const text = '{"types":{"Hero":{"fields":{"HP":2,"\\u0048P":3}}}}'
  assert.throws(() => readJSON(text), e => e.code === 'DUPLICATE' && e.path === '$.types.Hero.fields.HP')
  assert.deepEqual(readJSON('{"first":{"HP":2},"second":{"HP":3}}'), { first: { HP: 2 }, second: { HP: 3 } })
})

test('Окно получает представления и обложки, а исходники ведущего не раздаются как ресурсы темы', async () => {
  const get = path => page({ method: 'GET', url: new URL(path, home).href })
  const start = await get(home)
  assert.equal(start.status, 200)
  assert.match(start.headers.get('Content-Security-Policy'), /connect-src 'none'/)
  for (const path of ['app.js', 'question.js', '../packages/maker/view.js', '../packages/engine/vision.js', '../packages/runner/ui/clock.js', '../packages/runner/ui/chart.svg', '../examples/art/lighthouse.png'])
    assert.equal((await get(path)).status, 200, path)
  for (const path of ['main.js', 'preload.cjs', 'question-bridge.js', 'unavailable.html', '../packages/engine/index.js', '../packages/runner/index.js', '../examples/lighthouse.json', '../packages/project/index.js'])
    assert.equal((await get(path)).status, 404, path)
})
