// Standalone game QA. Every run opens a private local server and a disposable browser.
import { strict as assert } from 'node:assert'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: { web: { type: 'string' }, only: { type: 'string' } } })
const { serveRunner } = await import(values.web
  ? pathToFileURL(resolve(values.web, 'web/server.js')) : new URL('../web/server.js', import.meta.url))
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const shots = process.env.NP_SCREENSHOTS
if (shots) await mkdir(shots, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_PATH || undefined })
const service = await serveRunner({ port: 0 })
const errors = []
const control = id => '[data-runner="' + id + '"]'
const cell = (x, y) => '[data-cell="' + x + ',' + y + '"]'
const idle = p => p.evaluate(() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(() => ok()))))

async function client(width, height) {
  const page = await browser.newPage({ viewport: { width, height }, locale: 'ru-RU' })
  page.setDefaultTimeout(14000)
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message) })
  page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + new URL(r.url()).pathname) })
  const at = sel => page.locator(sel).first()
  const click = sel => at(sel).click()
  const btn = name => page.getByRole('button', { name, exact: true })
  const response = method => page.waitForResponse(r => r.url().endsWith('/api/' + method))
  const shot = async (name, ...selectors) => {
    if (!shots || width !== 1366) return
    await idle(page)
    const points = []
    for (const selector of selectors) {
      const r = await (typeof selector === 'string' ? at(selector) : selector).boundingBox()
      assert.ok(r && r.x >= 0 && r.y >= 0 && r.x + r.width <= width + 1 &&
        r.y + r.height <= height + 1, selector + ' outside ' + name)
      points.push(r)
    }
    await page.mouse.move(1, 1)
    await page.screenshot({ path: join(shots, name + '.png') })
    if (points.length) await writeFile(join(shots, name + '.json'), JSON.stringify(points))
  }
  async function launch(key, practice = false) {
    await page.goto(service.url)
    await click('[data-story="' + key + '"]')
    const chapter = key === 'crossing' ? 'trip' : practice ? 'gate' : 'detour'
    await shot(chapter + '-shelf', '[data-story="' + key + '"]', '[data-operation="' + (practice ? 'practice' : 'play') + '"]')
    const result = response(practice ? 'practice' : 'example')
    await click('[data-operation="' + (practice ? 'practice' : 'play') + '"]')
    const { status } = await (await result).json()
    assert.equal(status.view.role, practice ? 'player' : 'gm')
    await at('.rn-sheet .rn-profile').waitFor()
    await idle(page)
    return status
  }
  async function submit(fn) {
    const [r] = await Promise.all([response('dispatch'), fn()])
    const { result, status } = await r.json()
    assert.ok(result.ok, JSON.stringify(result))
    await page.locator('.rn-game[aria-busy]').waitFor({ state: 'hidden' })
    await idle(page)
    return status
  }
  return { page, at, click, btn, shot, launch, submit }
}

async function trip({ page, at, click, btn, shot, launch, submit }) {
  const before = await launch('crossing')
  await shot('trip-a', control('tools'))
  await click(control('tools'))
  await shot('trip-b', control('excursion'))
  await click(control('excursion'))
  const get = name => page.getByLabel(name, { exact: true }).first()
  const seed = get('Код карты')
  assert.ok(await get('Сетка').isDisabled())
  await get('Местность').selectOption('forest')
  await get('Размер').selectOption('medium')
  await seed.fill('Сосны')
  const digest = () => at('.rn-trip-canvas').evaluate(node => node.toDataURL())
  const first = await digest()
  await click(control('reroll'))
  assert.ok(first !== await digest())
  await seed.fill('Сосны')
  assert.ok(first === await digest())
  await click('[data-trip-actor="ira"]')
  await click('[data-trip-actor="lev"]')
  assert.ok(await at(control('openTrip')).isDisabled())
  await click('[data-trip-actor="ira"]')
  await click('[data-trip-actor="lev"]')
  const dialog = at('.rn-trip .rn-dialog-body')
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  await shot('trip-c', get('Местность'), seed, control('reroll'), control('openTrip'))
  const next = await submit(() => click(control('openTrip')))
  assert.equal(next.excursion.options.seed, 'Сосны')
  assert.equal(next.view.map.tiles.length, 17)
  assert.equal(next.view.map.tiles[0].length, 27)
  assert.equal(next.view.name, next.excursion.title)
  await shot('trip-d', control('tools'))
  await click(control('tools'))
  await click(control('excursion'))
  await at('.rn-trip-site').waitFor()
  assert.equal(await page.locator('.rn-trip-site').count(), 3)
  await shot('trip-e', '.rn-trip-site', btn('К кампании'))
  await btn('К кампании').click()
  await btn('Остаться').click()
  await btn('К кампании').click()
  await shot('trip-f', btn('Завершить вылазку'))
  const after = await submit(() => btn('Завершить вылазку').click())
  assert.notEqual(after.view.sessionId, before.view.sessionId)
  assert.deepEqual({ ...after.view, sessionId: before.view.sessionId }, before.view)
  await page.keyboard.press('Escape')
}

