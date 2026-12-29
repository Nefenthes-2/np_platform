import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { blankProject, buildProject, decodeSave, encodeSave, exportProject, readProject, writeProject } from '../packages/project/index.js'
import { example } from '../desktop/examples.js'
import { gameController } from '../desktop/game.js'
import { documentActions } from '../desktop/documents.js'
import { recentStore } from '../desktop/recent.js'
import { exitState } from '../desktop/question-bridge.js'

const workspace = dirname(fileURLToPath(new URL('../package.json', import.meta.url)))
const examples = ['lighthouse', 'crossing', 'guard', 'expedition', 'arena', 'outpost', 'workshop']
const accept = () => true
const forbidden = () => { throw Error('Не должен открываться системный диалог') }
const files = { choose: forbidden, directory: forbidden, destination: forbidden, confirm: accept }
const ids = items => items.map(item => item.id)

async function setup(t) {
  const dir = await mkdtemp(join(workspace, '.np-documents-'))
  t.after(async () => {
    assert.equal(dirname(dir), workspace)
    assert.match(basename(dir), /^\.np-documents-[\w-]+$/)
    await rm(dir, { recursive: true, force: true })
  })
  const fresh = () => recentStore(join(dir, 'Профиль'), { examples })
  const recent = fresh()
  const controller = options => {
    const game = gameController(options)
    t.after(() => game.close())
    return game
  }
  const game = controller()
  const actions = (dialogs = {}, runner = game, extra = {}) =>
    documentActions({ ...files, ...dialogs }, runner, undefined, { recent, ...extra })
  return { dir, fresh, recent, controller, game, actions }
}

function step(game, x = 1) {
  const result = game.table.dispatch({ kind: 'action', actor: 'ira', action: 'Шаг', args: { x, y: 1 } })
  assert.ok(result.ok, result.message)
  return result.view
}

test('PL03 · новые операции доступны только с переданными зависимостями', async t => {
  const { recent, game } = await setup(t)
  const plain = Object.keys(documentActions({}, game))
  const extra = (options, runner) => Object.keys(documentActions({}, runner, undefined, options))
    .filter(key => !plain.includes(key)).sort()
  const blankSource = async () => null
  assert.deepEqual(plain.filter(key => /^(?:blankGame|blankDocument|recent)/.test(key)), [])
  assert.deepEqual(extra({}, game), [])
  assert.deepEqual(extra({ recent }), ['recentDocument'])
  assert.deepEqual(extra({ blankSource }), ['blankDocument'])
  assert.deepEqual(extra({ recent }, game), ['recentDocument', 'recentGame'])
  assert.deepEqual(extra({ blankSource }, game), ['blankDocument', 'blankGame'])
  assert.deepEqual(extra({ recent, blankSource }, game), ['blankDocument', 'blankGame', 'recentDocument', 'recentGame'])
})

test('Черновик и папка открываются по ID. Проверка внешних правок и отмена копии сохранены', async t => {
  const { dir, actions, recent, fresh } = await setup(t)
  const source = await example('lighthouse')
  const folder = join(dir, 'Застава'), path = join(folder, 'project.json')
  await writeProject(folder, source)
  const typed = actions({ choose: () => path }, null)
  assert.deepEqual(await typed.open(), source)
  const [first] = await recent.list('edit')
  assert.equal(first.name, source.name)
  const other = await recent.remember({ section: 'edit', name: source.name, path: folder })
  assert.equal(first.id, other.id)
  const copy = join(dir, 'Другая застава')
  let destination = null
  const maker = actions({ directory: () => destination }, null, { recent: fresh() })
  const opened = await maker.recentDocument(first.id)
  assert.deepEqual(opened, source)
  opened.name = 'Северный дозор'
  assert.deepEqual(await maker.saveDraft(opened), { path })
  assert.deepEqual(await readProject(folder), opened)
  assert.equal((await recent.list('edit'))[0].name, opened.name)
  await writeProject(folder, source)
  await assert.rejects(maker.saveDraft(opened), /изменился на диске/)
  assert.equal(await maker.saveDraft(opened, true), null)
  assert.deepEqual(ids(await recent.list('edit')), [first.id])
  destination = copy
  await maker.saveDraft(opened, true)
  const rows = await recent.list('edit')
  assert.equal(rows.length, 2)
  assert.equal((await recent.resolve('edit', rows[0].id)).path, join(copy, 'project.json'))
  assert.deepEqual(await readProject(folder), source)
  assert.deepEqual(await recent.list('play'), [])
})

