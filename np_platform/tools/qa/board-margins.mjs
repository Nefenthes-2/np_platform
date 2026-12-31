// node --preserve-symlinks tools/qa/board-margins.mjs [--screens=empty-directory]
// NP_WEB_DIR may point to a staged release. Use --baseline only for the old clipped renderer.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { serveRunner } from './web-target.mjs'
import { roomPort } from '../../test/web-client.js'
import { blankProject, decodeProject, encodeProject } from '../../packages/project/index.js'
import { createBlank } from '../../packages/maker/entity-library.js'
import { gridToImage, storeFit } from '../../packages/maker/map-calibration.js'
import { cellCenter, gridSize, rowStep } from '../../packages/engine/grid.js'
import { cell, frame, table, tool } from '../../packages/runner/qa/map-table.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const baseline = process.argv.includes('--baseline')
const screens = process.argv.find(s => s.startsWith('--screens='))?.slice('--screens='.length)
const gridSelector = '.rn-game .rn-scroll .rn-grid'
const background = ':scope > .rn-map-background'
const margin = ':scope > .rn-map-margin'
const brush = name => '[data-world="' + name + '"]'
const image = '[data-map-layer=image]'
const viewport = { width: 1366, height: 768 }

async function project(page, grid, fog = false, crop = 'trim') {
  const hex = grid === 'hex'
  const width = 10, height = 8
  const sceneSize = { width, height, grid }
  const extent = gridSize(sceneSize, width, height)
  const model = { ...sceneSize, x: hex ? 145 : 80, y: hex ? 108 : 76,
    sx: hex ? 46 : 52, sy: hex ? 59 : 42, angle: hex ? 9.5 : 0 }
  const picture = hex ? { width: 740, height: 708 } : { width: 680, height: 510 }
  if (crop === 'legacy') {
    Object.assign(model, { x: 0, y: 0 })
    Object.assign(picture, { width: 520, height: 336 })
  } else if (crop === 'inset') {
    Object.assign(model, { x: -26, y: -21 })
    Object.assign(picture, { width: 468, height: 294 })
  }
  const inside = cellCenter(model, { x: 1, y: 1 })
  const edge = hex ? rowStep * 2 + 1 / Math.sqrt(3) + rowStep / 2 : 3
  const samples = {
    inside, glass: cellCenter(model, { x: 2, y: 1 }), far: cellCenter(model, { x: 7, y: 5 }),
    left: { x: -.235, y: edge }, right: { x: extent.width + .235, y: edge },
    top: { x: 3, y: -.22 }, bottom: { x: 3.5, y: extent.height + .22 },
  }
  // An extra marker falls inside the rectangular box but outside the first hex.
  if (hex) samples.notch = { x: .085, y: .065 }
  const marks = Object.entries(samples).map(([name, p]) => {
    const radius = name === 'notch' ? .05 : .115
    return { ...gridToImage(model, p), radius, name }
  })
  const data = await page.evaluate(({ picture, marks, model }) => {
    const canvas = Object.assign(document.createElement('canvas'), picture)
    const g = canvas.getContext('2d')
    g.fillStyle = '#17343c'
    g.fillRect(0, 0, canvas.width, canvas.height)
    for (const { x, y, radius, name } of marks) {
      // A second dim copy under the playable cells would brighten this dot.
      if (name === 'glass') g.clearRect(x - 9, y - 9, 18, 18)
      g.fillStyle = name === 'glass' ? 'rgba(255,25,226,.5)' : '#ff19e2'
      g.beginPath()
      g.ellipse(x, y, model.sx * radius, model.sy * radius, model.angle * Math.PI / 180, 0, Math.PI * 2)
      g.fill()
    }
    return canvas.toDataURL('image/png').split(',')[1]
  }, { picture, marks, model })
  const source = blankProject(undefined, sceneSize)
  const { scene } = source.campaign
  const hero = createBlank(source, 'Смотритель', { x: 4, y: 4 })
  scene.participants.push(hero)
  scene.map.pieces.push(hero)
  scene.map.background = 'plan'
  source.assets.plan = { name: 'plan.png', mime: 'image/png', data }
  const fit = storeFit(picture, model)
  if (fit) scene.map.backgroundFit = fit
  assert.equal(!!fit, crop !== 'legacy')
  if (crop === 'trim') assert.ok(fit.x > 0 && fit.y > 0 && fit.width < 1 && fit.height < 1)
  if (fog) scene.map.fog = { radius: 2, memory: true }
  const bytes = encodeProject(source)
  assert.deepEqual(decodeProject(bytes, 'plan.npprj').campaign.scene.map.backgroundFit ?? null, fit)
  const key = crop !== 'trim' ? crop : grid + (fog ? '-fog' : '')
  const digest = createHash('sha256').update(data, 'base64').digest('hex')
  return { bytes, hero, fit, picture, samples, extent, key, fog, crop, grid, digest }
}

