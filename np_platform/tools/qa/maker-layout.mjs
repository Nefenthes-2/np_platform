// Real Maker entry points. Only file picking and the native application
// bridge are replaced. All resources still use the desktop allow-list.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { makerPage, platformPage } from '../../desktop/protocol.js'
import { inspect, parse } from '../../desktop/inspect.js'
import { example } from '../../desktop/examples.js'
import { portalTable } from '../../test/portal-table.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true,
  args: ['--disable-background-networking', '--disable-sync', '--host-resolver-rules=MAP * ~NOTFOUND'] })
const errors = []
const desktop = process.argv.includes('--desktop')

async function run(suite) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, offline: true })
  page.on('pageerror', err => errors.push(err.message))
  page.setDefaultTimeout(7500)
  const capture = name => process.env.NP_SCREENSHOTS && page.screenshot({
    path: process.env.NP_SCREENSHOTS + '/layout-' + (suite ? 'suite-' : '') + name + '.png',
  })
  const $ = sel => page.locator(sel)
  const pane = id => $('.np-dock-slot[data-pane=' + id + ']')
  const grip = id => pane(id).locator('[data-dock=move]')
  const menu = () => $('[data-dock=panes]').click()
  const reset = async () => { await menu(); await $('[data-dock=reset]').click() }
  const mainWidth = async () => (await $('.mk-main').boundingBox()).width
  const checkParty = async () => {
    const errors = await pane('party').evaluate(node => {
      const strip = node.querySelector('.mk-party')
      const defects = []
      const cards = [...strip.querySelectorAll('.mk-card')]
      if (!cards.some(card => card.querySelectorAll('progress').length === 2)) defects.push('Missing second bar')
      for (const card of cards) {
        const r = card.getBoundingClientRect()
        for (const item of card.querySelectorAll('strong, progress, .mk-portrait, .mk-hint')) {
          const s = item.getBoundingClientRect()
          if (s.height <= 0 || s.bottom > r.bottom || s.top < r.top || s.right > r.right || s.left < r.left)
            defects.push([card.dataset.party, item.tagName, r.height, s.top - r.top, r.bottom - s.bottom])
        }
      }
      if (strip.scrollHeight > strip.clientHeight) defects.push('Vertical clipping')
      return defects
    })
    assert.deepEqual(errors, [])
  }
  async function checkPreferences() {
    const trigger = $('[data-quick=settings]')
    const dialog = $('dialog.np-maker-settings')
    const field = name => dialog.locator('[data-pref=' + name + ']')
    const action = name => dialog.locator('[data-pref-action=' + name + ']')
    const info = () => page.evaluate(() => {
      const { lang, dataset: { npTheme, npShape, npBrightness } } = document.documentElement
      return [lang, npTheme, npShape, npBrightness]
    })
    const initial = ['ru', 'emerald', 'square', '100']
    const personal = ['en', 'daylight', 'hex', '91']
    const focus = el => el.evaluate(node => document.activeElement === node)
    assert.deepEqual(await info(), initial)
    await page.setViewportSize({ width: 1024, height: 680 })
    await trigger.focus()
    await page.keyboard.press('Enter')
    assert.ok(await focus(field('theme')))
    await page.keyboard.press('Shift+Tab')
    assert.ok(await focus(action('apply')))
    await page.keyboard.press('Tab')
    assert.ok(await focus(field('theme')))
    await field('theme').selectOption('night')
    await field('shape').selectOption('circle')
    assert.deepEqual(await info(), ['ru', 'night', 'circle', '100'])
    await capture('settings')
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    assert.deepEqual(await info(), initial)
    assert.ok(await focus(trigger))
    assert.ok(!await page.evaluate(() => window.dirty))
    assert.equal(await page.evaluate(() => localStorage.getItem('np.maker.preferences.v1')), null)

    await $('.mk-tile[data-cell="2,2"]').click()
    await $('[data-inspect-edit="дальность"]').click()
    const input = $('[data-inspector-input="дальность"]')
    await input.fill('7')
    const before = await input.elementHandle()
    const dirty = await page.evaluate(() => window.dirty)
    await trigger.click()
    await field('theme').selectOption('daylight')
    await field('shape').selectOption('hex')
    await field('language').selectOption('en')
    await field('brightness').focus()
    await page.keyboard.press('Home')
    await page.keyboard.press('End')
    assert.equal((await info()).at(-1), '140')
    await field('brightness').fill('91')
    await capture('preview')
    await action('apply').click()
    await dialog.waitFor({ state: 'detached' })
    assert.deepEqual(await info(), personal)
    assert.ok(await focus(trigger))
    assert.equal(await $('[data-dock=panes]').getAttribute('aria-label'), 'Editor panels')
    assert.equal(await trigger.getAttribute('aria-label'), 'Settings')
    assert.match(await $('[data-tab=maker]').textContent(), /Resume project/)
    assert.ok(await before.evaluate(el => el.isConnected))
    assert.equal(await input.inputValue(), '7')
    assert.equal(await $('[data-inspector=entity]').getAttribute('data-selected-id'), 'ira')
    assert.equal(await page.evaluate(() => window.dirty), dirty)
    assert.ok(await $('[data-maker=undo]').isDisabled())
    await capture('english')
    await trigger.click()
    await action('reset').click()
    await action('cancel').click()
    await dialog.waitFor({ state: 'detached' })
    assert.deepEqual(await info(), personal)
    assert.equal(await input.inputValue(), '7')
    await $('[data-maker=apply-inspector]').click()
    await input.waitFor({ state: 'detached' })
    await $('[data-maker=undo]').click()
    await page.waitForFunction(() => !window.dirty)
    await page.reload()
    await grip('left').waitFor()
    assert.deepEqual(await info(), personal)
    await $('[data-maker=campaign]').click()
    await $('[data-campaign=generators]').click()
    await $('[data-generator-preset=forest]').click()
    await $('.np-generator').waitFor()
    assert.match(await $('.np-generator').textContent(), /Template name/)
    const name = $('[data-gen-field=name]')
    assert.equal(await name.inputValue(), 'Лес')
    await name.fill('Квадрат')
    await $('[data-gen-tab=sites]').click()
    await $('[data-gen-tab=general]').click()
    assert.equal(await name.inputValue(), 'Квадрат')
    await name.fill('Лес')
    await capture('english-preset')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await $('[data-maker=map]').click()
    await trigger.click()
    await capture('english-settings')
    await action('reset').click()
    await action('apply').click()
    await dialog.waitFor({ state: 'detached' })
    assert.deepEqual(await info(), initial)
    assert.equal(await $('[data-dock=panes]').getAttribute('aria-label'), 'Панели редактора')
    assert.equal(await trigger.getAttribute('aria-label'), 'Настройки')
    assert.match(await $('[data-tab=maker]').textContent(), /К проекту/)
    await page.reload()
    await grip('left').waitFor()
    assert.deepEqual(await info(), initial)
    assert.ok(!await page.evaluate(() => window.dirty))
    await page.evaluate(() => {
      const set = Storage.prototype.setItem
      Storage.prototype.setItem = function (key, value) {
        if (key === 'np.maker.preferences.v1') throw new DOMException('Full', 'QuotaExceededError')
        return set.call(this, key, value)
      }
    })
    await trigger.click()
    await field('theme').selectOption('garnet')
    await action('apply').click()
    await $('#np-note').waitFor()
    assert.match(await $('#np-note').textContent(), /до закрытия окна/)
    assert.equal((await info())[1], 'garnet')
    await trigger.click()
    assert.equal(await field('theme').inputValue(), 'garnet')
    await page.mouse.click(100, 100)
    await dialog.waitFor({ state: 'detached' })
    assert.ok(await focus(trigger))
    assert.ok(!await page.evaluate(() => window.dirty))
    await page.reload()
    await grip('left').waitFor()
    assert.deepEqual(await info(), initial)
    console.log('Maker settings, live draft, Esc, language, persistence, reset and storage refusal passed')
  }
  const paneKeys = async () => {
    const key = value => page.keyboard.press(value)
    const coordinates = async id => {
      const { x, y, width, height } = await pane(id).boundingBox()
      return [x, y, width, height].map(Math.round)
    }
    const visible = async id => {
      assert.ok(await grip(id).evaluate(node => {
        const r = node.getBoundingClientRect()
        return document.activeElement === node && node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
      }), id + ' focus is behind another pane')
    }
    await grip('inspector').focus()
    await key('Enter')
    assert.ok(await pane('inspector').evaluate(el => el.classList.contains('is-floating')))
    await visible('inspector')
    const [x, y, w, h] = await coordinates('inspector')
    await key('ArrowLeft')
    await key('ArrowDown')
    await key('Shift+ArrowLeft')
    await key('Shift+ArrowUp')
    assert.deepEqual(await coordinates('inspector'), [x - 16, y + 16, w - 16, h - 16])
    assert.match(await grip('inspector').getAttribute('data-np-hint'), suite ? /arrows/i : /стрелк/i)
    await grip('log').focus()
    await visible('log')
    await key('Enter')
    const log = await coordinates('log')
    await key('ArrowLeft')
    await key('ArrowUp')
    const expected = [log[0] - 16, log[1] - 16, log[2], log[3]]
    assert.deepEqual(await coordinates('log'), expected)
    await grip('inspector').focus()
    await visible('inspector')
    await grip('log').focus()
    await visible('log')
    await capture('keyboard')
    await page.reload()
    await $('.np-dock-slot[data-pane=inspector].is-floating').waitFor()
    assert.deepEqual(await coordinates('log'), expected)
    await grip('inspector').focus()
    await key('Enter')
    await visible('inspector')
    await grip('log').focus()
    await key('Enter')
    await visible('log')
    const side = await coordinates('inspector')
    await grip('inspector').focus()
    await key('Shift+ArrowLeft')
    assert.equal((await coordinates('inspector'))[2], side[2] + 16)
    await key('Shift+ArrowRight')
    assert.deepEqual(await coordinates('inspector'), side)
    await reset()
    assert.equal(await $('.np-dock-slot.is-floating').count(), 0)
    assert.ok(!await page.evaluate(() => window.dirty))
  }
  const drag = async (control, dx, dy, cancel = false) => {
    const b = await control.boundingBox()
    assert.ok(b)
    const x = b.x + (b.width > 840 ? 100 : b.width / 2), y = b.y + b.height / 2
    assert.ok(await control.evaluate((el, p) => el.contains(document.elementFromPoint(p.x, p.y)), { x, y }),
      'Handle is obscured at ' + [x, y])
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 10 })
    if (cancel) await page.keyboard.press('Escape')
    await page.mouse.up()
  }
  await page.route('**/*', async route => {
    const { pathname } = new URL(route.request().url())
    if (pathname === '/favicon.ico') return route.abort()
    const result = await (suite ? platformPage : makerPage)({ method: 'GET', url: 'np://desktop' + pathname })
    if (!result.ok) errors.push(pathname)
    await route.fulfill({ contentType: result.headers.get('content-type'), status: result.status,
      body: Buffer.from(await result.arrayBuffer()) })
  })
  await page.exposeFunction('review', inspect)
  await page.exposeFunction('parse', parse)
  await page.addInitScript(({ source, suite }) => {
    if (suite) {
      localStorage.setItem('np.runner.language.v1', 'en')
      localStorage.setItem('np.runner.preferences.v1', JSON.stringify({ theme: 'night' }))
    }
    window.np = {
      platform: suite ? () => {} : undefined, onShow() {}, onQuestion() {},
      modified(state) { window.dirty = state },
      startupReview: async () => structuredClone(source), inspect: window.review, parse: window.parse,
    }
  }, { source: suite ? portalTable() : await example('outpost'), suite })
  try {
    await page.goto('https://np.local/desktop/maker.html')
    await grip('left').waitFor()
    await page.waitForFunction(() => document.querySelector('.mk-workspace')?.style.getPropertyValue('--dock-right'))
    assert.deepEqual(errors, [])
    await capture('initial')
    if (!suite) await checkParty()
    const original = await mainWidth()
    assert.equal(await $('.np-dock-slot').count(), 4)
    assert.equal(await $('[data-dock=panes]').getAttribute('aria-label'), suite ? 'Editor panels' : 'Панели редактора')
    await paneKeys()
    await drag(grip('inspector'), -380, 76)
    const floating = await pane('inspector').boundingBox()
    assert.ok(await pane('inspector').evaluate(el => el.classList.contains('is-floating')))
    await drag(pane('inspector').locator('.np-dock-size'), 65, 50)
    assert.ok((await pane('inspector').boundingBox()).width > floating.width + 50)
    await drag(grip('log'), -180, -68, true)
    assert.ok(!await pane('log').evaluate(el => el.classList.contains('is-floating')))
    await pane('log').locator('[data-dock=hide]').click()
    assert.ok(await mainWidth() > original + 240)
    await drag(grip('left'), 170, 56)
    await drag(grip('party'), 210, -139)
    if (!suite) await checkParty()
    await capture('floating')
    await page.reload()
    await $('.np-dock-slot[data-pane=inspector].is-floating').waitFor()
    assert.equal(await $('.np-dock-slot.is-floating').count(), 3)
    await page.setViewportSize({ width: 1024, height: desktop ? 680 : 640 })
    await page.waitForFunction(() => [...document.querySelectorAll('.np-dock-slot.is-floating')].every(item => {
      const r = item.getBoundingClientRect()
      return r.left >= 0 && r.right <= innerWidth && r.top >= 40 && r.bottom <= innerHeight
    }))
    if (!suite) await checkParty()
    await capture('small')
    await grip('inspector').dblclick()
    assert.equal(await $('.np-dock-slot.is-floating').count(), 2)
    await menu()
    await $('[data-show-pane=log]').check()
    await page.keyboard.press('Escape')
    assert.ok(await pane('log').isVisible())
    await $('[data-maker=entities]').click()
    assert.equal(await $('.np-dock-slot.is-floating').count(), 0)
    await $('[data-maker=map]').click()
    assert.equal(await $('.np-dock-slot.is-floating').count(), 2)
    await reset()
    await page.setViewportSize({ width: 1366, height: 768 })
    await page.waitForFunction(w => Math.abs(document.querySelector('.mk-main').offsetWidth - w) < 2, original)
    if (!suite) {
      await drag(pane('party').locator('.np-dock-size'), 0, 60)
      await checkParty()
      await reset()
    }
    await $('[data-maker=file]').click()
    const modal = $('dialog.mk-dialog[open]'), bar = modal.locator('.mk-form > .mk-heading')
    const centered = await modal.boundingBox()
    await drag(bar, -200, -36)
    assert.ok((await modal.boundingBox()).x < centered.x - 175)
    const moved = await modal.boundingBox()
    const x = moved.x + moved.width - 6, y = moved.y + moved.height - 6
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 115, y + 74, { steps: 6 })
    await page.mouse.up()
    const bigger = await modal.boundingBox()
    assert.ok(bigger.width > moved.width + 90 && bigger.height > moved.height)
    assert.ok(Math.abs(bigger.x - moved.x) <= 1 && Math.abs(bigger.y - moved.y) <= 1)
    await page.setViewportSize(desktop ? { width: 1024, height: 680 } : { width: 800, height: 520 })
    await page.waitForFunction(() => {
      const r = document.querySelector('.mk-dialog[open] .mk-modal-foot').getBoundingClientRect()
      return r.right <= innerWidth && r.bottom <= innerHeight
    })
    await page.setViewportSize({ width: 1366, height: 768 })
    await bar.dblclick()
    assert.equal((await modal.boundingBox()).width, centered.width)
    assert.equal((await modal.boundingBox()).height, centered.height)
    assert.equal((await modal.boundingBox()).x, centered.x)
    await page.keyboard.press('Escape')
    assert.ok(!await page.evaluate(() => window.dirty))
    if (!suite) await checkPreferences()
    assert.deepEqual(errors, [])
    console.log(suite ? 'Platform EN' : 'Maker RU', 'docking, resize, persistence, Esc, focus and reset passed')
  } catch (e) {
    await capture('error')
    console.error(errors.slice(0, 6), await $('#np-note').textContent())
    throw e
  } finally { await page.close() }
}

try {
  await run(false)
  await run(true)
} finally { await browser.close() }
