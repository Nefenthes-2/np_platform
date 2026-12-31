// Run the actual Runner menu and the controller in memory. All module
// requests go through the desktop allowlist. No renderer file access.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { setTimeout as wait } from 'node:timers/promises'
import { example } from '../../../desktop/examples.js'
import { gameController } from '../../../desktop/game.js'
import { page as desktopResource } from '../../../desktop/protocol.js'
import { blankProject, buildProject, decodeSave } from '../../project/index.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true,
  args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'] })
const page = await browser.newPage({ viewport: { width: 1024, height: 680 }, serviceWorkers: 'block' })
const errors = []
page.on('pageerror', err => errors.push(err.message))
page.setDefaultTimeout(7500)
// np://desktop is a secure context. Match it so real request IDs work here too.
const origin = 'https://workshop.invalid'
const status = game => game.table.status()
const sid = game => status(game).view.sessionId
const list = game => game.exchange('workshop.list', {}, sid(game))
const menu = page.locator('button[data-runner=workshop]')
const by = (name, id) => page.locator('[data-workshop="' + name + '"]' + (id == null ? '' : '[data-id="' + id + '"]'))
const click = (name, id) => by(name, id).click()
const open = async () => { await menu.click(); await by('label').waitFor() }

async function setup() {
  await page.route('**/*', async route => {
    const { origin: from, pathname } = new URL(route.request().url())
    if (from !== origin || pathname === '/favicon.ico') return route.abort()
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', body:
      '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/desktop/theme.css">' +
      '<link rel="stylesheet" href="/packages/runner/style.css"><style>body{display:block}</style>' +
      '<main style="width:100%;height:100%"></main>' })
    const response = await desktopResource({ url: 'np://desktop' + pathname, method: 'GET' })
    if (!response.ok) { errors.push(pathname); return route.abort() }
    return route.fulfill({ contentType: response.headers.get('content-type'), body: Buffer.from(await response.arrayBuffer()) })
  })
  await page.goto(origin)
  assert.ok(await page.evaluate(() => isSecureContext && typeof crypto.randomUUID === 'function'))
}

async function until(condition) {
  const end = Date.now() + 8000
  while (!condition()) {
    if (Date.now() > end) assert.fail('Не завершилось обновление комнаты.')
    await wait(15)
  }
}

async function table(source, remote, run) {
  const owner = gameController(), leader = gameController(), observer = gameController(), restored = gameController()
  const gm = remote ? leader : owner
  const screenState = () => ({ ...status(gm), portraits: {} })
  const binding = 'workshop' + randomUUID().replaceAll('-', '')
  try {
    owner.play(source, { seed: 1 })
    if (remote) {
      const password = randomUUID()
      const { endpoint } = await owner.table.host({ host: '127.0.0.1', port: 0, name: 'Хост', password })
      await leader.table.join({ ...endpoint, name: 'Ведущий', password })
      await observer.table.join({ ...endpoint, name: 'Зритель', password })
      assert.ok(owner.table.dispatch({ kind: 'delegate', player: status(leader).me }).ok)
      await until(() => status(leader).view.role === 'gm' && sid(observer) === sid(owner))
    }
    await page.exposeFunction(binding, async (op, data, sessionId) => {
      assert.match(op, /^workshop\.(list|preview|apply)$/)
      const answer = await gm.exchange(op, data, sessionId)
      return { answer, next: screenState() }
    })
    await page.evaluate(async ({ state, binding }) => {
      const { mountRunner } = await import('/packages/runner/view.js')
      window.background = []
      window.runner = mountRunner(document.querySelector('main'), {
        status: async () => state,
        exchange: async (...args) => {
          const { next, answer } = await window[binding](...args)
          state = next
          runner.update(next)
          return answer
        },
        dispatch: async command => { background.push(command.kind); return { ok: false } },
        check: async () => ({ ok: false }),
      })
      runner.update(state)
    }, { state: screenState(), binding })

    async function apply(action = 'preview') {
      const start = sid(gm), before = owner.download()
      await click(action)
      await by('apply').waitFor()
      assert.deepEqual(owner.download(), before)
      await click('apply')
      await by('window').waitFor({ state: 'detached' })
      assert.notEqual(sid(gm), start)
      assert.ok(status(gm).extras.workshop)
    }
    async function dispatch(command) {
      const result = await gm.table.dispatch(command)
      assert.ok(result.ok, result.message)
      await until(() => status(owner).view.revision === status(gm).view.revision)
      await page.evaluate(next => runner.update(next), screenState())
    }
    await run({ gm, owner, apply, dispatch, observer })
    assert.deepEqual(await page.evaluate(() => background), [])
    if (remote) {
      await until(() => sid(observer) === sid(gm))
      assert.ok(!status(observer).extras?.workshop && !status(owner).extras?.workshop)
      await assert.rejects(list(observer))
    }
    restored.recover(source, owner.download())
    return { entities: status(restored).view.entities, catalog: await list(restored) }
  } catch (reason) {
    console.error(await by('error').allTextContents())
    throw reason
  } finally {
    await Promise.all([leader.close(), observer.close(), owner.close(), restored.close()])
    await page.evaluate(() => { window.runner?.destroy(); document.querySelector('main').replaceChildren() })
  }
}