test('Maker · переход из прежнего JSON по записи требует копию и оставляет оригинал', async t => {
  const { dir, actions, recent } = await setup(t)
  const path = join(dir, 'project.json')
  const raw = JSON.stringify(await example('lighthouse'))
  await writeFile(path, raw)
  const row = await recent.remember({ section: 'edit', path, name: 'Файл' })
  const copy = join(dir, 'Новый проект')
  const maker = actions({ directory: () => copy }, null)
  const source = await maker.recentDocument(row.id)
  source.name = 'Утренний маяк'
  const result = await maker.saveDraft(source)
  assert.equal(result.migrated, true)
  assert.equal(await readFile(path, 'utf8'), raw)
  assert.deepEqual(await readProject(copy), source)
  const [newest, old] = await recent.list('edit')
  assert.equal(old.id, row.id)
  assert.equal(newest.name, source.name)
})

test('Библиотека и «Страж» в Maker не наследуют путь. Подставить ID другой секции или путь нельзя', async t => {
  const { dir, actions, recent, game } = await setup(t)
  const docs = actions({ directory: () => null })
  for (const key of ['guard', 'crossing']) {
    const source = await docs.example(key, 'edit')
    const [item] = await recent.list('edit')
    assert.equal(item.key, key)
    const exampleFile = new URL('../examples/' + key + '.json', import.meta.url)
    assert.equal(item.updatedAt, Math.trunc((await stat(exampleFile)).mtimeMs))
    assert.deepEqual(await docs.recentDocument(item.id), source)
    assert.equal(await docs.saveDraft(source), null)
    await assert.rejects(docs.recentGame(item.id), { code: 'NOT_FOUND' })
  }
  await docs.example('crossing', 'play')
  const [row] = await recent.list('play')
  const before = game.download()
  await assert.rejects(docs.recentDocument(row.id), { code: 'NOT_FOUND' })
  const file = join(dir, 'Посторонний.npprj')
  for (const input of [file, { id: row.id, path: file }, null, []]) {
    await assert.rejects(docs.recentDocument(input), { code: 'INVALID' })
    await assert.rejects(docs.recentGame(input), { code: 'INVALID' })
  }
  assert.deepEqual(game.download(), before)
  const invalid = actions({}, game, { recent: { resolve: () => ({ section: 'edit', key: 'lighthouse' }) } })
  await assert.rejects(invalid.recentGame(row.id), /Запись не найдена/)
  assert.deepEqual(game.download(), before)
})

test('Новый черновик получает текущие правила только явно. Отмена хранит привязку, создание снимает её', async t => {
  const { dir, actions, recent } = await setup(t)
  const initial = await example('lighthouse')
  const folder = join(dir, 'Исходный')
  await writeProject(folder, initial)
  let cancel = true, selected = null, calls = 0
  const data = { name: 'Чистая карта', width: 7, height: 5, id: initial.id }
  const maker = actions({ choose: () => folder, directory: () => selected }, null, {
    async blankSource(options, current) {
      calls++
      assert.deepEqual(options, data)
      assert.deepEqual(current, initial)
      return cancel ? null : { source: blankProject(current, options), path: folder }
    },
  })
  const source = await maker.open()
  assert.equal(await maker.blankDocument(data, source), null)
  assert.equal((await maker.saveDraft(source)).path, join(folder, 'project.json'))
  cancel = false
  const fresh = await maker.blankDocument(data, source)
  assert.equal(calls, 2)
  assert.equal(fresh.id, initial.id)
  assert.deepEqual(fresh.campaign.scene.participants, [])
  assert.equal(fresh.campaign.scene.map.terrain.length, 5)
  assert.equal(await maker.saveDraft(fresh), null)
  assert.equal((await recent.list('edit')).length, 1)
  selected = join(dir, 'Новый')
  await maker.saveDraft(fresh)
  assert.deepEqual(await readProject(selected), fresh)
  assert.deepEqual(await readProject(folder), initial)
  assert.equal((await recent.list('edit')).length, 2)
  assert.deepEqual(await recent.list('play'), [])
})

