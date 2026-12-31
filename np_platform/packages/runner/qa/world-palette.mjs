// Standalone DOM check. A fresh headless context receives local modules via
// interception only. The session, network adapter and screenshots stay in memory.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { example } from '../../../desktop/examples.js'
import { gameController } from '../../../desktop/game.js'
import { makeBlank } from '../../../desktop/blank-source.js'
import { createSession } from '../../engine/index.js'
import { buildProject } from '../../project/index.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const origin = 'http://palette.invalid'
const html = '<!doctype html><meta charset="utf-8">' +
  '<link rel="stylesheet" href="/desktop/theme.css">' +
  '<link rel="stylesheet" href="/packages/runner/style.css">' +
  '<link rel="stylesheet" href="/packages/runner/ui/world-palette.css">' +
  '<style>body{display:block}#slot{display:flex;height:430px;width:620px;overflow:hidden}' +
  '#board{flex:1;background:#23413a}</style>' +
  '<main class="np-runner"><section id="slot"><div id="board"></div></section></main>'
const errors = [], commands = []
let session, page
const gm = () => session.view('gm')
const by = (name, id) => page.locator('[data-world="' + name + '"]' + (id == null ? '' : '[data-id="' + id + '"]'))
const fieldKey = (name, type = 'Number') => JSON.stringify([name, type])
const palette = () => page.locator('.rn-world-palette')
const panel = () => page.locator('.rn-world-panel')
const draw = cells => page.evaluate(cells => window.pal.apply(cells), cells)
const mode = () => page.evaluate(() => [pal.active, pal.mode, pal.radius])
const idle = () => page.waitForFunction(() => pal.node.getAttribute('aria-busy') === 'false')

async function availability(name, reason = null) {
  const b = by(name)
  assert.equal(await b.isDisabled(), !!reason, name)
  const label = await b.getAttribute('aria-label')
  assert.ok(label && label !== reason, name + ' retains its own accessible name')
  assert.equal(await b.getAttribute('aria-description'), reason, name)
  const normal = await b.evaluate(el => el.tagName === 'BUTTON' ? el.getAttribute('aria-label') : null)
  assert.equal(await b.getAttribute('data-np-hint'), reason || normal, name)
}

async function route(request) {
  const { pathname, origin: from } = new URL(request.request().url())
  if (from !== origin) return request.abort()
  if (pathname === '/') return request.fulfill({ contentType: 'text/html', body: html })
  if (!/^\/(?:desktop\/theme\.css|packages\/(?:engine\/grid\.js|shared\/(?:generator-editor\.css|(?:wording|number-edit|npc-names|inline-name|blank-en|generator-en|library-en|game-symbols|appearance|map-fit)\.js)|runner\/(?:[\w-]+\/)?[\w-]+\.(?:js|css)))$/.test(pathname)) {
    if (pathname !== '/favicon.ico') errors.push('Unexpected request ' + pathname)
    return request.abort()
  }
  const file = new URL('../../..' + pathname, import.meta.url)
  try {
    const body = await readFile(file)
    return request.fulfill({ contentType: pathname.endsWith('.js') ? 'text/javascript' : 'text/css', body })
  } catch (error) {
    errors.push(error.message)
    return request.abort()
  }
}

async function setup() {
  page = await browser.newPage({ viewport: { width: 1024, height: 680 }, serviceWorkers: 'block', locale: 'ru-RU' })
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(5000)
  await page.route('**/*', route)
  await page.exposeFunction('issue', command => {
    commands.push(command)
    const { sessionId, revision } = gm()
    const { ok, code, message } = session.dispatch('gm', {
      ...command, sessionId, revision, requestId: 'palette-ui-' + commands.length,
    })
    return { ok, code, message, view: gm() }
  })
  await page.goto(origin)
  await page.evaluate(async () => {
    const { worldPalette } = await import('/packages/runner/ui/world-palette.js')
    const { setLanguage } = await import('/packages/runner/locale.js')
    window.language = setLanguage
    window.state = {}
    window.events = { reported: [], changed: 0, selected: [] }
    window.pal = worldPalette({
      status: () => state,
      report: (text, error = false) => events.reported.push({ text, error }),
      change: () => events.changed++,
      select: id => events.selected.push(id),
      dispatch: async cmd => {
        if (window.delay) await new Promise(resolve => { window.release = resolve })
        const result = await window.issue(cmd)
        state.view = result.view
        pal.update()
        return result
      },
    })
    document.querySelector('#slot').prepend(pal.node)
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && pal.cancel()) e.preventDefault()
    })
  })
  assert.equal(await palette().isVisible(), false)
}

