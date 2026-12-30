// Optional, headless integration check. Run from packages/maker on a checkout
// of NP Platform. PLAYWRIGHT_PATH may point to a local Playwright installation.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspect, parse } from '../../../desktop/inspect.js'
import { inspectPacks } from '../../../desktop/pack-inspector.js'
import { tryAction } from '../../../desktop/try-action.js'
import { example } from '../../../desktop/examples.js'
import { encodeGenerator, readGenerator, writeGenerator } from '../../../desktop/generator-file.js'
import { formatLambda } from '../../../script.js'
import { buildProject, exportProject, importProject, readJSON, readProject, writeProject } from '../../project/index.js'
import { createSession } from '../../engine/index.js'
import { checkModes, checkPassage } from './modes.mjs'
import { checkCartography } from './cartography.mjs'
import { checkZoneLayers } from './zone-layers.mjs'
import { checkMapCatalog } from './map-catalog.mjs'
import { checkInspector } from './inspector.mjs'
import { checkInspectorInput } from './inspector-input.mjs'
import { checkInspectorGroup } from './inspector-group.mjs'
import { checkFrontier } from './frontier.mjs'
import { checkGenerators } from './generators.mjs'
import { checkSheets } from './sheets.mjs'
import { checkTemplates } from './templates.mjs'
import { checkTiming } from './timing.mjs'
import { checkTeams } from './teams.mjs'
import { checkAtlas } from './atlas.mjs'
import { checkEncounters } from './encounters.mjs'
import { checkNumbers } from './numbers.mjs'
import { checkParameters } from './parameters.mjs'
import { checkStatuses } from './status-editor.mjs'
import { checkAuthoring } from './authoring.mjs'
import { checkTrialDetails } from './trial-details.mjs'
import { checkVolley } from './volley.mjs'
import { checkFunctions } from './function-editor.mjs'
import { checkDataTypes } from './data-type-editor.mjs'
import { checkPriorities } from './priority-editor.mjs'
import { checkResources } from './resources.mjs'
import { checkPacks } from './packs.mjs'
import { checkEntityLibrary } from './entity-library.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const browser = await chromium.launch({ headless: true,
  ...(process.env.BROWSER_PATH ? { executablePath: process.env.BROWSER_PATH } : {}) })
const scratch = await mkdtemp(join(tmpdir(), 'np-maker-check-'))
const npent = join(scratch, 'piece.npent')
const npgen = join(scratch, 'template.npgen')
const illustrated = await example('lighthouse', (name, data) => ({ name, data: data.toString('base64'), mime: 'image/png' }))
const library = await example('lighthouse')
let folder = join(scratch, 'draft'), exported = join(scratch, 'export.npprj')
const pageErrors = [], exports = [], previews = [], saves = []
let jsonCalls = 0
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.setDefaultTimeout(5000)
page.on('pageerror', e => { pageErrors.push(e.message); console.error(e.message) })
page.on('console', e => { if (e.type() === 'error') console.error(e.text()) })
const shell = '<!doctype html><html lang="ru"><meta charset="utf-8"><link rel="stylesheet" href="/desktop/theme.css">' +
  '<link rel="stylesheet" href="/packages/maker/style.css"><body><header class="np-head">NP Maker</header>' +
  '<main><section id="maker"></section></main></body></html>'
