// Headless, disposable browser. Every document and module is fulfilled from
// this checkout. Only the three workshop RPCs are mocked.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { example } from '../../../desktop/examples.js'
import { blankProject } from '../../project/index.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const origin = 'http://workshop.invalid'
const html = '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/desktop/theme.css">' +
  '<link rel="stylesheet" href="/packages/runner/style.css">' +
  '<style>body{display:block}</style><main class="np-runner"><button id="open">GM</button></main>'
const errors = []
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true,
  args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'] })
const page = await browser.newPage({ viewport: { width: 1024, height: 680 }, serviceWorkers: 'block' })
page.setDefaultTimeout(4500)
page.on('pageerror', error => errors.push(error.stack))
page.on('dialog', async d => { errors.push(d.message()); await d.dismiss() })

const by = (name, id) => page.locator('[data-workshop="' + name + '"]' + (id == null ? '' : '[data-id="' + id + '"]'))
const field = key => page.locator('[data-workshop=field][data-field="' + key + '"]')
const click = (name, id) => by(name, id).click()
const press = key => page.keyboard.press(key)
const panel = page.locator('dialog.rn-workshop[open]')
const idle = () => page.locator('dialog.rn-workshop[aria-busy=false]').waitFor()
const start = options => page.evaluate(options => launch(options), options)
const reopen = options => page.evaluate(options => workshop.open(options), options)
const count = op => page.evaluate(op => calls.filter(c => !op || c.op === 'workshop.' + op).length, op)
const edit = () => page.evaluate(() => calls.filter(c => c.op === 'workshop.preview').at(-1)?.data.edit)
const latest = () => page.evaluate(() => selected.at(-1))
const closed = () => page.locator('dialog.rn-workshop').waitFor({ state: 'detached' })
const delay = op => page.evaluate(op => { window.hold = op }, 'workshop.' + op)
const release = () => page.evaluate(async () => { resolveHold(); await new Promise(resolve => requestAnimationFrame(resolve)) })
const preview = async () => { await click('preview'); await by('apply').waitFor() }
const apply = async () => { await click('apply'); await closed() }
const step = name => page.locator('[data-workshop-page="' + name + '"]').waitFor()

async function frame(name) {
  if (!process.env.NP_WORKSHOP_FRAMES?.split(',').includes(name)) return
  const jpeg = await page.screenshot({ type: 'jpeg', quality: 86 })
  console.log('FRAME ' + name + ' ' + jpeg.toString('base64'))
}

