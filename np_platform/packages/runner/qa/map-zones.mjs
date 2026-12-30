// Run with PLAYWRIGHT_PATH and BROWSER_PATH. All tables and colours are local fixtures.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { blankProject, buildProject } from '../../project/index.js'
import { createSession } from '../../engine/index.js'
import { serveRunner } from '../../../web/server.js'
import { createRunnerService } from '../index.js'
import { cell, frame, point, sample, session, table, tool } from './map-table.mjs'

const world = name => '[data-world="' + name + '"]'
const vis = id => '[data-context-visibility="' + id + '"]'
const zone = id => '[data-context-zone="' + id + '"]'
const xy = (x, y) => ({ x, y })
const green = [32, 160, 96], mix = [128, 96, 112]
const wave = { id: 'wave', label: 'Малахит', visual: { color: '#ffffff', opacity: 1, texture: 'tile' } }
const pink = { id: 'veil', label: 'Дымка', visual: { color: '#e02080', opacity: .5 } }

// Four solid pixels make a deterministic local asset. The real application
// must read it through its normal project and binary image channels.
async function tile(page) {
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 2
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#20a060'
    ctx.fillRect(0, 0, 2, 2)
    return canvas.toDataURL().split(',')[1]
  })
  return { name: 'tile.png', mime: 'image/png', data }
}

async function colour(page, x, y, expected) {
  const selector = cell(x, y)
  await page.waitForFunction(({ selector, expected }) => {
    const tile = document.querySelector(selector)
    if (!tile?.dataset.zoneCount) return false
    const rect = tile.getBoundingClientRect()
    const cx = rect.x + rect.width * .5, cy = rect.y + rect.height * .5
    const sources = [...document.querySelectorAll('.rn-grid > canvas'), ...tile.querySelectorAll('.rn-zone-surface')]
    return sources.some(canvas => {
      const area = canvas.getBoundingClientRect()
      if (cx < area.x || cx >= area.right || cy < area.y || cy >= area.bottom) return false
      const rgba = canvas.getContext('2d').getImageData((cx - area.x) * canvas.width / area.width,
        (cy - area.y) * canvas.height / area.height, 1, 1).data
      return expected.every((n, i) => Math.abs(rgba[i] - n) < 3)
    })
  }, { selector, expected })
  await page.mouse.move(2, 2)
  await frame(page)
  const [cx, cy] = await point(page, selector)
  const bytes = await page.screenshot({ clip: { x: Math.floor(cx) - 2, y: Math.floor(cy) - 2, width: 4, height: 4 } })
  const pixel = await page.evaluate(async data => {
    const image = await createImageBitmap(new Blob([new Uint8Array(data)], { type: 'image/png' }))
    const canvas = new OffscreenCanvas(image.width, image.height)
    const ctx = canvas.getContext('2d')
    ctx.drawImage(image, 0, 0)
    return [...ctx.getImageData(1, 1, 1, 1).data]
  }, Array.from(bytes))
  assert.ok(expected.every((n, i) => Math.abs(pixel[i] - n) <= 5), selector + ' ' + pixel.join(','))
}