async function load(key) {
  session = createSession(buildProject(await example(key)))
  await refresh(gm())
}

async function refresh(view) {
  await page.evaluate(view => {
    window.state = { view }
    pal.update()
  }, view)
}

async function fit(width, height) {
  await page.evaluate(async ({ width, height }) => {
    Object.assign(document.querySelector('#slot').style, { width: width + 'px', height: height + 'px' })
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  }, { width, height })
  const bounds = await panel().evaluate(el => {
    const slot = el.closest('#slot').getBoundingClientRect()
    const rect = el.getBoundingClientRect()
    const body = el.querySelector('.rn-world-body')
    return [rect.left - slot.left, Math.round(rect.width), rect.right <= slot.right + 1, rect.bottom <= slot.bottom + 1,
      body.scrollWidth <= body.clientWidth + 1, el.scrollWidth <= el.clientWidth + 1]
  })
  assert.deepEqual(bounds, [40, Math.min(302, width - 40), true, true, true, true], 'Flyout bounds ' + width + ' × ' + height)
}

async function frame(name) {
  if (!process.env.NP_PALETTE_FRAMES) return
  const jpeg = await page.locator('#slot').screenshot({ type: 'jpeg', quality: 91 })
  console.log('IMAGE ' + name + ' ' + jpeg.toString('base64'))
}

async function paint() {
  await load('crossing')
  assert.equal((await palette().boundingBox()).width, 40)
  assert.equal(await panel().isVisible(), false)
  await availability('undo', 'Отмена доступна сразу после правки ведущего.')
  assert.deepEqual(await mode(), [false, null, 0])
  await by('paint').click()
  await availability('cost', 'Включите «Цена шага», чтобы изменить стоимость.')
  // The host can also use a separate fixed-width slot beside the board.
  await page.evaluate(() => {
    const wrapper = document.createElement('div')
    wrapper.style.width = '40px'
    pal.node.before(wrapper)
    wrapper.append(pal.node)
  })
  await by('collapse').click()
  await by('paint').click()
  await fit(270, 320)
  await by('material', 'm').click()
  await by('change-cost').check()
  await availability('cost')
  await by('cost').fill('0')
  await by('radius', '2').click()
  assert.equal(await draw([{ x: 2, y: 2 }]), false)
  assert.equal(commands.length, 0)
  await fit(620, 430)
  await frame('paint')
  await by('arm').click()
  assert.deepEqual(await mode(), [true, 'paint', 2])
  assert.equal(await panel().isVisible(), false)
  const cell = { x: 2, y: 2 }
  assert.equal(await draw([cell, cell]), true)
  assert.deepEqual(commands.at(-1), { kind: 'paint', cells: [cell], cost: 0, material: 'm' })
  assert.equal(gm().map.tiles[2][2], 0)
  assert.equal(gm().map.landscape.rows[2][2], 'm')
  assert.equal(await draw([cell]), false)
  assert.equal(commands.length, 1)
  await by('undo').click()
  await idle()
  assert.equal(gm().map.tiles[2][2], 1)
  assert.equal(gm().map.landscape.rows[2][2], 'd')
  assert.equal(await by('undo').isDisabled(), true)
  await page.keyboard.press('Escape')
  assert.deepEqual(await mode(), [false, null, 0])
  assert.equal(await page.evaluate(() => events.changed), 2)
  await by('paint').click()
  await by('keep-material').click()
  await by('cost').fill('-1')
  await by('arm').click()
  assert.match(await page.locator('.rn-world-feedback').innerText(), /нуля/)
  assert.equal(commands.length, 2)
  await by('collapse').click()
}

