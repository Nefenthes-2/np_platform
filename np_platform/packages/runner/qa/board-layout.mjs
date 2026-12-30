// All requests are fulfilled from the checkout, with a fresh browser context per profile.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { example } from '../../../desktop/examples.js'
import { buildProject } from '../../project/index.js'
import { createSession } from '../../engine/index.js'
import { makeBlank } from '../../../desktop/blank-source.js'
import { gameController } from '../../../desktop/game.js'
import { page as resource } from '../../../desktop/protocol.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const origin = 'https://board-layout.invalid'
const errors = []
const html = '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/desktop/theme.css">' +
  '<link rel="stylesheet" href="/packages/runner/style.css"><header></header><main><section id="runner"></section></main>'
const settle = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
const at = (page, name) => page.locator('[data-world="' + name + '"]')

async function render(browser, width, height, dpr, language, web) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr, serviceWorkers: 'block', reducedMotion: 'reduce' })
  page.on('pageerror', e => errors.push(e.message))
  page.setDefaultTimeout(5000)
  await page.route('**/*', async route => {
    const { origin: from, pathname } = new URL(route.request().url())
    if (from !== origin || pathname === '/favicon.ico') return route.abort()
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: html })
    const response = await resource({ url: 'np://desktop' + pathname, method: 'GET' })
    if (!response.ok) { errors.push(pathname); return route.abort() }
    return route.fulfill({ contentType: response.headers.get('content-type'), body: Buffer.from(await response.arrayBuffer()) })
  })
  const game = gameController()
  page.on('close', () => game.close())
  await page.exposeFunction('checkAction', cmd => game.table.check(cmd))
  await page.exposeFunction('workshopRequest', async (op, data, session) => {
    assert.match(op, /^workshop\.(list|preview|apply)$/)
    const answer = await game.exchange(op, data, session)
    return { answer, next: game.table.status() }
  })
  await page.exposeFunction('issue', async cmd => {
    const result = await game.table.dispatch(cmd)
    return { result, status: game.table.status() }
  })
  await page.goto(origin)
  await page.evaluate(async ({ language, web }) => {
    const { setLanguage } = await import('/packages/runner/locale.js')
    const { installHints } = await import('/desktop/hints.js')
    installHints()
    setLanguage(language)
    window.sent = 0
    document.documentElement.dataset.npTheme = language === 'en' ? 'night' : 'classic'
    const { mountRunner } = await import('/packages/runner/view.js')
    window.show = data => {
      window.state = data
      window.runner.update(data)
    }
    window.runner = mountRunner(document.querySelector('#runner'), {
      web, status: async () => window.state,
      dispatch: async cmd => {
        window.sent++
        const { result, status } = await window.issue(cmd)
        window.show(status)
        return result
      },
      check: cmd => window.checkAction(cmd),
      exchange: async (...args) => {
        const { answer, next } = await window.workshopRequest(...args)
        if (args[0] === 'workshop.apply') window.show(next)
        return answer
      },
    })
  }, { language, web })
  async function load(source) {
    const status = game.play(source, { seed: 1 })
    await page.evaluate(next => window.show(next), status)
    await settle(page)
    return status
  }
  return { page, game, load, language }
}

async function shot(page, selector) {
  if (!process.argv.includes('--frames')) return
  const image = await page.locator(selector).screenshot({ type: 'jpeg', quality: 87, scale: 'css' })
  console.log('FRAME ' + image.toString('base64'))
}

