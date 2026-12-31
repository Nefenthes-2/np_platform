// Real NP Platform controls in a fresh --smoke profile. Keep marks separate
// from the captured pixels. Only the test picker writes a copy of the project.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { buildProject, readProject } from '../packages/project/index.js'

const query = key => 'document.querySelector(' + JSON.stringify(key) + ')'
const tile = key => '.mk-tile[data-cell="' + key + '"]'
const tool = id => '[data-maker="' + id + '"]'
const inspector = '.np-dock-slot[data-pane=inspector]'
const dialog = '#maker dialog[open] '

export async function gesturesTutorial({ maker, frames, testPath, win }) {
  for (const flag of ['--smoke', '--smoke-platform', '--smoke-platform-gestures']) assert(process.argv.includes(flag))
  assert.match(basename(testPath), /^NP-smoke-[A-Za-z0-9]{6}$/)
  assert.equal(win.isVisible(), false)
  const { web } = frames.get('maker')
  const { js, until, click } = maker
  const demo = new URL('../examples/outpost.json', import.meta.url)
  const original = await readFile(demo, 'utf8')
  const dom = (fn, ...args) => js('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')')
  const text = key => js(query(key) + '.innerText')
  const value = key => js(query(key) + '.value')
  const box = key => js(query(key) + '.getBoundingClientRect().toJSON()')
  const exists = key => until(query(key) + '?.getClientRects().length', key)
  const ready = () => until('document.body.dataset.section === "maker" && ' +
    '!document.querySelector("dialog[open], .mk-chart[aria-busy=true]") && ' +
    'document.querySelector("[data-maker=inspect]")?.textContent === "Проверить"', 'Проверка карты')
  const pointer = (type, x, y, extra = {}) => web.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), ...extra })

  async function frame(id, ...selectors) {
    for (const key of selectors) await exists(key)
    pointer('mouseMove', 4, 4)
    await pause(120)
    assert.doesNotMatch(await text('body'), /NP-smoke-|[a-z]:[\\/]Users[\\/]|127\.0\.0\.1/i)
    const hidden = await dom(keys => keys.filter(key => {
      const node = document.querySelector(key)
      const r = node.getBoundingClientRect()
      // The resize grip occupies the lower triangle, not the whole square.
      const k = node.classList.contains('np-dock-size') ? 0.7 : 0.5
      return node.disabled || node.closest('[inert]') ||
        !node.contains(document.elementFromPoint(r.x + r.width * k, r.y + r.height * k))
    }), selectors)
    assert.deepEqual(hidden, [], id + ' · ' + hidden.join(', '))
    await maker.point('mk51-' + id, ...selectors)
  }
  async function fill(key, next) {
    await exists(key)
    await dom((key, next) => {
      const field = document.querySelector(key)
      field.focus()
      field.value = next
      for (const type of ['input', 'change']) field.dispatchEvent(new Event(type, { bubbles: true }))
    }, key, next)
    assert.equal(await value(key), next)
  }
  async function gesture(key, { button = 'left', dx = 0, dy = 0, times = 1, fraction = 0.5 } = {}) {
    const rect = await box(key)
    const x = rect.x + rect.width * fraction, y = rect.y + rect.height * fraction
    web.focus()
    pointer('mouseMove', x, y)
    for (let clickCount = 1; clickCount <= times; clickCount++) {
      if (clickCount > 1) await pause(72)
      pointer('mouseDown', x, y, { button, clickCount })
      if (dx || dy) for (let i = 1; i <= 12; i++) {
        pointer('mouseMove', x + dx * i / 12, y + dy * i / 12, { modifiers: [button + 'ButtonDown'] })
        await pause(16)
      }
      pointer('mouseUp', x + dx, y + dy, { button, clickCount })
    }
    await pause(150)
  }
  async function drop(from, to) {
    // An offscreen WebContents has no system drag target. Let Maker issue
    // and consume its own drag token. No project data enters the transfer.
    const preview = await dom((from, to) => {
      const dataTransfer = new DataTransfer()
      const fire = (selector, type) => {
        const node = document.querySelector(selector)
        const r = node.getBoundingClientRect()
        return node.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer,
          clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }))
      }
      if (!fire(from, 'dragstart')) return 'cancelled'
      try {
        fire(to, 'dragenter')
        if (fire(to, 'dragover')) return 'ignored'
        const state = document.querySelector('.mk-chart').dataset.drop
        if (state === 'free') fire(to, 'drop')
        return state
      } finally { fire(from, 'dragend') }
    }, from, to)
    assert.equal(preview, 'free')
    await exists(tool('fragment-copy'))
  }

  await ready()
  await click('[data-quick=library]')
  const outpost = '[data-story=outpost]', edit = '[data-operation=edit]'
  await click(outpost)
  await js(query(outpost) + '.scrollIntoView({block:"nearest"})')
  await frame('open', outpost, edit)
  await click(edit)
  await ready()
  await exists(tile('2,2') + ' .mk-tile-name')
  assert.equal(await text('#context'), 'Заслон')
  assert.equal(await text(tile('2,2') + ' .mk-tile-name'), 'Ира')
  assert.match(await text('.mk-map-head'), /9 × 7/)

  const title = inspector + ' [data-dock=move]', grip = inspector + ' > .np-dock-size'
  const pin = inspector + ' [data-dock=float]', floating = inspector + '.is-floating'
  const before = await box(inspector)
  await frame('float', title)
  await gesture(title, { dx: -208, dy: 28 })
  await exists(floating)
  const detached = await box(inspector)
  assert.ok(detached.x < before.x - 180)
  await frame('resize', grip)
  await gesture(grip, { dx: 96, dy: 76, fraction: 0.7 })
  const larger = await box(inspector)
  assert.ok(larger.width >= detached.width + 90 && larger.height >= detached.height + 70)
  await frame('pin', pin)
  await click(pin)
  await until('!' + query(floating))
  assert.equal((await box(inspector)).x, before.x)

  const price = tool('show-unit-cost')
  const plus = '.mk-map-head [aria-label="Увеличить"]', fit = '.mk-map-head [aria-label="Вписать карту"]'
  const middle = tile('4,3')
  const size = (await box(middle)).width
  await exists(price + '[aria-pressed=false]')
  await frame('price', price, plus)
  await click(price)
  await exists(price + '[aria-pressed=true]')
  await click(plus)
  await until(query(middle) + '.getBoundingClientRect().width > ' + (size + 4))
  const zoomed = await box(middle)
  await frame('pan', middle)
  await gesture(middle, { button: 'middle', dx: 126, dy: -36 })
  const shifted = await box(middle)
  assert.ok(shifted.x > zoomed.x + 120 && shifted.y < zoomed.y - 30)
  await frame('fit', fit, price)
  await click(fit)
  await click(price)
  await exists(price + '[aria-pressed=false]')
  await until('Math.abs(' + query(middle) + '.getBoundingClientRect().width - ' + size + ') < 1')
  assert.ok(await js(query('#draft-dot') + '.hidden && ' + query(tool('undo')) + '.disabled'))

  const blank = '[data-cell-action=blank]', shelf = tool('map-catalog')
  const search = shelf + ' ' + tool('figure-query')
  const sample = shelf + ' [data-figure-kind=entities][data-figure-id=ira]'
  const destination = tile('1,5'), label = destination + ' .mk-tile-name'
  await frame('cell', middle)
  await gesture(middle, { button: 'right' })
  await exists(blank)
  assert.match(await text(tool('cell-menu')), /Клетка\s+\(4, 3\)/)
  await frame('blank', blank)
  await click(blank)
  await ready()
  await exists(middle + ' .mk-tile-name')
  assert.equal(await text(middle + ' .mk-tile-name'), 'empty_0')
  await frame('shelf', shelf + ' summary')
  await click(shelf + ' summary')
  await exists(search)
  await fill(search, 'копия Ира')
  await exists(sample)
  assert.match(await text(sample), /Копия/)
  assert.equal(await js('document.querySelectorAll(' + JSON.stringify(shelf + ' [data-figure-id]') + ').length'), 1)
  await frame('drop', search, sample + ' .mk-item-text', destination)
  await drop(sample, destination)
  const keep = '[data-clone=state]', paste = '[data-maker=fragment-copy] button[type=submit]'
  await exists(keep)
  assert.equal(await js(query(keep) + '.checked'), false)
  assert.equal(await value('[data-clone-id=ira]'), 'ira-2')
  await frame('choices', keep, paste)
  await click(keep)
  await click(paste)
  await ready()
  await exists(label)
  assert.equal(await text(label), 'Ира 2')
  assert.equal(await text(tile('2,2') + ' .mk-tile-name'), 'Ира')

  await frame('card', destination)
  await gesture(destination, { times: 2 })
  const caption = dialog + '[aria-label="Подпись"]', searchField = dialog + '[data-field-search]'
  const range = dialog + '[data-card-field=дальность]'
  const input = range + ' input[aria-label=дальность]', submit = dialog + 'button[type=submit]'
  await exists(searchField)
  assert.equal(await value(caption), 'Ира 2')
  await fill(caption, 'Рада')
  await fill(searchField, 'даль')
  assert.equal(await js('document.querySelectorAll("dialog[open] [data-card-field]:not([hidden])").length'), 1)
  assert.match(await text(range), /6/)
  await frame('field', caption, searchField, range + ' button')
  await click(range + ' button')
  await exists(input)
  assert.equal(await value(input), '6')
  await fill(input, '7')
  await frame('apply', input, submit)
  await click(submit)
  await ready()
  await until(query(label) + '?.innerText === "Рада"')
  assert.equal(await text(tile('2,2') + ' .mk-tile-name'), 'Ира')
  await frame('save', tool('undo'), '[data-quick=save]')
  await click(tool('undo'))
  await ready()
  assert.equal(await text(label), 'Ира 2')
  web.focus()
  for (const type of ['keyDown', 'keyUp']) web.sendInputEvent({ type, keyCode: 'Y', modifiers: ['control'] })
  await until(query(label) + '?.innerText === "Рада"', 'Повтор карточки через Ctrl+Y')
  await ready()
  assert.equal(await text(label), 'Рада')

  // Read only the test picker's saved copy. Verify that neither the original
  // hero nor the roster was changed by moving a sample out of the catalogue.
  await click('[data-quick=save]')
  await until(query('#draft-dot') + '.hidden', 'Сохранение копии в тестовую папку')
  const saved = buildProject(await readProject(join(testPath, 'Черновик')))
  const initial = JSON.parse(original).campaign.scene
  assert.deepEqual(saved.scene.participants, initial.participants)
  assert.deepEqual(saved.scene.map.pieces, [...initial.map.pieces, 'empty_0', 'ira-2'])
  const { empty_0: empty, ira, 'ira-2': copy } = saved.script.entities
  assert.deepEqual([empty.fields.x, empty.fields.y], [4, 3])
  assert.deepEqual([ira.fields.x, ira.fields.y, ira.fields.дальность], [2, 2, 6])
  assert.deepEqual([copy.fields.x, copy.fields.y, copy.fields.дальность], [1, 5, 7])
  assert.equal(saved.ui.entities['ira-2'].label, 'Рада')
  assert.equal(copy.fields.имя, 'Ира')
  assert.equal(saved.ui.entities.ira.label, 'Ира')
  assert.equal(await readFile(demo, 'utf8'), original)
  console.log('Maker · floating inspector, zoom and pan, empty figure, copy, field search, undo and save passed')
}
