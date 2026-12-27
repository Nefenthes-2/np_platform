// Run against source or an extracted Web Runner (--web=dir). Set NP_SCREENSHOTS to keep the tested views.
import { strict as assert } from 'node:assert'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: { web: { type: 'string' } } })
const { serveRunner } = await import(values.web
  ? pathToFileURL(resolve(values.web, 'web/server.js'))
  : new URL('../web/server.js', import.meta.url))
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const shots = process.env.NP_SCREENSHOTS
if (shots) await mkdir(shots, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_PATH || undefined })
const service = await serveRunner({ port: 0 })
const errors = [], sent = []
const p = await browser.newPage({ viewport: { width: 1366, height: 768 }, locale: 'ru-RU' })
p.setDefaultTimeout(9500)
p.on('pageerror', e => { errors.push(e.message); console.error(e.message) })
p.on('response', r => { if (!r.ok() && r.status() >= 400) errors.push(r.status() + ' ' + new URL(r.url()).pathname) })
p.on('request', r => { if (r.url().endsWith('/api/dispatch')) sent.push(r.postDataJSON()) })
const at = s => p.locator(s).first()
const tool = id => at('[data-runner="' + id + '"]')
const shot = async (name, targets = []) => {
  if (!shots) return
  const rects = []
  for (const selector of targets) {
    const r = await box(selector)
    assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.width <= 1367 && r.y + r.height <= 769, selector)
    rects.push(r)
  }
  await p.screenshot({ path: join(shots, name + '.png') })
  if (rects.length) await writeFile(join(shots, name + '.json'), JSON.stringify(rects))
}
const box = async selector => {
  const b = await at(selector).boundingBox()
  assert.ok(b, selector)
  return b
}
async function drag(selector, dx, dy) {
  const b = await box(selector)
  const x = b.x + b.width / 2, y = b.y + b.height / 2
  await p.mouse.move(x, y)
  await p.mouse.down()
  await p.mouse.move(x + dx, y + dy, { steps: 8 })
  await p.mouse.up()
}
const visible = s => at(s).waitFor({ state: 'visible' })
const hidden = s => at(s).waitFor({ state: 'hidden' })
const close = name => at('[data-window-close="' + name + '"]').click()
const within = (value, expected) => assert.ok(Math.abs(value - expected) < 2, value + ' vs ' + expected)
async function longDescription() {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, locale: 'ru-RU' })
  page.on('pageerror', e => errors.push(e.message))
  const requests = []
  page.on('request', r => { if (r.url().endsWith('/api/dispatch')) requests.push(r.postDataJSON()) })
  page.setDefaultTimeout(7500)
  const find = selector => page.locator(selector).first()
  try {
    const source = JSON.parse(await readFile(new URL('../examples/outpost.json', import.meta.url), 'utf8'))
    const text = 'Выберите двух противников. '.repeat(43) + '\n' + 'важно'.repeat(122) + ' · конец'
    source.campaign.ui.actions.Залп.hint = text
    await page.goto(service.url)
    const chooser = page.waitForEvent('filechooser')
    await find('[data-operation=local]').tap()
    await (await chooser).setFiles({ name: 'Заслон.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(source)) })
    const info = find('[data-describe="Залп"]')
    await info.tap()
    const content = find('.rn-description-content')
    await find('.rn-description.rn-pinned').waitFor({ state: 'visible' })
    assert.ok((await content.textContent()).includes('· конец'))
    const [excess, overflow] = await content.evaluate(el => [el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth])
    assert.ok(excess > 0 && overflow < 2, JSON.stringify({excess, overflow}))
    const rect = await find('.rn-description').boundingBox()
    assert.ok(rect.x >= 0 && rect.x + rect.width <= 391 && rect.y >= 0 && rect.y + rect.height <= 845)
    await content.evaluate(el => { el.scrollTop = el.scrollHeight })
    await find('[data-window-close="description"]').tap()
    await page.setViewportSize({ width: 1024, height: 680 })
    await info.focus()
    await page.keyboard.press('Shift+Tab')
    await content.waitFor({ state: 'visible' })
    assert.ok((await content.textContent()).includes('· конец'))
    await page.keyboard.press('Escape')
    await content.waitFor({ state: 'hidden' })
    assert.equal(requests.length, 0)
    console.log('Long multi-line and unbroken description at 390px, touch, keyboard and Escape OK')
  } finally { await page.close() }
}
async function resize(width, height) {
  await p.setViewportSize({ width, height })
  // When the viewport grows, the previous narrow frame already fits.
  // Let ResizeObserver lay out the desktop rectangle before measuring it.
  await p.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
  await p.waitForFunction(() => [...document.querySelectorAll('.rn-window:not([hidden])')].every(node => {
    const rect = node.getBoundingClientRect()
    return rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1
  }))
}
try {
  await p.goto(service.url)
  await at('[data-story="outpost"]').click()
  await at('#scene-art').evaluate(image => image.decode())
  await p.mouse.move(2, 2)
  await shot('outpost', ['[data-story="outpost"]', '[data-operation="practice"]'])
  await at('[data-operation="practice"]').click()
  await visible('.rn-log')
  await visible('[data-action="Залп"]')
  const firstFeed = await box('.rn-log')
  const side = await box('.rn-side')
  const footer = await box('.rn-footer')
  assert.ok(side.y + side.height <= firstFeed.y + 1)
  await shot('opening', ['[data-runner="endTurn"]'])
  await tool('endTurn').click()
  const shortcut = '[data-action="Таран"]'
  await visible(shortcut)
  await at(shortcut).hover()
  await visible('.rn-description')
  assert.equal(await at(shortcut).getAttribute('title'), null)
  assert.match(await at('.rn-description').innerText(), /Таран[\s\S]*Лев[\s\S]*Оттолкните/)
  await shot('action', [shortcut, '.rn-description-content', '[data-describe="Таран"]'])
  await p.mouse.move(1,1)
  await hidden('.rn-description')
  await at('[data-describe="Таран"]').click()
  await visible('.rn-description.rn-pinned')
  const desc = await box('.rn-description')
  await drag('.rn-description .rn-window-handle', -175, -60)
  within((await box('.rn-description')).x, desc.x - 175)
  await shot('pinned', ['.rn-description .rn-window-handle', '[data-window-close="description"]'])
  await close('description')
  await at(shortcut).click({ button: 'right' })
  await visible('.rn-description.rn-pinned')
  await p.keyboard.press('Escape')
  await hidden('.rn-description')
  await p.waitForTimeout(280)
  await hidden('.rn-description')
  assert.equal(await p.locator('.rn-picker').count(), 0)
  assert.equal(sent.length, 1)
  const compact = await box('.rn-log')
  const last = await box('[data-offer="Копьё"]')
  assert.ok(last.y + last.height <= compact.y, 'log must clear all four offers')
  await drag('.rn-log .rn-window-handle', -370, -122)
  const free = await box('.rn-log')
  within(free.x, compact.x - 370)
  within(free.y, compact.y - 122)
  assert.ok((await box('.rn-side')).height > side.height + 80)
  within((await box('.rn-footer')).y, footer.y)
  await shot('move-log', ['.rn-log .rn-window-handle', '[data-runner="chat"]'])
  await tool('chat').click()
  await visible('.rn-chat')
  await visible('.rn-log')
  const draft = at('.rn-chat input')
  await draft.fill('Черновик, не отправлять')
  await p.keyboard.press('ArrowUp')
  await p.keyboard.press('t')
  assert.equal(sent.length, 1)
  const chat = await box('.rn-chat')
  await shot('open-chat', ['.rn-chat .rn-window-handle', '.rn-chat .rn-window-grip', '.rn-chat input'])
  await drag('.rn-chat .rn-window-handle', 150 - chat.x, -146)
  await drag('.rn-chat .rn-window-grip', 84, 36)
  const resized = await box('.rn-chat')
  within(resized.x, 150)
  within(resized.y, chat.y - 146)
  within(resized.width, chat.width + 84)
  within(resized.height, chat.height + 36)
  await close('chat')
  await p.keyboard.press('Control+Enter')
  assert.ok((await draft.inputValue()).includes('Черновик'))
  assert.deepEqual(await box('.rn-chat'), resized)
  await draft.fill('Лев, держи проход!')
  await draft.press('Enter')
  await visible('.rn-message')
  await p.mouse.move(1, 1)
  await shot('floating', ['.rn-chat .rn-window-handle', '.rn-log .rn-window-handle', '[data-runner="journal"]'])
  await tool('journal').click()
  await visible('.rn-journal')
  await visible('.rn-chat')
  assert.equal(await at('.rn-body').getAttribute('inert'), null)
  await drag('.rn-journal .rn-window-handle', -130, 102)
  await shot('both', ['.rn-journal .rn-expand', '[data-window-reset="journal"]', '[data-window-close="chat"]'])
  await p.keyboard.press('Escape')
  await hidden('.rn-journal')
  await visible('.rn-log')
  assert.deepEqual(await box('.rn-log'), free)
  await close('chat')
  await at('[data-window-reset="journal"]').click()
  assert.deepEqual(await box('.rn-log'), compact)
  await close('journal')
  await hidden('.rn-log')
  await tool('journal').click()
  await visible('.rn-journal')
  await tool('chat').click()
  for (const [w,h] of [[1024,680], [800,440], [390,844], [320,640], [1366,768]]) {
    await resize(w,h)
    for (const s of ['.rn-chat-head','.rn-journal-head']) {
      assert.ok(await at(s).evaluate(e => e.scrollWidth <= e.clientWidth + 1), s + ' outside ' + w)
    }
    await shot('windows-' + w)
  }
  assert.deepEqual(await box('.rn-chat'), resized)
  const handle = at('.rn-chat .rn-window-handle')
  await handle.focus()
  await p.keyboard.press('ArrowRight')
  within((await box('.rn-chat')).x, resized.x + 16)
  await p.keyboard.press('Shift+ArrowUp')
  within((await box('.rn-chat')).height, resized.height - 16)
  await p.keyboard.press('ArrowLeft')
  await p.keyboard.press('Shift+ArrowDown')
  assert.deepEqual(await box('.rn-chat'), resized)
  await p.reload()
  await visible('[data-action="Таран"]')
  await hidden('.rn-log')
  await tool('chat').click()
  await visible('.rn-chat')
  assert.deepEqual(await box('.rn-chat'), resized)
  await handle.dblclick()
  assert.notDeepEqual(await box('.rn-chat'), resized)
  assert.equal(sent.length, 1)
  await longDescription()
  assert.deepEqual(errors, [])
  console.log('Chat, log and description in Outpost, draft, resize, position, five viewports and no unintended commands OK')
} catch (error) {
  await shot('error')
  throw error
} finally {
  await p.close()
  await service.close()
  await browser.close()
}