async function open(t, plan) {
  if (!await t.at('[data-operation=local]').isVisible()) await t.at('[data-tab=library]').click()
  const [dialog] = await Promise.all([t.page.waitForEvent('filechooser'), t.at('[data-operation=local]').click()])
  const { status } = await t.response('npprj', () => dialog.setFiles({
    name: 'plan.npprj', mimeType: 'application/octet-stream', buffer: plan.bytes,
  }))
  assert.equal(status.view.role, 'gm')
  projection(status, plan)
  assert.equal(status.view.map.tiles.length, 8)
  assert.ok(status.view.map.tiles.every(row => row.length === 10))
  await t.at(cell(4, 4)).locator('.rn-portrait').waitFor()
}

// Sample the browser's composited frame, not the source bitmap. Each marker
// is at a known map coordinate, including the notch above the first hex.
async function measure(t, plan, name, board = t.at(gridSelector)) {
  const { page } = t
  await page.mouse.move(1, 1)
  await frame(page)
  const { points, geometry } = await board.evaluate((node, { samples, extent }) => {
    const box = node.getBoundingClientRect()
    const scroll = node.closest('.rn-scroll')
    const bounds = scroll.getBoundingClientRect()
    const unit = box.width / extent.width
    const points = {}
    for (const [id, p] of Object.entries(samples)) {
      const x = box.left + p.x * unit, y = box.top + p.y * unit
      const hit = document.elementFromPoint(x, y)
      points[id] = { x, y, cell: hit?.closest('[data-cell]')?.dataset.cell || null,
        blocked: !scroll.contains(hit) || !!hit?.closest('.rn-map-margin, .rn-map-background'),
        onScreen: x > bounds.left + 2 && x < bounds.left + scroll.clientWidth - 2 &&
          y > bounds.top + 2 && y < bounds.top + scroll.clientHeight - 2 }
    }
    const geometry = { x: box.x, y: box.y, width: box.width, height: box.height,
      scrollWidth: scroll.scrollWidth, scrollHeight: scroll.scrollHeight,
      left: scroll.scrollLeft, top: scroll.scrollTop, cells: node.querySelectorAll('[data-cell]').length }
    return { points, geometry }
  }, { samples: plan.samples, extent: plan.extent })
  assert.equal(await page.locator('input[type=password]:visible, .rn-invite:visible').count(), 0)
  const png = await page.screenshot({ scale: 'css' })
  if (screens) await writeFile(join(screens, 'board-margins-' + name + '.png'), png, { flag: 'wx' })
  const colors = await page.evaluate(async ({ png, points }) => {
    const bytes = Uint8Array.from(atob(png), c => c.charCodeAt(0))
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
    const canvas = Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height })
    const g = canvas.getContext('2d', { willReadFrequently: true })
    g.drawImage(bitmap, 0, 0)
    bitmap.close()
    const colors = {}
    for (const [id, { x, y }] of Object.entries(points)) {
      const { data } = g.getImageData(Math.floor(x) - 1, Math.floor(y) - 1, 3, 3)
      const rgb = [0, 1, 2].map(c => Math.round(data.reduce((sum, v, i) => sum + (i % 4 === c ? v : 0), 0) / 9))
      colors[id] = rgb
    }
    return colors
  }, { png: png.toString('base64'), points })
  return { points, geometry, colors }
}

const centers = { inside: '1,1', glass: '2,1', far: '7,5' }
let frames = 0