async function linked(key) {
  const source = blankProject(await example(key))
  const { entities, catalog } = await table(source, true, async ({ gm, owner, apply }) => {
    const { templateGroup: { labels } } = await list(gm)
    await open()
    await page.keyboard.press('Control+s')
    await page.keyboard.press('t')
    const before = owner.download()
    await click('group')
    await by('back').waitFor()
    assert.deepEqual(await page.locator('.rn-ws-group-label').allInnerTexts(), labels)
    await click('back')
    assert.deepEqual(owner.download(), before)
    await apply('group')
    const saved = decodeSave(owner.download(), buildProject(source))
    assert.deepEqual(saved.assignments, {})
    assert.deepEqual(saved.pending, [])
    await open()
    assert.equal(await by('group').count(), 0)
    assert.equal(await by('label').inputValue(), labels[0])
    assert.deepEqual((await list(gm)).entities.map(e => e.label).sort(), [...labels].sort())
  })
  assert.equal(catalog.templateGroup, undefined)
  assert.ok(catalog.entities.length && !catalog.entities.some(e => e.participant))
  assert.ok(!Object.values(entities).some(e => e.position))
  // Print coverage separately. Group membership is a host decision.
  console.log(key, '· добавлено из библиотеки', catalog.entities.length, '/', source.campaign.templates.length)
}

async function revisitBlank() {
  const { entities, catalog } = await table(blankProject(), true, async ({ gm, apply, dispatch }) => {
    const visit = async () => { await open(); await click('convert') }
    const fields = async () => (await list(gm)).entities.find(row => row.id === 'empty_0').custom
    await open()
    await apply()
    await visit()
    await click('add-field')
    await by('custom-name').fill('Цена')
    await click('add-field')
    await by('custom-name').last().fill('Редкий')
    await by('custom-type').last().selectOption('Boolean')
    await apply()
    await dispatch({ kind: 'set', actor: 'empty_0', field: 'Цена', value: 6 })
    await visit()
    assert.equal(await by('custom-value').first().inputValue(), '6')
    assert.equal(await by('custom-value').last().inputValue(), 'false')
    await click('add-field')
    await by('custom-name').last().fill('Заметка')
    await by('custom-type').last().selectOption('String')
    await by('custom-value').last().fill('A')
    await apply()
    assert.deepEqual((await fields()).map(field => field.value), [6, false, 'A'])
    await visit()
    await by('custom-value').first().fill('8')
    await by('remove-field').nth(1).click()
    await apply()
    assert.deepEqual((await fields()).map(field => field.value), [8, 'A'])
    await visit()
    await by('remove-field').first().click()
    await click('remove-field')
    await apply()
    await visit()
    assert.equal(await by('custom-name').count(), 0)
    await click('add-field')
    await by('custom-name').fill('Заново')
    await by('custom-value').fill('2')
    await apply()
  })
  assert.deepEqual(entities.empty_0.fields, { Заново: 2 })
  assert.deepEqual(catalog.entities[0].custom, [{ name: 'Заново', type: 'Number', value: 2 }])
  console.log('TLS · empty_0, повторное открытие, set, добавление, изменение и удаление полей')
}