test('Runner · две попытки, выбор по ID без диалога, загрузка вручную и сохранение после перезапуска', async t => {
  const { dir, recent, fresh, controller, actions, game } = await setup(t)
  const path = join(dir, 'Дозор.npprj')
  await exportProject(path, await example('lighthouse'))
  const saves = [1, 2, 3].map(x => join(dir, 'Попытка ' + x + '.npsave'))
  let save = saves[0]
  const docs = actions({ choose: () => path, destination: () => save })
  await docs.openGame()
  const [base] = await recent.list('play')
  assert.equal(base.hasSave, false)
  step(game)
  await docs.saveGame()
  const first = game.download()
  save = saves[1]
  step(game, 2)
  await docs.saveGame()
  const second = game.download()
  const [two, one, original] = await recent.list('play')
  assert.equal(original.id, base.id)
  assert.ok(one.hasSave && two.hasSave)
  assert.deepEqual(await recent.list('edit'), [])
  const other = controller()
  const runner = actions({ choose: () => saves[1], destination: () => saves[2] }, other, { recent: fresh() })
  const status = await runner.recentGame(one.id)
  assert.equal(status.view.entities.ira.position.x, 1)
  assert.deepEqual(other.download(), first)
  assert.doesNotMatch(JSON.stringify(status), /\.np-documents-|\.npsave|\.npprj/)
  assert.deepEqual(ids(await recent.list('play')), [one.id, two.id, base.id])
  await runner.loadGame()
  assert.deepEqual(other.download(), second)
  assert.deepEqual(ids(await recent.list('play')), [two.id, one.id, base.id])
  assert.deepEqual(await runner.saveGame(), { path: saves[2] })
  const [last] = await recent.list('play')
  assert.equal((await recent.resolve('play', last.id)).path, path)
  assert.equal((await recent.resolve('play', last.id)).save, saves[2])
  assert.equal((await runner.recentGame(base.id)).view.revision, 0)
})

test('Профильный .npprj пустого стола переживает перезапуск, выгрузка рядом даёт переносимую пару', async t => {
  const { dir, actions, recent, game, controller } = await setup(t)
  const path = join(dir, 'Профиль', 'Столы', 'Песочница.npprj')
  const save = join(dir, 'Вечер.npsave'), exported = join(dir, 'Вечер.npprj')
  const data = { name: 'Песочница', grid: 'hex', width: 7, height: 6 }
  const pick = { destination: (title, name, ext) => ext === 'npprj' ? exported : save }
  const docs = actions(pick, game, {
    async blankSource(options, current) {
      assert.deepEqual(options, data)
      assert.equal(current, undefined)
      const source = blankProject(undefined, options)
      await exportProject(path, source)
      return { source, path }
    },
  })
  const status = await docs.blankGame(data, { path: save })
  assert.equal(status.view.name, data.name)
  assert.deepEqual(status.view.roster, [])
  assert.equal(status.view.map.grid, 'hex')
  assert.doesNotMatch(JSON.stringify(status), /Профиль|\.npprj/)
  const [base] = await recent.list('play')
  assert.equal(base.hasSave, false)
  assert.equal((await recent.resolve('play', base.id)).path, path)
  assert.ok(game.table.dispatch({ kind: 'time', amount: 8 }).ok)
  assert.deepEqual(await docs.saveGame(), { path: save, profileProject: true })
  const [attempt] = await recent.list('play')
  const next = controller(), restarted = actions(pick, next)
  assert.equal((await restarted.recentGame(attempt.id)).view.time, 8)
  assert.deepEqual(next.download(), game.download())
  assert.deepEqual(await restarted.saveGame(), { path: save, profileProject: true })
  assert.deepEqual(await restarted.saveEdition(), { path: exported })
  assert.deepEqual(await restarted.saveGame(), { path: save })
  const [portable] = await recent.list('play')
  assert.equal((await recent.resolve('play', portable.id)).path, exported)
  await rename(path, path + '.old')
  assert.equal((await docs.recentGame(portable.id)).view.time, 8)
  await assert.rejects(docs.recentGame(attempt.id), { code: 'MISSING' })
  assert.deepEqual(game.download(), next.download())
})