const root = new URL('../../../', import.meta.url)
const csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data: 'self'"
async function serve(route) {
  const { pathname } = new URL(route.request().url())
  if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: shell, headers: { 'Content-Security-Policy': csp } })
  if (!/^\/(?:packages\/(?:maker|shared)\/[\w-]+\.(?:js|css)|packages\/engine\/(?:vision|grid|wilderness|generator-placement)\.js|packages\/project\/(?:generators|blank-type|src\/checks)\.js|desktop\/theme\.css)$/.test(pathname)) return route.abort()
  const body = await readFile(new URL(pathname.slice(1), root))
  await route.fulfill({ contentType: pathname.endsWith('.js') ? 'text/javascript' : 'text/css', body })
}
await page.route('**/*', serve)
let opened, liveTrial, trialRequest = 0
await page.exposeFunction('bridge', async (method, ...args) => {
  const source = args[0]
  switch (method) {
    case 'pickEntity': return (await import('../../project/index.js')).readEntity(npent)
    case 'exportEntity':
      await (await import('../../project/index.js')).exportEntity(npent, ...args)
      return true
    case 'importEntity': return (await import('../../project/index.js')).importEntity(...args)
    case 'inspect': return inspect(source)
    case 'inspectPacks': return inspectPacks(...args)
    case 'tryAction': return tryAction(...args)
    case 'parse': return parse(...args)
    case 'format': return formatLambda(source)
    case 'readJSON': {
      jsonCalls++
      return readJSON(source)
    }
    case 'pickImage': return illustrated.assets.ira
    case 'importGenerator': return readGenerator(npgen, source)
    case 'exportGenerator':
      await writeGenerator(npgen, encodeGenerator(source))
      return true
    case 'preview': {
      const session = createSession(buildProject(source))
      previews.push(session)
      liveTrial = session
      return session.view('gm')
    }
    case 'probe':
      if (source === null) {
        liveTrial = null
        return null
      }
      return liveTrial.dispatch('gm', { ...source, requestId: ++trialRequest })
    case 'open': return opened || readProject(folder)
    case 'saveDraft': {
      await writeProject(folder, source)
      saves.push(args[1])
      return { path: folder }
    }
    case 'exportProject': {
      await exportProject(exported, source)
      exports.push(await importProject(exported))
      return { path: exported }
    }
    default: throw new Error(method)
  }
})
const $ = selector => page.locator(selector)
const by = name => $('[data-maker="' + name + '"]')
const press = name => by(name).click()
const modal = () => $('dialog[open]').last()
const button = (text, parent = page) => parent.getByRole('button', { name: text, exact: true })
const field = text => modal().getByLabel(text, { exact: true })
const source = () => page.evaluate(() => maker.source())
const dirty = () => page.evaluate(() => maker.dirty())
const load = (value, guide) => page.evaluate(([value, guide]) => maker.load(value, guide), [value, guide])
const tick = () => page.waitForFunction(() => !document.querySelector('dialog[open]') &&
  !document.querySelector('[data-maker="inspect"]').textContent.includes('…'))
