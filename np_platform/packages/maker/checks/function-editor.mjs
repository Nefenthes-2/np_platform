// node --preserve-symlinks packages/maker/checks/function-editor.mjs
// PLAYWRIGHT_PATH and BROWSER_PATH can point to local installations.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { inspect, parse } from '../../../desktop/inspect.js'
import { makerPage as desktopFile } from '../../../desktop/protocol.js'
import { compileProject, formatLambda } from '../../../script.js'
import { buildProject, decodeProject, encodeProject } from '../../project/index.js'
import { newProject } from '../model.js'

export async function checkFunctions({ page }) {
  const viewport = page.viewportSize()
  await page.setViewportSize({ width: 1024, height: 680 })
  const $ = selector => page.locator(selector)
  const press = name => $('[data-maker="' + name + '"]').click()
  const top = () => $('dialog[open]').last()
  const field = label => top().getByLabel(label, { exact: true })
  const open = name => $('[data-function="' + name + '"] .mk-item').click()
  const param = i => top().locator('[data-param-index="' + i + '"]')
  const source = () => page.evaluate(() => maker.source())
  const load = value => page.evaluate(s => maker.load(s), value)
  const wait = n => page.waitForFunction(count =>
    document.querySelectorAll('dialog[open]').length === count &&
    !document.querySelector('[data-maker="inspect"]').textContent.includes('…'), n)
  const apply = async n => { await top().locator('button[type="submit"]').click(); await wait(n) }
  const cancel = async n => { await page.keyboard.press('Escape'); await wait(n) }
  const visual = () => top().getByRole('button', { name: 'Редактор формулы', exact: true }).click()
  const layout = async () => {
    const issues = await page.evaluate(() => [...document.querySelectorAll(
      '.mk-main,.mk-modal-body,.mk-function-signature,.mk-function-param,.mk-modal-foot')]
      .filter(node => node.scrollWidth > node.clientWidth + 2).map(node => node.className))
    assert.deepEqual(issues, [])
  }
  const choose = async (target, all) => {
    await $('[data-formula="field"]').click()
    const names = await $('[data-formula-field]').evaluateAll(nodes => nodes.map(n => n.dataset.formulaField))
    if (all) assert.deepEqual(names, all)
    await $('[data-formula-field="' + target + '"]').click()
  }
  const shop = newProject('Лавка', 'market')
  shop.rules.types.Товар = { fields: { цена: 120, скидка: 20 } }
  shop.campaign.entities = { мел: { type: 'Товар' } }
  shop.campaign.scene.participants = ['мел']
  await load(shop)
  await press('common-rules')
  await press('add-function')
  await field('Имя функции').fill('соСкидкой')
  for (const [i, name] of ['скидка', 'цена'].entries()) {
    await press('add-function-param')
    await param(i).getByLabel('Имя параметра').fill(name)
  }
  await param(1).getByLabel('Параметр выше').click()
  await visual()
  await $('[data-formula-op="-"]').click()
  assert.equal(await $('[data-formula="dice"]').count(), 0)
  await choose('цена', ['цена', 'скидка'])
  await choose('скидка')
  await apply(2)
  await layout()
  assert.deepEqual(await source(), shop)
  await apply(1)
  const definition = (await source()).rules.functions.соСкидкой
  assert.deepEqual(Object.keys(definition.params), ['цена', 'скидка'])
  assert.equal(definition.calc, 'цена - скидка')
  await open('соСкидкой')
  await field('Формула функции').fill('0')
  await cancel(1)
  assert.deepEqual((await source()).rules.functions.соСкидкой, definition)
  await cancel(0)

  await $('.mk-main').getByRole('button', { name: 'Формула', exact: true }).click()
  await field('Имя поля').fill('итог')
  await visual()
  await $('[data-formula="project"]').click()
  await $('[data-formula-op="call:соСкидкой"]').click()
  await choose('self.цена')
  await choose('self.скидка')
  await apply(1)
  await apply(0)
  const ready = await source()
  const world = compileProject(buildProject(decodeProject(encodeProject(ready))).script)
  assert.equal(world.get('мел', 'итог'), 100)
  world.set('мел', 'скидка', 35)
  assert.equal(world.get('мел', 'итог'), 85)
  await press('common-rules')
  await press('function-remove')
  await cancel(1)
  assert.deepEqual(await source(), ready)
  await press('function-remove')
  await apply(1)
  assert.equal((await source()).rules.functions, undefined)
  await cancel(0)
  await press('undo')
  await wait(0)
  assert.deepEqual(await source(), ready)

  const outpost = decodeProject(await readFile(new URL('../../../examples/outpost.json', import.meta.url)), 'outpost.json')
  const old = outpost.rules.functions.свободно.when
  const long = 'ПредельныйЗапасСнаряжения'.repeat(7)
  outpost.rules.functions[long] = { params: { [long]: 'Number' }, calc: long }
  await load(outpost)
  await press('rules')
  await press('common-rules')
  await open(long)
  await layout()
  await apply(1)
  await open('свободно')
  assert.equal(await field('Вид функции').inputValue(), 'when')
  assert.equal(await field('Тип результата').isDisabled(), true)
  await layout()
  await top().locator('[data-visual="predicate"]').click()
  await $('[data-formula-path="root"]').waitFor()
  await apply(2)
  await apply(1)
  assert.equal(JSON.stringify(await source()), JSON.stringify(outpost))
  await open('свободно')
  const changed = '(' + old + ') && x != 7'
  await field('Условие функции').fill(changed)
  await apply(1)
  const expected = structuredClone(outpost)
  expected.rules.functions.свободно.when = changed
  assert.equal(JSON.stringify(await source()), JSON.stringify(expected))
  buildProject(expected)
  await cancel(0)
  if (viewport) await page.setViewportSize(viewport)
}

async function standalone() {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
  const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_PATH || undefined })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(7000)
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    const shell = '<!doctype html><html lang="ru"><meta charset="utf-8"><link rel="stylesheet" href="/desktop/theme.css">' +
      '<link rel="stylesheet" href="/packages/maker/style.css"><body><header class="np-head">NP Maker</header>' +
      '<main><section id="maker"></section></main>'
    await page.route('**/*', async route => {
      const { origin, pathname } = new URL(route.request().url())
      if (origin !== 'http://np.test') return route.abort()
      if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: shell })
      const response = await desktopFile({ url: 'np://desktop' + pathname, method: 'GET' })
      if (!response.ok) errors.push('Не загружается ' + pathname)
      return route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers),
        body: Buffer.from(await response.arrayBuffer()) })
    })
    await page.exposeFunction('inspectSource', inspect)
    await page.exposeFunction('parseSource', parse)
    await page.exposeFunction('formatSource', formatLambda)
    await page.goto('http://np.test/')
    await page.evaluate(async () => {
      const { mountMaker } = await import('/packages/maker/view.js')
      window.maker = mountMaker(document.querySelector('#maker'), {
        inspect: window.inspectSource, parse: window.parseSource, format: window.formatSource,
      })
    })
    await checkFunctions({ page })
    assert.deepEqual(errors, [])
    console.log('NP Maker · функции, вызов в поле, отмена и «Заслон» · OK')
  } finally { await browser.close() }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await standalone()