test('Пропажа или подмена проекта во время создания стола оставляет прежнюю игру', async t => {
  const { dir, game, actions, recent } = await setup(t)
  const path = join(dir, 'Профиль', 'Стол.npprj')
  const source = blankProject(undefined, { name: 'Туман' })
  const docs = actions({}, game, { blankSource: async () => ({ source, path }) })
  await docs.example('lighthouse', 'play')
  const before = step(game), bytes = game.download(), rows = await recent.list('play')
  async function intact() {
    await assert.rejects(docs.blankGame({}), /проверить проект нового стола/)
    assert.deepEqual(game.table.status().view, before)
    assert.deepEqual(game.download(), bytes)
    assert.deepEqual(await recent.list('play'), rows)
  }
  await intact()
  await exportProject(path, { ...source, description: 'Подмена' })
  await intact()
})

test('В отдельном Runner подсказка о переносе правил работает и без списка недавних', async t => {
  const { dir, actions, game, recent } = await setup(t)
  const path = join(dir, 'Стол.npprj'), source = blankProject()
  const save = join(dir, 'Игра.npsave'), exported = join(dir, 'Игра.npprj')
  await exportProject(path, source)
  const docs = actions({ destination: (title, name, ext) => ext === 'npprj' ? exported : save }, game, {
    blankSource: async () => ({ source, path }), recent: undefined,
  })
  await docs.blankGame({})
  assert.deepEqual(await docs.saveGame(), { path: save, profileProject: true })
  await rename(path, path + '.old')
  assert.deepEqual(await docs.saveGame(), { path: save, needsProject: true })
  assert.deepEqual(await docs.saveEdition(), { path: exported })
  assert.deepEqual(await docs.saveGame(), { path: save })
  assert.deepEqual(await readProject(exported), source)
  assert.deepEqual(await recent.list('play'), [])
})

test('Отказ от замены, отмена выбора и новый ход во время подготовки пустого стола', async t => {
  const { game, actions, recent } = await setup(t)
  let calls = 0, allow = false
  const docs = actions({ confirm: () => allow }, game, {
    async blankSource(options) {
      calls++
      if (options === 'cancel') return null
      if (options === 'wrong') return { source: {} }
      if (options === 'move') step(game, 2)
      return { source: blankProject() }
    },
  })
  await docs.example('lighthouse', 'play')
  const before = step(game)
  const rows = await recent.list('play')
  assert.equal(await docs.blankGame('decline'), null)
  assert.equal(calls, 0)
  allow = true
  assert.equal(await docs.blankGame('cancel'), null)
  await assert.rejects(docs.blankGame('wrong'))
  assert.deepEqual(game.table.status().view, before)
  await assert.rejects(docs.blankGame('move'), /изменилась/)
  assert.equal(game.table.status().view.sessionId, before.sessionId)
  assert.equal(game.table.status().view.revision, 2)
  assert.deepEqual(await recent.list('play'), rows)
  const blank = await docs.blankGame('empty')
  assert.deepEqual(blank.view.roster, [])
  assert.deepEqual(await recent.list('play'), rows)
})