async function verify(t, plan, stage, role, { board = t.at(gridSelector), subset } = {}) {
  const gm = role === 'gm'
  const visible = gm || (role === 'player' && !plan.fog)
  const name = plan.key + '-' + stage
  const dim = !baseline && gm && visible && plan.crop === 'trim'
  await t.page.bringToFront()
  await board.waitFor()
  await board.locator(cell(1, 1)).waitFor({ state: 'attached' })
  const main = board.locator(background)
  const rim = board.locator(margin)
  if (visible) {
    await main.waitFor()
    const size = await main.evaluate(async node => {
      const img = node.matches('img') ? node : node.querySelector('img')
      await img.decode()
      return { width: img.naturalWidth, height: img.naturalHeight }
    })
    assert.deepEqual(size, plan.picture, name)
  }
  if (dim) {
    const copy = rim.locator('img')
    await copy.waitFor()
    const safe = await copy.evaluate(async img => {
      await img.decode()
      const layer = img.parentElement
      const inner = layer.parentElement.querySelector('.rn-map-background')
      return getComputedStyle(layer).pointerEvents === 'none' && getComputedStyle(img).pointerEvents === 'none' &&
        img.getAttribute('aria-hidden') === 'true' && !img.draggable &&
        img.currentSrc === inner.querySelector('img').currentSrc && !layer.querySelector('[data-cell],button,a,input')
    })
    assert.ok(safe, name + ' · the decorative copy must not be interactive')
  }
  await frame(t.page)
  assert.equal(await main.count(), Number(visible), name + ' · playable image')
  assert.equal(await rim.count(), Number(dim), name + ' · outside layer')
  const result = await measure(t, plan, name, board)
  const { points, geometry, colors } = result
  assert.equal(geometry.cells, 80, name + ' · tile count')
  const ids = subset ?? Object.keys(plan.samples)
  for (const id of ids) {
    const { blocked, onScreen, cell } = points[id]
    const [r, g, b] = colors[id]
    const label = name + ' · ' + id + ' · rgb(' + colors[id] + ')'
    assert.ok(onScreen && !blocked, label + ' · hit area')
    assert.equal(cell, centers[id] ?? null, label + ' · hit cell')
    if (centers[id] && visible) {
      // Interiors remain as bright as a single pass, even with partial alpha.
      if (id === 'glass') assert.ok(r >= 119 && r <= 137 && g < 33 && b >= 111 && b <= 131, label)
      else assert.ok(r > 230 && g < 45 && b > 200, label)
    } else if (!centers[id] && dim) {
      assert.ok(r >= 62 && r <= 165 && g < 42 && b >= 54 && b <= 153, label)
    } else {
      assert.ok(Math.min(r, b) - g < 26, label + ' · hidden marker visible')
    }
  }
  frames++
  return result
}

async function layers(t, change) {
  const { at, page } = t
  await at(tool('mapLayers')).press('Enter')
  await at(image).waitFor()
  await change()
  await page.keyboard.press('Escape')
  await at('.rn-layer-picker').waitFor({ state: 'hidden' })
  await frame(page)
}

async function local(t, plan) {
  const initial = await verify(t, plan, 'local', 'gm')
  const { page, at } = t
  await page.setViewportSize({ width: 1024, height: 680 })
  await frame(page)
  const small = await verify(t, plan, 'small', 'gm')
  assert.ok(small.geometry.width < initial.geometry.width)
  await page.setViewportSize(viewport)
  await frame(page)
  const writes = []
  page.on('request', req => {
    if (req.url().endsWith('/api/exchange') && /^workshop\.(apply|preview)$/.test(req.postDataJSON().op))
      writes.push(req.postDataJSON().op)
  })
  const points = Object.entries(initial.points).filter(([id]) => !centers[id]).map(([, p]) => p)
  for (const { x, y } of points) {
    await page.mouse.click(x, y)
    await page.mouse.click(x, y, { button: 'right' })
    assert.equal(await page.locator('.rn-target-menu, .rn-overlay:visible, dialog[open]').count(), 0)
  }
  await at(cell(3, 3)).click({ button: 'right' })
  await at('.rn-target-menu').waitFor()
  await page.keyboard.press('Escape')
  await at('.rn-target-menu').waitFor({ state: 'detached' })
  await at(brush('add')).click()
  await at(brush('blank')).click()
  await at('.rn-scroll.rn-brushing').waitFor()
  const hover = at('.rn-world-imprint')
  await at(cell(3, 3)).hover()
  await hover.waitFor()
  await page.mouse.down()
  await page.mouse.move(initial.points.right.x, initial.points.right.y, { steps: 6 })
  await page.mouse.up()
  await hover.waitFor({ state: 'detached' })
  for (const { x, y } of points) await page.mouse.click(x, y)
  await frame(page)
  assert.equal(await page.locator('.rn-world-imprint, .rn-overlay:visible, dialog[open]').count(), 0)
  assert.deepEqual(writes, [])
  await at(cell(3, 3)).hover()
  await hover.waitFor()
  await page.keyboard.press('Escape')
  await at('.rn-scroll.rn-brushing').waitFor({ state: 'detached' })
  assert.equal(t.commands.length, 0)
  const dismiss = at('.rn-toast:visible button')
  if (await dismiss.isVisible()) await dismiss.click()
  await layers(t, () => at(image).uncheck())
  const hidden = await verify(t, plan, 'hidden', 'hidden')
  await layers(t, () => at(image).check())
  const shown = await verify(t, plan, 'shown', 'gm')
  assert.deepEqual(hidden.geometry, initial.geometry)
  assert.deepEqual(shown.geometry, initial.geometry)
  await at(tool('zoomIn')).click()
  await at(tool('zoomIn')).click()
  // The minimap follows the opposite corner and can cover an edge probe.
  const overview = at(tool('overview'))
  if (await overview.getAttribute('aria-pressed') === 'true') await overview.click()
  await at('.rn-overview').waitFor({ state: 'hidden' })
  const scroll = at('.rn-game .rn-scroll')
  await scroll.evaluate(node => node.scrollTo(0, 0))
  const near = ['inside', 'glass', 'left', 'top']
  if (plan.samples.notch) near.push('notch')
  const first = await verify(t, plan, 'zoom-in', 'gm', { subset: near })
  assert.ok(first.geometry.width > initial.geometry.width)
  const { x, y } = first.points.left
  await page.mouse.move(x, y)
  await page.mouse.down({ button: 'middle' })
  await page.mouse.move(x, y - 96, { steps: 6 })
  await page.mouse.up({ button: 'middle' })
  await frame(page)
  assert.ok(await scroll.evaluate(node => node.scrollTop > 80), 'Panning from the rim failed')
  await scroll.evaluate(node => node.scrollTo(node.scrollWidth, node.scrollHeight))
  const far = ['right', 'bottom', 'far']
  const last = await verify(t, plan, 'zoom-far', 'gm', { subset: far })
  assert.equal(first.geometry.width, last.geometry.width)
  assert.ok(last.geometry.left > 0 && last.geometry.top > 0)
  await layers(t, () => at(image).uncheck())
  const off = await verify(t, plan, 'zoom-off', 'hidden', { subset: far })
  assert.deepEqual(last.geometry, off.geometry)
  await layers(t, () => at(image).check())
  await at(tool('zoomFit')).click()
  const reset = await verify(t, plan, 'reset', 'gm')
  assert.deepEqual(reset.geometry, initial.geometry)
  assert.equal(t.commands.length, 0)
  assert.equal(t.checks.length, 0)
  assert.deepEqual(writes, [])
}