async function setup() {
  await page.route('**/*', async route => {
    const { origin: from, pathname } = new URL(route.request().url())
    if (from !== origin || pathname === '/favicon.ico') return route.abort()
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: html })
    if (!/^\/(?:desktop\/theme\.css|packages\/(?:engine\/grid\.js|shared\/(?:generator-editor\.css|(?:wording|number-edit|npc-names|inline-name|blank-en|generator-en|library-en|game-symbols|appearance|map-fit)\.js)|runner\/(?:[\w-]+\/)?[\w-]+\.(?:js|css)))$/.test(pathname)) {
      errors.push(pathname)
      return route.abort()
    }
    const body = await readFile(new URL('../../..' + pathname, import.meta.url))
    return route.fulfill({ contentType: pathname.endsWith('.js') ? 'text/javascript' : 'text/css', body })
  })
  await page.goto(origin)
  await page.evaluate(async () => {
    const { workshopWindow } = await import('/packages/runner/ui/workshop.js')
    const { setLanguage } = await import('/packages/runner/locale.js')
    const { default: en } = await import('/packages/runner/locales/en.js')
    const { default: phrases } = await import('/packages/runner/locales/workshop.js')
    for (const [phrase, text] of Object.entries(phrases)) if (en[phrase] !== text) throw Error(phrase)
    const screen = document.querySelector('main'), open = document.querySelector('#open')
    document.addEventListener('keydown', () => window.leaks++)
    window.launch = ({ empty = false, client = false, lang = 'ru', id, x, y, role = 'gm', linked, family, onBoard,
      map = !empty, denied = false, long = false, many = 0, grids = ['square', 'hex'] } = {}) => {
      window.workshop?.destroy()
      setLanguage(lang)
      window.leaks = 0
      window.calls = []
      window.selected = []
      window.reports = []
      window.order = 'before'
      window.receipt = null
      window.fail = null
      window.hold = null
      const tokenEdits = new Map()
      const hostId = 'a', me = client ? 'b' : 'a'
      window.state = {
        connection: client ? 'client' : 'host', connectionId: 'wire1', me, gmId: me, hostId,
        view: { sessionId: 's0', revision: 3, role }, extras: denied ? {} : { workshop: true },
      }
      window.changed = () => workshop.update(state)
      // The real table sends the newly permitted objects together with its
      // new session id. Receiving a preview alone must not select anything.
      const currentObjects = () => Object.fromEntries(list.entities.map(row => [row.id, structuredClone(row)]))
      window.replace = () => {
        state.view = { ...state.view, entities: currentObjects(), sessionId: 's' + (Number(state.view.sessionId.slice(1)) + 1) }
        changed()
      }
      const makeEntity = (id, label, blank = false) => ({ id, label, type: blank ? 'NPBlank' : 'Scout',
        hidden: false, participant: false, capturable: true, blank })
      const entities = empty ? [] : [
        { ...makeEntity('empty_0', 'Тайник', true), hidden: true, participant: true },
        { ...makeEntity('ira', 'Ира'), position: { x: 2, y: 1 } }, makeEntity('lev', 'Лев'),
        { ...makeEntity('wall', 'Стена'), authored: false, capturable: false },
        { ...makeEntity('stamp', 'Часовой'), authored: false },
      ]
      const options = [{ id: 'ira', label: 'Ира' }, { id: 'lev', label: 'Лев' }]
      const fields = [
        { name: 'col', label: 'Колонка', type: 'Number', required: true, value: 3 },
        { name: 'line', label: 'Ряд', type: 'Number', required: true, value: 4 },
        { name: 'hp', label: 'Здоровье', type: 'Number', required: true, value: 0 },
        { name: 'fog', label: 'Туман', type: 'Boolean', required: true, value: false },
        { name: 'owner', label: 'Хозяин', type: 'Scout?', relation: true, options, value: 'absent', required: false },
        { name: 'team', label: 'Группа', type: 'Set<Scout>', relation: true, options, required: true, value: ['ira'] },
        { name: 'memo', label: 'Заметка', type: 'String?', value: null, required: false },
        { name: 'loot', label: 'Вещи', type: 'List<String>', value: ['iron'], required: true },
      ]
      const suffix = long ? 'Ё'.repeat(220) : ''
      const kinds = ['type', 'rules', 'pack', 'campaign', 'template', 'personal']
      window.list = {
        stamp: 'stamp0', nextId: empty ? 'empty_0' : 'empty_1', entities, name: 'Северный тракт' + suffix,
        map: map ? { width: 12, height: 8, x: 'col', y: 'line', grid: 'hex' } : null,
        grids, canAddMap: !map,
        sources: empty ? [] : kinds.map((kind, i) => ({
          kind, id: 'opaque.' + i, label: ['Scout', 'Путник', 'Разведчик', 'Проводник', 'Факел', 'Мой страж'][i] + suffix,
          type: i === 4 ? 'Предмет' : 'Scout', canPlace: i !== 4, fields: i === 4
            ? [{ name: 'stats', label: 'Бонус', type: 'Stats?', required: false }] : fields,
        })),
        formulas: empty ? [] : [
          { id: 'f1', label: 'Сила удара' + suffix, group: 'Расчёт', expression: 'self.power + 1', original: 'self.power' },
          { id: 'f2', label: 'Цена шага', group: 'Действие', expression: 'self.steps * 2', original: 'self.steps * 2' },
        ],
      }
      if (linked) {
        list.templateGroup = { labels: linked }
        list.sources = linked.map((label, i) => ({
          label, id: 'template-' + i, type: 'Template', kind: 'template', fields: [], canPlace: false,
        }))
      }
      if (family) {
        list.sources.unshift({ id: 'opaque.ira', kind: 'template', type: 'Scout', label: family[0],
          linked: true, fields, canPlace: true })
        if (onBoard) entities[0].position = { x: 0, y: 0 }
      }
      for (let i = 0; i < many; i++) {
        list.entities.push(makeEntity('copy_' + i, 'Лев ' + i))
        list.formulas.push({ ...list.formulas[1], id: 'expr' + i, label: 'Урон ' + i })
      }
      state.view.entities = currentObjects()
      const api = { async exchange(op, data, sessionId) {
        if (state.view.role !== 'gm' || !state.extras?.workshop || sessionId !== state.view.sessionId)
          throw Error('Wrong seat')
        calls.push(structuredClone({ op, data, sessionId }))
        const wait = async () => {
          if (hold === op) {
            window.hold = null
            await new Promise(resolve => { window.resolveHold = resolve })
          }
        }
        if (op !== 'workshop.apply') await wait()
        if (fail) {
          const message = fail
          window.fail = null
          throw Error(message)
        }
        if (op === 'workshop.list') return structuredClone(list)
        if (op === 'workshop.preview') {
          if (data.stamp !== list.stamp || !data.edit) throw Error('Stale stamp')
          const token = 'proof-' + calls.length
          tokenEdits.set(token, data.edit)
          if (data.edit.kind === 'group' && data.edit.source) {
            return { token, title: 'Проверка группы', group: { labels: family },
              lines: family.map((label, i) => 'member_' + i + ' · ' + label), id: data.edit.id ?? list.nextId }
          }
          return { token, title: 'Проверка правки', lines: [data.edit.label || data.edit.kind, 'Состояние партии сохранится.'],
            id: data.edit.kind === 'create' ? list.nextId : ['rename', 'convert'].includes(data.edit.kind) ? data.edit.id : undefined }
        }
        if (op !== 'workshop.apply' || Object.keys(data).length !== 1 || !tokenEdits.has(data.token))
          throw Error('Expected the preview token alone')
        const edit = tokenEdits.get(data.token)
        tokenEdits.delete(data.token)
        let id
        if (edit.kind === 'group') {
          const names = edit.source ? family : list.templateGroup.labels
          names.forEach((name, i) => {
            if (i === 0 && edit.id) {
              const target = list.entities.find(row => row.id === edit.id)
              Object.assign(target, { blank: false, label: name, type: 'Scout' })
              delete target.custom
            } else list.entities.push(makeEntity(i ? 'g' + i : list.nextId, name))
          })
          delete list.templateGroup
        }
        if (edit.kind === 'create') {
          id = list.nextId
          list.entities.push({ ...makeEntity(id, edit.label ?? id, !edit.source), hidden: edit.hidden, participant: edit.participant })
          list.nextId = 'empty_' + list.entities.length
        }
        if (edit.kind === 'rename' || edit.kind === 'convert') {
          id = edit.id
          const entity = list.entities.find(e => e.id === id)
          entity.label = edit.label ?? entity.label
          if (edit.source) entity.blank = false
        }
        if (edit.kind === 'create' || edit.kind === 'convert') {
          const entity = list.entities.find(e => e.id === id)
          if (entity.blank) entity.custom = structuredClone(edit.custom ?? [])
          else delete entity.custom
        }
        if (edit.kind === 'capture') list.sources.push({ id: 'mine', label: edit.label, kind: 'personal', fields: [], type: 'Scout', canPlace: true })
        if (edit.kind === 'forget') list.sources = list.sources.filter(s => s.id !== edit.source)
        if (edit.kind === 'formula') list.formulas.find(f => f.id === edit.id).expression = edit.expression
        if (edit.kind === 'map') {
          list.map = { width: edit.width, height: edit.height, grid: edit.grid, x: 'x', y: 'y' }
          list.canAddMap = false
        }
        list.stamp = 'stamp' + calls.length
        if (order === 'before') replace()
        await wait()
        if (window.receipt) return { ok: true, sessionId: window.receipt }
        return { ok: true, id }
      } }
      window.workshop = workshopWindow({ screen, api, status: () => state,
        report: message => reports.push(message), select: id => selected.push([id, state.view.sessionId]) })
      open.onclick = () => workshop.open({ id, x, y })
      open.focus()
      return workshop.open({ id, x, y })
    }
  })
}

