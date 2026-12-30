// Standalone AC01. Serve only local modules, isolate all project files.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { inspect, parse } from '../../../desktop/inspect.js'
import { formatLambda } from '../../../script.js'
import { buildProject, decodeProject, encodeProject, exportEntity, importEntity, readEntity,
  readProject, upgradePacks, writeProject } from '../../project/index.js'
import { folder, sample } from '../../project/spec/sample.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const root = new URL('../../../', import.meta.url)
const shell = '<!doctype html><html lang="ru"><meta charset="utf-8"><link rel="stylesheet" href="/desktop/theme.css">' +
  '<link rel="stylesheet" href="/packages/maker/style.css"><body><header class="np-head">NP Maker</header>' +
  '<main><section id="maker"></section></main></body></html>'

async function serve(route) {
  const { origin, pathname } = new URL(route.request().url())
  if (origin !== 'https://maker.test') return route.abort()
  if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: shell, headers: {
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data: 'self'",
  } })
  if (!/^\/(?:packages\/(?:maker|shared)\/[\w-]+\.(?:js|css)|packages\/engine\/(?:vision|grid|wilderness|generator-placement)\.js|packages\/project\/(?:generators|blank-type|src\/checks)\.js|desktop\/theme\.css)$/.test(pathname)) return route.abort()
  await route.fulfill({ contentType: pathname.endsWith('.js') ? 'text/javascript' : 'text/css',
    body: await readFile(new URL(pathname.slice(1), root)) })
}

