// Standalone integration with the real Maker, its resource draft and
// Project/Engine checks. Every URL is served inside the temporary context.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { inspect } from '../../../desktop/inspect.js'
import { inspectPacks } from '../../../desktop/pack-inspector.js'
import { blankProject, buildProject, decodeProject, encodeProject } from '../../project/index.js'
import { createSession } from '../../engine/index.js'
import { checkPortalAccess } from './portal-access.mjs'
import { checkPortalTrip } from './portal-trip.mjs'

function rooms(grid = 'square') {
  const rules = { name: 'Переходы', version: '1', types: {
    Рычаг: { fields: { включён: false, открыт: { type: 'Boolean', calc: '!self.включён' } } },
  } }
  const game = blankProject(rules, { width: 10, height: 6, map: true, grid })
  game.campaign.entities = { 'главный.вход': { type: 'Рычаг' } }
  game.campaign.scene.hidden = ['главный.вход']
  game.campaign.scene.map.terrain[4][7] = 0
  return game
}

async function shot(page, name) {
  const dir = process.env.NP_PORTAL_SCREEN
  if (dir) {
    await mkdir(dir, { recursive: true })
    await page.screenshot({ path: join(dir, name + '.png') })
  }
}

async function drag(page, source, target, delta = {}) {
  const a = await source.boundingBox(), b = await target.boundingBox()
  assert.ok(a && b)
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width / 2 + (delta.x || 0), b.y + b.height / 2 + (delta.y || 0), { steps: 8 })
  await page.mouse.up()
}