async function stamp() {
  await by('list').click()
  await by('sample', 'ira').click()
  assert.equal(await by('source').inputValue(), 'ira')
  await by('visibility').selectOption('hidden')
  await by('radius', '0').click()
  await frame('stamp')
  await by('arm').click()
  assert.deepEqual(await mode(), [true, 'stamp', 0])
  const cells = [{ x: 2, y: 2 }, { x: 3, y: 2 }]
  assert.equal(await draw([cells[0], gm().entities.ira.position]), false)
  assert.deepEqual(gm().worldTools.created, [])
  await page.evaluate(() => { window.delay = true })
  const first = draw(cells)
  await page.waitForFunction(() => !!window.release)
  await availability('undo', 'Дождитесь завершения правки.')
  assert.equal(await draw(cells), false)
  await by('stamp').click()
  await availability('arm', 'Дождитесь завершения правки.')
  await page.evaluate(() => { window.delay = false; window.release() })
  assert.equal(await first, true)
  await availability('arm')
  await availability('undo')
  assert.deepEqual(commands.at(-1), { kind: 'stamp', source: 'ira', cells, hidden: true })
  const ids = gm().worldTools.created
  assert.equal(ids.length, 2)
  assert.ok(ids.every(id => gm().entities[id].hidden && !session.view('guest').entities[id]))
  await by('pieces').click()
  await by('operation').selectOption('show')
  await by('arm').click()
  assert.equal(await draw(cells), true)
  assert.ok(ids.every(id => !gm().entities[id].hidden))
  await by('pieces').click()
  await by('operation').selectOption('set')
  await availability('arm', 'Выберите поле.')
  await by('field').selectOption(fieldKey('силы'))
  await availability('arm')
  await by('value').fill('2')
  await frame('pieces')
  await by('arm').click()
  assert.equal(await draw([...cells, gm().entities.panel.position]), true)
  assert.deepEqual(commands.at(-1).actors, ids)
  assert.equal(commands.at(-1).expression, '2')
  assert.ok(ids.every(id => gm().entities[id].fields.силы === 2))
  await by('pieces').click()
  await by('operation').selectOption('erase')
  await by('arm').click()
  const before = gm().revision
  assert.equal(await draw([...cells, gm().entities.ira.position]), false)
  assert.equal(await by('confirm').isVisible(), true)
  await availability('undo', 'Сначала подтвердите или отмените удаление.')
  await frame('confirm')
  await by('keep').click()
  await availability('undo')
  assert.equal(gm().revision, before)
  await by('arm').click()
  await draw([...cells, gm().entities.ira.position])
  await by('confirm').click()
  await idle()
  assert.deepEqual(commands.at(-1), { kind: 'batch', op: 'erase', actors: ids })
  assert.deepEqual(gm().worldTools.created, [])
  assert.ok(gm().entities.ira)
  await by('undo').click()
  await idle()
  assert.deepEqual(gm().worldTools.created, ids)
}

async function objects() {
  await by('list').click()
  await availability('batch', 'Выберите объекты.')
  await by('check', 'ira').check()
  await availability('batch')
  await availability('clear')
  await by('search').fill('Лев')
  assert.match(await panel().innerText(), /вне фильтра · 1/)
  await by('all').click()
  await by('operation').selectOption('set')
  await by('field').selectOption(fieldKey('силы'))
  await by('value').fill('0')
  await fit(620, 430)
  await frame('list')
  await by('batch').click()
  await idle()
  assert.deepEqual(commands.at(-1), { kind: 'batch', op: 'set', actors: ['ira', 'lev'], field: 'силы', expression: '0' })
  assert.equal(gm().entities.ira.fields.силы, 0)
  assert.equal(gm().entities.lev.fields.силы, 0)
  await by('clear').click()
  await by('search').fill('')
  await by('check', 'ira').check()
  await by('operation').selectOption('erase')
  const before = commands.length
  await by('batch').click()
  assert.match(await page.locator('.rn-world-feedback').innerText(), /только копии/)
  assert.equal(commands.length, before)
  await by('clear').click()
  await by('filter').selectOption('copies')
  await by('all').click()
  await by('batch').click()
  assert.equal(await by('confirm').isVisible(), true)
  const { sessionId, revision } = gm()
  const changed = session.dispatch('gm', { kind: 'batch', op: 'show', actors: ['ira'],
    requestId: 'other', sessionId, revision })
  assert.equal(changed.ok, true)
  await refresh(gm())
  assert.equal(await by('confirm').count(), 0)
  assert.match(await panel().innerText(), /изменилась/)
  await by('filter').selectOption('all')
  await by('locate', 'lev').click()
  assert.equal(await panel().isVisible(), false)
  assert.deepEqual(await page.evaluate(() => events.selected), ['lev'])
}