async function selectedTemplate() {
  const source = blankProject(await example('arena'), { map: true })
  const { catalog } = await table(source, false, async ({ owner, gm, apply }) => {
    const { sources, templateGroup } = await list(gm)
    const lev = sources.find(s => s.kind === 'template' && s.label === 'Лев')
    assert.equal(templateGroup.labels[0], 'Ира')
    await open()
    await click('source', lev.id)
    await by('hidden').check()
    await by('participant').check()
    await by('place').check()
    await by('label').fill('Другое имя')
    await click('linked-group')
    await by('back').waitFor()
    assert.deepEqual(await page.locator('.rn-ws-group-label').allInnerTexts(), ['Лев', 'Счёт боя', 'Ира'])
    await click('back')
    await apply('linked-group')
    assert.deepEqual(decodeSave(owner.download(), buildProject(source)).assignments, {})
    await open()
    assert.equal(await by('label').inputValue(), 'Лев')
  })
  assert.equal(catalog.entities.find(e => e.id === 'empty_0').label, 'Лев')
  assert.ok(catalog.entities.every(e => !e.position && !e.hidden && !e.participant))
  console.log('Арена · группа от Льва, без заготовки и настроек формы')
}

async function fillBlank(key) {
  const source = blankProject(await example(key), { map: true })
  const build = buildProject(source)
  const { entities, catalog } = await table(source, true, async ({ owner, gm, dispatch, observer, apply }) => {
    await open()
    await by('hidden').check()
    await by('participant').check()
    await click('add-field')
    await by('custom-name').fill('Временное')
    await apply()
    const player = status(observer).me
    await dispatch({ kind: 'assign', actor: 'empty_0', player })
    const template = (await list(gm)).sources.find(s => s.kind === 'template' && s.label === 'Ира')
    assert.equal(template.linked, true)
    await open()
    await click('convert')
    await by('custom-value').fill('99')
    await click('source', template.id)
    // Conversion cannot drop the original visibility or participation.
    // These are now explained, read-only flags on a hidden participant.
    for (const key of ['hidden', 'participant']) {
      const field = by(key)
      assert.ok(await field.isChecked())
      assert.ok(await field.isDisabled())
      assert.ok(await field.getAttribute('aria-description'))
    }
    await by('label').fill('Игнорировать')
    if (await by('place').count()) await by('place').check()
    const before = owner.download()
    await click('linked-group')
    await by('back').waitFor()
    const labels = await page.locator('.rn-ws-group-label').allInnerTexts()
    assert.equal(labels[0], template.label)
    await click('back')
    assert.deepEqual(owner.download(), before)
    await apply('linked-group')
    const saved = decodeSave(owner.download(), build)
    assert.deepEqual(saved.assignments, { empty_0: player })
    assert.deepEqual(saved.pending, [])
    assert.deepEqual((await list(gm)).entities.map(e => e.label).sort(), [...labels].sort())
    await open()
    assert.equal(await by('label').inputValue(), template.label)
    assert.equal(await by('convert').count(), 0)
  })
  const hero = catalog.entities.find(row => row.id === 'empty_0')
  assert.ok(hero.hidden && hero.participant && !hero.blank && !hero.custom)
  assert.equal(hero.label, 'Ира')
  assert.ok(!Object.hasOwn(entities.empty_0.fields, 'Временное'))
  assert.ok(catalog.entities.length > 1 && catalog.entities.every(row => !row.position))
  console.log(key, '· заготовка → Ира, группа вне карты, прежнее назначение')
}

