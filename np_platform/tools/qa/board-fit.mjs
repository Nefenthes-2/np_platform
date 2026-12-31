// Real Maker → .npprj → Runner Web. Only the original test artwork below
// is used. Optional --screens=<directory> for unannotated desktop captures.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { serveRunner } from './web-target.mjs'
import { roomPort } from '../../test/web-client.js'
import { inspect } from '../../desktop/inspect.js'
import { blankProject, decodeProject, encodeProject } from '../../packages/project/index.js'
import { createBlank } from '../../packages/maker/entity-library.js'
import { gridOverImage, gridToImage, measureGrid, storeFit } from '../../packages/maker/map-calibration.js'
import { mapBasis, planResize, writeResize } from '../../packages/maker/map-resize.js'
import { cellCenter } from '../../packages/engine/grid.js'
import { cell, frame, table, tool } from '../../packages/runner/qa/map-table.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const screens = process.argv.find(arg => arg.startsWith('--screens='))?.slice('--screens='.length)
const desktop = { width: 1366, height: 768 }
const small = { width: 1024, height: 680 }
const square = { grid: 'square', width: 22, height: 12 }
const hex = { grid: 'hex', width: 24, height: 18 }
const art = 'chart'
const layer = '.rn-grid > .rn-map-background'
const image = '[data-map-layer="image"]'

function calibration(grid) {
  if (grid === 'square') {
    // Two interior crossings, 5 × 5 steps apart, with margins on all sides.
    const picture = { width: 1050, height: 460 }
    const model = measureGrid(picture, gridOverImage(picture, square),
      { x: 103.5, y: 82 }, { x: 336, y: 263.25 }, 5, 5)
    assert.deepEqual([model.width, model.height, model.x, model.y], [22, 12, 10.5, 9.5])
    return { picture, model }
  }
  if (grid === 'hex') {
    const picture = { width: 990, height: 1160 }
    const model = { ...hex, x: 22.375, y: 205.125, sx: 30.25, sy: 58.75, angle: -14.125 }
    return { picture, model }
  }
  // An older project without backgroundFit must still fill the board.
  const picture = { width: 670, height: 470 }
  return { picture, model: gridOverImage(picture, square) }
}

// Mark both sides of the board and both parities of the odd-r grid.
// Project the targets with Maker's forward geometry, independently of
// the inverse transformation used by Runner.
function markers(model, picture) {
  const { width: w, height: h } = model
  return [[0, 0], [w - 1, 0], [1, 1], [w - 2, h - 2], [0, h - 1], [w - 1, h - 1]].map(([x, y]) => {
    const point = gridToImage(model, cellCenter(model, { x, y }))
    assert.ok(point.x > 10 && point.x < picture.width - 10 &&
      point.y > 10 && point.y < picture.height - 10, 'Marker is outside the source')
    return { x, y, point }
  })
}

async function draw(page, model, picture, marks, color) {
  const data = await page.evaluate(({ model, picture, marks, color }) => {
    const canvas = Object.assign(document.createElement('canvas'), picture)
    const g = canvas.getContext('2d')
    g.fillStyle = '#17333a'
    g.fillRect(0, 0, canvas.width, canvas.height)
    // Render a scan of a ruled sheet. Its original lines should register
    // with the active game grid, even when the source has non-square steps.
    g.save()
    g.translate(model.x, model.y)
    g.rotate(model.angle * Math.PI / 180)
    g.scale(model.sx, model.sy)
    g.strokeStyle = '#89a69a'
    g.lineWidth = 1.6 / model.sx
    g.beginPath()
    for (let y = 0; y < model.height; y++) for (let x = 0; x < model.width; x++) {
      if (model.grid === 'square') g.rect(x, y, 1, 1)
      else {
        const left = x + (y % 2) / 2, h = 2 / Math.sqrt(3), top = y * h * .75
        g.moveTo(left + .5, top)
        g.lineTo(left + 1, top + h / 4)
        g.lineTo(left + 1, top + h * .75)
        g.lineTo(left + .5, top + h)
        g.lineTo(left, top + h * .75)
        g.lineTo(left, top + h / 4)
        g.closePath()
      }
    }
    g.stroke()
    g.restore()
    for (const { point } of marks) {
      g.fillStyle = color
      g.beginPath()
      g.arc(point.x, point.y, 8.5, 0, 2 * Math.PI)
      g.fill()
    }
    return canvas.toDataURL('image/png').split(',')[1]
  }, { model, picture, marks, color })
  return { name: 'chart.png', mime: 'image/png', data }
}