test('Повреждение и несовпадение сборки при продолжении сохраняют живую комнату и подключение гостя', async t => {
  const { dir, actions, recent, game, controller } = await setup(t)
  const path = join(dir, 'Закрытый проект.npprj'), save = join(dir, 'Закрытый прогресс.npsave')
  const source = await example('lighthouse')
  await exportProject(path, source)
  const docs = actions({ choose: () => path, destination: () => save })
  await docs.openGame()
  step(game)
  await docs.saveGame()
  const [attempt] = await recent.list('play')
  const bytes = await readFile(save)
  const project = await readFile(path)
  await docs.example('workshop', 'play')
  const guest = controller()
  const password = 'recent-local-test'
  const { endpoint } = await game.table.host({ host: '127.0.0.1', port: 0, password })
  await guest.table.join({ ...endpoint, name: 'Марина', password })
  assert.ok(game.table.dispatch({ kind: 'time', amount: 7 }).ok)
  const old = game.download(), sessionId = game.table.status().view.sessionId
  async function intact() {
    assert.equal(game.table.status().connection, 'host')
    assert.equal(game.table.status().view.sessionId, sessionId)
    assert.equal(guest.table.status().connection, 'client')
    assert.equal(guest.table.status().view.sessionId, sessionId)
    assert.deepEqual(game.download(), old)
    assert.equal(game.dirty, true)
    assert.equal((await recent.list('play')).find(row => row.id === attempt.id).recentAt, attempt.recentAt)
  }
  await writeFile(save, old)
  await assert.rejects(docs.recentGame(attempt.id), { code: 'BUILD_MISMATCH' })
  await intact()
  await writeFile(save, 'Неверный формат')
  await assert.rejects(docs.recentGame(attempt.id))
  await intact()
  const build = buildProject(source)
  const state = decodeSave(bytes, build)
  state.sessionHistory = { version: 1, buildId: build.id, revision: 1, events: [] }
  await writeFile(save, encodeSave(build, state))
  await assert.rejects(docs.recentGame(attempt.id), /история ведущих/)
  await intact()
  await writeFile(save, bytes)
  await writeFile(path, 'Сломанный проект')
  await assert.rejects(docs.recentGame(attempt.id), error => {
    assert.doesNotMatch(error.message, /Закрытый|\.np-documents-/)
    assert.equal(error.path, undefined)
    return true
  })
  await intact()
  await writeFile(path, project)
  await rename(save, save + '.old')
  await assert.rejects(docs.recentGame(attempt.id), { code: 'MISSING' })
  await intact()
  await rename(save + '.old', save)
  const resumed = await docs.recentGame(attempt.id)
  assert.equal(resumed.connection, 'local')
  assert.deepEqual(game.download(), bytes)
})

test('Открытие из недавних заново подтверждает замену и отказывает устаревшему ответу', async t => {
  const { recent, game, actions } = await setup(t)
  let decision = () => false
  const docs = actions({ confirm: () => decision() })
  await docs.example('workshop', 'play')
  await docs.example('lighthouse', 'play')
  const before = await recent.list('play')
  const first = step(game)
  assert.equal(await docs.recentGame(before[1].id), null)
  assert.deepEqual(game.table.status().view, first)
  decision = () => { step(game, 2); return true }
  await assert.rejects(docs.recentGame(before[1].id), /изменилась/)
  assert.equal(game.table.status().view.sessionId, first.sessionId)
  assert.equal(game.table.status().view.revision, 2)
  assert.deepEqual(await recent.list('play'), before)
  decision = accept
  await docs.recentGame(before[1].id)
  assert.equal(game.id, (await example('workshop')).id)
})

test('Тренировка возвращается в режим игрока. Обычная игра по тому же ключу открывает стол ведущего', async t => {
  const { actions, recent, controller } = await setup(t)
  const docs = actions()
  const practice = await docs.example('outpost', 'practice')
  assert.equal(practice.practice, true)
  const [item] = await recent.list('play')
  assert.equal(item.mode, 'Тренировка')
  const runner = actions({}, controller())
  const again = await runner.recentGame(item.id)
  assert.equal(again.practice, true)
  assert.equal(again.view.role, 'player')
  assert.equal(again.connection, 'client')
  const table = await runner.example('outpost', 'play')
  assert.equal(table.view.role, 'gm')
  assert.deepEqual(ids(await recent.list('play')), [item.id])
  assert.equal((await docs.recentGame(item.id)).connection, 'local')
})

