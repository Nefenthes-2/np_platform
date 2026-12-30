// Standalone Runner dialog. Only local modules are served through interception.
// No room, network listener, user profile, native dialogs or files are created.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { prepareParty, previewSelection, selectedMaterial, partyBytes } from '../../../desktop/party-state.js'
import { manageGenerators } from '../../../desktop/generator-library.js'
import { createSession } from '../../engine/index.js'
import { presetGenerator } from '../../engine/wilderness.js'
import { buildProject, decodePack, decodeSave } from '../../project/index.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const origin = 'http://changes.invalid'
const html = '<!doctype html><meta charset="utf-8">' +
  '<link rel="stylesheet" href="/desktop/theme.css">' +
  '<link rel="stylesheet" href="/packages/runner/style.css">' +
  '<link rel="stylesheet" href="/packages/runner/ui/session-dialogs.css">' +
  '<style>body{display:block}</style><main class="np-runner"><div class="rn-overlay" hidden></div></main>'
const errors = []
const parameterKey = '["parameter","a.b","урон $&"]'
const parameterLabel = 'Лечение {name} <img src=x> $&'
const browser = await chromium.launch({
  executablePath: process.env.BROWSER_PATH, headless: true,
  args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'],
})
const page = await browser.newPage({ viewport: { width: 1024, height: 680 }, serviceWorkers: 'block' })
page.on('pageerror', e => errors.push(e.stack))
page.setDefaultTimeout(5000)
const by = (id, root = page) => root.locator('[data-changes="' + id + '"]')
const group = kind => page.locator('[data-changes-kind="' + kind + '"]')
const click = (id, kind) => by(id, kind && group(kind)).click()
const screen = id => page.locator('[data-changes-page="' + id + '"]').waitFor()
const last = () => page.evaluate(() => calls.at(-1))
const count = op => page.evaluate(op => calls.filter(c => !op || c.op === op).length, op)
const begin = options => page.evaluate(options => start(options), options)
const delay = op => page.evaluate(op => { window.delay = op }, op)
const release = () => page.evaluate(async () => { resolveCall(); await new Promise(resolve => requestAnimationFrame(resolve)) })
const text = () => page.locator('.rn-dialog').innerText()

