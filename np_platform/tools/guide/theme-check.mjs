// Check the generated pages, not the source fragments. Use a fresh browser
// profile and a local route for the real Runner preferences, with no server.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [index, booklet] = process.argv.slice(2)
assert.ok(index, 'node tools/guide/theme-check.mjs guides/index.html [NP-Platform-guide.html]')
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
// Hardware rasterization may resample individual tiles differently even for
// consecutive screenshots of the very same frame. Keep the comparison exact.
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true,
  args: ['--disable-gpu', '--disable-gpu-rasterization', '--disable-background-networking',
    '--disable-component-update', '--disable-extensions', '--disable-sync'] })
const errors = []
const palettes = {
  emerald: ['#0d1b1c', '#15292a'], night: ['#0a1020', '#131f38'], garnet: ['#1a0e17', '#331b29'],
}
const rgb = hex => 'rgb(' + hex.slice(1).match(/../g).map(n => parseInt(n, 16)).join(', ') + ')'
async function context() {
  const ctx = await browser.newContext({ offline: true, serviceWorkers: 'block', viewport: { width: 1366, height: 768 } })
  ctx.setDefaultTimeout(7500)
  ctx.on('page', page => {
    page.on('pageerror', e => errors.push(e.message))
    page.on('console', e => { if (e.type() === 'error') errors.push(e.text().slice(0, 130)) })
  })
  return ctx
}
async function expectTheme(page, theme) {
  await page.waitForFunction(name => document.documentElement.dataset.npTheme === name, theme, { polling: 50 })
  const [bg, paper] = palettes[theme].map(rgb)
  assert.equal(await page.locator('body').evaluate(el => getComputedStyle(el).backgroundColor), bg)
  assert.equal(await page.locator('.grid > article.sheet').evaluate(el => getComputedStyle(el).backgroundColor), paper)
}
async function offline(path, chapter) {
  const ctx = await context()
  const page = await ctx.newPage()
  const url = pathToFileURL(resolve(path)).href
  await page.goto(url + (chapter ? '#' + chapter : ''))
  const step = chapter || await page.evaluate(() => JSON.parse(document.getElementById('data').textContent)[0].id)
  const picker = page.getByRole('combobox', { name: 'Тема руководства' })
  await expectTheme(page, 'emerald')
  assert.deepEqual(await picker.locator('option').allTextContents(), ['Изумруд', 'Полночь', 'Гранат'])
  await page.locator('[data-score=bug]').click()
  const memo = page.locator('#memo')
  await memo.fill('Проверка смены темы')
  const id = page.url()
  const saved = () => page.evaluate(() => Object.entries(localStorage).filter(([k]) => k !== 'np.guide.theme.v1').sort())
  const notes = await saved()
  await page.mouse.move(0, 0)
  await page.evaluate(async () => {
    await document.fonts.ready
    await document.querySelector('#picture img').decode()
    window.scrollTo(0, 0)
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  const box = await page.locator('#picture img').boundingBox()
  const clip = { x: Math.ceil(box.x) + 2, y: Math.ceil(box.y) + 2,
    width: Math.floor(box.width) - 4, height: Math.floor(box.height) - 4 }
  const pixels = await page.screenshot({ clip })
  for (const name of ['garnet', 'emerald', 'night']) {
    await picker.selectOption(name)
    await expectTheme(page, name)
    assert.equal(page.url(), id)
    assert.deepEqual(await saved(), notes)
    assert.equal(await memo.inputValue(), 'Проверка смены темы')
    assert.ok(pixels.equals(await page.screenshot({ clip })), 'Screenshot and markers must retain their colours')
  }
  await page.reload()
  assert.equal(await picker.inputValue(), 'night')
  assert.equal(await memo.inputValue(), 'Проверка смены темы')
  for (const width of [1024, 900, 768, 720, 621, 620, 480, 390, 320]) {
    await page.setViewportSize({ width, height: 680 })
    const fits = await page.evaluate(() => {
      const tools = [...document.querySelectorAll('header select,header button,header a')]
      return document.documentElement.scrollWidth <= innerWidth && tools.filter(el => el.offsetWidth)
        .every(el => el.getBoundingClientRect().right <= innerWidth && el.offsetHeight <= 48)
    })
    assert.ok(fits, 'Header at ' + width)
  }
  await page.setViewportSize({ width: 1366, height: 768 })
  await picker.focus()
  await page.keyboard.press('ArrowDown')
  assert.equal(page.url(), id)
  await picker.selectOption('night')

  // Same file and profile as above. The host can set a different theme without
  // overwriting either the independent preference or a note in progress.
  await page.goto(url + '?theme=garnet#' + step)
  await expectTheme(page, 'garnet')
  assert.equal(await page.locator('#guide-theme').count(), 0)
  assert.equal(await memo.inputValue(), 'Проверка смены темы')
  const send = detail => page.evaluate(detail => {
    window.dispatchEvent(new CustomEvent('np-guide-theme', { detail }))
  }, detail)
  await memo.focus()
  await send('night')
  await expectTheme(page, 'night')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'memo')
  await page.locator('#expand').click()
  await page.locator('#scale').click()
  const backdrop = () => page.locator('#zoom[open] #stage.zoom').evaluate(el => getComputedStyle(el).backgroundColor)
  const before = await backdrop()
  await send('emerald')
  await expectTheme(page, 'emerald')
  assert.notEqual(await backdrop(), before)
  await send('__proto__')
  await send({ theme: 'night' })
  await expectTheme(page, 'emerald')
  await page.keyboard.press('Escape')
  assert.equal(new URL(page.url()).hash, '#' + step)
  assert.equal(await memo.inputValue(), 'Проверка смены темы')
  assert.equal(await page.evaluate(() => localStorage.getItem('np.guide.theme.v1')), 'night')

  await page.addInitScript(() => Object.defineProperty(window, 'localStorage', {
    get() { throw new DOMException('Storage disabled', 'SecurityError') },
  }))
  await page.goto(url + '?theme=constructor#' + step)
  await expectTheme(page, 'emerald')
  await page.locator('[data-score=bug]').click()
  await memo.fill('Остаётся в открытом окне')
  await picker.selectOption('night')
  assert.equal(await memo.inputValue(), 'Остаётся в открытом окне')
  await expectTheme(page, 'night')
  await ctx.close()
  console.log(step, '· автономный выбор, тема из приложения, масштаб, отметки, кадр и запрет хранения OK')
}

async function web() {
  const ctx = await context()
  const origin = 'https://guide.invalid'
  await ctx.route('**/*', async route => {
    const url = new URL(route.request().url()), path = url.pathname
    if (url.origin !== origin) return route.abort()
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><main></main>' })
    if (path === '/index.html') return route.fulfill({ path: index, contentType: 'text/html' })
    if (/^\/images\/[\da-f]{64}\.(?:png|jpg)$/.test(path))
      return route.fulfill({ path: join(dirname(index), path) })
    if (/^\/packages\/(?:runner|shared)\/(?:[\w-]+\/)*[\w-]+\.js$/.test(path))
      return route.fulfill({ body: await readFile(new URL('../..' + path, import.meta.url)), contentType: 'text/javascript' })
    return route.abort()
  })
  const runner = await ctx.newPage()
  await runner.goto(origin)
  await runner.evaluate(async () => {
    const { mountPreferences } = await import('/packages/runner/ui/preferences.js')
    mountPreferences(document.querySelector('main'))
  })
  async function choose(theme, button = 'apply') {
    await runner.bringToFront()
    await runner.locator('#np-preferences').click()
    await runner.locator('[data-pref=theme][value=' + theme + ']').check()
    await runner.locator('[data-pref-action=' + button + ']').click()
  }
  await choose('night')
  const page = await ctx.newPage()
  await page.goto(origin + '/index.html#09-room')
  await expectTheme(page, 'night')
  await page.locator('[data-score=bug]').click()
  await page.locator('#memo').fill('Сохраняется и в другой теме')
  await choose('emerald', 'cancel')
  await expectTheme(page, 'night')
  await choose('garnet')
  await expectTheme(page, 'garnet')
  assert.equal(await page.locator('#memo').inputValue(), 'Сохраняется и в другой теме')
  assert.equal(await page.locator('#guide-theme').count(), 0)
  // Keep the pending import and default to cancellation, even when the host
  // changes the theme while the reader is deciding about a replacement.
  await page.goto(origin + '/index.html#notes')
  const replacement = page.locator('#replace-notes')
  const upload = async text => {
    const entries = { '09-room': { text, status: 'ok' } }
    await page.locator('#import:enabled').setInputFiles({ name: 'notes.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ format: 'np-guide-collection/1', entries })) })
    await replacement.waitFor()
    assert.equal(await page.locator('#matches').innerText(), '1')
    assert.ok(await page.locator('#replace-notes [value=cancel]').evaluate(el => el === document.activeElement))
  }
  const note = page.locator('#appendix [href="#09-room"] p')
  await upload('Запись из файла')
  await choose('night')
  await expectTheme(page, 'night')
  assert.equal(await replacement.evaluate(el => getComputedStyle(el).backgroundColor), rgb(palettes.night[1]))
  await page.bringToFront()
  await page.setViewportSize({ width: 320, height: 640 })
  assert.ok(await replacement.evaluate(el => el.scrollWidth === el.clientWidth && el.offsetWidth < innerWidth))
  await replacement.locator('[value=cancel]').click()
  assert.equal(await note.innerText(), 'Сохраняется и в другой теме')
  await upload('Новая запись')
  await replacement.locator('[value=replace]').click()
  await page.getByText('Новая запись', { exact: true }).waitFor()
  await upload('Лишняя правка')
  await page.keyboard.press('Escape')
  await replacement.waitFor({ state: 'hidden' })
  assert.equal(await note.innerText(), 'Новая запись')
  await upload('Смена страницы')
  await page.goto(origin + '/index.html#home')
  await replacement.waitFor({ state: 'hidden' })
  await page.goto(origin + '/index.html#notes')
  assert.equal(await note.innerText(), 'Новая запись')
  await page.setViewportSize({ width: 1366, height: 768 })
  await choose('garnet')
  await expectTheme(page, 'garnet')
  async function panels() {
    await page.bringToFront()
    const colours = {}
    for (const [id, selector] of [
      ['notes', '#appendix .search-list .lesson'], ['files', '#appendix .files .sheet'],
      ['check/M01', '#appendix .result'], ['lesson/sound-every/6', '#extras pre'],
      ['home', '#cards .feature'], ['travel/through', '#reader .sheet .result'],
    ]) {
      await page.goto(origin + '/index.html#' + id)
      const block = page.locator(selector).first()
      await block.waitFor()
      colours[id] = await block.evaluate(el => getComputedStyle(el).backgroundColor)
    }
    return colours
  }
  const garnet = await panels()
  await choose('emerald')
  await expectTheme(page, 'emerald')
  const emerald = await panels()
  for (const id of Object.keys(emerald)) assert.notEqual(emerald[id], garnet[id], id)
  await ctx.close()
  console.log('NP Runner · настройки в соседней вкладке, учебные файлы, заметки, код и старые главы OK')
}

try {
  await offline(index, '09-room')
  if (booklet) await offline(booklet)
  await web()
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
