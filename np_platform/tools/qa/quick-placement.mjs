import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { serveRunner } from './web-target.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const service = await serveRunner({ port: 0 })
const errors = []
let browser, page
const at = (x, y) => page.locator('[data-cell="' + x + ',' + y + '"]')
const tool = id => page.locator('[data-world="' + id + '"]').first()
const capture = async name => {
  if (process.env.NP_SCREENSHOTS) await page.screenshot({ path: process.env.NP_SCREENSHOTS + '/quick-' + name + '.png' })
}
async function create(x, y, source) {
  await at(x, y).click({ button: 'right' })
  const add = page.locator('[data-context-add]')
  await add.waitFor()
  assert.equal(await page.locator('.rn-dialog.rn-mark').count(), 0)
  if (source) await add.click()
  else await add.hover()
  await page.locator('[data-context-source="template:fighter"]').waitFor()
  assert.equal(await page.locator('[data-context-source]').first().getAttribute('data-context-source'), '')
  const choice = page.locator('[data-context-source="' + source + '"]')
  await capture(source ? 'fighter' : 'empty')
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/api/exchange') && r.request().postDataJSON().op === 'workshop.apply'),
    choice.click(),
  ])
  const { result, status } = await response.json()
  assert.equal(result.ok, true)
  const entity = status.view.entities[result.id]
  assert.deepEqual(entity.position, { x, y })
  await at(x, y).locator('.rn-portrait').waitFor()
  return entity
}

try {
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true,
    args: ['--disable-background-networking', '--disable-sync', '--disable-extensions',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
  page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  page.setDefaultTimeout(7500)
  page.on('pageerror', e => errors.push(e.message))
  page.on('response', r => { if (r.status() >= 400) errors.push([r.status(), new URL(r.url()).pathname]) })
  await page.goto(service.url)
  await page.locator('[data-operation=blank]').click()
  await page.locator('[data-blank-source=open]').click()
  await page.locator('[data-blank=map]').check()
  await page.locator('[data-blank=create]').click()
  await tool('add').waitFor()
  await page.waitForFunction(() => Array.from(document.querySelectorAll('.rn-menu .rn-caption'))
    .every(label => !label.offsetWidth || label.scrollWidth <= label.clientWidth + 1))
  await capture('initial')
  const first = await create(10, 7, '')
  assert.equal(first.label, 'empty_0')
  const second = await create(9, 8, 'template:fighter')
  assert.equal(second.type, 'Character')
  await page.locator('.rn-hero[data-actor="' + second.id + '"]').waitFor()
  await at(8, 8).focus()
  await page.keyboard.press('Shift+F10')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowRight')
  await page.locator('.rn-create-menu').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('[data-context-mark]').click()
  await page.locator('.rn-dialog textarea').waitFor()
  await page.keyboard.press('Escape')
  await tool('draw').click()
  await page.locator('[data-world=drawing][data-id=arrow]').click()
  await page.locator('.rn-scroll[data-ink-tool=arrow]').waitFor()
  await tool('pointer').click()
  await page.locator('.rn-scroll[data-ink-tool=arrow]').waitFor({ state: 'detached' })
  await capture('result')
  assert.deepEqual(errors, [])
  console.log('Runner Web · placed a blank piece and a fighter, navigated to mark, drawing and cursor')
} catch (error) {
  if (page) {
    await capture('error')
    console.error(errors, await page.locator('.rn-toast,.rn-ws-message,.rn-target-menu').allTextContents())
  }
  throw error
} finally {
  await browser?.close()
  await service.close()
}