async function setup() {
  await page.route('**/*', async route => {
    const url = new URL(route.request().url()), path = url.pathname
    if (url.origin !== origin || path === '/favicon.ico') return route.abort()
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: html })
    if (!/^\/(?:desktop\/theme\.css|packages\/(?:shared\/(?:generator-editor\.css|wording\.js)|runner\/(?:[\w-]+\/)?[\w-]+\.(?:js|css)))$/.test(path)) {
      errors.push(path)
      return route.abort()
    }
    const body = await readFile(new URL('../../..' + path, import.meta.url))
    return route.fulfill({ contentType: path.endsWith('.js') ? 'text/javascript' : 'text/css', body })
  })
  await page.goto(origin)
  await page.evaluate(async ({ parameterKey, parameterLabel }) => {
    const { sessionDialogs } = await import('/packages/runner/ui/session-dialogs.js')
    const { box, button, el } = await import('/packages/runner/ui/widgets.js')
    const { setLanguage } = await import('/packages/runner/locale.js')
    const { default: en } = await import('/packages/runner/locales/en.js')
    const { default: extra } = await import('/packages/runner/locales/session-dialogs.js')
    // This fixture can also run before en.js imports the new dictionary.
    for (const [source, value] of Object.entries(extra)) {
      if (Object.hasOwn(en, source) && en[source] !== value) throw Error(source)
      en[source] = value
    }
    const layer = document.querySelector('.rn-overlay')
    function close() {
      window.live = null
      layer.replaceChildren()
      layer.hidden = true
    }
    window.show = (key, title, ...parts) => {
      window.live = null
      layer.hidden = false
      const dialog = box('rn-dialog rn-' + key, box('rn-dialog-title', el('h2', '', title),
        button('', 'close', close, 'rn-flat rn-push', 'Esc')), box('rn-dialog-body', ...parts))
      dialog.setAttribute('role', 'dialog')
      layer.replaceChildren(dialog)
      dialog.querySelector('button').focus()
    }
    window.addEventListener('keydown', e => { if (e.key === 'Escape') close() })
    window.start = ({ lang = 'ru', connection = 'local', web = false, away = false, empty = false,
      role = 'gm', missing = false, direct, long = false, many = 0 } = {}) => {
      close()
      setLanguage(lang)
      const base = { source: 'campaign', author: 'Ольга', excluded: false, warnings: [], assetIds: [] }
      const caption = long ? 'С'.repeat(256) : parameterLabel
      const template = { name: 'Чаща', id: 'woods', sites: [{ text: 'Тайник', secret: 'GM_ONLY' }] }
      const items = empty ? [] : [
        { ...base, kind: 'parameter', key: parameterKey, source: 'damage.2', id: 'a.b', field: 'урон',
          before: long ? 'Б'.repeat(512) : 2, after: long ? 'П'.repeat(512) : 5, label: caption,
          warnings: ['Параметр «' + caption + '» закрыт от части игроков. Проверьте значение перед выдачей.'] },
        { ...base, kind: 'library', key: 'library', label: 'Библиотека генераторов', before: [], after: [template],
          warnings: ['Секретные заметки генератора остаются в партии.'], assetIds: ['forest.webp'] },
        { ...base, kind: 'entity', key: '__proto__', id: 'gm_4', label: 'Страж', author: 'Сохранить',
          before: null, excluded: true, assetIds: ['key.png'], after: { type: 'Дозорный', relations: { пост: 'gate' } } },
      ]
      const templates = [{ id: 'fox', label: 'Лис' }, { id: 'owl', label: long ? 'Ш'.repeat(256) : 'Филин' }]
      for (let i = 0; i < many; i++) items.push({ ...base, kind: 'parameter', key: 'p' + i, label: 'Порог ' + i,
        author: 'Мира', id: 'river' + i, field: 'вода', before: false, after: true })
      const changes = { count: items.length, revision: 7, away }
      window.state = { view: { role, sessionId: 'session-A', revision: 999 }, connection,
        extras: missing ? {} : { changes }, me: 'user', gmId: 'user', hostId: 'host' }
      window.calls = []
      window.notices = []
      window.overrides = {}
      const api = { web, async exchange(op, data, sessionId) {
        calls.push({ op, data: structuredClone(data), sessionId })
        if (sessionId !== 'session-A') throw Error('Wrong session')
        if (window.delay === op) {
          window.delay = null
          await new Promise(resolve => { window.resolveCall = resolve })
        }
        if (op in overrides) {
          const value = overrides[op]
          delete overrides[op]
          if (typeof value === 'string') throw Error(value)
          return value
        }
        if (op === 'changes.list') return structuredClone({ revision: changes.revision, items,
          history: [
            { revision: 1, author: 'Нина', label: parameterLabel, op: 'write', kind: 'parameter' },
            { revision: 2, author: 'Лев', label: parameterLabel, op: 'exclude', kind: 'parameter' },
          ], ...(!away && { templates }) })
        if (op === 'copy.request') return { id: 'request-1' }
        if (op === 'changes.checkpoint') return { pending: connection === 'client' }
        if (data.revision !== changes.revision) throw Error('Wrong revision')
        if (op === 'changes.open' || op === 'changes.export') return { ok: true }
        if (op === 'changes.preview') {
          const selected = items.filter(item => !item.excluded && data.keys.includes(item.key))
          const entities = {}, generators = []
          for (const row of selected) {
            if (row.kind === 'parameter') entities[row.id] = { fields: { [row.field]: row.after } }
            if (row.kind === 'library') generators.push({ name: 'Чаща', id: 'woods', sites: [{ text: 'Тайник' }] })
            if (row.kind === 'entity') entities[row.id] = row.after
          }
          return { items: selected.map(item => item.label), assetIds: selected.flatMap(item => item.assetIds),
            warnings: selected.flatMap(item => item.warnings), ui: { entities: {} }, generators, entities }
        }
        const index = items.findIndex(item => item.key === data.key)
        if (op === 'changes.capture') items.push({ ...base, kind: 'entity', id: 'new', key: 'new-key',
          label: data.label ?? 'Шаблон', before: null, after: { type: 'Зверь' } })
        else if (op === 'changes.undo') items.splice(index, 1)
        else if (op === 'changes.exclude') items[index].excluded = data.excluded
        else throw Error('Unexpected operation ' + op)
        changes.count = items.length
        changes.revision++
        window.live?.()
        return { ok: true }
      } }
      window.sessionApi = api
      window.ui = sessionDialogs({ api, status: () => state, show, close, room: () => show('room', 'ROOM'),
        report: message => notices.push(message), setLive: fn => { window.live = fn } })
      if (direct !== undefined) return ui.capture(direct)
      return ui.open()
    }
  }, { parameterKey, parameterLabel })
}