export async function checkPortalGraph({ page, load, source, tick }) {
  const $ = sel => page.locator(sel)
  const modal = $('[data-maker=portal-window][data-ready=true]')
  const p = name => modal.locator('[data-portal="' + name + '"]')
  const board = id => modal.locator('[data-board="' + id + '"]')
  const press = async key => p(key).click()
  const reopen = async () => {
    await $('[data-maker=portal-graph]').first().click()
    await modal.waitFor()
  }
  async function fit(name) {
    await shot(page, name)
    const problems = await modal.evaluate(root => {
      const bad = [], b = root.getBoundingClientRect()
      if (b.left < -1 || b.top < -1 || b.right > innerWidth + 1 || b.bottom > innerHeight + 1) bad.push('window')
      for (const n of root.querySelectorAll('.pg-main,.pg-inspector,.pg-title,.pg-foot,.pg-toolbar,.pg-end,.pg-card'))
        if (n.scrollWidth > n.clientWidth + 2) bad.push(n.className + ' +' + (n.scrollWidth - n.clientWidth))
      return bad
    })
    assert.deepEqual(problems, [], name)
  }
  await page.setViewportSize({ width: 1024, height: 680 })
  const game = rooms()
  await load(game)
  await tick()
  await $('[data-tool=zone]').click()
  await $('[data-zone-preset=portal]').click()
  await $('[data-cell="1,1"]').click()
  await modal.waitFor()
  const painted = await source()
  assert.equal(await p('origin').inputValue(), 'portal_1')
  assert.equal(await modal.locator('.pg-armed').count(), 1)
  await fit('first')
  await drag(page, p('connect'), p('new-map'))
  await p('link-name').waitFor()
  await fit('connected')
  assert.deepEqual(await source(), painted)
  await press('cancel')
  await tick()
  assert.deepEqual(await source(), painted)
  await reopen()
  await drag(page, board('start').locator('[data-door]'), p('new-map'))
  await p('link-name').waitFor()
  assert.equal(await p('two-way').isChecked(), true)
  await p('two-way').uncheck()
  await p('when').selectOption({ index: 2 })
  await p('equals').selectOption('false')
  await p('link-name').fill('Лестница на второй этаж')
  await p('link-name').press('Tab')
  await press('to-aim')
  const dest = board('map_2').locator('canvas')
  await dest.click({ position: { x: 80, y: 30 } })
  await drag(page, board('map_2').locator('[data-door]'), dest, { x: 25, y: 8 })
  assert.equal(await p('to-x').inputValue(), '3')
  assert.equal(await p('to-y').inputValue(), '1')
  await press('to-move')
  await dest.click({ position: { x: 145, y: 61 } })
  assert.equal(await p('to-x').inputValue(), '3')
  await p('to-x').fill('15')
  await press('apply')
  await modal.locator('.pg-caution').first().waitFor()
  assert.match(await p('status').textContent(), /portals\[0\]\.to\.spawn/)
  await p('to-x').fill('3')
  await p('to-x').press('Tab')
  assert.equal(await modal.locator('.pg-caution').count(), 0)
  await fit('one-way')
  await press('apply')
  await tick()
  const edited = await source()
  const build = buildProject(decodeProject(encodeProject(edited)))
  assert.equal(build.scene.portals.length, 1)
  const [edge] = build.scene.portals
  assert.deepEqual(edge.when, { id: 'главный.вход', field: 'открыт', equals: false })
  assert.equal(edge.label, 'Лестница на второй этаж')
  assert.equal(edge.twoWay, false)
  assert.deepEqual(edge.to.spawn, { x: 3, y: 1 })
  assert.deepEqual(build.scene.atlas.boards.map_2.zones[0].cells, [{ x: 7, y: 3 }])
  assert.deepEqual(build.scene.zones, painted.campaign.scene.zones)
  assert.ok(build.scene.hidden.includes(build.scene.atlas.id))
  assert.equal(createSession(build).view('gm').map.board.id, 'start')
  await page.keyboard.press('Control+z')
  await tick()
  assert.deepEqual(await source(), painted)
  await page.keyboard.press('Control+y')
  await tick()
  assert.deepEqual(await source(), edited)
  await reopen()
  await press('checks')
  await modal.locator('[data-edge="0"]').first().click()
  await press('remove')
  await press('delete')
  await press('undo')
  await press('checks')
  assert.equal(await modal.locator('[data-edge="0"]').count(), 1)
  await press('cancel')
  await tick()
  assert.deepEqual(await source(), edited)

  await page.setViewportSize({ width: 1366, height: 768 })
  await page.evaluate(() => { document.documentElement.lang = 'en' })
  const second = structuredClone(edited)
  const scene = second.campaign.scene
  const upper = scene.atlas.boards.map_2
  upper.label = 'The winding gallery of the northern watch and the high terraces '.repeat(2).trim().slice(0, 120)
  upper.zones[0].hidden = true
  delete scene.portals
  await load(second)
  await tick()
  await $('[data-tool=zone]').click()
  await reopen()
  const title = modal.locator('.pg-title')
  const rect = await modal.boundingBox()
  await drag(page, title, title, { x: 23, y: 11 })
  assert.ok((await modal.boundingBox()).x > rect.x)
  await drag(page, board('start').locator('[data-door]'), board('map_2').locator('[data-door]'))
  await p('reveal').waitFor()
  assert.match(await p('status').textContent(), /hidden/)
  assert.match(await p('status').textContent(), /northern watch/)
  assert.match(await p('status').textContent(), /Вход 1/)
  await fit('closed')
  await press('checks')
  await p('unreachable').click()
  await press('reveal')
  await p('map-label').fill('Watch gallery')
  await p('map-label').press('Tab')
  for (const [field, value] of [['region', 'North'], ['floor', '2'], ['location', 'Watchtower']]) {
    await p(field).fill(value)
    await p(field).press('Tab')
  }
  const card = board('map_2').locator('[data-portal=select-map]')
  await drag(page, card, card, { x: 24, y: 76 })
  await press('fit')
  await press('checks')
  assert.equal(await p('unreachable').count(), 0)
  await fit('grouped')
  await press('apply')
  await tick()
  const grouped = await source()
  const entry = grouped.campaign.scene.boardLayout.map_2
  assert.deepEqual([entry.region, entry.floor, entry.location], ['North', '2', 'Watchtower'])
  assert.ok(entry.y >= 70)
  assert.equal(grouped.campaign.scene.atlas.boards.map_2.label, 'Watch gallery')
  assert.equal(grouped.campaign.scene.atlas.boards.map_2.zones[0].hidden, undefined)
  buildProject(grouped)

  const broken = structuredClone(grouped)
  broken.campaign.scene.portals[0].to.zone = 'old'
  await load(broken)
  await tick()
  await $('[data-tool=zone]').click()
  await reopen()
  await press('checks')
  assert.match(await p('panel').innerText(), /portals\[0\]\.to\.zone/)
  await modal.locator('[data-edge="0"]').first().click()
  await p('to-zone').selectOption('portal_1')
  await press('reverse')
  await p('two-way').uncheck()
  await press('checks')
  assert.equal(await p('unreachable').count(), 1)
  await press('apply')
  await tick()
  const healed = buildProject(await source())
  assert.equal(healed.scene.portals[0].from.board, 'map_2')
  assert.equal(healed.scene.portals[0].from.zone, 'portal_1')
  assert.equal(healed.scene.portals[0].twoWay, false)
  await page.evaluate(() => { document.documentElement.lang = 'ru' })
}

