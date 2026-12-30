// Optional integration test. Serve the checked-out assets directly via route
// interception. There is no HTTP listener, user profile or writable bridge.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { platformPage } from '../../desktop/protocol.js'
import { inspect, parse } from '../../desktop/inspect.js'
import { example } from '../../desktop/examples.js'
import { inspectPacks } from '../../desktop/pack-inspector.js'
import { blankProject, buildProject } from '../../packages/project/index.js'
import { newProject } from '../../packages/maker/model.js'
import { formatLambda } from '../../script.js'
import { createSession } from '../../packages/engine/index.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const origin = 'http://127.0.0.1'
const failures = []
async function local(route, integrated = false) {
  const url = new URL(route.request().url())
  const path = url.pathname
  if (url.origin !== origin || !/^\/(?:desktop|packages|examples\/art)\/[\w/-]+\.\w+$/.test(path)) {
    failures.push('Unexpected request ' + url)
    return route.abort()
  }
  const response = await platformPage({ url: 'np://desktop' + path, method: 'GET' })
  if (!response.ok) failures.push('Not available on np://desktop' + path)
  let body = Buffer.from(await response.arrayBuffer())
  if (path === '/desktop/maker.html' && !integrated)
    body = body.toString().replace(/<script\b[^>]*><\/script>/g, '')
  await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body })
}

const browser = await chromium.launch({ headless: true,
  ...(process.env.BROWSER_PATH ? { executablePath: process.env.BROWSER_PATH } : {}) })
const context = await browser.newContext({ viewport: { width: 1024, height: 680 }, serviceWorkers: 'block' })
const page = await context.newPage()
page.setDefaultTimeout(4000)
page.on('pageerror', e => { failures.push(e.message); console.error(e.message) })
const maker = name => page.locator('[data-maker="' + name + '"]')
const dialog = page.locator('#maker dialog[open]').last()
const language = value => page.evaluate(next => window.setLocale(next), value)
const prefs = (theme, brightness) => page.evaluate(data => {
  localStorage.setItem('np.runner.preferences.v1', JSON.stringify(data))
  window.profile.refresh()
}, { theme, brightness })
const open = source => page.evaluate(data => window.openProject(data), source)
async function audit(area) {
  const flag = process.argv.find(arg => arg.startsWith('--audit'))
  if (!flag || flag.includes('=') && !flag.split('=')[1].split(',').includes(area)) return
  const lines = await page.evaluate(() => {
    const found = new Set()
    const root = [...document.querySelectorAll('dialog[open]')].at(-1) || document.querySelector('main > section:not([hidden])')
    for (const el of [root, ...root.querySelectorAll('*')]) {
      if ((!el.getClientRects().length && !el.matches('select > option')) ||
          el.closest('.mk-chart,svg,pre,code,.mk-party,.mk-log,.mk-item-text,.mk-hero,[data-quick-actor]') ||
          el.matches('.mk-item')) continue
      const values = [el.getAttribute('aria-label'), el.dataset.npHint, el.placeholder,
        ...[...el.childNodes].filter(ch => ch.nodeType === 3).map(ch => ch.data)]
      for (const value of values) {
        if (typeof value !== 'string' || !/[а-яё]/i.test(value)) continue
        found.add([el.parentElement.className, el.tagName, el.className, value.slice(0, 100)].join(' '))
      }
    }
    return [...found]
  })
  console.log(area, lines)
}

// Check actual compositor output. A repeated 70% filter would give 59, not 84.
async function pixel(modal = false) {
  const clip = await page.evaluate(inModal => {
    const patch = document.createElement('i')
    patch.id = 'sample'
    patch.style.cssText = 'background:rgb(120,120,120);position:fixed;left:8px;top:8px;width:18px;height:18px;z-index:2147483647'
    const parent = inModal ? document.querySelector('dialog[open]') : document.body
    if (inModal) patch.style.position = 'absolute'
    parent.append(patch)
    const { x, y } = patch.getBoundingClientRect()
    return { x: Math.floor(x) + 8, y: Math.floor(y) + 8, width: 1, height: 1 }
  }, modal)
  const png = await page.screenshot({ clip, animations: 'disabled' })
  return page.evaluate(async data => {
    document.getElementById('sample').remove()
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(data)], { type: 'image/png' }))
    const canvas = new OffscreenCanvas(1, 1).getContext('2d')
    canvas.drawImage(bitmap, 0, 0)
    return canvas.getImageData(0, 0, 1, 1).data[0]
  }, [...png])
}

