// Isolated Electron check. Mock only the native file chooser. The IPC,
// editor, file formats, world and preview all use production code.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { decodeGenerator } from './generator-file.js'
import { decodeProject } from '../packages/project/index.js'

export async function makeTemplates({ js, click, until, invoke }, point, dir, author) {
  const selector = (key, value) => '[data-' + key + '="' + value + '"]'
  const maker = id => selector('maker', id)
  const trip = id => selector('trip', id)
  const gen = id => selector('generator-action', id)
  const field = id => selector('gen-field', id)
  const tab = id => selector('gen-tab', id)
  const select = key => 'document.querySelector(' + JSON.stringify(key) + ')'
  const see = key => until(select(key) + '?.getClientRects().length', key, 25000)
  const center = key => js(select(key) + '.scrollIntoView({block:"center",inline:"nearest"})')
  const change = async (id, value) => {
    await see(field(id))
    await js('(() => { const el=' + select(field(id)) + '; el.value=' + JSON.stringify(value) +
      '; el.dispatchEvent(new Event(el.tagName==="SELECT"?"change":"input",{bubbles:true})) })()')
  }
  async function output(extension) {
    const file = join(dir, 'Партия.' + extension)
    const limit = Date.now() + 20000
    for (;;) {
      try { return await readFile(file) } catch (e) {
        if (e.code !== 'ENOENT' || Date.now() >= limit) throw e
        await wait(50)
      }
    }
  }
  if (author) {
    const submit = 'dialog.mk-generators[open] button[type=submit]'
    const story = selector('story', 'crossing'), edit = selector('operation', 'edit')
    const listing = selector('campaign', 'generators')
    const forest = selector('generator-preset', 'forest')
    await click(story)
    await center(story)
    await point('tpl-author', story, edit)
    await click(edit)
    await click(maker('campaign'))
    await click(listing)
    await point('tpl-campaign', maker('campaign'), listing, forest, gen('import'))
    await click(forest)
    await change('name', 'Переправа у перевала')
    await change('density', 34)
    await change('radius', 4)
    await point('tpl-author-plan', field('name'), field('density'), field('radius'), tab('backgrounds'))
    await click(tab('backgrounds'))
    await click(selector('gen-action', 'add'))
    const pick = selector('gen-action', 'pick-image')
    await click(pick)
    await until(select('.gen-backdrop img') + '?.naturalWidth === 4096', 'Импорт 4K')
    await point('tpl-author-bg', selector('gen-action', 'add'), pick, field('weight'), submit)
    await click(submit)
    await see(gen('export'))
    await until('!document.querySelector("#draft-dot").hidden')
    await point('tpl-author-copy', gen('edit'), gen('copy'), gen('export'), maker('export'))
    await click(gen('export'))
    const bytes = await output('npgen')
    const { template, assets } = decodeGenerator(bytes)
    assert.equal(template.name, 'Переправа у перевала')
    assert.equal(template.radius, 4)
    assert.equal(template.density, 34)
    assert.equal(assets[template.backgrounds[0].asset].mime, 'image/jpeg')
    await click(gen('import'))
    await see(field('name'))
    assert.notEqual(await js(select(field('name')) + '.value'), template.name)
    await change('name', 'Песчаная коса')
    await change('layout', 'open')
    await click(submit)
    await see(selector('generator-index', '1'))
    await click(maker('undo'))
    await until('!' + select(selector('generator-index', '1')))
    await click(maker('export'))
    const source = decodeProject(await output('npprj'))
    assert.deepEqual(source.campaign.generators, [template])
    assert.equal(source.assets[template.backgrounds[0].asset].mime, 'image/jpeg')
    await point('tpl-author-run', maker('preview'))
    await click(maker('preview'))
    await see('.mk-quick-test[open]')
    await click('[data-quick=close]')
    return
  }
  const { template } = decodeGenerator(await output('npgen'))
  await see(selector('runner', 'tools'))
  const initial = await invoke('generators', 'catalog')
  assert.deepEqual(initial.templates, [template])
  const open = async () => {
    await click(selector('runner', 'tools'))
    await click(selector('runner', 'excursion'))
    await click(trip('library'))
    await see(trip('edit'))
  }
  await open()
  await point('tpl-author-table', trip('library'), trip('template'), trip('edit'), trip('launch'))
  await click(trip('import'))
  await see('#runner ' + field('name'))
  await click(trip('discard'))
  await see(trip('edit'))
  await click(trip('launch'))
  await until('(await window.np.status()).excursion?.title === "Переправа у перевала"')
  assert.equal((await invoke('status')).view.map.background, template.backgrounds[0].asset)
  await open()
  await click(trip('edit'))
  await change('name', 'Для этой партии')
  await click(trip('save'))
  await see(trip('edit'))
  assert.equal((await invoke('generators', 'catalog')).templates[0].name, 'Для этой партии')
  assert.equal((await invoke('status')).excursion.title, 'Переправа у перевала')
  await click(trip('launch'))
  await see(trip('confirm'))
  await click(trip('confirm'))
  await until('(await window.np.status()).excursion?.title === "Для этой партии"')
  await invoke('saveGame')
  await output('npsave')
  console.log('NP smoke · OK · Maker → .npgen → import and undo → .npprj → Runner → 4K, live edits and .npsave')
}
