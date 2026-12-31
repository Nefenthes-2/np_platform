// node --preserve-symlinks tools/qa/personal-map.mjs [--guide-screens=<new directory>]
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { withTurnBrowser } from '../../packages/runner/qa/turn-feedback.mjs'
import { cell, frame, tool } from '../../packages/runner/qa/map-table.mjs'
import { arrows } from '../guide/geometry.mjs'
import { lesson } from './guide-shots.mjs'
import { serveRunner } from './web-target.mjs'

const output = process.argv.find(arg => arg.startsWith('--guide-screens='))?.slice('--guide-screens='.length)
const guide = await lesson('personal-map', 'pm7')
const step = name => 'pm7-' + name
const start = '[data-story=farhex]', practice = '[data-operation=practice]'
const rock = cell(7, 4), marker = rock + ' .rn-personal-marker'
const control = id => '[data-note=' + id + ']'
const text = control('text'), save = control('save')
const layer = '[data-map-layer=notes]', option = 'label:has(' + layer + ')'
const result = '.rn-find-row[data-kind=note] .rn-find-open'
const search = 'dialog[open] [role=combobox]'
const initial = 'Обход разлома снизу', revised = 'Обход разлома по ряду 6'
const hidden = locator => locator.waitFor({ state: 'hidden' })

async function dismissSaved({ at }) {
  const toast = at('.rn-toast:not([hidden])')
  if (!await toast.isVisible()) return
  assert.match(await toast.innerText(), /Заметка сохранена на устройстве/)
  await toast.locator('button').click()
}

// Validate arrow placement on the exact marks written for the book. With no
// output folder the same exercise checks live targets without storing images.
async function shot({ page, at }, name, ...selectors) {
  const targets = selectors.map(at)
  await page.mouse.move(2, 1)
  await hidden(at('.rn-moving'))
  await frame(page)
  await guide.shot(page, name, ...targets)
  const boxes = output
    ? JSON.parse(await readFile(join(output, step(name) + '.json'), 'utf8'))
    : await Promise.all(targets.map(node => node.boundingBox()))
  assert.equal(boxes.length, targets.length)
  for (const box of boxes) {
    assert.ok(box && box.width > 0 && box.height > 0 && box.x >= 0 && box.y >= 0 &&
      box.x + box.width <= 1366 && box.y + box.height <= 768, step(name))
  }
  const plan = arrows(1366, 768, boxes.map(({ x, y, width, height }) => [x, y, width, height]))
  assert.equal(plan.length, targets.length)
}

async function begin(tab) {
  const { page, at, click, exchange, key, see } = tab
  const filter = '.np-shelf-search [type=search]'
  await at(filter).fill('Сад солёного')
  await click(start)
  assert.equal(await at('#story-title').innerText(), 'Сад солёного ветра')
  await shot(tab, 'start', filter, start, practice)
  const { status } = await exchange('practice', () => click(practice))
  assert.ok(status.practice && status.view.role === 'player' && status.view.entities.ada.controlled)
  assert.equal(status.view.map.fog.rows[4][7], '2')
  assert.equal(status.view.map.tiles[4][7], 0)
  assert.equal(status.view.entities.ada.fields.силы, 86)
  await see(cell(4, 4) + '.rn-mine')
  await page.waitForFunction(() => Array.from(document.querySelectorAll('.rn-hero img')).every(i => i.complete && i.naturalWidth))
  const camera = () => page.evaluate(() => {
    const s = document.querySelector('.rn-scroll')
    return [s.clientWidth, s.clientHeight, s.scrollLeft, s.scrollTop,
      document.querySelector('.rn-grid').style.getPropertyValue('--rn-unit'),
      document.querySelector('.rn-sheet')?.dataset.actorId]
  })
  const before = await camera()
  assert.match(await at(tool('focusMode')).getAttribute('aria-label'), /F8/)
  await shot(tab, 'focus', cell(4, 4), tool('focusMode'))
  await key('F8')
  await see('[data-focus-return]')
  await frame(page)
  const during = await camera()
  assert.ok(during[0] > before[0] && during[1] > before[1])
  assert.equal(await page.locator('.rn-slot:visible, .rn-menu:visible').count(), 0)
  await shot(tab, 'return', cell(4, 4), '[data-focus-return]')
  await click('[data-focus-return]')
  await hidden(at('[data-focus-return]'))
  await frame(page)
  assert.deepEqual(await camera(), before)
}

async function notes(tab) {
  const { page, at, click, see, key } = tab
  await shot(tab, 'cell', rock)
  await at(rock).click({ button: 'right' })
  const add = '[data-context-note]'
  assert.equal(await at(add).innerText(), 'Добавить заметку')
  await shot(tab, 'add', add)
  await click(add)
  await at(text).fill(initial)
  await shot(tab, 'write', text, save)
  await click(save)
  await see(marker)
  await shot(tab, 'layers', rock, tool('mapLayers'))
  await dismissSaved(tab)
  await click(tool('mapLayers'))
  assert.ok(await at(layer).isChecked())
  await shot(tab, 'hide', option)
  await at(layer).uncheck()
  await hidden(at(marker))
  await key('Escape')
  await shot(tab, 'find', rock, tool('search'))
  await key('Control+k')
  await at(search).fill('обход')
  await see(result)
  assert.ok((await at(result).innerText()).includes(initial))
  await shot(tab, 'search', search, result)
  await key('Enter')
  assert.equal(await at(text).inputValue(), initial)
  await at(text).fill(revised)
  await shot(tab, 'edit', '.rn-map-notes > .rn-note:last-child', text)
  await at(text).press('Control+Enter')
  await hidden(at(text))
  await hidden(at(marker))
  await dismissSaved(tab)
  await click(tool('mapLayers'))
  assert.ok(!await at(layer).isChecked())
  await shot(tab, 'show', option)
  await at(layer).check()
  await key('Escape')
  await see(marker)
  assert.deepEqual(tab.sent, [])
}

