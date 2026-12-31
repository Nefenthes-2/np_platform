// Run against isolated Web pages and a loopback host. Use the actual controller,
// input bindings, board renderer, layer settings and network projections.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createSession } from '../../engine/index.js'
import { blankProject, buildProject } from '../../project/index.js'
import { gameController } from '../../../desktop/game.js'
import { page as resource } from '../../../desktop/protocol.js'
import { serveRunner } from '../../../web/server.js'
import { createRunnerService } from '../index.js'
import { cell, frame, point, sample, session, table, tool } from './map-table.mjs'

const exit = '[data-focus-return]'
const control = id => '[data-note="' + id + '"]'
const marker = (x, y) => cell(x, y) + ' .rn-personal-marker'
const gone = locator => locator.waitFor({ state: 'hidden' })
const settle = async page => { await frame(page); await frame(page) }
const art = name => new URL('../../../examples/' + name + '.json', import.meta.url)
async function shot(page, name) {
  if (process.env.NP_SCREENSHOTS)
    await page.screenshot({ path: join(process.env.NP_SCREENSHOTS, 'personal-' + name + '.png') })
}

async function camera(page) {
  await settle(page)
  return page.evaluate(() => {
    const scroll = document.querySelector('.rn-scroll')
    const grid = document.querySelector('.rn-grid')
    return {
      actor: document.querySelector('.rn-sheet')?.dataset.actorId,
      x: scroll.scrollLeft, y: scroll.scrollTop,
      w: scroll.clientWidth, h: scroll.clientHeight,
      size: grid.style.getPropertyValue('--rn-unit'),
    }
  })
}
async function focus(t, name) {
  const { page, at, commands } = t
  const enter = at(tool('focusMode')), leave = at(exit)
  const press = key => page.keyboard.press(key)
  const keyboard = at(tool('bindings'))
  const rect = () => at('[data-window=quick]').boundingBox()
  await enter.waitFor()
  assert.match(await enter.getAttribute('aria-label'), /F8/)
  for (let i = 0; i < 5; i++) await at(tool('zoomOut')).click()
  await at('.rn-grid.rn-raster').waitFor()
  const [x, y] = await point(page, cell(6, 6))
  await page.mouse.move(x, y)
  await page.mouse.down({ button: 'middle' })
  await page.mouse.move(x - 111, y - 70, { steps: 6 })
  await page.mouse.up({ button: 'middle' })
  await settle(page)

  await at(tool('layout')).click()
  await at('[data-layout-panel=quick]').click()
  if (await at('.rn-layout-menu').isVisible()) await press('Escape')
  const float = at('[data-window=quick]')
  await float.waitFor()
  const bounds = await rect()
  const initial = await camera(page)
  assert.ok(initial.x > 0 && initial.y > 0)
  await shot(page, name + '-before')
  await enter.press('F8')
  await leave.waitFor()
  assert.ok(await leave.evaluate(n => n === document.activeElement))
  const wide = await camera(page)
  assert.ok(wide.w > initial.w && wide.h > initial.h)
  assert.equal(wide.w, await at('.np-runner').evaluate(n => n.clientWidth))
  assert.equal(wide.actor, initial.actor)
  for (const selector of ['.rn-menu', '.rn-slot', '.rn-world-palette', '.rn-captionbar', '.rn-floats .rn-window'])
    assert.equal(await page.locator(selector + ':visible').count(), 0, selector)
  await shot(page, name + '-during')
  await press('Escape')
  await gone(leave)
  assert.deepEqual(await camera(page), initial)
  assert.deepEqual(await rect(), bounds)
  assert.ok(await enter.evaluate(n => n === document.activeElement))
  await shot(page, name + '-after')
  await at('[data-window-dock="quick"]').click()
  await gone(float)
  await enter.click()
  await leave.click()
  await gone(leave)
  await keyboard.click()
  const command = at('[data-bind=focusMode]')
  await command.click()
  await press('v')
  await at(tool('saveKeys')).click()
  await gone(command)
  await press('F8')
  await settle(page)
  assert.ok(!await leave.isVisible())
  await enter.press('v')
  await leave.waitFor()
  assert.match(await leave.innerText(), /V/)
  await press('Control+Enter')
  await gone(leave)
  const chat = at('.rn-chat input')
  await chat.fill('V')
  await chat.press('v')
  assert.equal(await chat.inputValue(), 'Vv')
  assert.ok(!await leave.isVisible())
  await enter.press('v')
  await leave.waitFor()
  await leave.press('v')
  await gone(leave)
  assert.equal(await chat.inputValue(), 'Vv')
  await chat.press('Escape')
  await keyboard.click()
  await at(tool('resetKeys')).click()
  await at(tool('saveKeys')).click()
  await gone(command)
  await at(tool('center')).click()
  await settle(page)
  assert.equal(commands.length, 0)
  console.log(name, 'camera, actor, windows, keyboard, chat, return', initial.w, '→', wide.w, '→', initial.w)
}

