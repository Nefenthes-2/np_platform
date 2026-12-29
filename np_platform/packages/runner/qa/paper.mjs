// Real pointer events over a TLS participant. Browser modules are served
// from this checkout in memory. No live profile, external URL or fixed port.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { createSession } from '../../engine/index.js'
import { createRunnerService } from '../index.js'
import { gameBuild } from './fixture.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const origin = 'https://paper.invalid'
const html = '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/desktop/theme.css">' +
  '<link rel="stylesheet" href="/packages/runner/style.css"><link rel="stylesheet" href="/packages/runner/ui/paper.css">' +
  '<style>html,body,main{display:block;height:100%;margin:0}</style><main></main>'
const errors = [], actions = []
const owner = createRunnerService(), other = createRunnerService()
let page, watching = false
const player = createRunnerService({ onChange(s) {
  if (watching) void page.evaluate(s => window.update(s), s).catch(e => { if (watching) errors.push(e.message) })
} })
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true,
  args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions',
    '--host-resolver-rules=MAP * ~NOTFOUND'] })

const by = id => page.locator('[data-paper="' + id + '"]')
const tab = key => page.locator('[data-paper-page="' + key + '"]')
const ready = () => page.locator('canvas[data-paper=canvas][data-ready=true][aria-busy=false]').waitFor()
const click = id => by(id).click()
const shot = name => process.env.NP_SCREENSHOTS && page.screenshot({ path: join(process.env.NP_SCREENSHOTS, 'paper-' + name + '.png') })
const scope = (table, sheet = 'common', members = []) =>
  ({ kind: 'paper', paperId: table.status().paper.id, page: sheet, members })
async function read(table, sheet, members) {
  const result = await table.check(scope(table, sheet, members))
  assert.equal(result.ok, true, result.message)
  return result.sheet.lines
}
async function count(n) {
  await page.waitForFunction(n => document.querySelector('[data-paper=count]')?.textContent.endsWith('· ' + n), n)
  await ready()
}

async function open() {
  const launch = page.locator('[data-runner=paper]')
  if (await launch.count()) await launch.click()
  else await page.evaluate(() => window.paper.open())
  await ready()
}

async function prepare(language) {
  watching = false
  await page.goto(origin)
  await page.evaluate(async ({ status, language }) => {
    const { setLanguage } = await import('/packages/runner/locale.js')
    setLanguage(language)
    const { mountRunner } = await import('/packages/runner/view.js')
    const { paperWindow } = await import('/packages/runner/ui/paper.js')
    const api = { status: async () => status, dispatch: window.send, check: window.ask }
    const runner = mountRunner(document.querySelector('main'), api)
    runner.update(status)
    if (!document.querySelector('[data-runner=paper]'))
      window.paper = paperWindow({ screen: document.querySelector('.np-runner'), api, status: () => status })
    window.update = next => {
      status = next
      runner.update(next)
      window.paper?.update(next)
    }
  }, { status: player.status(), language })
  watching = true
  assert.equal(await by('window').count(), 0)
  await open()
}
async function point(x, y) {
  const rect = await by('canvas').boundingBox()
  return [rect.x + rect.width * x, rect.y + rect.height * y]
}
async function draw() {
  await page.mouse.move(...await point(.15, .55))
  await page.mouse.down()
  await page.mouse.move(...await point(.4, .25), { steps: 14 })
  await page.mouse.move(...await point(.7, .66), { steps: 18 })
  await page.mouse.up()
}

