import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { buildCollection, collectGuides } from '../tools/guide/collection.mjs'
import { readGuide } from '../tools/guide/legacy.mjs'
import { arrows } from '../tools/guide/geometry.mjs'
import { buildProject, decodeProject } from '../packages/project/index.js'
import { sections } from '../tools/guide/sections.mjs'

// A real portrait keeps the fixtures small and exercises the same binary reader.
// collection-check.mjs checks the full-size UI images in the release build.
const png = await readFile(new URL('../web/portraits/ira.png', import.meta.url))
const w = png.readUInt32BE(16), h = png.readUInt32BE(20)
const image = png.toString('base64')
const url = 'data:image/png;base64,' + image
const rects = [[72, 55, 42, 24], [181, 185, 71, 20], [220, 280, 46, 26]]
const pic = { i: 0, w, h, ann: arrows(w, h, rects.slice(0, 1)) }
const release = '0.4.0-authoring.2'

function draw(n) {
  return arrows(w, h, rects.slice(0, n)).map(({ no, rect: [a, b, x, y], tip, points, x: cx, y: cy, r }) =>
    '<g class="target" data-i="' + no + '"><rect x="' + a + '" y="' + b + '" width="' + x + '" height="' + y + '"/>' +
    '<path d="M' + cx + ' ' + cy + ' L' + tip.join(' ') + '"/><polygon points="' + points.map(p => p.join(',')).join(' ') +
    '"/><circle cx="' + cx + '" cy="' + cy + '" r="' + r + '"/></g>').join('')
}
function booklet(model, version = release, extra = '') {
  return '<!doctype html><title>NP · ' + version + '</title><script type="application/json" id="data">' +
    JSON.stringify(model).replaceAll('<', '\\u003c') + '</script>' + extra
}
const bin = '<script type="application/octet-stream" id="pic-0">' + image + '</script>'

async function files(t) {
  const root = await mkdtemp(join(tmpdir(), 'np-guide-'))
  t.after(() => rm(root, { force: true, recursive: true }))
  const add = async (name, value) => {
    const file = join(root, name)
    await writeFile(file, value, { flag: 'wx' })
    return file
  }
  return { add, output: join(root, 'guides') }
}

test('Прямая ссылка #09-room и разметка Studio сохраняются. Свежая глава замещает старую один раз', async t => {
  const { add, output } = await files(t)
  const chapter = sections('--studio').chapters.find(c => c.steps.some(([id]) => id === '09-room'))
  const steps = chapter.steps.map(([id, title, actions, expect, note, edge]) => ({
    id, title, section: chapter.section, role: chapter.role, actions, expect, note, edge, art: draw(actions.length), url,
  }))
  const old = await add('preview.html', booklet(steps, '0.8.0-preview.1'))
  const revised = steps.map(row => ({ ...row, note: 'Новая редакция · ' + row.note }))
  const current = await add('studio.html', booklet(revised, '0.8.5'))
  const args = { inputs: [old, current], output, version: '0.9.0' }
  const made = await buildCollection(args)
  assert.equal(made.replaced, steps.length)
  assert.equal(made.images, 1)
  assert.equal(made.markers, steps.reduce((n, row) => n + row.actions.length, 0))
  const html = await readFile(made.path, 'utf8')
  const book = JSON.parse(/<script id="data" type="application\/json">(.+?)<\/script>/.exec(html)[1])
  const c = book.chapters[0]
  assert.equal(c.topic, 'room')
  assert.deepEqual(c.steps.map(row => row.id), steps.map(row => row.id))
  const row = c.steps.find(row => row.id === '09-room')
  assert.equal(row.version, '0.8.5')
  assert.match(row.note, /^Новая редакция/)
  assert.deepEqual(row.marks[0].slice(0, 4), pic.ann[0].rect)
  assert.deepEqual(await readFile(join(output, 'images', row.image)), png)
  assert.doesNotMatch(html, /data:image\/png;base64,|@@(?:DATA|STYLE|VIEW)@@/)
  await assert.rejects(buildCollection(args), /пустой/)
  assert.equal(await readFile(made.path, 'utf8'), html)

  // A chapter patch can add a step without duplicating or moving its neighbours.
  const room = revised.findIndex(s => s.id === '09-room')
  const insert = { ...revised[room], id: '09b-confirm', title: 'Проверьте имя' }
  const patch = await add('update.html', booklet([revised[room], insert], '0.9.0'))
  const update = await collectGuides([current, patch], { version: '0.9.0' })
  const ids = revised.map(r => r.id)
  ids.splice(room + 1, 0, insert.id)
  assert.deepEqual(update.data.chapters[0].steps.map(s => s.id), ids)
  assert.equal(update.replaced, 1)
  assert.equal(update.data.chapters[0].steps[room].change, undefined)
})