async function fit(width, height) {
  if (process.argv.includes('--desktop') && width < 1024) return
  await page.setViewportSize({ width, height })
  const bounds = await panel.evaluate(d => {
    const rect = d.getBoundingClientRect()
    const overflowing = [d, ...d.querySelectorAll('div, h2, button, label')].filter(e => e.clientWidth &&
      e.scrollWidth > e.clientWidth + 2 && !e.matches('.rn-ws-row div')).map(e => [e.className, e.scrollWidth, e.clientWidth])
    return [rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight,
      d.scrollHeight <= d.clientHeight + 1, overflowing]
  })
  assert.deepEqual(bounds, [true, true, []], 'Window at ' + width + '×' + height + ' ' + JSON.stringify(bounds))
}

async function filteredCustom() {
  await start({ empty: true })
  for (let i = 0; i < 10; i++) {
    await click('add-field')
    await by('custom-name').last().fill('поле_' + i)
  }
  const filter = page.locator('[data-find-fields=custom]')
  const last = by('custom-name').last()
  const value = by('custom-value').first()
  await last.fill('поле_0')
  await filter.fill('поле_3')
  assert.ok(await last.isHidden())
  await click('preview')
  assert.ok(await last.evaluate(e => e === document.activeElement && e.getAttribute('aria-invalid') === 'true'))
  assert.equal(await filter.inputValue(), '')
  await last.fill('поле_9')
  await value.fill('')
  await filter.fill('поле_9')
  assert.ok(await value.isHidden())
  await click('preview')
  assert.ok(await value.evaluate(e => e === document.activeElement && e.getAttribute('aria-invalid') === 'true'))
  assert.equal(await count('preview'), 0)
  await value.fill('12.5')
  await filter.fill('поле_2')
  await preview()
  const { custom } = await edit()
  assert.equal(custom.length, 10)
  assert.equal(custom[0].value, 12.5)
  assert.equal(custom[9].name, 'поле_9')
  await click('back')
  await click('cancel')
}