async function transfer(host, guest, id, role) {
  await host.page.bringToFront()
  await host.at(tool('room')).click()
  await host.at('[data-delegate="' + id + '"]').click()
  const [sync, { status, result }] = await Promise.all([
    guest.page.waitForResponse(async r => r.url().endsWith('/api/sync') &&
      (await r.json()).status?.view?.role === role),
    host.response('dispatch', () => host.at(tool('confirmDelegate')).click()),
  ])
  assert.ok(result.ok)
  assert.equal(status.view.role, role === 'gm' ? 'player' : 'gm')
  await host.at(tool('room')).waitFor()
  if (await host.at('.rn-overlay').isVisible()) await host.page.keyboard.press('Escape')
  return [status, (await sync.json()).status]
}

async function preview(host, plan, id) {
  const { page, at } = host
  await page.bringToFront()
  await at(tool('players')).click()
  const choose = at('[data-player-view="' + id + '"]')
  const [result] = await Promise.all([page.waitForResponse(r => r.url().endsWith('/api/exchange') &&
    r.request().postDataJSON().op === 'player.view'), choose.click()])
  assert.equal(result.status(), 200)
  const modal = at('.rn-player-view')
  await modal.locator('.rn-look-content:not([inert])').waitFor()
  await verify(host, plan, 'preview', 'player', { board: modal.locator('.rn-grid') })
  await modal.locator('.rn-look-bar > button').first().click()
  await choose.waitFor()
  await page.keyboard.press('Escape')
}

function projection(status, plan) {
  const { map } = status.view
  assert.equal(map.grid ?? 'square', plan.grid)
  if (plan.fog && status.view.role === 'player') {
    assert.ok(map.fog)
    assert.ok(!Object.hasOwn(map, 'background') && !Object.hasOwn(map, 'backgroundFit'))
    assert.ok(!Object.hasOwn(status.portraits ?? {}, 'plan'))
  } else {
    assert.deepEqual(map.backgroundFit ?? null, plan.fit)
    assert.equal(map.background, 'plan')
  }
}