test('Редакция из файла привязывается только после применения, при возврате восстанавливается библиотека', async t => {
  const { dir, actions, recent, game, controller } = await setup(t)
  const path = join(dir, 'Награда.npprj')
  const project = await example('workshop')
  project.description = 'Новая награда'
  await exportProject(path, project)
  let save = join(dir, 'Вторая.npsave')
  const docs = actions({ choose: () => path, destination: () => save })
  await docs.example('workshop', 'play')
  const [basis] = await recent.list('play')
  const stale = await docs.compareFile()
  assert.deepEqual(await recent.list('play'), [basis])
  assert.ok(game.table.dispatch({ kind: 'time', amount: 1 }).ok)
  await assert.rejects(docs.applyEdition(stale.token), /изменилась/)
  assert.deepEqual(await recent.list('play'), [basis])
  await docs.applyEdition((await docs.compareFile()).token)
  const current = game.buildId
  assert.equal(current, buildProject(project).id)
  assert.deepEqual(await docs.saveGame(), { path: save })
  const [newer] = await recent.list('play')
  assert.equal((await recent.resolve('play', newer.id)).path, path)
  await docs.applyEdition((await docs.comparePrevious()).token)
  assert.notEqual(game.buildId, current)
  save = join(dir, 'Первая.npsave')
  await docs.saveGame()
  const [older] = await recent.list('play')
  assert.equal(older.key, 'workshop')
  assert.equal(older.hasSave, true)
  const restore = controller(), runner = actions({}, restore)
  await runner.recentGame(newer.id)
  assert.equal(restore.buildId, current)
  await runner.recentGame(older.id)
  assert.equal(restore.buildId, game.buildId)
  assert.deepEqual(restore.download(), game.download())
})

test('Подмена файла после сравнения не привязывает запущенную редакцию к чужой сборке', async t => {
  const { dir, actions, game, recent } = await setup(t)
  const path = join(dir, 'Вариант.npprj'), save = join(dir, 'Вариант.npsave')
  const original = await example('workshop')
  const variant = { ...original, description: 'Для проверки перед применением' }
  await exportProject(path, variant)
  const docs = actions({ choose: () => path, destination: () => save })
  await docs.example('workshop', 'play')
  const rows = await recent.list('play')
  const plan = await docs.compareFile()
  await exportProject(path, original)
  await docs.applyEdition(plan.token)
  assert.equal(game.buildId, buildProject(variant).id)
  assert.deepEqual(await docs.saveGame(), { path: save, needsProject: true })
  assert.deepEqual(await recent.list('play'), rows)
})

test('У сохранения новой редакции нет ложной привязки. Экспорт правил позже создаёт верную пару', async t => {
  const { dir, recent, actions, game, controller } = await setup(t)
  const save = join(dir, 'После.npsave'), path = join(dir, 'Изменённые правила.npprj')
  const docs = actions({ destination: (title, name, ext) => ext === 'npprj' ? path : save })
  await docs.example('lighthouse', 'play')
  const [original] = await recent.list('play')
  step(game)
  const changed = game.project()
  changed.rules.types.Техник.fields.лимит.calc = '3 + self.подготовка'
  await docs.applyEdition((await docs.compareDraft(changed)).token)
  assert.deepEqual(await docs.saveGame(), { path: save, needsProject: true })
  assert.deepEqual(await readFile(save), game.download())
  assert.deepEqual(await recent.list('play'), [original])
  await docs.saveEdition()
  const [pair] = await recent.list('play')
  assert.equal(pair.hasSave, true)
  const entry = await recent.resolve('play', pair.id)
  assert.equal(entry.path, path)
  assert.equal(entry.save, save)
  const other = controller()
  await actions({}, other).recentGame(pair.id)
  assert.deepEqual(other.download(), game.download())
  assert.deepEqual(await docs.saveGame(), { path: save })
})