async function blank() {
  assert.equal(await start({ empty: true }), true)
  assert.equal(await panel.evaluate(e => e.matches(':modal') && e.parentElement.classList.contains('np-runner')), true)
  assert.equal(await by('label').getAttribute('placeholder'), 'empty_0')
  await fit(1024, 680)
  await frame('blank')
  await preview()
  assert.deepEqual(await edit(), { kind: 'create', source: null, hidden: false, participant: false })
  await press('Escape')
  await step('create')
  assert.equal(await count('apply'), 0)
  await by('label').fill('Артефакт <img src=x> $&')
  await by('hidden').check()
  await by('participant').check()
  await click('add-field')
  await click('preview')
  assert.equal(await count('preview'), 1)
  assert.match(await by('error').innerText(), /имя/)
  await by('custom-name').fill('цена')
  await by('custom-value').fill('1.5')
  await click('add-field')
  await by('custom-name').last().fill('письмо')
  await by('custom-type').last().selectOption('String')
  await by('custom-value').last().fill('дать ключ')
  await click('add-field')
  await by('custom-name').last().fill('редкий')
  await by('custom-type').last().selectOption('Boolean')
  await by('custom-value').last().selectOption('true')
  await frame('custom')
  await press('Control+Enter')
  await by('apply').waitFor()
  assert.equal(await panel.locator('img').count(), 0)
  assert.deepEqual((await edit()).custom, [
    { name: 'цена', type: 'Number', value: 1.5 }, { name: 'письмо', type: 'String', value: 'дать ключ' },
    { name: 'редкий', type: 'Boolean', value: true },
  ])
  await click('back')
  assert.equal(await by('custom-type').last().inputValue(), 'Boolean')
  await preview()
  await apply()
  assert.deepEqual(await latest(), ['empty_0', 's1'])
  assert.equal(await page.evaluate(() => document.activeElement.id), 'open')
  await reopen({ id: 'empty_0' })
  await step('objects')
  assert.equal(await by('label').inputValue(), 'Артефакт <img src=x> $&')
  await click('convert')
  assert.equal(await by('custom-name').count(), 3)
  await click('add-field')
  await by('custom-name').last().fill('урон')
  await preview()
  assert.deepEqual(await edit(), { kind: 'convert', id: 'empty_0', label: 'Артефакт <img src=x> $&',
    source: null, hidden: true, participant: true, custom: [
      { name: 'цена', type: 'Number', value: 1.5 }, { name: 'письмо', type: 'String', value: 'дать ключ' },
      { name: 'редкий', type: 'Boolean', value: true }, { name: 'урон', type: 'Number', value: 0 },
    ] })
  await click('close')
  assert.equal(await count('apply'), 1)
  assert.equal(await page.evaluate(() => leaks), 0)
}

async function revisitBlank() {
  const saved = () => page.evaluate(() => list.entities.find(e => e.id === 'empty_0').custom)
  async function visit() {
    await reopen({ id: 'empty_0' })
    await click('convert')
    await step('convert')
  }
  await start({ empty: true, lang: 'en', client: true })
  await preview()
  await apply()
  await visit()
  await click('add-field')
  await by('custom-name').fill('Цена')
  await click('add-field')
  await by('custom-name').last().fill('Редкий')
  await by('custom-type').last().selectOption('Boolean')
  const two = [{ name: 'Цена', type: 'Number', value: 0 }, { name: 'Редкий', type: 'Boolean', value: false }]
  await preview()
  assert.deepEqual((await edit()).custom, two)
  await apply()
  await visit()
  assert.equal(await by('custom-value').first().inputValue(), '0')
  assert.equal(await by('custom-value').last().inputValue(), 'false')
  await click('add-field')
  await by('custom-name').last().fill('Запись')
  await by('custom-type').last().selectOption('String')
  await by('custom-value').last().fill('Первый\nВторой')
  const three = [...two, { name: 'Запись', type: 'String', value: 'Первый\nВторой' }]
  await preview()
  assert.deepEqual(await saved(), two)
  assert.deepEqual((await edit()).custom, three)
  await apply()
  await visit()
  await fit(360, 640)
  assert.equal(await by('custom-value').last().inputValue(), three[2].value)
  await by('custom-type').last().selectOption('Boolean')
  await by('custom-type').last().selectOption('String')
  assert.equal(await by('custom-value').last().inputValue(), three[2].value)
  await fit(1024, 680)
  await frame('revisit')
  await by('custom-value').first().fill('7.25')
  await by('remove-field').nth(1).click()
  await preview()
  assert.match(await by('removed-fields').innerText(), /Fields to remove · Редкий/)
  assert.equal(await panel.locator('dd').first().innerText(), '0 → 7.25')
  assert.deepEqual(await saved(), three)
  await click('back')
  await preview()
  await apply()
  assert.deepEqual(await saved(), [{ ...two[0], value: 7.25 }, three[2]])
  await visit()
  await by('remove-field').last().click()
  await click('remove-field')
  await preview()
  assert.deepEqual((await edit()).custom, [])
  assert.match(await by('removed-fields').innerText(), /Цена, Запись/)
  await click('close')
  await closed()
  await visit()
  assert.equal(await by('custom-name').count(), 2)
  await by('remove-field').first().click()
  await click('remove-field')
  await preview()
  await apply()
  await visit()
  assert.equal(await by('custom-name').count(), 0)
  assert.equal(await by('label').inputValue(), 'empty_0')
  await click('close')
}

async function firstMap() {
  await start({ empty: true })
  await click('map')
  await frame('map')
  await preview()
  assert.deepEqual(await edit(), { kind: 'map', width: 24, height: 16, grid: 'square' })
  await click('back')
  await by('grid').selectOption('hex')
  await by('width').fill('129')
  await click('preview')
  assert.equal(await count('preview'), 1)
  await by('width').fill('13')
  await by('height').fill('8')
  await frame('hex')
  assert.ok(await by('map-picture').evaluate(c => c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some(v => v)))
  await preview()
  assert.deepEqual(await edit(), { kind: 'map', width: 13, height: 8, grid: 'hex' })
  await apply()
  await reopen()
  assert.equal(await by('map').count(), 0)
  await start({ empty: true, grids: ['hex'] })
  await click('map')
  assert.equal(await by('grid').inputValue(), 'hex')
  await press('Escape')
  await closed()
}