test('AC01 · edit access, inherit, fill a blank and reopen an independent project', async t => {
  const tmp = await folder(t), path = join(tmp, 'draft'), file = join(tmp, 'vika.npent')
  const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_PATH })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1024, height: 680 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message) })
  await page.route('**/*', serve)
  const methods = {
    inspect, parse, format: formatLambda, importEntity, pickEntity: () => readEntity(file),
    async exportEntity(source, id) { await exportEntity(file, source, id); return true },
    async saveDraft(source) { await writeProject(path, source); return { path } },
  }
  await page.exposeFunction('bridge', (key, ...args) => methods[key](...args))
  await page.goto('https://maker.test/')
  await page.evaluate(async keys => {
    const { mountMaker } = await import('/packages/maker/view.js')
    const api = Object.fromEntries(keys.map(key => [key, (...args) => window.bridge(key, ...args)]))
    window.maker = mountMaker(document.querySelector('#maker'), api)
  }, Object.keys(methods))

  const by = key => page.locator('[data-maker="' + key + '"]')
  const press = key => by(key).click()
  const modal = () => page.locator('dialog[open]').last()
  const access = key => modal().locator('[data-access="' + key + '"]')
  const source = () => page.evaluate(() => maker.source())
  const tick = async (count = 0) => {
    await page.waitForFunction(n => document.querySelectorAll('dialog[open]').length === n &&
      !document.querySelector('[data-maker=inspect]').textContent.includes('…'), count)
    assert.equal(await by('inspect').textContent(), 'Проверить')
  }
  const load = async doc => { await page.evaluate(s => maker.load(s), doc); await tick() }
  const ok = () => modal().locator('button[type=submit]').click()
  const submit = async count => { await ok(); await tick(count) }
  const mini = async label => {
    const button = page.locator('button[aria-label="' + label + '"]')
    assert.equal(await button.evaluate(el => el.dataset.npHint || el.getAttribute('aria-label')), label)
    await button.click()
  }
  const fits = async () => {
    assert.deepEqual(await modal().locator('.mk-modal-body,.mk-access,.mk-access-note').evaluateAll(nodes =>
      nodes.filter(n => n.clientWidth && n.scrollWidth > n.clientWidth + 2).map(n => n.className)), [])
  }
  const doc = sample()
  const ui = doc.campaign.ui
  ui.parameters = [{ id: 'вика', field: 'опыт', label: 'Опыт', hint: 'У причала' }]
  ui.entities['письмо.1'] = { ownerField: 'owner', visibility: 'owner' }
  const profile = { visibility: 'protected', team: 'Запад', inventoryVisibility: 'private',
    description: '  Страж\n<img src=x>  ' }
  await load(doc)
  await press('entities')
  await page.locator('[data-entity="вика"]').click()
  const open = () => page.getByRole('button', { name: 'Карточка и доступ', exact: true }).click()
  await open()
  assert.equal(await access('inventory').inputValue(), '')
  assert.match(await modal().innerText(), /По умолчанию вещи видят/)
  await access('entity').selectOption(profile.visibility)
  await access('inventory').selectOption(profile.inventoryVisibility)
  await access('description').fill(profile.description)
  await access('team').fill(' Запад')
  await ok()
  assert.match(await modal().locator('[role=alert]').innerText(), /от 1 до 80/)
  assert.deepEqual(await source(), doc)
  await access('team').fill(profile.team)
  await fits()
  await submit()
  const updated = { ...ui.entities.вика, ...profile }
  assert.deepEqual((await source()).campaign.ui.entities.вика, updated)
  assert.equal(await page.locator('.mk-access-preview').textContent(), profile.description)
  assert.equal(await page.locator('.mk-access-preview img').count(), 0)
  await press('undo')
  await tick()
  assert.deepEqual(await source(), doc)
  await press('redo')
  await tick()
  await mini('Видимость · заметка')
  assert.match(await modal().innerText(), /Из нижнего слоя · Только ГМу/)
  await access('field').selectOption('protected')
  await submit()
  await press('rules')
  await page.locator('[data-type="Работник"]').click()
  await mini('Подпись и видимость · заметка')
  assert.equal(await access('field').inputValue(), 'private')
  await submit()
  await page.locator('[data-type="Курьер"]').click()
  await mini('Видимость действия · Идти')
  await access('action').selectOption('owner')
  await submit()
  await page.locator('[data-action="Идти"] .mk-item').click()
  assert.equal(await access('action').inputValue(), 'owner')
  await access('action').selectOption('protected')
  await submit()
  await press('campaign')
  await page.locator('[data-campaign=parameters]').click()
  await page.locator('[data-parameter="0"] .mk-item').click()
  await access('field').selectOption('private')
  await submit()
  const changed = (await source()).campaign.ui
  assert.deepEqual(changed.actions.Идти, { ...ui.actions.Идти, visibility: 'protected' })
  assert.deepEqual(changed.parameters, ui.parameters)
  assert.equal(changed.fields.Курьер.опыт.visibility, 'private')
  assert.equal(changed.fields.Курьер.заметка.visibility, 'protected')
  assert.deepEqual(changed.fields.Работник, ui.fields.Работник)
  assert.deepEqual(changed.entities['письмо.1'], ui.entities['письмо.1'])
  await page.locator('[data-campaign=privacy]').click()
  await mini('Карточка и доступ · вика')
  assert.equal(await access('description').inputValue(), profile.description)
  await submit()
  await press('entities')
  await page.locator('[data-entity="вика"]').click()
  await press('save-template')
  await submit()
  await press('entity-library')
  await press('template-access')
  await access('team').fill('Восток')
  await submit(1)
  await modal().locator('button[aria-label="Закрыть"]').first().click()
  await tick()
  assert.deepEqual((await source()).campaign.templates[0].ui, { ...updated, team: 'Восток' })
  await press('empty-entity')
  await modal().locator('.mk-access-details > summary').click()
  await access('entity').selectOption('private')
  await access('team').fill('Юг')
  await submit()
  await page.locator('[data-entity=empty_0]').click()
  await press('fill-entity')
  await modal().locator('[data-library-tab=templates]').click()
  await modal().locator('[data-library-entry=template_0]').click()
  await press('use-sample')
  assert.equal(await access('entity').inputValue(), 'private')
  assert.equal(await access('inventory').inputValue(), 'private')
  assert.equal(await access('team').inputValue(), 'Юг')
  await access('inventory').selectOption('owner')
  await fits()
  await submit()
  const copy = (await source()).campaign.ui.entities.empty_0
  assert.equal(copy.team, 'Юг')
  assert.equal(copy.description, profile.description)
  assert.equal(copy.visibility, 'private')
  assert.equal(copy.inventoryVisibility, 'owner')
  await page.locator('[data-entity="вика"]').click()
  await press('export-entity')
  await page.waitForFunction(() => !document.querySelector('[data-maker=export-entity]').disabled)
  const exported = await readEntity(file)
  assert.equal(exported.inventoryVisibility, 'private')
  await press('import-entity')
  await modal().getByLabel('Новый ID сущности', { exact: true }).fill('Копия')
  await access('team').fill('Север')
  await submit()
  assert.deepEqual(await readEntity(file), exported)
  const saved = await source()
  assert.equal(saved.campaign.ui.entities.Копия.team, 'Север')
  assert.equal(saved.campaign.ui.entities.Копия.description, profile.description)
  assert.deepEqual(saved.campaign.ui.entities.вика, updated)
  await press('save')
  await page.waitForFunction(() => !maker.dirty())
  const reopened = decodeProject(encodeProject(await readProject(path)))
  assert.deepEqual(reopened, saved)
  assert.equal(buildProject(saved).id, buildProject(reopened).id)
  await page.setViewportSize({ width: 1366, height: 768 })
  await load(reopened)
  await press('entities')
  await page.locator('[data-entity=empty_0]').click()
  await open()
  assert.equal(await access('team').inputValue(), 'Юг')
  await fits()
  await submit()
  assert.deepEqual(await source(), saved)

  const layered = upgradePacks(doc).upgraded
  layered.packs.push({ id: 'права', version: '1', format: 2, ui: { entities: { вика: profile } } })
  await load(layered)
  await press('entities')
  await page.locator('[data-entity="вика"]').click()
  await open()
  assert.equal(await access('entity').inputValue(), '')
  assert.match(await modal().innerText(), /Из нижнего слоя · Команде и владельцу/)
  await access('entity').selectOption('private')
  await submit()
  assert.deepEqual((await source()).campaign.ui.entities.вика, { ...ui.entities.вика, visibility: 'private' })
  await open()
  await access('entity').selectOption('')
  await submit()
  assert.deepEqual(await source(), layered)
  assert.deepEqual(errors, [])
})
