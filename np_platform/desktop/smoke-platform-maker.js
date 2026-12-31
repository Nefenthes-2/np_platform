// BL02. Use the actual NP Platform frame and isolate both file pickers in
// --smoke. Do not inject a project or modify the page to annotate a capture.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { buildProject, readProject } from '../packages/project/index.js'

const tool = id => '[data-maker="' + id + '"]'
const sample = id => '[data-library-entry="' + id + '"]'
const dialog = '#maker dialog[open]'
const submit = dialog + ' button[type=submit]'
const name = dialog + ' input[aria-label="Имя сущности"]'
const query = selector => 'document.querySelector(' + JSON.stringify(selector) + ')'

export async function makerTutorial(maker, testPath) {
  assert.ok(process.argv.includes('--smoke') && process.argv.includes('--smoke-platform-maker'))
  assert.match(basename(testPath), /^NP-smoke-[A-Za-z0-9]{6}$/)
  const { js, until, click } = maker
  const demo = new URL('../examples/outpost.json', import.meta.url)
  const original = await readFile(demo, 'utf8')
  const campaign = 'Второй пост'
  const title = 'Сменный стрелок'
  const dom = (fn, ...args) => js('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')')
  const text = selector => js(query(selector) + '.innerText')
  const count = selector => js('document.querySelectorAll(' + JSON.stringify(selector) + ').length')
  const ready = () => until('document.body.dataset.section === "maker" && !document.querySelector("dialog[open]") && ' +
    'document.querySelector("[data-maker=inspect]")?.textContent === "Проверить"', 'Проверка кампании')
  const exists = selector => until(query(selector), selector)
  async function fill(selector, value) {
    await exists(selector)
    await dom((key, next) => {
      const field = document.querySelector(key)
      field.focus()
      field.value = next
      field.dispatchEvent(new Event('input', { bubbles: true }))
      field.dispatchEvent(new Event('change', { bubbles: true }))
    }, selector, value)
    assert.equal(await js(query(selector) + '.value'), value)
  }
  async function frame(id, ...selectors) {
    for (const key of selectors) await exists(key)
    if (['ira', 'sample', 'check'].includes(id)) {
      // The list lazily requests a portrait on its first visible frame.
      for (const holder of ['[data-library-entry][aria-pressed=true]', '.mk-library-detail']) {
        await until(query(holder + ' img') + '?.naturalWidth > 0', 'Портрет · ' + id)
      }
    }
    assert.doesNotMatch(await text('body'), /NP-smoke-|[a-z]:[\\/]Users[\\/]/i)
    // Keep every mark on a visible, enabled control of the foreground dialog.
    const missed = await dom(keys => keys.filter(key => {
      const node = document.querySelector(key)
      const { x, y, width, height } = node.getBoundingClientRect()
      return !width || !height || node.disabled || node.closest('[inert]') ||
        !node.contains(document.elementFromPoint(x + width / 2, y + height / 2))
    }), selectors)
    assert.deepEqual(missed, [], id + ' · ' + missed.join(', '))
    await maker.point('pm9-' + id, ...selectors)
  }

  // Start on the same Projects shelf that opens for a first-time author.
  await ready()
  assert.equal(await js(query('#draft-dot') + '.hidden'), true)
  await click('[data-quick=library]')
  await frame('blank', '[data-quick=blank]')
  await click('[data-quick=blank]')
  const fromLibrary = '[data-blank-source=example]'
  await frame('source', fromLibrary)
  await click(fromLibrary)
  await fill('[data-blank=name]', campaign)
  await fill('[data-blank=example]', 'outpost')
  const defaults = await dom(() => ['map', 'grid', 'width', 'height'].map(key => {
    const field = document.querySelector('[data-blank=' + key + ']')
    return key === 'map' ? field.checked : field.value
  }))
  assert.deepEqual(defaults, [true, 'auto', '24', '16'])
  await frame('rules', '[data-blank=name]', '[data-blank=example]', '[data-blank=create]')
  await click('[data-blank=create]')
  await until(query('#context') + '.textContent === ' + JSON.stringify(campaign))
  await ready()
  await frame('empty', tool('empty-entity'))
  await click(tool('empty-entity'))
  assert.equal(await js(query(name) + '.value'), 'empty_0')
  await frame('identity', submit)
  await click(submit)
  await ready()
  assert.match(await text('[data-entity=empty_0]'), /empty_0/)
  await frame('fill', tool('fill-entity'))
  await click(tool('fill-entity'))
  await exists(sample('ira'))
  assert.equal(await count('[data-library-entry]'), 6)
  await click(sample('ira'))
  await frame('ira', sample('ira'), tool('use-group'))
  await click(tool('use-group'))
  const minimum = tool('required-samples')
  assert.equal(await count('[data-group-entry]'), 6)
  await frame('group', minimum, submit)
  await click(minimum)
  assert.equal(await count('[data-group-entry]'), 4)
  await click(minimum)
  assert.equal(await count('[data-group-entry]'), 6)
  await click(submit)
  await ready()
  const actors = '[data-scroll=entity-list] [data-entity]'
  assert.equal(await count(actors), 6)
  assert.match(await text('[data-entity=empty_0]'), /Ира[\s\S]*Стрелок[\s\S]*empty_0/)
  const partner = '[data-field=напарник] .mk-value'
  assert.equal(await text(partner), 'lev')
  await js(query(partner) + '.scrollIntoView({block:"center"})')
  await frame('capture', partner, tool('save-template'))
  await click(tool('save-template'))
  const label = dialog + ' input[aria-label="Название шаблона"]'
  await fill(label, title)
  await frame('template', label, submit)
  await click(submit)
  await ready()
  await frame('library', tool('entity-library'))
  await click(tool('entity-library'))
  const copy = sample('template_0')
  const search = dialog + ' input[aria-label="Поиск образца"]'
  await exists(copy)
  assert.equal(await count('[data-library-entry]'), 7)
  await fill(search, 'Сменный')
  assert.equal(await count('[data-library-entry]'), 1)
  await click(copy)
  assert.match(await text(copy), /Сменный стрелок/)
  await frame('sample', search, copy, tool('use-sample'))
  await click(tool('use-sample'))
  const inRules = '[data-initial=имя] textarea'
  await fill(name, 'Лада')
  await frame('caption', name)
  await fill(inRules, 'Лада')
  await frame('copy', inRules, submit)
  await click(submit)
  await ready()
  assert.equal(await count(actors), 7)
  assert.match(await text('[data-entity=entity_0]'), /Лада/)
  assert.match(await text('[data-field=имя]'), /Лада/)
  await frame('undo', tool('undo'))
  await click(tool('undo'))
  await ready()
  assert.equal(await count(actors), 6)
  assert.equal(await count('[data-entity=entity_0]'), 0)
  assert.equal(await js(query(tool('redo')) + '.disabled'), false)
  assert.equal(await js(query('#draft-dot') + '.hidden'), false)
  await frame('save', '[data-quick=save]', tool('export'), tool('file'))

  // Check real files through Project, including the back-reference to the
  // original empty slot. Captures resume only after the temporary paths vanish.
  await click('[data-quick=save]')
  await until(query('#draft-dot') + '.hidden', 'Сохранение в отдельной папке')
  const draft = await readProject(join(testPath, 'Черновик'))
  const build = buildProject(draft)
  assert.equal(draft.name, campaign)
  assert.notEqual(draft.id, JSON.parse(original).id)
  assert.equal(Object.keys(build.script.entities).length, 6)
  assert.equal(build.script.entities.empty_0.type, 'Стрелок')
  assert.equal(build.script.entities.empty_0.relations.напарник, 'lev')
  assert.equal(build.script.entities.lev.relations.напарник, 'empty_0')
  assert.deepEqual(build.scene.participants, [])
  assert.deepEqual(build.scene.map.pieces, [])
  assert.equal(build.templates.length, 7)
  assert.equal(build.templates[0].label, 'Ира')
  assert.equal(build.templates.at(-1).label, title)
  assert.equal(build.templates.at(-1).ui.portrait, build.ui.entities.empty_0.portrait)
  assert.ok(build.assets[build.templates.at(-1).ui.portrait])
  assert.equal(build.templates.at(-1).entity.fields.имя, 'Ира')
  await click(tool('export'))
  await until('document.querySelector(".mk-toast:not([hidden])")?.innerText.includes(".npprj")', 'Экспорт архива')
  const archive = await readProject(join(testPath, 'Партия.npprj'))
  assert.equal(buildProject(archive).id, build.id)
  assert.deepEqual(archive.campaign.templates, draft.campaign.templates)
  await click(tool('file'))
  await click(tool('open'))
  await until(query(tool('undo')) + '?.disabled && !document.querySelector(".mk-toast:not([hidden])")',
    'Повторное открытие архива')
  await ready()
  assert.equal(await text('#context'), campaign)
  assert.match(await text('.mk-map-head'), /24 × 16/)
  assert.equal(await count('[data-cell] .mk-tile-name'), 0)
  await click('[data-quick=entity]')
  assert.equal(await count(actors), 6)
  await click(tool('entity-library'))
  assert.equal(await count('[data-library-entry]'), 7)
  await fill(search, 'Сменный')
  await click(copy)
  assert.match(await text(copy), /Сменный стрелок/)
  const close = dialog + ' .mk-modal-foot > button:last-child'
  await frame('check', copy, close)
  await click(close)
  await ready()
  assert.equal(await js(query('#draft-dot') + '.hidden'), true)

  // Follow the last optional check in the guide from the library as well.
  await click('[data-quick=library]')
  await click('[data-story=outpost]')
  await click('[data-operation=edit]')
  await ready()
  assert.equal(await text('#context'), 'Заслон')
  assert.match(await text('.mk-map-head'), /9 × 7/)
  await exists('[data-cell="2,2"] .mk-tile-name')
  assert.equal(await text('[data-cell="2,2"] .mk-tile-name'), 'Ира')
  assert.equal(await text('[data-cell="3,4"] .mk-tile-name'), 'Лев')
  assert.equal(await readFile(demo, 'utf8'), original)
  console.log('BL02 · empty_0, group, seven templates, undo, folder, archive, reopen and unchanged example passed')
}
