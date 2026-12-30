import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { serveRunner } from './web-target.mjs'

import { readFile } from 'node:fs/promises'
import { openRules } from '../../desktop/open-rules.js'
import { encodeEntity, encodePack, encodeProject } from '../../packages/project/index.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const service = await serveRunner({ port: 0 })
const errors = []
let browser, page
const at = (x, y) => page.locator('[data-cell="' + x + ',' + y + '"]')
const tool = id => page.locator('[data-world="' + id + '"]').first()
const capture = async name => {
  if (process.env.NP_SCREENSHOTS) await page.screenshot({ path: process.env.NP_SCREENSHOTS + '/imports-' + name + '.png' })
}
const part = name => page.locator('[data-import="' + name + '"]')
const menu = () => page.locator('[data-runner="import"]').click()
const ref = name => ({ name, buffer: encodeEntity(actor, 'ariel'), mimeType: 'application/octet-stream' })
const actor = openRules()
actor.campaign.entities.ariel = { type: 'Character', fields: { hp: 9, armor: 2, power: 3 } }
const portraitBytes = await readFile(new URL('../../web/portraits/lev.png', import.meta.url))
actor.assets.archer = { name: 'Лучник.png', mime: 'image/png', data: portraitBytes.toString('base64') }
actor.campaign.ui.entities = { ariel: { label: 'Ариэль', icon: 'bow', portrait: 'archer' } }
const image = { name: 'Ира.png', mimeType: 'image/png', buffer: await readFile(new URL('../../examples/art/ira.png', import.meta.url)) }
async function deliver(target, file) {
  console.log('Drop', file.name, file.buffer.length)
  const box = await target.boundingBox()
  assert.ok(box)
  // Pass the actual browser File into the native drag payload. A large
  // image must not be expanded into millions of automation arguments.
  const source = await page.evaluateHandle(() => Object.assign(document.createElement('input'), { type: 'file' }))
  await source.setInputFiles(file)
  const dataTransfer = await source.evaluateHandle(node => {
    const data = new DataTransfer()
    data.items.add(node.files[0])
    return data
  })
  await source.dispose()
  const details = { dataTransfer, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 }
  await target.dispatchEvent('dragover', details)
  await page.locator('.rn-import-drop').waitFor()
  await target.dispatchEvent('drop', details)
  await dataTransfer.dispose()
  await part('preview').waitFor()
}
async function inspect(target, name, file) {
  console.log('Choose', file.name)
  const [dialog] = await Promise.all([page.waitForEvent('filechooser'), target.click()])
  assert.ok((await dialog.element().getAttribute('accept')).includes(name))
  await dialog.setFiles(file)
  await part('preview').waitFor()
}
async function apply() {
  await part('preview').click()
  await part('apply').waitFor()
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/api/exchange') &&
      r.request().headers()['content-type']?.includes('json') && r.request().postDataJSON().op === 'workshop.apply'),
    part('apply').click(),
  ])
  const { status, result } = await response.json()
  assert.ok(result.ok)
  await part('window').waitFor({ state: 'detached' })
  return status.view
}

