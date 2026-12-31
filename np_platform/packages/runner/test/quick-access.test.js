import test from 'node:test'
import assert from 'node:assert/strict'
import { example } from '../../../desktop/examples.js'
import { createSession } from '../../engine/index.js'
import { buildProject } from '../../project/index.js'
import { profileKey } from '../ui/bindings.js'
import { searchResults } from '../ui/command-search.js'
import { changeFavorites, favoriteKey, favoriteStore, orderFavorites } from '../ui/favorites.js'
import { quickAccess } from '../locales/quick-access.js'
import { readLanguage, setLanguage, t } from '../locale.js'

async function table(story, edit) {
  const source = await example(story)
  edit?.(source)
  const build = buildProject(source)
  const game = createSession(build, { seed: 1 })
  const view = () => game.view('player1')
  function send(body, user = 'gm') {
    const { sessionId, revision } = game.view(user)
    const result = game.dispatch(user, { sessionId, revision, requestId: revision + 1, ...body })
    assert.ok(result.ok, result.message)
  }
  send({ kind: 'assign', actor: 'ira', player: 'player1' })
  const search = options => {
    const current = view()
    const actor = current.entities.ira
    return searchResults({ view: current, actor, actions: actor.actions, ...options })
  }
  return { build, game, view, send, search }
}

function memory() {
  const values = new Map()
  return { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) }
}

test('В «Маяке» поиск не раскрывает чужой инвентарь, переданная команда уходит из избранного', async () => {
  const { game, view, send, search } = await table('lighthouse', source => {
    source.campaign.ui.entities.key.ownerField = 'owner'
  })
  const favorites = ['Передать', 'Настроить', 'Шаг']
  const before = game.save()
  const key = search({ query: '  кЛюЧ иРа  ', favorites })
  assert.deepEqual(key.map(row => row.label), ['Передать ключ', 'Настроить'])
  assert.deepEqual(key[0].item.input, { kind: 'entity', param: 'target' })
  const items = search({ query: 'ключ', tab: 'objects' })
  assert.deepEqual(items.map(row => [row.kind, row.item.id]), [['object', 'key']])
  assert.match(items[0].detail, /Объект · Ключ/)
  assert.equal(items[0].item.position, undefined)
  assert.deepEqual(search({ query: 'Станция', tab: 'objects' }).map(row => row.item.id), ['station'])
  assert.deepEqual(search({ query: 'Лев' }).map(row => row.label), ['Лев'])
  assert.deepEqual(game.save(), before)
  for (const x of [1, 2]) send({ kind: 'action', actor: 'ira', action: 'Шаг', args: { x, y: 1 } }, 'player1')
  assert.equal(view().entities.ira.fields.силы, 1)
  send({ kind: 'action', actor: 'ira', action: 'Передать', args: { target: 'lev' } }, 'player1')
  assert.equal(view().entities.ira.fields.силы, 0)
  assert.deepEqual(search({ tab: 'favorites', favorites }).map(row => row.label), ['Шаг'])
  assert.deepEqual(search({ query: 'ключ', favorites }), [])
  send({ kind: 'hide', actor: 'lev', hidden: true })
  assert.deepEqual(search({ query: 'лев' }), [])
})

test('Поиск в «Заслоне» оставляет штатные цели, исключает скрытый резерв и действия только для листа', async () => {
  const { search, send } = await table('outpost')
  const actions = search({ tab: 'actions', favorites: ['Поднять', 'Отход', 'Залп'] })
  assert.deepEqual(actions.map(row => row.label), ['Залп', 'Рывок', 'Перевязка'])
  assert.deepEqual(actions[0].item.params, { цели: 'Set<Противник>' })
  assert.deepEqual(search({ query: 'резервист' }).map(row => row.label), ['Резервист'])
  send({ kind: 'hide', actor: 'reserve', hidden: true })
  assert.equal(search({ tab: 'objects' }).some(row => row.item.id === 'reserve'), false)
  assert.deepEqual(search({ query: '5, 2' }).map(row => row.label), ['Разведчик'])
  const notes = [{ id: 'm', x: 2, y: 2, label: 'Дерево', text: 'Укрытие у ёлки' }]
  assert.deepEqual(search({ notes, query: 'Елки укрытие' }).map(row => row.item), notes)
  assert.deepEqual(search({ notes, query: 'Дерево', tab: 'objects' }), [])
  assert.deepEqual(search({ query: 'Укрытие' }), [])
  assert.deepEqual(searchResults({}), [])
})