async function panel(page, controls, scroll = false) {
  await settle(page)
  const pane = page.locator('.rn-world-panel')
  const problems = await pane.evaluate(el => {
    const rect = el.getBoundingClientRect()
    const table = el.closest('.rn-game').getBoundingClientRect()
    const errors = []
    if (rect.left < table.left || rect.top < table.top - 1 ||
        rect.right > table.right + 1 || rect.bottom > table.bottom + 1) errors.push('outside table')
    for (const part of [el, ...el.children]) {
      if (part.scrollWidth > part.clientWidth + 1) errors.push('overflow ' + part.className)
    }
    for (const b of el.closest('aside').querySelectorAll('button[data-world]')) {
      const label = b.getAttribute('aria-label')
      const reason = b.getAttribute('aria-description')
      if (!label || !b.dataset.npHint || b.dataset.npHint !== (b.disabled ? reason : label) ||
          (b.disabled ? reason === label : reason !== null)) errors.push(b.dataset.world)
    }
    return errors
  })
  assert.deepEqual(problems, [], JSON.stringify(page.viewportSize()))
  for (const name of controls) {
    const nodes = await at(page, name).all()
    assert.ok(nodes.length)
    for (const locator of nodes) {
      if (scroll) await locator.scrollIntoViewIfNeeded()
      const visible = await locator.evaluate(el => {
        const { x, y, width, height } = el.getBoundingClientRect()
        return width > 10 && height > 10 && [0.1, 0.5, 0.9].every(n =>
          el.contains(document.elementFromPoint(x + width * n, y + height * n)))
      })
      assert.ok(visible, name + ' inaccessible at ' + JSON.stringify(page.viewportSize()))
    }
  }
}

async function rail({ page, load }, grid) {
  for (const source of [await makeBlank({ source: 'open', map: true, grid }), await example('crossing')]) {
    await load(source)
    const b = await page.evaluate(() => {
      const bounds = selector => document.querySelector(selector).getBoundingClientRect()
      const left = bounds('.rn-world-palette')
      const top = bounds('.rn-center')
      const toolbar = bounds('[data-slot=north]')
      return [left.top - top.top, left.bottom - top.bottom, toolbar.left - left.right, bounds('.rn-sea').left - left.right]
    })
    for (const delta of b) assert.ok(Math.abs(delta) < 1, 'Rail must span center beside toolbar, map and caption. Offsets ' + b.join(', '))
  }
}