async function fit() {
  const over = await page.locator('.rn-dialog-body').evaluate(body => {
    const dialog = body.closest('.rn-dialog'), r = dialog.getBoundingClientRect()
    return { x: Math.max(0, body.scrollWidth - body.clientWidth - 1), clipped:
      r.top < -1 || r.bottom > innerHeight + 1 || r.left < -1 || r.right > innerWidth + 1 }
  })
  assert.deepEqual(over, { x: 0, clipped: false })
}

async function frame(name) {
  if (process.env.NP_CHANGES_FRAME !== name) return
  const jpeg = await page.locator('.rn-dialog').screenshot({ type: 'jpeg', quality: 90 })
  console.log('FRAME ' + jpeg.toString('base64'))
}

async function selection() {
  await begin()
  await screen('list')
  assert.deepEqual(await last(), { op: 'changes.list', data: {}, sessionId: 'session-A' })
  assert.equal(await page.locator('[data-changes-kind]').count(), 3)
  assert.equal(await by('count').innerText(), 'Выбрано · 2 из 2')
  assert.ok(await by('select', group('entity')).isDisabled())
  assert.equal(await page.locator('img').count(), 0)
  await fit()
  await frame('list')
  await click('history')
  await screen('history')
  assert.match(await by('events').innerText(), /Лев[\s\S]*Нина/)
  assert.match(await by('events').innerText(), /Исключение из экспорта/)
  await fit()
  await click('back')
  await screen('list')
  assert.equal(await by('count').innerText(), 'Выбрано · 2 из 2')
  await click('all')
  assert.ok(await by('preview').isDisabled())
  await by('select', group('parameter')).check()
  await click('details', 'parameter')
  await screen('detail')
  assert.match(await text(), /damage\.2/)
  assert.match(await text(), /Ольга/)
  assert.ok((await text()).includes(parameterLabel))
  await click('undo')
  assert.ok(await by('back').evaluate(b => b === document.activeElement))
  assert.match(await text(), /урон и прошедшие события/)
  await click('back')
  await click('back')
  assert.equal(await count('changes.undo'), 0)
  await click('preview')
  const choice = { keys: [parameterKey], revision: 7 }
  assert.deepEqual((await last()).data, choice)
  assert.match(await text(), /закрыт от части игроков/)
  assert.doesNotMatch(await text(), /forest\.webp|key\.png|GM_ONLY/)
  await frame('preview')
  await click('maker')
  assert.deepEqual(await last(), { op: 'changes.open', data: choice, sessionId: 'session-A' })
  await page.evaluate(() => { overrides['changes.export'] = { ok: false } })
  await click('export')
  assert.deepEqual((await last()).data, choice)
  assert.match(await text(), /Экспорт отменён/)
  await page.locator('.rn-sc-export summary').click()
  await by('name').fill(' Правки стола ')
  await by('policy').selectOption('atomic')
  for (const value of ['2.5', '2147483648', '-2147483649']) {
    await by('priority').fill(value)
    await click('export')
    assert.match(await text(), /целое число/)
  }
  assert.equal(await count('changes.export'), 1)
  await by('priority').fill('-2147483648')
  await click('export')
  assert.deepEqual((await last()).data, { ...choice, name: 'Правки стола', priority: -2147483648, conflict_policy: 'atomic' })
  await screen('exported')
  assert.match(await text(), /«Пакеты» → «Импортировать»/)
  await click('back')
  assert.ok(!await by('select', group('library')).isChecked())
  await click('details', 'entity')
  assert.match(await text(), /gate/)
  assert.match(await text(), /key\.png/)
  await click('exclude')
  assert.deepEqual(await page.evaluate(() => calls.at(-2).data), { key: '__proto__', excluded: false, revision: 7 })
  assert.ok(await by('select', group('entity')).isChecked())
  await click('details', 'parameter')
  await click('exclude')
  assert.deepEqual(await page.evaluate(() => calls.at(-2).data), { key: parameterKey, excluded: true, revision: 8 })
  await click('preview')
  assert.deepEqual((await last()).data, { keys: ['__proto__'], revision: 9 })
  await click('back')
  await click('details', 'parameter')
  await click('undo')
  await page.evaluate(() => { overrides['changes.undo'] = { ok: false, message: 'Запрет стола' } })
  await click('confirm-undo')
  assert.match(await text(), /Запрет стола.+перед новой партией/)
  await click('confirm-undo')
  assert.deepEqual(await page.evaluate(() => calls.at(-2).data), { key: parameterKey, revision: 9 })
  assert.equal(await group('parameter').count(), 0)
}