async function linkedTemplates() {
  await start({ empty: true })
  assert.equal(await by('group').count(), 0)
  await start()
  assert.equal(await by('group').count(), 0)
  for (const [key, total] of [['tidegate', 4], ['arena', 3], ['outpost', 6], ['expedition', 16]]) {
    const source = blankProject(await example(key))
    const names = source.campaign.templates.map(row => row.label)
    assert.equal(names.length, total)
    const en = key === 'arena'
    await start({ empty: true, client: key !== 'tidegate', lang: en ? 'en' : 'ru', linked: names })
    assert.equal(await by('group').innerText(), en ? 'Add linked templates' : 'Добавить связанные образцы')
    const shown = await page.locator('.rn-ws-group-names').textContent()
    for (const name of names.slice(0, 3)) assert.ok(shown.includes(name))
    if (total > 3) assert.ok(shown.includes(String(total - 3)))
    if (key === 'expedition') {
      await fit(1024, 680)
      await frame('group')
      await fit(360, 640)
      await frame('group-mobile')
    }
    await by('label').fill('Отдельный черновик')
    await click('group')
    await by('apply').waitFor()
    assert.deepEqual(await edit(), { kind: 'group' })
    assert.deepEqual(await panel.locator('.rn-ws-group-list li').allInnerTexts(), names)
    assert.equal(await count('apply'), 0)
    await click('back')
    assert.equal(await by('label').inputValue(), 'Отдельный черновик')
    await fit(1024, 680)
    await click('group')
    await by('apply').waitFor()
    if (key === 'expedition') await frame('group-review')
    await apply()
    assert.equal(await count('apply'), 1)
    await reopen()
    assert.equal(await by('group').count(), 0)
    await click('objects')
    assert.equal(await by('entity').count(), total)
  }
  await start({ empty: true, linked: ['А', 'А', '<img src=x>'] })
  await click('group')
  await by('apply').waitFor()
  assert.equal(await panel.locator('img').count(), 0)
  await page.evaluate(() => { delete list.templateGroup; state.view.revision++; changed() })
  await click('retry')
  await idle()
  assert.equal(await by('group').count(), 0)
  assert.equal(await count('apply'), 0)
}

async function selectedGroup() {
  const family = ['Ира', 'Счёт боя', 'Лев']
  await start({ empty: true, map: true, x: 1, y: 2, family, linked: ['Другой образец', 'Союзник'] })
  await click('source', 'template-0')
  assert.equal(await by('linked-group').count(), 0)
  await click('source', 'opaque.ira')
  assert.equal(await by('linked-group').innerText(), 'Вместе со связанными образцами')
  assert.ok(await by('group').isVisible())
  await by('hidden').check()
  await by('participant').check()
  await by('label').fill('Из формы')
  await by('x').fill('200')
  await field('hp').fill('')
  await click('linked-group')
  await by('apply').waitFor()
  assert.deepEqual(await edit(), { kind: 'group', source: 'opaque.ira' })
  assert.deepEqual(await panel.locator('.rn-ws-group-label').allInnerTexts(), family)
  await click('back')
  assert.equal(await by('label').inputValue(), 'Из формы')
  assert.equal(await by('x').inputValue(), '200')
  await click('group')
  await by('apply').waitFor()
  assert.deepEqual(await edit(), { kind: 'group' })
  assert.deepEqual(await panel.locator('.rn-ws-group-label').allInnerTexts(), ['Другой образец', 'Союзник'])
  await click('back')
  await click('linked-group')
  await apply()
  assert.deepEqual(await latest(), ['empty_0', 's1'])
  await start({ id: 'empty_0', family, client: true, lang: 'en' })
  await click('convert')
  await click('add-field')
  await by('custom-name').fill('Метка')
  for (const id of ['hidden', 'participant']) {
    assert.ok(await by(id).isChecked())
    assert.ok(await by(id).isDisabled())
    assert.ok(await by(id).getAttribute('aria-description'))
  }
  await click('source', 'opaque.ira')
  await by('place').check()
  await fit(360, 640)
  await frame('selected-template')
  assert.equal(await by('linked-group').innerText(), 'Include linked templates')
  await click('linked-group')
  await by('apply').waitFor()
  assert.deepEqual(await edit(), { kind: 'group', source: 'opaque.ira', id: 'empty_0' })
  assert.deepEqual(await panel.locator('.rn-ws-group-label').allInnerTexts(), family)
  await click('back')
  await fit(1024, 680)
  await click('blank')
  assert.equal(await by('custom-name').inputValue(), 'Метка')
  await click('source', 'opaque.ira')
  await click('linked-group')
  await apply()
  assert.deepEqual(await latest(), ['empty_0', 's1'])
  const first = await page.evaluate(() => list.entities.find(row => row.id === 'empty_0'))
  assert.ok(!first.blank && first.hidden && first.participant && !first.position)
  await start({ id: 'empty_0', family, onBoard: true })
  await click('convert')
  await click('source', 'opaque.ira')
  assert.equal(await by('linked-group').count(), 0)
  await by('place').uncheck()
  assert.equal(await by('linked-group').count(), 0)
  await click('close')
}