async function author(remote) {
  const source = blankProject(await example('crossing'))
  const { entities, catalog } = await table(source, remote, async ({ gm, apply }) => {
    await open()
    await apply()
    await open()
    assert.equal(await by('label').inputValue(), 'empty_0')
    await by('label').fill('Дозорный')
    await apply()
    await open()
    await click('map')
    await by('width').fill('32')
    await by('height').fill('18')
    await apply()
    await open()
    await click('convert')
    const guard = (await list(gm)).sources.find(s => s.kind === 'template' && s.label === 'Гоблин')
    await click('source', guard.id)
    await by('place').check()
    await by('x').fill('0')
    await by('y').fill('17')
    await page.locator('[data-workshop=field][data-field="щит"]').fill('4')
    await apply()
    await open()
    await click('capture')
    await by('label').fill('Смотритель')
    await apply()
    const saved = (await list(gm)).sources.find(e => e.kind === 'personal')
    assert.equal(saved.label, 'Смотритель')
    await open()
    await click('create')
    await click('source', saved.id)
    await by('hidden').check()
    await apply()
    await open()
    await click('create')
    await click('source', saved.id)
    await apply('forget')
    await open()
    await click('create')
    for (const [name, type, value] of [['мощь', 'Number', '3'], ['вещь', 'String', 'Ключ'], ['найдено', 'Boolean', 'true']]) {
      await click('add-field')
      await by('custom-name').last().fill(name)
      await by('custom-type').last().selectOption(type)
      const input = by('custom-value').last()
      if (type === 'Boolean') await input.selectOption(value)
      else await input.fill(value)
    }
    await apply()
    const formula = (await list(gm)).formulas.find(f => f.expression === 'self.урон')
    async function editFormula() {
      await open()
      await click('formulas')
      await by('search').fill('Путник.Бросок цель.щит')
      await click('formula', formula.id)
    }
    await editFormula()
    await by('expression').fill('max(1, self.урон + 1)')
    await apply()
    await editFormula()
    assert.equal(await by('expression').inputValue(), 'max(1, self.урон + 1)')
    await click('restore')
    await apply()
    assert.equal((await list(gm)).formulas.find(f => f.id === formula.id).expression, formula.original)
  })
  assert.equal(catalog.map.width, 32)
  assert.equal(catalog.map.height, 18)
  assert.ok(!catalog.sources.some(e => e.kind === 'personal'))
  const guard = catalog.entities.find(e => e.id === 'empty_0')
  assert.equal(guard.type, 'Страж')
  assert.equal(guard.label, 'Дозорный')
  assert.deepEqual(guard.position, { x: 0, y: 17 })
  assert.ok(entities.empty_1.hidden && !entities.empty_1.position)
  assert.equal(entities.empty_1.label, 'Смотритель')
  for (const id of ['empty_0', 'empty_1']) assert.equal(entities[id].fields.щит, 4)
  assert.deepEqual(entities.empty_2.fields, { мощь: 3, вещь: 'Ключ', найдено: true })
  console.log(remote ? 'TLS' : 'Local', '· 10 правок, партия восстановлена')
}

async function inlineRename(remote) {
  const source = await example('lighthouse')
  const result = await table(source, remote, async ({ gm, owner, observer }) => {
    const inline = page.locator('[data-inline-name]')
    const title = page.locator('.rn-hero-title[data-rename-actor=ira]')
    const expected = structuredClone(status(gm).view.entities)
    const start = sid(gm)
    await title.dblclick()
    await inline.fill('Отмена')
    await inline.press('Escape')
    await inline.waitFor({ state: 'detached' })
    assert.equal(sid(gm), start)
    assert.deepEqual(status(gm).view.entities, expected)
    await page.locator('.rn-tag[data-rename-actor=ira]').dblclick()
    await inline.fill('Арда')
    await inline.press('Enter')
    await inline.waitFor({ state: 'detached' })
    await until(() => sid(gm) !== start && sid(owner) === sid(gm))
    expected.ira.label = 'Арда'
    assert.deepEqual(status(gm).view.entities, expected)
    assert.equal(await title.textContent(), 'Арда')
    if (!remote) return
    await until(() => sid(observer) === sid(gm))
    assert.equal(status(observer).view.entities.ira?.label, 'Арда')
    const delegate = id => assert.ok(owner.table.dispatch({ kind: 'delegate', player: id }).ok)
    const update = () => page.evaluate(next => runner.update(next), { ...status(gm), portraits: {} })
    const me = status(gm).me
    await page.locator('.rn-identity h2[data-rename-actor=ira]').dblclick()
    await inline.fill('Отозвано')
    delegate(status(owner).me)
    await until(() => !status(gm).extras?.workshop && status(gm).view.role !== 'gm' && sid(gm) === sid(owner))
    const after = sid(gm)
    await update()
    assert.equal(await inline.count(), 0)
    await assert.rejects(list(gm))
    await title.dblclick()
    await page.keyboard.press('F2')
    assert.equal(await inline.count(), 0)
    assert.equal(sid(gm), after)
    assert.equal(status(owner).view.entities.ira.label, 'Арда')
    delegate(me)
    await until(() => !!status(gm).extras?.workshop && status(gm).view.role === 'gm')
    await update()
  })
  assert.equal(result.entities.ira.label, 'Арда')
  assert.equal(result.catalog.entities.find(item => item.id === 'ira').label, 'Арда')
  console.log(remote ? 'TLS' : 'Local', '· inline rename, cancellation, save and role checks passed')
}

try {
  await setup()
  await inlineRename(false)
  await inlineRename(true)
  await author(false)
  await author(true)
  await revisitBlank()
  await selectedTemplate()
  for (const key of ['tidegate', 'arena', 'outpost', 'expedition']) await linked(key)
  for (const key of ['tidegate', 'arena', 'outpost', 'expedition']) await fillBlank(key)
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