async function templatesAndWeb() {
  await begin({ empty: true, web: { joinPort: null } })
  assert.equal(await by('preview').count(), 0)
  await click('capture')
  assert.ok(await by('confirm-capture').isDisabled())
  await by('template').selectOption('owl')
  await by('label').fill(' Хранитель ')
  await click('confirm-capture')
  assert.deepEqual(await page.evaluate(() => calls.at(-2).data), { id: 'owl', label: 'Хранитель', revision: 7 })
  assert.match(await text(), /Хранитель/)
  await click('preview')
  assert.equal(await by('maker').count(), 0)
  await click('export')
  assert.match(await text(), /для скачивания/)
  assert.match(await text(), /Импортировать/)
  await begin({ direct: 'fox', web: true, lang: 'en' })
  await screen('capture')
  assert.equal(await by('template').inputValue(), 'fox')
  assert.ok(await by('template').isDisabled())
  assert.equal(await by('confirm-capture').innerText(), 'Save as template')
  await click('back')
  assert.equal(await count('changes.capture'), 0)
  await page.evaluate(() => ui.capture('owl'))
  await page.evaluate(() => {
    overrides['changes.capture'] = 'Для обязательной связи «Сохранить» выберите безопасную привязку в Maker.'
  })
  await click('confirm-capture')
  assert.match(await text(), /required relation “Сохранить” in Maker/)
  await click('confirm-capture')
  assert.deepEqual(await page.evaluate(() => calls.at(-2).data), { id: 'owl', revision: 7 })
  await click('preview')
  assert.equal(await by('maker').count(), 0)
  assert.match(await text(), /Some players cannot see/)
  assert.ok((await text()).includes(parameterLabel))
  assert.match(await text(), /Secret generator notes/)
  await page.locator('.rn-sc-data').first().locator('summary').click()
  await page.locator('pre').waitFor()
  assert.doesNotMatch(await text(), /GM_ONLY/)
  await click('export')
  assert.match(await text(), /Packs → Import/)
  await begin({ away: true })
  for (const id of ['capture', 'select', 'preview', 'checkpoint']) assert.equal(await by(id).count(), 0)
  await page.evaluate(() => ui.capture('fox'))
  assert.equal(await count(), 1)
  await click('details', 'entity')
  assert.equal(await by('undo').count(), 0)
  await click('back')
  await click('details', 'library')
  await click('undo')
  assert.match(await text(), /вся исходная библиотека/)
  await click('confirm-undo')
  assert.equal(await group('library').count(), 0)
}