async function project(page, grid, { fog = false, alternate = false } = {}) {
  const { model, picture } = calibration(grid)
  const fit = storeFit(picture, model)
  assert.equal(!!fit, grid !== 'legacy')
  const marks = markers(model, picture)
  const cyan = alternate || grid === 'hex'
  const asset = await draw(page, model, picture, marks, cyan ? '#0ce7fb' : '#f621c9')
  const source = blankProject(undefined, { width: 10, height: 9 })
  const { scene } = source.campaign
  const hero = createBlank(source, 'Маячник', { x: 4, y: 4 })
  scene.participants.push(hero)
  scene.map.pieces.push(hero)
  if (fog) scene.map.fog = { radius: 3, memory: true }
  const inspection = inspect(source)
  assert.deepEqual(inspection.errors, [])
  const plan = planResize(mapBasis(source, inspection), model)
  assert.ok(plan.resizing && plan.pieces[0].moved)
  source.assets[art] = asset
  scene.map.background = art
  writeResize(source, inspection, null, plan, { x: 'x', y: 'y', fit, expandPolicy: true })
  assert.deepEqual(inspect(source).errors, [])
  const bytes = encodeProject(source)
  const reopened = decodeProject(bytes, 'chart.npprj')
  const map = reopened.campaign.scene.map
  assert.deepEqual(map.backgroundFit ?? null, fit)
  assert.equal(map.background, art)
  assert.equal(reopened.assets[art].data === asset.data, true)
  const { x, y } = plan.pieces[0]
  return { bytes, hero, position: { x, y }, marks, model, fit, picture, cyan, fog }
}

async function importFile(t, plan) {
  const { page, at } = t
  if (!await at('[data-operation=local]').isVisible()) await at('[data-tab=library]').click()
  const [dialog] = await Promise.all([page.waitForEvent('filechooser'), at('[data-operation=local]').click()])
  const { status } = await t.response('npprj', () => dialog.setFiles({
    name: 'chart.npprj', mimeType: 'application/octet-stream', buffer: plan.bytes,
  }))
  const { view } = status
  assert.equal(view.role, 'gm')
  assert.deepEqual(view.entities[plan.hero].position, plan.position)
  assert.deepEqual([view.map.grid ?? 'square', view.map.tiles[0].length, view.map.tiles.length],
    [plan.model.grid, plan.model.width, plan.model.height])
  assert.deepEqual(view.map.backgroundFit ?? null, plan.fit)
  assert.equal(view.map.background, art)
  await at(cell(plan.position.x, plan.position.y)).locator('.rn-portrait').waitFor()
  await ready(page, plan)
  return status
}

async function ready(page, plan) {
  await page.waitForFunction(({ layer, width, height }) => {
    const node = document.querySelector(layer)
    const img = node?.matches('img') ? node : node?.querySelector('img')
    return img?.complete && img.naturalWidth === width && img.naturalHeight === height &&
      getComputedStyle(img).visibility === 'visible'
  }, { layer, ...plan.picture })
  await frame(page)
  assert.equal(await page.locator(layer).count(), 1)
}

// Project a pixel of the decoded image into the actual DOM. Derive the
// origin from its post-transform bounds so layout offsets are measured too.
// No calls to the renderer or its fitMatrix are used as the expected answer.
function sampleDOM({ marks, layer }) {
  const box = document.querySelector(layer)
  const node = box.matches('img') ? box : box.querySelector('img')
  const rect = node.getBoundingClientRect()
  const transform = getComputedStyle(node).transform
  const matrix = new DOMMatrix(transform === 'none' ? undefined : transform)
  const { width, height } = box.getBoundingClientRect()
  const imageAt = (x, y) => new DOMPoint(x * width / node.naturalWidth, y * height / node.naturalHeight)
    .matrixTransform(matrix)
  const corners = [0, node.naturalWidth].flatMap(x => [0, node.naturalHeight].map(y => imageAt(x, y)))
  const left = rect.left - Math.min(...corners.map(p => p.x))
  const top = rect.top - Math.min(...corners.map(p => p.y))
  return marks.map(({ x, y, point }) => {
    const id = x + ',' + y
    const target = box.parentNode.querySelector('[data-cell="' + id + '"]')
    const tile = target.getBoundingClientRect()
    const cx = tile.x + tile.width / 2, cy = tile.y + tile.height / 2
    const projected = imageAt(point.x, point.y)
    const error = Math.hypot(projected.x + left - cx, projected.y + top - cy)
    return { id, cx, cy, unit: tile.width, error, hit: target.contains(document.elementFromPoint(cx, cy)) }
  })
}

