// Real map clicks and selection changes in the isolated desktop tutorial.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { readProject } from '../packages/project/index.js'

const query = key => 'document.querySelector(' + JSON.stringify(key) + ')'
const tile = key => '.mk-tile[data-cell="' + key + '"]'
const tool = key => '[data-maker="' + key + '"]'
const property = key => '[data-inspect-edit="' + key + '"]'
const example = name => readFile(new URL('../examples/' + name + '.json', import.meta.url), 'utf8')

export async function inspectorTutorial({ maker, frames, testPath, win }) {
  for (const flag of ['--smoke', '--smoke-platform', '--smoke-platform-inspector']) assert(process.argv.includes(flag))
  assert.match(basename(testPath), /^NP-smoke-[A-Za-z0-9]{6}$/)
  assert.equal(win.isVisible(), false)
  const { web } = frames.get('maker')
  const { js, until, click } = maker
  const loot = await example('loot'), outpost = await example('outpost')
  const text = key => js(query(key) + '.innerText')
  const value = key => js(query(key) + '.value')
  const exists = key => until(query(key) + '?.getClientRects().length', key)
  const reveal = key => js(query(key) + '.scrollIntoView({block:"nearest",inline:"nearest"})')
  const ready = () => until('document.body.dataset.section === "maker" && ' +
    '!document.querySelector("dialog[open], .mk-chart[aria-busy=true]") && ' +
    'document.querySelector("[data-maker=inspect]")?.textContent === "Проверить"', 'Проверка карты')
  const party = () => js('[...document.querySelectorAll("[data-party][aria-pressed=true]")].map(b=>b.dataset.party)')

  async function frame(id, ...selectors) {
    for (const key of selectors) await exists(key)
    web.sendInputEvent({ type: 'mouseMove', x: 4, y: 4 })
    await pause(120)
    assert.doesNotMatch(await text('body'), /NP-smoke-|[a-z]:[\\/]Users[\\/]|127\.0\.0\.1/i)
    for (const key of selectors) {
      const shown = await js('((node)=>{const r=node.getBoundingClientRect();return !node.disabled && ' +
        '!node.closest("[inert]") && node.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})(' +
        query(key) + ')')
      assert.ok(shown, id + ' · ' + key)
    }
    await maker.point('in60-' + id, ...selectors)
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
  async function pick(key, control = false) {
    const rect = await js(query(tile(key)) + '.getBoundingClientRect().toJSON()')
    const point = { x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) }
    const modifiers = control ? ['control'] : []
    web.focus()
    web.sendInputEvent({ type: 'mouseMove', ...point, modifiers })
    for (const type of ['mouseDown', 'mouseUp'])
      web.sendInputEvent({ type, ...point, modifiers, button: 'left', clickCount: 1 })
    await pause(100)
  }

  await open('loot', 'Одна находка на двоих')
  await frame('hero', tile('2,4'))
  await pick('2,4')
  await exists('[data-inspector=entity][data-selected-id=lev]')
  assert.deepEqual(await party(), ['lev'])
  await frame('ground', tile('3,4'))
  await pick('3,4')
  await exists('[data-inspector=cell][data-cell-key="3,4"]')
  assert.deepEqual(await party(), [])
  assert.equal(await js('document.querySelectorAll(".mk-selected[data-cell]").length'), 0)
  await frame('overlap', tile('9,2'))
  await pick('9,2')
  const picker = tool('cell-targets'), zone = picker + ' [data-pick-id=ferry]'
  await exists(picker + ' [data-pick-id=redLamp]')
  await exists(picker + ' [data-pick=cell]')
  await frame('zone', zone)
  await click(zone)
  await exists('[data-inspector=zone][data-selected-zone=ferry]')
  assert.deepEqual(await party(), [])
  const back = tool('inspect-cell')
  await reveal(back)
  await frame('back', back)
  await click(back)
  await exists('[data-inspector=cell][data-cell-key="9,2"]')
  const origin = '[data-origin=visibility]'
  assert.equal(await text(origin), 'Створ у причала')
  assert.match(await text('[data-inspector=cell]'), /Всегда видна/)
  assert.equal(await text('[data-origin=cost]'), 'Основа')
  await reveal(origin)
  await frame('origin', origin, '[data-quick=library]')
  assert.ok(await js(query('#draft-dot') + '.hidden && ' + query(tool('undo')) + '.disabled'))

  await open('outpost', 'Заслон')
  const group = '[data-inspector=group][data-selected-count="2"]'
  const range = property('дальность'), speed = property('скорость')
  const input = '[data-inspector-input="дальность"]', apply = tool('apply-inspector')
  const mixed = key => exists(key + '[data-mixed=true]')
  await frame('pair', tile('2,2'), tile('3,4'))
  await pick('2,2')
  await exists('[data-inspector=entity][data-selected-id=ira]')
  await pick('3,4', true)
  await exists(group)
  assert.deepEqual(await party(), ['ira', 'lev'])
  await mixed(range)
  await mixed(speed)
  await reveal(range)
  await frame('field', range)
  await click(range)
  await exists(input)
  assert.equal(await value(input), '')
  assert.ok(await js(query(apply) + '.disabled'))
  web.focus()
  await js(query(input) + '.focus()')
  await web.insertText('7')
  await exists(apply + ':enabled')
  assert.equal(await value(input), '7')
  await reveal('[data-inspector-draft=active]')
  await frame('draft', input, tile('4,3'))
  await pick('4,3')
  await exists('[data-inspector=cell][data-cell-key="4,3"]')
  const resume = tool('resume-inspector')
  await exists(resume)
  assert.ok(await js(query(tool('undo')) + '.disabled'))
  await frame('resume', resume)
  await click(resume)
  await exists(group)
  assert.deepEqual(await party(), ['ira', 'lev'])
  assert.equal(await value(input), '7')
  await reveal('[data-inspector-draft=active]')
  await frame('apply', apply)
  await click(apply)
  await until('!' + query('[data-inspector-draft]'), 'Общая правка')
  await ready()
  await exists(group)
  await mixed(speed)
  assert.equal(await text(range + ' .mk-inspect-value'), '7')
  await reveal(range)
  const save = '[data-quick=save]', undo = tool('undo'), redo = tool('redo')
  await frame('check', range, speed, undo)
  await click(undo)
  await ready()
  await exists(group)
  await mixed(range)
  await mixed(speed)
  assert.ok(await js(query(undo) + '.disabled'))
  await reveal(range)
  await frame('undo', range, redo, save)
  await click(redo)
  await ready()
  await exists(group)
  await mixed(speed)
  assert.equal(await text(range + ' .mk-inspect-value'), '7')
  await click(save)
  await until(query('#draft-dot') + '.hidden', 'Сохранение копии')
  const saved = await readProject(join(testPath, 'Черновик'))
  const expected = JSON.parse(outpost).campaign.entities
  for (const id of ['ira', 'lev']) expected[id].fields.дальность = 7
  assert.deepEqual(saved.campaign.entities, expected)
  assert.equal(await example('outpost'), outpost)
  assert.equal(await example('loot'), loot)
  console.log('Maker · cell, overlap, visibility, group draft, saved values and one-step undo passed')
}
