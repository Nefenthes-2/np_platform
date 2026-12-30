// Make a two-layer hazard entirely through the Maker UI. The test only reads
// back Maker's saved copy and never supplies a replacement source to the page.
import assert from 'node:assert/strict'
import { basename, join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { buildProject, readProject } from '../packages/project/index.js'
import { createSession } from '../packages/engine/index.js'

const query = selector => 'document.querySelector(' + JSON.stringify(selector) + ')'
const dialog = '#maker dialog[open] '
const submit = dialog + 'button[type=submit]'
const zone = key => dialog + '[data-zone-field="' + key + '"]'
const field = key => '[aria-label="' + key + '"]'
const quick = key => dialog + '[data-quick-field="' + key + '"]'
const tile = n => '.mk-tile[data-cell="' + n + ',0"]'
const play = key => dialog + '[data-quick="' + key + '"]'

export async function zonesTutorial({ maker, frames, testPath }) {
  for (const flag of ['--smoke', '--smoke-platform', '--smoke-platform-zones']) assert(process.argv.includes(flag))
  assert.match(basename(testPath), /^NP-smoke-[A-Za-z0-9]{6}$/)
  const { js, until, click } = maker
  const demo = new URL('../examples/lighthouse.json', import.meta.url)
  const original = await readFile(demo, 'utf8')
  const dom = (fn, ...args) => js('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')')
  const exists = key => until(query(key) + '?.getClientRects().length', key)
  const ready = () => until('document.body.dataset.section === "maker" && !document.querySelector("dialog[open]") && ' +
    'document.querySelector("[data-maker=inspect]")?.textContent === "Проверить"', 'Проверка черновика')
  const value = key => js(query(key) + '.value')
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
  async function point(id, ...selectors) {
    for (const key of selectors) await exists(key)
    assert.doesNotMatch(await js('document.body.innerText'), /NP-smoke-|[a-z]:[\\/]Users[\\/]/i)
    if (id === 'enter' || id === 'property') await js(query(dialog + '.mk-modal-body') + '.scrollTop = 5000')
    const hidden = await dom(keys => {
      for (const key of keys) document.querySelector(key).scrollIntoView({ block: 'nearest', inline: 'nearest' })
      return keys.filter(key => {
        const node = document.querySelector(key)
        const { x, y, width, height } = node.getBoundingClientRect()
        return !width || !height || node.disabled || node.closest('[inert]') ||
          !node.contains(document.elementFromPoint(x + width / 2, y + height / 2))
      })
    }, selectors)
    assert.deepEqual(hidden, [], id + ' · ' + hidden.join(', '))
    await maker.point('zl51-' + id, ...selectors)
  }
  const { web } = frames.get('maker')
  async function hover(index) {
    await ready()
    await exists(tile(index))
    const { x, y } = await dom(key => {
      const r = document.querySelector(key).getBoundingClientRect()
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }
    }, tile(index))
    web.focus()
    web.sendInputEvent({ type: 'mouseMove', x, y })
    return { x, y }
  }
  async function paint(index) {
    const { x, y } = await hover(index)
    for (const type of ['mouseDown', 'mouseUp']) web.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 })
  }
  async function apply() {
    await click(submit)
    await ready()
  }

  await ready()
  await click('[data-quick=library]')
  const lighthouse = '[data-story=lighthouse]'
  const edit = '[data-operation=edit]'
  await click(lighthouse)
  await point('start', lighthouse, edit)
  await click(edit)
  await ready()
  assert.equal(await js(query('#context') + '.textContent'), 'Маяк перед туманом')
  assert.match(await js(query('.mk-map-head') + '.innerText'), /5 × 3/)

  // A logical layer on the upper left square. Do not change the terrain.
  const zones = '[data-tool=zone]'
  const trap = '[data-zone-preset=trap]'
  const settings = '[data-maker=edit-zone]'
  await click(zones)
  await click(trap)
  await point('trap', zones, trap, tile(0))
  await paint(0)
  await click(settings)
  await fill(zone('label'), 'Туман')
  await fill(zone('id'), 'fog')
  assert.equal(await js(query(zone('logic')) + '.checked'), true)
  assert.equal(await js(query(zone('visual')) + '.checked'), false)
  await point('identity', zone('label'), zone('id'))
  await fill(zone('enter'), 'вдох')
  const add = '[data-maker=add-zone-property]'
  await point('enter', zone('enter'), add)
  await click(add)
  assert.equal(await value(zone('property-type')), 'number')
  await fill(zone('property-name'), 'сила')
  await fill(zone('property-value'), '1')
  await point('property', zone('property-name'), zone('property-value'), submit)
  await apply()

  // Use the event preselected by the layer and Maker's own quick command.
  const type = field('Тип фигуры'), event = field('Событие зоны')
  const trigger = '[data-maker=zone-trigger]'
  await fill(type, 'Техник')
  assert.equal(await value(event), 'вдох')
  await point('figure', type, event, trigger)
  await click(trigger)
  const when = dialog + field('Условие')
  const effects = dialog + field('Последствия')
  const name = dialog + field('Событие')
  await fill(when, 'inZone("fog")')
  assert.equal(await value(name), 'вдох')
  await exists(dialog + '.mk-ok')
  await point('when', name, when)
  await fill(quick('target'), 'силы')
  await fill(quick('operation'), 'sub')
  await point('quick', quick('target'), quick('operation'), quick('mode'))
  await fill(quick('mode'), 'layer')
  const key = dialog + '[data-effect=zone-key]', fallback = dialog + '[data-effect=zone-default]'
  assert.equal(await value(key), 'сила')
  assert.equal(await value(fallback), '0')
  await point('link', key, fallback, quick('add'))
  await click(quick('add'))
  await until(query(effects) + '.value.includes("zoneValue(")', 'Добавлена быстрая команда')
  const command = await value(effects)
  assert.match(command, /^self\.силы -= zoneValue\(["']сила["'], 0\)$/u)
  await point('command', effects, submit)
  await apply()

  // A separate visual-only layer extends to the right of the logical one.
  await click('button' + field('Новая зона'))
  const floor = '[data-zone-preset=floor]'
  await click(floor)
  await point('floor', floor, tile(0), tile(1))
  await paint(0)
  await until(query(tile(0)) + '?.dataset.layers?.includes("floor_1")', 'Первая клетка покрытия')
  await paint(1)
  await until(query(tile(1)) + '?.dataset.layers?.includes("floor_1")', 'Вторая клетка покрытия')
  await click(settings)
  await fill(zone('color'), '#75abdf')
  await fill(zone('opacity'), '0.45')
  assert.equal(await value(zone('texture')), '')
  assert.equal(await js(query(zone('logic')) + '.checked'), false)
  assert.equal(await js(query(zone('visual')) + '.checked'), true)
  await point('color', zone('color'), zone('opacity'), submit)
  await apply()
  const layers = async index => JSON.parse(await js(query(tile(index)) + '.dataset.layers'))
  assert.deepEqual(await layers(0), ['fog', 'floor_1'])
  assert.deepEqual(await layers(1), ['floor_1'])
  const preview = '[data-maker=preview]'
  await hover(0)
  await until(query('.mk-coordinate') + '.textContent.includes("Туман · Покрытие")', 'Два слоя под курсором')
  await point('overlap', tile(0), tile(1), preview)
  await hover(1)
  await until(query('.mk-coordinate') + '.textContent.includes("Покрытие") && !' + query('.mk-coordinate') +
    '.textContent.includes("Туман")', 'Одно покрытие под курсором')
  web.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 })
  await click(preview)

  // Two real steps in the same round. The second square has no trigger.
  const result = play('result'), action = play('action'), run = play('run')
  const square = n => dialog + '[data-quick=map] [data-cell="' + n + ',0"]'
  await exists(action)
  assert.equal(await value(play('actor')), 'ira')
  assert.equal(await value(action), 'Шаг')
  const stats = () => js(query('.mk-quick-controls') + '.innerText')
  assert.match(await stats(), /Силы 4 \/ 4/)
  async function step(x, from, to) {
    await click(square(x))
    for (const [name, expected] of [['x', String(x)], ['y', '0']])
      assert.equal(await value(dialog + '[data-quick-param=' + name + ']'), expected)
    await click(run)
    await until(query(result) + '.innerText.includes("Силы ' + from + ' → ' + to + '")', 'Расход сил')
    assert.match(await stats(), new RegExp('Силы ' + to + ' / 4'))
  }
  await point('step', action, square(0), run)
  await step(0, 4, 2)
  await point('next', result + ' p', square(1), run)
  await step(1, 2, 1)
  await point('finish', result + ' p', play('close'))
  await click(play('close'))
  await ready()
  await click('[data-quick=save]')
  await until('document.querySelector("#draft-dot").hidden', 'Сохранение копии')
  const saved = await readProject(join(testPath, 'Черновик'))
  const [fog, cover] = saved.campaign.scene.zones
  assert.deepEqual(fog, { id: 'fog', label: 'Туман', cells: [{ x: 0, y: 0 }],
    logic: { events: { enter: 'вдох' }, properties: { сила: 1 } } })
  assert.equal(cover.logic, undefined)
  assert.deepEqual(cover.visual, { color: '#75abdf', opacity: .45 })
  assert.deepEqual(cover.cells, [{ x: 0, y: 0 }, { x: 1, y: 0 }])
  const rule = saved.rules.types.Техник.triggers.вдох
  assert.equal(rule.when, 'inZone("fog")')
  assert.deepEqual(rule.do, [command])
  assert.equal(await readFile(demo, 'utf8'), original)

  // Try both suggestions from the last step, then undo each change.
  for (const [strength, left] of [[2, 1], [null, 3]]) {
    await fill(field('Выбор зоны'), '0')
    await click(settings)
    await exists(zone('property-value'))
    assert.equal(await value(zone('property-value')), '1')
    if (strength == null) await click('button' + field('Убрать свойство'))
    else await fill(zone('property-value'), String(strength))
    await apply()
    await click(preview)
    await exists(action)
    await step(0, 4, left)
    await click(play('close'))
    await ready()
    await click('[data-maker=undo]')
    await ready()
  }

  // The same event from a different zone must not bypass inZone("fog").
  const copy = structuredClone(saved)
  copy.campaign.scene.zones[0].cells = [{ x: 1, y: 0 }]
  copy.campaign.scene.zones[1].logic = structuredClone(fog.logic)
  const session = createSession(buildProject(copy))
  const { sessionId, revision } = session.view('gm')
  const reply = session.dispatch('gm', { sessionId, revision, requestId: 1,
    kind: 'action', actor: 'ira', action: 'Шаг', args: { x: 0, y: 0 } })
  assert.equal(reply.ok, true, reply.message)
  assert.equal(reply.view.entities.ira.fields.силы, 3)
  console.log('NP Maker · fog, decorative overlay, trigger, two steps, saved copy and fallback passed')
}
