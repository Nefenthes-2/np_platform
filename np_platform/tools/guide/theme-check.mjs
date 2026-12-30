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
  daylight: ['#eeeade', '#fffdf6'],
}
const screens = [{ width: 1366, height: 768 }, { width: 1024, height: 680 }]
const rgb = hex => 'rgb(' + hex.slice(1).match(/../g).map(n => parseInt(n, 16)).join(', ') + ')'
async function context() {
  const ctx = await browser.newContext({ offline: true, serviceWorkers: 'block', viewport: screens[0] })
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
  const scheme = await page.locator('html').evaluate(el => getComputedStyle(el).colorScheme)
  assert.equal(scheme, theme === 'daylight' ? 'light' : 'dark')
}

// Sample the actual solid surfaces behind text. Canvas resolves color-mix()
// to sRGB, without reading or editing the pictures in the guide.
async function readable(page, selectors) {
  const values = await page.evaluate(selectors => {
    const canvas = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })
    function luminance(css) {
      canvas.clearRect(0, 0, 1, 1)
      canvas.fillStyle = css
      canvas.fillRect(0, 0, 1, 1)
      const [r, g, b, alpha] = canvas.getImageData(0, 0, 1, 1).data
      if (alpha !== 255) return null
      function linear(channel) {
        const c = channel / 255
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      }
      return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
    }
    return selectors.map(selector => {
      const el = document.querySelector(selector)
      if (!el?.getClientRects().length) throw Error('Not visible: ' + selector)
      const ink = luminance(getComputedStyle(el).color)
      let bg = null
      for (let node = el; bg === null && node; node = node.parentElement) {
        bg = luminance(getComputedStyle(node).backgroundColor)
      }
      if (ink === null || bg === null) throw Error('Unknown contrast: ' + selector)
      return (Math.max(ink, bg) + 0.05) / (Math.min(ink, bg) + 0.05)
    })
  }, selectors)
  values.forEach((value, i) => assert.ok(value >= 4.5, selectors[i] + ' contrast ' + value))
  return Math.min(...values)
}

