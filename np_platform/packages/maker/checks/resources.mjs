// Real Maker DOM, file-backed Project and Engine through the browser harness.
// The native chooser returns paths in the harness's private temporary folder.
import assert from 'node:assert/strict'
import { copyFile, mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { example } from '../../../desktop/examples.js'
import { documentActions } from '../../../desktop/documents.js'
import { buildProject, readProject } from '../../project/index.js'
import { illustratedProject, testImage } from './resource-fixture.mjs'

export async function checkResources({ page, $, press, field, modal, source, tick,
  submit, dirty, load, viewportCheck, exports, folder, scratch }) {
  const section = async () => {
    await press('campaign')
    await $('[data-campaign=assets]').click()
  }
  const action = name => $('[data-maker=asset-' + name + ']')
  const item = id => $('[data-asset="' + id + '"][data-layer="-1"]')
  const pick = id => item(id).locator('[data-maker=asset-select]').click()
  const cancel = async () => {
    await page.keyboard.press('Escape')
    await tick()
  }
  const undo = async () => { await press('undo'); await tick() }
  const redo = async () => { await press('redo'); await tick() }
  async function checkPortraits(document) {
    for (const id of ['ira', 'lev']) {
      const key = document.campaign.ui.entities[id].portrait
      const asset = document.assets[key]
      const portrait = $('.mk-party [data-party="' + id + '"] img[src]')
      await portrait.waitFor()
      assert.equal(await portrait.getAttribute('src'), 'data:' + asset.mime + ';base64,' + asset.data)
    }
  }
  async function code() {
    await press('file')
    await press('source')
    return field('Исходный JSON')
  }
  async function frame(name) {
    if (!process.env.NP_MAKER_FRAMES) return
    const jpeg = await page.locator('#maker').screenshot({ type: 'jpeg', quality: 85 })
    console.log('IMAGE ' + name + ' ' + jpeg.toString('base64'))
  }

  await page.setViewportSize({ width: 1024, height: 680 })
  const original = await illustratedProject()
  const old = join(scratch, 'legacy-resources')
  await mkdir(old)
  const legacy = join(old, 'project.json')
  const before = JSON.stringify(original)
  await writeFile(legacy, before)
  const documents = documentActions({ choose: () => legacy, directory: () => folder })
  await page.exposeFunction('saveResourceDraft', (source, copy) => documents.saveDraft(source, copy))
  const edited = testImage('Новая картинка.png', 211, 64, 64)
  await page.evaluate(replacement => {
    window.originalBridge = { ...api }
    window.imageRequests = []
    api.pickImage = async purpose => {
      imageRequests.push(purpose)
      return replacement
    }
    api.readJSON = text => bridge('readJSON', text)
    api.saveDraft = window.saveResourceDraft
  }, edited)

  await load(await documents.open())
  assert.equal(await page.evaluate(() => maker.name()), original.name)
  const json = await code()
  const plain = await json.inputValue()
  const parsed = JSON.parse(plain)
  assert.ok(!plain.includes('"data":') && !plain.includes('base64,') && !plain.includes(original.assets.face.data))
  assert.match(parsed.assets.face.path, /^assets\/[0-9a-f]{64}\.png$/)
  assert.equal(parsed.assets.twin.path, parsed.assets.face.path)
  await submit()
  assert.equal(await dirty(), false)
  assert.deepEqual(await source(), original)
  await press('file')
  await press('saveAs')
  await $('.mk-toast').filter({ hasText: 'Копия проверена · ресурсов 3 · исходник сохранён' }).waitFor()
  assert.equal(await readFile(legacy, 'utf8'), before)
  const manifest = join(folder, 'project.json')
  assert.deepEqual(JSON.parse(await readFile(manifest, 'utf8')).assets, parsed.assets)
  assert.equal((await readdir(join(folder, 'assets'))).length, 2)
  const pictures = async () => Promise.all([...new Set(Object.values(parsed.assets).map(o => o.path))].map(async name => {
    const file = join(folder, name)
    return [(await stat(file, { bigint: true })).mtimeNs, await readFile(file)]
  }))
  const initialFiles = await pictures()
  await press('rules')
  await $('[data-type="Техник"]').click()
  await $('[data-field="лимит"] .mk-item').click()
  await field('Формула').fill('3 + self.подготовка')
  await submit()
  await press('save')
  await page.waitForFunction(() => !maker.dirty())
  assert.deepEqual(await pictures(), initialFiles)
  const after = await readProject(folder)
  const expected = structuredClone(original)
  expected.rules.types.Техник.fields.лимит.calc = '3 + self.подготовка'
  assert.deepEqual(after, expected)
  await press('export')
  await $('.mk-toast').filter({ hasText: /Экспорт для NP Runner/ }).waitFor()
  assert.deepEqual(exports.at(-1), expected)
  await press('preview')
  await $('.mk-quick-test[open]').waitFor()
  await cancel()
  console.log('PK-27, PK-28 · legacy → copy, 4K backdrop, one formula edit, same asset bytes and mtime, ZIP and trial passed')

  await load(await readProject(folder))
  await section()
  assert.equal(await $('.mk-main img, .mk-inspector img').count(), 0)
  assert.equal(await item('face').getByRole('button', { name: 'Удалить изображение' }).count(), 0)
  await action('filter').selectOption('shared')
  assert.equal(await $('.mk-resource-list [data-asset]:visible').count(), 2)
  await action('filter').selectOption('all')
  await action('query').fill('подложка')
  assert.equal(await $('.mk-resource-list [data-asset]:visible').count(), 1)
  await pick('coast')
  const image = $('.mk-inspector .mk-resource-sample img')
  assert.deepEqual(await image.evaluate(async img => {
    await img.decode()
    return [img.naturalWidth, img.naturalHeight]
  }), [3840, 2160])
  await action('query').fill('')
  await viewportCheck('resources')
  await frame('resources')
  await pick('face')
  await action('replace').click()
  await action('file').click()
  await modal().getByText(/Новая картинка/).waitFor()
  await cancel()
  assert.deepEqual(await source(), after)
  assert.equal(await dirty(), false)
  await action('replace').click()
  await action('file').click()
  await modal().getByText(/Новая картинка/).waitFor()
  await submit()
  const replaced = await source()
  assert.equal(replaced.assets.face.data, edited.data)
  assert.equal(replaced.assets.face.name, original.assets.face.name)
  assert.deepEqual(replaced.assets.twin, original.assets.twin)
  assert.deepEqual(replaced.campaign, original.campaign)
  await checkPortraits(replaced)
  assert.deepEqual(await page.evaluate(() => imageRequests), ['background', 'background'])
  await undo()
  assert.deepEqual(await source(), after)
  await checkPortraits(after)
  await redo()
  assert.deepEqual(await source(), replaced)
  await checkPortraits(replaced)
  await action('add').click()
  await action('id').fill('copy.of.face')
  await action('reuse').selectOption('face')
  await action('reuse').selectOption('')
  await modal().locator('button[type=submit]').click()
  await modal().locator('.mk-form > .mk-alert').filter({ hasText: /Выберите файл/ }).waitFor()
  assert.deepEqual(await source(), replaced)
  await action('reuse').selectOption('face')
  await action('name').fill('Подпись копии.png')
  await submit()
  assert.equal((await source()).assets['copy.of.face'].data, edited.data)
  await item('copy.of.face').locator('[data-maker=asset-delete]').click()
  await submit()
  assert.deepEqual(await source(), replaced)
  console.log('Independent aliases, lazy 3840×2160 preview, replace/cancel, undo/redo, reuse and deletion passed')

  const repair = join(scratch, 'lost-backdrop')
  await mkdir(join(repair, 'assets'), { recursive: true })
  await copyFile(manifest, join(repair, 'project.json'))
  const facePath = parsed.assets.face.path
  await copyFile(join(folder, facePath), join(repair, facePath))
  const damaged = await readProject(repair)
  assert.equal(damaged.assets.coast.missing, true)
  await load(damaged)
  await tick()
  await $('.mk-log .mk-error').filter({ hasText: 'assets.coast' }).first().click()
  await action('replace').waitFor()
  assert.match(await $('.mk-inspector').innerText(), /Подложка/)
  assert.match(await $('.mk-inspector').innerText(), /assets\//)
  await viewportCheck('resources-missing')
  await frame('missing')
  const previous = exports.length
  await press('export')
  await $('.mk-toast').filter({ hasText: /Исправьте ошибки/ }).waitFor()
  assert.equal(exports.length, previous)
  await action('replace').click()
  await action('reuse').selectOption('twin')
  await submit()
  const repaired = await source()
  assert.equal(repaired.assets.coast.data, original.assets.face.data)
  assert.doesNotThrow(() => buildProject(repaired))
  assert.equal(await $('.mk-log .mk-error').count(), 0)
  await undo()
  assert.deepEqual(await source(), damaged)
  await redo()
  assert.equal((await source()).campaign.scene.map.background, 'coast')
  console.log('A missing file opens for repair, diagnostic selects its uses, export is blocked, relinking and undo passed')


  await load(original)
  const editor = await code()
  const descriptor = await editor.inputValue()
  for (const path of [undefined, 'file:///untrusted.png', 'assets/../other.png', 'assets/' + '1'.repeat(64) + '.png']) {
    const next = JSON.parse(descriptor)
    next.assets.coast.path = path
    await editor.fill(JSON.stringify(next))
    await modal().locator('button[type=submit]').click()
    await modal().locator('.mk-form > .mk-alert').filter({ hasText: /путь/ }).waitFor()
    assert.deepEqual(await source(), original)
    assert.equal(await dirty(), false)
  }
  await cancel()
  const layered = structuredClone(original)
  layered.packs = [{ id: 'one', version: '1.0.0', entities: {}, assets: { extra: original.assets.face } }]
  await load(layered)
  const layeredJSON = await (await code()).inputValue()
  assert.equal(JSON.parse(layeredJSON).packs[0].assets.extra.path, facePath)
  assert.ok(!layeredJSON.includes('"data":'))
  await cancel()
  assert.deepEqual(await source(), layered)
  console.log('Unknown paths rejected before edits, complete root and nested assets at the document boundary')

  const expedition = await example('expedition')
  await load(expedition)
  const matrix = await code()
  const formatted = await matrix.inputValue()
  assert.deepEqual(JSON.parse(formatted), expedition)
  for (const name of ['земля', 'опасность']) {
    const start = formatted.indexOf('"' + name + '": [\n')
    assert.ok(start >= 0)
    const rows = formatted.slice(start).split('\n').slice(1, 97)
    rows.forEach((row, i) => assert.equal(row.trim(),
      JSON.stringify(expedition.campaign.entities.world.fields[name][i]).replaceAll(',', ', ') + (i === 95 ? '' : ',')))
  }
  let at = formatted.indexOf('"земля": [\n')
  for (let row = 0; row <= 48; row++) at = formatted.indexOf('\n', at) + 1
  const caret = formatted.indexOf(',', at + 275) + 1
  const readCaret = () => matrix.evaluate(async el => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return { position: el.selectionStart, left: el.scrollLeft, top: el.scrollTop, wrap: el.wrap }
  })
  await matrix.focus()
  await matrix.evaluate((el, pos) => el.setSelectionRange(pos, pos), caret)
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowRight')
  const location = await readCaret()
  assert.equal(location.wrap, 'off')
  assert.equal(location.position, caret)
  assert.ok(location.left > 0 && location.top > 0)
  await page.keyboard.insertText(' ')
  const current = await readCaret()
  assert.equal(current.position, caret + 1)
  assert.equal(current.top, location.top)
  assert.ok(Math.abs(current.left - location.left) <= 16)
  assert.equal(await matrix.inputValue(), formatted.slice(0, caret) + ' ' + formatted.slice(caret))
  await viewportCheck('resource-matrix')
  await frame('matrix')
  await submit()
  assert.deepEqual(await source(), expedition)
  assert.equal(await dirty(), false)
  assert.equal(await (await code()).inputValue(), formatted)
  await cancel()
  await page.evaluate(() => {
    Object.assign(api, originalBridge)
    if (!originalBridge.readJSON) delete api.readJSON
    delete window.originalBridge
    delete window.imageRequests
  })
  console.log('PK-33 · expedition 128×96 numeric layers, horizontal scroll, stable caret and round trip passed')
}