async function palette({ page, load, language }, grid, sizes) {
  const en = language === 'en'
  // Hover a native disabled control, then try a real pointer click. Waiting
  // for a Playwright click on a disabled button would mask the wrong target.
  async function blocked(name, reason) {
    const b = at(page, name)
    const before = await page.evaluate(() => [window.sent, window.state.view.revision])
    assert.equal(await b.isDisabled(), true, name)
    assert.equal(await b.getAttribute('data-np-hint'), reason)
    assert.equal(await b.getAttribute('aria-description'), reason)
    assert.notEqual(await b.getAttribute('aria-label'), reason)
    await b.hover()
    await page.waitForFunction(text => document.querySelector('#np-hint')?.textContent === text, reason)
    const r = await b.boundingBox()
    await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2)
    await settle(page)
    assert.deepEqual(await page.evaluate(() => [window.sent, window.state.view.revision]), before)
    assert.equal(await page.locator('[data-runner=world-palette]').getAttribute('data-mode'), '')
    assert.equal(await page.locator('.rn-world-feedback').innerText(), '')
  }

  await load(await makeBlank({ source: 'open', map: true, grid }))
  await at(page, 'pieces').click()
  await panel(page, ['visibility-cells', 'visibility-pieces', 'fog', 'arm'], true)
  assert.equal(await at(page, 'visibility-cells').getAttribute('aria-pressed'), 'true')
  await at(page, 'visibility-pieces').click()
  const noPieces = en ? 'No pieces on the map.' : 'На карте нет фигур.'
  await blocked('arm', noPieces)
  await at(page, 'operation').selectOption('set')
  await blocked('arm', noPieces)
  await at(page, 'shapes').click()
  await panel(page, ['shape', 'material', 'price-settings', 'arm'], true)
  await at(page, 'paint').click()
  assert.equal(await at(page, 'material').count(), 8)
  const priceReason = en ? 'Select “Step cost” to change the cost.' : 'Включите «Цена шага», чтобы изменить стоимость.'
  await at(page, 'price-settings').click()
  await blocked('cost', priceReason)
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height })
    await panel(page, ['collapse', 'material', 'price-settings', 'change-cost', 'cost', 'radius', 'pin-brush', 'arm'], true)
    if ([571, 360].includes(width)) await shot(page, '.rn-game')
  }
  await page.locator('[data-world=material][data-id=x]').click()
  assert.equal(await at(page, 'change-cost').isChecked(), false)
  assert.equal(await at(page, 'cost').inputValue(), '0')
  await at(page, 'radius').last().click()
  await at(page, 'arm').click()
  assert.equal(await at(page, 'paint').getAttribute('aria-pressed'), 'true')
  assert.equal(await page.locator('.rn-world-panel').isVisible(), false)
  await page.locator('[data-cell="12,8"]').click()
  await page.waitForFunction(() => window.state.view.map.tiles[8][12] === 0)
  assert.deepEqual(await page.evaluate(() => window.state.view.map.tiles[8].slice(9, 17)), [0,0,0,0,0,0,0,1])
  assert.equal(await page.evaluate(() => window.state.view.map.landscape.rows[8][12]), 'x')
  await page.keyboard.press('Escape')
  assert.equal(await at(page, 'paint').getAttribute('aria-pressed'), 'false')
  await at(page, 'undo').click()
  await page.waitForFunction(() => window.state.view.map.tiles[8][12] === 1)
  await shapeAndFog(page, grid)
  await load(await makeBlank({ source: 'empty', map: false }))
  assert.equal(await at(page, 'paint').isVisible(), false)
  await at(page, 'stamp').click()
  await shot(page, '.rn-world-panel')
  if (await at(page, 'add').isVisible()) {
    await panel(page, ['collapse', 'recent'], true)
    assert.equal(await at(page, 'create').count(), 0)
  } else {
    await panel(page, ['collapse', 'source', 'visibility', 'count', 'create'], true)
    const noSample = en ? 'There are no objects to copy in this game.' : 'В партии нет объектов для копирования.'
    await blocked('create', noSample)
    assert.equal(await at(page, 'source').getAttribute('aria-description'), noSample)
  }
  await page.keyboard.press('Escape')
  await at(page, 'list').click()
  await panel(page, ['search', 'filter', 'all', 'operation', 'batch'], true)
  await blocked('all', en ? 'No matches.' : 'Ничего не найдено.')
  await blocked('clear', en ? 'No objects selected.' : 'Нет выбранных объектов.')
  await blocked('batch', en ? 'Select objects.' : 'Выберите объекты.')
  await page.keyboard.press('Escape')
}