test('Ключ с открытой карточкой остаётся доступен, выданные команды переходят только владельцу', async () => {
  const { search, send } = await table('lighthouse')
  assert.deepEqual(search({ query: 'ключ', tab: 'objects' }).map(r => r.item.id), ['key'])
  for (const x of [1, 2]) send({ kind: 'action', actor: 'ira', action: 'Шаг', args: { x, y: 1 } }, 'player1')
  send({ kind: 'action', actor: 'ira', action: 'Передать', args: { target: 'lev' } }, 'player1')
  assert.deepEqual(search({ query: 'ключ' }).map(r => [r.kind, r.item.id]), [['object', 'key']])
  assert.deepEqual(search({ query: 'ключ', tab: 'actions' }), [])
})

test('Вне карты поиск учитывает текущую роль и выдаёт только разрешённую карточку', async () => {
  const { game, search, send } = await table('lighthouse')
  send({ kind: 'hide', actor: 'station', hidden: true })
  assert.deepEqual(search({ tab: 'objects', query: 'станция' }), [])
  const view = game.view('gm')
  const rows = searchResults({ view, tab: 'objects', query: 'станция' })
  assert.deepEqual(rows.map(row => row.item.id), ['station'])
  assert.match(rows[0].detail, /Скрыт от игроков/)
  view.entities.station.anonymous = true
  assert.deepEqual(searchResults({ view, query: 'станция' }), [])
})

test('Избранное совпадает при повторном открытии только у того же героя, роли, профиля и проекта', async () => {
  const { build, view, send } = await table('outpost')
  send({ kind: 'assign', actor: 'lev', player: 'player1' })
  const { ira, lev } = view().entities
  const scope = { project: view().projectId, role: 'player', profile: profileKey('player', 'Ася') }
  const key = favoriteKey(scope, ira)
  const storage = memory()
  const store = favoriteStore(storage)
  assert.equal(store.change(key, ira.actions, 'Рывок'), true)
  assert.deepEqual(JSON.parse(storage.getItem(key)), ['Рывок'])
  const reopened = createSession(build, { seed: 2 }).view('player1')
  assert.notEqual(reopened.sessionId, view().sessionId)
  const again = favoriteStore(storage)
  assert.deepEqual(again.read(favoriteKey({ ...scope, project: reopened.projectId }, reopened.entities.ira)), ['Рывок'])
  for (const other of [favoriteKey(scope, lev), favoriteKey({ ...scope, role: 'gm' }, ira),
    favoriteKey({ ...scope, profile: profileKey('player', 'Ян') }, ira),
    favoriteKey({ ...scope, project: (await table('arena')).view().projectId }, ira)]) {
    assert.ok(other)
    assert.deepEqual(again.read(other), [])
  }
  assert.equal(again.change(key, ira.actions, 'Рывок'), true)
  assert.equal(storage.getItem(key), undefined)
})

test('Порядок соседних видимых команд сохраняет скрытую позицию и не меняет горячие слоты', () => {
  const actions = Object.freeze([{ name: 'Шаг' }, { name: 'Удар' }, { name: 'Таран' }])
  const pins = Object.freeze(['Таран', 'Скрыто', 'Шаг'])
  const moved = changeFavorites(pins, actions, 'Шаг', -1)
  assert.deepEqual(moved, ['Шаг', 'Скрыто', 'Таран'])
  assert.deepEqual(orderFavorites(actions, moved), [actions[0], actions[2], actions[1]])
  assert.equal(changeFavorites(moved, actions, 'Таран', 1), moved)
  assert.equal(changeFavorites(moved, actions, 'Скрыто'), moved)
  assert.deepEqual(changeFavorites(moved, actions, 'Шаг', 1), pins)
  assert.deepEqual(actions.map(action => action.name), ['Шаг', 'Удар', 'Таран'])
})

test('Повреждённые или запрещённые локальные настройки не мешают выбору', () => {
  const actions = [{ name: 'Шаг' }]
  const store = favoriteStore({
    getItem: key => key === 'bad' ? '{' : '[null,{}, "Шаг","Шаг", ""]',
    setItem() { throw new Error('Storage disabled') },
  })
  assert.deepEqual(store.read('bad'), [])
  assert.deepEqual(store.read('other'), ['Шаг'])
  assert.equal(store.change('bad', actions, 'Шаг'), false)
  assert.deepEqual(store.read('bad'), ['Шаг'])
  assert.equal(store.change(null, actions, 'Шаг'), undefined)
})

test('Перевод быстрых действий сохраняет подстановки, названия героев и команд', async context => {
  const language = readLanguage()
  context.after(() => setLanguage(language))
  setLanguage('en')
  const vars = text => (text.match(/\{\w+\}/g) ?? []).sort()
  for (const [source, target] of Object.entries(quickAccess)) {
    assert.deepEqual(vars(source), vars(target))
    assert.equal(t(source), target)
  }
  const { search } = await table('outpost')
  const [row] = search({ query: 'залп' })
  assert.equal(row.label, 'Залп')
  assert.equal(row.detail, 'Action · Ира')
})