async function objects() {
  await start({ client: true, x: 0, y: 7 })
  await frame('create')
  await by('filter').selectOption('pack')
  await by('search').fill('развед scout')
  assert.equal(await by('source').count(), 1)
  await click('source', 'opaque.2')
  await fit(1024, 680)
  await frame('source')
  assert.equal(await by('place').isChecked(), true)
  assert.equal(await by('x').inputValue(), '0')
  assert.equal(await by('y').inputValue(), '7')
  assert.equal(await field('owner').inputValue(), '')
  assert.ok(await field('col').isHidden())
  assert.equal(await field('hp').inputValue(), '0')
  assert.equal(await field('fog').inputValue(), 'false')
  await by('place').uncheck()
  assert.equal(await field('col').inputValue(), '3')
  await preview()
  assert.deepEqual((await edit()).fields, { col: 3, line: 4, hp: 0, fog: false, owner: null, team: ['ira'], memo: null, loot: ['iron'] })
  await click('back')
  await by('place').check()
  await field('owner').selectOption('lev')
  await click('add-target')
  await by('target').last().selectOption('ira')
  await click('preview')
  assert.match(await by('error').innerText(), /повтор/)
  await by('target').last().selectOption('lev')
  await field('loot').fill('x')
  await click('preview')
  assert.match(await by('error').innerText(), /JSON/)
  assert.equal(await field('loot').getAttribute('aria-invalid'), 'true')
  assert.ok(await field('loot').evaluate(e => document.activeElement === e))
  await field('loot').fill('["a", "b"]')
  assert.equal(await field('loot').getAttribute('aria-invalid'), null)
  await by('null').uncheck()
  await field('hp').fill('17')
  await by('x').fill('12')
  await click('preview')
  assert.match(await by('error').innerText(), /границей/)
  await by('x').fill('0')
  await by('label').fill('Андрей')
  await preview()
  assert.equal(await count('preview'), 2)
  await panel.locator('summary').click()
  assert.deepEqual(await panel.locator('dd').allInnerTexts(), ['17', 'Нет', 'Лев · lev', 'Ира · ira, Лев · lev', '«»', '«a», «b»'])
  await frame('details')
  assert.deepEqual(await edit(), { kind: 'create', source: 'opaque.2', label: 'Андрей',
    hidden: false, participant: false, position: { x: 0, y: 7 }, fields: {
      hp: 17, fog: false, owner: 'lev', team: ['ira', 'lev'], memo: '', loot: ['a', 'b'],
    } })
  await apply()
  assert.deepEqual(await latest(), ['empty_1', 's1'])
  await reopen({ id: 'empty_0' })
  await click('convert')
  await click('source', 'opaque.0')
  assert.equal(await by('label').inputValue(), 'Тайник')
  await by('place').check()
  await by('y').fill('4')
  await preview()
  assert.deepEqual(await edit(), { kind: 'convert', id: 'empty_0', source: 'opaque.0',
    label: 'Тайник', hidden: true, participant: true, position: { x: 0, y: 4 },
    fields: { hp: 0, fog: false, owner: null, team: ['ira'], memo: null, loot: ['iron'] } })
  await apply()
  assert.deepEqual(await latest(), ['empty_0', 's2'])
  await reopen({ id: 'empty_0' })
  assert.equal(await by('convert').count(), 0)
  await click('entity', 'wall')
  assert.equal(await by('capture').count(), 0)
  assert.ok(await by('preview').isHidden())
  await click('entity', 'stamp')
  assert.equal(await by('rename').count(), 0)
  assert.equal(await by('capture').getAttribute('aria-pressed'), 'true')
  await by('label').fill('Ночной дозор')
  await preview()
  assert.deepEqual(await edit(), { kind: 'capture', id: 'stamp', label: 'Ночной дозор' })
  await click('back')
  await click('entity', 'ira')
  await click('preview')
  assert.match(await by('error').innerText(), /новое название/)
  await by('label').fill('Ирина')
  await preview()
  assert.deepEqual(await edit(), { kind: 'rename', id: 'ira', label: 'Ирина' })
  await apply()
  await reopen({ id: 'ira' })
  await click('capture')
  await by('label').fill('Травница')
  await preview()
  assert.deepEqual(await edit(), { kind: 'capture', id: 'ira', label: 'Травница' })
  await apply()
  await reopen()
  await click('source', 'mine')
  await preview()
  assert.equal((await edit()).source, 'mine')
  await click('back')
  await click('forget')
  await by('apply').waitFor()
  assert.deepEqual(await edit(), { kind: 'forget', source: 'mine' })
  await click('back')
  await click('forget')
  await apply()
  await reopen()
  assert.equal(await by('source', 'mine').count(), 0)
  for (const id of ['opaque.1', 'opaque.3', 'opaque.4', 'opaque.5']) {
    await click('source', id)
    if (id === 'opaque.4') {
      assert.equal(await by('place').count(), 0)
      assert.equal(await by('forget').count(), 0)
      assert.equal(await field('stats').getAttribute('placeholder'), 'JSON')
      await field('stats').fill('{"level":3}')
    }
    await preview()
    assert.equal((await edit()).source, id)
    if (id === 'opaque.4') assert.deepEqual((await edit()).fields, { stats: { level: 3 } })
    await click('back')
  }
  await click('objects')
  await click('entity', 'lev')
  await click('inspect')
  await closed()
  assert.deepEqual(await latest(), ['lev', 's5'])
}