function manual() {
  return {
    version: release, pics: { bridge: pic },
    lessons: [{ id: 'bridge', title: 'Первая партия', role: 'Игрок', demo: 'Мост в тумане', client: 'both',
      steps: [{ image: 'bridge', title: 'Начните за игрока', do: 'Нажмите «За игрока».', see: 'Поле 11 × 6.' }] }],
    checks: [
      { id: 'U01', title: 'Начало', group: 'Стол', how: 'Запустите игру.', see: 'Открылась карта.', links: ['bridge/1'] },
      { id: 'U02', later: true, title: 'Внутренний черновик', links: [] },
    ],
  }
}

test('Ключи первой части, приложения и указателя переживают объединение без служебных записей и чужого кода', async t => {
  const { add, output } = await files(t)
  const source = manual()
  source.lessons[0].steps[0].hint = '</script><img src=x onerror=alert()>'
  source.details = 'Внутренний черновик'
  source.files = { helper: { name: 'internal.js' } }
  const a = await add('manual.html', booklet(source, release, bin + '<script>throw Error("Не запускать")</script>'))
  const b = await add('buttons.html', booklet({ mode: 'list', date: release, checks: [{
    section: 'mk', group: 'Меню', id: 'mk-001', button: 'Правила', where: 'Заслон', risk: 'Нажмите «Правила».',
    expect: 'Открылись правила.', pic,
  }] }, release, bin))
  const result = await buildCollection({ inputs: [a, b], output })
  const html = await readFile(result.path, 'utf8')
  assert.doesNotMatch(html, /Внутренний черновик|Не запускать|internal\.js|<\/script><img/)
  const data = JSON.parse(/<script id="data" type="application\/json">(.+?)<\/script>/.exec(html)[1])
  assert.deepEqual(data.checks[0].links, ['lesson/bridge/1'])
  assert.equal(data.checks.length, 1)
  assert.equal(data.aliases['bridge/1'], 'lesson/bridge/1')
  assert.equal(data.aliases['mk-001'], 'button/mk-001')
  assert.equal(result.lessons, 1)
  assert.equal(result.buttonChecks, 1)
  assert.equal(result.images, 1)
  assert.equal(result.attachments, 0)
  assert.deepEqual((await readdir(output)).sort(), ['images', 'index.html'])
})

test('У Travel и более позднего Runner остаются свои шаги. Архив сохраняет исходную цену', async t => {
  const { add } = await files(t)
  const step = (id, expect, section = 'Свободное движение') => ({
    id, title: 'Пять путников', section, actions: ['Нажмите ↓.'], expect, art: draw(1), url,
  })
  const a = await add('early.html', booklet([
    step('library', 'Доступно пять героев.'), step('start', 'Справа один шаг и 999 энергии.'),
    step('fight', 'Энергия 969.', 'Бой и клавиши'),
  ], '0.5.0'))
  const b = await add('late.html', booklet([step('library', 'Новая тренировка.', 'Общая клетка')], '0.7.0'))
  const { data, replaced } = await collectGuides([a, b], { version: '0.9.0' })
  assert.equal(replaced, 0)
  const rows = new Map(data.chapters.flatMap(c => c.steps.map(s => [s.id, s])))
  assert.equal(rows.get('library').expect, 'Новая тренировка.')
  assert.equal(rows.get('travel/library').expect, 'Доступно пять героев.')
  assert.equal(data.aliases.library, undefined)
  assert.equal(data.aliases.fight, 'travel/fight')
  assert.match(rows.get('travel/start').expect, /1000 энергии/)
  assert.match(rows.get('travel/start').archive.expect, /999 энергии/)
  assert.match(rows.get('travel/fight').archive.expect, /969/)
  assert.equal(data.chapters.find(c => c.key === 'travel/library').related, 'library')
})

