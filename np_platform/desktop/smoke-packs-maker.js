// Run only inside the isolated Maker smoke process. The normal desktop bridge
// opens the tutorial files, resolves the packages and serializes both exports.
import assert from 'node:assert/strict'
import { basename, join } from 'node:path'
import { importPack, readProject } from '../packages/project/index.js'
import { inspect } from './inspect.js'

const maker = key => '[data-maker="' + key + '"]'
const pack = key => '[data-pack="' + key + '"]'
const row = id => '[data-pack-id="' + id + '"]'
const element = selector => 'document.querySelector(' + JSON.stringify(selector) + ')'
const dialog = '#maker dialog[open]'
const cancel = ' .mk-modal-foot > button[type="button"]'
const submit = ' button[type="submit"]'
const list = pack('manager') + '[open]'
const child = dialog + ':not([data-pack])'
const lens = row('light-lens')
const meter = row('power-meter')
const campaign = maker('campaign')
const packages = '[data-campaign="packs"]'

export async function packTour(test, point, dir, win) {
  const { js, click, until } = test
  assert.match(basename(dir), /^NP-smoke-[A-Za-z0-9]{6}$/)
  assert.equal(win.isVisible(), false)
  const project = join(dir, 'Партия.npprj')
  const archive = join(dir, 'Партия.nppack')
  const before = await readProject(project)
  assert.equal(before.id, 'lighthouse-packs')
  const original = before.packs.find(p => p.id === 'light-lens')
  assert.deepEqual(await importPack(archive), original)
  const start = inspect(before).entities.lev.fields
  assert.deepEqual([start.ценаНастройки, start.линза, start.настроек], [2, 'Обычная', 2])

  const dom = (fn, ...args) => js('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')')
  const text = selector => js(element(selector) + '.innerText')
  const exists = selector => until(element(selector), selector)
  const closed = selector => until('!' + element(selector), 'Закрыть ' + selector)
  const ready = () => exists(list + '[data-ready="true"]:not(:has(form[inert]))')
  const checked = () => until('!document.querySelector("#maker").hidden && !document.querySelector("#maker dialog[open]") && ' +
    'document.querySelector("[data-maker=inspect]")?.textContent === "Проверить"', 'Проверка проекта')
  const dirty = () => js('!document.querySelector("#draft-dot").hidden')
  async function fill(selector, value) {
    await exists(selector)
    await dom((key, next) => {
      const field = document.querySelector(key)
      field.focus()
      field.value = next
      field.dispatchEvent(new Event('input', { bubbles: true }))
    }, selector, value)
    assert.equal(await js(element(selector) + '.value'), value)
  }
  async function frame(id, ...selectors) {
    assert.equal(win.isVisible(), false)
    // Reject marks that would point to a disabled button, the panel's edge
    // or a control behind another dialog. Never alter the UI for a shot.
    const obscured = await dom(keys => keys.filter(selector => {
      const node = document.querySelector(selector)
      if (!node || node.disabled || node.closest('[inert]')) return true
      const { x, y, width, height } = node.getBoundingClientRect()
      return !node.contains(document.elementFromPoint(x + width / 2, y + height / 2))
    }), selectors)
    assert.deepEqual(obscured, [], id + ' · ' + obscured.join(', '))
    assert.doesNotMatch(await text('body'), /NP-smoke-|[a-z]:[\\/]Users[\\/]/i)
    await point('pm-' + id, ...selectors)
  }

  const open = '[data-operation="open"]'
  await frame('open', open)
  await click(open)
  await checked()
  assert.equal(await text('#context'), before.name)
  await click(campaign)
  await click(packages)
  await frame('manage', campaign, packages, pack('resolve'))
  await click(pack('resolve'))
  await ready()
  const price = '[data-pack-path*="ценаНастройки"]'
  await click(price)
  assert.match(await text('.mk-pack-winner'), /power-meter/)
  assert.equal(await text('.mk-pack-winner .mk-pack-value'), '2')
  assert.match(await text(list), /Значимых ничьих · 1/)
  await frame('price', price, pack('tab-list'))
  await click(pack('tab-list'))
  await click(lens)
  assert.match(await text(lens), /Пропущен.*atomic/)
  assert.match(await text('.mk-pack-detail'), /пропущен целиком/i)
  await frame('lens', lens, pack('local'))
  await click(pack('local'))
  await fill(pack('effective'), '20')
  await frame('priority', pack('effective'), child + submit)
  await click(child + submit)
  await closed(child)
  await ready()
  assert.match(await text(lens), /10 → 20/)
  assert.doesNotMatch(await text(list), /Значимых ничьих/)
  assert.match(await text(list), /Пересечений · 1/)
  await click(meter)
  assert.match(await text(meter), /Включён.*fluid/)
  await frame('meter', meter, pack('continue'))

  const review = pack('review') + '[open]'
  const lensName = review + ' [data-pack-path*="линза"]'
  await click(pack('continue'))
  await click(lensName)
  assert.match(await text(review + ' .mk-pack-detail'), /Обычная[\s\S]*Лёгкая/)
  await click(review + ' ' + price)
  assert.deepEqual(await js('Array.from(document.querySelectorAll(".mk-pack-review .mk-pack-value"), n => n.innerText)'), ['2', '1'])
  await frame('review', review + ' ' + price, lensName, pack('apply'))
  await click(review + cancel)
  await closed(review)
  assert.equal(await dirty(), false)
  assert.match(await text(lens), /10 → 20/)
  await click(pack('continue'))
  await click(pack('apply'))
  await checked()
  assert.equal(await dirty(), true)
  assert.match(await text('.mk-main'), /Приоритет 20/)
  await frame('history', maker('undo'), pack('open'))
  await click(maker('undo'))
  await checked()
  assert.equal(await dirty(), false)
  assert.doesNotMatch(await text('.mk-main'), /Приоритет 20/)
  await click(maker('redo'))
  await checked()
  assert.match(await text('.mk-main'), /Приоритет 20/)
  await click(pack('open'))
  await ready()

  // Import the same ID without approving a replacement, then make an
  // independent package from the resolved shield and its image.
  await frame('import', pack('import'), pack('from'))
  await click(pack('import'))
  await exists(child)
  assert.match(await text(child), /Заменить пакет «light-lens»/)
  await click(child + cancel)
  await closed(child)
  await ready()
  assert.match(await text(lens), /10 → 20/)
  assert.equal(await js('document.querySelectorAll("[data-pack-id]").length'), 3)
  await click(pack('from'))
  await fill(pack('id'), 'panel-kit')
  await fill(pack('name'), 'panel-kit')
  const panel = '[data-pack-choice="panel"]'
  await click(panel)
  await frame('build', '.mk-row:has(' + pack('id') + ')', 'label:has(' + panel + ')', child + submit)
  await click(child + submit)
  await closed(child)
  await ready()
  await exists(row('panel-kit'))
  assert.match(await text('.mk-pack-detail'), /изображений · 1/)
  await js(element(pack('export')) + '.scrollIntoView({block:"center"})')
  await frame('export', pack('export'), list + cancel)

  // The isolated chooser gives this export its own filename. Keep the
  // imported lens intact and inspect the actual bytes of the new archive.
  await click(pack('export'))
  await until('document.querySelector(".mk-pack-notice")?.innerText.includes("panel-kit.nppack")', 'Экспорт щита')
  await ready()
  assert.deepEqual(await importPack(archive), original)
  const exported = await importPack(join(dir, 'panel-kit.nppack'))
  assert.equal(exported.id, 'panel-kit')
  assert.equal(exported.name, 'panel-kit')
  assert.deepEqual(Object.keys(exported.entities), ['panel'])
  assert.equal(exported.ui.entities.panel.portrait, 'panel')
  assert.deepEqual(exported.assets.panel, before.packs.find(p => p.id === 'signal-scale').assets.panel)
  await click(list + cancel)
  await checked()
  assert.doesNotMatch(await text('.mk-main'), /panel-kit/)

  const assets = '[data-campaign="assets"]'
  const portrait = '[data-asset="panel"] .mk-item'
  await click(assets)
  await click(portrait)
  await exists('.mk-inspector .mk-resource-sample img[src]')
  assert.match(await text('.mk-inspector'), /Шкала сигнала/)
  await frame('resources', assets, portrait, maker('save'))
  await click(maker('save'))
  await until('document.querySelector("#draft-dot").hidden', 'Сохранение черновика')
  const draft = await readProject(join(dir, 'Черновик'))
  assert.deepEqual(draft.packs, before.packs)
  assert.deepEqual(draft.pack_settings, { 'light-lens': { priority: 20 } })
  const { fields } = inspect(draft).entities.lev
  assert.deepEqual([fields.ценаНастройки, fields.линза, fields.настроек], [1, 'Лёгкая', 4])
  assert.deepEqual(await readProject(project), before)

  // Start a different example from the library. Reviewing the old format
  // must not write anything into the folder saved in the previous exercise.
  const library = '[data-tab="library"]'
  const north = '[data-story="expedition"]'
  const edit = '[data-operation="edit"]'
  await click(library)
  await click(north)
  await frame('north', library, north, edit)
  await click(edit)
  await checked()
  assert.match(await text('#context'), /Северный тракт/)
  await click(campaign)
  await click(packages)
  await frame('upgrade', campaign, packages, pack('upgrade'))
  await click(pack('upgrade'))
  await ready()
  assert.match(await text(list), /в новой папке/)
  assert.match(await text(pack('continue')), /Сохранить копию/)
  await click(list + cancel)
  await checked()
  assert.equal(await dirty(), false)
  await click(maker('file'))
  await frame('source', maker('source'))
  await click(maker('source'))
  const code = dialog + ' textarea.mk-source-json'
  await exists(code)
  const matrix = await dom(key => {
    const field = document.querySelector(key)
    const source = JSON.parse(field.value)
    const values = source.campaign.entities.world.fields.земля
    const lines = field.value.split('\n')
    const start = lines.findIndex(line => line.trim() === '"земля": [')
    const aligned = values.every((row, i) => row.length === 128 &&
      lines[start + i + 1].trim().replace(/,$/, '') === JSON.stringify(row).replaceAll(',', ', '))
    const lineHeight = parseFloat(getComputedStyle(field).lineHeight)
    field.focus()
    field.setSelectionRange(0, 0)
    field.scrollTop = (start - 3) * lineHeight
    field.scrollLeft = 0
    return { aligned, height: values.length, wide: field.scrollWidth > field.clientWidth,
      wrap: field.wrap, legacy: source.pack_format === undefined, scrolled: field.scrollTop > 0 }
  }, code)
  assert.deepEqual(matrix, { aligned: true, height: 96, wide: true, wrap: 'off', legacy: true, scrolled: true })
  await frame('matrix', code, child + cancel)
  await click(child + cancel)
  await checked()
  assert.equal(await dirty(), false)
  assert.deepEqual(await readProject(join(dir, 'Черновик')), draft)
  assert.equal(win.isVisible(), false)
}
