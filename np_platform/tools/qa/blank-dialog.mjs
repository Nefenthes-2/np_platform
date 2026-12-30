// Real form and host styles in an isolated browser. No server, file picker or disk fixtures.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { library } from '../../desktop/catalog.js'
import { makeBlank } from '../../desktop/blank-source.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const examples = library.map(({ key, title }) => ({ key, name: title }))
examples.push({ key: 'long', name: '<img src=x>' + 'Очень длинное название '.repeat(10) })
const origin = 'http://desktop'
const local = path => readFile(new URL('../..' + path, import.meta.url), 'utf8')
const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_PATH })

try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 680 }, serviceWorkers: 'block' })
  const errors = []
  page.setDefaultTimeout(4000)
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    const path = url.pathname
    try {
      assert.equal(url.origin, origin)
      if (path === '/favicon.ico') return route.fulfill({ status: 204 })
      if (['/desktop/index.html', '/desktop/maker.html', '/web/index.html', '/bare'].includes(path)) {
        const styles = path === '/bare' ? [] : (await local(path)).match(/<link rel="stylesheet"[^>]+>/g)
        const head = styles.filter(tag => !tag.includes('blank-dialog.css')).join('')
        return route.fulfill({ contentType: 'text/html; charset=utf-8', body:
          '<!doctype html><meta charset="utf-8">' + head +
          '<link rel="stylesheet" href="/desktop/blank-dialog.css"><button id="launch">NP</button>' })
      }
      const css = /^\/(web|desktop|packages)\/[\w/-]+\.css$/.test(path)
      assert.ok(css || ['/desktop/blank-dialog.js', '/packages/shared/blank-en.js'].includes(path), path)
      await route.fulfill({ contentType: css ? 'text/css' : 'text/javascript', body: await local(path) })
    } catch (error) {
      errors.push(error.message)
      await route.abort()
    }
  })

  async function host(path) {
    await page.goto(origin + path)
    await page.evaluate(async () => {
      const { chooseBlank } = await import('/desktop/blank-dialog.js')
      const { default: en } = await import('/packages/shared/blank-en.js')
      window.leakedKeys = []
      document.addEventListener('keydown', event => window.leakedKeys.push(event.key))
      window.choose = chooseBlank
      window.start = options => {
        document.documentElement.lang = options.language || 'ru'
        if (options.language === 'en') options.t = phrase => {
          if (!Object.hasOwn(en, phrase)) throw new Error('Missing translation: ' + phrase)
          return en[phrase]
        }
        document.querySelector('#launch').focus()
        window.answer = chooseBlank(options)
      }
    })
  }
  const field = key => page.locator('[data-blank="' + key + '"]')
  const source = id => page.locator('[data-blank-source="' + id + '"]').click()
  const focus = () => page.evaluate(() => document.activeElement.dataset.blank || document.activeElement.id)
  const start = (options = {}) => page.evaluate(opts => window.start(opts), options)
  async function finish(action = 'create') {
    if (action) await field(action).click()
    const result = await page.evaluate(async () => {
      const answer = await window.answer
      if (!answer?.file) return answer
      const { file } = answer
      return { ...answer, file: { same: file === window.chosen && file instanceof File, name: file.name,
        bytes: [...new Uint8Array(await file.arrayBuffer())] } }
    })
    assert.equal(await page.locator('#np-blank').count(), 0)
    assert.equal(await focus(), 'launch')
    return result
  }
  async function layout() {
    const issues = await page.locator('#np-blank').evaluate(dialog => {
      const issues = []
      const body = dialog.querySelector('.np-blank-body')
      for (const el of [dialog, ...dialog.querySelectorAll('form,header,footer,fieldset,div,label')]) {
        if (el.scrollWidth > el.clientWidth + 1) issues.push('horizontal overflow: ' + (el.className || el.tagName))
      }
      if (innerWidth >= 1024 && innerHeight >= 680 && body.scrollHeight > body.clientHeight + 1)
        issues.push('desktop scroll')
      for (const el of [dialog, ...dialog.querySelectorAll('button')]) {
        const rect = el.getBoundingClientRect()
        if (rect.left < 0 || rect.top < 0 || rect.right > innerWidth || rect.bottom > innerHeight || !rect.width)
          issues.push('outside: ' + (el.dataset.blank || el.id))
      }
      if (body.clientHeight < 96) issues.push('no space for fields')
      return issues
    })
    assert.deepEqual(issues, [], JSON.stringify(page.viewportSize()) + ' ' + issues.join(', '))
  }

  const defaults = { source: 'open', map: true, grid: 'square', width: 24, height: 16, language: 'ru' }
  await host('/desktop/index.html')
  await start()
  assert.ok(await page.getByRole('dialog', { name: 'Пустая кампания' }).evaluate(el => el.matches(':modal')))
  assert.equal(await field('source').count(), 3)
  assert.equal(await focus(), 'source')
  assert.equal(await page.evaluate(() => window.choose()), null)
  await layout()
  const ready = await finish()
  assert.deepEqual(ready, defaults)
  const open = await makeBlank(ready)
  assert.equal(open.campaign.templates.length, 4)
  assert.deepEqual(open.campaign.scene.map.pieces, [])

  await host('/desktop/maker.html')
  await start({ examples, current: true })
  assert.equal(await field('source').count(), 5)
  await layout()
  await page.keyboard.press('ArrowDown')
  assert.equal(await field('map').isChecked(), false)
  assert.equal(await field('grid').isVisible(), false)
  const empty = await finish()
  assert.deepEqual(empty, { ...defaults, source: 'empty', map: false })
  assert.equal((await makeBlank(empty)).campaign.scene.map, null)
  await start({ examples, current: true })
  await field('language').selectOption('en')
  await field('name').fill('  Перевал  ')
  await field('grid').selectOption('hex')
  await source('current')
  assert.equal(await field('grid').inputValue(), 'auto')
  await field('map').uncheck()
  await source('open')
  assert.equal(await field('grid').inputValue(), 'hex')
  assert.ok(await field('map').isChecked())
  await field('width').fill('128')
  await field('height').fill('96')
  await field('height').press('Enter')
  const custom = await finish(null)
  assert.deepEqual(custom, { ...defaults, name: 'Перевал', grid: 'hex', width: 128, height: 96, language: 'en' })
  const hex = await makeBlank(custom)
  assert.equal(hex.campaign.scene.map.grid, 'hex')
  assert.equal(hex.campaign.templates[0].label, 'Fighter')

  await start({ current: true })
  await source('current')
  await layout()
  assert.deepEqual(await finish(), { ...defaults, source: 'current', grid: 'auto' })
  await start({ current: true })
  await source('current')
  await field('grid').selectOption('square')
  await field('map').uncheck()
  const noMap = await finish()
  assert.equal(noMap.grid, 'auto')
  assert.equal((await makeBlank(noMap, { input: hex })).campaign.scene.map, null)
  await start()
  await source('file')
  assert.equal(await field('file').count(), 0)
  assert.equal(await field('create').textContent(), 'Выбрать файл…')
  assert.deepEqual(await finish(), { ...defaults, source: 'file', grid: 'auto' })

  await host('/web/index.html')
  const web = { web: true, examples, language: 'en' }
  await start(web)
  assert.equal(await field('source').count(), 4)
  assert.ok(await page.getByRole('radio', { name: 'Open rules' }).isChecked())
  await source('example')
  await field('example').selectOption('long')
  assert.equal(await page.locator('option:checked').first().textContent(), examples.at(-1).name)
  assert.equal(await page.locator('#np-blank img').count(), 0)
  await layout()
  await field('example').selectOption('tidegate')
  const sample = await finish()
  assert.deepEqual(sample, { ...defaults, source: 'example', key: 'tidegate', grid: 'auto', language: 'en' })
  const { campaign } = await makeBlank(sample)
  assert.deepEqual(campaign.entities, {})
  assert.ok(campaign.templates.length > 0)

  await start(web)
  await field('name').fill('Camp\u202eX')
  await field('create').click()
  assert.equal(await focus(), 'name')
  assert.match(await page.getByRole('alert').textContent(), /control characters/)
  await field('name').fill('  ')
  for (const [key, values] of [['width', ['1', '129', '2.5', '']], ['height', ['1', '97', '2.5', '']]]) {
    for (const value of values) {
      await field(key).fill(value)
      await field('create').click()
      assert.equal(await focus(), key)
      assert.equal(await field(key).getAttribute('aria-invalid'), 'true')
      assert.match(await page.getByRole('alert').textContent(), /whole number/)
      await layout()
    }
    await field(key).fill('2')
  }
  assert.deepEqual(await finish(), { ...defaults, language: 'en', width: 2, height: 2 })

  for (const name of ['camp.npprj', 'Данные.JSON', 'NP.npscript']) {
    await start(web)
    await source('file')
    assert.equal(await field('file').getAttribute('accept'), '.npprj,.json,.npscript')
    for (const files of [[], { name: 'bad.npprj.txt', mimeType: 'text/plain', buffer: Buffer.alloc(0) }]) {
      await field('file').setInputFiles(files)
      await field('create').click()
      assert.equal(await focus(), 'file')
      assert.match(await page.getByRole('alert').textContent(), /\.npscript/)
    }
    const bytes = [0, 255, 0, 50]
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), field('file').click()])
    await chooser.setFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) })
    await field('file').evaluate(el => { window.chosen = el.files[0] })
    await source('empty')
    await source('file')
    await field('width').fill('0')
    await field('map').uncheck()
    assert.deepEqual(await finish(), { ...defaults, source: 'file', grid: 'auto', language: 'en', map: false,
      file: { same: true, name, bytes } })
  }

  const sizes = process.argv.includes('--desktop') ? [[1366, 768], [1024, 680]]
    : [[1366, 768], [1024, 680], [720, 500], [568, 320], [390, 844], [320, 568], [280, 500]]
  for (const language of ['ru', 'en']) {
    await start({ ...web, language, current: true })
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height })
      for (const value of ['open', 'empty', 'current', 'example', 'file']) {
        await source(value)
        if (value === 'example') await field('example').selectOption('long')
        if (value === 'file') await field('file').setInputFiles({
          name: 'x'.repeat(220) + '.npprj', mimeType: 'application/octet-stream', buffer: Buffer.alloc(1),
        })
        await layout()
      }
    }
    assert.equal(await finish('cancel'), null)
  }
  await host('/bare')
  await start()
  await layout()
  assert.equal(await page.locator('.np-blank-toggle small').innerText(), '24 × 16')
  await field('height').fill('51')
  assert.equal(await page.locator('.np-blank-toggle small').innerText(), '24 × 51')
  await field('create').focus()
  await page.keyboard.press('Tab')
  assert.equal(await focus(), 'close')
  await page.keyboard.press('Shift+Tab')
  assert.equal(await focus(), 'create')
  await field('name').focus()
  await page.keyboard.press('Control+s')
  await page.keyboard.press('Escape')
  assert.equal(await finish(null), null)
  assert.deepEqual(await page.evaluate(() => window.leakedKeys), [])
  await start()
  assert.equal(await finish('close'), null)
  assert.deepEqual(errors, [])
  console.log('Blank dialog OK · Maker, Runner, Web · 5 sources · RU/EN · ' + sizes.length + ' sizes')
} finally {
  await browser.close()
}
