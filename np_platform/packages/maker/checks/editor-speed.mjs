// Real desktop renderer in a private browser profile. Open/save use memory.
import assert from 'node:assert/strict'
import { once, EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { example } from '../../../desktop/examples.js'
import { inspect } from '../../../desktop/inspect.js'
import { encodeProject, decodeProject } from '../../project/index.js'
import { edgePage } from './camera-pan.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const root = fileURLToPath(new URL('../../../', import.meta.url))
const screens = process.argv.find(arg => arg.startsWith('--screens='))?.slice(10)
const events = new EventEmitter()
let project
const { page, url, close } = await edgePage(chromium, { root, width: 1366, height: 768, dpr: 1 }, {
  inspect, open: () => project, startupReview: () => null, draftName: () => null,
  saveDraft: value => { events.emit('snapshot', value); return null },
})
page.setDefaultTimeout(15000)
const $ = selector => page.locator(selector)
const by = name => $('[data-maker="' + name + '"]')
const cell = key => $('[data-cell="' + key + '"]')
const key = k => page.keyboard.press(k)
const errors = []
page.on('pageerror', e => errors.push(e.message))
page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + new URL(r.url()).pathname) })
const tick = () => page.evaluate(() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(() => ok()))))
async function shot(name) {
  const overflow = await page.evaluate(() => [...document.querySelectorAll('.mk-panel,.mk-main,.mk-inspector,.mk-modal-body')]
    .filter(n => n.scrollWidth > n.clientWidth + 2).map(n => n.className))
  assert.deepEqual(overflow, [])
  if (screens) await page.screenshot({ path: screens + '/' + name + '.png' })
}
async function ready() {
  await tick()
  await page.waitForFunction(() => !document.querySelector('[data-maker=inspect]').textContent.includes('…'))
}
async function open(doc, lang) {
  project = doc
  assert.deepEqual(inspect(project).errors, [])
  await page.evaluate(language => localStorage.setItem('np.runner.language.v1', language), lang)
  await page.goto(url)
  await page.waitForSelector('body[data-ready=true]', { state: 'attached' })
  await $('[data-operation=open]').click()
  await by('map-viewport').waitFor()
  await ready()
  assert.equal(await $('html').getAttribute('lang'), lang)
}
async function saved() {
  await ready()
  const pending = once(events, 'snapshot', { signal: AbortSignal.timeout(10000) })
  await key('Control+s')
  const [value] = await pending
  assert.deepEqual(inspect(value).errors, [])
  return value
}

async function numbers(lang) {
  const doc = await example('lighthouse')
  Object.assign(doc.campaign.entities.lev.fields, { подготовка: 4, силы: 3 })
  doc.campaign.entities.ira.fields.силы = 1
  await open(doc, lang)
  const original = await saved()
  const prop = name => $('[data-inspect-edit="' + name + '"]')
  const field = $('[data-inspector-input]')
  const draft = $('[data-inspector-draft]')
  const preview = draft.locator('[data-number-preview]')
  const apply = async () => {
    await by('apply-inspector').click()
    await draft.waitFor({ state: 'detached' })
    await ready()
  }
  await cell('0,1').click()
  await cell('3,1').click({ modifiers: ['Control'] })
  assert.equal(await prop('x').count(), 0)
  await prop('подготовка').click()
  assert.equal(await field.inputValue(), '')
  await field.fill('/0')
  assert.match(await preview.innerText(), lang === 'ru' ? /ноль/ : /zero/)
  await field.fill('+7')
  assert.match(await preview.innerText(), /lev.*10/)
  await by('apply-inspector').click()
  await draft.locator('[role=alert]').getByText(/lev.*10/).waitFor()
  await field.fill('+5')
  assert.match(await preview.innerText(), /ira.*2 → 7/)
  assert.match(await preview.innerText(), /lev.*4 → 9/)
  await shot('group-' + lang)
  await cell('2,1').click()
  await by('resume-inspector').click()
  assert.equal(await field.inputValue(), '+5')
  await apply()
  const expected = structuredClone(original)
  expected.campaign.entities.ira.fields.подготовка = 7
  expected.campaign.entities.lev.fields.подготовка = 9
  assert.deepEqual(await saved(), expected)
  await by('undo').click()
  assert.deepEqual(await saved(), original)
  await prop('силы').click()
  await field.fill('*3')
  await by('apply-inspector').click()
  await draft.locator('[role=alert]').getByText(/lev.*9 → 6/).waitFor()
  await by('cancel-inspector').click()
  assert.deepEqual(await saved(), original)
  await by('clear-selection').click()
  await cell('0,1').click()
  await prop('подготовка').click()
  await field.fill('*2')
  await apply()
  const single = await saved()
  assert.equal(single.campaign.entities.ira.fields.подготовка, 4)
  assert.deepEqual(single.campaign.entities.lev, original.campaign.entities.lev)
  await cell('3,1').dblclick()
  const card = $('dialog[open]')
  await card.locator('[data-card-field=подготовка] button').click()
  await card.getByLabel('подготовка', { exact: true }).fill('+5')
  await card.locator('[data-card-field=силы] button').click()
  // Preparation also changes the cap from 6 to 11 in the same card.
  await card.getByLabel('силы', { exact: true }).fill('*4')
  await card.locator('button[type=submit]').click()
  await card.locator('[role=alert]').filter({ hasText: /lev.*12 → 11/ }).waitFor()
  await key('Escape')
  await card.waitFor({ state: 'detached' })
  assert.deepEqual(await saved(), single)
  await cell('3,1').dblclick()
  for (const [name, raw] of [['подготовка', '+5'], ['силы', '*3']]) {
    await card.locator('[data-card-field="' + name + '"] button').click()
    await card.getByLabel(name, { exact: true }).fill(raw)
  }
  await card.locator('button[type=submit]').click()
  await card.waitFor({ state: 'detached' })
  const both = structuredClone(single)
  Object.assign(both.campaign.entities.lev.fields, { подготовка: 9, силы: 9 })
  assert.deepEqual(await saved(), both)
  await by('undo').click()
  assert.deepEqual(await saved(), single)
  await open(decodeProject(encodeProject(single)), lang)
  await by('entities').click()
  await $('[data-entity=ira]').click()
  await $('[data-field="подготовка"] .mk-value').click()
  const modal = $('dialog[open]')
  await modal.locator('[data-number-edit]').fill('/2')
  await modal.locator('button[type=submit]').click()
  await modal.waitFor({ state: 'detached' })
  assert.equal((await saved()).campaign.entities.ira.fields.подготовка, 2)
  console.log(lang, 'relative edits, bounds, mixed selection, cancellation, undo and archive passed')
}