const notesDialog = 'dialog.rn-map-notes[open]'
async function editAt(t, x, y, message) {
  const { at, page } = t
  await at(cell(x, y)).click({ button: 'right' })
  await at('[data-context-note]').click()
  const input = at(control('text'))
  await input.fill(message)
  await input.press('Control+Enter')
  await gone(at(notesDialog))
  await at(marker(x, y)).waitFor()
  await frame(page)
}

async function markerHit(t, x, y) {
  const actual = await t.at(marker(x, y)).evaluate(el => {
    const rect = el.getBoundingClientRect()
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
    return [getComputedStyle(el).pointerEvents, hit?.closest('[data-cell]')?.dataset.cell]
  })
  assert.deepEqual(actual, ['none', x + ',' + y])
}

async function localNotes(t, grid) {
  const { page, at, commands } = t
  const secret = 'LocalOnly-' + grid
  const first = secret + ' · <em>Север</em>\nПристань'
  const field = at(control('text')), noteButton = at(tool('mapNotes'))
  const layer = at('[data-map-layer=notes]')
  const post = []
  page.on('request', request => {
    if (request.url().includes(secret) || request.postData()?.includes(secret)) post.push(request.method())
  })
  await at(cell(3, 3)).click({ button: 'right' })
  await at('[data-context-note]').click()
  await field.fill(first)
  await field.press('F8')
  assert.ok(!await at(exit).isVisible())
  const focused = () => page.evaluate(() => document.activeElement?.dataset.note)
  await field.press('Shift+Tab')
  assert.equal(await focused(), 'close')
  await page.keyboard.press('Shift+Tab')
  assert.equal(await focused(), 'save')
  await page.keyboard.press('Tab')
  assert.equal(await focused(), 'close')
  await field.press('Escape')
  await gone(field)
  assert.equal(await at(marker(3, 3)).count(), 0)
  await editAt(t, 3, 3, first)
  await markerHit(t, 3, 3)
  assert.equal(await at(cell(3, 3)).evaluate(el => el.outerHTML.includes('LocalOnly')), false)
  await at(tool('mapLayers')).click()
  await layer.uncheck()
  await gone(at(marker(3, 3)))
  await page.keyboard.press('Escape')
  await page.reload()
  await at(tool('mapLayers')).click()
  assert.equal(await layer.isChecked(), false)
  await at('[data-layers-reset]').click()
  await page.keyboard.press('Escape')
  await at(marker(3, 3)).waitFor()
  await noteButton.click()
  const search = at(control('search'))
  await search.fill('пристань 3,3')
  assert.equal(await page.locator(control('row')).count(), 1)
  assert.equal(await page.locator('.rn-map-notes em').count(), 0)
  const id = await at(control('row')).getAttribute('data-note-id')
  await search.press('Enter')
  assert.equal(await field.inputValue(), first)
  await field.fill('   ')
  await at(control('save')).click()
  await at('.rn-personal-error:not(:empty)').waitFor()
  await field.fill(secret + ' · Западный причал')
  await at(control('save')).click()
  await page.keyboard.press('Control+k')
  const finder = at('dialog[open] [role=combobox]')
  await finder.fill('причал')
  await at('.rn-find-row[data-kind=note]').waitFor()
  await finder.press('Enter')
  await field.waitFor()
  assert.equal(await field.inputValue(), secret + ' · Западный причал')
  await at(control('delete')).click()
  assert.equal(await focused(), 'keep')
  await page.keyboard.press('Tab')
  assert.equal(await focused(), 'confirm')
  await page.keyboard.press('Tab')
  assert.equal(await focused(), 'close')
  await page.keyboard.press('Escape')
  await field.waitFor()
  await at(control('cancel')).click()
  await noteButton.click()
  assert.equal(await at(control('row')).getAttribute('data-note-id'), id)
  for (const [axis, number] of [['x', '2'], ['y', '2']]) await at(control(axis)).fill(number)
  await at(control('y')).press('Enter')
  await field.fill('Осмотреть снаряжение')
  await shot(page, grid + '-editor')
  await field.press('Control+Enter')
  await markerHit(t, 2, 2)
  await at(cell(2, 2) + ' .rn-portrait').waitFor()
  await at(tool('zoomIn')).click()
  await settle(page)
  await markerHit(t, 3, 3)
  await noteButton.click()
  await shot(page, grid + '-list')
  await at(control('search')).press('ArrowDown')
  assert.equal(await focused(), 'row')
  await page.keyboard.press('ArrowDown')
  assert.equal(await page.evaluate(() => document.activeElement.dataset.noteId ===
    document.querySelectorAll('[data-note=row]')[1].dataset.noteId), true)
  await page.keyboard.press('Tab')
  assert.equal(await focused(), 'x')
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Home')
  await page.keyboard.press('Enter')
  assert.match(await field.inputValue(), /Западный причал/)
  await at(control('delete')).click()
  await at(control('confirm')).click()
  await gone(at(marker(3, 3)))
  await at(marker(2, 2)).waitFor()
  assert.deepEqual(post, [])
  assert.equal(commands.length, 0)
  console.log(grid, 'notes, layer and reload, marker hits, text search, Ctrl+K, deletion, no note in traffic')
}

