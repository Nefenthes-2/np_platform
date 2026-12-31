import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { cellCenter } from '../../engine/grid.js'
import { inspect } from '../../../desktop/inspect.js'
import { newProject } from '../model.js'
import { grid } from '../board.js'
import { addBoard } from '../atlas.js'

function fixture(kind) {
  const project = newProject('Расстановка', 'drag')
  project.rules.grid = kind
  project.rules.types.Piece = { fields: { col: 0, row: 0, ready: true } }
  const piece = (col, row, ready = true) => ({ type: 'Piece', fields: { col, row, ready } })
  const { campaign } = project
  campaign.entities = { first: piece(2, 2), second: piece(4, 3), spare: piece(2, 2, false) }
  campaign.ui.entities = { first: { label: 'Ира' }, second: { label: 'Лев' }, spare: { label: 'Резерв' } }
  campaign.scene.participants = ['first', 'second']
  const terrain = grid(12, 9)
  terrain[4][3] = 0
  terrain[1][1] = 2
  campaign.scene.map = { grid: kind, x: 'col', y: 'row', terrain, pieces: ['spare', 'first', 'second'],
    presence: { spare: 'ready' } }
  assert.deepEqual(inspect(project).errors, [])
  return project
}

export async function checkMapDrag({ page, $, source, dirty, load, tick, viewportCheck }) {
  const viewport = $('[data-maker=map-viewport]')
  const ghost = $('.mk-drag-piece')
  const png = await readFile(new URL('../../../examples/art/lev.png', import.meta.url))
  const selected = () => page.getByLabel('Фигура', { exact: true }).inputValue()
  const changes = () => page.evaluate(() => window.changed)
  const tool = id => $('[data-tool="' + id + '"]').click()
  async function frame() {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    return viewport.evaluate(node => {
      const { x, y, width, height } = node.getBoundingClientRect()
      const { step, left, top, grid } = node.dataset
      return { x, y, width, height, grid, step: +step, left: +left, top: +top,
        sx: width / node.clientWidth, sy: height / node.clientHeight }
    })
  }
  function at(f, [x, y]) {
    const p = cellCenter(f, { x, y }, f.step)
    const px = (f.left + p.x) * f.sx, py = (f.top + p.y) * f.sy
    assert.ok(px > 0 && py > 0 && px < f.width && py < f.height, 'visible cell ' + [x, y])
    return [f.x + px, f.y + py]
  }
  async function drag(from, to, { modifier, button = 'left', during } = {}) {
    const f = await frame()
    await page.mouse.move(...at(f, from))
    if (modifier) await page.keyboard.down(modifier)
    await page.mouse.down({ button })
    try {
      await page.mouse.move(...(to ? at(f, to) : [f.x - 12, f.y + f.height / 2]), { steps: 4 })
      if (during) await during()
    } finally {
      await page.mouse.up({ button })
      if (modifier) await page.keyboard.up(modifier)
    }
    await tick()
  }
  const key = async code => { await page.keyboard.press(code); await tick() }
  const click = async p => { await page.mouse.click(...at(await frame(), p)); await tick() }
  async function nameAt(point, expected) {
    const f = await frame()
    const tile = $('[data-cell="' + point + '"]')
    const label = tile.locator('.mk-tile-name')
    assert.ok(await label.isVisible(), 'no name at ' + f.grid + ' ' + f.step)
    assert.equal(await label.textContent(), expected)
    const [x, y] = at(f, point)
    const box = await tile.boundingBox()
    assert.ok(Math.abs((box.x + box.width / 2) - x) <= 1 && Math.abs((box.y + box.height / 2) - y) <= 1,
      'rendered tile must follow the pointer grid at ' + f.grid + ' ' + point + ' step ' + f.step)
    const bounds = await label.boundingBox()
    assert.ok(bounds.width > 0 && bounds.width <= f.step * f.sx + 1)
    if (f.step >= 16 && expected.length <= 3)
      assert.ok(await label.evaluate(n => n.scrollWidth <= n.clientWidth + 1), expected + ' should fit')
    for (const badge of await tile.locator('.mk-reserve:visible, .mk-zone-number:visible').all()) {
      const box = await badge.boundingBox()
      assert.ok(box.y + box.height <= bounds.y + 0.6, (await badge.textContent()) + ' covers the name')
    }
    const hint = await tile.evaluate(el => el.dataset.npHint)
    assert.equal(hint, await tile.getAttribute('aria-label'))
    assert.ok(hint.includes(expected))
  }
  async function zoom(point) {
    const f = await frame()
    await page.mouse.move(...at(f, point))
    await page.mouse.wheel(0, -230)
    await page.waitForFunction(old => Number(document.querySelector('.mk-chart').dataset.step) > old, f.step)
  }
  for (const kind of ['square', 'hex']) {
    await page.setViewportSize({ width: 1024, height: 680 })
    const initial = fixture(kind)
    initial.assets.lev = { name: 'lev.png', mime: 'image/png', data: png.toString('base64') }
    initial.campaign.ui.entities.second.portrait = 'lev'
    initial.campaign.scene.zones = [{ mode: 'turns', cells: [{ x: 4, y: 3 }], participants: ['first'] }]
    assert.deepEqual(inspect(initial).errors, [])
    await load(initial)
    await tick()
    await $('[data-cell="4,3"] img').waitFor()
    assert.match(await $('.mk-map-tip').innerText(), /ЛКМ · перенос фигуры/)
    assert.match(await $('[data-tool=select]').getAttribute('data-np-hint'), /перенос фигуры/)
    let before = await changes()
    assert.equal(await selected(), 'first')
    const camera = await frame()
    await nameAt([4, 3], 'Лев')
    await nameAt([2, 2], 'Ира')
    await viewportCheck('cursor-' + kind)
    const costs = $('[data-maker=show-unit-cost]')
    assert.equal(await costs.getAttribute('aria-pressed'), 'false')
    if (kind === 'square') {
      assert.equal(await $('.mk-cost').count(), 2)
      assert.equal(await $('[data-cell="1,1"] .mk-cost').innerText(), '2')
      assert.equal(await $('[data-cell="3,4"] .mk-cost').innerText(), '×')
      assert.match(await $('[data-cell="0,0"]').getAttribute('aria-label'), /Цена 1/)
      await costs.click()
      assert.equal(await $('[data-cell="0,0"] .mk-cost').innerText(), '1')
      assert.equal(await dirty(), false)
      assert.deepEqual(await source(), initial)
      assert.equal(await changes(), before)
      await load(initial)
      await tick()
      before = await changes()
      assert.equal(await costs.getAttribute('aria-pressed'), 'true')
      await costs.click()
      assert.equal(await $('.mk-cost').count(), 2)
    }
    await drag([4, 3], [6, 4], { during: async () => {
      await ghost.locator('img').waitFor()
      assert.equal(await viewport.evaluate(el => getComputedStyle(el).cursor), 'grabbing')
      assert.equal(await changes(), before)
      assert.equal(await selected(), 'first')
      assert.deepEqual((await source()).campaign, initial.campaign)
    } })
    const moved = structuredClone(initial)
    Object.assign(moved.campaign.entities.second.fields, { col: 6, row: 4 })
    assert.deepEqual(await source(), moved, 'move unselected piece in one gesture on ' + kind)
    assert.equal(await selected(), 'second')
    assert.equal(await changes(), before + 1)
    assert.equal(await $('[data-tool=select]').getAttribute('aria-pressed'), 'true')
    assert.deepEqual(await frame(), camera)
    await key('Control+z')
    assert.deepEqual(await source(), initial)
    assert.equal(await dirty(), false)
    await key('Control+y')
    assert.deepEqual(await source(), moved)
    await key('Control+z')
    await click([4, 3])
    await $('[data-maker=cell-targets] [data-pick=zone]').click()
    await $('[data-fragment=move]').click()
    await click([6, 4])
    await page.waitForFunction(() => !document.querySelector('.mk-chart[aria-busy=true]'))
    const zoneMoved = structuredClone(initial)
    zoneMoved.campaign.scene.zones[0].cells = [{ x: 6, y: 4 }]
    assert.deepEqual(await source(), zoneMoved, 'explicit Move still moves the zone on ' + kind)
    await key('Control+z')
    assert.deepEqual(await source(), initial)
    // Even an explicitly selected layer must not swallow a drag on its occupant.
    await click([4, 3])
    await $('[data-maker=cell-targets] [data-pick=zone]').click()
    await drag([4, 3], [6, 4], { during: () => ghost.locator('img').waitFor() })
    assert.deepEqual(await source(), moved, 'move the piece, leave the mode zone in place on ' + kind)
    await key('Control+z')
    assert.deepEqual(await source(), initial)
    const multiple = $('[data-maker=multiple]')
    await multiple.click()
    if (await selected() === 'second') await click([4, 3])
    await click([4, 3])
    assert.equal(await selected(), 'second')
    assert.equal(await multiple.getAttribute('aria-pressed'), 'true')
    await drag([4, 3], [6, 4], { during: () => ghost.locator('img').waitFor() })
    assert.deepEqual(await source(), moved, 'a one-piece selection must not pan the camera on ' + kind)
    assert.deepEqual(await frame(), camera)
    await key('Control+z')
    if (await multiple.getAttribute('aria-pressed') === 'true') await multiple.click()
    const [x, y] = at(camera, [4, 3])
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 3, y + 1)
    await page.mouse.up()
    assert.equal(await selected(), 'second')
    const count = await changes()
    await drag([2, 2], [4, 3], { during: async () => {
      await page.mouse.move(...at(camera, [2, 2]))
    } })
    // Failed and interrupted drags must not consume redo or advance a stack.
    for (const [target, text] of [[[2, 2], 'Клетка занята'], [[3, 4], 'Клетка закрыта']]) {
      await drag([4, 3], target, { during: async () => {
        assert.equal(await viewport.evaluate(el => getComputedStyle(el).cursor), 'not-allowed')
      } })
      await $('.mk-toast').filter({ hasText: text }).waitFor()
    }
    for (const cancel of ['Escape', 'blur', 'pointercancel', 'lostpointercapture']) {
      await viewport.evaluate(el => el.addEventListener('pointerdown', e => { window.dragId = e.pointerId }, { once: true }))
      await drag([2, 2], [6, 4], { during: async () => {
        await ghost.waitFor()
        if (cancel === 'Escape') await key('Escape')
        else if (cancel === 'blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')))
        else if (cancel === 'pointercancel') await viewport.evaluate(el =>
          el.dispatchEvent(new PointerEvent('pointercancel', { pointerId: window.dragId })))
        else {
          await viewport.evaluate(el => el.releasePointerCapture(window.dragId))
          await page.mouse.move(...at(camera, [5, 4]))
        }
        await ghost.waitFor({ state: 'detached' })
      } })
    }
    assert.equal(await selected(), 'second')
    assert.equal(await changes(), count)
    assert.deepEqual(await source(), initial)
    assert.deepEqual(await frame(), camera)
    await key('Control+y')
    assert.deepEqual(await source(), moved)
    await key('Control+z')

    await drag([2, 2], [5, 3])
    assert.equal(await selected(), 'first')
    assert.equal((await source()).campaign.entities.first.fields.col, 5)
    await key('Control+z')
    await click([2, 2])
    await click([2, 2])
    assert.equal(await selected(), 'spare')
    await nameAt([2, 2], 'Резерв')
    await drag([2, 2], [4, 3])
    await nameAt([4, 3], 'Резерв')
    await drag([4, 3], [3, 4])
    const stack = await source()
    assert.deepEqual(stack.campaign.entities.spare.fields, { col: 3, row: 4, ready: false })
    assert.deepEqual(stack.campaign.entities.first, initial.campaign.entities.first)
    assert.deepEqual(stack.campaign.entities.second, initial.campaign.entities.second)
    assert.deepEqual(inspect(stack).errors, [])
    await key('Control+z')
    await key('Control+z')

    for (const gesture of [{ modifier: 'Space' }, { button: 'middle' }, { button: 'right' }, {}]) {
      await drag(gesture.modifier || gesture.button ? [4, 3] : [5, 3], [7, 4], gesture)
      assert.ok((await frame()).left > camera.left + 20)
      await key('0')
    }
    assert.deepEqual(await source(), initial)
    await tool('floor')
    await page.keyboard.down('Alt')
    await click([3, 4])
    await page.keyboard.up('Alt')
    assert.equal(await $('[data-tool=wall]').getAttribute('aria-pressed'), 'true')
    await tool('waves')
    await drag([4, 3], [6, 3])
    const painted = await source()
    assert.deepEqual(painted.campaign.entities, initial.campaign.entities)
    assert.equal(painted.campaign.scene.map.terrain[3][4], 2)
    await key('Control+z')
    await drag([4, 3], [6, 3], { during: () => key('Escape') })
    assert.equal(await $('[data-tool=waves]').getAttribute('aria-pressed'), 'true')
    assert.equal(await $('[data-cell="2,2"].mk-selected .mk-tile-name').textContent(), 'Резерв')
    await key('Escape')
    assert.equal(await $('[data-tool=select]').getAttribute('aria-pressed'), 'true')
    assert.equal(await selected(), 'spare')
    await key('Escape')
    assert.equal(await selected(), '')
    assert.deepEqual(await source(), initial)
    assert.equal(await dirty(), false)
    await zoom([4, 3])
    const enlarged = await frame()
    await drag([4, 3], null)
    assert.deepEqual(await source(), initial)
    await drag([4, 3], [6, 4])
    assert.deepEqual(await source(), moved)
    assert.deepEqual(await frame(), enlarged)
    await key('Control+z')

    const atlas = fixture(kind)
    addBoard(atlas, inspect(atlas), { key: 'other', label: 'Башня', clone: true, pieces: 'all' })
    atlas.campaign.scene.atlas.boards.other.map.terrain[4][6] = 0
    await load(atlas)
    await drag([4, 3], [6, 4])
    await $('.mk-toast').filter({ hasText: 'Башня' }).waitFor()
    assert.deepEqual(await source(), atlas)

    // At fit a large map only has dots. Keep a label for every zoom above it,
    // including the canvas/DOM boundary, even under a scaled application shell.
    const large = fixture(kind)
    large.campaign.scene.map.terrain = grid(36, 27)
    for (const id of ['first', 'spare']) Object.assign(large.campaign.entities[id].fields, { col: 16, row: 13 })
    Object.assign(large.campaign.entities.second.fields, { col: 18, row: 13 })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.evaluate(() => { document.querySelector('#maker').style.zoom = '1.25' })
    await load(large)
    const fit = await frame()
    assert.ok(await $('.mk-minimap').evaluate(el => el.dataset.npHint && el.getAttribute('aria-label')))
    assert.ok(await $('.mk-scale').evaluate(el => el.dataset.npHint))
    assert.ok(fit.step < 24)
    assert.ok(await $('[data-cell="18,13"] .mk-tile-name').isHidden())
    for (let i = 0; i < 9; i++) {
      await key('Equal')
      await nameAt([18, 13], 'Лев')
      await nameAt([16, 13], 'Ира')
      if (i === 0 || i === 3) await viewportCheck('cursor-' + kind + '-' + i)
    }
    await drag([18, 13], [17, 12])
    assert.deepEqual((await source()).campaign.entities.second.fields, { col: 17, row: 12, ready: true })
    await key('Control+z')
    assert.deepEqual(await source(), large)
    await page.evaluate(() => { document.querySelector('#maker').style.zoom = '' })
  }
  console.log('Maker cursor drag on square and hex, stacks, names, camera, brushes, atlas, undo and cancellation passed')
}
