// Real Maker controls and native pointer input, with the --smoke file
// dialogs redirected to a fresh profile. Markers are recorded separately.
import assert from 'node:assert/strict'
import { basename, join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { setTimeout as pause } from 'node:timers/promises'
import { buildProject, readProject, encodeSave, decodeSave } from '../packages/project/index.js'
import { createSession } from '../packages/engine/index.js'

const makerControl = id => '[data-maker="' + id + '"]'
const graph = '[data-maker=portal-window][data-ready=true]'
const control = id => graph + ' [data-portal="' + id + '"]'
const node = id => graph + ' [data-board="' + id + '"]'
const query = selector => 'document.querySelector(' + JSON.stringify(selector) + ')'
const gate = '[data-zone-field=portal]'
const homeTile = '[data-cell="1,1"]', upstairs = '[data-cell="2,1"]'

function verifyPassage(build) {
  const { scene } = build
  assert.deepEqual(scene.participants, ['ira', 'lev'])
  assert.deepEqual(scene.atlas.boards.map_2.map.pieces, ['ira', 'lev'])
  assert.equal(scene.atlas.boards.map_2.label, 'Верхняя палуба')
  const [door] = scene.zones, [upper] = scene.atlas.boards.map_2.zones
  assert.ok(door.logic.portal && upper.logic.portal)
  assert.equal(door.label, 'Люк')
  assert.deepEqual(door.cells, [{ x: 1, y: 1 }])
  assert.deepEqual(upper.cells, [{ x: 2, y: 1 }])
  assert.equal(scene.portals.length, 1)
  const [link] = scene.portals
  assert.equal(link.label, 'Подъём')
  assert.equal(link.twoWay, false)
  assert.deepEqual(link.from, { board: 'deck', zone: door.id, spawn: { x: 1, y: 1 } })
  assert.deepEqual(link.to, { board: 'map_2', zone: upper.id, spawn: { x: 3, y: 0 } })
  assert.deepEqual(link.when, { id: 'panel', field: 'свет', equals: false })
  const { region, floor, location } = scene.boardLayout.map_2
  assert.deepEqual([region, floor, location], ['Север', '2', 'Башня'])
  const step = { kind: 'action', actor: 'ira', action: 'Шаг', args: { x: 1, y: 1 } }
  function dispatch(game, command) {
    const { sessionId, revision } = game.view('gm')
    const result = game.dispatch('gm', { ...command, sessionId, revision, requestId: 'pg51-' + revision })
    assert.ok(result.ok, result.message)
    return game.view('gm')
  }
  // The condition must close the passage while still allowing the step.
  const lit = createSession(build)
  const ready = dispatch(lit, { kind: 'set', actor: 'panel', field: 'готовность', value: 2 })
  assert.equal(ready.entities.panel.fields.свет, true)
  const blocked = dispatch(lit, step)
  assert.deepEqual(blocked.entities.ira.position, link.from.spawn)
  assert.equal(blocked.map.board.id, 'deck')
  assert.equal(blocked.portal, undefined)

  const game = createSession(build)
  assert.equal(game.view('gm').turns.current, 'ira')
  assert.equal(dispatch(game, step).portal.id, link.id)
  const arrived = dispatch(game, { kind: 'portal', id: link.id, accept: true })
  assert.deepEqual(arrived.entities.ira.position, link.to.spawn)
  assert.deepEqual(arrived.entities.lev.position, { x: 4, y: 0 })
  assert.equal(arrived.map.board.id, 'map_2')
  assert.equal(arrived.portal, undefined)
  const state = decodeSave(encodeSave(build, game.save()), build)
  const restored = createSession(build, { state }).view('gm')
  assert.equal(restored.map.board.id, 'map_2')
  assert.deepEqual(restored.entities.ira.position, link.to.spawn)
  assert.deepEqual(restored.entities.lev.position, arrived.entities.lev.position)
}

export async function graphTutorial({ maker, home, at, frames, testPath }) {
  for (const flag of ['--smoke', '--smoke-platform', '--smoke-platform-graph'])
    assert.ok(process.argv.includes(flag))
  assert.match(basename(testPath), /^NP-smoke-[A-Za-z0-9]{6}$/)
  const web = frames.get('maker').web
  const { js, until, click } = maker
  const demo = new URL('../examples/lighthouse.json', import.meta.url)
  const before = await readFile(demo, 'utf8')
  const ready = () => until('document.body.dataset.section === "maker" && !document.querySelector("dialog[open]") && ' +
    query(makerControl('inspect')) + '?.textContent === "Проверить"', 'Проверка проекта')
  const exists = selector => until(query(selector), selector)
  const value = selector => js(query(selector) + '.value')
  const checked = selector => js(query(selector) + '.checked')
  const text = selector => js(query(selector) + '.innerText')
  const dom = (fn, ...args) => js('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')')
  async function fill(selector, next) {
    await exists(selector)
    await dom((key, val) => {
      const field = document.querySelector(key)
      field.focus()
      field.value = val
      field.dispatchEvent(new Event('input', { bubbles: true }))
      field.dispatchEvent(new Event('change', { bubbles: true }))
    }, selector, next)
    assert.equal(await value(selector), next)
  }
  async function frame(id, ...selectors) {
    for (const key of selectors) await exists(key)
    // Let any map repaint finish. The hidden native window must have a
    // real, visible target under each marker, including the scrolling dock.
    await pause(125)
    const missed = await dom(keys => keys.filter(key => {
      const target = document.querySelector(key)
      const r = target.getBoundingClientRect()
      return !r.width || !r.height || target.disabled || target.closest('[inert]') ||
        !target.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
    }), selectors)
    assert.deepEqual(missed, [], id + ' · ' + missed.join(', '))
    assert.doesNotMatch(await text('body'), /NP-smoke-|[a-z]:[\\/]Users[\\/]|127\.0\.0\.1/i)
    await maker.point('pg51-' + id, ...selectors)
  }
  const pointer = (type, x, y, options = {}) => web.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), ...options })
  async function gesture(start, end) {
    const center = selector => dom(key => {
      const b = document.querySelector(key).getBoundingClientRect()
      return [b.x + b.width / 2, b.y + b.height / 2]
    }, selector)
    const [x, y] = await center(start)
    web.focus()
    pointer('mouseMove', x, y)
    pointer('mouseDown', x, y, { button: 'left', clickCount: 1 })
    const [u, v] = end ? await center(end) : [x, y]
    if (end) for (let n = 1; n <= 14; n++) {
      pointer('mouseMove', x + (u - x) * n / 14, y + (v - y) * n / 14, { modifiers: ['leftButtonDown'] })
      await pause(18)
    }
    pointer('mouseUp', u, v, { button: 'left', clickCount: 1 })
    pointer('mouseMove', 4, 4)
    await pause(160)
  }

  await ready()
  await click('[data-quick=library]')
  const beacon = '[data-story=lighthouse]', edit = '[data-operation=edit]'
  const search = '.np-shelf-search input'
  await fill(search, 'Маяк перед туманом')
  await click(beacon)
  await frame('library', search, beacon, edit)
  await click(edit)
  await ready()
  assert.equal(await text('#context'), 'Маяк перед туманом')
  await frame('tools', '[data-tool=zone]')
  await click('[data-tool=zone]')
  const custom = '[data-zone-preset=zone]'
  await click(custom)
  await frame('lower', custom, homeTile)
  await gesture(homeTile)
  await ready()
  await frame('properties', makerControl('edit-zone'))
  await click(makerControl('edit-zone'))
  const name = '[data-zone-field=label]', ok = '#maker dialog[open] button[type=submit]'
  await fill(name, 'Люк')
  assert.equal(await checked(gate), false)
  await click(gate)
  assert.equal(await checked(gate), true)
  await frame('checkbox', name, gate, ok)
  await click(ok)
  await exists(graph)
  assert.equal(await value(control('find')), 'deck')
  assert.equal(await value(control('origin')), 'zone_1')
  await frame('atlas', control('add'))
  await click(control('add'))
  await fill(control('new-name'), 'Верхняя палуба')
  assert.equal(await checked(control('new-link')), true)
  await click(control('new-link'))
  assert.equal(await checked(control('new-link')), false)
  assert.equal(await checked(control('new-party')), true)
  assert.equal(await value(control('new-id')), 'map_2')
  await frame('new', control('new-name'), control('new-link'), control('create'))
  await click(control('create'))
  await exists(node('map_2'))
  await frame('separate', control('apply'))
  await click(control('apply'))
  await ready()

  const picker = makerControl('board-picker')
  await frame('choose', picker, '[data-tool=zone]')
  await fill(picker, 'map_2')
  await click('[data-tool=zone]')
  const preset = '[data-zone-preset=portal]'
  await click(preset)
  await frame('paint', preset, upstairs)
  await gesture(upstairs)
  await exists(graph)
  assert.equal(await value(control('find')), 'map_2')
  assert.equal(await value(control('origin')), 'portal_1')
  const a = node('map_2') + ' [data-door=portal_1]', b = node('deck') + ' [data-door=zone_1]'
  await frame('drag', a, b)
  await gesture(a, b)
  await exists(control('link-name'))
  assert.equal(await value(control('from-map')), 'map_2')
  assert.equal(await value(control('to-map')), 'deck')
  await fill(control('link-name'), 'Подъём')
  assert.equal(await checked(control('two-way')), true)
  await click(control('two-way'))
  await frame('direction', control('link-name'), control('two-way'), control('checks'))
  await click(control('checks'))
  const link = graph + ' [data-edge="0"]'
  await exists(control('unreachable'))
  assert.equal(await text(control('unreachable')), 'Верхняя палуба')
  await frame('broken', link)
  await click(link)
  await frame('reverse', control('reverse'))
  await click(control('reverse'))
  assert.equal(await value(control('from-map')), 'deck')
  assert.equal(await value(control('to-map')), 'map_2')
  await fill(control('to-x'), '3')
  await fill(control('to-y'), '0')
  await frame('arrival', control('to-x'), control('to-y'))
  await fill(control('when'), '0')
  await fill(control('equals'), 'false')
  const card = node('map_2') + ' [data-portal=select-map]'
  await frame('condition', control('when'), control('equals'), card)
  await click(card)
  await fill(control('region'), 'Север')
  await fill(control('floor'), '2')
  await fill(control('location'), 'Башня')
  await frame('group', control('region'), control('floor'), control('location'))
  await click(control('checks'))
  assert.match(await text(control('panel')), /Связи в порядке/)
  await frame('check', control('checks'), control('apply'))
  await click(control('apply'))
  await ready()
  await frame('save', makerControl('inspect'), '[data-quick=save]', makerControl('export'))
  await click(makerControl('inspect'))
  await until('document.querySelector(".mk-toast:not([hidden])")?.innerText.includes("Проверка пройдена")')
  await ready()
  await click('[data-quick=save]')
  await until(query('#draft-dot') + '.hidden', 'Сохранение черновика')
  const draft = await readProject(join(testPath, 'Черновик'))
  await click(makerControl('export'))
  await until('document.querySelector(".mk-toast:not([hidden])")?.innerText.includes(".npprj")', 'Экспорт архива')
  const archive = await readProject(join(testPath, 'Партия.npprj'))
  const build = buildProject(archive)
  assert.equal(buildProject(draft).id, build.id)
  verifyPassage(build)
  // Open the just-exported file from the local Runner menu. This route
  // creates neither a room nor a connection to an existing game.
  await click('[data-quick=np]')
  await at('home')
  for (const action of ['runner', 'new', 'local', 'open']) await home.click('[data-action=' + action + ']')
  const table = await at('runner')
  await table.until('document.body.dataset.section === "runner"')
  assert.equal((await table.invoke('status')).view.map.board.id, 'deck')
  await table.perform('Шаг', homeTile)
  const confirm = '[data-portal=dialog][open] [data-portal=go]'
  await table.until(query(confirm) + ' && !' + query(confirm) + '.disabled')
  assert.equal((await table.invoke('status')).view.portal.label, 'Подъём')
  assert.doesNotMatch(await table.js('document.body.innerText'), /NP-smoke-|[a-z]:[\\/]Users[\\/]|127\.0\.0\.1/i)
  await table.point('pg51-play', confirm)
  await table.click(confirm)
  await table.until('(await np.status()).view.map.board.id === "map_2"')
  const { view } = await table.invoke('status')
  assert.deepEqual(view.entities.ira.position, { x: 3, y: 0 })
  assert.deepEqual(view.entities.lev.position, { x: 4, y: 0 })
  assert.equal(view.portal, undefined)
  assert.equal(await readFile(demo, 'utf8'), before)
  console.log('NP Maker · 20 portal frames, folder, archive, live local Runner and restored save OK')
}