async function blankTable(t, grid, art) {
  const { page, open, at, command, commands } = t
  const p = blankProject(undefined, { width: 9, height: 6, grid })
  p.assets.tile = art
  p.campaign.scene.zones = [
    { ...wave, cells: [xy(3, 1), xy(4, 1)] },
    { ...pink, cells: [xy(4, 1)] },
    { id: 'door', label: 'Ступени', logic: { portal: true }, cells: [xy(4, 1)] },
    { id: 'quiet', label: 'Невидимый', visual: { color: '#992233', opacity: 0 }, cells: [xy(5, 1)] },
    { id: 'logic', label: 'Ловушка', logic: { cost: 3 }, hidden: true, cells: [xy(6, 1)] },
  ]
  const initial = await open(p)
  assert.equal(initial.map.zones.length, 5)
  await at('.rn-grid:not(.rn-raster)').waitFor()
  await colour(page, 3, 1, green)
  await colour(page, 4, 1, mix)
  assert.equal(await at(cell(4, 1)).getAttribute('data-zone-count'), '2')
  for (const x of [5, 6]) assert.equal(await at(cell(x, 1)).getAttribute('data-zone-count'), null)
  await at(cell(4, 1)).click({ button: 'right' })
  assert.equal(await page.locator('[data-context-zone]').count(), 3)
  assert.match(await at(zone('door')).textContent(), grid === 'square' ? /Скрыть портал/ : /Hide portal/)
  const hidden = await command(() => at(zone('door')).click())
  assert.equal(hidden.map.zones.find(z => z.id === 'door').hidden, true)
  await at(cell(4, 1)).focus()
  await page.keyboard.press('Shift+F10')
  const shown = await command(() => at(zone('door')).click())
  assert.ok(!shown.map.zones.find(z => z.id === 'door').hidden)
  const arm = async (erase = false) => {
    await at(world('paint')).click()
    if (!await at(world('zone')).isVisible()) await at(world('zones')).click()
    await at(world('zone')).selectOption('wave')
    await at(world(erase ? 'zone-erase' : 'zone-add')).click()
    await at(world('arm')).click()
    await at('.rn-scroll.rn-brushing').waitFor()
  }
  await arm()
  const changed = await command(async () => {
    await page.mouse.move(...await point(page, cell(6, 3)))
    await page.mouse.down()
    await page.mouse.move(...await point(page, cell(7, 3)), { steps: 4 })
    await page.mouse.up()
  })
  const req = commands.at(-1)
  assert.equal(req.kind, 'zonePaint')
  assert.equal(req.id, 'wave')
  assert.equal(req.erase, false)
  assert.deepEqual(req.cells, [xy(6, 3), xy(7, 3)])
  assert.equal(changed.map.zones[0].cells.length, 4)
  await page.keyboard.press('Escape')
  await colour(page, 7, 3, green)
  await arm(true)
  await command(() => at(cell(7, 3)).click())
  assert.equal(commands.at(-1).erase, true)
  await page.keyboard.press('Escape')
  assert.equal(await at(cell(7, 3)).getAttribute('data-zone-count'), null)
  await command(() => at(world('undo')).click())
  await colour(page, 7, 3, green)
  assert.equal(commands.length, 5)
  console.log(grid, 'пустой стол, цвет и текстура, перекрытие, ПКМ и Shift+F10, портал, кисть, ластик и отмена')
}

// The same TLS client observes the fog, becomes GM, then loses the role.
// At small scales the terrain is a canvas. Two adjacent cells of the same
// opaque, impassable zone must both show the obstacle, even if the buried
// base tiles were different. Inspect pixels in one canvas, not UI labels alone.
async function wallPixels(page) {
  const regions = await page.evaluate(selectors => selectors.map(selector => {
    const tile = document.querySelector(selector)
    const rect = tile.getBoundingClientRect()
    const cx = rect.x + rect.width * .5, cy = rect.y + rect.height * .5
    for (const canvas of document.querySelectorAll('.rn-grid > canvas')) {
      const area = canvas.getBoundingClientRect()
      if (cx < area.x || cx >= area.right || cy < area.y || cy >= area.bottom) continue
      const x = Math.round((cx - area.x) * canvas.width / area.width)
      const y = Math.round((cy - area.y) * canvas.height / area.height)
      const pixels = canvas.getContext('2d').getImageData(x - 10, y - 10, 20, 20).data
      return { kind: tile.dataset.terrain, pixels: [...pixels], hint: tile.getAttribute('aria-label') }
    }
  }), [cell(4, 3), cell(5, 3)])
  const [a, b] = regions
  assert.notEqual(a.kind, b.kind)
  for (const item of regions) {
    assert.match(item.hint, /Непроходимо/)
    assert.ok(item.pixels.some((value, i) => i % 4 === 0 && value > 120), 'Ожидался светлый знак препятствия')
  }
  assert.ok(a.pixels.every((value, i) => Math.abs(value - b.pixels[i]) < 3),
    'Знак препятствия на сплошной заливке не зависит от скрытого под ней покрытия')
}

