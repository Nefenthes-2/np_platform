// Real Maker and archive codecs. Only the file chooser is replaced, and
// the two exported files stay in memory. All module requests are local.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import test from 'node:test'
import { inspect } from '../../../desktop/inspect.js'
import { inspectPacks } from '../../../desktop/pack-inspector.js'
import { decodeEntity, decodePack, encodeEntity, encodePack, upgradePacks } from '../../project/index.js'
import { makePack } from '../../project/src/make-pack.js'
import { sample } from '../../project/spec/sample.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const root = new URL('../../../', import.meta.url)
const app = 'https://maker.test'
const html = '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/desktop/theme.css">' +
  '<link rel="stylesheet" href="/packages/maker/style.css"><header class="np-head">NP Maker</header>' +
  '<main><section id="maker"></section></main>'

async function serve(route) {
  const { origin, pathname } = new URL(route.request().url())
  if (origin !== app) return route.abort()
  if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: html })
  if (!/^\/(?:packages\/[\w/-]+\.(?:js|css)|desktop\/theme\.css)$/.test(pathname)) return route.abort()
  return route.fulfill({ contentType: pathname.endsWith('.js') ? 'text/javascript' : 'text/css',
    body: await readFile(new URL(pathname.slice(1), root)) })
}

test('Personal item exports can be cancelled before the bridge, or confirmed once', async t => {
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1024, height: 680 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(5000)
  const errors = [], entities = [], packs = []
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message) })
  await page.route('**/*', serve)
  const methods = {
    inspect, inspectPacks, makePack,
    exportEntity(doc, id) { entities.push(decodeEntity(encodeEntity(doc, id))); return true },
    exportPack(pack) { packs.push(decodePack(encodePack(pack))); return { path: pack.id + '.nppack' } },
  }
  await page.exposeFunction('bridge', (key, ...args) => methods[key](...args))
  await page.goto(app)
  await page.evaluate(async keys => {
    const { mountMaker } = await import('/packages/maker/view.js')
    const api = Object.fromEntries(keys.map(key => [key, (...args) => window.bridge(key, ...args)]))
    window.maker = mountMaker(document.querySelector('#maker'), api)
  }, Object.keys(methods))

  const press = key => page.locator('[data-maker="' + key + '"]').click()
  const pack = key => page.locator('[data-pack="' + key + '"]')
  const ready = () => page.locator('[data-pack=manager][data-ready=true]:not(:has(form[inert]))').waitFor()
  const warning = kind => page.locator('dialog[open][data-export-access="' + kind + '"]')
  async function load(doc) {
    await page.evaluate(value => maker.load(value), doc)
    await page.waitForFunction(() => document.querySelector('[data-maker=inspect]').textContent === 'Проверить')
  }
  async function verify(modal) {
    await modal.waitFor()
    assert.equal(await modal.locator('button:focus').textContent(), 'Вернуться')
    assert.ok(await modal.evaluate(dialog => {
      const area = dialog.getBoundingClientRect()
      const body = dialog.querySelector('.mk-modal-body')
      return area.bottom <= innerHeight && area.right <= innerWidth && body.scrollWidth <= body.clientWidth + 1
    }))
  }
  const exportReady = () => page.locator('[data-maker=export-entity]:enabled').waitFor()
  const letter = 'письмо.1'
  const doc = upgradePacks(sample()).upgraded
  doc.packs.push({ format: 2, id: 'посылки', version: '1', requires: [{ id: 'персонажи' }],
    entities: { [letter]: doc.campaign.entities[letter] } })
  delete doc.campaign.entities[letter]
  doc.packs.push({ format: 2, id: 'почта', version: '1', ui: { entities: {
    вика: { inventoryVisibility: 'private' }, [letter]: { ownerField: 'owner' },
  } } })
  await load(doc)
  await press('entities')
  await page.locator('[data-entity="' + letter + '"]').click()
  const entityWarning = warning('npent')
  await press('export-entity')
  await verify(entityWarning)
  assert.match(await entityWarning.innerText(), /могут увидеть все игроки/)
  assert.equal(entities.length, 0)
  await page.keyboard.press('Escape')
  await exportReady()
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.maker), 'export-entity')
  assert.equal(entities.length, 0)
  await press('export-entity')
  await entityWarning.getByText('Вернуться').click()
  await exportReady()
  assert.equal(entities.length, 0)
  await press('export-entity')
  await entityWarning.getByText('Продолжить экспорт').click()
  await page.locator('.mk-toast').filter({ hasText: 'Сохранена заготовка' }).waitFor()
  await exportReady()
  assert.equal(entities.length, 1)
  assert.equal(entities[0].ownerField, undefined)
  assert.equal(entities[0].relations.owner, 'вика')
  await page.locator('[data-entity="вика"]').click()
  await press('export-entity')
  await exportReady()
  assert.equal(entities[1].inventoryVisibility, 'private')

  await press('campaign')
  await page.locator('[data-campaign=packs]').click()
  await pack('open').click()
  await ready()
  const packWarning = warning('nppack')
  await page.locator('[data-pack-id="посылки"]').click()
  await pack('export').click()
  await verify(packWarning)
  await page.keyboard.press('Escape')
  await ready()
  assert.equal(packs.length, 0)
  const choose = id => page.locator('[data-pack-choice="' + id + '"]')
  const notice = pack('owner-notice')
  const add = async () => {
    await page.locator('.mk-pack-create button[type=submit]').click()
    await page.locator('.mk-pack-create').waitFor({ state: 'detached' })
    await ready()
  }
  await pack('from').click()
  await choose(letter).check()
  await notice.waitFor()
  assert.match(await notice.textContent(), /вика/)
  assert.ok(await notice.evaluate(node => {
    const body = node.closest('.mk-modal-body').getBoundingClientRect()
    const warning = node.getBoundingClientRect()
    return warning.top >= body.top && warning.bottom <= body.bottom + 1
  }), 'The hint must be visible while selecting the item')
  await choose('вика').check()
  await notice.waitFor({ state: 'hidden' })
  await choose('вика').uncheck()
  await notice.waitFor()
  await add()
  await pack('export').click()
  await verify(packWarning)
  assert.match(await packWarning.innerText(), /письмо\.1 → вика/)
  await packWarning.getByText('Вернуться').click()
  await ready()
  assert.equal(await page.evaluate(() => document.activeElement?.dataset.pack), 'export')
  assert.equal(packs.length, 0)
  await pack('export').click()
  await page.keyboard.press('Escape')
  await ready()
  assert.equal(packs.length, 0)
  await pack('export').click()
  await packWarning.getByText('Продолжить экспорт').click()
  await page.locator('.mk-pack-notice').filter({ hasText: 'Пакет сохранён' }).waitFor()
  await ready()
  assert.equal(packs.length, 1)
  assert.equal(packs[0].ui.entities[letter].ownerField, 'owner')
  assert.equal(packs[0].entities.вика, undefined)

  await page.setViewportSize({ width: 1366, height: 768 })
  await pack('from').click()
  await choose(letter).check()
  await choose('вика').check()
  await add()
  await pack('export').click()
  await ready()
  assert.equal(packs.length, 2)
  assert.equal(packs[1].ui.entities.вика.inventoryVisibility, 'private')
  await page.keyboard.press('Escape')
  assert.deepEqual(await page.evaluate(() => maker.source()), doc)
  assert.equal(await page.evaluate(() => maker.dirty()), false)

  // Keep the text accurate for an already restricted card. Switching off
  // the binding layer leaves an ordinary relation with the same name.
  const restricted = structuredClone(doc)
  restricted.campaign.ui.entities[letter] = { visibility: 'owner', label: 'Длинное имя '.repeat(19) }
  await load(restricted)
  await press('entities')
  await page.locator('[data-entity="письмо.1"]').click()
  await press('export-entity')
  await verify(entityWarning)
  assert.match(await entityWarning.innerText(), /доступ к вещи может измениться/)
  assert.doesNotMatch(await entityWarning.innerText(), /все игроки/)
  await entityWarning.getByText('Вернуться').click()
  assert.equal(entities.length, 2)
  restricted.pack_settings = { почта: { enabled: false } }
  await load(restricted)
  await press('entities')
  await page.locator('[data-entity="письмо.1"]').click()
  await press('export-entity')
  await exportReady()
  assert.equal(entities.length, 3)
  assert.equal(entities[2].visibility, 'owner')
  assert.deepEqual(errors, [])
})