try {
  await page.route('**/*', route => local(route))
  await page.exposeFunction('inspection', inspect)
  await page.exposeFunction('packInspection', inspectPacks)
  await page.exposeFunction('parseExpression', parse)
  await page.exposeFunction('formatExpression', formatLambda)
  await page.exposeFunction('newTable', ({ name, map, width, height, grid }) =>
    blankProject(undefined, { name, map, width, height, grid }))
  await page.exposeFunction('previewGame', source => createSession(buildProject(source)).view('gm'))
  await page.goto(origin + '/desktop/maker.html')
  await page.evaluate(async () => {
    const { mountMaker } = await import('../packages/maker/view.js')
    const { newProject } = await import('../packages/maker/model.js')
    const { quickTest } = await import('../packages/maker/quick-test.js')
    const { shell } = await import('./shell.js')
    const { mountMakerProfile } = await import('./maker-profile.js')
    const { t, setLanguage, readLanguage, reloadLanguage } = await import('../packages/runner/locale.js')
    const { chooseBlank } = await import('./blank-dialog.js')
    const { readPreferences } = await import('../packages/runner/ui/preferences.js')
    const ui = shell({ onQuestion: ask => { window.ask = ask } }, t)
    const editorRoot = document.querySelector('#maker')
    const editor = mountMaker(editorRoot, {
      inspect: window.inspection, inspectPacks: window.packInspection, parse: window.parseExpression, format: window.formatExpression,
      async blankProject() {
        const request = await chooseBlank({ t, current: true, language: readLanguage(),
          examples: [{ key: 'trial', name: 'Сохранить' }] })
        return request ? window.newTable(request) : null
      },
      async preview(source) {
        quickTest(editorRoot, await window.previewGame(source), source, () => null)
        return true
      },
    })
    window.editor = editor
    window.openProject = async source => {
      await editor.load(source || newProject('Карта'))
      ui.show('maker')
    }
    window.profile = mountMakerProfile({ t, readLanguage: reloadLanguage, readPreferences })
    window.setLocale = next => {
      if (typeof next === 'string') setLanguage(next)
      else setLanguage(next.language, next)
      window.profile.refresh()
    }
  })
  assert.equal(await page.locator('#library-title').innerText(), 'Примеры')
  assert.equal(await pixel(), 120)
  await language('en')
  assert.equal(await page.locator('#library-title').innerText(), 'Examples')
  assert.equal(await page.locator('#story-title').innerText(), 'Северный тракт')
  const filter = page.locator('.np-shelf-search input')
  assert.equal(await filter.getAttribute('placeholder'), 'Search campaigns')
  await filter.fill('0.9.51')
  assert.equal(await page.locator('[data-story]:visible').count(), 3)
  for (const [query, key] of [['лут', 'loot'], ['сад соленого 128x96', 'farhex'], ['D&D 2014', 'watch5']]) {
    await filter.fill(query)
    assert.equal(await page.locator('[data-story]:visible').getAttribute('data-story'), key)
    assert.equal(await page.locator('[data-story][aria-pressed=true]').getAttribute('data-story'), key)
  }
  await filter.fill('два дозора')
  assert.deepEqual(await page.locator('[data-story]:visible').evaluateAll(rows => rows.map(row => row.dataset.story)), ['relay'])
  await filter.fill('неизвестная кампания')
  assert.match(await page.locator('.np-shelf-none').innerText(), /^No matches/)
  await language('ru')
  assert.equal(await filter.getAttribute('aria-label'), 'Поиск кампаний')
  assert.match(await page.locator('.np-shelf-none').innerText(), /^Совпадений нет/)
  assert.equal(await page.locator('#story-title').innerText(), 'Два дозора')
  await filter.press('Escape')
  assert.equal(await filter.inputValue(), '')
  await language('en')
  await filter.fill('5x3 маяк')
  assert.equal(await page.locator('[data-story]:visible').count(), 1)
  await filter.fill('маяк 5х3')
  await filter.press('Enter')
  assert.equal(await page.evaluate(() => document.activeElement.dataset.story), 'lighthouse')
  await page.keyboard.press('Escape')
  assert.equal(await filter.inputValue(), '')
  await page.locator('[data-story=lighthouse]').click()
  await audit('Library')
  const ask = async options => {
    await page.evaluate(data => { window.answer = window.ask(data) }, options)
    await page.locator('#replace[open]').waitFor()
  }
  const cancel = async () => {
    await page.locator('#replace button[value=cancel]').click()
    assert.equal(await page.evaluate(() => window.answer), false)
  }
  await ask({ section: 'NP Maker', message: 'Открыть другой проект?',
    detail: 'Несохранённые изменения в NP Maker будут потеряны.', action: 'Открыть' })
  assert.equal(await page.locator('#replace-title').innerText(), 'Open another project?')
  assert.equal(await page.locator('#replace-detail').innerText(), 'Unsaved changes in NP Maker will be lost.')
  await language('ru')
  assert.equal(await page.locator('#replace button[value=agree]').innerText(), 'Открыть')
  assert.equal(await page.locator('#replace button[value=cancel]').innerText(), 'Отмена')
  await cancel()
  const warning = 'В выбранной папке уже есть проект. При сохранении его содержимое изменится.'
  const folder = 'C:\\Проекты\\Сохранить\\Карта'
  await ask({ section: 'NP Maker', message: 'Заменить project.json?',
    detail: warning + '\n\n' + folder, action: 'Заменить' })
  await language('en')
  assert.equal(await page.locator('#replace-title').innerText(), 'Replace project.json?')
  assert.equal(await page.locator('#replace-detail').textContent(),
    'The selected folder already contains a project. Saving will change its contents.\n\n' + folder)
  await language('ru')
  assert.equal(await page.locator('#replace-detail').textContent(), warning + '\n\n' + folder)
  await cancel()
  await language('en')
  await prefs('night', 70)
  assert.equal(await pixel(), 84)
  const surface = () => page.evaluate(() => ['.np-head', '#library', '#maker'].map(selector =>
    getComputedStyle(document.querySelector(selector)).getPropertyValue('--np-panel').trim()))
  assert.deepEqual(await surface(), Array(3).fill('#131f38'))
  await open(null)
  await audit('Empty rules')
  assert.equal(await maker('save').innerText(), 'Save')
  assert.equal(await maker('save').getAttribute('data-np-hint'), 'Save draft · Ctrl + S')
  assert.equal(await page.evaluate(async () => {
    let written = 0
    const observer = new MutationObserver(records => { written += records.length })
    observer.observe(document.documentElement, { attributes: true, characterData: true, subtree: true })
    for (let i = 0; i < 5; i++) window.profile.refresh()
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    observer.disconnect()
    return written
  }), 0, 'refreshing unchanged settings should leave UI nodes untouched')
  assert.equal(await pixel(), 84)
  await maker('file').click()
  await audit('File menu')
  assert.equal(await maker('blank-project').innerText(), 'Blank campaign')
  await maker('new').click()
  await audit('New project')
  assert.equal(await dialog.getAttribute('aria-label'), 'Create project')
  assert.equal(await pixel(true), 84)
  await page.addStyleTag({ url: '/packages/runner/ui/preferences.css' })
  assert.equal(await pixel(true), 84)
  const name = dialog.locator('input').first()
  await name.fill('Сохранить')
  await name.evaluate(el => { el.setSelectionRange(2, 5); window.field = el })
  const checkDraft = async () => assert.deepEqual(await name.evaluate(el => [
    el === window.field, el === document.activeElement, el.value, el.selectionStart, el.selectionEnd,
  ]), [true, true, 'Сохранить', 2, 5])
  await language('ru')
  await checkDraft()
  assert.equal(await name.getAttribute('aria-label'), 'Название кампании')
  await language({ format: 'np-language-1', language: 'fr', base: 'en', name: 'Français',
    strings: { 'Сохранить': 'Enregistrer', 'Отмена': 'Annuler <b>', 'Карта': 'Карта' } })
  await checkDraft()
  assert.equal(await maker('save').textContent(), 'Enregistrer')
  assert.equal(await maker('map').textContent(), 'Карта')
  assert.equal(await dialog.locator('.mk-modal-foot button[type=button]').textContent(), 'Annuler <b>')
  assert.equal(await dialog.locator('.mk-modal-foot b').count(), 0)
  assert.equal(await name.getAttribute('aria-label'), 'Campaign name')
  await language('en')
  assert.equal(await maker('map').textContent(), 'Map')
  await checkDraft()
  await prefs('garnet', 125)
  await checkDraft()
  assert.deepEqual(await surface(), Array(3).fill('#331b29'))
  assert.equal(await pixel(true), 150)
  await prefs('daylight', 100)
  await checkDraft()
  assert.deepEqual(await surface(), Array(3).fill('#fffdf6'))
  assert.equal(await pixel(true), 120)
  await prefs('emerald', 100)
  assert.deepEqual(await surface(), Array(3).fill('#15292a'))
  assert.equal(await pixel(true), 120)
  await dialog.locator('button[type=submit]').click()
  await page.waitForFunction(() => window.editor.name() === 'Сохранить')
  await maker('campaign').click()
  await audit('Campaign')
  assert.equal(await page.evaluate(() => window.editor.dirty()), true)
  const before = await page.evaluate(() => window.editor.source())
  await language('ru')
  await language('en')
  assert.deepEqual(await page.evaluate(() => window.editor.source()), before)
  assert.equal(await page.evaluate(() => window.editor.dirty()), true)
  await maker('file').click()
  await maker('properties').click()
  await audit('Properties')
  assert.equal(await dialog.locator('input').first().inputValue(), 'Сохранить')
  await page.keyboard.press('Escape')
  await page.keyboard.press('F1')
  await audit('Help')
  await page.keyboard.press('Escape')
  await maker('file').click()
  await maker('blank-project').click()
  await audit('Discard')
  await dialog.locator('button[type=submit]').click()
  const blank = page.locator('dialog.np-blank[open]')
  await blank.waitFor()
  await audit('Blank')
  assert.equal(await blank.locator('h2').textContent(), 'Blank campaign')
  await blank.locator('[data-blank-source=example]').click()
  assert.equal(await blank.locator('[data-blank=example] option').textContent(), 'Сохранить')
  await blank.locator('[data-blank-source=empty]').click()
  await blank.locator('[data-blank=map]').check()
  await blank.locator('[data-blank=grid]').selectOption('hex')
  await blank.locator('[data-blank=width]').fill('19')
  await blank.locator('[data-blank=name]').fill('Правила')
  await language('ru')
  assert.equal(await blank.locator('h2').textContent(), 'Пустая кампания')
  await language('en')
  assert.equal(await blank.locator('[data-blank=grid]').inputValue(), 'hex')
  assert.equal(await blank.locator('[data-blank=name]').inputValue(), 'Правила')
  await blank.locator('[data-blank=create]').click()
  await page.waitForFunction(() => window.editor.name() === 'Правила')
  assert.equal(await page.evaluate(() => window.editor.source().campaign.scene.map.grid), 'hex')
  assert.equal(await page.locator('[data-maker=map-viewport][data-grid=hex]').count(), 1)
  await page.locator('[data-tool=wall]').click()
  const hexOptions = page.locator('.mk-inspector option').filter({ hasText: /^(1 cell|1 клетка)$/ })
  await page.waitForFunction(() => [...document.querySelectorAll('.mk-inspector option')].some(o => o.textContent === '1 cell'))
  assert.equal(await hexOptions.first().textContent(), '1 cell')
  await page.locator('.mk-inspector .mk-hint').filter({ hasText: 'radius is in steps' }).first().waitFor()
  // Generated labels should follow the language even when the author
  // deliberately reuses a command as a zone name or an event identifier.
  const lesson = blankProject(undefined, { width: 5, height: 4 })
  lesson.campaign.scene.zones = [{ id: 'trap', label: 'Сохранить', cells: [{ x: 2, y: 1 }],
    visual: { color: '#70885d', opacity: 0.62 }, logic: { events: { enter: 'Сохранить' } } }]
  await open(lesson)
  await page.waitForFunction(() => !document.querySelector('.mk-chart[aria-busy=true]'))
  const sampleCell = page.locator('#maker [data-cell="2,1"]')
  await sampleCell.click({ button: 'right' })
  const menu = maker('cell-menu')
  await menu.waitFor()
  await audit('Cell')
  assert.equal(await menu.getAttribute('aria-label'), 'Cell 2, 1')
  assert.equal(await menu.locator('[data-cell-action=select-zone]').innerText(), 'Сохранить')
  assert.equal(await menu.locator('[data-cell-action=zone]').getAttribute('aria-label'), 'Layer settings')
  assert.equal(await menu.locator('[data-cell-action=zone-visibility]').innerText(), 'Hide zone')
  assert.equal(await menu.locator('[data-cell-action=blank]').innerText(), 'Blank token')
  await menu.locator('[data-cell-action=zone]').click()
  const layer = page.locator('.mk-layer-form[open]')
  await layer.waitFor()
  await audit('Layer')
  const prop = key => layer.locator('[data-zone-field="' + key + '"]')
  assert.equal(await prop('label').inputValue(), 'Сохранить')
  assert.equal(await prop('enter').inputValue(), 'Сохранить')
  assert.equal(await prop('enter').getAttribute('aria-label'), 'On entry')
  assert.equal(await prop('texture').locator('option').first().textContent(), 'Color only')
  assert.equal(await layer.locator('input[type=range]').getAttribute('aria-label'), 'Opacity slider')
  await language('ru')
  assert.equal(await prop('enter').getAttribute('aria-label'), 'При входе')
  assert.equal(await prop('label').inputValue(), 'Сохранить')
  await language('en')
  await page.keyboard.press('Escape')
  await layer.waitFor({ state: 'hidden' })
  assert.deepEqual(await page.evaluate(() => window.editor.source()), lesson)
  const source = await example('lighthouse')
  source.name = 'Карта'
  source.campaign.ui.entities.ira.label = 'Сохранить'
  source.campaign.ui.entities.lev.label = 'Сущности'
  await open(source)
  await audit('Map')
  const closeForm = async () => {
    const count = await page.locator('#maker dialog[open]').count()
    assert.ok(count > 0)
    await page.keyboard.press('Escape')
    await page.waitForFunction(n => document.querySelectorAll('#maker dialog[open]').length === n, count - 1)
  }
  const inspectForm = async (control, title) => {
    const count = await page.locator('#maker dialog[open]').count()
    await control.click()
    await page.waitForFunction(n => document.querySelectorAll('#maker dialog[open]').length === n, count + 1)
    await audit(title)
    await closeForm()
  }
  await inspectForm(page.locator('#maker [data-np-hint="Map settings"]:visible').first(), 'Grid')
  await inspectForm(page.locator('.mk-map-head [data-np-hint="Vision and fog"]'), 'Fog')
  for (const id of ['floor', 'wall', 'waves', 'place', 'erase', 'zone', 'land', 'sight', 'numbers', 'select']) {
    const brush = page.locator('[data-tool="' + id + '"]')
    assert.doesNotMatch(await brush.getAttribute('data-np-hint'), /[а-яё]/i)
    await brush.click()
    if (id === 'land') {
      const chip = page.locator('.mk-palette .mk-chip').first()
      assert.equal(await chip.getAttribute('aria-label'), 'Material · ' + await chip.getAttribute('data-np-hint'))
    }
    await audit(id)
  }
  await maker('entities').click()
  await audit('entities')
  assert.equal(await page.locator('[data-entity=ira] strong').textContent(), 'Сохранить')
  assert.equal(await page.locator('[data-entity=lev]').getAttribute('data-np-hint'), 'Сущности')
  await page.locator('.mk-main').getByRole('button', { name: 'Card and access', exact: true }).click()
  const access = id => dialog.locator('[data-access=' + id + ']')
  await access('entity').selectOption('protected')
  await access('inventory').selectOption('private')
  await access('team').fill('Сохранить')
  await access('description').fill('Только ГМу · Команде и владельцу')
  for (const locale of ['en','ru','en']) {
    await language(locale)
    const en = locale === 'en'
    assert.equal(await access('entity').locator('option:checked').innerText(), en ? 'Team and owner' : 'Команде и владельцу')
    assert.equal(await access('inventory').locator('option:checked').innerText(), en ? 'GM only' : 'Только ГМу')
    assert.match(await dialog.locator('.mk-access-note').first().textContent(), en ? /Control this piece/ : /Достаточно управления/)
    assert.equal(await access('team').inputValue(), 'Сохранить')
    assert.equal(await access('description').inputValue(), 'Только ГМу · Команде и владельцу')
  }
  await closeForm()
  for (const kind of ['npent', 'nppack']) {
    await page.evaluate(async kind => {
      const { confirmEntityExport, confirmPackExport } = await import('../packages/maker/export-access.js')
      const ctx = { root: document.querySelector('#maker') }
      window.confirmed = kind === 'npent'
        ? confirmEntityExport(ctx, 'note', { label: 'Вещь → владелец' })
        : confirmPackExport(ctx, new Map([['Книга', 'Сохранить']]))
    }, kind)
    for (const locale of ['en', 'ru', 'en']) {
      await language(locale)
      const en = locale === 'en'
      assert.match(await dialog.locator('.mk-modal-body .mk-alert').innerText(), en ? /players/i : /игроки/)
      assert.equal(await dialog.locator('button[type=submit]').innerText(), en ? 'Continue export' : 'Продолжить экспорт')
      if (kind === 'npent') assert.equal(await dialog.locator('strong').innerText(), 'Вещь → владелец')
      else {
        assert.equal(await dialog.locator('strong').innerText(), en ? 'Item → owner' : 'Вещь → владелец')
        assert.equal(await dialog.locator('code').innerText(), 'Книга → Сохранить')
      }
    }
    await closeForm()
    assert.equal(await page.evaluate(() => window.confirmed), false)
  }
  await inspectForm(maker('empty-entity'), 'Empty entity')
  await inspectForm(page.locator('.mk-main [data-np-hint="Label and portrait"]'), 'Appearance')
  await inspectForm(page.locator('.mk-left [data-np-hint="New entity"]'), 'Entity')
  await inspectForm(maker('save-template'), 'New template')
  await maker('entity-library').click()
  await page.locator('[data-library-tab=entities]').click()
  await page.locator('[data-library-entry=ira]').click()
  await audit('Library entities')
  assert.equal(await dialog.locator('.mk-hero h2').textContent(), 'Сохранить')
  assert.equal(await maker('use-sample').innerText(), 'Create instance')
  await inspectForm(maker('use-sample'), 'Instance')
  await page.locator('[data-library-tab=templates]').click()
  await audit('No templates')
  await closeForm()
  await maker('rules').click()
  await audit('rules')
  await maker('common-rules').click()
  await audit('Shared rules')
  for (const key of ['grid-rules', 'add-priority']) await inspectForm(maker(key), key)
  await maker('add-function').click()
  await audit('add-function')
  const resultType = dialog.locator('select[aria-label="Result type"]')
  await resultType.selectOption('String')
  assert.equal(await resultType.getAttribute('data-np-hint'), 'Text (String)')
  await language('ru')
  assert.equal(await dialog.locator('select[aria-label="Тип результата"]').getAttribute('data-np-hint'), 'Текст (String)')
  await language('en')
  assert.equal(await resultType.inputValue(), 'String')
  assert.equal(await resultType.getAttribute('data-np-hint'), 'Text (String)')
  await closeForm()
  await closeForm()
  await inspectForm(page.locator('.mk-main [data-np-hint="Type properties"]'), 'Type')
  const tool = text => page.locator('.mk-main').getByRole('button', { name: text, exact: true }).first()
  for (const name of ['Field', 'Formula', 'Relation', 'Grid step']) await inspectForm(tool(name), name)
  await tool('Action').click()
  await audit('Action')
  for (const key of ['predicate', 'effect'])
    await inspectForm(dialog.locator('[data-visual=' + key + ']').first(), key)
  await closeForm()
  await maker('add-status').click()
  await audit('Status')
  const hook = dialog.locator('.mk-status-hook-button').first()
  assert.equal(await hook.getAttribute('data-np-hint'), 'Add commands')
  // The same hook may already contain an authored command with exactly the
  // same spelling as its empty prompt. A filled formula can have a literal too.
  await hook.evaluate(async button => {
    const { icon } = await import('../packages/maker/ui.js')
    button.querySelector('svg').replaceWith(icon('edit'))
    button.dataset.npHint = button.querySelector('small').textContent = 'Добавить команды'
    const root = document.createElement('button')
    root.className = 'mk-fx-node'
    root.dataset.formulaPath = 'root'
    const role = document.createElement('small')
    const literal = document.createElement('strong')
    role.textContent = literal.textContent = 'Результат'
    root.append(role, literal)
    button.after(root)
  })
  const formula = dialog.locator('[data-formula-path=root]')
  for (const lang of ['en', 'ru', 'en']) {
    await language(lang)
    assert.equal(await hook.getAttribute('data-np-hint'), 'Добавить команды')
    assert.equal(await hook.locator('small').textContent(), 'Добавить команды')
    assert.equal(await formula.locator('small').textContent(), lang === 'ru' ? 'Результат' : 'Result')
    assert.equal(await formula.locator('strong').textContent(), 'Результат')
  }
  await closeForm()
  await maker('campaign').click()
  await audit('campaign')
  assert.equal(await page.locator('.mk-main h2').first().textContent(), 'Карта')
  assert.equal(await page.locator('.mk-main .mk-record small').last().textContent(), 'Сохранить, Сущности')
  for (const tab of ['modes', 'timers', 'parameters', 'generators', 'packs', 'cast', 'panels', 'privacy', 'assets']) {
    await page.locator('[data-campaign="' + tab + '"]').click()
    await audit(tab)
    if (tab === 'modes') await inspectForm(page.locator('.mk-main [data-mode] .mk-item').first(), 'Mode')
    if (tab === 'modes') await inspectForm(maker('new-mode'), 'New mode')
    if (tab === 'parameters') await inspectForm(maker('add-parameter'), 'Parameter')
  }
  await maker('preview').click()
  await dialog.waitFor()
  await audit('Preview')
  assert.equal(await dialog.locator('.mk-quick-form > .mk-hint').textContent(),
    'Select a cell or enter coordinates. ' + source.campaign.ui.actions.Шаг.hint)
  assert.equal(await page.locator('[data-quick-actor=ira]').textContent(), 'Сохранить')
  assert.equal(await page.locator('[data-quick-actor=lev]').textContent(), 'Сущности')
  await page.keyboard.press('Escape')
  assert.deepEqual(await page.evaluate(() => window.editor.source()), source)
  assert.equal(await page.evaluate(() => window.editor.dirty()), false)
  const collision = newProject('Сохранить')
  collision.rules.types = { Карта: { fields: { Сущности: { type: 'String' } } } }
  collision.campaign.entities = { actor: { type: 'Карта', fields: { Сущности: 'Проба' } } }
  collision.campaign.ui = { entities: { actor: { label: 'Карта' } },
    fields: { Карта: { Сущности: { label: 'Сохранить' } } } }
  assert.deepEqual(inspect(collision).errors, [])
  await open(collision)
  assert.equal(await page.locator('.mk-main h2').first().textContent(), 'Карта')
  await maker('entities').click()
  const field = page.locator('[data-field=Сущности]')
  assert.equal(await field.locator('strong').textContent(), 'Сохранить')
  assert.equal(await field.locator('.mk-value').textContent(), 'Проба')
  await field.locator('.mk-value').click()
  await audit('Author field')
  assert.equal(await dialog.getAttribute('aria-label'), 'Карта · Сохранить')
  assert.equal(await dialog.locator('h2').first().textContent(), 'Карта · Сохранить')
  await closeForm()
  await field.locator('.mk-mini').click()
  assert.equal(await dialog.getAttribute('aria-label'), 'Карта · Сущности')
  assert.equal(await dialog.locator('input').first().inputValue(), 'Сохранить')
  await closeForm()
  await maker('file').click()
  await maker('source').click()
  const json = dialog.locator('.mk-source-json')
  const raw = await json.inputValue()
  assert.deepEqual(JSON.parse(raw), collision)
  await json.fill(raw + ' ')
  await language('ru')
  await language('en')
  assert.equal(await json.inputValue(), raw + ' ')
  await closeForm()
  assert.deepEqual(await page.evaluate(() => window.editor.source()), collision)
  assert.equal(await page.evaluate(() => window.editor.dirty()), false)
  // A group can combine authored labels, a hidden template and two teams.
  // Localise the access warnings without rewriting the chosen team or label.
  const accessGroup = blankProject(await example('outpost'))
  const scoutSample = accessGroup.campaign.templates.find(row => row.id === 'ira')
  Object.assign(scoutSample, { hidden: true, ui: { ...scoutSample.ui, team: 'Сущности', visibility: 'protected' } })
  accessGroup.rules.types.NPBlank = { fields: {} }
  accessGroup.campaign.entities.empty_0 = { type: 'NPBlank' }
  accessGroup.campaign.ui.entities = { empty_0: { team: 'Сохранить', label: 'Карта' } }
  await open(accessGroup)
  await maker('entities').click()
  await maker('fill-entity').click()
  await page.locator('[data-library-entry=ira]').click()
  await maker('use-group').click()
  for (const locale of ['en', 'ru', 'en']) {
    await language(locale)
    const en = locale === 'en'
    const text = await dialog.innerText()
    assert.match(text, en ? /The teams differ/ : /Команды различаются/)
    assert.match(text, en ? /Linked entities retain/ : /Связанные сущности сохранят/)
    assert.match(await maker('hidden-note').last().innerText(), en ? /To reveal the entity/ : /Чтобы показать сущность/)
    assert.equal(await dialog.locator('[data-group-entry=ira] .mk-badge').innerText(), en ? 'Fully hidden' : 'Скрыто целиком')
    assert.equal(await dialog.locator('[data-access=team]').inputValue(), 'Сохранить')
    assert.equal(await dialog.locator('[data-access=entity]').inputValue(), 'private')
  }
  await closeForm()
  await closeForm()
  assert.deepEqual(await page.evaluate(() => window.editor.source()), accessGroup)
  await page.evaluate(() => window.profile.destroy())
  assert.equal(await maker('save').textContent(), 'Сохранить')
  // The actual launcher callback and shell in a second window sharing the
  // same isolated storage. Only the native IPC methods are substituted.
  const app = await context.newPage()
  app.setDefaultTimeout(5000)
  app.on('pageerror', e => { failures.push(e.message); console.error(e.message) })
  await app.route('**/*', route => local(route, true))
  await app.exposeFunction('inspection', inspect)
  await app.exposeFunction('sample', () => collision)
  await app.addInitScript(() => {
    window.np = {
      onQuestion: () => {}, onShow: listener => { window.reveal = listener },
      platform: () => {}, modified: () => {},
      example: () => window.sample(), inspect: source => window.inspection(source),
    }
  })
  await app.goto(origin + '/desktop/maker.html')
  await app.waitForSelector('body[data-ready=true]')
  assert.equal(await app.locator('#library-title').innerText(), 'Examples')
  const description = app.locator('#story-description')
  const english = await description.innerText()
  await language('ru')
  await app.waitForSelector('html[lang=ru]')
  assert.notEqual(await description.innerText(), english)
  await language('en')
  await app.evaluate(() => window.reveal({ classic: false }))
  assert.equal(await description.innerText(), english)
  await app.locator('[data-operation=edit]').click()
  await app.locator('[data-maker=file]').click()
  await app.locator('[data-maker=properties]').click()
  const live = app.locator('.mk-dialog[open] input').first()
  await live.fill('Карта')
  await prefs('garnet', 77)
  await language('ru')
  await app.waitForSelector('html[lang=ru][data-np-theme=garnet][data-np-brightness="77"]')
  assert.equal(await live.inputValue(), 'Карта')
  await app.evaluate(() => window.reveal({ classic: true }))
  assert.equal(await live.getAttribute('aria-label'), 'Название кампании')
  assert.equal(await app.locator('#context').textContent(), 'Сохранить')
  await language('en')
  await app.waitForSelector('html[lang=en]')
  assert.equal(await live.getAttribute('aria-label'), 'Campaign name')
  assert.equal(await live.inputValue(), 'Карта')
  assert.equal(await app.locator('#context').textContent(), 'Сохранить')
  await app.close()
  assert.deepEqual(failures, [])
  console.log('Maker profile passed.')
} finally {
  await browser.close()
}
