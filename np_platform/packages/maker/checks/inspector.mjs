import assert from 'node:assert/strict'
import { example } from '../../../desktop/examples.js'
import { inspect } from '../../../desktop/inspect.js'
import { addBoard } from '../atlas.js'

async function crossingLayers() {
  const project = await example('loot', (name, data) => ({ name, data: data.toString('base64'), mime: 'image/png' }))
  project.campaign.scene.zones.push(
    { id: 'veil', label: 'Туманная отмель', cells: [{ x: 5, y: 3 }], logic: { cost: 2, visibility: 'hide' } },
    { id: 'quay', label: 'Выход к переправе', cells: [{ x: 5, y: 3 }], logic: { portal: true } })
  assert.deepEqual(inspect(project).errors, [])
  return project
}

export async function checkInspector({ page, $, press, field, modal, tick, load, dirty, source, submit, viewportCheck }) {
  const cell = key => $('[data-cell="' + key + '"]')
  const target = $('[data-inspector]')
  const inspectKind = async (type, key) => {
    assert.equal(await target.getAttribute('data-inspector'), type)
    if (key) assert.equal(await target.getAttribute('data-cell-key'), key)
    if (type !== 'entity' && type !== 'group') {
      assert.equal(await $('.mk-selected[data-cell], .mk-inspector .mk-hero, [data-party][aria-pressed=true]').count(), 0)
      assert.equal(await $('.mk-inspector [aria-label="Снять с карты"]').count(), 0)
    }
  }
  const key = name => page.keyboard.press(name)
  const project = await crossingLayers()
  await page.setViewportSize({ width: 1366, height: 768 })
  await load(project)
  await tick()
  await cell('2,4').click()
  await inspectKind('entity', '2,4')
  assert.equal(await $('[data-party][aria-pressed=true]').getAttribute('data-party'), 'lev')
  await cell('3,4').hover()
  await inspectKind('entity', '2,4')
  await viewportCheck('inspector-piece')
  await cell('3,4').click()
  await inspectKind('cell', '3,4')
  await viewportCheck('inspector-ground')
  await cell('5,3').click()
  await inspectKind('cell', '5,3')
  assert.equal(await target.locator('[data-origin=cost]').innerText(), 'Туманная отмель')
  assert.equal(await target.locator('[data-origin=visibility]').innerText(), 'Туманная отмель')
  const popup = $('[data-maker=cell-targets]')
  await viewportCheck('inspector-layers')
  await popup.locator('[data-pick-id=veil]').click()
  await inspectKind('zone', '5,3')
  assert.equal(await target.getAttribute('data-selected-zone'), 'veil')
  await press('inspect-zone')
  await field('Название зоны').fill('Отмель')
  await submit()
  assert.equal((await source()).campaign.scene.zones.at(-2).label, 'Отмель')
  assert.deepEqual((await source()).campaign.entities, project.campaign.entities)
  await press('undo')
  await tick()
  await $('[data-inspect-zone=quay]').click()
  await inspectKind('zone', '5,3')
  await viewportCheck('inspector-portal')
  await press('portal-graph')
  await $('[data-maker=portal-window][data-ready=true]').waitFor()
  assert.equal(await $('[data-portal=origin]').inputValue(), 'quay')
  await key('Escape')
  await tick()
  await cell('4,4').click()
  await inspectKind('cell', '4,4')
  await press('clear-selection')
  await inspectKind('none')
  await viewportCheck('inspector-empty')
  assert.deepEqual(await source(), project)
  assert.equal(await dirty(), false)

  await page.setViewportSize({ width: 1024, height: 680 })
  await cell('2,3').focus()
  await key('Enter')
  assert.ok(await popup.evaluate(element => element.contains(document.activeElement)))
  await key('ArrowDown')
  await key('Enter')
  await inspectKind('entity', '2,3')
  assert.equal(await target.getAttribute('data-selected-id'), 'spare')
  await key('ArrowRight')
  await inspectKind('entity', '2,3')
  await key('Shift+F10')
  await inspectKind('cell', '3,3')
  await modal().locator('[data-cell-action=blank]').click()
  await tick()
  await inspectKind('entity', '3,3')
  assert.equal(await target.getAttribute('data-selected-id'), 'empty_0')
  await press('undo')
  await tick()
  await cell('5,3').click({ button: 'right' })
  await modal().locator('[data-cell-zone=quay] [data-cell-action=select-zone]').click()
  await inspectKind('zone', '5,3')
  await viewportCheck('inspector-narrow')
  await key('Escape')
  await inspectKind('none')
  assert.deepEqual(await source(), project)

  project.rules.grid = 'both'
  addBoard(project, inspect(project), { key: 'island', label: 'Дальний остров', width: 7, height: 5 })
  const board = project.campaign.scene.atlas.boards.island
  board.map.grid = 'hex'
  board.zones = [{ id: 'gate', label: 'Ворота', cells: [{ x: 2, y: 1 }], logic: { portal: true } }]
  assert.deepEqual(inspect(project).errors, [])
  await load(project)
  await tick()
  await $('[data-party=ira]').click()
  const boards = $('[data-maker=board-picker]')
  await boards.selectOption('island')
  await inspectKind('none')
  await cell('2,1').click()
  await $('[data-inspect-zone=gate]').click()
  await inspectKind('zone', '2,1')
  await boards.selectOption('')
  await inspectKind('none')
  assert.deepEqual(await source(), project)
  console.log('Maker selection follows pieces, empty cells, layers, portals, keyboard, menu and atlas')
}
