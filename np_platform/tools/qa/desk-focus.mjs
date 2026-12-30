// Two real clients. Exercise focus when an incoming message changes the menu
// underneath a dialog. Never capture the invitation or echo the local link.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { serveRunner } from './web-target.mjs'
import { roomPort } from '../../test/web-client.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const service = await serveRunner({ port: 0 })
const errors = []
const control = id => '[data-runner="' + id + '"]'
const wait = (page, method) => page.waitForResponse(r => r.url() === service.url + 'api/' + method && r.ok())
let browser, dispatches = 0

try {
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true })
  const ctx = await browser.newContext({ viewport: { width: 1024, height: 680 }, locale: 'ru-RU', serviceWorkers: 'block' })
  ctx.setDefaultTimeout(9500)
  ctx.on('page', p => {
    p.on('pageerror', e => errors.push(e.message))
    p.on('request', r => { if (r.url().endsWith('/api/dispatch')) dispatches++ })
  })
  const host = await ctx.newPage()
  const at = sel => host.locator(sel).first()
  const click = key => at(control(key)).click()
  const key = button => host.keyboard.press(button)
  const focus = async sel => assert.ok(await at(sel).evaluate(el => el === document.activeElement),
    'Expected ' + sel + ', focused ' + await host.evaluate(() => document.activeElement.tagName + '.' + document.activeElement.className))
  await host.goto(service.url)
  await at('[data-story=outpost]').click()
  await Promise.all([wait(host, 'example'), at('[data-operation=play]').click()])
  const password = randomUUID()
  await click('room')
  await at('.rn-overlay input[name=port]').fill(String(await roomPort()))
  await at('.rn-overlay input[name=password]').fill(password)
  await click('host')
  const [guest] = await Promise.all([ctx.waitForEvent('page'), click('invite')])
  await guest.locator('.rn-overlay input[name=name]').fill('Марта')
  await guest.locator('.rn-overlay input[name=password]').fill(password)
  await Promise.all([wait(guest, 'join'), guest.locator(control('join')).click()])
  await host.bringToFront()
  await key('Escape')
  await at('.rn-overlay').waitFor({ state: 'hidden' })
  await click('objects')
  const input = '.rn-catalog input'
  await at(input).waitFor()
  await focus(input)
  await host.keyboard.type('tKa1')
  await key('ArrowRight')
  assert.equal(await at(input).inputValue(), 'tKa1')
  assert.equal(dispatches, 0)
  await key('Shift+Tab')
  await focus('.rn-dialog-title button')
  await key('Shift+Tab')
  await focus(input)
  await key('Tab')
  await focus('.rn-dialog-title button')
  await key('Tab')
  await focus(input)
  await guest.bringToFront()
  await guest.locator(control('chat')).click()
  await guest.locator('.rn-chat input').fill('Можно начинать?')
  await guest.locator(control('send')).click()
  await host.bringToFront()
  await host.waitForFunction(() => document.querySelector('.rn-menu [data-runner=chat]').textContent.includes('1'))
  assert.equal(await at(input).inputValue(), 'tKa1')
  await focus(input)
  // Browser focus after bringing a tab forward can select the search text.
  await key('End')
  await key('Escape')
  await at('.rn-overlay').waitFor({ state: 'hidden' })
  await focus(control('objects'))
  await key('Enter')
  await focus(input)
  await key('Escape')
  await focus(control('objects'))
  await key('Control+Enter')
  await focus('.rn-chat input')
  await host.keyboard.type('t123')
  await key('F1')
  assert.equal(await at('.rn-chat input').inputValue(), 't123')
  assert.equal(await at('.rn-overlay').isVisible(), false)
  await key('Escape')
  await focus(control('chat'))
  assert.equal(dispatches, 0)
  assert.deepEqual(errors, [])
  console.log('Keyboard focus and drafts survive an incoming chat message. No gameplay dispatches.')
} finally {
  await browser?.close()
  await service.close()
}