// GM on an authored mixed atlas. A fresh scouting session has revision
// zero but still holds a full campaign. Replacing it always asks first.
async function detour({ page, at, click, shot, launch, btn, submit }) {
  page.setDefaultTimeout(20000)
  const home = await launch('tidegate')
  await click(control('tools'))
  await click(control('excursion'))
  const get = name => page.getByLabel(name, { exact: true }).first()
  assert.ok(await get('Сетка').isEnabled())
  await get('Сетка').selectOption('hex')
  await get('Местность').selectOption('ruins')
  await get('Размер').selectOption('small')
  await get('Код карты').fill('Арка')
  await get('Туман войны с памятью').uncheck()
  await shot('trip-hex', get('Сетка'), get('Туман войны с памятью'), control('openTrip'))
  const side = await submit(() => click(control('openTrip')))
  assert.equal(side.view.map.grid,'hex')
  assert.equal(side.view.map.fog,undefined)
  assert.equal(side.view.revision,0)
  assert.ok(!side.portraits.riverArt && !side.portraits.courtArt)
  const [download] = await Promise.all([page.waitForEvent('download'),click(control('save'))])
  assert.match(download.suggestedFilename(),/Ворота прилива.*вылазка.*\.npsave$/)
  const file = { name:download.suggestedFilename(), mimeType:'application/octet-stream',
    buffer:await readFile(await download.path()) }
  const load = async () => {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'),click(control('load'))])
    await chooser.setFiles(file)
    await btn('Продолжить').waitFor()
  }
  await load()
  assert.match(await at('dialog[open]').innerText(),/приостановленная кампания/)
  await shot('trip-caution', btn('Отмена'))
  await btn('Отмена').click()
  const { x, y } = side.excursion.sites[0]
  const walk = '.rn-quick [data-action="Идти"]'
  await click(walk)
  await click(cell(x, y))
  const go = '.rn-picker .rn-primary:enabled'
  await at(go).waitFor()
  await shot('trip-point',walk,cell(x,y),go)
  const moved = await submit(() => click(go))
  assert.deepEqual(moved.view.entities.ira.position,{ x,y })
  const inspect = '.rn-quick [data-action="Осмотреть"]'
  await click(inspect)
  const accept = '.rn-picker .rn-primary:enabled'
  await at(accept).waitFor()
  await shot('trip-look',inspect,accept)
  const looked = await submit(() => click(accept))
  assert.equal(looked.view.entities.ira.fields.осмотры,1)
  await shot('trip-save',control('save'),control('load'))
  await load()
  const [res] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/api/restore')), btn('Продолжить').click(),
  ])
  const { status } = await res.json()
  assert.equal(status.view.entities.ira.fields.осмотры,0)
  assert.equal(status.excursion.options.seed,'Арка')
  assert.deepEqual(status.excursion.sites, side.excursion.sites)
  assert.notEqual(status.view.sessionId,side.view.sessionId)
  await idle(page)
  await click(control('tools'))
  await click(control('excursion'))
  await btn('К кампании').click()
  const back = await submit(() => btn('Завершить вылазку').click())
  assert.deepEqual({ ...back.view, sessionId:home.view.sessionId },home.view)
  await at('.rn-map-background').evaluate(image => image.decode())
  assert.equal(await at('.rn-map-background').evaluate(image => image.naturalWidth),1672)
}