async function remote() {
  await begin({ connection: 'client', lang: 'en' })
  await click('checkpoint')
  assert.deepEqual(await last(), { op: 'changes.checkpoint', data: {}, sessionId: 'session-A' })
  assert.ok(await by('checkpoint').isDisabled())
  for (const ok of [false, true]) {
    await page.evaluate(ok => {
      state.extras.changes.checkpoint = { time: 1735689600000, ok }
      live()
    }, ok)
    assert.match(await by('last-checkpoint').innerText(), ok ? /Saved .*2025/ : /Save failed .*2025/)
    assert.ok(await by('checkpoint').isEnabled())
  }
  await by('select', group('library')).uncheck()
  await click('preview')
  for (const id of ['export', 'maker', 'name', 'policy']) assert.equal(await by(id).count(), 0)
  await delay('copy.request')
  await click('request')
  await page.evaluate(() => document.querySelector('[data-changes=request]').click())
  assert.equal(await count('copy.request'), 1)
  await release()
  assert.deepEqual(await last(), { op: 'copy.request', data: { kind: 'pack', keys: [parameterKey] }, sessionId: 'session-A' })
  assert.match(await text(), /Online → Room files/)
  await click('room')
  assert.equal(await text(), 'ROOM')
}

async function guards() {
  for (const options of [{ role: 'player' }, { missing: true }]) {
    await begin(options)
    await page.evaluate(() => ui.capture('fox'))
    assert.equal(await count(), 0)
    assert.equal(await page.locator('.rn-dialog').count(), 0)
  }
  await begin()
  await delay('changes.list')
  await page.evaluate(() => {
    ui.open()
    state.view.role = 'player'
    live()
    state.view.role = 'gm'
    show('room', 'ROOM')
  })
  await release()
  assert.equal(await text(), 'ROOM')
  await begin()
  await delay('changes.preview')
  await click('preview')
  await page.evaluate(() => {
    window.old = document.querySelector('.rn-session-changes')
    state.view.sessionId = 'session-B'
    live()
    show('room', 'ROOM')
  })
  await release()
  assert.equal(await page.evaluate(() => old.childNodes.length), 0)
  assert.equal(await text(), 'ROOM')
  await begin()
  await delay('changes.preview')
  await click('preview')
  await page.evaluate(() => { state.extras.changes.revision++; live() })
  await release()
  await screen('stale')
  assert.ok(!(await text()).includes(parameterLabel))
  await click('refresh')
  await click('preview')
  await page.evaluate(() => { state.extras.changes.revision++ })
  await click('export')
  assert.equal(await count('changes.export'), 0)
  await screen('stale')
  await click('refresh')
  await click('preview')
  await delay('changes.open')
  await click('maker')
  await page.evaluate(() => { window.old = document.querySelector('.rn-session-changes') })
  await page.keyboard.press('Escape')
  assert.equal(await page.evaluate(() => old.childNodes.length), 0)
  await page.evaluate(() => show('room', 'ROOM'))
  await release()
  assert.equal(await text(), 'ROOM')
  await begin()
  await page.evaluate(() => {
    overrides['changes.list'] = 'Недоступно'
    return ui.open()
  })
  assert.match(await text(), /Недоступно/)
  await click('refresh')
  await page.evaluate(() => { overrides['changes.preview'] = { items: [] } })
  await click('preview')
  assert.match(await text(), /Не удалось проверить состав копии/)
  assert.equal(await by('export').count(), 0)
  await click('preview')
  await page.evaluate(() => {
    window.old = document.querySelector('.rn-session-changes')
    delete state.extras.changes
    live()
  })
  assert.equal(await page.evaluate(() => old.childNodes.length), 0)
  assert.equal(await page.locator('.rn-dialog').count(), 0)
}

