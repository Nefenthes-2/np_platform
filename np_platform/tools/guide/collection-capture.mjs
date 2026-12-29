// Optional replacement pictures. Render the checked-out UI in a fresh profile,
// with file dialogs pointed at the workshop project supplied by the author.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, extname, resolve } from 'node:path'
import { arrows } from './geometry.mjs'
import { collectLan } from './collection-lan.mjs'
import { collectMaker } from './collection-maker.mjs'

const [workshop, output] = process.argv.slice(2)
assert.ok(workshop && output, 'node tools/guide/collection-capture.mjs NP-QA.html <кадры.json>')
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const { version } = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8'))
const w = 1366, h = 768, frames = {}, errors = []
const origin = 'https://guide.invalid'
const portrait = (name, bytes) => ({ name, mime: 'image/png', data: bytes.toString('base64') })
const mime = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.html': 'text/html' }
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true,
  args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions'] })
try {
  const page = await browser.newPage({ viewport: { width: w, height: h }, serviceWorkers: 'block', locale: 'ru-RU' })
  page.setDefaultTimeout(7500)
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', async route => {
    const { pathname, origin: from } = new URL(route.request().url())
    if (from !== origin) return route.abort()
    if (pathname === '/') return route.fulfill({ contentType: 'text/html',
      body: '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/packages/runner/style.css">' +
        '<style>html,body,main{height:100%;margin:0}</style><main></main>' })
    if (!/^\/(?:packages\/(?:[\w-]+\/)+|desktop\/|examples\/art\/)[\w-]+\.(?:js|css|html|png|jpg|svg)$/.test(pathname))
      return route.abort()
    const body = await readFile(new URL('../..' + pathname, import.meta.url))
    return route.fulfill({ body, contentType: mime[extname(pathname)] })
  })

  async function picture(id, caption, ...selectors) {
    await page.evaluate(async () => {
      await document.fonts.ready
      await Promise.all([...document.images].filter(img => img.offsetWidth && img.src).map(img => img.decode()))
    })
    assert.ok(!Object.hasOwn(frames, id))
    assert.ok(!/[a-z]:[\\/]users[\\/]/i.test(await page.locator('body').innerText()))
    const rects = []
    for (const selector of selectors) {
      const target = page.locator(selector).first()
      await target.waitFor()
      const { x, y, width, height } = await target.boundingBox()
      assert.ok(x >= 0 && y >= 0 && width > 0 && height > 0 && x + width <= w + 1 && y + height <= h + 1,
        id + ' · ' + selector + ' · ' + [x, y, width, height])
      rects.push([x, y, width, height])
    }
    const jpeg = await page.screenshot({ type: 'jpeg', quality: 90, animations: 'disabled' })
    frames[id] = { version, w, h, ann: arrows(w, h, rects), caption, url: 'data:image/jpeg;base64,' + jpeg.toString('base64') }
  }
  await collectLan({ page, picture, portrait, origin })
  await collectMaker({ page, picture, portrait, origin, workshop })
  assert.deepEqual(errors, [])
  await mkdir(dirname(resolve(output)), { recursive: true })
  await writeFile(output, JSON.stringify(frames), { flag: 'wx' })
  console.log('Кадры для уроков ·', Object.keys(frames).length)
} finally {
  await browser.close()
}