async function tidegate({ page, at, click, shot, launch, submit }) {
  page.setDefaultTimeout(25000)
  const before = await launch('tidegate', true)
  const background = '.rn-map-background'
  const quick = id => '.rn-quick [data-action="' + id + '"]'
  const confirm = control('confirmTarget') + ':enabled'
  const restored = status => {
    assert.equal(status.view.map.grid, undefined)
    assert.equal(status.view.map.background, 'riverArt')
    assert.ok(status.portraits.riverArt)
    assert.ok(!status.portraits.courtArt)
  }
  async function fit(w, h, x) {
    await at(background).waitFor()
    await at(background).evaluate(image => image.decode())
    assert.deepEqual(await at(background).evaluate(image => [image.naturalWidth, image.naturalHeight]), [w,h])
    const viewport = await at('.rn-sea').boundingBox()
    for (let i=0; i<10; i++) {
      const r = await at(background).boundingBox()
      if (r.width <= viewport.width + 2 && r.height <= viewport.height + 2) break
      await click(control('zoomOut'))
      await idle(page)
    }
    await at(cell(x, w === 4096 ? 4 : 8)).waitFor()
    await idle(page)
  }
  async function choose(x,y,name,shotId) {
    const order = '[data-context-action="' + name + '"]:enabled'
    await at(cell(x,y)).click({ button: 'right' })
    await at(order).waitFor()
    if (shotId) await shot(shotId, cell(x,y), order)
    await click(order)
    await at(confirm).waitFor()
    if (name==='Идти' && shotId==='gate-b') {
      // Total price and final balance differ on this 17-step journey.
      assert.match(await at('.rn-aim-label').textContent(), /Цена пути · Силы 17/)
      assert.match(await at('.rn-picker .rn-move-hint').textContent(), /После каждого шага силы возвращаются/)
      await shot('gate-order', confirm)
    }
    if (name==='Манёвр') {
      const label = await at('.rn-aim-label').textContent()
      assert.doesNotMatch(label, /Цена пути/)
      assert.match(label, /Силы −2/)
    }
    return submit(() => click(confirm))
  }
  async function action(name, shotId) {
    await click(quick(name))
    const button = '.rn-picker .rn-primary:enabled'
    await at(button).waitFor()
    if (shotId) await shot(shotId, quick(name), button)
    return submit(() => click(button))
  }
  restored(before)
  await fit(1672,941,20)
  await shot('gate-a', cell(3,8), cell(20,8), control('zoomOut'))
  const far = await choose(20,8,'Идти','gate-b')
  assert.equal(far.view.entities.ira.fields.силы,4)
  assert.deepEqual(far.view.entities.ira.position,{x:20,y:8})
  const arrived = await action('Войти','gate-c')
  assert.equal(arrived.view.mode.id,'Fight')
  assert.equal(arrived.view.map.background,'courtArt')
  assert.equal(arrived.view.map.grid,'hex')
  assert.ok(arrived.portraits.courtArt && !arrived.portraits.riverArt)
  await fit(4096,2365,9)
  // A combat hotkey only previews one actual hex neighbor. Escape is free.
  const keys = async (rows, show) => {
    for (const [key,x,y] of rows) {
      await page.keyboard.press(key)
      await at(cell(x,y)+'.rn-target').waitFor({ timeout: 7000 })
      const go = '.rn-picker .rn-primary:enabled'
      await at(go).waitFor()
      if (show && key==='KeyE') await shot('gate-keys',cell(x,y),go)
      await page.keyboard.press('Escape')
      await at('.rn-picker').waitFor({ state:'hidden' })
    }
  }
  await shot('gate-d',cell(3,4),cell(5,4),cell(9,4))
  await keys([['KeyE',3,3],['KeyQ',2,3],['KeyZ',2,5]],true)
  const moved = await choose(5,4,'Манёвр')
  assert.equal(moved.view.entities.ira.fields.силы,2)
  const shot1 = await choose(9,4,'Выстрел','gate-e')
  assert.equal(shot1.view.entities.ira.fields.силы,0)
  assert.equal(shot1.view.entities.watch.fields.печать,3)
  await shot('gate-f',control('endTurn'))
  const turn = await submit(() => click(control('endTurn')))
  assert.equal(turn.view.turns.current,'lev')
  await shot('gate-g',cell(3,5),cell(5,5),cell(9,4))
  await keys([['KeyE',4,4],['KeyQ',3,4],['KeyZ',3,6],['KeyC',4,6]])
  await choose(5,5,'Манёвр')
  const gone = await choose(9,4,'Выстрел')
  assert.equal(gone.view.entities.watch,undefined)
  assert.ok(!gone.portraits.panel)
  const returned = await action('Выйти','gate-h')
  restored(returned)
  assert.equal(returned.view.mode.id,'Travel')
  await fit(1672,941,30)
  await shot('gate-i',cell(30,7))
  const near = await choose(30,7,'Идти')
  const active = ['ira','lev'].find(id => near.view.entities[id].position.x===30)
  assert.ok(active)
  const end = await action('Открыть','gate-j')
  assert.match(end.view.entities[active].fields.задача,/Ворота открыты/)
  await shot('gate-k','.rn-sheet .rn-profile')
}

try {
  const cases = { trip, tidegate, detour }
  if (values.only && !cases[values.only]) throw Error('Unknown case')
  for (const [name, run] of Object.entries(cases)) if (!values.only || name === values.only) {
    for (const [width, height] of [[1366, 768], [1024, 680]]) {
      const c = await client(width, height)
      try {
        await run(c)
        assert.deepEqual(errors, [])
        console.log('OK', name, width, height)
      } catch (e) {
        if (shots) await c.page.screenshot({ path: join(shots, 'failure-' + name + '-' + width + '.png') })
        throw e
      } finally { await c.page.close() }
    }
  }
} finally {
  await browser.close()
  await service.close()
}