async function multiplayer(browser, service, host, plan) {
  const password = randomUUID()
  const port = await roomPort()
  await host.at(tool('room')).click()
  await host.at('.rn-overlay input[name=port]').fill(String(port))
  await host.at('.rn-overlay input[name=password]').fill(password)
  await host.response('host', () => host.at(tool('host')).click())
  const href = await host.at(tool('invite')).getAttribute('href')
  assert.equal(href, '/?join=' + port)
  const guest = await table(browser, service, { url: new URL(href, service.url).href, locale: 'en', viewport })
  const { page, at } = guest
  const requests = []
  page.on('request', r => {
    if (r.url().endsWith('/api/image') && r.postDataJSON().id === 'plan') requests.push(r.postDataJSON().sha256)
  })
  try {
    await at('.rn-overlay input[name=name]').fill('Viewer')
    await at('.rn-overlay input[name=password]').fill(password)
    const { status } = await guest.response('join', () => at(tool('join')).click())
    assert.equal(status.view.role, 'player')
    projection(status, plan)
    const viewer = await verify(guest, plan, 'spectator', 'player')

    await host.page.bringToFront()
    const grant = host.at('[data-assign="' + plan.hero + '"]')
    await grant.locator('select').selectOption(status.me)
    const [update, confirmed] = await Promise.all([
      page.waitForResponse(async r => r.url().endsWith('/api/sync') &&
        (await r.json()).status?.view?.entities[plan.hero]?.controlled === true),
      host.command(() => grant.locator('button[type=submit]').click()),
    ])
    const next = (await update.json()).status
    assert.equal(confirmed.assignments[plan.hero], status.me)
    assert.equal(next.view.revision, confirmed.revision)
    projection(next, plan)
    await host.page.keyboard.press('Escape')
    await page.bringToFront()
    await at(cell(4, 4)).locator('.rn-portrait').waitFor()
    await verify(guest, plan, 'player', 'player')
    if (plan.fog) {
      const cells = next.view.map.tiles.flat()
      assert.ok(cells.includes(null) && cells.some(cost => cost > 0))
      await layers(guest, async () => {
        await at('[data-map-layer=fog]').uncheck()
        await at(image).uncheck()
        await at(image).check()
      })
      assert.ok(await at('.rn-grid .rn-unknown').isVisible())
      await verify(guest, plan, 'shade-off', 'player')
    }
    // On public maps the authorized image can be the full source; masking is visual.
    if (plan.fog) assert.equal(requests.length, 0)
    else {
      assert.ok(requests.length > 0)
      console.log(plan.key, '· guest gets original PNG', requests.includes(plan.digest))
    }
    await preview(host, plan, status.me)

    const [owner, leader] = await transfer(host, guest, status.me, 'gm')
    projection(owner, plan)
    projection(leader, plan)
    await verify(host, plan, 'demoted', 'player')
    const gm = await verify(guest, plan, 'promoted', 'gm')
    if (!plan.fog) assert.deepEqual(gm.colors.glass, viewer.colors.glass)
    const received = requests.length
    assert.ok(received > 0)
    const [restored, returned] = await transfer(host, guest, owner.hostId, 'player')
    projection(restored, plan)
    projection(returned, plan)
    const again = await verify(guest, plan, 'returned', 'player')
    assert.deepEqual(again.geometry, viewer.geometry)
    if (plan.fog) assert.equal(requests.length, received)
    await verify(host, plan, 'restored', 'gm')
    assert.equal(guest.commands.length, 0)
  } finally { await guest.close() }
}

const launch = () => chromium.launch({
  executablePath: process.env.BROWSER_PATH, headless: true,
  args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions', '--no-first-run',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
})

const service = await serveRunner({ port: 0 })
let browser
try {
  if (screens) await mkdir(screens, { recursive: true })
  browser = await launch()
  for (const [grid, fog] of [['square', false], ['hex', false], ['hex', true]]) {
    const host = await table(browser, service, { viewport })
    try {
      const plan = await project(host.page, grid, fog)
      await open(host, plan)
      if (!fog) await local(host, plan)
      else await verify(host, plan, 'local', 'gm')
      if (grid === 'square') {
        // Reopen in the same workspace to catch stale copies of the old asset.
        for (const crop of ['legacy', 'inset']) {
          const plain = await project(host.page, grid, false, crop)
          await open(host, plain)
          await verify(host, plain, 'local', 'gm')
        }
        await open(host, plan)
        await verify(host, plan, 'reopened', 'gm')
      }
      await multiplayer(browser, service, host, plan)
      console.log(plan.key, '· local layers, projection and TLS roles OK')
    } finally { await host.close() }
  }
  console.log('Board margins ·', baseline ? 'clipped' : 'GM only', '·', frames, 'frames OK')
} finally {
  try { await browser?.close() } finally { await service.close() }
}