try {
  const build = gameBuild()
  const password = 'Листочек в тумане'
  owner.open(createSession(build), build)
  const { endpoint } = await owner.host({ host: '127.0.0.1', port: 0, name: 'Маяк', password })
  await other.join({ ...endpoint, name: 'Собеседник <Лев> & Ира', password })
  await player.join({ ...endpoint, name: 'Тая', password })
  const me = player.status().me
  assert.ok(owner.dispatch({ kind: 'assign', actor: 'ира', player: me }).ok)
  await player.check(scope(player))
  assert.equal(player.status().view.entities.ира.controlled, true)
  page = await browser.newPage({ viewport: { width: 1366, height: 768 }, serviceWorkers: 'block' })
  page.on('pageerror', e => errors.push(e.stack))
  page.setDefaultTimeout(7500)
  await page.route('**/*', async route => {
    const { origin: source, pathname } = new URL(route.request().url())
    if (source !== origin) return route.abort()
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: html })
    if (!/^\/(?:desktop\/theme\.css|packages\/(?:engine|project|runner|shared)\/(?:[\w-]+\/)*[\w-]+\.(?:js|css|svg))$/.test(pathname))
      return route.abort()
    const contentType = pathname.endsWith('.js') ? 'text/javascript' : pathname.endsWith('.svg') ? 'image/svg+xml' : 'text/css'
    await route.fulfill({ contentType, body: await readFile(new URL('../../..' + pathname, import.meta.url)) })
  })
  await page.exposeFunction('send', command => { actions.push(command); return player.dispatch(command) })
  await page.exposeFunction('ask', command => player.check(command))

  await prepare('ru')
  assert.equal(await by('window').evaluate(d => d.matches(':modal')), true)
  assert.equal(await tab('common').getAttribute('aria-pressed'), 'true')
  await page.mouse.click(18, 12)
  await page.keyboard.press('t')
  await page.keyboard.press('Control+s')
  await page.keyboard.press('ArrowRight')
  assert.equal(actions.length, 0)
  await by('color').fill('#2352ab')
  await by('size').focus()
  await page.keyboard.press('ArrowRight')
  const rect = await by('canvas').boundingBox()
  assert.ok(rect.width > 720 && rect.height > 420)
  const initial = player.status().view.revision
  await page.mouse.move(...await point(.12, .3))
  await page.mouse.down()
  await page.mouse.move(...await point(.28, .5), { steps: 8 })
  assert.ok(owner.dispatch({ kind: 'time', amount: 3 }).ok)
  assert.ok((await other.dispatch({ ...scope(other), op: 'add', version: 0,
    line: { color: '#b84124', size: 12, points: [50, 320, 920, 320] } })).ok)
  await count(1)
  await page.mouse.move(...await point(.6, .25), { steps: 19 })
  await page.mouse.up()
  await count(2)
  const stroke = (await read(owner)).find(l => l.owner === me)
  assert.equal(stroke.color, '#2352ab')
  assert.equal(stroke.size, 6)
  assert.ok(stroke.points.length > 30 && stroke.points[0] < 130 && stroke.points.at(-2) > 605)
  assert.equal(actions.at(-1).revision, initial, 'a game update did not restart the gesture')
  await page.mouse.move(...await point(.80, .50))
  assert.match(await by('author').textContent(), /Собеседник/)
  await shot('common')
  await click('erase')
  await page.mouse.move(...await point(.28, .1))
  await page.mouse.down()
  await page.mouse.move(...await point(.28, .8))
  await page.mouse.up()
  await count(1)
  assert.equal((await read(owner))[0].owner, other.status().me)
  await page.keyboard.press('Control+z')
  await count(2)
  await click('clear')
  await click('cancel')
  await count(2)
  await click('clear')
  await click('confirm')
  await count(1)
  assert.equal(await by('clearAll').isVisible(), false)

  await tab('personal').click()
  await count(0)
  await page.mouse.move(...await point(.3, .2))
  await page.mouse.down()
  await page.mouse.move(...await point(.8, .4))
  await page.keyboard.press('Escape')
  await page.mouse.up()
  assert.deepEqual(await read(player, 'personal'), [])
  await draw()
  await count(1)
  assert.equal((await read(player, 'personal')).length, 1)
  assert.deepEqual(await read(owner, 'personal'), [])
  await click('close')
  await open()
  await tab('personal').click()
  await count(1)
  await tab('group').click()
  assert.match(await page.locator('.rn-paper-people').innerText(), /<Лев>/)
  await page.locator('[data-paper-member="' + other.status().me + '"]').check()
  await page.locator('[data-paper-member="' + owner.status().me + '"]').check()
  await shot('group')
  await click('applyMembers')
  await count(0)
  await by('canvas').focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await count(1)
  assert.equal((await read(other, 'group', [me, owner.status().me, other.status().me]))[0].owner, me)
  assert.deepEqual(await read(other, 'group', [me, other.status().me]), [])

  const grip = await by('grip').boundingBox()
  await page.mouse.move(grip.x + 30, grip.y + 10)
  await page.mouse.down()
  await page.mouse.move(14, 14)
  await page.mouse.up()
  assert.ok((await by('window').boundingBox()).x < 15)
  await click('fit')
  assert.ok((await by('window').boundingBox()).width > 1330)
  await click('fit')
  for (const [width, height] of [[1024, 600], [680, 520], [390, 600]]) {
    await page.setViewportSize({ width, height })
    await page.waitForFunction(() => {
      const r = document.querySelector('dialog[open]').getBoundingClientRect()
      return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight
    })
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const bounds = await by('canvas').boundingBox()
    assert.ok(bounds.width > width * .50 && bounds.height > 168, JSON.stringify(bounds))
    assert.ok(await by('close').isVisible())
    await shot(String(width))
  }
  await page.setViewportSize({ width: 1024, height: 680 })
  await tab('personal').click()
  await count(1)
  await page.mouse.move(...await point(.3, .3))
  await page.mouse.down()
  await page.mouse.move(...await point(.5, .2))
  assert.ok(owner.dispatch({ kind: 'delegate', player: me }).ok)
  await by('window').waitFor({ state: 'detached' })
  await page.mouse.up()
  assert.equal((await read(player, 'personal')).length, 1)
  assert.ok(actions.every(a => a.kind === 'paper'))
  await prepare('en')
  assert.equal(await tab('personal').textContent(), 'Private')
  await click('clearAll')
  await click('confirm')
  await count(0)
  assert.equal((await read(owner)).length, 0)
  await tab('group').click()
  await click('conversation')
  await count(1)
  await page.keyboard.press('Escape')
  await by('window').waitFor({ state: 'detached' })
  assert.deepEqual(errors, [])
  console.log('Sketchbook OK: real TLS and gestures, turn during stroke, undo, privacy, EN, drag, narrow windows, role change')
} catch (error) {
  console.error(errors, await page?.locator('.rn-paper').innerText({ timeout: 500 }).catch(() => 'closed'))
  throw error
} finally {
  watching = false
  player.close()
  other.close()
  owner.close()
  await browser.close()
}