async function exercise(browser, server, grid) {
  const square = grid === 'square'
  const t = await table(browser, server, {
    viewport: square ? { width: 1024, height: 680 } : { width: 1366, height: 768 },
    locale: square ? 'ru' : 'en',
  })
  const { page } = t
  try {
    await t.open(await sample(grid))
    await focus(t, grid)
    await localNotes(t, grid)
  } catch (error) {
    await shot(page, grid + '-failed')
    throw error
  } finally { await t.close() }
}

async function twoGuests(browser) {
  const host = createRunnerService(), password = randomUUID()
  const build = buildProject(JSON.parse(await readFile(art('travel-five'), 'utf8')))
  host.open(createSession(build, { seed: 319 }), build)
  const guests = [], traffic = []
  let server
  async function guest(name, locale) {
    const t = await table(browser, server, { locale, url: server.url + '?join=' + endpoint.port })
    guests.push(t)
    const { page, at } = t
    page.on('request', req => {
      if (/PrivatePoint/.test(req.url()) || /PrivatePoint/.test(req.postData() ?? '')) traffic.push(req.method())
    })
    await at('.rn-overlay input[name=name]').fill(name)
    await at('.rn-overlay input[name=password]').fill(password)
    const { status } = await t.response('join', () => at(tool('join')).click())
    assert.equal(status.view.role, 'player')
    await at('.rn-cell.rn-unknown').waitFor()
    return { ...t, me: status.me }
  }
  async function send(command) {
    const result = await host.dispatch(command)
    assert.ok(result.ok, result.message)
  }
  async function route(t, x) {
    await t.at('[data-action=Walk]').click()
    await t.at(cell(x, 2)).click()
    const result = await t.command(() => t.at(tool('confirm')).click())
    assert.equal(result.entities.p1.position.x, x)
    return result
  }
  const { endpoint } = await host.host({ host: '127.0.0.1', port: 0, name: 'Проводник', password })
  try {
    server = await serveRunner({ port: 0, desktopPort: endpoint.port })
    const a = await guest('Север', 'ru'), b = await guest('Запад', 'en')
    const assign = player => send({ kind: 'assign', actor: 'p1', player })
    await assign(a.me)
    await send({ kind: 'assign', actor: 'p2', player: b.me })
    await a.at(cell(2, 2) + '.rn-mine').waitFor()
    await b.at(cell(2, 4) + '.rn-mine').waitFor()
    const first = 'PrivatePoint North', second = 'PrivatePoint West'
    const revision = host.status().view.revision
    await editAt(a, 1, 2, first)
    assert.equal(await b.at(marker(1, 2)).count(), 0)
    await editAt(b, 1, 2, second)
    await a.at(tool('mapNotes')).click()
    assert.equal(await a.page.locator(control('row')).count(), 1)
    assert.ok((await a.at(control('row')).innerText()).includes(first))
    await a.page.keyboard.press('Escape')
    assert.equal(host.status().view.revision, revision)
    assert.doesNotMatch(JSON.stringify(host.status()), /PrivatePoint/)
    assert.equal(a.commands.length + b.commands.length, 0)
    await a.at(tool('focusMode')).press('F8')
    await a.at(exit).waitFor()
    assert.ok(!await b.at(exit).isVisible())
    await b.at(cell(1, 2)).click({ modifiers: ['Alt'] })
    await a.page.locator('.rn-ping-caption', { hasText: 'Запад' }).waitFor()
    await a.at('.rn-ping-pin').waitFor()
    await markerHit(a, 1, 2)
    await shot(a.page, 'signal')
    const intermission = (active, text = '') =>
      host.exchange('room.break', { active, text }, host.status().view.sessionId)
    await intermission(true, 'Короткий перерыв')
    await a.page.locator('.rn-focus-notice', { hasText: 'Общая пауза' }).waitFor()
    const banner = a.at(tool('intermission'))
    await banner.waitFor()
    assert.match(await banner.textContent(), /Короткий перерыв/)
    await a.at(exit).click({ trial: true })
    await banner.click({ trial: true })
    await shot(a.page, 'intermission')
    await intermission(false)
    await gone(banner)
    assert.equal(host.status().view.revision, revision)
    await send({ kind: 'pause', paused: true })
    await a.page.locator('.rn-focus-notice', { hasText: 'Пауза' }).waitFor()
    await shot(a.page, 'paused')
    await send({ kind: 'pause', paused: false })
    await gone(a.page.locator('.rn-focus-notice', { hasText: 'Пауза' }))
    await a.at(exit).click()
    const away = await route(a, 8)
    assert.equal(away.map.fog.rows[2][1], '1')
    await gone(a.at(marker(1, 2)))
    await a.at(tool('mapNotes')).click()
    assert.equal(await a.at(control('row')).count(), 0)
    await a.at(control('x')).fill('1')
    await a.at(control('y')).fill('2')
    await a.at(control('open')).click()
    await a.at('.rn-personal-error:not(:empty)').waitFor()
    await a.page.keyboard.press('Escape')
    await route(a, 2)
    await a.at(marker(1, 2)).waitFor()
    await a.at(cell(1, 2)).click({ button: 'right' })
    await a.at('[data-context-note]').click()
    assert.equal(await a.at(control('text')).inputValue(), first)
    await assign(null)
    await gone(a.at(notesDialog))
    await gone(a.at(marker(1, 2)))
    assert.equal(await a.page.locator('.rn-map-notes textarea').count(), 0)
    await assign(a.me)
    await a.at(marker(1, 2)).waitFor()
    await a.page.keyboard.press('Control+k')
    const finder = a.at('dialog[open] [role=combobox]')
    await finder.fill(first)
    await a.at('.rn-find-row[data-kind=note]').waitFor()
    await assign(null)
    await gone(a.at('.rn-find-row[data-kind=note]'))
    if (await finder.isVisible()) await a.page.keyboard.press('Escape')
    await assign(a.me)
    await a.at(marker(1, 2)).waitFor()
    await a.at(tool('focusMode')).click()
    await send({ kind: 'delegate', player: a.me })
    await a.at('.np-runner:not(.rn-player) .rn-cell').waitFor()
    await gone(a.at(exit))
    await gone(a.at(marker(1, 2)))
    await b.at(marker(1, 2)).waitFor()
    await b.at(tool('mapNotes')).click()
    assert.ok((await b.at(control('row')).innerText()).includes(second))
    await b.page.keyboard.press('Escape')
    assert.deepEqual(traffic, [])
    assert.doesNotMatch(JSON.stringify(host.status()), /PrivatePoint/)
    console.log('Two guests, shared ping, intermission, pause, fog memory, reassignment, stale search and delegated GM')
  } finally {
    try { await Promise.all(guests.map(g => g.close())) }
    finally { host.close(); await server?.close() }
  }
}

