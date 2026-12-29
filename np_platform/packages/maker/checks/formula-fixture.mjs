import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { inspect, parse } from '../../../desktop/inspect.js'
import { makerPage as desktopFile } from '../../../desktop/protocol.js'
import { formatLambda } from '../../../script.js'

export async function formulaPage(source, selfType, params) {
  const inspection = inspect(source)
  assert.deepEqual(inspection.errors, [])
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
  const browser = await chromium.launch({ headless: true,
    ...(process.env.BROWSER_PATH ? { executablePath: process.env.BROWSER_PATH } : {}) })
  const page = await browser.newPage({ viewport: { width: 1024, height: 680 } })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  const $ = selector => page.locator(selector)
  const modal = $('dialog.mk-formula[open]')
  const control = id => modal.locator('[data-formula="' + id + '"]')
  const press = id => control(id).click()
  const op = key => modal.locator('[data-formula-op="' + key + '"]').click()
  const branch = key => modal.locator('[data-formula-path="' + key + '"]')
  const field = name => modal.getByLabel(name, { exact: true })
  const calls = () => page.evaluate(() => window.applied)
  const ready = () => branch('root').waitFor()
  const close = () => modal.waitFor({ state: 'detached' })
  const escape = async () => { await page.keyboard.press('Escape'); await close() }
  async function open(value, category = 'expression', extra = {}) {
    await page.evaluate(args => window.openEditor(args), { value, category, ...extra })
    await ready()
  }
  async function apply() {
    await modal.locator('button[type=submit]').click()
    await close()
    const values = await calls()
    assert.equal(values.length, 1)
    return values[0]
  }
  async function number(value) {
    await press('number')
    await field('Число').fill(String(value))
  }
  async function pick(path) {
    await press('field')
    await field('Найти поле или параметр').fill(path)
    await modal.locator('[data-formula-field="' + path + '"]').click()
  }
  async function screenshot(key) {
    if (process.env.MAKER_SHOTS) {
      await mkdir(process.env.MAKER_SHOTS, { recursive: true })
      await page.screenshot({ path: join(process.env.MAKER_SHOTS, key + '.png') })
    }
  }
  async function layout(name) {
    const issues = await modal.evaluate(root => {
      const all = [root, ...root.querySelectorAll('.mk-modal-body,.mk-fx-stage,.mk-fx-inspector,.mk-fx-preview,' +
        '.mk-fx-fields,.mk-fx-structure,.mk-fx-outline,.mk-fx-collection,.mk-fx-pair,.mk-modal-foot,.mk-form')]
      const problems = all.filter(n => n.scrollWidth > n.clientWidth + 2).map(n => [n.className, n.scrollWidth, n.clientWidth])
      const rect = root.getBoundingClientRect()
      if (rect.left < 0 || rect.top < 0 || rect.right > innerWidth || rect.bottom > innerHeight) problems.push('dialog')
      if (root.querySelector('.mk-modal-foot').getBoundingClientRect().bottom > rect.bottom + 1) problems.push('footer')
      return problems
    })
    await screenshot(name)
    assert.deepEqual(issues, [], name)
  }

  try {
    // The fake origin is completely intercepted. Static resources still go
    // through the real desktop allowlist and content security policy.
    const styles = await (await desktopFile({ url: 'np://desktop/packages/maker/style.css', method: 'GET' })).text()
    assert.match(styles, /formula-dialog\.css/)
    const html = '<!doctype html><html lang="ru"><meta charset="utf-8"><link rel="stylesheet" href="/desktop/theme.css">' +
      '<link rel="stylesheet" href="/packages/maker/style.css">' +
      '<body><header class="np-head">NP Maker</header><main><section class="np-maker" id="maker"></section></main>'
    await page.route('**/*', async route => {
      const url = new URL(route.request().url())
      if (url.origin !== 'http://np.test') return route.abort()
      if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: html, headers: {
        'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data: 'self'",
      } })
      const response = await desktopFile({ url: 'np://desktop' + url.pathname, method: 'GET' })
      if (!response.ok) errors.push('Not available to desktop: ' + url.pathname)
      return route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers),
        body: Buffer.from(await response.arrayBuffer()) })
    })
    await page.exposeFunction('parse', parse)
    await page.exposeFunction('format', formatLambda)
    await page.exposeFunction('inspectProject', inspect)
    await page.goto('http://np.test/')
    await page.evaluate(async ({ source, inspection, selfType, params }) => {
      const { openFormula } = await import('/packages/maker/formula-dialog.js')
      const root = document.getElementById('maker')
      const api = { parse: window.parse, format: window.format }
      const ctx = window.ctx = { root, source, inspection, api, state: { type: selfType } }
      const scope = window.scope = {
        fields: inspection.schema.types[selfType].fields, selfType, params,
      }
      window.openEditor = args => {
        window.applied = []
        openFormula(ctx, { ...scope, ...args, onApply: next => window.applied.push(next) })
      }
    }, { source, inspection, selfType, params })
    return { inspection, browser, page, errors, $, modal, control, press, op, branch, field, calls, ready, close, escape,
      open, apply, number, pick, screenshot, layout }
  } catch (error) {
    await browser.close()
    throw error
  }
}