try {
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true,
    args: ['--disable-background-networking', '--disable-sync', '--disable-extensions',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
  page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  page.setDefaultTimeout(14000)
  page.on('pageerror', e => errors.push(e.message))
  page.on('response', r => { if (r.status() >= 400) errors.push([r.status(), new URL(r.url()).pathname]) })
  await page.goto(service.url)
  await page.locator('[data-operation=blank]').click()
  await page.locator('[data-blank-source=open]').click()
  await page.locator('[data-blank=map]').check()
  await page.locator('[data-blank=create]').click()
  await tool('add').waitFor()
  await page.waitForFunction(() => Array.from(document.querySelectorAll('.rn-menu .rn-caption'))
    .every(label => !label.offsetWidth || label.scrollWidth <= label.clientWidth + 1))
  await menu()
  await capture('menu')
  for (const [width, height] of [[320, 540], [390, 844], [1024, 680], [1366, 768]]) {
    await page.setViewportSize({ width, height })
    await part('pack').scrollIntoViewIfNeeded()
    assert.ok(await part('window').evaluate(d => d.scrollWidth <= d.clientWidth + 1 &&
      d.querySelector('fieldset').scrollWidth <= d.querySelector('fieldset').clientWidth + 1))
    if (width === 390) await capture('phone')
  }
  await page.keyboard.press('Escape')
  const blocks = []
  const collect = request => {
    if (request.headers()['x-np-upload']) blocks.push(request.postDataBuffer())
  }
  page.on('request', collect)
  await deliver(at(10, 7), ref('Персонаж.npent'))
  page.off('request', collect)
  const wire = Buffer.concat(blocks)
  assert.ok(blocks.length > 1 && wire.includes(portraitBytes))
  assert.ok(!wire.includes(actor.assets.archer.data))
  assert.ok(await part('participant').isChecked())
  assert.ok(await part('place').isChecked())
  assert.equal(await part('x').inputValue(), '10')
  assert.equal(await part('y').inputValue(), '7')
  assert.ok(await part('participant').evaluate(node => node.parentElement.clientHeight < 60 && node.offsetWidth <= 22))
  await capture('hero')
  await part('preview').click()
  await part('apply').waitFor()
  await capture('preview')
  await part('back').click()
  await part('label').fill('Лея')
  const placed = await apply()
  assert.deepEqual(placed.entities.ariel.position, { x: 10, y: 7 })
  assert.equal(placed.entities.ariel.label, 'Лея')
  assert.ok(placed.entities.ariel.portrait)
  assert.ok(placed.turns.participants.includes('ariel'))
  await at(10, 7).locator('.rn-portrait').waitFor()
  await deliver(at(10, 7), image)
  assert.equal(await part('image-mode').inputValue(), 'portrait')
  assert.equal(await part('portrait').inputValue(), 'ariel')
  const portrait = (await apply()).entities.ariel.portrait
  assert.ok(portrait)
  await deliver(at(11, 7), image)
  assert.equal(await part('image-mode').inputValue(), 'background')
  const withArt = await apply()
  assert.equal(withArt.map.background, portrait)
  await capture('art')
  await menu()
  await part('remove-background').click()
  await part('apply').click()
  await part('window').waitFor({ state: 'detached' })
  await deliver(tool('stamp'), ref('Запас.npent'))
  assert.equal(await part('template').isChecked(), true)
  await part('label').fill('Резерв')
  assert.deepEqual(Object.keys((await apply()).entities), ['ariel'])
  await menu()
  await inspect(part('item'), '.npprj', { name: 'Набор.npprj', mimeType: '', buffer: encodeProject(actor) })
  assert.ok(!(await part('participant').isChecked()))
  await part('cancel').click()
  await at(11, 7).click({ button: 'right' })
  await page.locator('[data-context-import]').click()
  await inspect(part('actor'), '.npent', ref('Арбалетчик.npent'))
  await part('label').fill('Борис')
  assert.equal(await part('x').inputValue(), '11')
  await apply()
  await menu()
  const matrix = Array.from({ length: 16 }, () => Array(24).fill(2))
  await inspect(part('map'), '.json', { name: 'настил.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(matrix)) })
  await part('replace').check()
  const mapped = await apply()
  assert.equal(mapped.map.tiles[4][3], 2)
  assert.ok(!mapped.map.background)
  await menu()
  const supply = { format: 2, id: 'supply', version: '1.0', entities: { box: { type: 'Supplies', fields: { quantity: 6 } } } }
  await inspect(part('pack'), '.nppack', { name: 'припасы.nppack', mimeType: '', buffer: encodePack(supply) })
  assert.ok((await apply()).entities.box)
  assert.deepEqual(errors, [])
  await capture('done')
  console.log('Import · menu, map and library drop, template, portrait, background, terrain, pack and two heroes')
} catch (error) {
  if (page) {
    await capture('error')
    console.error(errors, await page.locator('.rn-toast,.rn-import-feedback,.rn-import-body,.rn-target-menu').allTextContents())
  }
  throw error
} finally {
  await browser?.close()
  await service.close()
}