// Same workshop and status path for the rail and the cell menu. No mocks
// for the catalog, placement, active board or the returned session.
async function creationAndPointer({ page, game, load }, grid) {
  const source = await makeBlank({ source: 'open', map: true, grid })
  await load(source)
  const cell = (x, y) => page.locator('[data-cell="' + x + ',' + y + '"]')
  const go = (key, id) => page.locator('[data-world="' + key + '"]' +
    (id == null ? '' : '[data-id="' + id + '"]')).click()
  async function placed(id, x, y) {
    await page.waitForFunction(key => !!window.state.view.entities[key]?.position, id)
    await settle(page)
    const entity = game.table.status().view.entities[id]
    assert.deepEqual(entity.position, { x, y })
    return entity
  }
  async function menu(x, y) {
    await cell(x, y).click({ button: 'right' })
    await page.locator('[data-context-add]').click()
    await page.locator('[data-context-source="template:fighter"]').waitFor()
    return page.locator('[data-context-source]').evaluateAll(rows => rows.map(b => b.dataset.contextSource))
  }
  await go('add')
  await go('pin-source', 'template:fighter')
  await go('blank')
  assert.equal(await page.locator('.rn-world-palette').getAttribute('data-mode'), 'create')
  await cell(12, 8).click()
  assert.match((await placed('empty_0', 12, 8)).type, /^NPBlank/)
  assert.equal(await page.locator('.rn-world-palette').getAttribute('data-mode'), '')
  const rows = await menu(13, 8)
  assert.deepEqual(rows.slice(0, 2), ['', 'template:fighter'])
  await page.locator('[data-context-source="template:fighter"]').click()
  assert.equal((await placed('empty_1', 13, 8)).type, 'Character')
  await go('stamp')
  await go('recent')
  await page.locator('[data-world=use-source][data-id="template:fighter"]').waitFor()
  assert.equal(await at(page, 'use-source').count(), 1)
  await go('collapse')
  await menu(11, 8)
  await page.locator('[data-context-source=""]').click()
  assert.match((await placed('empty_2', 11, 8)).type, /^NPBlank/)
  await go('add')
  await go('use-source', 'type:Target')
  await cell(12, 7).click()
  assert.equal((await placed('empty_3', 12, 7)).type, 'Target')
  for (const [mode, ink] of [['arrow', 'arrow'], ['line', 'line'], ['pen', 'line'], ['erase', 'eraser'], ['mark']]) {
    await go('draw')
    await go('drawing', mode)
    if (ink) {
      await page.locator('[data-ink-tool="' + ink + '"]').waitFor()
      if (ink === 'line') assert.equal(await page.locator('[data-ink=freehand]').getAttribute('aria-pressed'), String(mode === 'pen'))
    } else await page.locator('.rn-game.rn-marking').waitFor()
    await settle(page)
    assert.equal(await at(page, 'draw').getAttribute('aria-pressed'), 'true')
    assert.equal(await at(page, 'pointer').getAttribute('aria-pressed'), 'false')
    if (mode === 'arrow') await shot(page, '.rn-game')
    const hit = await at(page, 'pointer').evaluate(b => {
      const r = b.getBoundingClientRect()
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      if (b.contains(top)) return null
      const rect = el => {
        if (!el) return null
        const { x, y, width, height } = el.getBoundingClientRect()
        return [x, y, width, height]
      }
      return { cursor: rect(b), blockedBy: top?.className, overlay: rect(top) }
    })
    assert.equal(hit, null, JSON.stringify({ grid, mode, size: page.viewportSize(), hit }))
    await go('pointer')
    assert.equal(await page.locator('[data-ink-tool], .rn-game.rn-marking').count(), 0)
    assert.equal(await at(page, 'draw').getAttribute('aria-pressed'), 'false')
    assert.equal(await at(page, 'pointer').getAttribute('aria-pressed'), 'true')
  }
  console.log('Palette · ' + grid + ' · blank, pinned template from cell menu, recent, type, drawing and pointer')
}

// Drive the real scroller. The preview must match the affected cells and
// releasing the mouse must produce exactly one command per gesture.
async function shapeAndFog(page, grid) {
  const button = (name, id) => page.locator('[data-world="' + name + '"][data-id="' + id + '"]')
  const cell = (x, y) => page.locator('[data-cell="' + x + ',' + y + '"]')
  const center = async (x, y) => cell(x, y).evaluate(node => {
    const r = node.getBoundingClientRect()
    const point = [r.x + r.width / 2, r.y + r.height / 2]
    if (!document.elementFromPoint(...point)?.closest('.rn-grid')) throw Error('Cell covered ' + node.dataset.cell)
    return point
  })
  const baseline = () => page.evaluate(() => [window.sent, window.state.view.revision])
  const committed = async ([sent, revision]) => {
    await page.waitForFunction(n => window.state.view.revision === n + 1, revision)
    assert.deepEqual(await baseline(), [sent + 1, revision + 1])
  }
  async function undo() {
    await page.keyboard.press('Escape')
    const before = await baseline()
    await at(page, 'undo').click()
    await committed(before)
    assert.equal(await at(page, 'undo').isDisabled(), true)
  }
  for (const [shape, count] of [['line', 3], ['rect', 8], ['area', 9]]) {
    await at(page, 'shapes').click()
    await button('shape', shape).click()
    await button('material', 'h').click()
    await at(page, 'change-cost').uncheck()
    await button('radius', '0').click()
    await at(page, 'arm').click()
    const before = await baseline()
    const line = shape === 'line'
    const a = await center(11, line ? 8 : 7)
    const b = await center(13, line ? 8 : 9)
    await page.mouse.move(...a)
    await page.mouse.down()
    await page.mouse.move(...b, { steps: 4 })
    await page.waitForFunction(n =>
      document.querySelector('.rn-world-stroke path')?.getAttribute('d')?.split('M').length === n + 1, count)
    assert.deepEqual(await baseline(), before)
    await page.mouse.up()
    await committed(before)
    const tiles = await page.evaluate(() => window.state.view.map.tiles)
    assert.equal(tiles.flat().filter(x => x === 2).length, count)
    assert.equal(tiles[8][12], shape === 'rect' ? 1 : 2)
    assert.equal(tiles[7][11], line ? 1 : 2)
    await undo()
    assert.equal(await page.evaluate(() => window.state.view.map.tiles.flat().every(cost => cost === 1)), true)
  }
  for (const kind of ['hide', 'show', 'auto']) {
    await at(page, 'pieces').click()
    await at(page, 'visibility-cells').click()
    await button('fog', kind).click()
    await at(page, 'arm').click()
    const before = await baseline()
    await cell(12, 8).click()
    await committed(before)
    assert.equal(await cell(12, 8).getAttribute('data-visibility'), kind === 'auto' ? null : kind)
    assert.equal(await page.evaluate(() => window.state.view.map.tiles[8][12]), 1)
    if (kind === 'auto') {
      await undo()
      assert.equal(await cell(12, 8).getAttribute('data-visibility'), 'show')
    }
  }
  console.log('Palette · ' + grid + ' · line, outline, area, hide, show, auto and undo')
}

