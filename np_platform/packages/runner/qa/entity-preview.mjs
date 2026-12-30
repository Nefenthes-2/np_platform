// Render real GM and TLS projections through the same desktop protocol.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { page as resource } from '../../../desktop/protocol.js'
import { example } from '../../../desktop/examples.js'
import { createSession } from '../../engine/index.js'
import { buildProject } from '../../project/index.js'
import { createRunnerService } from '../index.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const origin = 'https://runner.invalid'
const html = '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/desktop/theme.css">' +
  '<link rel="stylesheet" href="/packages/runner/style.css"><header></header><main><section id="runner"></section></main>'
const errors = []
async function serve(route) {
  const { pathname, origin: from } = new URL(route.request().url())
  if (from !== origin || pathname === '/favicon.ico') return route.abort()
  if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: html })
  const response = await resource({ url: 'np://desktop' + pathname, method: 'GET' })
  if (!response.ok) { errors.push(pathname); return route.abort() }
  const bytes = Buffer.from(await response.arrayBuffer())
  return route.fulfill({ contentType: response.headers.get('content-type'), body: bytes })
}

const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true })
const picture = (name, bytes) => ({ name, mime: 'image/png', data: bytes.toString('base64') })
const publicText = 'Быстрая лучница. Следит за запасом стрел.'
const secretText = 'Скрытый пароль · <img src=x>'
const card = '.rn-peek:not([hidden])'
const square = xy => '[data-cell="' + xy + '"]'

async function exercise(kind) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  page.on('pageerror', e => errors.push(e.message))
  page.setDefaultTimeout(5000)
  const host = createRunnerService(), guest = createRunnerService()
  const source = await example(kind, picture)
  const cards = source.campaign.ui.entities
  const gm = kind === 'workshop'
  if (gm) cards['а'].description = publicText
  else {
    Object.assign(cards.ira, { team: 'Стража', description: publicText })
    Object.assign(cards.lev, { label: 'Ночной дозорный', team: 'Стража', description: secretText,
      visibility: kind === 'arena' ? 'private' : 'protected' })
  }
  const build = buildProject(source)
  const session = createSession(build, { seed: 1 })
  const actor = gm ? host : guest
  const state = () => actor.status()
  const push = () => page.evaluate(s => window.publish(s), state())
  async function assign(player) {
    const result = await host.dispatch({ kind: 'assign', actor: 'ira', player })
    assert.ok(result.ok)
    for (let i = 0; i < 250 && state().view.revision !== result.view.revision; i++) await wait(10)
    assert.equal(state().view.revision, result.view.revision)
  }
  async function shot(key) {
    if (process.env.NP_SCREENSHOTS) await page.screenshot({path:join(process.env.NP_SCREENSHOTS,key+'.png')})
  }
  async function inspect(selector, description) {
    await page.locator(selector).hover()
    await page.locator(card + ' .rn-bio').filter({ hasText: description }).waitFor()
    assert.equal(await page.locator(card+' .rn-bio').textContent(), description)
    assert.equal(await page.locator('#np-hint').count(), 0)
    assert.ok(await page.locator(card).evaluate(el => {
      const r = el.getBoundingClientRect()
      return r.left >= 0 && r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth
    }))
  }
  try {
    host.open(session, build)
    if (!gm) {
      const password = randomUUID()
      const { endpoint } = await host.host({ host: '127.0.0.1', port: 0, password })
      const seat = await guest.join({ ...endpoint, name: 'Лея', password })
      await assign(seat.me)
    }
    await page.route('**/*', serve)
    await page.exposeFunction('checkCommand', command => actor.check(command))
    await page.exposeFunction('sendCommand', command => actor.dispatch(command))
    await page.goto(origin)
    await page.evaluate(async s => {
      const { installHints } = await import('/desktop/hints.js')
      const { mountRunner } = await import('/packages/runner/view.js')
      installHints()
      document.documentElement.dataset.npTheme = 'night'
      window.runner = mountRunner(document.getElementById('runner'), {
        status: async () => s, check: window.checkCommand, dispatch: window.sendCommand,
      })
      window.publish = next => runner.update(next)
    }, state())
    if (gm) {
      await inspect('.rn-object[data-object-id="а"]', publicText)
      await page.locator(card+' button').click()
      await page.locator('.rn-dialog .rn-bio').waitFor()
      assert.equal(await page.locator('.rn-dialog .rn-bio').textContent(), publicText)
    } else if (kind === 'crossing') {
      await inspect(square('1,2'), publicText)
      await inspect(square('1,3'), secretText)
      await shot('ally')
      assert.equal(await page.locator('.rn-bio img').count(), 0)
      await assign(null)
      await push()
      await page.locator(card).waitFor({ state: 'detached' })
      assert.doesNotMatch(await page.locator('body').innerHTML(), /Скрытый пароль|Ночной дозорный/)
      await page.locator(square('1,3')).click()
      assert.equal(await page.locator('.rn-dialog').count(), 0)
    } else {
      const view = state().view
      const hidden = Object.values(view.entities).find(e => e.anonymous)
      assert.ok(hidden)
      assert.doesNotMatch(JSON.stringify(state()), /Скрытый пароль|Ночной дозорный/)
      assert.equal(await page.locator('[title]').count(), 0)
      await inspect(square('4,7'), publicText)
      await shot('piece')
      assert.equal(await page.locator(card+' meter').count(), 2)
      const position = await page.locator(card).boundingBox()
      const dock = await page.locator('[data-action="Выстрел"]').boundingBox()
      assert.ok(position.y + position.height < dock.y)
      await inspect('.rn-hero[data-actor=ira]', publicText)
      await page.locator(square('10,7')).hover()
      await wait(570)
      assert.equal(await page.locator(card).count(), 0)
      await page.locator(square('10,7')).click({button:'right'})
      assert.equal(await page.locator('.rn-target-menu').getByText('Открыть лист').count(), 0)
      await page.locator('[data-context-action="Выстрел"]:enabled').click()
      await page.locator('[data-runner="confirm"]:enabled').waitFor({state:'attached'})
      assert.match(await page.locator('[data-target="' + hidden.id + '"]').innerText(),/Неизвестная фигура/)
      await page.keyboard.press('Escape')
      await page.locator('[data-action="Выстрел"]').click()
      await page.locator(square('10,7')).click()
      await page.locator('[data-runner="confirm"]:enabled').waitFor({state:'attached'})
      await page.locator('[data-runner="confirm"]').click()
      for (let i = 0; i < 100 && state().view.revision === view.revision; i++) await wait(10)
      assert.equal(state().view.revision, view.revision + 1)
      await push()
      await page.setViewportSize({width:1024,height:680})
      await inspect(square('4,7'), publicText)
      await shot('piece-small')
      assert.doesNotMatch(await page.locator('body').innerHTML(), /Скрытый пароль|Ночной дозорный/)
    }
    await page.evaluate(() => window.runner.destroy())
    console.log(kind, 'OK')
  } finally {
    await page.close()
    await guest.close()
    await host.close()
  }
}

try {
  for (const kind of ['crossing','arena','workshop']) await exercise(kind)
  assert.deepEqual(errors, [])
} finally {
  if (errors.length) console.error(errors)
  await browser.close()
}
