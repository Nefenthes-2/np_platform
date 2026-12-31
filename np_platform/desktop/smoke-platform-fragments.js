// Desktop guide with real pointer gestures and key bindings. All writes go
// through the isolated smoke pickers, never to the bundled examples.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { buildProject, readProject } from '../packages/project/index.js'

const query = key => 'document.querySelector(' + JSON.stringify(key) + ')'
const tile = point => '.mk-tile[data-cell="' + point + '"]'
const tool = name => '[data-maker="' + name + '"]'
const example = name => readFile(new URL('../examples/' + name + '.json', import.meta.url), 'utf8')
const viewport = tool('map-viewport')
const panel = '[data-inspector=fragment]'
const copy = tool('fragment-copy')
const apply = copy + ' button[type=submit]'
const values = '[data-clone=state]'
const gear = '[data-clone=inventory]'
const members = '[data-clone=members]'
const heroId = '[data-clone-id=ira]'
// Mark the whole label to keep the guide's arrow clear of the option name.
const option = input => 'label.mk-toggle:has(' + input + ')'
const save = '[data-quick=save]'

export async function fragmentsTutorial({ maker, frames, testPath, win }) {
  for (const flag of ['--smoke', '--smoke-platform', '--smoke-platform-fragments']) assert(process.argv.includes(flag))
  assert.match(basename(testPath), /^NP-smoke-[A-Za-z0-9]{6}$/)
  assert.equal(win.isVisible(), false)
  const { web } = frames.get('maker')
  const { js, until, click } = maker
  const outpost = await example('outpost'), expedition = await example('expedition')
  const text = key => js(query(key) + '.innerText')
  const value = key => js(query(key) + '.value')
  const checked = key => js(query(key) + '.checked')
  const label = point => js(query(tile(point)) + '.getAttribute("aria-label")')
  const exists = key => until(query(key) + '?.getClientRects().length', key)
  const reveal = key => js(query(key) + '.scrollIntoView({block:"nearest",inline:"nearest"})')
  const ready = () => until('document.body.dataset.section === "maker" && ' +
    '!document.querySelector("dialog[open], .mk-chart[aria-busy=true]") && ' +
    'document.querySelector("[data-maker=inspect]")?.textContent === "Проверить"', 'Проверка карты')

  async function frame(id, ...selectors) {
    for (const key of selectors) await exists(key)
    // Leaving the board hides the hover tip without choosing a new cell.
    web.sendInputEvent({ type: 'mouseMove', x: 4, y: 4 })
    await js(query('.mk-toast:not([hidden]) button') + '?.click()')
    await pause(120)
    assert.doesNotMatch(await text('body'), /NP-smoke-|[a-z]:[\\/]Users[\\/]|127\.0\.0\.1/i)
    for (const key of selectors) {
      const shown = await js('((node)=>{const r=node.getBoundingClientRect();return !node.disabled && ' +
        '!node.closest("[inert]") && node.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})(' +
        query(key) + ')')
      assert.ok(shown, id + ' · ' + key)
    }
    await maker.point('fr61-' + id, ...selectors)
  }
  async function open(id, name) {
    await ready()
    await click('[data-quick=library]')
    const story = '[data-story="' + id + '"]', edit = '[data-operation=edit]'
    await click(story)
    await reveal(story)
    await frame(id, story, edit)
    await click(edit)
    await ready()
    assert.equal(await text('#context'), name)
  }
  async function key(keyCode, control = false) {
    web.focus()
    const modifiers = control ? ['control'] : []
    for (const type of ['keyDown', 'keyUp']) web.sendInputEvent({ type, keyCode, modifiers })
    await pause(85)
  }
  async function fill(selector, next) {
    await exists(selector)
    web.focus()
    await js(query(selector) + '.select()')
    await web.insertText(next)
    assert.equal(await value(selector), next)
  }
  async function center(point) {
    await exists(tile(point))
    const rect = await js(query(tile(point)) + '.getBoundingClientRect().toJSON()')
    return { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) }
  }
  async function aim(point) {
    web.sendInputEvent({ type: 'mouseMove', ...await center(point) })
    await pause(100)
  }
  async function gesture(from, to, modifier) {
    const start = await center(from), end = to ? await center(to) : start
    const modifiers = modifier ? [modifier] : []
    web.focus()
    web.sendInputEvent({ type: 'mouseMove', ...start, modifiers })
    web.sendInputEvent({ type: 'mouseDown', ...start, button: 'left', clickCount: 1, modifiers })
    if (to) for (let i = 1; i <= 8; i++) {
      web.sendInputEvent({ type: 'mouseMove', modifiers: [...modifiers, 'leftButtonDown'],
        x: Math.round(start.x + (end.x - start.x) * i / 8), y: Math.round(start.y + (end.y - start.y) * i / 8) })
      await pause(16)
    }
    web.sendInputEvent({ type: 'mouseUp', ...end, button: 'left', clickCount: 1, modifiers })
    await pause(120)
  }

  // Move the ground underneath a pair. Undo it before copying just the two
  // heroes, with default field values and no new members in the turn order.
  await open('outpost', 'Заслон')
  const pieces = '[data-fragment-layer=pieces]', undo = tool('undo')
  await frame('box', tile('2,1'), tile('3,4'))
  await gesture('2,1', '3,4', 'shift')
  await exists(panel)
  assert.match(await text(panel), /Клеток 8 · Фигур 2/)
  assert.equal(await js('document.querySelectorAll("[data-fragment-layer]:checked").length'), 6)
  await frame('layers', pieces, tile('2,1'), tile('6,1'))
  await click(pieces)
  assert.match(await text(panel), /Клеток 8 · Фигур 0/)
  await gesture('2,1', '6,1')
  const move = tool('fragment-move'), walls = '[data-transfer-layer=walls]'
  const transfer = move + ' button[type=submit]'
  await exists(move)
  assert.ok(await checked(walls))
  assert.equal(await js(query('[data-transfer-layer=pieces]')), null)
  await frame('move-filter', option(walls), transfer)
  await click(transfer)
  await exists(undo + ':enabled')
  await ready()
  assert.match(await label('3,1'), /Цена 1/)
  assert.match(await label('7,1'), /Закрыто для движения/)
  assert.match(await label('2,2'), /Ира/)
  assert.match(await label('3,4'), /Лев/)
  await frame('move', tile('3,1'), tile('7,1'), undo)
  await click(undo)
  await ready()
  assert.match(await label('3,1'), /Закрыто для движения/)
  assert.match(await label('7,1'), /Цена 1/)
  assert.ok(await js(query('#draft-dot') + '.hidden'))

  await frame('pair', tile('2,2'), tile('3,4'), tile('5,2'))
  await gesture('2,2')
  await gesture('3,4', null, 'control')
  await exists('[data-inspector=group][data-selected-count="2"]')
  await key('C', true)
  await exists('[data-fragment=paste]')
  await key('V', true)
  await exists(viewport + '[data-fragment=copy]')
  await aim('5,2')
  await exists(viewport + '[data-fragment-invalid]')
  assert.match(await text('.mk-frag-note'), /Клетка занята · 5, 2/)
  await frame('occupied', '.mk-frag-note', tile('6,2'))
  assert.match(await text('.mk-frag-note'), /Клетка занята · 5, 2/)
  await key('Escape')
  await exists(viewport + ':not([data-fragment])')
  assert.ok(await js(query('#draft-dot') + '.hidden && ' + query(undo) + '.disabled'))
  await key('V', true)
  await exists(viewport + '[data-fragment=copy]')
  await aim('6,2')
  await exists(viewport + '[data-fragment=copy]:not([data-fragment-invalid])')
  await key('Enter')
  await exists(copy)
  assert.equal(await checked(values), false)
  await exists(members + ':enabled:not(:checked)')
  assert.equal(await value(heroId), 'ira-2')
  assert.equal(await value('[data-clone-id=lev]'), 'lev-2')
  const memory = '[data-remember-layers]', only = '[data-transfer-preset=pieces]', layout = '[data-transfer-preview]'
  assert.ok(await checked('[data-transfer-layer=pieces]'))
  assert.equal(await checked(memory), false)
  await frame('remember', only, option(memory), layout)
  await click(only)
  await click(memory)
  await click(layout)
  await exists('.mk-transfer-canvas')
  await frame('layout', layout)
  await click(layout)
  await frame('group', option(values), option(members), apply)
  await click(apply)
  await ready()
  assert.match(await label('6,2'), /Ира 2/)
  assert.match(await label('7,4'), /Лев 2/)
  const range = '[data-inspector=group] [data-inspect-edit=дальность]'
  await exists(range)
  await reveal(range)
  assert.equal(await text(range + ' .mk-inspect-value'), '5')
  await frame('twins', tile('6,2'), range, '[data-fragment=paste]')
  // A wall joining the frame stays unchecked. Removing the chosen pieces
  // from the source entirely must return to the default selection.
  await key('V', true)
  await aim('1,2')
  await key('Enter')
  await exists(copy)
  assert.ok(await checked(memory))
  assert.equal(await js('document.querySelectorAll("[data-transfer-layer]:checked").length'), 1)
  await frame('recall', option(memory), option('[data-transfer-layer=pieces]'))
  await key('Escape')
  await ready()
  await gesture('2,1', '3,4', 'shift')
  await exists(panel)
  await key('C', true)
  await key('V', true)
  await aim('0,1')
  await key('Enter')
  await exists(copy)
  assert.ok(await checked(memory))
  assert.ok(await checked('[data-transfer-layer=pieces]'))
  assert.equal(await checked(walls), false)
  assert.equal(await js('document.querySelectorAll("[data-transfer-layer]:checked").length'), 1)
  await frame('wall-off', option(walls), option(memory))
  await key('Escape')
  await ready()
  await click(pieces)
  await exists(pieces + ':not(:checked)')
  await key('C', true)
  await key('V', true)
  await aim('0,1')
  await key('Enter')
  await exists(copy)
  assert.equal(await checked(memory), false)
  assert.equal(await js(query('[data-transfer-layer=pieces]')), null)
  assert.ok(await checked(walls))
  assert.equal(await js('document.querySelectorAll("[data-transfer-layer]:not(:checked)").length'), 0)
  await frame('reset', option(walls), option(memory))
  await key('Escape')
  await ready()
  assert.ok(await js('!' + query('#draft-dot') + '.hidden'))
  await click(save)
  await until(query('#draft-dot') + '.hidden', 'Сохранение группы')
  const draft = await readProject(join(testPath, 'Черновик'))
  const group = buildProject(draft), initial = JSON.parse(outpost).campaign
  assert.deepEqual(group.scene.participants, initial.scene.participants)
  assert.deepEqual(group.scene.map.pieces, [...initial.scene.map.pieces, 'ira-2', 'lev-2'])
  assert.deepEqual(group.scene.map.landscape, initial.scene.map.landscape)
  for (const [id, entity] of Object.entries(initial.entities)) assert.deepEqual(draft.campaign.entities[id], entity)
  const pair = group.script.entities
  assert.deepEqual(pair['ira-2'].relations.цели, [])
  assert.deepEqual(pair['lev-2'].relations.цели, [])
  assert.equal(pair['ira-2'].relations.напарник, 'lev-2')
  assert.equal(pair['lev-2'].relations.напарник, 'ira-2')
  assert.deepEqual(pair['ira-2'].relations.товарищи, ['ira-2', 'lev-2'])
  assert.deepEqual(pair['lev-2'].relations.товарищи, ['ira-2', 'lev-2'])

  // In a different project, preserve an individual's fields and make real
  // copies of her belongings. A conflicting ID must not create anything.
  await open('expedition', 'Северный тракт')
  const ira = '[data-party=ira]', sabre = '[data-clone-source=sabre]'
  await frame('hero', ira)
  await click(ira)
  await key('Home')
  await exists(tile('12,47'))
  await key('D', true)
  await exists(viewport + '[data-fragment=copy]')
  // A large board only keeps DOM buttons for pieces and the focused cell.
  // Ctrl+D starts one column to the right of the selected hero.
  await key('Right')
  await key('Right')
  await exists(tile('15,47') + '[tabindex="0"]')
  assert.match(await text('.mk-frag-note'), /Вставка \(15, 47\)/)
  await frame('place', tile('15,47'), '[data-fragment=apply]')
  await key('Enter')
  await exists(copy)
  assert.equal(await checked(values), false)
  assert.equal(await checked(gear), false)
  await exists(members + ':enabled:not(:checked)')
  assert.match(await text('[data-clone-source=ira] .mk-clone-status'), /Заново/)
  assert.equal(await value(heroId), 'ira-2')
  await frame('warning', '[data-clone-source=ira] .mk-clone-status span', heroId, apply)
  await fill(heroId, 'ira')
  await click(apply)
  await exists(heroId + '[aria-invalid=true]')
  assert.match(await text('[data-clone-source=ira] .mk-clone-error'), /ID уже занят/)
  assert.ok(await js(query('#draft-dot') + '.hidden && ' + query(undo) + '.disabled'))
  await frame('id', '[data-clone-source=ira] .mk-clone-fields', option(values), option(gear))
  await fill(heroId, 'ira-east')
  await exists(heroId + '[aria-invalid=false]')
  await click(values)
  await click(gear)
  await exists(members + ':checked:disabled')
  await exists(sabre)
  assert.equal(await value('[data-clone-id=scope]'), 'scope-2')
  assert.equal(await value('[data-clone-id=sabre]'), 'sabre-2')
  assert.match(await text(sabre), /Новый владелец → ira-east/)
  await reveal(sabre)
  const scopeOwner = '[data-clone-source=scope] .mk-clone-status span'
  assert.equal(await text(scopeOwner), 'Новый владелец → ira-east')
  await frame('owner', scopeOwner, sabre + ' .mk-clone-status span', apply)
  await click(apply)
  await ready()
  assert.match(await label('15,47'), /Ира 2/)
  await frame('items', tile('15,47'), tool('entities'))
  await click(tool('entities'))
  const search = tool('entity-query'), item = '[data-entity="sabre-2"]'
  await fill(search, 'sabre-2')
  await exists(item)
  await frame('search', search, item)
  await click(item)
  const owner = '[data-field="хозяин"]'
  await exists(owner)
  await reveal(owner)
  const ownerButton = '.mk-inspector .mk-selected-head ~ button'
  assert.equal(await text(ownerButton), 'Владелец · Ира 2')
  assert.equal(await text(owner + ' .mk-value'), 'ira-east')
  await frame('verify', ownerButton, owner + ' .mk-value', tool('export'))
  await click(tool('export'))
  await until('document.querySelector(".mk-toast:not([hidden])")?.innerText.includes(".npprj")', 'Экспорт копии')
  const archived = await readProject(join(testPath, 'Партия.npprj'))
  const build = buildProject(archived), actors = build.script.entities
  const hero = actors['ira-east'], original = JSON.parse(expedition).campaign
  assert.deepEqual(build.scene.participants, [...original.scene.participants, 'ira-east'])
  assert.deepEqual(build.scene.map.pieces, [...original.scene.map.pieces, 'ira-east'])
  assert.deepEqual(hero.fields, { ...actors.ira.fields, x: 15, y: 47 })
  assert.deepEqual(hero.relations.вещи, ['scope-2', 'sabre-2'])
  assert.equal(hero.relations.надето, 'sabre-2')
  assert.equal(actors.ira.relations.надето, 'sabre')
  assert.equal(build.ui.entities['ira-east'].label, 'Ира 2')
  for (const id of ['sabre', 'scope']) {
    assert.equal(build.ui.entities[id + '-2'].ownerField, 'хозяин')
    assert.equal(actors[id].relations.хозяин, 'ira')
    assert.equal(actors[id + '-2'].relations.хозяин, 'ira-east')
    assert.deepEqual(actors[id + '-2'].fields, actors[id].fields)
  }
  const added = Object.keys(archived.campaign.entities).filter(id => !Object.hasOwn(original.entities, id))
  assert.deepEqual(added.sort(), ['ira-east', 'sabre-2', 'scope-2'])
  for (const [id, entity] of Object.entries(original.entities)) assert.deepEqual(archived.campaign.entities[id], entity)
  assert.equal(await example('outpost'), outpost)
  assert.equal(await example('expedition'), expedition)
  console.log('Maker · layer move, undo, occupied cell, paired copies, duplicate IDs, owner and archive passed')
}