// Run against the actual disabled shortcut and a captured pointer. The two
// endpoints of the fast drag are unobstructed, with the window in between.
async function coveredBrush({ page, game, load, language }, grid) {
  const source = await example('arena')
  source.rules.grid = grid
  const { view } = await load(source)
  assert.equal(view.map.grid ?? 'square', grid)
  const result = await game.table.dispatch({ kind: 'action', actor: 'ira', action: 'Стойка', args: {},
    sessionId: view.sessionId, revision: view.revision, requestId: 'layout-stance' })
  assert.ok(result.ok)
  await project(page, game.table.status())
  const quick = page.locator('[data-action="Стойка"]')
  const reason = language === 'en' ? 'The action requirements are not met.' : 'Условия действия не выполнены.'
  await page.waitForFunction(text =>
    document.querySelector('[data-action="Стойка"]:disabled')?.dataset.npHint === text, reason)
  await page.locator('[data-runner=layout]').click()
  await page.locator('[data-layout-panel=quick]').click()
  await page.keyboard.press('Escape')
  await page.locator('[data-runner=zoomIn]').click({ clickCount: 3 })
  const overview = page.locator('[data-runner=overview][aria-pressed=true]')
  if (await overview.isVisible()) await overview.click()
  const win = page.locator('[data-window=quick]')
  const handle = await win.locator('.rn-window-handle').boundingBox()
  const box = await win.boundingBox()
  const left = handle.x + 16, top = handle.y + 12
  await page.mouse.move(left, top)
  await page.mouse.down()
  await page.mouse.move(left + 535 - box.x, top + 280 - box.y, { steps: 7 })
  await page.mouse.up()
  await quick.scrollIntoViewIfNeeded()
  await settle(page)
  await quick.hover()
  await page.locator('#np-hint').waitFor()
  assert.equal(await page.locator('#np-hint').innerText(), await quick.getAttribute('data-np-hint'))
  const target = await quick.boundingBox()
  const x = Math.round(target.x + target.width / 2), y = Math.round(target.y + target.height / 2)
  const rect = await win.boundingBox()
  const start = Math.round(rect.y) - 65, end = Math.round(rect.y + rect.height) + 60
  const hits = await page.evaluate(({ x, y, start, end }) => {
    const at = py => document.elementFromPoint(x, py)
    return [!!at(start).closest('.rn-grid'), !!at(y).closest('[data-action="Стойка"]:disabled'), !!at(end).closest('.rn-grid')]
  }, { x, y, start, end })
  assert.deepEqual(hits, [true, true, true], JSON.stringify({ x, y, start, end, rect }))
  await at(page, 'paint').click()
  await at(page, 'keep-material').click()
  await at(page, 'change-cost').check()
  await at(page, 'cost').fill('7')
  await at(page, 'arm').click()
  const before = game.table.status().view
  const path = page.locator('.rn-world-stroke')
  const sent = () => page.evaluate(() => window.sent)
  const initial = await sent()
  for (const [where, steps] of [[y, 6], [end, 1]]) {
    await page.mouse.move(x, start)
    await page.mouse.down()
    await path.waitFor()
    await page.mouse.move(x, where, { steps })
    await page.mouse.up()
    await settle(page)
    assert.equal(await sent(), initial, 'A window over the board must block the whole stroke')
    assert.equal(await path.count(), 0)
    assert.equal(game.table.status().view.revision, before.revision)
    assert.deepEqual(game.table.status().view.map.tiles, before.map.tiles)
    assert.equal(await at(page, 'paint').getAttribute('aria-pressed'), 'true')
  }
  await page.mouse.move(x, start)
  await page.mouse.down()
  await page.mouse.move(x - 100, start, { steps: 4 })
  await page.mouse.up()
  await page.waitForFunction(rev => window.state.view.revision === rev + 1, before.revision)
  assert.equal(await sent(), initial + 1)
  assert.ok(game.table.status().view.map.tiles.flat().filter(n => n === 7).length >= 2)
  await page.keyboard.press('Escape')
  await at(page, 'undo').click()
  await page.waitForFunction(rev => window.state.view.revision === rev + 2, before.revision)
  assert.deepEqual(game.table.status().view.map.tiles, before.map.tiles)
  await win.locator('[data-window-dock=quick]').click()
  console.log('Brush under a floating window · ' + grid + ' · ' + language + ' · two refusals, one stroke, one undo')
}