async function names(lang) {
  const doc = await example('lighthouse')
  const template = { id: 'watch', label: 'Страж', entity: structuredClone(doc.campaign.entities.ira),
    hidden: true, ui: { visibility: 'private', team: 'Стража', description: 'Дозор' } }
  doc.campaign.templates = [template]
  await open(doc, lang)
  const original = await saved()
  const modal = $('dialog[open]').last()
  const count = $('[data-npc-count]')
  const labels = $('[data-npc-label]')
  const action = id => $('[data-npc-action="' + id + '"]')
  const dictionary = $('[data-npc-dictionary]')
  const values = () => labels.evaluateAll(rows => rows.map(row => row.value))
  const start = async () => {
    await by('entity-library').click()
    await by('use-sample').click()
    await count.fill('3')
    assert.deepEqual(await values(), ['Страж 1', 'Страж 2', 'Страж 3'])
  }
  await by('entities').click()
  await start()
  await shot('numbering-' + lang)
  await $('.np-name-settings > summary').click()
  await dictionary.fill('Радомир\nЯра\n<Лунь>\nЯра')
  await action('save').click()
  await action('random').click()
  const first = await values()
  assert.deepEqual(new Set(first), new Set(['Радомир', 'Яра', '<Лунь>']))
  await action('random').click()
  assert.notDeepEqual(await values(), first)
  await key('Escape')
  await count.waitFor({ state: 'detached' })
  await key('Escape')
  await modal.waitFor({ state: 'detached' })
  assert.deepEqual(await saved(), original)
  await start()
  assert.equal(await dictionary.inputValue(), 'Радомир\nЯра\n<Лунь>')
  await labels.nth(1).fill('Лоцман')
  await count.fill('4')
  assert.equal(await labels.nth(1).inputValue(), 'Лоцман')
  await count.fill('3')
  await labels.last().fill('')
  await modal.locator('button[type=submit]').click()
  assert.equal(await labels.last().getAttribute('aria-invalid'), 'true')
  await labels.last().fill('<Лунь>')
  await modal.locator('button[type=submit]').click()
  await modal.waitFor({ state: 'detached' })
  const created = await saved()
  const ids = ['entity_0', 'entity_1', 'entity_2']
  const ui = created.campaign.ui.entities
  assert.deepEqual(ids.map(id => ui[id].label), ['Страж 1', 'Лоцман', '<Лунь>'])
  for (const id of ids) {
    assert.equal(created.campaign.entities[id].relations.станция, 'station')
    assert.equal(ui[id].visibility, 'private')
    assert.equal(ui[id].team, 'Стража')
    assert.ok(created.campaign.scene.hidden.includes(id))
    assert.ok(!created.campaign.scene.map.pieces.includes(id))
  }
  assert.deepEqual(created.campaign.templates, original.campaign.templates)
  assert.ok(!JSON.stringify(created).includes('Радомир'))
  await by('undo').click()
  assert.deepEqual(await saved(), original)
  await by('redo').click()
  assert.deepEqual(await saved(), created)
  await open(decodeProject(encodeProject(created)), lang)
  await by('entities').click()
  await by('entity-library').click()
  await by('use-sample').click()
  await count.fill('3')
  assert.deepEqual(await values(), ['Страж 2', 'Страж 3', 'Страж 4'])
  await $('.np-name-settings > summary').click()
  await action('reset').click()
  assert.ok(!(await dictionary.inputValue()).includes('Радомир'))
  await key('Escape')
  await count.waitFor({ state: 'detached' })
  await key('Escape')
  await modal.waitFor({ state: 'detached' })
  assert.deepEqual(await saved(), created)
  console.log(lang, 'template series, private entities, local names, cancellation, undo and archive passed')
}