// Run the desktop renderer with assets from the desktop protocol, a real game
// controller and one shared profile. No installed app or user directory is used.
async function desktop(browser) {
  const page = await browser.newPage({ viewport: { width: 1024, height: 680 },
    reducedMotion: 'reduce', serviceWorkers: 'block' })
  const at = selector => page.locator(selector).first()
  const origin = 'https://personal-map.invalid'
  const game = gameController(), errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(5000)
  async function render(next) {
    await page.evaluate(status => window.show(status), next)
    await settle(page)
  }
  async function move(board) {
    const result = await game.table.dispatch({ kind: 'set', actor: 'place', field: 'место', value: board })
    assert.ok(result.ok, result.message)
    assert.equal(game.table.status().view.map.board.id, board)
    await render(game.table.status())
  }
  const readNote = async expected => {
    await at(tool('mapNotes')).click()
    assert.equal(await page.locator(control('row')).count(), expected ? 1 : 0)
    if (expected) assert.ok((await at(control('row')).innerText()).includes(expected))
    await page.keyboard.press('Escape')
    await gone(at(notesDialog))
  }
  try {
    await page.route('**/*', async route => {
      const { origin: from, pathname } = new URL(route.request().url())
      if (from !== origin || pathname === '/favicon.ico') return route.abort()
      if (pathname === '/') return route.fulfill({ contentType: 'text/html',
        body: '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/desktop/theme.css">' +
          '<link rel="stylesheet" href="/packages/runner/style.css"><header></header><main><section id="runner"></section></main>' })
      const response = await resource({ url: 'np://desktop' + pathname, method: 'GET' })
      if (!response.ok) { errors.push(pathname); return route.abort() }
      return route.fulfill({ contentType: response.headers.get('content-type'), body: Buffer.from(await response.arrayBuffer()) })
    })
    await page.goto(origin)
    await page.exposeFunction('checkAction', cmd => game.table.check(cmd))
    await page.exposeFunction('issue', async cmd => {
      const result = await game.table.dispatch(cmd)
      return { result, status: game.table.status() }
    })
    await page.evaluate(async () => {
      const { setLanguage } = await import('/packages/runner/locale.js')
      setLanguage('en')
      document.documentElement.dataset.npTheme = 'daylight'
      const { mountRunner } = await import('/packages/runner/view.js')
      window.show = data => {
        window.state = data
        window.runner.update(data)
      }
      window.runner = mountRunner(document.querySelector('#runner'), {
        status: async () => window.state,
        check: cmd => window.checkAction(cmd),
        async dispatch(cmd) {
          const { result, status } = await window.issue(cmd)
          window.show(status)
          return result
        },
      })
    })
    const blank = (id, grid) => blankProject(undefined, {
      name: 'Blank board', id, map: true, width: 8, height: 6, grid,
    })
    const one = blank('blankA', 'square'), two = blank('blankB', 'hex')
    await render(game.play(blankProject(undefined, { map: false })))
    assert.equal(await at(tool('mapNotes')).isVisible(), false)
    assert.equal(await at(tool('focusMode')).isVisible(), false)
    await render(game.play(one))
    const before = game.download()
    await editAt({ page, at }, 1, 2, 'Empty square')
    await at(tool('focusMode')).click()
    await at(exit).click()
    assert.deepEqual(game.download(), before)
    await render(game.play(two))
    await readNote(null)
    await editAt({ page, at }, 1, 2, 'Empty hex')
    await render(game.recover(one, before))
    await readNote('Empty square')
    await render(game.play(two))
    await readNote('Empty hex')
    const parcel = JSON.parse(await readFile(art('parcel'), 'utf8'))
    await render(game.play(parcel))
    await editAt({ page, at }, 1, 2, 'Courtyard')
    await at(tool('mapNotes')).click()
    await at(control('row')).click()
    await at(control('text')).fill('This draft belongs to the yard')
    await move('depot')
    await gone(at(notesDialog))
    await readNote(null)
    await editAt({ page, at }, 1, 2, 'Warehouse')
    await at(tool('mapNotes')).click()
    await shot(page, 'desktop-depot')
    await page.keyboard.press('Escape')
    await move('yard')
    await readNote('Courtyard')
    await move('depot')
    await readNote('Warehouse')
    assert.deepEqual(errors, [])
    console.log('Desktop protocol, no map, blank boards with identical titles, save, restore, atlas switch and return')
  } catch (error) {
    await shot(page, 'desktop-failed')
    if (errors.length) console.error(errors)
    throw error
  } finally { game.close(); await page.close() }
}

await session(async (browser, server) => {
  await desktop(browser)
  await twoGuests(browser)
  for (const grid of ['square', 'hex']) await exercise(browser, server, grid)
})
