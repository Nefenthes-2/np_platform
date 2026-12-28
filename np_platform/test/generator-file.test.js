import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { documentActions } from '../desktop/documents.js'
import { gameController } from '../desktop/game.js'
import { example } from '../desktop/examples.js'
import { decodeGenerator, encodeGenerator, readGenerator, writeGenerator } from '../desktop/generator-file.js'
import { presetGenerator } from '../packages/engine/wilderness.js'
import { asBytes, envelope } from '../packages/project/src/json.js'

const image = async name => ({
  name, mime: 'image/png', data: (await readFile(new URL('../web/portraits/' + name, import.meta.url))).toString('base64'),
})

async function temporary(t) {
  const dir = await mkdtemp(join(tmpdir(), 'NP-templates-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return join(dir, 'Шаблон.npgen')
}

test('В .npgen только свои настройки и изображения, открытый облик отвязан от источника', async () => {
  const template = presetGenerator('forest')
  delete template.entities[0].icon
  template.entities[0].source = 'externalActor'
  template.entities[1].source = 'withIcon'
  const entities = {
    externalActor: { label: 'Личное имя', portrait: 'externalActor', fields: { тайна: 55 } },
    withIcon: { portrait: 'unused' },
  }
  template.backgrounds.push({ asset: 'floor', weight: 5 })
  const a = await image('ira.png'), b = await image('lev.png')
  const assets = { externalActor: a, unused: await image('panel.png'), floor: b }
  const bytes = encodeGenerator({ template, assets, entities })
  const content = bytes.toString()
  assert.doesNotMatch(content, /externalActor|withIcon|unused|Личное имя|тайна|ira\.png/)
  assert.equal(template.entities[0].source, 'externalActor')
  const doc = decodeGenerator(bytes)
  assert.equal(doc.template.entities[1].icon, template.entities[1].icon)
  assert.equal(doc.template.entities[0].secret, template.entities[0].secret)
  assert.equal(doc.assets[doc.template.entities[0].portrait].data, a.data)
  assert.equal(Object.keys(doc.assets).length, 2)
  assert.deepEqual(encodeGenerator(doc), bytes)

  const imported = decodeGenerator(bytes, { floor: assets.unused, existing: a })
  assert.equal(imported.template.entities[0].portrait, 'existing')
  const nextId = imported.template.backgrounds[0].asset
  assert.notEqual(nextId, 'floor')
  assert.deepEqual(imported.assets, { [nextId]: b })
  const ignored = decodeGenerator(encodeGenerator({ template, assets, entities: { externalActor: { ...entities.externalActor, hidden: true } } }))
  assert.equal(ignored.template.entities[0].portrait, undefined)
  assert.equal(ignored.template.entities[0].source, undefined)
})

test('При импорте .npgen заново проверяются формат, схема, посторонние изображения и вложенные ссылки', async () => {
  const template = presetGenerator('cave')
  const bytes = encodeGenerator({ template })
  const bad = JSON.parse(bytes)
  bad.value.template.name = 'неверная сумма'
  assert.throws(() => decodeGenerator(Buffer.from(JSON.stringify(bad))), { code: 'DAMAGED' })
  for (const [kind, value] of [
    ['np-project', { template, assets: {} }],
    ['np-generator', { template, assets: {}, hiddenRules: {} }],
    ['np-generator', { template, assets: { extra: await image('goblin.png') } }],
    ['np-generator', { template: { ...template, density: 101 }, assets: {} }],
    ['np-generator', { template: { ...template, backgrounds: [{ asset: 'missing', weight: 2 }] }, assets: {} }],
    ['np-generator', { template: { ...template, entities: template.entities.map(e => ({ ...e, source: 'ira' })) }, assets: {} }],
    ['np-generator', { template: { ...template, run: 'extra' }, assets: {} }],
  ]) assert.throws(() => decodeGenerator(asBytes(envelope(kind, value), 'invalid.npgen')))
  assert.throws(() => decodeGenerator(Buffer.from('{"value":{}, "value":{}}')))
  assert.throws(() => decodeGenerator(Buffer.from([255, 254, 0])))
})

test('Сохранение .npgen делает резервную копию и не затирает посторонний файл', async t => {
  const path = await temporary(t)
  const a = encodeGenerator({ template: presetGenerator('forest') })
  const b = encodeGenerator({ template: presetGenerator('ruins') })
  await writeGenerator(path, a)
  await writeGenerator(path, b)
  await writeGenerator(path, b)
  assert.deepEqual(await readFile(path + '.bak'), a)
  assert.deepEqual(await readGenerator(path), decodeGenerator(b))
  await writeFile(path, 'другой документ')
  await assert.rejects(writeGenerator(path, a))
  assert.equal(await readFile(path, 'utf8'), 'другой документ')
  assert.deepEqual(await readFile(path + '.bak'), a)
})

test('Диалоги Windows переносят шаблон с картинкой из Maker в Runner и обратно, отмена сохраняет черновик', async t => {
  const path = await temporary(t)
  const game = gameController()
  t.after(() => game.close())
  let cancel = false
  const actions = documentActions({
    destination(title, name, ext) {
      assert.equal(ext, 'npgen')
      return cancel ? null : path
    },
    choose(title, filters) {
      if (filters[0].extensions.includes('png')) return fileURLToPath(new URL('../web/portraits/goblin.png', import.meta.url))
      assert.equal(filters[0].extensions[0], 'npgen')
      return cancel ? null : path
    },
  }, game)
  const template = presetGenerator('ruins')
  template.entities[0].portrait = 'a'
  const packet = { template, assets: { a: await image('ira.png') } }
  assert.ok(await actions.exportGenerator(packet))
  await assert.rejects(actions.generators('catalog'), /ведущий|ведущ/)
  game.play(await example('crossing'))
  const saved = game.download()
  const draft = await actions.generators('import')
  assert.deepEqual(draft, packet)
  assert.deepEqual(saved, game.download())
  const { id, asset } = await actions.generators('pickImage')
  assert.equal(asset.name, 'goblin.png')
  const { stamp } = await actions.generators('catalog')
  draft.template.backgrounds = [{ asset: id, weight: 100 }]
  const next = await actions.generators('write', {
    stamp, templates: [draft.template], assets: { ...draft.assets, [id]: asset },
  })
  assert.ok(await actions.generators('export', { template: next.templates[0] }))
  const other = await actions.importGenerator({ a: packet.assets.a })
  assert.deepEqual(other.template, draft.template)
  assert.deepEqual(other.assets, { [id]: asset })
  cancel = true
  const edited = game.download()
  assert.equal(await actions.generators('import'), null)
  assert.equal(await actions.generators('export', packet), false)
  assert.equal(await actions.importGenerator(), null)
  assert.equal(await actions.exportGenerator(packet), false)
  assert.deepEqual(edited, game.download())
})