const long = 'Следопыт из Северного дозора'
const png = (name, data) => ({ name, mime: 'image/png', data: data.toString('base64') })
const portraits = new URL('../../../web/portraits/', import.meta.url)
const expedition = await example('expedition', png, portraits)

async function walkers(grid) {
  const source = await example('travel-five')
  source.rules.grid = grid
  const { entities, ui, scene } = source.campaign
  delete scene.map.fog
  for (const [id, x, y] of [['p1',16,8], ['p2',17,8], ['p3',18,8], ['p4',17,9]])
    Object.assign(entities[id].fields, { x, y })
  ui.entities.p3.label = long
  ui.entities.p1.portrait = 'ira'
  source.assets.ira = expedition.assets.ira
  return source
}

function command(session, cmd) {
  const { sessionId, revision } = session.view('gm')
  const result = session.dispatch('gm', { ...cmd, sessionId, revision, requestId: 'layout-' + revision })
  assert.equal(result.ok, true, result.error?.message)
}

async function project(page, status) {
  await page.evaluate(next => window.show(next), status)
  await settle(page)
}

async function zoom(page, expected, stacked = false) {
  const report = await page.evaluate(async ({ expected, stacked }) => {
    const { scaleLimits } = await import('/packages/runner/ui/camera.js')
    const map = window.state.view.map
    const board = document.querySelector('.rn-scroll .rn-grid')
    const stage = board.closest('.rn-sea')
    const { min, max } = scaleLimits(map.tiles[0].length, map.tiles.length,
      { width: stage.clientWidth, height: stage.clientHeight }, map)
    const size = () => parseInt(board.style.getPropertyValue('--rn-unit'))
    const steps = new Set()
    const issues = []
    function check(ok, text) {
      if (!ok) issues.push((map.grid ?? 'square') + ' ' + size() + 'px ' + text)
    }
    function inspect() {
      if (steps.has(size())) return
      steps.add(size())
      for (const [key, name] of Object.entries(expected)) {
        const cell = board.querySelector('[data-cell="' + key + '"]')
        const tag = cell?.querySelector('.rn-tag')
        check(tag?.textContent === name, key + ' tag')
        if (!tag) continue
        check(cell.dataset.npHint === cell.getAttribute('aria-label') &&
          cell.ariaLabel.includes(name), key + ' hint')
        const visible = tag.getClientRects().length > 0
        check(visible === (size() > min), key + ' visibility')
        const badge = cell.querySelector('.rn-stack-size')
        if (stacked && key === '17,8') check(badge?.textContent === '2' && cell.ariaLabel.includes('Лев'), 'stack')
        if (!visible) continue
        const rect = tag.getBoundingClientRect()
        const box = cell.getBoundingClientRect()
        const dy = Math.min(rect.top - box.top, box.bottom - rect.bottom)
        const dx = Math.min(rect.left - box.left, box.right - rect.right)
        const inset = map.grid === 'hex' ? box.width * Math.max(0, .5 - 2 * dy / box.height) : 0
        check(dy >= -0.1 && dx >= inset - 0.1, key + ' clipped')
        check(rect.height > 8 && parseFloat(getComputedStyle(tag).fontSize) >= 10, key + ' too small')
        if (name.length <= 3) check(tag.scrollWidth <= tag.clientWidth + 1, key + ' truncated')
        if (badge) check(badge.getBoundingClientRect().bottom <= rect.top + .1, 'overlap')
      }
    }
    inspect()
    for (const op of ['zoomOut', 'zoomIn', 'zoomOut']) {
      const button = document.querySelector('[data-runner="' + op + '"]')
      const limit = op === 'zoomOut' ? min : max
      for (let i = 0; i < 32 && size() !== limit; i++) {
        button.click()
        inspect()
      }
      check(size() === limit, 'missed ' + limit)
    }
    return { issues, steps: [...steps].sort((a, b) => a - b) }
  }, { expected, stacked })
  console.log(page.viewportSize(), await page.evaluate(() => window.state.view.map.grid ?? 'square'), report.steps.join(' '))
  assert.deepEqual(report.issues, [])
}

