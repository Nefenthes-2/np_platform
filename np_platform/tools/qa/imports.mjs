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
// Keep per-entry choices when the host rejects another entry in the same file.
async function retry() {
  const bundle = openRules()
  for (let i = 1; i <= 16; ++i) {
    const key = 'guard' + i
    bundle.campaign.entities[key] = { type: 'Character', fields: { hp: 5 + i } }
    bundle.campaign.ui.entities[key] = { label: 'Дозорный ' + i }
  }
  bundle.rules.types.Stranger = { fields: { code: '' } }
  bundle.campaign.entities.foreign = { type: 'Stranger', fields: { code: 'test' } }
  const ops = []
  const track = req => {
    if (req.url().endsWith('/api/exchange') && req.headers()['content-type']?.includes('json')) {
      const { op } = req.postDataJSON()
      if (op.startsWith('workshop.')) ops.push(op)
    }
  }
  page.on('request', track)
  const target = at(12, 7)
  const point = await target.boundingBox()
  await deliver(target, { name: 'Патруль.npprj', mimeType: '', buffer: encodeProject(bundle) })
  const search = part('query')
  const rows = part('entry')
  const note = page.locator('.rn-import-feedback .rn-negative')
  const focused = field => part(field).evaluate(e => document.activeElement === e)
  await search.fill('Дозорный guard16')
  assert.equal(await rows.inputValue(), 'entity:guard16')
  await part('label').fill('Капитан')
  await part('hidden').check()
  await part('id').fill('ariel')
  await search.fill('foreign')
  assert.ok(await part('preview').isDisabled())
  assert.match(await part('window').textContent(), /Stranger/)
  await search.fill('zzzz')
  assert.ok(await rows.isDisabled())
  await page.keyboard.press('Escape')
  assert.ok(await part('window').isVisible())
  assert.equal(await search.inputValue(), '')
  await search.fill('guard8')
  await part('label').fill('Лоцман')
  await search.fill('дозорный guard16')
  assert.equal(await part('label').inputValue(), 'Капитан')
  assert.ok(await part('hidden').isChecked())
  assert.equal(await part('x').inputValue(), '12')
  async function reject() {
    const [response] = await Promise.all([
      page.waitForResponse(r => r.url().endsWith('/api/exchange') &&
        r.request().headers()['content-type']?.includes('json') && r.request().postDataJSON().op === 'workshop.preview'),
      part('preview').click(),
    ])
    await note.waitFor()
    assert.equal(response.status(), 400)
    assert.deepEqual(errors.splice(0), [[400, '/api/exchange']])
    assert.equal(ops.includes('workshop.apply'), false)
  }
  await reject()
  assert.match(await note.textContent(), /ID.*занят/)
  assert.ok(await focused('id'))
  await capture('id')
  await part('id').fill('chief')
  await part('x').fill('10')
  await reject()
  assert.ok(await focused('x'))
  await part('x').fill('12')
  await part('preview').click()
  await part('apply').waitFor()
  await part('back').click()
  assert.equal(await search.inputValue(), 'дозорный guard16')
  assert.ok(await focused('preview'))
  await search.fill('guard8')
  assert.equal(await part('label').inputValue(), 'Лоцман')
  assert.ok(!await part('hidden').isChecked())
  await search.fill('guard16')
  await part('preview').click()
  await part('apply').waitFor()
  assert.ok(!ops.includes('workshop.apply'))
  assert.deepEqual(await target.boundingBox(), point)
  // Simulate a lost request before the host sees it. The next try must ask
  // for another preview. Never resend a previous confirmation token.
  await page.route('**/api/exchange', route => route.abort('failed'), { times: 1 })
  await part('apply').click()
  await note.waitFor()
  assert.equal(await part('label').inputValue(), 'Капитан')
  assert.equal(await part('id').inputValue(), 'chief')
  assert.ok(await part('hidden').isChecked())
  assert.equal(await search.inputValue(), 'guard16')
  assert.deepEqual(await target.boundingBox(), point)
  assert.equal(ops.at(-1), 'workshop.apply')
  await capture('retry')
  const state = await apply(true)
  assert.equal(state.entities.chief.label, 'Капитан')
  assert.deepEqual(state.entities.chief.position, { x: 12, y: 7 })
  assert.equal(state.entities.ariel.label, 'Лея')
  assert.equal(Object.values(state.entities).filter(r => r.label === 'Капитан').length, 1)
  assert.deepEqual(ops.slice(-3), ['workshop.apply', 'workshop.preview', 'workshop.apply'])
  assert.equal(ops.filter(op => op === 'workshop.import').length, 1)
  page.off('request', track)
  console.log('Retry · invalid type, filter, drafts, conflict, failed apply, fresh preview, single commit')
}

async function apply(duplicate = false) {
  await part('preview').click()
  await part('apply').waitFor()
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/api/exchange') &&
      r.request().headers()['content-type']?.includes('json') && r.request().postDataJSON().op === 'workshop.apply'),
    duplicate ? part('apply').evaluate(button => { button.click(); button.click() }) : part('apply').click(),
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
  const screens = [[1024, 680], [1366, 768]]
  if (!process.argv.includes('--desktop')) screens.unshift([320, 540], [390, 844])
  for (const [width, height] of screens) {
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
  await retry()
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