// Check the compositor as well as coordinates. A hidden or stale image,
// incorrect clip or opaque terrain could pass a matrix-only comparison.
async function samplePaint({ png, targets, cyan }) {
  const bytes = Uint8Array.from(atob(png), c => c.charCodeAt(0))
  const shot = await createImageBitmap(new Blob([bytes], { type: 'image/png' }))
  const canvas = Object.assign(document.createElement('canvas'), { width: shot.width, height: shot.height })
  const g = canvas.getContext('2d', { willReadFrequently: true })
  g.drawImage(shot, 0, 0)
  shot.close()
  return targets.map(({ cx, cy, unit, fogEdge }) => {
    if (fogEdge) {
      const px = g.getImageData(Math.floor(cx) - 2, Math.floor(cy) - 2, 4, 4).data
      const sums = Array.from({ length: 16 }, (_, i) => px[4 * i] + px[4 * i + 1] + px[4 * i + 2])
      return [Math.min(...sums), Math.max(...sums)]
    }
    const radius = Math.floor(unit * .37)
    const left = Math.floor(cx) - radius, top = Math.floor(cy) - radius
    const side = 2 * radius + 1
    const { data } = g.getImageData(left, top, side, side)
    let n = 0, sx = 0, sy = 0
    for (let i = 0; i < side * side; i++) {
      const [r, g, b] = data.subarray(i * 4, i * 4 + 3)
      if (cyan ? r < 95 && g > 155 && b > 175 : r > 165 && g < 95 && b > 135) {
        n++
        sx += left + i % side + .5
        sy += top + Math.floor(i / side) + .5
      }
    }
    return { count: n, error: n ? Math.hypot(sx / n - cx, sy / n - cy) : null }
  })
}

async function shot(page, name) {
  assert.equal(await page.locator('input[type=password]:visible,.rn-invite:visible,.rn-overlay:visible').count(), 0)
  const bytes = await page.screenshot({ scale: 'css' })
  if (screens) await writeFile(join(screens, 'board-fit-' + name + '.png'), bytes, { flag: 'wx' })
  return bytes.toString('base64')
}

