// Run against the complete offline collection built from the released guides.
// No intake folders, credentials, personal profile or local HTTP server.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { setTimeout as delay } from 'node:timers/promises'
import { mkdir, readFile, readdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { decodeProject, buildProject } from '../../packages/project/index.js'
import { makerResults, makerResult } from './maker-results.mjs'
import { portalFile, roadFile } from './portal-file.mjs'
import { modifierFile } from './modifier-file.mjs'
import { gridSample } from '../../desktop/calibration-sample.js'
import { tableSamples } from '../../desktop/table-samples.js'
import { readGuide } from './legacy.mjs'

assert.ok(process.argv[2], 'node tools/guide/collection-check.mjs guides/index.html')
const path = resolve(process.argv[2])
const root = dirname(path)
const url = pathToFileURL(path).href
const shots = process.env.NP_SCREENSHOTS
if (shots) await mkdir(shots, { recursive: true })
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true,
  args: ['--disable-background-networking', '--disable-component-update', '--disable-extensions', '--disable-sync'] })
try {
  const page = await browser.newPage({ offline: true, serviceWorkers: 'block', acceptDownloads: true,
    viewport: { width: 1366, height: 768 } })
  page.setDefaultTimeout(7500)
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('request', request => {
    if (!request.url().startsWith(pathToFileURL(root).href + '/') && !request.url().startsWith('blob:'))
      errors.push('Request outside guides')
  })
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text().slice(0, 100)) })
  const at = sel => page.locator(sel).first()
  const click = sel => at(sel).click()
  const press = key => page.keyboard.press(key)
  const arrived = async id => {
    await page.waitForURL('**#' + id)
    await page.waitForFunction(key => !document.querySelector('#reader').hidden &&
      document.querySelector('#list').value === key, id)
  }
  const visit = async id => {
    await page.goto(url + '#' + id)
    await page.waitForFunction(id => {
      if (['notes', 'files', 'checks'].includes(id) || id.startsWith('check/'))
        return !document.querySelector('#appendix').hidden && document.querySelector('#appendix h1')
      if (id === 'home' || id.startsWith('group/') || id === 'buttons')
        return !document.querySelector('#library').hidden && document.querySelector('#cards a')
      return !document.querySelector('#reader').hidden && document.querySelector('#list').value === id
    }, id)
  }
  async function shot(key) {
    if (!shots) return
    await page.evaluate(async () => {
      await document.fonts.ready
      await Promise.all([...document.images].filter(el => el.offsetWidth).map(el => el.decode()))
    })
    await page.screenshot({ path: join(shots, key + '.png') })
  }
  async function download(selector) {
    await at(selector).scrollIntoViewIfNeeded()
    try {
      const [file] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), click(selector)])
      return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) }
    } catch (error) {
      throw new Error('Download failed for ' + selector, { cause: error })
    }
  }

  await visit('home')
  const inventory = await page.evaluate(() => {
    const book = JSON.parse(document.querySelector('#data').textContent)
    const lessons = book.chapters.filter(c => !c.buttons)
    const rows = book.chapters.flatMap(c => c.steps)
    const ids = new Set(rows.map(r => r.id))
    const links = [...Object.values(book.aliases), ...book.checks.flatMap(c => c.links),
      ...book.chapters.map(c => c.related).filter(Boolean), ...rows.map(r => r.jump?.[0]).filter(Boolean)]
    return { lessons: lessons.length, rows: lessons.flatMap(c => c.steps).length, ids: ids.size,
      total: rows.length, missing: rows.filter(r => !r.image).map(r => r.id),
      pictures: [...new Set(rows.flatMap(r => [r.image, r.archive?.image]).filter(Boolean))].sort(),
      lessonVersions: Object.fromEntries(rows.filter(r => r.files).map(r => [r.id, r.version])),
      files: Object.values(book.files).sort(), checks: book.checks.length,
      broken: links.filter(id => !ids.has(id)), buttons: book.chapters.some(c => c.buttons),
      comparisons: rows.filter(r => r.archive).length, updates: rows.filter(r => r.photoVersion).length }
  })
  assert.deepEqual(inventory.missing, [])
  assert.deepEqual(inventory.broken, [])
  assert.equal(inventory.total, inventory.ids)
  assert.ok(inventory.lessons >= 106 && inventory.rows >= 776)
  assert.equal(inventory.checks, 112)
  assert.deepEqual((await readdir(join(root, 'images'))).sort(), inventory.pictures)
  assert.deepEqual((await readdir(root)).sort(), ['images', 'index.html'])
  const extra = process.argv[3] && !process.argv[3].startsWith('--')
  const workshop = extra && await readGuide(process.argv[3])
  const samples = Object.values(tableSamples()).filter(file => inventory.files.includes(file.name))
  const project = modifierFile()
  if (inventory.files.includes(project.name)) samples.push(project)
  const grid = gridSample()
  if (inventory.files.includes(grid.name)) samples.push(grid)
  if (inventory.files.includes('hidden-road.npprj')) samples.push(await roadFile())
  if (inventory.files.includes('two-doors.npprj')) samples.push(await portalFile())
  for (const { id, name, step } of makerResults) {
    if (inventory.files.includes(name)) samples.push(await makerResult(id, inventory.lessonVersions[step]))
  }
  const expectedFiles = [...(workshop?.files.values() ?? []), ...samples]
  if (workshop) assert.deepEqual(expectedFiles.map(f => f.name).sort(), inventory.files)
  const { files, pictures, lessonVersions, ...info } = inventory
  console.log({ ...info, files: files.length, images: pictures.length })

  assert.equal(await page.locator('#cards a.feature').count(), 3)
  await shot('index')
  await page.getByRole('button', { name: 'Автор', exact: true }).click()
  await at('[href="#lesson/ability/1"]').waitFor()
  assert.equal(await page.locator('#cards [href="#lesson/bridge/1"]').count(), 0)
  await page.getByRole('button', { name: 'Все роли', exact: true }).click()
  await at('#cards .feature').waitFor()
  await press('/')
  assert.equal(await page.evaluate(() => document.activeElement.id), 'query')
  await at('#query').fill('09-room')
  await at('#cards [href="#09-room"]').waitFor()
  await press('Enter')
  await arrived('09-room')
  assert.match(await at('#title').innerText(), /Выберите нового ведущего/)
  await shot('09-room')
  const before = await at('#list').inputValue()
  await press('ArrowRight')
  await arrived('10-pass')
  await press('ArrowLeft')
  await arrived(before)
  await click('#edge summary')
  assert.ok(await at('#edge-text').isVisible())
  await click('#picture .target circle')
  await at('#zoom[open] #stage.zoom').waitFor()
  await click('#zoom [data-show]')
  assert.ok(!await at('#enlarge svg').isVisible())
  await press('0')
  await at('#stage:not(.zoom)').waitFor()
  await press('=')
  await at('#stage.zoom').waitFor()
  await press('Escape')
  await at('#zoom').waitFor({ state: 'hidden' })
  assert.ok(!await at('#picture svg').isVisible())
  await click('#tools [data-show]')
  await click('#expand')
  await at('#zoom[open]').waitFor()
  await click('#close')
  await click('[data-score=bug]')
  await at('#memo').fill('Проверка заметок · <b>текст</b>')
  await press('ArrowLeft')
  assert.equal(await at('#list').inputValue(), before)
  await page.reload()
  assert.match(await at('#memo').inputValue(), /Проверка заметок/)
  const note = await download('#quick-save')
  assert.match(note.name, /-notes\.md$/)
  assert.match(note.bytes.toString(), /Есть проблема[\s\S]+Ожидалось[\s\S]+Проверка заметок/)
  await visit('notes')
  const json = await download('#appendix button:text-is("Сохранить JSON")')
  assert.equal(JSON.parse(json.bytes).entries['09-room'].status, 'bug')
  assert.equal(await page.locator('.search-list b b').count(), 0)
  const upload = async model => at('#import').setInputFiles({
    name: 'notes.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(model)),
  })
  await upload({ format: 'np-manual/1', entries: { 'bridge/1': { status: 'pass', text: 'Мост' } } })
  await at('.search-list [href="#lesson/bridge/1"]').waitFor()
  await upload({ format: 'np.qa.42b.guide.v1', entries: { 'observatory-night/1': { state: 'fail', note: 'Мира' } } })
  await at('.search-list [href="#lesson/observatory-night/1"]').waitFor()
  if (inventory.buttons) {
    await upload({ format: 'np.qa.42b.list.v1', entries: { 'mk-001': { state: 'block', note: 'Правила' } } })
    await at('.search-list [href="#button/mk-001"]').waitFor()
  }
  await upload({ format: 'np-manual/1', entries: { 'bridge/2': { status: '???' } } })
  await at('#appendix [role=status]:has-text("Проверьте")').waitFor()
  assert.equal(await page.locator('#appendix .search-list .lesson').count(), inventory.buttons ? 4 : 3)
  await shot('notes')

  await visit('home')
  await page.getByLabel('Отметка к шагу').selectOption('bug')
  await page.waitForFunction(() => document.querySelectorAll('#cards .search-list .lesson').length === 2)
  await click('#cards a[href="#09-room"]')
  await arrived('09-room')
  await click('#links a[href="#home?score=bug"]')
  await page.waitForFunction(() => document.querySelectorAll('#cards .search-list .lesson').length === 2)
  await page.getByLabel('Отметка к шагу').selectOption('')
  await at('#cards .feature').waitFor()
  await at('#query').fill('жжжжжжж')
  await at('#cards .empty').waitFor()
  await at('#query').fill('M01')
  await click('#cards a[href="#check/M01"]')
  await click('#appendix [href="#lesson/travel-one/1"]')
  await at('#links a[href="#check/M01"]').waitFor()
  await visit('lesson/observatory-variant/19')
  if (inventory.updates) {
    await shot('observatory')
    const pic = await at('#picture img').getAttribute('src')
    await click('#compare')
    assert.notEqual(await at('#picture img').getAttribute('src'), pic)
    assert.match(await at('#difference').innerText(), /Изначальная/)
    await click('#compare')
    assert.equal(await at('#picture img').getAttribute('src'), pic)
  }
  await visit('travel/through')
  await click('#links a[href="#through"]')
  await arrived('through')
  await visit('lesson/sound-every/6')
  await at('#extras pre').waitFor()
  await click('#links [href="#lesson/sound-every/19"]')
  await arrived('lesson/sound-every/19')
  await visit('files')
  // Pace the real link clicks like individual saves, avoiding a rapid
  // automated burst of downloads from one offline page in Chromium.
  let previous = -Infinity
  for (const filename of inventory.files) {
    const interval = performance.now() - previous
    if (interval < 190) await delay(190 - interval)
    previous = performance.now()
    const file = await download('#appendix [download="' + filename + '"]')
    assert.equal(file.name, filename)
    const expected = expectedFiles.find(f => f.name === filename)
    if (expected) assert.deepEqual(file.bytes, expected.bytes)
    if (filename.endsWith('.npprj')) assert.ok(buildProject(decodeProject(file.bytes)).id)
  }
  assert.equal(await page.locator('#appendix audio').count(), 3)
  if (inventory.buttons) {
    await visit('buttons')
    await at('#query').fill('mk-001')
    await click('#cards [href="#button/mk-001"]')
    await at('#memo').waitFor()
    assert.equal(await at('#memo').inputValue(), 'Правила')
    await shot('archive')
  }
  console.log('Navigation, search, archive, downloads, notes and zoom OK')

  const sizes = [[1366, 768], [1024, 680]]
  if (!process.argv.includes('--desktop')) sizes.push([390, 844], [320, 640])
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height })
    for (const id of ['home', 'group/observatory', 'files', 'checks', 'notes', '09-room']) {
      await visit(id)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), id + ' · ' + width)
      if ((width === 390 || width === 1024) && ['home', '09-room'].includes(id)) await shot(id + '-' + width)
    }
    await click('#pins button')
    await at('#zoom[open] #stage.zoom').waitFor()
    await click('#scale')
    assert.ok(await at('#enlarge').evaluate(e => e.clientWidth <= innerWidth && e.clientHeight <= innerHeight))
    await press('Escape')
    const stats = await page.evaluate(async full => {
      // Exercise exactly the reader used by the router. Changing the browser
      // hash thousands of times would hit navigation throttles.
      const decoded = new Set(), failures = []
      let visits = 0, arrows = 0
      function bad(id, reason) {
        if (failures.length < 12) failures.push(id + ' · ' + reason)
      }
      for (const row of index.values()) {
        if (!row.chapter) continue
        const { item } = row
        for (const old of item.archive ? [false, true] : [false]) {
          renderStep(row, old)
          const view = current.item
          const img = document.querySelector('#picture img')
          if (full && !decoded.has(view.image)) {
            await img.decode()
            if (img.naturalWidth !== view.w || img.naturalHeight !== view.h) bad(item.id, 'image dimensions')
            decoded.add(view.image)
          }
          if (document.documentElement.scrollWidth > innerWidth + 1) bad(item.id, 'overflow')
          if (img.getBoundingClientRect().bottom > innerHeight + 1) bad(item.id, 'below fold')
          if (document.querySelector('#list').value !== item.id || !document.querySelector('#expect').textContent ||
              document.querySelectorAll('#actions li').length !== view.actions.length) bad(item.id, 'missing content')
          const marks = [...document.querySelectorAll('#picture svg .target')]
          if (marks.length !== view.marks.length) bad(item.id, 'missing marker')
          if (full) {
            for (const mark of marks) {
              const { x, y, width, height } = mark.getBBox()
              if (x < -.01 || y < -.01 || x + width > view.w + .01 || y + height > view.h + .01)
                bad(item.id, 'marker out of bounds')
            }
          }
          if (!old) arrows += marks.length
          if (++visits % 50 === 0) await new Promise(resolve => requestAnimationFrame(resolve))
        }
      }
      return { visits, arrows, decoded: decoded.size, failures }
    }, width === 1366)
    console.log(width + ' × ' + height, stats)
    assert.equal(stats.visits, inventory.total + inventory.comparisons)
    if (width === 1366) assert.equal(stats.decoded, pictures.length)
    assert.deepEqual(stats.failures, [])
  }
  assert.deepEqual(errors, [])
  console.log('Offline collection OK')
} finally {
  await browser.close()
}