test('Внешняя правка открытого проекта и удаление проекта не дают связать сейв с неподходящей сборкой', async t => {
  const { dir, actions, recent, game } = await setup(t)
  const folder = join(dir, 'Меняемый')
  const path = join(folder, 'project.json')
  const source = await example('lighthouse')
  await writeProject(folder, source)
  const save = join(dir, 'Прогресс.npsave')
  const docs = actions({ choose: () => path, destination: () => save })
  await docs.openGame()
  step(game)
  await writeProject(folder, { ...source, description: 'Правка в другом окне' })
  assert.deepEqual(await docs.saveGame(), { path: save, needsProject: true })
  assert.equal((await recent.list('play')).some(item => item.hasSave), false)
  assert.deepEqual(await readFile(save), game.download())
  await rename(path, path + '.old')
  assert.deepEqual(await docs.saveGame(), { path: save, needsProject: true })
  await rename(path + '.old', path)
  await writeProject(folder, source)
  assert.deepEqual(await docs.saveGame(), { path: save })
  const [pair] = await recent.list('play')
  assert.ok(pair.hasSave)
  assert.equal((await docs.recentGame(pair.id)).view.entities.ira.position.x, 1)
})

test('Повторная правка в Maker требует сохранить подходящий проект перед закрытием Runner', async t => {
  const { dir, actions, recent, game, controller } = await setup(t)
  const folder = join(dir, 'Мир'), path = join(folder, 'project.json')
  const source = blankProject()
  await writeProject(folder, source)
  const save = join(dir, 'Вечер.npsave'), copy = join(dir, 'Как было.npprj')
  let confirm = '', cancel = true
  const docs = actions({ choose: () => path, destination: (_t, _name, ext) => ext === 'npprj' ? cancel ? null : copy : save,
    confirm: (title, detail) => { confirm = detail; return false } })
  await docs.openGame()
  assert.ok(game.table.dispatch({ kind: 'time', amount: 1 }).ok)
  await docs.saveGame()
  assert.equal(game.dirty, false)
  const [first] = await recent.list('play')
  assert.ok(first.hasSave)
  await writeProject(folder, { ...source, description: 'Вторая редакция' })
  await writeProject(folder, { ...source, description: 'Третья редакция' })
  assert.ok(game.table.dispatch({ kind: 'time', amount: 2 }).ok)
  const actual = game.download()
  assert.deepEqual(await docs.saveGame(), { path: save, needsProject: true })
  assert.equal(game.dirty, true)
  assert.match(exitState(game, false).detail, /\.npprj/)
  assert.equal(await docs.example('arena', 'play'), null)
  assert.match(confirm, /\.npprj/)
  assert.equal(await docs.saveEdition(), null)
  assert.equal(game.dirty, true)
  assert.deepEqual(game.download(), actual)
  cancel = false
  assert.deepEqual(await docs.saveEdition(), { path: copy })
  assert.equal(game.dirty, false)
  assert.equal(exitState(game, false).detail, '')
  const attempts = (await recent.list('play')).filter(row => row.hasSave)
  assert.equal(attempts.length, 1)
  const item = await recent.resolve('play', attempts[0].id)
  assert.equal(item.path, copy)
  assert.equal(item.save, save)
  const second = controller()
  await actions({}, second).recentGame(attempts[0].id)
  assert.deepEqual(second.download(), actual)
  assert.equal((await readProject(path)).description, 'Третья редакция')
})

test('Экспорт проекта не подтверждает чужой снимок той же сборки или более поздние ходы', async t => {
  const { dir, actions, game, recent } = await setup(t)
  const source = await example('lighthouse')
  const folder = join(dir, 'Стол'), path = join(folder, 'project.json')
  const save = join(dir, 'Вчера.npsave'), copy = join(dir, 'Исходный.npprj')
  await writeProject(folder, source)
  const docs = actions({ choose: () => path, destination: (_t, _name, ext) => ext === 'npprj' ? copy : save })
  await docs.openGame()
  const before = game.download()
  step(game)
  await writeProject(folder, { ...source, description: 'Новые правила' })
  await docs.saveGame()
  assert.equal(game.dirty, true)
  await writeFile(save, before)
  assert.ok((await docs.saveEdition()).needsSave)
  assert.equal(game.dirty, true)
  assert.equal((await recent.list('play')).some(row => row.hasSave), false)
  await docs.saveGame()
  assert.equal(game.dirty, false)
  await rename(copy, copy + '.old')
  assert.ok((await docs.saveGame()).needsProject)
  step(game, 2)
  assert.ok((await docs.saveEdition()).path)
  assert.equal(game.dirty, true)
  assert.equal(game.needsProject, false)
  await docs.saveGame()
  assert.equal(game.dirty, false)
})