test('Два сетевых шага без фото отмечены явно. Частная сводка и произвольная подмена вложения не проходят', async t => {
  const { add, output } = await files(t)
  const model = manual()
  const topic = model.lessons[0]
  topic.id = 'lan'
  topic.steps = Array.from({ length: 9 }, (_, i) =>
    ({ ...topic.steps[0], image: i < 7 ? 'bridge' : undefined, title: 'Связь · ' + (i + 1) }))
  model.checks = []
  const a = await add('lan.html', booklet(model, release, bin))
  const made = await buildCollection({ inputs: [a], output })
  assert.deepEqual(made.textOnly, ['lesson/lan/8', 'lesson/lan/9'])
  const forged = await add('forged.html', booklet({ ...model, files: { observatory: {} } }, release,
    bin + '<script type="application/octet-stream" id="asset-observatory">AQID</script>'))
  await assert.rejects(readGuide(forged), /Изменилось учебное вложение/)
  topic.steps[0].hint = 'file:///home/person/desktop/abc'
  await assert.rejects(readGuide(await add('unsafe.html', booklet(model, release, bin))), /локальный путь/)
})

test('Проверки импорта останавливают неверные стрелки, ссылки, совпадающие адреса и пустые главы', async t => {
  const { add } = await files(t)
  const bad = async (label, change, error) => {
    const model = structuredClone(manual())
    change(model)
    const input = await add(label + '.html', booklet(model, release, bin))
    await assert.rejects(collectGuides([input]), error, label)
  }
  await bad('geometry', m => { m.pics.bridge.ann[0].rect[0] = w + 1 }, /за границами/)
  await bad('array', m => { m.pics.bridge.ann[0].tip = [1, 2, 3] }, /геометрия/)
  await bad('damaged', m => { m.pics.bridge.w += 1 }, /размер/)
  await bad('picture', m => { delete m.pics.bridge }, /Нет снимка/)
  await bad('unlinked', m => { m.checks[0].links[0] = 'missing/1' }, /Нет шага/)
  await bad('jump', m => { m.lessons[0].steps[0].jump = ['missing/1', 'Дальше'] }, /связанного урока/)
  await bad('safety', m => { m.lessons[0].id = '../../x' }, /ID урока/)
  await bad('duplicate', m => { m.lessons.push(m.lessons[0]) }, /повтор ID/)
  await bad('empty', m => { m.lessons.length = 0 }, /Пустое/)
})

test('Готовые примеры Maker доступны только с последними шагами их уроков', async t => {
  const { add } = await files(t)
  const ids = ['mk51-save', 'zl51-finish', 'pg51-play']
  const rows = sections('--platform').chapters.flatMap(chapter => chapter.steps
    .filter(([id]) => ids.includes(id))
    .map(([id, title, actions, expect, note, edge]) => ({
      id, title, section: chapter.section, role: chapter.role, actions, expect, note, edge, art: draw(actions.length), url,
    })))
  assert.deepEqual(rows.map(row => row.id), ids)
  const all = await collectGuides([await add('results.html', booklet(rows, '0.9.51'))])
  const single = await collectGuides([await add('one.html', booklet([rows[1]], '0.9.51'))])
  assert.deepEqual([...single.files.keys()], ['mist'])
  const result = id => buildProject(decodeProject(all.files.get(id).bytes))
  assert.equal(result('rada').script.entities.entity_0.fields.дальность, 7)
  assert.equal(result('mist').scene.zones[0].logic.properties.сила, 1)
  assert.equal(result('decks').scene.portals[0].to.board, 'map_2')
  const current = await collectGuides([await add('current.html', booklet([rows[0]], '0.9.61'))])
  const newer = decodeProject(current.files.get('rada').bytes)
  assert.equal(newer.campaign.entities['ira-2'].fields.дальность, 7)
  assert.ok(newer.campaign.scene.map.pieces.includes('ira-2'))
  assert.ok(!newer.campaign.entities.entity_0)
})

test('У образца сетки два шага и один проверяемый рисунок', async t => {
  const { add } = await files(t)
  const ids = ['ca61-file', 'ca61-sample', 'ca61-points']
  const rows = sections('--platform').chapters.flatMap(chapter => chapter.steps
    .filter(([id]) => ids.includes(id))
    .map(([id, title, actions, expect, note, edge]) => ({
      id, title, section: chapter.section, role: chapter.role, actions, expect, note, edge, art: draw(actions.length), url,
    })))
  assert.deepEqual(rows.map(row => row.id), ids)
  const all = await collectGuides([await add('grid.html', booklet(rows, '0.9.61'))])
  assert.deepEqual([...all.files.keys()], ['printedGrid'])
  const { name, bytes } = all.files.get('printedGrid')
  assert.equal(name, 'field-grid.png')
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [740, 436])
  const steps = all.data.chapters.flatMap(c => c.steps)
  for (const id of ids.slice(0, 2)) assert.deepEqual(steps.find(s => s.id === id).files, ['printedGrid'])
  assert.ok(!steps.find(s => s.id === ids[2]).files)
})