async function catalog() {
  await begin({ many: 64 })
  await click('none')
  await by('search').fill('мира')
  assert.equal(await page.locator('.rn-sc-row:visible').count(), 64)
  await by('search').fill('River44')
  await page.locator('.rn-sc-row:visible [data-changes=select]').check()
  await by('search').fill('DaMage.2')
  await page.locator('.rn-sc-row:visible [data-changes=details]').click()
  await click('back')
  assert.equal(await by('search').inputValue(), 'DaMage.2')
  await by('search').fill('нет совпадений')
  assert.equal(await page.locator('.rn-sc-row:visible').count(), 0)
  await by('search').clear()
  await page.evaluate(() => { state.extras.changes.revision++; live() })
  await screen('stale')
  await click('refresh')
  assert.match(await by('count').innerText(), /1 из 66/)
  await click('preview')
  assert.deepEqual((await last()).data, { keys: ['p44'], revision: 8 })
  await fit()
  await click('back')
  await click('checkpoint')
  assert.match(await text(), /Запрос на сохранение обработан/)
  await delay('changes.list')
  await click('refresh')
  await page.evaluate(() => ui.open())
  await click('capture')
  await by('label').fill('Черновик')
  await release()
  assert.equal(await by('label').inputValue(), 'Черновик')
}