const totals = []
async function measure(t, plan, name, end = 'all') {
  const { page, at } = t
  const { marks, model, cyan } = plan
  await page.mouse.move(1, 1)
  const far = end === 'far'
  await at('.rn-scroll').evaluate((node, last) =>
    node.scrollTo(last ? node.scrollWidth : 0, last ? node.scrollHeight : 0), far)
  const group = end === 'all' ? marks : marks.filter(m => far
    ? m.x >= model.width - 2 && m.y >= model.height - 2 : m.x < 2 && m.y < 2)
  for (const mark of group) await at(cell(mark.x, mark.y)).waitFor()
  await frame(page)
  const targets = await page.evaluate(sampleDOM, { marks: group, layer })
  const png = await shot(page, name)
  const paint = await page.evaluate(samplePaint, { png, targets, cyan })
  for (const [i, target] of targets.entries()) {
    const where = name + ' · cell ' + target.id
    assert.ok(target.hit, where + ' does not receive pointer input')
    // CSS lengths use sub-pixel rounding. Centroids also include image
    // interpolation and screenshot rasterisation at the window origin.
    assert.ok(target.error < .25, where + ' · geometry drift ' + target.error + ' px')
    assert.ok(paint[i].count >= 16, where + ' · missing or obscured chart marker')
    assert.ok(paint[i].error < 1.5, where + ' · pixel drift ' + paint[i].error + ' px')
    totals.push({ geometry: target.error, pixels: paint[i].error })
  }
  const format = values => Math.max(...values.map(t => t.error)).toFixed(3)
  console.log(name, '· cell', targets[0].unit, '· DOM', format(targets), '· pixels', format(paint))
  return targets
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

async function toggleImage(t, plan, targets, name) {
  const { page, at } = t
  await layers(t, () => at(image).uncheck())
  assert.equal(await page.locator(layer).count(), 0)
  assert.equal(await page.locator('.rn-grid.rn-has-background').count(), 0)
  await page.mouse.move(1, 1)
  const png = await shot(page, name + '-hidden')
  const pixels = await page.evaluate(samplePaint, { png, targets, cyan: plan.cyan })
  assert.ok(pixels.every(r => !r.count), 'Layer left old pixels on the board')
  await layers(t, () => at(image).check())
  await ready(page, plan)
  await measure(t, plan, name + '-restored')
}

async function checkFog(page, name) {
  // At 28 px the first 16-column tile block is partly visible. Its neighbour
  // is entirely unexplored and has no canvas. Check the same hidden edge
  // on both sides of that implementation boundary.
  await page.mouse.move(1, 1)
  await frame(page)
  const targets = []
  for (const x of [14, 18]) {
    const node = page.locator(cell(x, 2))
    assert.equal(await node.getAttribute('data-sight'), '0')
    const box = await node.boundingBox()
    targets.push({ cx: box.x, cy: box.y + box.height / 2, fogEdge: true })
  }
  const png = await shot(page, name)
  const [mixed, dark] = await page.evaluate(samplePaint, { png, targets })
  assert.equal(dark[0], dark[1])
  assert.deepEqual(mixed, dark, 'Unexplored hexes must look alike across canvas boundaries')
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
  const guest = await table(browser, service, { url: new URL(href, service.url).href, locale: 'en' })
  const { page, at } = guest
  const requested = []
  page.on('request', r => {
    if (r.url().endsWith('/api/image')) requested.push(r.postDataJSON().id)
  })
  try {
    await at('.rn-overlay input[name=name]').fill('Viewer')
    await at('.rn-overlay input[name=password]').fill(password)
    const { status } = await guest.response('join', () => at(tool('join')).click())
    assert.equal(status.view.role, 'player')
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
    assert.deepEqual(next.view.entities[plan.hero].position, plan.position)
    await host.page.keyboard.press('Escape')
    await page.bringToFront()
    await at(cell(plan.position.x, plan.position.y)).locator('.rn-portrait').waitFor()
    if (plan.fog) {
      for (const packet of [status, next]) {
        assert.ok(packet.view.map.fog)
        assert.ok(!Object.hasOwn(packet.view.map, 'background'))
        assert.ok(!Object.hasOwn(packet.view.map, 'backgroundFit'))
        assert.ok(!Object.hasOwn(packet.portraits ?? {}, art))
      }
      const tiles = next.view.map.tiles.flat()
      assert.ok(tiles.includes(null) && tiles.some(c => c > 0))
      assert.equal(await page.locator(layer).count(), 0)
      await checkFog(page, 'player-shaded')
      await layers(guest, async () => {
        await at('[data-map-layer=fog]').uncheck()
        await at(image).uncheck()
        await at(image).check()
      })
      assert.equal(await page.locator(layer).count(), 0)
      assert.ok(await at('.rn-grid .rn-unknown').isVisible())
      assert.equal(requested.includes(art), false)
      await checkFog(page, 'player-fog')
      console.log('Fog · hidden from the player before and after assignment, no image request')
    } else {
      assert.deepEqual(next.view.map.backgroundFit, plan.fit)
      await ready(page, plan)
      assert.ok(requested.includes(art))
      await measure(guest, plan, 'player-hex')
    }
    await ready(host.page, plan)
    assert.equal(guest.commands.length, 0)
  } finally { await guest.close() }
}

const launch = () => chromium.launch({
  executablePath: process.env.BROWSER_PATH, headless: true,
  args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
})

async function sizes(t, plan) {
  const { at, page } = t
  const grid = plan.model.grid
  const initial = await measure(t, plan, grid)
  await toggleImage(t, plan, initial, grid)
  for (let n = 0; n < 5; n++) await at(tool('zoomIn')).click()
  await frame(page)
  const enlarged = await measure(t, plan, grid + '-zoom-near', 'near')
  assert.ok(enlarged[0].unit > initial[0].unit * 2)
  await measure(t, plan, grid + '-zoom-far', 'far')
  await page.setViewportSize(small)
  await frame(page)
  await measure(t, plan, grid + '-small-near', 'near')
  await measure(t, plan, grid + '-small-far', 'far')
  await page.setViewportSize({ width: 1920, height: 1080 })
  await at(tool('zoomFit')).click()
  await frame(page)
  await measure(t, plan, grid + '-large')
  await page.setViewportSize(desktop)
  await at(tool('zoomFit')).click()
  await frame(page)
}

async function openTable(browser, service) {
  const host = await table(browser, service)
  try {
    const original = await project(host.page, 'square')
    const before = await importFile(host, original)
    await sizes(host, original)

    // Same tab, asset ID, dimensions and fit, but different pixels.
    const changed = await project(host.page, 'square', { alternate: true })
    const after = await importFile(host, changed)
    assert.notEqual(before.portraits[art].sha256, after.portraits[art].sha256)
    await measure(host, changed, 'replacement')

    const plain = await project(host.page, 'legacy')
    await importFile(host, plain)
    await measure(host, plain, 'legacy')

    const turned = await project(host.page, 'hex')
    await importFile(host, turned)
    await sizes(host, turned)
    assert.equal(host.commands.length, 0)
    await multiplayer(browser, service, host, turned)
  } finally { await host.close() }
}

async function fogTable(browser, service) {
  const host = await table(browser, service)
  try {
    const plan = await project(host.page, 'hex', { fog: true })
    await importFile(host, plan)
    await measure(host, plan, 'gm-fog')
    await multiplayer(browser, service, host, plan)
  } finally { await host.close() }
}

let browser, service
try {
  if (screens) await mkdir(screens, { recursive: true })
  service = await serveRunner({ port: 0 })
  browser = await launch()
  await openTable(browser, service)
  await fogTable(browser, service)
  const max = key => Math.max(...totals.map(r => r[key])).toFixed(3)
  console.log('Board fit OK ·', totals.length, 'markers · max DOM', max('geometry'), 'px · max centroid', max('pixels'), 'px')
} finally {
  try { await browser?.close() } finally { await service?.close() }
}
