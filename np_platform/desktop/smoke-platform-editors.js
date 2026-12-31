// Real input and isolated draft checks for the Windows Maker tutorial.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { readProject } from '../packages/project/index.js'
import { arrows } from '../tools/guide/geometry.mjs'

const q = key => 'document.querySelector(' + JSON.stringify(key) + ')'
const tool = key => '[data-maker="' + key + '"]'
const entity = id => '[data-entity="' + id + '"]'
const sample = '[data-library-entry=template_0]'
const draft = '[data-inspector-input]'
const submit = 'button[type=submit]'
const nameField = 'dialog[open] .mk-modal-body input'
const labels = '[data-npc-label]'
const middle = '[data-npc-label="1"]'
const title = '[data-cell="0,1"] .mk-tile-name'
const json = path => readFile(new URL(path, import.meta.url), 'utf8')

export async function editorsTutorial({ maker, frames, testPath, win }) {
  for (const flag of ['--smoke', '--smoke-platform', '--smoke-platform-editors']) assert(process.argv.includes(flag))
  assert.match(basename(testPath), /^NP-smoke-[A-Za-z0-9]{6}$/)
  assert.equal(win.isVisible(), false)
  const { web } = frames.get('maker')
  const { until, click, js } = maker
  const story = await json('../examples/lighthouse.json')
  const chapters = JSON.parse(await json('../tools/guide/platform-editors.json'))
  const order = chapters.flatMap(c => c.steps.map(([id, , actions]) => [id, actions.length]))
  const see = key => until(q(key) + '?.getClientRects().length', key)
  const text = key => js(q(key) + '.innerText')
  const value = key => js(q(key) + '.value')
  const reveal = key => js(q(key) + '.scrollIntoView({block:"nearest",inline:"nearest"})')
  const values = () => js('Array.from(document.querySelectorAll("' + labels + '"), node => node.value)')
  const ready = () => until('document.body.dataset.section === "maker" && ' +
    '!document.querySelector("dialog[open], .mk-chart[aria-busy=true]") && ' +
    q(tool('inspect')) + '?.textContent === "Проверить"', 'Проверка проекта')
  const label = id => text(entity(id) + ' [data-rename-entity]')
  const position = key => js(q(key) + '.getBoundingClientRect().toJSON()')

  async function frame(part, ...targets) {
    const id = 'ed7-' + part
    assert.deepEqual(order.shift(), [id, targets.length], id)
    assert.ok(targets.length >= 1 && targets.length <= 3)
    web.sendInputEvent({ type: 'mouseMove', x: 4, y: 4 })
    await wait(140)
    assert.doesNotMatch(await text('body'), /NP-smoke-|[a-z]:[\\/]Users[\\/]|127\.0\.0\.1|#owner=|[?]join=/i)
    for (const selector of targets) {
      await see(selector)
      const hit = await js('((node)=>{const r=node.getBoundingClientRect();' +
        'const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);' +
        'return !node.disabled && !node.closest("[inert]") && ' +
        '(node.contains(hit) || (node.matches(".mk-tile-name") && hit?.closest("[data-cell]") === node.closest("[data-cell]")))})(' +
        q(selector) + ')')
      assert.ok(hit, id + ' · ' + selector)
    }
    await maker.point(id, ...targets)
    const points = JSON.parse(await readFile(join(testPath, id + '.json'), 'utf8'))
    const marks = points.map(({ x, y, width, height }) => [x, y, width, height])
    assert.equal(arrows(1366, 768, marks).length, targets.length)
  }
  async function type(selector, valueToEnter) {
    await see(selector)
    web.focus()
    await js('((n)=>{n.focus();n.select()})(' + q(selector) + ')')
    await web.insertText(valueToEnter)
    await until(q(selector) + '.value === ' + JSON.stringify(valueToEnter), selector)
  }
  async function doubleClick(selector) {
    const r = await position(selector)
    const at = { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }
    web.focus()
    web.sendInputEvent({ type: 'mouseMove', ...at })
    for (const clickCount of [1, 2]) {
      for (const type of ['mouseDown', 'mouseUp']) web.sendInputEvent({ type, ...at, clickCount, button: 'left' })
      await wait(60)
    }
  }

  await ready()
  await click('[data-quick=library]')
  const card = '[data-story=lighthouse]', edit = '[data-operation=edit]'
  await click(card)
  await reveal(card)
  await frame('project', card, edit)
  await click(edit)
  await ready()
  assert.equal(await text('#context'), 'Маяк перед туманом')
  await frame('name', title)
  await doubleClick(title)
  const name = '[data-inline-name]', accept = '[data-inline-save]'
  await see(name)
  assert.equal(await value(name), 'Ира')
  await type(name, 'Мира')
  await frame('rename', name, accept)
  await click(accept)
  await ready()
  assert.equal(await text(title), 'Мира')
  const stat = '[data-inspect-edit=подготовка]'
  await see(stat)
  await reveal(stat)
  await frame('stat', stat)
  await click(stat)
  assert.equal(await value(draft), '2')
  await type(draft, '+5')
  assert.match(await text('[data-number-preview]'), /2 → 7/)
  await reveal(tool('apply-inspector'))
  await frame('plus', draft, tool('apply-inspector'))
  await click(tool('apply-inspector'))
  await ready()
  assert.equal(await text(stat + ' .mk-inspect-value'), '7')
  await frame('objects', tool('entities'))
  await click(tool('entities'))
  await ready()
  assert.equal(await label('ira'), 'Мира')
  await see(tool('save-template'))
  await reveal(tool('save-template'))
  await frame('sample', tool('save-template'))
  await click(tool('save-template'))
  await see(nameField)
  assert.equal(await value(nameField), 'Мира')
  await type(nameField, 'Страж')
  await frame('title', nameField, 'dialog[open] ' + submit)
  await click('dialog[open] ' + submit)
  await ready()
  await reveal(tool('entity-library'))
  await frame('library', tool('entity-library'))
  await click(tool('entity-library'))
  await see(sample)
  await frame('create', sample, tool('use-sample'))
  await click(sample)
  await click(tool('use-sample'))
  const count = '[data-npc-count]'
  await see(count)
  assert.equal(await value(count), '1')
  await frame('count', count)
  await type(count, '3')
  assert.deepEqual(await values(), ['Страж 1', 'Страж 2', 'Страж 3'])
  const start = '[data-npc-start]', number = '[data-npc-action=number]'
  await type(start, '7')
  await reveal(middle)
  await frame('sequence', start, number)
  await click(number)
  assert.deepEqual(await values(), ['Страж 7', 'Страж 8', 'Страж 9'])
  await type(middle, 'Ная')
  const create = 'dialog.mk-instance ' + submit
  await frame('edit', middle, create)
  await click(create)
  await ready()
  const ids = ['entity_0', 'entity_1', 'entity_2']
  const result = ['Страж 7', 'Ная', 'Страж 9']
  assert.deepEqual(await Promise.all(ids.map(label)), result)
  await reveal(entity(ids[2]))
  await frame('undo', entity(ids[1]), tool('undo'))
  await click(tool('undo'))
  await ready()
  for (const id of ids) assert.equal(await js('!!' + q(entity(id))), false)
  assert.equal(await label('ira'), 'Мира')
  const save = '[data-quick=save]'
  await frame('save', tool('redo'), save)
  await click(tool('redo'))
  await ready()
  assert.deepEqual(await Promise.all(ids.map(label)), result)
  await click(save)
  await until(q('#draft-dot') + '.hidden', 'Сохранение копии')
  const { campaign } = await readProject(join(testPath, 'Черновик'))
  const original = JSON.parse(story).campaign
  assert.deepEqual(campaign.scene, original.scene)
  assert.equal(campaign.ui.entities.ira.label, 'Мира')
  assert.equal(campaign.entities.ira.fields.подготовка, 7)
  assert.equal(campaign.templates[0].label, 'Страж')
  assert.deepEqual(campaign.entities.lev, original.entities.lev)
  for (const [i, id] of ids.entries()) {
    assert.equal(campaign.ui.entities[id].label, result[i])
    assert.equal(campaign.entities[id].fields.подготовка, 7)
    assert.deepEqual(campaign.entities[id].relations, original.entities.ira.relations)
  }
  assert.equal(await json('../examples/lighthouse.json'), story)
  assert.deepEqual(order, [])
  console.log('Maker · inline edit, relative value, numbered series, undo, redo and saved draft passed')
}
