// A fresh web table per size, actual downloads and real image uploads.
// Pass --web=... to run against an unpacked release, including its allowlist.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { decodeGenerator } from '../desktop/generator-file.js'
import { neighbors } from '../packages/engine/grid.js'
import { generateLocation } from '../packages/engine/wilderness.js'

const { values } = parseArgs({ options: { web: { type: 'string' }, width: { type: 'string' } } })
const { serveRunner } = await import(values.web
  ? pathToFileURL(resolve(values.web, 'web/server.js')) : new URL('../web/server.js', import.meta.url))
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const shots = process.env.NP_SCREENSHOTS
if (shots) await mkdir(shots, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_PATH || undefined })
const service = await serveRunner({ port: 0 })
const key = (name, value) => '[data-' + name + '="' + value + '"]'
const runner = id => key('runner', id)
const trip = id => key('trip', id)
const tab = id => key('gen-tab', id)
const field = id => key('gen-field', id)
const act = id => key('gen-action', id)
const part = id => key('gen-part', id)
const heat = id => key('gen-heat', id)
const row = id => key('gen-row', id)
const errors = []

async function test(width, height) {
  const page = await browser.newPage({ viewport: { width, height }, locale: 'ru-RU' })
  page.setDefaultTimeout(11000)
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message) })
  page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + new URL(r.url()).pathname) })
  const at = sel => page.locator(sel).first()
  const click = sel => at(sel).click()
  const wait = sel => at(sel).waitFor()
  const set = (id, value) => at(field(id)).fill(String(value))
  const choose = (id, value) => at(field(id)).selectOption(value)
  const code = page.getByLabel('Код карты', { exact: true })
  const pause = async () => {
    await page.locator('.rn-game[aria-busy], .rn-trip-shell[aria-busy]').waitFor({ state: 'hidden' })
    await page.evaluate(() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(() => ok()))))
  }
  async function check(name, ...selectors) {
    await pause()
    const result = await page.evaluate(() => {
      const bad = Array.from(document.querySelectorAll('.rn-dialog, .rn-trip-content, .np-generator, .rn-trip-editor, .gen-columns, .gen-fields, .rn-trip-actions'))
        .filter(el => el.clientWidth && el.scrollWidth > el.clientWidth + 2)
        .map(el => el.className + ' · ' + el.clientWidth + '/' + el.scrollWidth)
      if (document.body.scrollWidth > innerWidth + 1) bad.push('body')
      return bad
    })
    assert.deepEqual(result, [], name + ' · ' + result)
    if (!shots || width !== 1366) return
    const points = []
    for (const selector of selectors) {
      const target = typeof selector === 'string' ? at(selector) : selector
      const rect = await target.boundingBox()
      assert.ok(rect && rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= width + 1 &&
        rect.y + rect.height <= height + 1, name + ' · ' + selector + ' · ' + JSON.stringify(rect))
      points.push(rect)
    }
    await page.mouse.move(1, 1)
    await page.screenshot({ path: join(shots, name + '.png') })
    await writeFile(join(shots, name + '.json'), JSON.stringify(points))
  }
  async function call(api, selector) {
    const [response] = await Promise.all([page.waitForResponse(r => r.url().endsWith('/api/' + api)), click(selector)])
    const data = await response.json()
    assert.ok(response.ok() && data.result?.ok !== false, data.error || data.result?.message)
    await pause()
    return data
  }
  async function file(selector, data) {
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), click(selector)])
    await chooser.setFiles(data)
    await pause()
  }
  async function download(selector) {
    const [item] = await Promise.all([page.waitForEvent('download'), click(selector)])
    await pause()
    return { name: item.suggestedFilename(), mimeType: 'application/octet-stream', buffer: await readFile(await item.path()) }
  }
  const open = async () => { await click(runner('tools')); await click(runner('excursion')); await wait('.rn-trip-shell') }
  async function help(expected) {
    await page.keyboard.press('F1')
    const panel = at('.rn-dialog.rn-help')
    await panel.waitFor()
    assert.match(await panel.textContent(), expected)
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden' })
  }
  try {
    await page.goto(service.url)
    await wait(key('operation', 'local'))
    await check('tpl-open-sample', key('operation', 'local'))
    await click(key('story', 'tidegate'))
    await check('tpl-shelf', key('story', 'tidegate'), key('operation', 'play'))
    const { status: home } = await call('example', key('operation', 'play'))
    assert.equal(home.gridPolicy, 'both')
    await wait('.rn-profile')
    await help(/Шаблоны стола/)
    await check('tpl-table', runner('tools'))
    await click(runner('tools'))
    await check('tpl-tools', runner('excursion'))
    await click(runner('excursion'))
    await code.fill('Пристань 12')
    await page.getByLabel('Местность', { exact: true }).selectOption('ruins')
    await check('tpl-quick', page.getByLabel('Местность', { exact: true }), code, trip('adapt'))
    await click(trip('adapt'))
    await wait(field('layout'))
    const name = 'Ночная пристань'
    await set('name', name)
    await choose('layout', 'open')
    await set('density', 14)
    await choose('grid', 'hex')
    await at(field('fog')).uncheck()
    await check('tpl-plan', field('name'), field('layout'), field('density'), field('grid'), field('fog'))
    await click(tab('palette'))
    await set('label', 'Настил')
    await set('weight', 75)
    await set('cost', 1)
    await check('tpl-floor', tab('palette'), field('label'), field('weight'), field('cost'))
    await click(tab('sites'))
    await set('label', 'У причала')
    await set('secret', 'Узел верёвки завязан всего час назад.')
    await check('tpl-note', tab('sites'), field('label'), field('secret'))
    await click(tab('entities'))
    await set('label', 'Ящик с грузом')
    await choose('interaction', 'take')
    await set('max', 4)
    await set('min', 2)
    await set('entityCount', 4)
    await set('weight', 70)
    await set('description', 'В ящике свёрток с медными пластинами.')
    await check('tpl-objects', field('entityCount'), field('interaction'), field('weight'), field('min'), field('max'))
    await set('secret', 'На каждой пластине номер корабля.')
    await check('tpl-loot', field('label'), field('description'), field('secret'), part('look'))
    await click(part('look'))
    await choose('icon', 'chest')
    await click(part('area'))
    await choose('zone', 'far')
    await click(act('brush-0'))
    await click(heat(0))
    await click(heat(5))
    await click(heat(10))
    await click(heat(15))
    await click(heat(20))
    await check('tpl-heat', part('area'), field('zone'), act('brush-0'), heat(10), act('heat-reset'))
    await click(row(1))
    await click(part('properties'))
    await set('label', 'Смотритель')
    await choose('interaction', 'talk')
    await set('min', 1)
    await set('description', 'Паром ушёл на рассвете.')
    await set('secret', 'Смотритель знает запасной путь.')
    await check('tpl-keeper', row(1), field('label'), field('interaction'), field('min'), field('description'))
    await click(part('look'))
    await choose('icon', '')
    await choose('source', 'lev')
    await check('tpl-look', row(1), part('look'), field('icon'), field('source'))
    await click(tab('backgrounds'))
    await click(act('add'))
    await choose('asset', 'courtArt')
    await at('.gen-backdrop img').evaluate(image => image.decode())
    await check('tpl-images', tab('backgrounds'), act('add'), field('asset'), act('pick-image'), trip('save'))
    await click(trip('save'))
    await wait(trip('edit'))
    await check('tpl-library', trip('template'), trip('copy'), trip('export'), trip('launch'))
    const exported = await download(trip('export'))
    assert.match(exported.name, /\.npgen$/)
    const doc = decodeGenerator(exported.buffer)
    assert.equal(doc.template.name, name)
    assert.equal(doc.template.entities[1].source, undefined)
    assert.ok(doc.template.entities[1].portrait)
    assert.equal(doc.template.entities[0].heat.filter(n => n === 0).length, 5)
    assert.equal(doc.template.entities[0].max, 4)
    const { status: side } = await call('detour', trip('launch'))
    const { options, spawns, sites } = side.excursion
    assert.equal(options.template.entities[1].source, 'lev')
    assert.equal(side.view.map.grid, 'hex')
    assert.equal(side.view.map.background, 'courtArt')
    assert.equal(spawns.length, 4)
    assert.ok(spawns.filter(s => s.index === 0).length >= 2)
    assert.equal(spawns.filter(s => s.index === 1).length, 1)
    const area = generateLocation({ ...options, count: options.actors.length })
    assert.deepEqual(area.terrain, side.view.map.tiles)
    assert.deepEqual(area.sites, sites)
    assert.deepEqual(area.spawns, spawns.map(({ x, y, index }) => ({ x, y, index })))
    await at('.rn-map-background').evaluate(image => image.decode())
    await help(/Взять за основу/)
    await check('tpl-on-map', runner('tileLabels'), runner('save'))
    await click(runner('tileLabels'))
    await check('tpl-labels', key('cell-labels', 'badge'))
    await click(key('cell-labels', 'badge'))
    const saved = await download(runner('save'))
    const cell = p => key('cell', p.x + ',' + p.y)
    const walk = '.rn-quick [data-action="Идти"]', go = '.rn-picker .rn-primary:enabled'
    const hero = side.view.entities.ira.position
    const toHero = p => Math.abs(p.x - hero.x) + Math.abs(p.y - hero.y)
    const chest = spawns.filter(p => p.index === 0).sort((a, b) => toHero(a) - toHero(b))[0]
    const near = neighbors(side.view.map, chest).filter(p => side.view.map.tiles[p.y]?.[p.x] > 0 &&
      !spawns.some(q => q.x === p.x && q.y === p.y)).sort((a, b) => toHero(a) - toHero(b))[0]
    if (width < 1250) for (let i = 0; i < 5; i++) {
      await click(runner('zoomOut'))
      await pause()
    }
    await click(walk)
    await click(cell(near))
    await wait(go)
    await check('tpl-walk', walk, cell(near), go)
    await call('dispatch', go)
    const take = key('context-action', 'Подобрать') + ':enabled'
    await at(cell(chest)).click({ button: 'right' })
    await wait(take)
    await check('tpl-take', cell(chest), take)
    await click(take)
    await wait(go)
    const candidates = await page.locator('.rn-picker [data-target]').allTextContents()
    assert.equal(new Set(candidates).size, candidates.length)
    assert.ok(candidates.includes('Ящик с грузом · ' + chest.x + ', ' + chest.y))
    await check('tpl-receive', go)
    const { status: picked } = await call('dispatch', go)
    assert.equal(picked.view.entities.ira.fields.подобрано, 1)
    assert.equal(picked.view.entities[chest.id]?.position, undefined)
    await open()
    await wait('.rn-trip-object')
    await check('tpl-active', '.rn-trip-site', trip('adapt'), trip('library'))
    await click(trip('library'))
    await wait(trip('edit'))
    await check('tpl-active-edit', trip('template'), trip('edit'), trip('copy'))
    await click(trip('edit'))
    await set('name', 'Запасной путь')
    await choose('grid', 'square')
    await choose('layout', 'tunnels')
    await at(field('fog')).check()
    await set('radius', 3)
    await check('tpl-update', field('layout'), field('grid'), field('fog'), field('radius'), trip('save'))
    await click(trip('save'))
    await wait(trip('edit'))
    assert.equal(await at(trip('template') + ' option:checked').textContent(), 'Запасной путь')
    await click(trip('launch'))
    await check('tpl-confirm', trip('cancel'), trip('confirm'))
    await click(trip('cancel'))
    await click(trip('live'))
    assert.match(await at('.rn-dialog-title').textContent(), /вылазк|план/i)
    assert.match(await at('.rn-trip-preview').textContent(), /Ночная пристань/)
    await click(trip('library'))
    await click(trip('launch'))
    const { status: next } = await call('detour', trip('confirm'))
    assert.equal(next.excursion.title, 'Запасной путь')
    assert.equal(next.view.map.grid, undefined)
    assert.notEqual(next.view.sessionId, side.view.sessionId)
    await check('tpl-load', runner('load'))
    await file(runner('load'), saved)
    await wait('#replace button[value=agree]')
    await check('tpl-restore', '#replace button[value=agree]')
    const { status: restored } = await call('restore', '#replace button[value=agree]')
    assert.deepEqual(restored.excursion, side.excursion)
    assert.equal(restored.view.entities.ira.fields.подобрано, 0)
    assert.deepEqual(restored.view.entities[chest.id].position, { x: chest.x, y: chest.y })
    await open()
    await click(trip('return'))
    await check('tpl-return', trip('cancel'), trip('confirm'))
    const { status: back } = await call('dispatch', trip('confirm'))
    assert.deepEqual({ ...back.view, sessionId: home.view.sessionId }, home.view)
    await open()
    await click(trip('library'))
    await click(trip('copy'))
    await wait(field('name'))
    assert.equal(await at(field('name')).inputValue(), name + ' · 2')
    await set('name', 'Испытание')
    await at(field('name')).press('Escape')
    await click(trip('cancel'))
    assert.equal(await at(field('name')).inputValue(), 'Испытание')
    await click(trip('discard'))
    await click(trip('confirm'))
    await wait(trip('delete'))
    await check('tpl-delete', trip('template'), trip('delete'))
    await click(trip('delete'))
    await click(trip('confirm'))
    await wait(trip('new'))
    await check('tpl-import', trip('library'), trip('new'), trip('import'), trip('forest'))
    await file(trip('import'), exported)
    assert.equal(await at(field('name')).inputValue(), name)
    await check('tpl-imported', field('name'), trip('save'))
    await click(tab('backgrounds'))
    const upload = { name: 'Фон.png', mimeType: 'image/png',
      buffer: await readFile(new URL('../web/portraits/bartender.png', import.meta.url)) }
    await file(act('pick-image'), upload)
    await wait('.gen-backdrop img[alt="Фон.png"]')
    await click(trip('save'))
    await wait(trip('reset'))
    const copy = decodeGenerator((await download(trip('export'))).buffer)
    assert.equal(copy.assets[copy.template.backgrounds[0].asset].data, upload.buffer.toString('base64'))
    await click(trip('reset'))
    await click(trip('confirm'))
    await wait(trip('forest'))
    await click(trip('new'))
    await wait(field('layout'))
    await set('name', 'Пустой причал')
    const { status: once } = await call('detour', trip('launch'))
    assert.equal(once.excursion.title, 'Пустой причал')
    assert.equal(once.excursion.sites.length + once.excursion.spawns.length, 0)
    if (values.web) {
      const project = resolve(values.web, 'templates/two-detours.npprj')
      await click(runner('library'))
      await file(key('operation', 'local'), project)
      // Read the on-screen result. The campaign contains a 4K background
      // and the Web inspector can evict the response before json() is read.
      const [opened] = await Promise.all([page.waitForResponse(r => r.url().endsWith('/api/npprj')),
        click('#replace button[value=agree]')])
      assert.ok(opened.ok())
      await page.waitForFunction(() => document.querySelector('#context').textContent === 'Две вылазки')
      await wait('.rn-profile')
      await check('tpl-sample-tools', runner('tools'))
      await click(runner('tools'))
      await check('tpl-sample-menu', runner('excursion'))
      await click(runner('excursion'))
      await wait(trip('library'))
      await click(trip('library'))
      await wait(trip('edit'))
      await check('tpl-sample-lab', trip('library'), trip('template'), trip('edit'))
      await at(trip('template')).selectOption('1')
      await code.fill('A9AB369A')
      await check('tpl-sample', trip('template'), code, trip('launch'))
      const started = (await call('detour', trip('launch'))).status
      assert.equal(started.excursion.title, 'Торги во дворе')
      assert.equal(started.view.map.background, 'court')
      assert.equal(started.excursion.spawns.length, 5)
      await at('.rn-map-background').evaluate(image => image.decode())
      await check('tpl-market', runner('tools'), runner('save'))
      const merchant = started.excursion.spawns.find(p => p.label === 'Купец')
      const leader = started.excursion.options.actors[0]
      const from = started.view.entities[leader].position
      const nextTo = neighbors(started.view.map, merchant)
        .filter(p => !started.excursion.spawns.some(q => q.x === p.x && q.y === p.y))
        .sort((a, b) => Math.hypot(a.x - from.x, a.y - from.y) - Math.hypot(b.x - from.x, b.y - from.y))[0]
      if (width < 1250) for (let i = 0; i < 5; i++) {
        await click(runner('zoomOut'))
        await pause()
      }
      await click(walk)
      await click(cell(nextTo))
      await wait(go)
      await call('dispatch', go)
      const talk = key('context-action', 'Поговорить') + ':enabled'
      if (width === 1024) {
        // Queue one last scroll just before the menu opens. It must not
        // close the menu. A real scroll after opening must still close it.
        const stable = await at(cell(merchant)).evaluate(async btn => {
          const board = btn.closest('.rn-scroll')
          const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
          btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, button: 2 }))
          const origin = board.scrollLeft
          board.scrollLeft += origin ? -1 : 1
          const atClick = board.scrollLeft
          const r = btn.getBoundingClientRect()
          btn.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2,
            clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }))
          await frame()
          const open = () => !!document.querySelector('.rn-target-menu')
          const stayed = open() && atClick === board.scrollLeft
          board.scrollLeft = origin
          await frame()
          return atClick !== origin && stayed && !open()
        })
        assert.equal(stable, true)
      }
      await at(cell(merchant)).click({ button: 'right' })
      await wait(talk)
      await click(talk)
      await wait(go)
      const reply = (await call('dispatch', go)).status
      assert.match(reply.view.entities[leader].fields.итог, /Узнаёте этот знак/)
      const market = await download(runner('save'))
      assert.match(market.name, /\.npsave$/)
    }
    assert.deepEqual(errors, [])
    console.log('OK templates · ' + width + '×' + height + ' · .npgen ' + exported.buffer.length + ' · .npsave ' + saved.buffer.length)
  } catch (e) {
    if (shots) await page.screenshot({ path: join(shots, 'failure-' + width + '.png') }).catch(() => {})
    console.error(errors, (await page.locator('.rn-trip-shell, #replace[open]').allTextContents()).join(' ').slice(-700))
    throw e
  } finally { await page.close() }
}
try {
  for (const [w, h] of [[1366, 768], [1024, 680]]) if (!values.width || Number(values.width) === w) await test(w, h)
} finally { await browser.close(); await service.close() }
