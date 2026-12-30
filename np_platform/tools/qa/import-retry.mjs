// node --preserve-symlinks tools/qa/import-retry.mjs [--guide-screens=<new directory>]
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { tableSamples } from '../../desktop/table-samples.js'
import { cell, table, tool } from '../../packages/runner/qa/map-table.mjs'
import { serveRunner } from './web-target.mjs'
import { lesson } from './guide-shots.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const { shot, done } = await lesson('retry', 'ir60')
const service = await serveRunner({ port: 0 })
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true })
try {
  const { page, close, commands } = await table(browser, service)
  const { traveller } = tableSamples()
  const file = { name: traveller.name, mimeType: 'application/octet-stream', buffer: traveller.bytes }
  const part = name => page.locator('[data-import="' + name + '"]')
  const go = key => part(key).click()
  const board = x => page.locator(cell(x, 7))
  const choose = page.locator('[data-context-import]')
  let confirmation = 0, uploaded = 0
  const operation = request => request.url().endsWith('/api/exchange') &&
    request.headers()['content-type']?.includes('json') && request.postDataJSON().op
  page.on('request', request => {
    const op = operation(request)
    if (op === 'workshop.apply') confirmation++
    if (op === 'workshop.import') uploaded++
  })
  async function pick(x, first) {
    await board(x).click({ button: 'right' })
    if (first) await shot(page, 'menu', choose)
    await choose.click()
    if (first) await shot(page, 'file', part('actor'))
    const [picker] = await Promise.all([page.waitForEvent('filechooser'), go('actor')])
    await picker.setFiles(file)
    await part('preview').waitFor()
    assert.equal(await part('x').inputValue(), String(x))
    assert.equal(await part('y').inputValue(), '7')
  }
  async function confirm(x) {
    const [response] = await Promise.all([
      page.waitForResponse(r => operation(r.request()) === 'workshop.apply'), go('apply'),
    ])
    const packet = await response.json()
    assert.equal(packet.result.ok, true)
    await part('window').waitFor({ state: 'detached' })
    await board(x).locator('.rn-tag').waitFor()
    return packet.status.view
  }
  const blank = page.locator('[data-operation=blank]')
  const open = page.locator('[data-blank-source=open]')
  const map = page.locator('[data-blank=map]')
  const create = page.locator('[data-blank=create]')
  await shot(page, 'start', blank)
  await blank.click()
  await open.click()
  await map.check()
  await shot(page, 'map', open, map, create)
  await create.click()
  await page.locator(tool('import')).first().waitFor()
  await shot(page, 'cell', board(10))
  await pick(10, true)
  assert.equal(await part('id').inputValue(), 'lea')
  await shot(page, 'lea', part('id'), part('place'), part('preview'))
  await go('preview')
  await shot(page, 'first', part('apply'))
  const placed = await confirm(10)
  assert.deepEqual(placed.entities.lea.position, { x: 10, y: 7 })
  await shot(page, 'second', board(11))
  await pick(11, false)
  assert.notEqual(await part('id').inputValue(), 'lea')
  await shot(page, 'name', part('label'), part('id'), part('preview'))
  await part('label').fill('Зоя')
  await part('id').fill('lea')
  await go('preview')
  const message = page.locator('.rn-import-feedback .rn-negative')
  await message.waitFor()
  assert.match(await message.textContent(), /ID.*занят/)
  assert.ok(await part('id').evaluate(e => document.activeElement === e))
  assert.equal(confirmation, 1)
  assert.equal(await board(11).locator('.rn-tag').count(), 0)
  assert.equal(await part('label').inputValue(), 'Зоя')
  await shot(page, 'conflict', part('id'), part('preview'))
  await part('id').fill('zoya')
  await go('preview')
  await shot(page, 'check', page.locator('.rn-import-summary'), part('apply'))
  const final = await confirm(11)
  assert.deepEqual(final.entities.zoya.position, { x: 11, y: 7 })
  assert.equal(final.entities.zoya.label, 'Зоя')
  assert.equal(final.entities.lea.label, 'Лея')
  assert.deepEqual(Object.keys(final.entities).sort(), ['lea', 'zoya'])
  assert.deepEqual([confirmation, uploaded], [2, 2])
  await shot(page, 'pair', board(10), board(11))
  assert.equal(commands.length, 0)
  await close()
  done()
  console.log('Import · same file twice, one rejected ID, two explicit confirmations and two figures')
} finally {
  await browser.close()
  await service.close()
}