// Real data at both ends of a mock exchange. The project is an in-memory copy.
async function bridge() {
  const project = JSON.parse(await readFile(new URL('../../../examples/crossing.json', import.meta.url), 'utf8'))
  const traveler = project.rules.types.Путник
  traveler.fields.множитель = 1
  traveler.actions.Бросок.do[0] = 'цель.щит -= self.урон * self.множитель'
  project.campaign.ui.parameters = [{ id: 'ira', field: 'множитель', label: 'Множитель урона' }]
  const destination = structuredClone(project)
  for (const id of ['goblin', 'ira']) {
    const name = id + '.png'
    const image = await readFile(new URL('../../../web/portraits/' + name, import.meta.url))
    project.assets[id] = { name, mime: 'image/png', data: image.toString('base64') }
    project.campaign.ui.entities[id].portrait = id
  }
  const build = buildProject(project)
  let { home } = prepareParty({ source: project, basis: build, seed: 414 })
  const { session: game, changes: model } = home
  const gm = () => game.view('gm')
  const author = 'Ольга'
  function act(body, user = 'gm') {
    const before = gm()
    const command = { sessionId: before.sessionId, revision: before.revision, requestId: before.revision + 1, ...body }
    const result = game.dispatch(user, command)
    assert.ok(result.ok, result.message)
    model.record({ user, command, before, result, author })
  }
  const shoot = { kind: 'action', actor: 'ira', action: 'Бросок', args: { цель: 'goblin' } }
  act({ kind: 'assign', actor: 'ira', player: 'guest' })
  act({ kind: 'set', actor: 'ira', field: 'множитель', value: 2 })
  act({ kind: 'route', actor: 'ira', action: 'Идти', args: { x: 4, y: 2 } }, 'guest')
  act(shoot, 'guest')
  assert.equal(gm().entities.goblin.fields.щит, 2)
  const played = game.save()
  const forest = presetGenerator('forest')
  forest.entities[0].secret = 'GM_ONLY'
  const { stamp } = manageGenerators(home, null, 'catalog')
  manageGenerators(home, null, 'write', { stamp, templates: [forest] }, next => {
    model.library({ templates: next.library.templates, author })
    home = next
  })
  let exported
  function exchange(op, data, sessionId) {
    assert.equal(sessionId, gm().sessionId)
    if (op === 'changes.list') return { items: model.list(), revision: model.revision, templates: [{ id: 'goblin', label: 'Страж' }] }
    assert.equal(data.revision, model.revision)
    if (op === 'changes.capture') model.capture({ id: data.id, label: data.label, author, view: gm() })
    else if (op === 'changes.exclude') model.exclude(data.key, data.excluded)
    else if (op === 'changes.preview') return previewSelection(home, data.keys)
    else if (op === 'changes.export') exported = decodePack(selectedMaterial(home, data).bytes)
    else if (op === 'changes.undo') act(model.undo(data.key).command)
    else throw Error(op)
    return { ok: true }
  }
  await page.exposeFunction('bridgeExchange', (op, data, sessionId) => ({
    result: exchange(op, data, sessionId), revision: model.revision, count: model.list().length,
  }))
  await begin()
  await page.evaluate(async ({ sessionId, revision }) => {
    state.view.sessionId = sessionId
    state.extras.changes.revision = revision
    sessionApi.exchange = async (...args) => {
      const { result, revision, count } = await bridgeExchange(...args)
      Object.assign(state.extras.changes, { revision, count })
      window.live?.()
      return result
    }
    await ui.capture('goblin')
  }, { sessionId: gm().sessionId, revision: model.revision })
  await by('label').fill('Дозорный')
  await click('confirm-capture')
  await screen('list')
  await frame('bridge')
  await click('details', 'library')
  await click('exclude')
  await screen('list')
  await by('select', group('entity')).uncheck()
  await click('preview')
  await click('export')
  await screen('exported')
  assert.deepEqual(exported.entities, { ira: { fields: { множитель: 2 } } })
  assert.ok(!exported.generators?.length && !exported.assets)
  assert.equal(exported.priority, 0)
  assert.equal(exported.conflict_policy, 'fluid')
  const firstPack = exported.id
  const restored = prepareParty({ source: project, basis: build, state: decodeSave(partyBytes(home), build) })
  assert.deepEqual(restored.home.changes.list(), model.list())
  await click('back')
  await click('details', 'library')
  await click('exclude')
  await screen('list')
  await by('select', group('entity')).check()
  await click('preview')
  await screen('preview')
  await frame('bridge-preview')
  await page.locator('.rn-sc-export summary').click()
  await by('name').fill('Ночной дозор')
  await by('priority').fill('2147483647')
  await by('policy').selectOption('atomic')
  await click('export')
  await screen('exported')
  assert.doesNotMatch(JSON.stringify(exported), /GM_ONLY|sessionId|journal/)
  assert.equal(exported.name, 'Ночной дозор')
  assert.equal(exported.priority, 2147483647)
  assert.equal(exported.conflict_policy, 'atomic')
  assert.notEqual(exported.id, firstPack)
  assert.deepEqual(Object.keys(exported.assets), ['goblin'])
  assert.equal(exported.assets.goblin.data, project.assets.goblin.data)
  const [templateId] = Object.keys(exported.ui.entities)
  const fresh = createSession(buildProject({ ...destination, pack_format: 2, packs: [exported] })).view('gm')
  assert.equal(fresh.entities[templateId].label, 'Дозорный')
  assert.equal(fresh.entities[templateId].portrait, 'goblin')
  assert.equal(fresh.entities[templateId].fields.щит, 6)
  assert.equal(fresh.entities[templateId].position, undefined)
  assert.deepEqual(game.save(), played)
  await click('back')
  await click('details', 'parameter')
  await click('undo')
  await click('confirm-undo')
  await screen('list')
  assert.equal(gm().entities.ira.fields.множитель, 1)
  assert.equal(gm().entities.goblin.fields.щит, 2)
  act(shoot, 'guest')
  assert.equal(gm().entities.goblin.fields.щит, 0)
}