async function formulas() {
  await start({ client: true, lang: 'en', many: 82 })
  await press('ArrowRight')
  await step('objects')
  await press('ArrowRight')
  await step('formulas')
  assert.equal(await by('preview').innerText(), 'Preview')
  assert.equal(await by('formula').count(), 60)
  await click('more')
  assert.equal(await by('formula').count(), 84)
  await by('search').fill('цена steps')
  assert.equal(await by('formula').count(), 1)
  await by('search').press('Enter')
  await by('expression').fill('10')
  await by('search').fill('Сила удара')
  await click('formula', 'f1')
  await frame('formula')
  await click('restore')
  await preview()
  assert.deepEqual(await edit(), { kind: 'formula', id: 'f1', expression: 'self.power' })
  assert.deepEqual(await panel.locator('pre').allInnerTexts(), ['self.power + 1', 'self.power'])
  await frame('review')
  await apply()
  assert.equal(await latest(), undefined)
  await reopen()
  await click('formulas')
  assert.equal(await by('restore').isDisabled(), true)
  await click('preview')
  assert.match(await by('error').innerText(), /unchanged/)
  await by('expression').fill('ё'.repeat(60 * 1024))
  await click('preview')
  assert.match(await by('error').innerText(), /112 KiB/)
  assert.equal(await count('preview'), 1)
  await by('expression').fill('not a formula')
  await page.evaluate(() => { window.fail = 'Invalid <img src=x>' })
  await click('preview')
  await idle()
  assert.equal(await by('error').innerText(), 'Invalid <img src=x>')
  assert.equal(await panel.locator('img').count(), 0)
  assert.equal(await by('expression').inputValue(), 'not a formula')
  await by('expression').fill('self.power + 8')
  await preview()
  await page.evaluate(() => { window.fail = 'Expired token' })
  await click('apply')
  await step('formulas')
  assert.equal(await by('error').innerText(), 'Expired token')
  assert.equal(await by('expression').inputValue(), 'self.power + 8')
  assert.equal(await by('apply').isVisible(), false)
  await preview()
  await press('Escape')
  await step('formulas')
  await press('Escape')
  await closed()
  assert.equal(await count('apply'), 2)
}

async function lifecycle() {
  for (const options of [{ role: 'player' }, { denied: true }, { client: true, role: 'player' }]) {
    assert.equal(await start(options), false)
    assert.equal(await count(), 0)
    await closed()
  }
  await start({ client: true })
  await by('label').fill('Секрет')
  await page.evaluate(() => { state.chat = ['hello']; changed() })
  await preview()
  await page.evaluate(() => { state.view.revision++; changed() })
  assert.equal(await by('apply').isVisible(), false)
  assert.match(await by('error').innerText(), /изменилась/)
  await page.evaluate(() => { list.stamp = 'stamp1' })
  await click('retry')
  await idle()
  assert.equal(await by('label').inputValue(), 'Секрет')
  await preview()
  assert.equal(await page.evaluate(() => calls.at(-1).data.stamp), 'stamp1')
  await page.evaluate(() => { state.view.role = 'player'; changed() })
  await closed()
  assert.equal(await count('apply'), 0)
  assert.ok(!await page.locator('body').evaluate(body => body.textContent.includes('Секрет')))
  assert.equal(await reopen(), false)
  for (const op of ['list', 'preview']) {
    await start()
    await delay(op)
    await click(op === 'list' ? 'refresh' : 'preview')
    await page.waitForFunction(() => window.hold === null)
    await page.evaluate(() => { state.extras = {}; changed() })
    await closed()
    await release()
    assert.equal(await panel.count(), 0)
    assert.equal(await latest(), undefined)
  }
  await start({ client: true })
  await delay('preview')
  await click('preview')
  await page.waitForFunction(() => window.hold === null)
  await page.evaluate(() => { state.view.revision++; changed() })
  await release()
  await idle()
  assert.ok(await by('apply').isHidden())
  await click('retry')
  await preview()
  await page.evaluate(() => { state.connectionId = 'c2'; changed() })
  await closed()
  assert.equal(await count('apply'), 0)
  await reopen()
  await preview()
  await page.evaluate(() => replace())
  await closed()
  assert.equal(await count('apply'), 0)

  await start({ x: 7, y: 1 })
  await click('source', 'opaque.1')
  assert.ok(await by('place').isChecked())
  await page.evaluate(() => { state.view.map = { board: { id: 'courtyard' } }; changed() })
  await click('retry')
  await idle()
  await click('source', 'opaque.1')
  assert.ok(!await by('place').isChecked())
  for (const receipt of ['s1', 'unrelated']) {
    await start({ client: true })
    await preview()
    await page.evaluate(value => { window.receipt = value }, receipt)
    await apply()
    assert.deepEqual(await latest(), receipt === 's1' ? ['empty_1', 's1'] : undefined)
  }

  // The host can replace the view before the promise resolves or vice versa.
  await start({ client: true })
  await page.evaluate(() => { window.order = 'after' })
  await preview()
  await apply()
  assert.equal(await latest(), undefined)
  await page.evaluate(() => replace())
  assert.deepEqual(await latest(), ['empty_1', 's1'])
  await page.evaluate(() => changed())
  assert.equal(await page.evaluate(() => selected.length), 1)
  await reopen({ id: 'empty_1' })
  await step('objects')
  await click('cancel')
  for (const interrupt of ['none', 'reopen', 'role', 'another', 'destroy']) {
    await start({ client: true })
    await preview()
    await delay('apply')
    await click('apply')
    await closed()
    if (interrupt === 'reopen') {
      await reopen({ id: 'ira' })
      await step('objects')
    }
    if (interrupt === 'role') await page.evaluate(() => { state.view.role = 'player'; changed() })
    if (interrupt === 'another') await page.evaluate(() => replace())
    if (interrupt === 'destroy') await page.evaluate(() => workshop.destroy())
    await release()
    assert.equal(await count('apply'), 1)
    if (interrupt === 'none') assert.deepEqual(await latest(), ['empty_1', 's1'])
    else assert.equal(await latest(), undefined)
    if (interrupt === 'reopen') assert.equal(await by('label').inputValue(), 'Ира')
  }
  await start()
  await page.evaluate(() => { window.order = 'after' })
  await preview()
  await delay('apply')
  await page.evaluate(() => {
    const button = document.querySelector('[data-workshop=apply]')
    button.click()
    button.click()
  })
  assert.equal(await count('apply'), 1)
  await release()
  await closed()
  await page.evaluate(() => replace())
  assert.deepEqual(await latest(), ['empty_1', 's1'])
  await reopen()
  await click('cancel')
  await page.evaluate(() => { window.fail = 'Try again' })
  assert.equal(await reopen(), false)
  assert.equal(await by('error').innerText(), 'Try again')
  await click('retry')
  await idle()
  await delay('preview')
  await click('preview')
  await click('close')
  await reopen({ id: 'ira' })
  await release()
  await step('objects')
  assert.equal(await by('label').inputValue(), 'Ира')
  await page.evaluate(() => workshop.destroy())
  await closed()
  assert.equal(await reopen(), false)
}

