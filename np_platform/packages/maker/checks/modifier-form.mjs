// Real desktop renderer in a private browser profile. Open/save use memory.
import assert from 'node:assert/strict'
import { once, EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { modifierProject } from '../../engine/qa/modifiers.js'
import { tryAction } from '../../../desktop/try-action.js'
import { formatLambda } from '../../../script.js'
import { inspect, parse } from '../../../desktop/inspect.js'
import { encodeProject, decodeProject } from '../../project/index.js'
import { edgePage } from './camera-pan.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const root = fileURLToPath(new URL('../../../', import.meta.url))
const screens = process.argv.find(arg => arg.startsWith('--screens='))?.slice(10)
const events = new EventEmitter()
let project
const { page, url, close } = await edgePage(chromium, { root, width: 1366, height: 768, dpr: 1 }, {
  inspect, parse, tryAction, format: formatLambda, open: () => project, startupReview: () => null, draftName: () => null,
  saveDraft: value => { events.emit('snapshot', value); return null },
})
page.setDefaultTimeout(15000)
const $ = selector => page.locator(selector)
const by = name => $('[data-maker="' + name + '"]')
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
const action = name => $('[data-action="' + name + '"] .mk-item')
const trial = $('dialog.mk-trial[open]')
const form = $('dialog.mk-dialog[open]:not(.mk-trial)')
const run = () => trial.locator('button[type=submit]').click()
const apply = () => form.locator('button[type=submit]').click()
const select = async name => {
  await by('rules').click()
  await $('[data-type="Связист"]').click()
  await action(name).click()
  await by('check-enable').waitFor()
}
async function exercise(lang, width, height) {
  await page.setViewportSize({ width, height })
  const source = modifierProject()
  const original = structuredClone(source)
  const expected = original.campaign.ui.actions.Настроить.modifier
  delete source.campaign.ui.actions.Настроить.modifier
  await open(source, lang)
  await select('Настроить')
  assert.equal(await by('check-enable').isChecked(), false)
  await by('check-enable').check()
  await apply()
  await form.locator('.mk-form > .mk-alert').waitFor()
  await tick()
  assert.match(await form.locator('.mk-form > .mk-alert').innerText(),
    lang === 'ru' ? /числовое поле/ : /numeric field/)
  await by('check-field').selectOption('навык')
  assert.equal(await by('check-param').inputValue(), 'проверка')
  assert.equal(await by('check-param').locator('option:checked').innerText(), 'проверка')
  assert.match(await by('check-field').getAttribute('aria-label'), lang === 'ru' ? /Основа/ : /Base/)
  await shot('binding-' + lang)
  await by('try-action').click()
  await by('check-trial').fill('-3')
  await run()
  await by('check-total').waitFor()
  assert.equal(await by('check-total').innerText(), '6 − 3 = 3')
  await by('check-trial').fill('+2')
  await run()
  await trial.locator('.mk-ok').waitFor()
  assert.equal(await by('check-total').innerText(), '6 + 2 = 8')
  await shot('calculation-' + lang)
  await key('Escape')
  await apply()
  await form.waitFor({ state: 'hidden' })
  const value = await saved()
  assert.deepEqual(value.campaign.ui.actions.Настроить.modifier, expected)
  assert.deepEqual(source.rules, original.rules)
  const restored = decodeProject(encodeProject(value))
  await open(restored, lang)
  await select('Перехват')
  assert.equal(await by('check-field').inputValue(), 'чутьё')
  await by('try-action').click()
  await by('check-trial').fill('−1')
  await run()
  await trial.locator('.mk-ok').waitFor()
  assert.equal(await by('check-total').innerText(), '18 − 1 = 17')
  await key('Escape')
  await key('Escape')
  await action('Отдохнуть').click()
  await by('check-enable').check()
  await by('check-new').click()
  assert.equal(await by('check-param').inputValue(), 'проверка')
  await key('Escape')
  await action('Настроить').click()
  await by('check-enable').uncheck()
  await apply()
  await form.waitFor({ state: 'hidden' })
  const reset = await saved()
  assert.equal(reset.campaign.ui.actions.Настроить.modifier, undefined)
  assert.deepEqual(reset.rules, original.rules)
  assert.deepEqual(reset.campaign.ui.actions.Перехват, original.campaign.ui.actions.Перехват)
  assert.deepEqual(errors, [])
  console.log('Maker · ' + lang + ' · поправка, две пробы, повторное открытие и снятие')
}
try {
  await page.goto(url)
  await exercise('ru', 1366, 768)
  await exercise('en', 1024, 680)
} finally { await close() }