const submit = async () => {
  await modal().locator('button[type=submit]').click()
  await tick()
}
async function screenshot(key, target = page) {
  if (process.env.MAKER_SHOTS) {
    await mkdir(process.env.MAKER_SHOTS, { recursive: true })
    await target.screenshot({ path: join(process.env.MAKER_SHOTS, key + '.png') })
  }
}
async function viewportCheck(key) {
  await page.waitForFunction(() => !document.querySelector('.mk-chart') || document.querySelector('[data-cell]'))
  const issues = await page.evaluate(() => [...document.querySelectorAll('.mk-toolbar,.mk-panel,.mk-main,.mk-left,.mk-inspector,.mk-party,.mk-card,.mk-modal-body')]
    .filter(n => n.scrollWidth > n.clientWidth + 2 &&
      !(n.classList.contains('mk-party') && getComputedStyle(n).overflowX === 'auto'))
    .map(n => [n.className, n.scrollWidth, n.clientWidth]))
  await screenshot(key)
  assert.deepEqual(issues, [], key + ' horizontal overflow ' + JSON.stringify(issues))
  assert.equal(await $('body').getByText('Исправьте структуру черновика').count(), 0)
}
try {
  // SHA-256 via Web Crypto needs a secure context, as in the desktop app.
  await page.goto('https://np.test/')
  await page.evaluate(async () => {
    const { mountMaker } = await import('/packages/maker/view.js')
    const api = window.api = { changed() { window.changed = (window.changed || 0) + 1 } }
    for (const key of ['inspect', 'open', 'saveDraft', 'exportProject', 'parse', 'format', 'tryAction', 'pickImage',
      'pickEntity', 'importEntity', 'exportEntity', 'inspectPacks'])
      api[key] = (...args) => window.bridge(key, ...args)
    const { quickTest } = await import('/packages/maker/quick-test.js')
    api.preview = async source => {
      const view = await window.bridge('preview', source)
      quickTest(document.querySelector('#maker'), view, source, cmd => window.bridge('probe', cmd))
      return true
    }
    window.maker = mountMaker(document.querySelector('#maker'), api)
  })
  const suites = new Set(process.argv.slice(2))
  const run = name => !suites.size || suites.has('--' + name)
  if (run('legacy')) await checkPreviousScenarios()
  if (run('large')) {
    folder = join(scratch, 'pass')
    exported = join(scratch, 'pass.npprj')
    await checkCartography({ page, $, press, button, field, source, dirty, load, tick,
      submit, viewportCheck, previews, exports, library })
  }
  if (run('catalog')) {
    opened = null
    folder = join(scratch, 'catalog')
    exported = join(scratch, 'catalog.npprj')
    await checkMapCatalog({ page, $, press, field, modal, source, tick,
      submit, load, viewportCheck, exports, library })
  }
  if (run('inspector')) {
    opened = null
    folder = join(scratch, 'inspector')
    exported = join(scratch, 'inspector.npprj')
    const tools = { page, $, press, field, modal, button, tick, load, dirty, source,
      submit, viewportCheck, exports, library, saves }
    await checkInspector(tools)
    await checkInspectorInput(tools)
    await checkInspectorGroup(tools)
  }
  if (run('layers')) {
    opened = null
    folder = join(scratch, 'layers')
    exported = join(scratch, 'layers.npprj')
    await checkZoneLayers({ page, $, press, field, modal, button, source, tick,
      submit, load, viewportCheck, exports, library })
  }
  if (run('sheets')) {
    folder = join(scratch, 'sheets')
    exported = join(scratch, 'sheets.npprj')
    await checkSheets({ page, $, press, button, field, modal, source, dirty, load, tick,
      submit, viewportCheck, exports })
  }
  if (run('templates')) await checkTemplates({ page, $, press, field, modal, button, source, tick,
    submit, dirty, load, viewportCheck, illustrated, library })
  if (run('timing')) {
    exported = join(scratch, 'timing.npprj')
    await checkTiming({ page, $, press, field, modal, button, source, tick, submit, dirty,
      load, viewportCheck, library, exports })
  }
  if (run('teams')) {
    exported = join(scratch, 'teams.npprj')
    await checkTeams({ page, $, press, field, modal, button, source, tick,
      submit, dirty, load, viewportCheck, exports })
  }
  if (run('atlas')) {
    folder = join(scratch, 'atlas')
    exported = join(scratch, 'atlas.npprj')
    await checkAtlas({ page, $, press, field, modal, button, source, tick,
      submit, dirty, load, viewportCheck, library, exports })
  }
  if (run('encounters')) {
    exported = join(scratch, 'encounters.npprj')
    await checkEncounters({ page, $, press, field, modal, button, source, tick,
      submit, dirty, load, viewportCheck, exports })
  }
  if (run('numbers')) {
    exported = join(scratch, 'numbers.npprj')
    await checkNumbers({ page, $, press, button, source, tick, submit, dirty, load, viewportCheck, library, exports })
  }
  if (run('parameters')) {
    opened = null
    folder = join(scratch, 'parameters')
    exported = join(scratch, 'parameters.npprj')
    await checkParameters({ page, $, press, field, modal, button, source, tick,
      submit, dirty, load, viewportCheck, library, exports })
  }
  if (run('functions')) await checkFunctions({ page })
  if (run('priorities')) await checkPriorities({ page })
  if (run('types')) await checkDataTypes({ page, $, press, field, modal, source, tick,
    dirty, load, viewportCheck })
  if (run('statuses')) await checkStatuses({ page, $, press, field, modal, source, tick,
    submit, dirty, load, viewportCheck })
  if (run('details')) {
    await checkTrialDetails({ page, $, press, field, modal, button, source, tick,
      submit, dirty, load, viewportCheck })
  }
  if (run('volley')) {
    opened = null
    folder = join(scratch, 'volley')
    exported = join(scratch, 'volley.npprj')
    await checkVolley({ page, $, press, field, modal, button, source, tick,
      submit, dirty, load, viewportCheck, exports })
  }
  if (run('authoring')) {
    opened = null
    folder = join(scratch, 'authoring')
    exported = join(scratch, 'authoring.npprj')
    await checkAuthoring({ page, $, press, field, modal, button, source, tick,
      submit, dirty, load, viewportCheck, exports, pickShift: () => { exported = join(scratch, 'guard-shift.npprj') } })
  }
  if (run('travel')) {
    opened = null
    folder = join(scratch, 'passage')
    exported = join(scratch, 'passage.npprj')
    await checkPassage({ page, $, press, field, modal, source, tick, load, submit, exports, screenshot })
  }
  if (run('frontier')) {
    opened = null
    folder = join(scratch, 'frontier')
    exported = join(scratch, 'frontier.npprj')
    await checkFrontier({ page, $, press, field, modal, button, source, tick,
      submit, dirty, load, viewportCheck, library, exports })
  }
  if (run('generators')) {
    opened = null
    folder = join(scratch, 'generators')
    exported = join(scratch, 'generators.npprj')
    await checkGenerators({ page, $, press, field, modal, button, source, tick,
      submit, dirty, load, viewportCheck, library, exports, screenshot, serve, csp })
  }
  if (run('packs')) {
    opened = null
    exported = join(scratch, 'packs.npprj')
    await checkPacks({ page, $, press, modal, field, source, tick, dirty, load, viewportCheck, exports, scratch,
      switchExport() { exported = join(scratch, 'destination-packs.npprj') } })
  }
  if (run('resources')) {
    opened = null
    folder = join(scratch, 'resources')
    exported = join(scratch, 'resources.npprj')
    await checkResources({ page, $, press, field, modal, source, tick,
      submit, dirty, load, viewportCheck, exports, folder, scratch })
  }
  if (run('entity-library')) {
    opened = null
    folder = join(scratch, 'instances')
    exported = join(scratch, 'instances.npprj')
    await checkEntityLibrary({ page, $, press, field, modal, source, tick,
      submit, dirty, load, viewportCheck, folder, exported, saves,
      switchFolder() { folder = join(scratch, 'blank-campaign'); return folder } })
  }
  await page.evaluate(() => maker.destroy())
  assert.equal(await $('#maker > *').count(), 0)
  assert.deepEqual(pageErrors, [])
} catch (error) {
  console.error(await page.locator('body').innerText().catch(() => 'closed'))
  await screenshot('failure')
  throw error
} finally {
  await browser.close()
  await rm(scratch, { recursive: true, force: true })
}