async function workshop() {
  await load('workshop')
  assert.equal(await by('paint').isVisible(), false)
  assert.equal(await by('pieces').isVisible(), false)
  await by('stamp').click()
  assert.equal(await by('arm').count(), 0)
  await by('source').selectOption('а')
  await by('count').fill('65')
  const count = commands.length
  await by('create').click()
  assert.equal(commands.length, count)
  assert.match(await panel().innerText(), /64/)
  await by('count').fill('3')
  await by('create').click()
  await idle()
  assert.deepEqual(commands.at(-1), { kind: 'stamp', source: 'а', count: 3 })
  assert.equal(gm().worldTools.created.length, 3)
  await by('list').click()
  await by('filter').selectOption('copies')
  await by('all').click()
  await by('batch').click()
  await idle()
  assert.deepEqual(commands.at(-1).actors, gm().worldTools.created)
  assert.ok(gm().worldTools.created.every(id => gm().entities[id].hidden))
  await by('filter').selectOption('all')
  await by('search').fill('Мастер')
  await by('search').focus()
  await refresh(gm())
  assert.equal(await by('search').evaluate(el => el === document.activeElement), true)
  const long = gm()
  long.entities.а.label = '<b>Мастер</b>' + ' • длинное имя'.repeat(12)
  await refresh(long)
  await by('search').fill('Мастер ')
  assert.equal(await panel().locator('b').count(), 0)
  assert.match(await panel().textContent(), /<b>Мастер<\/b>/)
  if (!process.argv.includes('--desktop')) await page.setViewportSize({ width: 360, height: 480 })
  await fit(280, 248)
  await frame('small')
  await by('operation').selectOption('show')
  await by('batch').click()
  await idle()
  assert.ok(gm().worldTools.created.every(id => !gm().entities[id].hidden))
  await refresh(session.view('guest'))
  assert.equal(await palette().isVisible(), false)
  assert.equal(await by('check').count(), 0)
  assert.ok(!await palette().textContent())
}

async function linkedCopy() {
  await page.setViewportSize({ width: 1024, height: 680 })
  await load('workshop')
  await by('stamp').click()
  await fit(620, 430)
  await by('source').selectOption('а')
  await by('create').click()
  await idle()
  const [copy] = gm().worldTools.created
  await by('list').click()
  await by('check', 'карта').check()
  await by('operation').selectOption('set')
  await availability('batch', 'Выберите поле.')
  await by('check', 'а').check()
  await availability('batch', 'Нет общих изменяемых полей.')
  await by('check', 'а').uncheck()
  await by('field').selectOption(fieldKey('owner', 'Мастер?'))
  await availability('batch')
  await by('value').selectOption(copy)
  await by('batch').click()
  await idle()
  assert.equal(gm().entities.карта.fields.owner, copy)
  const before = gm().revision
  async function erase() {
    await by('clear').click()
    await by('check', copy).check()
    await by('operation').selectOption('erase')
    await by('batch').click()
    await by('confirm').click()
    await idle()
  }
  await erase()
  assert.equal(gm().revision, before)
  assert.deepEqual(gm().worldTools.created, [copy])
  assert.match(await page.locator('.rn-world-feedback').innerText(), /ссылается|связь/)
  assert.equal(await by('check', copy).isChecked(), true)
  await by('clear').click()
  await by('check', 'карта').check()
  await by('operation').selectOption('set')
  await by('field').selectOption(fieldKey('owner', 'Мастер?'))
  await by('unset').check()
  await availability('value', 'Снимите отметку «Сбросить значение», чтобы ввести новое.')
  await by('unset').uncheck()
  await availability('value')
  await by('unset').check()
  await by('batch').press('Enter')
  await idle()
  assert.equal(gm().entities.карта.fields.owner, null)
  // Remove a genuine source while it is still the draft for the copy tool.
  await by('sample', copy).click()
  assert.equal(await by('source').inputValue(), copy)
  await by('list').click()
  await erase()
  assert.deepEqual(gm().worldTools.created, [])
  await by('stamp').click()
  await availability('create', 'Выберите образец.')
  const requests = commands.length
  await by('create').evaluate(b => b.click())
  assert.equal(commands.length, requests)
  await by('source').selectOption('а')
  await availability('create')
}