async function rename(lang) {
  const doc = await example('lighthouse')
  doc.campaign.templates = [{ id: 'watch', label: 'Страж', entity: structuredClone(doc.campaign.entities.ira),
    hidden: true, ui: { visibility: 'private', team: 'Стража', description: 'Дозор' } }]
  await open(doc, lang)
  const original = await saved()
  const changed = structuredClone(original)
  const input = $('[data-inline-name]')
  const close = () => input.waitFor({ state: 'detached' })
  const checkPrompt = async label => {
    await input.waitFor({ timeout: 3000 })
    assert.equal(await input.inputValue(), label)
    assert.equal(await input.getAttribute('aria-label'), lang === 'ru' ? 'Новое имя' : 'New name')
    assert.ok(await input.evaluate(el => document.activeElement === el && el.selectionEnd === el.value.length))
  }
  const onMap = cell('0,1').locator('.mk-tile-name')
  const rect = await onMap.boundingBox()
  await page.mouse.dblclick(rect.x + rect.width / 2, rect.y + rect.height / 2)
  await checkPrompt(original.campaign.ui.entities.ira.label)
  await input.fill('Не записывать')
  await key('Escape')
  await close()
  assert.deepEqual(await saved(), original)
  await cell('0,1').press('F2')
  await checkPrompt(original.campaign.ui.entities.ira.label)
  await input.fill('  ')
  await key('Enter')
  assert.match(await $('[data-inline-error]').innerText(), lang === 'ru' ? /имя/ : /name/)
  const newLabel = 'Луна <i>'
  await input.fill(newLabel)
  await shot('rename-' + lang)
  await key('Enter')
  await close()
  changed.campaign.ui.entities.ira.label = newLabel
  await ready()
  assert.equal(await page.evaluate(() => document.activeElement.dataset.cell), '0,1')
  assert.equal(await onMap.textContent(), newLabel)
  assert.equal(await onMap.locator('i').count(), 0)
  assert.deepEqual(await saved(), changed)
  await by('undo').click()
  assert.deepEqual(await saved(), original)
  await by('redo').click()
  assert.deepEqual(await saved(), changed)
  await $('[data-party=lev] [data-rename-entity]').dblclick()
  await checkPrompt(changed.campaign.ui.entities.lev.label)
  await $('[data-inline-cancel]').click()
  await close()
  await by('entities').click()
  await $('[data-entity=ira] [data-rename-entity]').dblclick()
  await checkPrompt(newLabel)
  await input.fill('Марта')
  await $('[data-inline-save]').click()
  await close()
  changed.campaign.ui.entities.ira.label = 'Марта'
  await $('[data-entity=lev]').press('F2')
  await checkPrompt(changed.campaign.ui.entities.lev.label)
  await key('Escape')
  await close()
  assert.deepEqual(await saved(), changed)
  await by('entity-library').click()
  await $('[data-library-entry=watch] [data-rename-template]').dblclick()
  await checkPrompt('Страж')
  await input.fill('Дозорный')
  await key('Enter')
  await close()
  changed.campaign.templates[0].label = 'Дозорный'
  assert.equal(await $('[data-library-entry=watch] [data-rename-template]').textContent(), 'Дозорный')
  await key('Escape')
  await $('dialog[open]').waitFor({ state: 'detached' })
  assert.deepEqual(await saved(), changed)
  await open(decodeProject(encodeProject(changed)), lang)
  assert.deepEqual(await saved(), changed)
  console.log(lang, 'inline names on board, party, list, template, validation, cancel, undo and archive passed')
}

try {
  await page.goto(url)
  for (const lang of ['ru', 'en']) {
    await page.setViewportSize(lang === 'ru' ? { width: 1024, height: 680 } : { width: 1366, height: 768 })
    if (!process.argv.includes('--rename')) {
      await numbers(lang)
      await names(lang)
    }
    await rename(lang)
  }
  assert.deepEqual(errors, [])
} catch (error) {
  if (screens) await page.screenshot({ path: screens + '/failure.png' })
  if (errors.length) console.error(errors)
  throw error
} finally { await close() }
