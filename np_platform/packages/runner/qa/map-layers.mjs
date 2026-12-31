import assert from 'node:assert/strict'
import { join } from 'node:path'
import { cellCenter, gridSize } from '../../engine/grid.js'
import { blankProject } from '../../project/index.js'
import { cell, frame, session, table, tool } from './map-table.mjs'

const toggle = tool('mapLayers')
const layer = key => '[data-map-layer="' + key + '"]'
const screenshot = async (page, id) => {
  if (process.env.NP_SCREENSHOTS) await page.screenshot({ path: join(process.env.NP_SCREENSHOTS, id + '.png') })
}

async function fixture(page, grid, large) {
  const width = large ? 28 : 8, height = large ? 22 : 6
  const p = blankProject(undefined, { width, height, grid })
  const { map } = p.campaign.scene
  p.assets.picture = { name: 'art.png', mime: 'image/png', data: await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 9
    const g = canvas.getContext('2d')
    g.fillStyle = '#0080e8'
    g.fillRect(0, 0, 9, 9)
    return canvas.toDataURL().split(',')[1]
  }) }
  map.background = 'picture'
  const x = width / 2, y = height / 2
  map.terrain[y][x + 1] = 3
  map.terrain[y - 1][x] = 0
  map.landscape = { legend: { g: { kind: 'grass', color: '#bdaa60', label: 'Степь' } },
    rows: Array.from({ length: height }, () => 'g'.repeat(width)) }
  p.campaign.scene.zones = [{ id: 'moss', label: 'Мох', cells: [{ x, y }],
    visual: { color: '#302050', opacity: .7 }, logic: { cost: 5 } }]
  return { p, x, y }
}

async function test(browser, server, grid, large) {
  const t = await table(browser, server, { viewport: large ? { width: 1366, height: 768 } : { width: 1024, height: 680 },
    locale: grid === 'square' ? 'ru' : 'en' })
  const { page, at, open, commands } = t
  const check = (key, on) => at(layer(key)).setChecked(on)
  const snap = grid + (large ? '-raster' : '-dom')
  try {
    const { p, x, y } = await fixture(page, grid, large)
    const view = await open(p)
    assert.equal(view.map.background, 'picture')
    await at('.rn-map-background').waitFor()
    if (large) {
      for (let i = 0; i < 6 && !await at('.rn-grid.rn-raster').count(); i++) await at(tool('zoomOut')).click()
      await at('.rn-grid.rn-raster').waitFor()
    }
    const center = at(cell(x, y)), price = at(cell(x + 1, y))
    const [label, original] = await Promise.all([center.getAttribute('aria-label'), price.getAttribute('aria-label')])
    assert.match(label, /Мох/)
    await at(toggle).focus()
    await page.keyboard.press('Enter')
    assert.ok(await at(layer('image')).evaluate(n => document.activeElement === n))
    assert.equal(await page.locator('.rn-layer-picker input:checked').count(), 8)
    await screenshot(page, 'layers-' + snap)
    await check('image', false)
    await at('.rn-map-background').waitFor({ state: 'detached' })
    assert.equal(await center.getAttribute('data-zone-count'), '1')
    await check('zones', false)
    assert.equal(await center.getAttribute('data-zone-count'), null)
    for (const key of ['terrain','grid','labels','ink','fog','notes']) await check(key, false)
    await page.keyboard.press('Escape')
    await frame(page)
    assert.ok(await at(toggle).evaluate(n => document.activeElement === n))
    assert.equal(await center.getAttribute('aria-label'), label)
    assert.equal(await price.getAttribute('aria-label'), original)
    assert.ok(!await at('.rn-col').isVisible())
    if (!large) {
      assert.equal(await price.locator('.rn-price').count(), 0)
      assert.equal(await price.evaluate(n => getComputedStyle(n).borderTopColor), 'rgba(0, 0, 0, 0)')
      assert.equal(await price.evaluate(n => getComputedStyle(n).backgroundColor), 'rgb(51, 72, 73)')
    }
    await page.mouse.move(1, 1)
    await frame(page)
    await screenshot(page, 'layers-off-' + snap)
    const area = await center.boundingBox()
    const sample = await page.screenshot({ clip: { x: Math.floor(area.x), y: Math.floor(area.y),
      width: Math.round(area.width * 1.4), height: Math.round(area.height) } })
    const contrast = await page.evaluate(async data => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(data)], { type: 'image/png' }))
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const ctx = canvas.getContext('2d')
      ctx.drawImage(image, 0, 0)
      const bytes = ctx.getImageData(0, 0, image.width, image.height).data
      let min = 255, max = 0
      for (let i = 0; i < bytes.length; i += 4) {
        min = Math.min(min, bytes[i])
        max = Math.max(max, bytes[i])
      }
      return max - min
    }, [...sample])
    assert.ok(contrast < 5, snap + ' · граница при выключенной сетке ' + contrast)
    if (large) {
      // The midpoint of a staggered board may lie on an antialiased edge.
      const point = cellCenter(view.map, { x, y })
      const extent = gridSize(view.map, view.map.tiles[0].length, view.map.tiles.length)
      assert.deepEqual(await at(tool('minimap')).evaluate((canvas, { point, extent }) => {
        const ctx = canvas.getContext('2d')
        const px = point.x * canvas.width / extent.width, py = point.y * canvas.height / extent.height
        return [...ctx.getImageData(px, py, 1, 1).data].slice(0, 3)
      }, { point, extent }), [51, 72, 73])
    }
    const hidden = () => page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('np.runner.mapLayers.'))
      .flatMap(k => JSON.parse(localStorage[k])))
    assert.equal((await hidden()).length, 8)
    await page.reload()
    await at(toggle).waitFor()
    await at(toggle).click()
    assert.equal(await page.locator('.rn-layer-picker input:checked').count(), 0)
    await check('image', true)
    await at('.rn-map-background').waitFor()
    await at('[data-layers-reset]').click()
    assert.deepEqual(await hidden(), [])
    assert.equal(await page.locator('.rn-layer-picker input:checked').count(), 8)
    await page.keyboard.press('Escape')
    assert.equal(await center.getAttribute('data-zone-count'), '1')
    assert.equal(commands.length, 0)
    console.log(snap, '8 layers, persistent profile, reset, no game commands')
  } catch (error) {
    await screenshot(page, 'error-' + snap)
    throw error
  } finally { await t.close() }
}

await session(async (browser, server) => {
  for (const grid of ['square', 'hex']) for (const large of [false, true]) await test(browser, server, grid, large)
})