async function checkPreviousScenarios() {
  await load(illustrated)
  assert.deepEqual(await source(), illustrated)
  assert.equal(await dirty(), false)
  for (const [width, height] of [[1440, 900], [1024, 680]]) {
    await page.setViewportSize({ width, height })
    for (const pageName of ['map', 'entities', 'campaign', 'rules']) {
      await press(pageName)
      await viewportCheck(pageName + '-' + width)
    }
  }
  console.log('Layout with the shell theme passed')
  await load(library)
  await press('rules')
  await page.setViewportSize({ width: 1440, height: 900 })
  await $('[data-type="Техник"]').click()
  for (const selector of ['[data-field="подготовка"]','[data-field="силы"]','[data-action="Шаг"]','[data-action="Начало"]']) {
    await $(selector + ' .mk-item').click()
    await submit()
    assert.deepEqual(await source(), library)
  }
  await press('entities')
  await $('[data-field="подготовка"] .mk-value').click()
  await submit()
  assert.equal(await dirty(), false)
  await press('rules')
  console.log('Unchanged fields, actions, triggers and inherited values keep the same source')
  await $('[data-field="лимит"] .mk-item').click()
  await field('Формула').fill('3 + self.подготовка')
  await modal().getByText(/Ира = 5/).waitFor()
  await screenshot('formula')
  await submit()
  assert.equal((await source()).rules.types.Техник.fields.лимит.calc, '3 + self.подготовка')
  assert.equal(await dirty(), true)
  await press('preview')
  await page.locator('.mk-quick-test[open]').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.mk-quick-test').waitFor({ state: 'detached' })
  assert.equal(previews[0].view('gm').entities.ira.fields.лимит, 5)
  await press('undo')
  await tick()
  assert.deepEqual(await source(), library)
  await press('redo')
  await tick()
  console.log('Formula, real session, undo and redo passed')
  await $('[data-field="лимит"] .mk-item').click()
  await button('В дерево', modal()).click()
  await button('В текст', modal()).waitFor()
  assert.deepEqual(JSON.parse(await field('Формула').inputValue()), { '+': [3, { var: 'self.подготовка' }] })
  await button('В текст', modal()).click()
  await button('В дерево', modal()).waitFor()
  await field('Формула').fill('3 + )')
  await modal().locator('mark').waitFor()
  await screenshot('syntax')
  await submit()
  await press('preview')
  await tick()
  await press('export')
  await tick()
  assert.equal(previews.length, 1)
  assert.equal(exports.length, 0)
  await press('save')
  await page.waitForFunction(() => !maker.dirty())
  assert.equal((await readProject(folder)).rules.types.Техник.fields.лимит.calc, '3 + )')
  await $('.mk-log .mk-error').first().click()
  await field('Формула').fill('3 + self.подготовка')
  await submit()
  await $('[data-type="Ключ"]').click()
  await $('[data-action="Настроить"] .mk-item').click()
  await field('Имя в правилах').fill('Починить')
  await field('Подпись').fill('Починить маяк')
  await screenshot('grant')
  await submit()
  const renamed = await source()
  assert.deepEqual(renamed.campaign.ui.actions.Починить, {
    ...library.campaign.ui.actions.Настроить,
    label: 'Починить маяк', input: { kind: 'entity', param: 'target' },
  })
  assert.deepEqual(renamed.rules.types.Ключ.grants.Починить, library.rules.types.Ключ.grants.Настроить)
  assert.equal(renamed.campaign.ui.actions.Настроить, undefined)
  assert.deepEqual(inspect(renamed).errors, [])
  const replay = createSession(buildProject(renamed))
  const act = (actor, action, args) => {
    const { sessionId, revision } = replay.view('gm')
    const result = replay.dispatch('gm', { sessionId, revision, requestId: revision + 1,
      ...(action ? { kind: 'action', action, args } : { kind: 'endTurn' }), actor })
    assert.ok(result.ok, result.message)
    return result.view
  }
  assert.equal(act('ira', 'Шаг', { x: 1, y: 1 }).entities.ira.fields.силы, 3)
  act('ira', 'Шаг', { x: 2, y: 1 })
  act('ira', 'Передать', { target: 'lev' })
  const turn = act('ira')
  const repair = turn.entities.lev.actions.find(a => a.name === 'Починить')
  assert.equal(repair.label, 'Починить маяк')
  assert.deepEqual(repair.input, { kind: 'entity', param: 'target' })
  act('lev', 'Починить', { target: 'panel' })
  assert.equal(act('lev', 'Починить', { target: 'panel' }).entities.panel.fields.свет, true)
  console.log('AST, syntax diagnostic, broken draft and grant rename passed')

  await press('entities')
  await $('[data-entity="ira"]').click()
  await $('[data-field="подготовка"] .mk-value').click()
  await field('подготовка').fill('4')
  await submit()
  const changed = inspect(await source())
  assert.equal(changed.entities.ira.fields.лимит, 7)
  assert.equal(changed.entities.lev.fields.лимит, 5)
  await $('[data-entity="key"]').click()
  await $('[data-field="owner"] .mk-value').click()
  const options = await modal().locator('option').evaluateAll(nodes => nodes.map(n => n.value))
  assert.deepEqual(options, ['', 'ira', 'lev'])
  await modal().locator('select').selectOption('lev')
  await submit()
  await $('[data-entity="lev"]').click()
  await button('Удалить из слоя').click()
  await modal().getByText(/key → owner/).waitFor()
  await button('Отмена', modal()).click()
  await press('map')
  const tool = name => $('[data-tool="' + name + '"]').click()
  const cell = key => $('[data-cell="' + key + '"]')
  await tool('place')
  await cell('2,0').click()
  await $('.mk-toast').getByText(/закрыта/).waitFor()
  await cell('0,1').click()
  await $('.mk-toast').getByText(/занята/).waitFor()
  await cell('2,1').click()
  await tick()
  assert.equal((await source()).campaign.entities.lev.fields.x, 2)
  await tool('wall')
  await cell('2,1').click()
  await tick()
  assert.equal((await source()).campaign.entities.station.fields.настил[1][2], 0)
  assert.ok((await $('.mk-log').innerText()).includes('закрытая клетка'))
  await press('undo')
  await tick()
  await tool('waves')
  await page.getByLabel('Цена кисти').fill('3')
  await page.keyboard.press('Tab')
  const a = await cell('0,2').boundingBox(), b = await cell('3,2').boundingBox()
  await page.mouse.move(a.x + 30, a.y + 30)
  await page.mouse.down()
  await page.mouse.move(b.x + 30, b.y + 30, { steps: 12 })
  await page.mouse.up()
  await tick()
  assert.deepEqual((await source()).campaign.entities.station.fields.настил[2], [3, 3, 3, 3, 1])
  await page.keyboard.press('Control+z')
  await tick()
  assert.deepEqual((await source()).campaign.entities.station.fields.настил[2], [1, 1, 1, 1, 1])
  await cell('1,2').focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await tick()
  assert.deepEqual((await source()).campaign.entities.station.fields.настил[2], [1, 1, 3, 1, 1])
  await page.keyboard.press('Control+s')
  await page.waitForFunction(() => !maker.dirty())
  const saved = await source()
  await load(library)
  await press('file')
  await press('open')
  await page.waitForFunction(() => maker.source().campaign.entities.lev.fields.x === 2)
  assert.deepEqual(await source(), saved)
  await tick()
  await press('export')
  await page.waitForFunction(() => document.querySelector('.mk-toast')?.textContent.includes('export.npprj'))
  assert.deepEqual(exports[0], saved)
  console.log('Entity overrides, relation picker, occupied cells, brush undo, keyboard, disk round trip passed')
  folder = join(scratch, 'blank')
  exported = join(scratch, 'blank.npprj')
  await press('file')
  await press('new')
  await field('Название кампании').fill('Архипелаг')
  await field('ID проекта').fill('archipelago')
  await submit()
  await button('Создать тип').click()
  await field('Имя типа').fill('Капитан')
  await submit()
  await button('Поле').click()
  await field('Имя поля').fill('запас')
  await field('Начальное значение').fill('4')
  await submit()
  await button('Формула').click()
  await field('Имя поля').fill('бонус')
  await button('Конструктор', modal()).click()
  await field('Слева · число').fill('2')
  await field('Справа').selectOption('self.запас')
  await button('Вставить', modal()).click()
  await submit()
  await button('Создать сущность').click()
  await field('ID сущности').fill('капитан')
  await field('Подпись').fill('Мира')
  await submit()
  assert.equal(inspect(await source()).entities.капитан.fields.бонус, 6)
  await button('Подпись и портрет').last().click()
  await button('Выбрать файл', modal()).click()
  await modal().locator('img').waitFor()
  await submit()
  await press('map')
  await button('Создать карту').click()
  await field('Ширина').fill('5')
  await field('Высота').fill('3')
  await submit()
  await tool('place')
  await cell('0,1').click()
  await tick()
  await tool('waves')
  await cell('1,1').click()
  await tick()
  await tool('wall')
  await cell('2,0').click()
  await tick()
  await press('rules')
  await button('Шаг по сетке').click()
  await field('Списывать цену клетки с поля').selectOption('запас')
  await submit()
  await button('Действие').first().click()
  await field('Имя в правилах').fill('Отдохнуть')
  await button('Конструктор', modal()).click()
  await field('Слева').selectOption('self.запас')
  await field('Операция').selectOption('<')
  await field('Справа · число').fill('4')
  await button('Вставить', modal()).click()
  await button('Изменить поле', modal()).click()
  await field('Поле').selectOption('self.запас')
  await field('Действие').selectOption('+=')
  await button('Добавить команду', modal()).click()
  await submit()
  await button('Триггер').click()
  await field('Имя в правилах').fill('Начало')
  await button('Изменить поле', modal()).click()
  await field('Поле').selectOption('self.запас')
  await field('Число или формула').fill('4')
  await button('Добавить команду', modal()).click()
  await submit()
  await press('campaign')
  await $('.mk-main .mk-item').first().click()
  await field('Режим').selectOption('turns')
  await button('Подставить turn_start', modal()).click()
  await submit()
  const built = await source()
  assert.deepEqual(inspect(built).errors, [])
  assert.equal(built.campaign.scene.mode, 'turns')
  assert.equal(built.rules.types.Капитан.actions.Отдохнуть.when, 'self.запас < 4')
  assert.deepEqual(built.rules.types.Капитан.triggers.Начало.do, ['self.запас = 4'])
  assert.equal(built.campaign.scene.map.pieces[0], 'капитан')
  assert.equal(built.campaign.scene.participants[0], 'капитан')
  await press('preview')
  const quick = page.locator('.mk-quick-test[open]')
  await quick.waitFor()
  const game = previews.at(-1)
  const run = async (action, n) => {
    if (action) {
      await quick.locator('[data-quick=action]').selectOption(action)
      if (action === 'Шаг') await quick.locator('[data-cell="1,1"]').click()
      await quick.locator('[data-quick=run]').click()
    } else await quick.locator('[data-quick=end]').click()
    await page.waitForFunction(text =>
      document.querySelector('[data-quick=result][data-state=ok]')?.textContent.includes(text), '→ ' + n)
    assert.equal(game.view('gm').entities.капитан.fields.запас, n)
  }
  await run('Шаг', 2)
  assert.equal(game.view('gm').entities.капитан.fields.бонус, 4)
  await run('Отдохнуть', 3)
  await run(null, 4)
  await page.locator('.mk-quick-test[open] [data-quick=close]').click()
  await page.locator('.mk-quick-test').waitFor({ state: 'detached' })
  assert.deepEqual(await source(), built)
  await press('save')
  await page.waitForFunction(() => !maker.dirty())
  assert.equal(saves.at(-1), true)
  await load(library)
  await press('file')
  await press('open')
  await page.waitForFunction(() => maker.source().id === 'archipelago')
  await tick()
  assert.deepEqual(await source(), built)
  await press('export')
  await page.waitForFunction(() => document.querySelector('.mk-toast')?.textContent.includes('blank.npprj'))
  assert.deepEqual(exports.at(-1), built)
  assert.equal(createSession(buildProject(exports.at(-1))).view('gm').entities.капитан.fields.запас, 4)
  await press('campaign')
  await $('.mk-left').getByText('Правила и пакеты').click()
  folder = join(scratch, 'blank-packs')
  const ready = () => $('[data-pack=manager][data-ready=true]').waitFor()
  await $('[data-pack=upgrade]').click()
  await ready()
  await $('[data-pack=continue]').click()
  await tick()
  assert.equal((await source()).pack_format, 2)
  assert.equal(saves.at(-1), true)
  await $('[data-pack=open]').click()
  await ready()
  await button('Новый пакет').click()
  await field('ID пакета').fill('islands')
  await modal().locator('button[type=submit]').click()
  await ready()
  await button('Новый пакет').click()
  await field('ID пакета').fill('crew')
  await modal().locator('button[type=submit]').click()
  await ready()
  await button('Выше').last().click()
  await ready()
  await $('[data-pack=continue]').click()
  await submit()
  assert.deepEqual((await source()).packs.map(p => p.id), ['crew', 'islands'])
  await $('.mk-left').getByText('Доступ').click()
  await $('.mk-main').getByRole('button', { name: 'Всем' }).last().click()
  await tick()
  assert.equal((await source()).campaign.scene.hidden[0], built.campaign.scene.map.terrain.id)
  console.log('Blank to playable map without typing code, portraits, packs, GM-only data and preview isolation passed')
  for (const key of ['workshop', 'barfight']) {
    const doc = await example(key)
    await load(doc)
    assert.deepEqual(await source(), doc)
    assert.deepEqual(inspect(doc).errors, [])
    for (const name of ['entities', 'rules', 'map', 'campaign']) {
      await press(name)
      await viewportCheck(key + '-' + name)
    }
  }
  assert.ok(await page.evaluate(() => window.changed > 10))
  await load(library)
  for (const useBridge of [false, true]) {
    if (useBridge) await page.evaluate(() => { api.readJSON = text => bridge('readJSON', text) })
    await press('file')
    await press('script')
    const json = field('Исходный JSON')
    const original = await json.inputValue()
    const file = modal().locator('input[type=file]')
    await file.setInputFiles({ name: 'wrong.npscript', mimeType: 'application/json',
      buffer: Buffer.from([0x7b, 0x22, 0xff, 0x22, 0x3a, 0x31, 0x7d]) })
    await modal().getByText(/некорректный UTF-8/).waitFor()
    assert.equal(await json.inputValue(), original)
    for (const text of ['{"types":{},"types":{}}', '{"types":{"имя":{},"\\u0438мя":{}}}']) {
      await json.fill(text)
      await modal().locator('button[type=submit]').click()
      await modal().getByText(/дважды/).waitFor()
      assert.deepEqual(await source(), library)
    }
    await file.setInputFiles({ name: 'rules.npscript', mimeType: 'application/json', buffer: Buffer.from(original) })
    await page.waitForFunction(() => document.querySelector('dialog[open] textarea')?.value.includes('Вахта'))
    await submit()
    assert.deepEqual(await source(), library)
    await press('file')
    await press('source')
    await field('Исходный JSON').fill('{"format":1,"id":"a","\\u0069d":"b","rules":{},"campaign":{}}')
    await modal().locator('button[type=submit]').click()
    await modal().getByText(/дважды/).waitFor()
    await button('Отмена', modal()).click()
    assert.deepEqual(await source(), library)
  }
  assert.ok(jsonCalls >= 5)
  console.log('Duplicate JSON keys, escaped keys, malformed UTF-8 and successful rule import passed with both parsers')
  const cycle = structuredClone(library)
  cycle.rules.types.Техник.fields.лимит.calc = 'self.силы + 1'
  await load(cycle)
  await $('.mk-log .mk-error').first().click()
  assert.equal(await field('Формула').inputValue(), 'self.силы + 1')
  await button('Отмена', modal()).click()
  const missing = structuredClone(library)
  missing.campaign.entities.key.relations.owner = 'потерян'
  await load(missing)
  await $('.mk-log .mk-error').first().click()
  await $('[data-field="owner"] .mk-value').click()
  await modal().locator('select').selectOption('ira')
  await submit()
  assert.deepEqual(await source(), library)
  await page.evaluate(() => maker.markSaved())
  assert.equal(await dirty(), false)
  await page.evaluate(async () => {
    const before = maker.source()
    const inspect = api.inspect
    let resolve
    api.inspect = () => new Promise(done => { resolve = done })
    const stale = maker.load({ ...before, name: 'Прошлый проект' })
    api.inspect = inspect
    await maker.load(before)
    resolve({ schema: null, entities: {}, errors: [{ code: 'OLD', message: 'Устаревшая ошибка', path: 'old' }] })
    await stale
    before.campaign.scene.participants.length = 0
  })
  assert.equal(await $('.mk-log .mk-error').count(), 0)
  assert.deepEqual(await source(), library)
  await page.evaluate(() => { document.querySelector('#maker').hidden = true })
  await page.keyboard.press('Control+n')
  assert.equal(await $('dialog[open]').count(), 0)
  await page.evaluate(() => { document.querySelector('#maker').hidden = false })
  const untrusted = structuredClone(library)
  untrusted.campaign.ui.entities.ira.label = '<i id="injected">Ира</i>'
  await load(untrusted)
  assert.equal(await $('#injected').count(), 0)
  assert.ok((await $('body').innerText()).includes(untrusted.campaign.ui.entities.ira.label))
  console.log('Cycle, missing reference, stale responses, hidden panel and text-only rendering passed')
  folder = join(scratch, 'modes')
  exported = join(scratch, 'modes.npprj')
  await checkModes({ page, $, press, button, field, modal, source, dirty, load, tick,
    submit, viewportCheck, previews, exports, built })
  console.log('Workshop and Barfight passed')
}