async function visibleSelection() {
  for (const lang of ['ru', 'en']) {
    await begin({ many: 130, lang })
    await click('none')
    const list = page.locator('.rn-sc-many')
    const query = by('search')
    await query.fill('Мира вода')
    assert.match(await by('all').innerText(), /130/)
    const position = await list.evaluate(node => { node.scrollTop = 932; return node.scrollTop })
    assert.ok(position > 0)
    const shown = await list.evaluate(node => {
      const area = node.getBoundingClientRect()
      const frame = node.closest('.rn-dialog-body').getBoundingClientRect()
      return [...node.querySelectorAll('input[type=checkbox]:enabled')].filter(check => {
        const r = check.getBoundingClientRect(), y = (r.top + r.bottom) / 2
        return r.height && y >= Math.max(0, area.top, frame.top) && y < Math.min(innerHeight, area.bottom, frame.bottom)
      }).map(check => check.closest('.rn-sc-row').dataset.changeKey)
    })
    assert.ok(shown.length >= 1 && shown.length < 20)
    await click('visible')
    assert.equal(await page.locator('[data-changes=select]:checked').count(), shown.length)
    await fit()
    if (process.env.NP_SCREENSHOTS)
      await page.screenshot({path: process.env.NP_SCREENSHOTS + '/changes-' + lang + '.png'})
    await click('preview')
    assert.deepEqual((await last()).data.keys, shown)
    await click('back')
    assert.equal(await list.evaluate(node => node.scrollTop), position)
    const mid = page.locator('[data-change-key="' + shown[Math.floor(shown.length / 2)] + '"]')
    await by('details', mid).click()
    await click('back')
    assert.ok(await by('details', mid).evaluate(b => b === document.activeElement))
    assert.ok(Math.abs(await list.evaluate(node => node.scrollTop) - position) < 2)
    assert.equal(await query.inputValue(), 'Мира вода')
    await click('all')
    assert.equal(await page.locator('[data-changes=select]:checked').count(), 130)
    await query.fill('river101')
    assert.match(await by('count').innerText(), /129/)
    await click('all')
    await click('preview')
    assert.equal((await last()).data.keys.length, 130)
    await click('back')
    await click('none')
    await query.fill('gm_4')
    assert.ok(await by('all').isDisabled())
    assert.ok(await by('visible').isDisabled())
    await query.press('Escape')
    assert.equal(await query.inputValue(), '')
    await click('all')
    assert.equal(await page.locator('[data-changes=select]:checked').count(), 132)
    assert.ok(!await page.locator('[data-change-key="__proto__"] input').isChecked())
  }
}

async function sizes() {
  const screens = [[1366, 768], [1024, 680]]
  if (!process.argv.includes('--desktop')) screens.push([580, 320], [320, 540])
  for (const [width, height] of screens) {
    await page.setViewportSize({ width, height })
    await begin({ lang: width > 580 ? 'en' : 'ru', long: true })
    await fit()
    await click('details', 'parameter')
    await fit()
    await click('back')
    await click('capture')
    await by('template').selectOption('owl')
    await fit()
    await click('back')
    await click('preview')
    for (const item of await page.locator('summary').all()) await item.click()
    await page.locator('pre').waitFor()
    await fit()
  }
}

try {
  await setup()
  await selection()
  await templatesAndWeb()
  await remote()
  await guards()
  await catalog()
  await visibleSelection()
  await bridge()
  await sizes()
  assert.deepEqual(errors, [])
  console.log('GM changes OK · RU/EN · local, web, client, excursion · role/session/revision · visible rows and all matches')
} catch (error) {
  console.error(errors, await text().then(s => s.slice(0, 400)).catch(() => 'No dialog'))
  throw error
} finally {
  await browser.close()
}