async function offline(path, chapter) {
  const ctx = await context()
  const page = await ctx.newPage()
  const url = pathToFileURL(resolve(path)).href
  await page.goto(url + (chapter ? '#' + chapter : ''))
  const step = chapter || await page.evaluate(() => JSON.parse(document.getElementById('data').textContent)[0].id)
  const picker = page.getByRole('combobox', { name: 'Тема руководства' })
  await expectTheme(page, 'emerald')
  assert.deepEqual(await picker.locator('option').allTextContents(), ['Изумруд', 'Полночь', 'Гранат', 'Дневной свет'])
  await page.locator('[data-score=bug]').click()
  const memo = page.locator('#memo')
  await memo.fill('Проверка смены темы')
  const id = page.url()
  const saved = () => page.evaluate(() => Object.entries(localStorage).filter(([k]) => k !== 'np.guide.theme.v1').sort())
  const notes = await saved()
  await page.mouse.move(0, 0)
  for (const screen of screens) {
    await page.setViewportSize(screen)
    await picker.selectOption('emerald')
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
    const contrast = {}
    for (const name of Object.keys(palettes)) {
      await picker.selectOption(name)
      await expectTheme(page, name)
      assert.equal(page.url(), id)
      assert.deepEqual(await saved(), notes)
      assert.equal(await memo.inputValue(), 'Проверка смены темы')
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      assert.ok(pixels.equals(await page.screenshot({ clip })), 'Screenshot and markers must retain their colours')
      const ratio = await readable(page, ['#guide-theme', '#list', '#mobile', '#title', '#role', '#expect',
        '.sheet .result b', '[data-score=bug][aria-pressed=true]', '#memo', '.pager [data-next]'])
      contrast[name] = ratio.toFixed(2)
    }
    console.log(step, screen.width, '· снимок без изменений, минимальный контраст текста', contrast)
  }
  await page.reload()
  await expectTheme(page, 'daylight')
  assert.equal(await picker.inputValue(), 'daylight')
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
  await page.setViewportSize(screens[0])
  await picker.selectOption('garnet')
  await picker.focus()
  await page.keyboard.press('ArrowDown')
  await expectTheme(page, 'daylight')
  assert.equal(page.url(), id)
  await picker.selectOption('night')

  // Same file and profile as above. The host can set a different theme without
  // overwriting either the independent preference or a note in progress.
  await page.goto(url + '?theme=daylight#' + step)
  await expectTheme(page, 'daylight')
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
  await send('daylight')
  await expectTheme(page, 'daylight')
  assert.notEqual(await backdrop(), before)
  await readable(page, ['#scale', '#close'])
  await send('emerald')
  await expectTheme(page, 'emerald')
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
  await picker.selectOption('daylight')
  assert.equal(await memo.inputValue(), 'Остаётся в открытом окне')
  await expectTheme(page, 'daylight')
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
    if (booklet && path === '/book.html') return route.fulfill({ path: booklet, contentType: 'text/html' })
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
  await choose('daylight')
  const book = booklet ? await ctx.newPage() : null
  if (book) {
    await book.goto(origin + '/book.html')
    await expectTheme(book, 'daylight')
    assert.equal(await book.locator('#guide-theme').count(), 0)
  }
  const page = await ctx.newPage()
  await page.goto(origin + '/index.html#09-room')
  await expectTheme(page, 'daylight')
  await page.locator('[data-score=bug]').click()
  await page.locator('#memo').fill('Сохраняется и в другой теме')
  await choose('emerald', 'cancel')
  await expectTheme(page, 'daylight')
  await choose('garnet')
  await expectTheme(page, 'garnet')
  if (book) {
    await expectTheme(book, 'garnet')
    await book.close()
  }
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
  await choose('daylight')
  await expectTheme(page, 'daylight')
  assert.equal(await replacement.evaluate(el => getComputedStyle(el).backgroundColor), rgb(palettes.daylight[1]))
  await page.bringToFront()
  await readable(page, ['#replace-title', '#replace-text',
    '#replace-notes [value=cancel]', '#replace-notes [value=replace]'])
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
  await page.setViewportSize(screens[0])
  const backgrounds = new Map()
  for (const name of Object.keys(palettes)) {
    await choose(name)
    await expectTheme(page, name)
    await page.bringToFront()
    for (const [id, selector] of [
      ['notes', '#appendix .search-list .lesson'], ['files', '#appendix .files .sheet'],
      ['check/M01', '#appendix .result'], ['lesson/sound-every/6', '#extras pre'],
      ['home', '#cards .feature'], ['travel/through', '#reader .sheet .result'],
    ]) {
      await page.goto(origin + '/index.html#' + id)
      const block = page.locator(selector).first()
      await block.waitFor()
      if (!backgrounds.has(id)) backgrounds.set(id, new Set())
      backgrounds.get(id).add(await block.evaluate(el => getComputedStyle(el).backgroundColor))
      await readable(page, [selector])
    }
  }
  for (const [id, colours] of backgrounds) assert.equal(colours.size, Object.keys(palettes).length, id)
  await page.goto(origin + '/index.html#home')
  const query = page.locator('#query')
  await query.fill('ведущий')
  const first = page.locator('#cards .search-list .lesson').first()
  await first.waitFor()
  const href = await first.getAttribute('href')
  await choose('night')
  await expectTheme(page, 'night')
  await choose('daylight')
  await expectTheme(page, 'daylight')
  await page.bringToFront()
  assert.equal(await query.inputValue(), 'ведущий')
  assert.equal(await first.getAttribute('href'), href)
  for (const screen of screens) {
    await page.setViewportSize(screen)
    await query.focus()
    await readable(page, ['#query', '#cards .lesson b', '#cards .lesson small', '#cards .lesson .index'])
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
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