async function main() {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
  const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_PATH || undefined,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(5000)
    const errors = []
    page.on('pageerror', e => { errors.push(e.message); console.error(e.message) })
    page.on('console', e => { if (e.type() === 'error') console.error(e.text()) })
    const root = new URL('../../../', import.meta.url)
    await page.route('**/*', async route => {
      const { pathname, host } = new URL(route.request().url())
      if (host !== 'np.test') return route.abort()
      if (pathname === '/') return route.fulfill({ contentType: 'text/html',
        headers: { 'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data: 'self' blob:" },
        body: '<!doctype html><html lang="ru"><meta charset="utf-8"><link rel="stylesheet" href="/desktop/theme.css">' +
          '<link rel="stylesheet" href="/packages/maker/style.css"><link rel="stylesheet" href="/desktop/maker-profile.css">' +
          '<body data-component="maker"><header class="np-head">NP Maker</header>' +
          '<main><section id="maker"></section></main></body></html>' })
      if (!/^\/(?:packages\/(?:maker|shared|engine|project)\/(?:src\/)?[\w-]+\.(?:js|css)|desktop\/(?:theme|maker-profile)\.css)$/.test(pathname))
        return route.abort()
      const body = await readFile(new URL(pathname.slice(1), root))
      return route.fulfill({ contentType: pathname.endsWith('.js') ? 'text/javascript' : 'text/css', body })
    })
    await page.exposeFunction('checkProject', source => inspect(source))
    await page.exposeFunction('checkPacks', source => inspectPacks(source))
    await page.goto('https://np.test/')
    await page.evaluate(async () => {
      const { mountMaker } = await import('/packages/maker/view.js')
      window.maker = mountMaker(document.querySelector('#maker'), {
        inspect: window.checkProject, inspectPacks: window.checkPacks, changed() {},
      })
    })
    const load = value => page.evaluate(project => window.maker.load(project), value)
    const source = () => page.evaluate(() => window.maker.source())
    const tick = () => page.waitForFunction(() => !document.querySelector('dialog[open]') &&
      !document.querySelector('[data-maker=inspect]').textContent.includes('…'))
    try {
      await checkPortalGraph({ page, source, load, tick })
      const journey = await checkPortalAccess({ page, source, load, tick, shot, blank: rooms('hex') })
      await checkPortalTrip(browser, journey, shot)
      assert.deepEqual(errors, [])
    } catch (error) {
      await shot(page, 'error')
      console.error(await page.locator('dialog[open],.mk-toast').allInnerTexts())
      throw error
    }
    console.log('NP Maker · portal graph OK')
  } finally { await browser.close() }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main()