async function travel(tab) {
  const { page, at, click, see, key, exchange, sent } = tab
  const cross = cell(14, 4), ford = cell(24, 12)
  async function noMatch(capture) {
    await key('Control+k')
    await at(search).fill('обход')
    await see('.rn-find-empty')
    assert.equal(await page.locator(result).count(), 0)
    assert.doesNotMatch(await at('.rn-command-search').innerText(), /Обход разлома/)
    if (capture) await shot(tab, 'hidden-search', search, '.rn-find-empty')
    await key('Escape')
    await hidden(at(search))
  }
  await shot(tab, 'scale', tool('zoomOut'))
  for (let i = 0; i < 3; i++) await click(tool('zoomOut'))
  await see(marker)
  // All three journeys must be ordinary player commands. Opening, finding or
  // hiding a note never sends a command and cannot change the cost of a path.
  async function walk(x, y, steps, energy, light, preview = false) {
    await click(cell(x, y))
    await see(tool('confirm') + ':enabled')
    const summary = await at('.rn-preview').innerText()
    assert.ok(summary.includes('Шагов ' + steps) && summary.includes('Силы 14'), summary)
    if (preview) await shot(tab, 'confirm', '.rn-preview', tool('confirm'))
    const { result, status } = await exchange('dispatch', () => preview ? click(tool('confirm')) : key('Enter'))
    assert.ok(result.ok && !result.duplicate)
    const cmd = sent.at(-1), ada = status.view.entities.ada
    assert.deepEqual([cmd.kind, cmd.actor, cmd.action, cmd.args], ['route', 'ada', 'Шаг', { x, y }])
    assert.deepEqual([ada.position.x, ada.position.y, ada.fields.силы], [x, y, energy])
    assert.equal(status.view.map.fog.rows[4][7], light)
    await see(cell(x, y) + '.rn-mine')
    await hidden(at('.rn-moving'))
    await see(rock + '[data-sight="' + light + '"]')
    if (light === '2') await see(marker)
    else await hidden(at(marker))
    return ada.fields.шаги
  }
  await shot(tab, 'bend', cross)
  assert.equal(await walk(14, 4, 12, 72, '2', true), 12)
  await shot(tab, 'ford', ford)
  assert.equal(await walk(24, 12, 14, 58, '1'), 26)
  await shot(tab, 'memory', rock, tool('mapNotes'))
  await click(tool('mapNotes'))
  const empty = '.rn-personal-list .rn-note'
  await see(empty)
  assert.equal(await page.locator(control('row')).count(), 0)
  assert.doesNotMatch(await at('.rn-map-notes').innerText(), /Обход разлома/)
  await shot(tab, 'empty', empty, control('close'))
  await click(control('close'))
  await noMatch(true)
  await shot(tab, 'back', cross)
  assert.equal(await walk(14, 4, 14, 44, '2'), 40)
  await shot(tab, 'restored', rock, tool('mapNotes'))
  await click(tool('mapNotes'))
  const row = control('row')
  assert.ok((await at(row).innerText()).includes(revised))
  await shot(tab, 'list', row)
  await click(row)
  assert.equal(await at(text).inputValue(), revised)
  await shot(tab, 'delete', control('delete'))
  await click(control('delete'))
  await shot(tab, 'confirm-delete', control('keep'), control('confirm'))
  await click(control('keep'))
  assert.equal(await at(text).inputValue(), revised)
  await click(control('delete'))
  await click(control('confirm'))
  await hidden(at(marker))
  await click(tool('mapNotes'))
  await see(empty)
  assert.equal(await page.locator(row).count(), 0)
  await key('Escape')
  await noMatch(false)
  assert.equal(sent.length, 3)
}

await withTurnBrowser(async openPage => {
  const server = await serveRunner({ port: 0, returnWindowMs: 200 })
  let tab
  try {
    tab = await openPage(server)
    const leaks = []
    tab.page.on('request', request => {
      const payload = request.url() + (request.postData() ?? '')
      if (payload.includes('Обход разлома') || payload.includes(encodeURIComponent('Обход разлома')))
        leaks.push(request.method())
    })
    await tab.page.goto(server.url)
    await begin(tab)
    await notes(tab)
    await travel(tab)
    assert.deepEqual(leaks, [])
    guide.done()
    console.log('Сад солёного ветра · карта, заметка, слой, поиск, туман и возврат. 40 шагов, 44 силы.')
  } finally {
    await tab?.page.context().close()
    await server.close()
  }
})