test('Набор пакетов в партии меняется без подмены ID исходного проекта', async t => {
  const { dir, game, recent, actions, controller } = await setup(t)
  const path = join(dir, 'Правила.npprj'), save = join(dir, 'Отряд.npsave')
  const source = await example('crossing')
  source.pack_format = 2
  source.packs = [2, 3].map(урон => ({ id: 'value' + урон, version: '1', format: 2,
    entities: { ira: { fields: { урон } } } }))
  await exportProject(path, source)
  const docs = actions({ choose: () => path, destination: () => save })
  const { view } = await docs.openGame()
  const basis = game.buildId
  assert.equal(view.entities.ira.fields.урон, 3)
  const { id } = await game.exchange('packs.preview', { settings: { value2: { priority: 10 } } }, view.sessionId)
  await game.exchange('packs.confirm', { id }, view.sessionId)
  assert.equal(game.buildId, basis)
  assert.notEqual(game.editionId, basis.slice(0, 10))
  assert.deepEqual(await docs.saveGame(), { path: save })
  const [pair] = await recent.list('play')
  const other = controller()
  const resumed = await actions({}, other).recentGame(pair.id)
  assert.equal(resumed.view.entities.ira.fields.урон, 2)
  assert.equal(other.buildId, basis)
  assert.equal(other.editionId, game.editionId)
  assert.deepEqual(game.download(), other.download())
})

test('После восстановления «Северного тракта» повторно доступна учебная смена правил', async t => {
  const { dir, game, recent, actions, controller } = await setup(t)
  const save = join(dir, 'Тракт.npsave')
  const docs = actions({ destination: () => save })
  await docs.example('expedition', 'play')
  const template = await docs.editionInfo()
  await docs.saveGame()
  const [pair] = await recent.list('play')
  assert.equal(pair.key, 'expedition')
  assert.equal(pair.hasSave, true)
  const other = controller(), next = actions({}, other)
  await next.recentGame(pair.id)
  assert.deepEqual(other.download(), game.download())
  assert.ok(template.sample)
  assert.equal((await next.editionInfo()).sample, template.sample)
  const plan = await next.compareSample()
  await next.applyEdition(plan.token)
  assert.notEqual(other.buildId, game.buildId)
  assert.equal((await next.editionInfo()).sample, undefined)
  await next.applyEdition((await next.comparePrevious()).token)
  assert.equal((await next.editionInfo()).sample, template.sample)
})

test('Недоступная запись истории не отменяет открытие, сохранение, чтение и запуск по ID', async t => {
  const { dir, game, recent, actions } = await setup(t)
  const path = join(dir, 'Источник.npprj'), save = join(dir, 'Игрок.npsave')
  const folder = join(dir, 'Правила')
  const source = await example('lighthouse')
  await exportProject(path, source)
  const item = await recent.remember({ section: 'play', path, name: source.name })
  let attempts = 0, selected = path
  const refused = { ...recent, async remember() { attempts++; throw Error('Нет места в профиле') } }
  const docs = actions({ choose: () => selected, destination: () => save, directory: () => folder }, game, { recent: refused })
  assert.deepEqual(await docs.open(), source)
  await docs.saveDraft(source)
  assert.deepEqual(await readProject(folder), source)
  assert.deepEqual(await docs.example('lighthouse', 'edit'), source)
  await docs.example('lighthouse', 'play')
  await docs.openGame()
  await docs.recentGame(item.id)
  step(game)
  assert.deepEqual(await docs.saveGame(), { path: save })
  const progress = game.download()
  step(game, 2)
  selected = save
  await docs.loadGame()
  assert.deepEqual(game.download(), progress)
  assert.equal(attempts, 8)
  assert.deepEqual(await recent.list('play'), [item])
  assert.deepEqual(await recent.list('edit'), [])
})