async function mapChecks({ page, game }, grid) {
  const source = await walkers(grid)
  const status = game.play(source, { seed: 1 })
  const session = createSession(buildProject(source))
  command(session, { kind: 'route', actor: 'p1', action: 'Walk', args: { x: 17, y: 8 } })
  await project(page, { ...status, view: session.view('gm') })
  await zoom(page, { '17,8': 'Ира', '18,8': long, '17,9': 'Борис' }, true)
  await page.locator('[data-runner=zoomIn]').click()
  if (process.argv.includes('--frames')) {
    await shot(page, '.rn-sea')
    await page.locator('[data-runner=zoomIn]').click({ clickCount: 3 })
    await shot(page, '.rn-sea')
  }
}

async function permissions({ game, page }, grid) {
  const source = await walkers(grid)
  source.campaign.ui.entities.p1.visibility = 'owner'
  source.campaign.ui.entities.p3.visibility = 'private'
  const session = createSession(buildProject(source))
  const status = game.play(source, { seed: 1 })
  command(session, { kind: 'route', actor: 'p1', action: 'Walk', args: { x: 17, y: 8 } })
  // Keep the focus on a third figure after revocation. Selecting Lev would
  // correctly show his face on the shared cell instead of the top marker.
  command(session, { kind: 'assign', actor: 'p4', player: 'user' })
  const guest = { ...status, connection: 'client', me: 'user', gmId: 'host', hostId: 'host' }
  const cell = page.locator('[data-cell="17,8"]')
  const single = page.locator('[data-cell="18,8"]')
  for (const player of ['user', null, 'user', null]) {
    command(session, { kind: 'assign', actor: 'p1', player })
    const view = session.view('user')
    await project(page, { ...guest, view })
    if (!await cell.locator('.rn-tag').isVisible() && player) await page.locator('[data-runner=zoomIn]').click()
    assert.equal(await at(page, 'paint').isVisible(), false)
    assert.equal(await cell.getAttribute('data-stack-size'), '2')
    assert.match(await cell.evaluate(el => el.dataset.npHint), /Лев/)
    if (player) {
      assert.equal(await cell.locator('.rn-tag').innerText(), 'Ира')
      assert.equal(await cell.locator('img').count(), 1)
    } else {
      assert.equal(await cell.locator('.rn-tag,img').count(), 0, await cell.evaluate(el => el.outerHTML))
      assert.doesNotMatch(await cell.evaluate(el => el.outerHTML), /Ира|anon_|p1/)
    }
    assert.equal(await single.locator('.rn-tag,img').count(), 0)
    assert.doesNotMatch(await single.evaluate(el => el.outerHTML), /Следопыт|anon_|p3/)
  }
}