async function responsive() {
  await start({ lang: 'ru', client: true, map: false, long: true })
  const sizes = [[1440, 900], [1024, 680], [800, 600], [720, 480], [660, 600],
    [568, 320], [390, 740], [360, 640], [320, 520], [280, 500]]
  await click('source', 'opaque.5')
  for (const [w, h] of sizes) await fit(w, h)
  await click('picker')
  assert.ok(await by('search').isVisible())
  await click('blank')
  await click('add-field')
  for (const [w, h] of sizes) await fit(w, h)
  await by('custom-name').fill('Имя')
  await preview()
  for (const [w, h] of sizes) await fit(w, h)
  await click('back')
  await click('formulas')
  for (const [w, h] of sizes) await fit(w, h)
  await click('map')
  for (const [w, h] of sizes) await fit(w, h)
  await fit(390, 740)
  await start({ id: 'empty_0', lang: 'ru' })
  await frame('narrow')
  await click('convert')
  await click('picker')
  await frame('picker')
  await click('source', 'opaque.0')
  await by('place').check()
  await frame('convert')
  await fit(390, 740)
  await preview()
  await click('back')
  await press('Escape')
  await step('objects')
  await press('Escape')
  await closed()
  await fitAfterReopen()
}

async function fitAfterReopen() {
  await start({ lang: 'en', map: false })
  await fit(568, 320)
  await click('picker')
  await frame('landscape')
  assert.ok(await by('source', 'opaque.5').evaluate(e => e.getBoundingClientRect().bottom < innerHeight))
  await press('Control+Enter')
  assert.equal(await count('preview'), 0)
  await click('source', 'opaque.4')
  await preview()
  await apply()
  await reopen()
  await click('map')
  await fit(320, 568)
  await preview()
  await apply()
  await reopen()
  await fit(1024, 680)
  await page.evaluate(() => document.querySelector('[data-workshop=refresh]').focus())
  await press('Shift+Tab')
  assert.equal(await page.evaluate(() => document.activeElement.dataset.workshop), 'preview')
  await press('Tab')
  assert.equal(await page.evaluate(() => document.activeElement.dataset.workshop), 'refresh')
  await press('Control+s')
  await press('t')
  assert.equal(await page.evaluate(() => window.leaks), 0)
  await start({ many: 82, id: 'copy_80' })
  assert.equal(await by('entity', 'copy_80').getAttribute('aria-pressed'), 'true')
  await by('search').press('ArrowDown')
  await press('ArrowDown')
  assert.equal(await page.evaluate(() => document.activeElement.dataset.id), 'empty_0')
  await press('Enter')
  assert.equal(await by('label').inputValue(), 'Тайник')
  await page.evaluate(() => workshop.destroy())
}

try {
  await setup()
  await filteredCustom()
  await blank()
  await revisitBlank()
  await firstMap()
  await linkedTemplates()
  await selectedGroup()
  await objects()
  await formulas()
  await lifecycle()
  if (!process.argv.includes('--desktop')) await responsive()
  assert.deepEqual(errors, [])
  console.log('Workshop UI OK')
} finally {
  if (errors.length) console.error(errors)
  await browser.close()
}
