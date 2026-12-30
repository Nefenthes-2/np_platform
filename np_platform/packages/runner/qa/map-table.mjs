// Isolated browser helpers for map controls. No installed library, user table or fixed port.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { serveRunner } from '../../../web/server.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
export const cell = (x, y) => '[data-cell="' + x + ',' + y + '"]'
export const tool = id => '[data-runner="' + id + '"]'
export const frame = page => page.evaluate(() => new Promise(resolve =>
  requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
export async function point(page, selector) {
  const box = await page.locator(selector).first().boundingBox()
  assert.ok(box, 'Клетка вне карты · ' + selector)
  return [box.x + box.width / 2, box.y + box.height / 2]
}

export async function sample(grid) {
  const src = JSON.parse(await readFile(new URL('../../../examples/travel-five.json', import.meta.url), 'utf8'))
  src.rules.grid = 'both'
  const { scene, ui } = src.campaign
  scene.map.grid = grid
  scene.map.terrain = Array.from({ length: 96 }, () => Array(128).fill(1))
  scene.map.terrain[3][5] = 0
  scene.map.terrain[3][6] = 3
  scene.map.landscape = { legend: {
    P: { kind: 'grass', label: 'Трава', badge: '1' },
    F: { kind: 'forest', label: 'Лес' },
  }, rows: Array.from({ length: 96 }, (_, y) => (y === 2 ? 'P' : 'F').repeat(128)) }
  src.rules.types.Walker.actions.Signal.params = { x: 'Number', y: 'Number' }
  ui.actions.Signal.input = { kind: 'cell', x: 'x', y: 'y', area: { shape: 'diamond', radius: 1 } }
  return src
}

export async function session(exercise) {
  const server = await serveRunner({ port: 0 })
  let browser
  try {
    browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true, args: [
      '--disable-background-networking', '--disable-sync', '--disable-component-update', '--disable-extensions',
      '--no-default-browser-check', '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    ] })
    await exercise(browser, server)
  } finally {
    await browser?.close()
    await server.close()
  }
}

export async function table(browser, server, options = {}) {
  const { viewport = { width: 1366, height: 768 }, locale = 'ru', url = server.url } = options
  const page = await browser.newPage({ viewport, locale, serviceWorkers: 'block', reducedMotion: 'reduce' })
  const commands = [], checks = [], errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('request', req => {
    if (req.url().endsWith('/api/dispatch')) commands.push(req.postDataJSON())
    if (req.url().endsWith('/api/check')) checks.push(req.postDataJSON())
  })
  page.setDefaultTimeout(10000)
  await page.route(path => path.origin !== new URL(server.url).origin, route => route.abort())
  await page.addInitScript(lang => localStorage.setItem('np.runner.language.v1', lang), locale)
  await page.goto(url)
  await page.locator('body[data-ready=true]').waitFor()
  const at = sel => page.locator(sel).first()
  async function response(method, act) {
    const [res] = await Promise.all([page.waitForResponse(r => r.url().endsWith('/api/' + method)), act()])
    const packet = await res.json()
    assert.equal(packet.error, undefined, packet.error)
    return packet
  }
  async function command(act) {
    const { result, status } = await response('dispatch', act)
    assert.ok(result.ok, result.message)
    assert.ok(!result.duplicate)
    await at('.rn-game[aria-busy=true]').waitFor({ state: 'detached' })
    await frame(page)
    return status.view
  }
  async function open(source) {
    const [picker] = await Promise.all([page.waitForEvent('filechooser'), at('[data-operation=local]').click()])
    const packet = await response('json', () => picker.setFiles({
      name: 'board.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(source)),
    }))
    await at('.rn-grid .rn-cell').waitFor()
    await frame(page)
    return packet.status.view
  }
  async function close() {
    await page.close()
    assert.deepEqual(errors, [])
  }
  return { page, at, command, response, commands, checks, open, close }
}