async function atlas() {
  await page.setViewportSize({ width: 1024, height: 680 })
  await load('tidegate')
  await by('list').click()
  await fit(620, 430)
  await by('check', 'watch').check()
  await by('operation').selectOption('set')
  await availability('batch', 'Выберите поле.')
  const fields = by('field').locator('option')
  assert.deepEqual(await fields.evaluateAll(rows => rows.map(e => e.value)), ['', fieldKey('пост', 'Застава')])
  assert.match(await fields.last().innerText(), /Застава/)
  await page.evaluate(() => { language('en'); pal.update() })
  assert.equal(await panel().locator('h3').innerText(), 'Object list')
  await availability('batch', 'Select a field.')
  await availability('undo', 'Undo is available immediately after a GM edit.')
  assert.match(await panel().innerText(), /Солнечный страж/)
  await by('paint').click()
  await frame('english')
  await by('arm').click()
  assert.equal((await mode())[0], true)
  await load('crossing')
  assert.deepEqual(await mode(), [false, null, 0])
  assert.equal(await draw([{ x: 2, y: 2 }]), false)
}

// This bridge uses a real in-memory workshop. The only doubles here are
// the optional drawing and file-picker callbacks owned by the outer shell.
async function studio() {
  const game = gameController()
  const snapshot = () => game.table.status()
  async function loadSource(source) {
    game.play(source, { seed: 1 })
    assert.equal(snapshot().extras.workshop.projectId, source.id)
    await refreshStudio()
  }
  const refreshStudio = () => page.evaluate(next => window.showTable(next), snapshot())
  const catalog = () => game.exchange('workshop.list', {}, game.table.status().view.sessionId)
  const click = (name, value) => by(name, value).click()
  const profile = () => page.evaluate(() => [...pal.favorites])
  const order = () => page.locator('.rn-world-rail button:visible').evaluateAll(nodes => nodes.map(b => b.dataset.world))
  try {
    await page.exposeFunction('liveList', catalog)
    await page.exposeFunction('livePlace', async (source, point) => {
      const sessionId = game.table.status().view.sessionId
      const { stamp } = await catalog()
      const edit = { kind: 'create', source: source?.id ?? null, ...(point && { position: point }) }
      const { token } = await game.exchange('workshop.preview', { stamp, edit }, sessionId)
      const result = await game.exchange('workshop.apply', { token }, sessionId)
      return { result, next: snapshot() }
    })
    await page.exposeFunction('liveBrush', async cmd => {
      const { sessionId, revision } = game.table.status().view
      commands.push(cmd)
      const result = await game.table.dispatch({ ...cmd, sessionId, revision, requestId: 'live-' + commands.length })
      return { result, next: snapshot() }
    })
    await page.evaluate(async () => {
      const { worldPalette } = await import('/packages/runner/ui/world-palette.js')
      language('ru')
      window.events = { reported: [], placed: [], drawing: [], imported: [], library: 0, pointer: 0 }
      window.showTable = next => {
        window.state = next
        pal.update()
      }
      window.attach = () => {
        const previous = pal
        window.pal = worldPalette({
          status: () => state, change: () => {}, select: () => {},
          report: (text, error = false) => events.reported.push({ text, error }),
          canCreate: () => !!state.extras?.workshop,
          catalog: async () => {
            if (window.fail) throw Error('<b>Нет образцов</b>')
            const rows = await liveList()
            if (window.hold) await new Promise(resolve => { window.resumeList = resolve })
            return rows
          },
          create: async (source, point) => {
            events.placed.push([source, point])
            if (window.cancelled) return false
            const { result, next } = await livePlace(source, point)
            showTable(next)
            return result
          },
          importFile: kind => { events.imported.push(kind ?? '*') },
          library: () => events.library++,
          pointer: () => events.pointer++,
          draw: mode => events.drawing.push(mode),
          dispatch: async cmd => {
            const { result, next } = await liveBrush(cmd)
            showTable(next)
            return result
          },
        })
        previous.node.replaceWith(pal.node)
      }
      attach()
    })
    await loadSource(await makeBlank({ source: 'open', map: true, grid: 'hex' }))
    const original = ['pointer', 'add', 'paint', 'shapes', 'pieces', 'draw', 'stamp', 'list', 'undo', 'settings']
    assert.deepEqual(await order(), original)
    await click('add')
    await by('use-source', 'template:fighter').waitFor()
    await fit(620, 480)
    assert.equal(await panel().locator('.rn-world-body button').first().getAttribute('data-world'), 'blank')
    await click('pin-source', 'template:fighter')
    assert.deepEqual(await profile(), ['template:fighter'])
    await frame('create')
    await by('find-source').fill('Character')
    await by('source-filter').selectOption('templates')
    assert.equal(await by('use-source', 'type:Character').count(), 0)
    await click('use-source', 'template:fighter')
    assert.deepEqual(await mode(), [true, 'create', 0])
    await page.keyboard.press('Escape')
    assert.equal(await draw([{ x: 2, y: 1 }]), false)
    assert.equal(await page.evaluate(() => events.placed.length), 0)
    await click('add')
    await click('use-source', 'template:fighter')
    const before = await catalog()
    const sample = before.sources.find(s => s.id === 'template:fighter')
    const cell = { x: 4, y: 2 }
    assert.equal(await draw([cell, { x: 5, y: 2 }]), true)
    assert.deepEqual(await page.evaluate(() => events.placed[0]), [sample, cell])
    const created = game.table.status().view.entities[before.nextId]
    assert.equal(created.type, sample.type)
    assert.deepEqual(created.position, cell)
    assert.equal(await draw([cell]), false, 'placement is single use')
    await click('stamp')
    await click('recent')
    await by('use-source', sample.id).waitFor()
    assert.equal(await by('use-source').count(), 1)
    await page.evaluate(() => pal.remember({ id: 'template:npc' }))
    await by('find-source').fill('')
    assert.equal(await by('use-source').first().getAttribute('data-id'), 'template:npc')
    await by('source-filter').selectOption('types')
    await click('use-source', 'type:Target')
    assert.equal(await draw([{ x: 5, y: 2 }]), true)
    assert.equal(game.table.status().view.entities.empty_1.type, 'Target')

    // Cancelled host dialog must not re-arm placement or issue a brush.
    await page.evaluate(() => { window.cancelled = true })
    await click('add')
    await click('blank')
    assert.equal(await draw([cell]), false)
    assert.deepEqual(await page.evaluate(() => events.placed.at(-1)), [null, cell])
    assert.deepEqual(await mode(), [false, null, 0])
    await page.evaluate(() => { window.cancelled = false })
    await click('add')
    await click('blank')
    const blankPoint = { x: 6, y: 2 }
    assert.equal(await draw([blankPoint]), true)
    assert.deepEqual(snapshot().view.entities.empty_2.position, blankPoint)
    assert.match(snapshot().view.entities.empty_2.type, /^NPBlank/)

    await click('shapes')
    await click('shape', 'rect')
    await click('material', 'h')
    await click('radius', '1')
    await click('pin-brush')
    await by('use-brush').waitFor()
    await frame('shapes')
    await click('shape', 'area')
    await click('radius', '0')
    await click('use-brush')
    assert.deepEqual(await mode(), [true, 'paint', 1])
    assert.equal(await page.evaluate(() => pal.shape), 'rect')
    await page.evaluate(() => { language('en'); pal.update() })
    assert.match(await by('shapes').getAttribute('aria-label'), /Outline · Undergrowth.*Radius 1 · Esc/)
    await page.evaluate(() => { language('ru'); pal.update() })
    assert.match(await by('shapes').getAttribute('aria-label'), /Рамка · Подлесок.*Радиус 1 · Esc/)
    assert.equal(await draw([{ x: 1, y: 1 }]), true)
    assert.equal(game.table.status().view.map.tiles[1][1], 2)
    assert.deepEqual(commands.at(-1), { kind: 'paint', material: 'h', cells: [{ x: 1, y: 1 }] })
    await click('pointer')
    assert.equal(await page.evaluate(() => events.pointer), 1)
    await click('undo')
    await idle()
    await click('paint')
    await click('material', 'x')
    await click('radius', '0')
    await click('arm')
    const wall = { x: 1, y: 1 }
    assert.equal(await draw([wall]), true)
    assert.equal(snapshot().view.map.tiles[1][1], 0)
    await click('add')
    await click('blank')
    const placed = await page.evaluate(() => events.placed.length)
    assert.equal(await draw([wall]), false)
    assert.equal(await page.evaluate(() => events.placed.length), placed)
    assert.match(await page.evaluate(() => events.reported.at(-1).text), /непроходима/)
    assert.deepEqual(await mode(), [true, 'create', 0])
    await page.keyboard.press('Escape')
    await click('undo')
    await idle()
    assert.equal(snapshot().view.map.tiles[1][1], 1)
    for (const gesture of ['arrow', 'line', 'pen', 'mark', 'erase']) {
      await click('draw')
      await click('drawing', gesture)
      assert.equal(await panel().isVisible(), false)
    }
    assert.deepEqual(await page.evaluate(() => events.drawing), ['arrow', 'line', 'pen', 'mark', 'erase'])
    await click('stamp')
    await click('templates')
    await by('use-source', 'template:fighter').waitFor()
    assert.equal(await by('source-filter').inputValue(), 'templates')
    assert.equal(await by('use-source', 'type:Target').count(), 0)
    await click('stamp')
    await click('import')
    await click('paint')
    await click('import-image')
    await click('stamp')
    await click('library')
    assert.equal(await page.evaluate(() => events.library), 1)

    await click('settings')
    await click('move-up', 'stamp')
    await by('show-tool', 'draw').uncheck()
    await by('show-tool', 'paint').uncheck()
    await by('show-tool', 'add').uncheck()
    await fit(280, 184)
    await frame('small-settings')
    await click('collapse')
    await page.evaluate(() => attach())
    assert.deepEqual(await order(), ['pointer', 'shapes', 'pieces', 'stamp', 'list', 'undo', 'settings'])
    assert.deepEqual(await profile(), ['template:fighter'])
    await click('shapes')
    await by('use-brush').waitFor()
    await click('unpin-brush')
    assert.equal(await by('use-brush').count(), 0)
    await page.evaluate(() => pal.settings())
    await fit(620, 480)
    await frame('settings')
    await click('forget-pins')
    await click('keep-pins')
    assert.deepEqual(await profile(), ['template:fighter'])
    await click('reset')
    assert.deepEqual(await order(), original)
    for (const id of original.slice(1, -1)) await by('show-tool', id).uncheck()
    assert.deepEqual(await order(), ['pointer', 'settings'])
    await click('collapse')
    await click('settings')
    await click('reset')
    await click('collapse')
    await by('pointer').focus()
    await page.keyboard.press('End')
    assert.equal(await by('settings').evaluate(node => document.activeElement === node), true)
    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowDown')
    assert.equal(await by('add').evaluate(node => document.activeElement === node), true)
    await page.keyboard.press('Enter')
    await by('use-source', sample.id).waitFor()
    await by('find-source').fill('Character')
    await page.evaluate(() => { language('en'); pal.update() })
    assert.equal(await by('find-source').inputValue(), 'Character')
    assert.equal(await by('find-source').evaluate(node => node === document.activeElement), true)
    assert.equal(await by('blank').innerText(), 'Create empty entity…')
    await frame('create-en')
    await page.evaluate(() => {
      language('ru')
      pal.update()
      document.documentElement.dataset.npTheme = 'night'
      document.querySelector('#slot').style.zoom = '1.25'
    })
    await page.waitForFunction(() => {
      const rail = pal.node.getBoundingClientRect()
      const box = pal.node.querySelector('.rn-world-panel').getBoundingClientRect()
      const slot = document.querySelector('#slot').getBoundingClientRect()
      return Math.abs(box.left - rail.right) < 1 && box.right <= slot.right + 1 && box.bottom <= slot.bottom + 1
    })
    await frame('night')
    await page.evaluate(() => { document.querySelector('#slot').style.zoom = '1' })
    await fit(280, 184)
    await click('collapse')
    await click('stamp')
    await frame('tiny')
    await click('collapse')
    await by('pointer').focus()
    for (const tool of original.slice(1).filter(id => id !== 'undo')) {
      await page.keyboard.press('ArrowDown')
      await page.waitForFunction(id => {
        const b = document.activeElement
        const rect = b.getBoundingClientRect()
        return b.dataset.world === id && b.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
      }, tool)
    }
    assert.ok(await page.locator('.rn-world-track').evaluate(el => el.scrollTop > 0))
    await page.evaluate(() => { window.fail = true })
    await click('add')
    await by('refresh-sources').waitFor()
    assert.equal(await panel().locator('b').count(), 0)
    await page.evaluate(() => { window.fail = false })
    await click('refresh-sources')
    await by('use-source', sample.id).waitFor()
    await click('collapse')

    // A delayed private catalog must not reappear after GM -> player -> GM.
    await page.evaluate(() => { window.hold = true })
    await click('add')
    await page.waitForFunction(() => !!window.resumeList)
    await refresh(session.view('guest'))
    assert.deepEqual(await profile(), [])
    assert.equal(await palette().textContent(), '')
    await page.evaluate(() => { window.hold = false; window.resumeList() })
    assert.equal(await by('use-source').count(), 0)
    await refreshStudio()
    await click('add')
    await fit(620, 480)
    await by('source-filter').selectOption('recent')
    assert.equal(await by('use-source').count(), 0)
    await by('source-filter').selectOption('pinned')
    assert.equal(await by('use-source').count(), 1)
    await click('pin-source', sample.id)
    assert.deepEqual(await profile(), [])
    await by('source-filter').selectOption('templates')
    await click('pin-source', sample.id)
    await click('settings')
    await click('forget-pins')
    await click('clear-pins')
    assert.deepEqual(await profile(), [])
    await click('add')
    await by('use-source', sample.id).waitFor()
    await page.evaluate(() => { state.extras = {}; pal.update() })
    assert.equal(await by('add').isVisible(), false)
    assert.equal(await by('blank').count(), 0)
    await click('stamp')
    assert.equal(await by('import').count(), 0)
    assert.equal(await by('library').count(), 0)

    await loadSource(await makeBlank({ source: 'empty', map: false }))
    await click('stamp')
    await frame('mapless')
    assert.equal(await by('create').count(), 0)
    await click('import-map')
    assert.deepEqual(await page.evaluate(() => events.imported), ['*', 'image', 'map'])
    await click('add')
    await click('blank')
    await page.waitForFunction(() => state.view.entities.empty_0?.type === 'NPBlank')
    assert.equal(game.table.status().view.entities.empty_0.position, undefined)
    assert.equal(await by('paint').isVisible(), false)
    assert.equal(await by('draw').isVisible(), false)
    assert.equal(await by('shapes').isVisible(), false)
    assert.equal(await by('pieces').isVisible(), false)
    console.log('Palette · live workshop · type, template, blank, favorites, imports, drawing, settings, role changes')
  } finally { game.close() }
}

const browser = await chromium.launch({
  executablePath: process.env.BROWSER_PATH, headless: true,
  args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'],
})
try {
  await setup()
  await paint()
  await stamp()
  await objects()
  await workshop()
  await linkedCopy()
  await atlas()
  await studio()
  assert.deepEqual(errors, [])
  console.log('World palette OK · crossing, workshop, tidegate · ' + commands.length + ' requests')
} catch (error) {
  console.error(errors)
  if (page && !page.isClosed()) {
    await frame('failed').catch(() => {})
    console.error((await palette().textContent({ timeout: 500 }).catch(() => ''))?.slice(0, 400))
  }
  throw error
} finally {
  await browser.close()
}