async function connected(browser, grid, art) {
  const host = createRunnerService()
  let server, t
  try {
    const source = await sample(grid)
    source.assets = { tile: art }
    const rows = source.campaign.scene.map.landscape.rows
    rows[3] = rows[3].slice(0, 4) + 'P' + rows[3].slice(5)
    source.campaign.scene.zones = [
      { id: 'wall', label: 'Перегородка', visual: { color: '#202030', opacity: 1 },
        logic: { passable: false }, cells: [xy(4, 3), xy(5, 3)] },
      { ...wave, cells: [xy(3, 2), xy(10, 2)] },
      { ...pink, cells: [xy(3, 2)], hidden: true },
    ]
    const build = buildProject(source)
    host.open(createSession(build, { seed: 33 }), build)
    const password = randomUUID()
    const { endpoint } = await host.host({ host: '127.0.0.1', port: 0, name: 'Keeper', password })
    server = await serveRunner({ port: 0, desktopPort: endpoint.port })
    t = await table(browser, server, { url: server.url + '?join=' + endpoint.port })
    const { page, at, response, command, commands } = t
    await at('.rn-overlay input[name=name]').fill('Traveler')
    await at('.rn-overlay input[name=password]').fill(password)
    const { status } = await response('join', () => at(tool('join')).click())
    const send = async cmd => {
      const result = await host.dispatch(cmd)
      assert.ok(result.ok, result.message)
    }
    await send({ kind: 'assign', actor: 'p1', player: status.me })
    await at(cell(2, 2) + '.rn-mine').waitFor()
    await at('.rn-grid.rn-raster').waitFor()
    await colour(page, 3, 2, green)
    assert.doesNotMatch(await at(cell(3, 2)).getAttribute('aria-label'), /Дымка/)
    await at(cell(3, 2)).click({ button: 'right' })
    assert.equal(await page.locator('[data-context-zone], [data-context-visibility]').count(), 0)
    await page.keyboard.press('Escape')
    await send({ kind: 'place', actor: 'p1', x: 10, y: 3 })
    await at(cell(3, 2) + '[data-sight="1"]').waitFor()
    assert.equal(await at(cell(3, 2)).getAttribute('data-zone-count'), null)
    assert.doesNotMatch(await at(cell(3, 2)).getAttribute('aria-label'), /Малахит/)
    await colour(page, 10, 2, green)
    await at(tool('mapLayers')).click()
    await at('[data-map-layer=fog]').uncheck()
    await page.keyboard.press('Escape')
    assert.ok(!await at(cell(3, 2)).evaluate(el => el.classList.contains('rn-memory')))
    assert.equal(await at(cell(3, 2)).getAttribute('data-sight'), '1')
    assert.doesNotMatch(await at(cell(3, 2)).getAttribute('aria-label'), /Малахит|Дымка/)
    assert.equal(await page.locator('.rn-grid .rn-map-background').count(), 0)
    await at(tool('mapLayers')).click()
    await at('[data-map-layer=zones]').uncheck()
    await page.keyboard.press('Escape')
    assert.equal(await at(cell(10, 2)).getAttribute('data-zone-count'), null)
    assert.equal(commands.length, 0)
    await at(tool('mapLayers')).click()
    await at('[data-layers-reset]').click()
    await page.keyboard.press('Escape')
    await colour(page, 10, 2, green)
    await send({ kind: 'place', actor: 'p1', x: 2, y: 2 })
    await send({ kind: 'delegate', player: status.me })
    await at(world('paint') + ':visible').waitFor()
    await wallPixels(page)
    await at(cell(2, 4)).click({ button: 'right' })
    await command(() => at(vis('p2')).click())
    assert.equal(host.ownerView().entities.p2.hidden, true)
    await at(cell(2, 4)).click({ button: 'right' })
    await command(() => at(vis('p2')).click())
    assert.ok(!host.ownerView().entities.p2.hidden)
    await at(cell(3, 2)).click({ button: 'right' })
    await command(() => at(zone('veil')).click())
    await colour(page, 3, 2, mix)
    await at(cell(3, 2)).click({ button: 'right' })
    await at(zone('wave')).waitFor()
    await send({ kind: 'delegate', player: host.status().hostId })
    await at('.rn-target-menu').waitFor({ state: 'detached' })
    await at(world('paint')).waitFor({ state: 'hidden' })
    await send({ kind: 'zoneVisibility', id: 'veil', hidden: true })
    await colour(page, 3, 2, green)
    assert.doesNotMatch(await at(cell(3, 2)).getAttribute('aria-label'), /Дымка/)
    assert.equal(commands.length, 3)
    console.log(grid, 'TLS, растровые слои, туман и память, передача прав, видимость фигуры и зоны')
  } finally {
    try { await t?.close() } finally { await server?.close(); await host.close() }
  }
}

await session(async (browser, server) => {
  for (const grid of ['square', 'hex']) {
    const t = await table(browser, server, { viewport: { width: 1024, height: 600 }, locale: grid === 'hex' ? 'en' : 'ru' })
    const art = await tile(t.page)
    try { await blankTable(t, grid, art) } finally { await t.close() }
    await connected(browser, grid, art)
  }
})