async function cards({ load, page }) {
  const source = await example('workshop')
  source.campaign.ui.entities.а.label = long
  const first = await load(source)
  const card = page.locator('[data-object-id="а"]')
  assert.equal(await card.locator('.rn-name').innerText(), long)
  assert.ok(await card.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  const next = structuredClone(first)
  next.view.revision++
  next.view.entities.а.label = 'После правки'
  await project(page, next)
  assert.equal(await card.locator('.rn-name').innerText(), 'После правки')
  assert.equal(await card.evaluate(el => el.dataset.npHint), 'После правки')
  assert.equal(await card.getAttribute('aria-label'), 'После правки')
}

async function resizeAtMinimum({ page, load }) {
  await load(expedition)
  await zoom(page, { '12,47': 'Ира', '12,48': 'Лев', '13,46': 'Смотритель' })
  await page.locator('[data-runner=zoomIn]').click()
  const tag = page.locator('[data-cell="12,47"] .rn-tag')
  assert.equal(await tag.isVisible(), true)
  const size = () => page.locator('.rn-grid').evaluate(el => parseInt(el.style.getPropertyValue('--rn-unit')))
  assert.equal(await size(), 30)
  await shot(page, '.rn-sea')
  // Resize to the area where the same 30px cells become the new minimum.
  const before = page.viewportSize()
  await page.setViewportSize({ width: 2048, height: 1180 })
  await settle(page)
  const { width, height } = await page.locator('.rn-sea').boundingBox()
  await page.setViewportSize({ width: 2048, height: 1180 - height + Math.round(1500 * 29.5 ** 2 / width) })
  await settle(page)
  assert.equal(await size(), 30)
  assert.equal(await tag.count(), 1)
  assert.equal(await tag.isVisible(), false)
  await page.setViewportSize(before)
  await settle(page)
  assert.equal(await size(), 30)
  assert.equal(await tag.isVisible(), true)
}

const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true,
  args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'] })
try {
  const desktop = await render(browser, 1366, 768, 1.75, 'en', false)
  const narrow = await render(browser, 360, 760, 2, 'ru', true)
  await rail(desktop, 'square')
  await rail(narrow, 'hex')
  if (process.argv.includes('--creation')) {
    await narrow.page.setViewportSize({ width: 375, height: 812 })
    await creationAndPointer(desktop, 'square')
    await creationAndPointer(narrow, 'hex')
  } else if (!process.argv.includes('--rail')) {
    await coveredBrush(desktop, 'square')
    const overlay = await render(browser, 1366, 768, 1, 'ru', true)
    await coveredBrush(overlay, 'hex')
    await overlay.page.close()
    await palette(desktop, 'square', [[820,545], [571,380], [546,320], [1024,680], [1366,768]])
    await palette(narrow, 'hex', [[412,796], [360,640], [320,500], [375,812]])
    await creationAndPointer(desktop, 'square')
    await creationAndPointer(narrow, 'hex')
    for (const grid of ['square', 'hex']) {
      await mapChecks(desktop, grid)
      await mapChecks(narrow, grid)
    }
    await permissions(desktop, 'hex')
    await permissions(narrow, 'square')
    await cards(desktop)
    await cards(narrow)
    const fresh = await render(browser, 1024, 680, 1, 'en', false)
    await fresh.page.evaluate(() => { document.documentElement.dataset.npShape = 'square' })
    await resizeAtMinimum(fresh)
    await fresh.page.close()
  }
  await desktop.page.close()
  await narrow.page.close()
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
