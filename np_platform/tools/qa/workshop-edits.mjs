// node --preserve-symlinks tools/qa/workshop-edits.mjs [--guide-screens=<new directory>]
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { withTurnBrowser } from '../../packages/runner/qa/turn-feedback.mjs'
import { arrows } from '../guide/geometry.mjs'
import { serveRunner } from './web-target.mjs'

const output = process.argv.find(arg => arg.startsWith('--guide-screens='))?.slice('--guide-screens='.length)
const guide = JSON.parse(await readFile(new URL('../guide/platform-workshop-edits.json', import.meta.url), 'utf8'))
const order = guide.flatMap(section => section.steps.map(([id, , actions]) => [id, actions.length]))
const item = (section, action, id) => '[data-' + section + '="' + action + '"]' + (id ? '[data-id="' + id + '"]' : '')
const workshop = (action, id) => item('workshop', action, id)
const world = (action, id) => item('world', action, id)
const preview = '.rn-world-panel [data-number-preview]'
const labels = '[data-npc-label]'
const middle = '[data-npc-label="1"]'
const dictionary = '[data-npc-dictionary]'
const openWords = '.np-name-settings > summary'
const random = '[data-npc-action=random]'
const name = '.rn-identity h2[data-rename-actor=empty_0]'
const draft = '[data-inline-name]'
// Include the clickable caption so the arrow cannot cover the name.
const checkbox = selector => 'label:has(> ' + selector + ')'

async function frame(page, part, ...targets) {
  const id = 'we7-' + part
  assert.deepEqual(order.shift(), [id, targets.length], id)
  assert.ok(targets.length > 0 && targets.length <= 3)
  await page.mouse.move(2, 1)
  await page.locator('.rn-moving').first().waitFor({ state: 'hidden' })
  for (const selector of targets) await page.locator(selector).waitFor()
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  const boxes = await page.evaluate(keys => keys.map(selector => {
    const node = document.querySelector(selector)
    const r = node.getBoundingClientRect()
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
    if (node.disabled || !node.contains(hit)) throw Error('Unreachable guide target ' + selector)
    return r.toJSON()
  }), targets)
  for (const box of boxes) assert.ok(box.width > 0 && box.height > 0 && box.left >= 0 && box.top >= 0 &&
    box.right <= 1366 && box.bottom <= 768, id)
  assert.equal(arrows(1366, 768, boxes.map(({ x, y, width, height }) => [x, y, width, height])).length, boxes.length)
  assert.equal(await page.locator('input[type=password]:visible, .rn-invite:visible, #transport[open], #np-note:not([hidden]):not([data-info])').count(), 0)
  assert.doesNotMatch(await page.locator('body').innerText(), /127\.0\.0\.1|localhost:|file:\/\/|[a-z]:[\\/]|[?]join=|#owner=/i)
  if (!output) return
  const png = await page.screenshot()
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1366, 768])
  await writeFile(join(output, id + '.png'), png, { flag: 'wx' })
  await writeFile(join(output, id + '.json'), JSON.stringify(boxes), { flag: 'wx' })
}

function speeds(status) {
  return ['ira', 'lev'].map(id => status.view.entities[id].fields.скорость)
}

async function adjust({ page, at, click, see, exchange, sent }) {
  const card = '[data-story=outpost]', start = '[data-operation=play]'
  await click(card)
  await at(card).scrollIntoViewIfNeeded()
  await frame(page, 'start', card, start)
  const { status } = await exchange('example', () => click(start))
  assert.equal(status.view.role, 'gm')
  assert.deepEqual(speeds(status), [6, 5])
  await see('.rn-hero')
  await page.waitForFunction(() => Array.from(document.querySelectorAll('.rn-hero img')).every(i => i.complete && i.naturalWidth))
  const list = world('list'), a = world('check', 'ira'), b = world('check', 'lev')
  await frame(page, 'list', list)
  await click(list)
  const operation = world('operation'), field = world('field'), value = world('value'), batch = world('batch')
  await frame(page, 'pair', checkbox(a), checkbox(b), operation)
  await at(a).check()
  await at(b).check()
  await at(operation).selectOption('set')
  await frame(page, 'speed', field)
  await at(field).selectOption(JSON.stringify(['скорость', 'Number']))
  assert.match(await at('.rn-world-panel').innerText(), /Текущие значения различаются/)
  await at(value).fill('-5')
  assert.match(await at(preview).innerText(), /Ира · 6 → 1.*Лев · 5 → 0/s)
  await frame(page, 'limit', value, batch)
  const failed = await exchange('dispatch', () => click(batch))
  assert.equal(failed.result.code, 'NUMBER_MIN')
  assert.deepEqual(speeds(failed.status), [6, 5])
  await see('.rn-world-feedback:text("Минимум 1")')
  await click('.rn-toast:visible button')
  await at(value).fill('+2')
  await at(preview).scrollIntoViewIfNeeded()
  assert.match(await at(preview).innerText(), /Ира · 6 → 8.*Лев · 5 → 7/s)
  await frame(page, 'plus', value, batch)
  const good = await exchange('dispatch', () => click(batch))
  assert.equal(good.result.ok, true)
  assert.deepEqual(speeds(good.status), [8, 7])
  await see('.rn-world-feedback:text("Обработано объектов · 2")')
  await at(preview).scrollIntoViewIfNeeded()
  assert.match(await at(preview).innerText(), /Ира · 8 → 10.*Лев · 7 → 9/s)
  await frame(page, 'undo', world('undo'))
  const reverted = await exchange('dispatch', () => click(world('undo')))
  assert.equal(reverted.result.ok, true)
  assert.deepEqual(speeds(reverted.status), [6, 5])
  assert.deepEqual(sent.map(c => [c.kind, c.expression]), [['batch', '-5'], ['batch', '+2'], ['undoBrush', undefined]])
  await see(world('undo') + ':disabled')
  console.log('Заслон · отказ для всей группы, прибавка к двум значениям и отмена')
}

// Several workshop requests can complete during the same user gesture.
// Match the actual apply instead of accepting an earlier list response.
async function apply(page, run) {
  const [response] = await Promise.all([page.waitForResponse(r => r.url().endsWith('/api/exchange') &&
    r.request().postDataJSON().op === 'workshop.apply'), run()])
  assert.equal(response.status(), 200)
  const { result, status } = await response.json()
  assert.equal(result.ok, true)
  return status
}

async function create({ page, at, click, see, exchange }) {
  const open = '[data-runner=workshop]', tab = workshop('create'), source = workshop('source', 'campaign:ira')
  const label = workshop('label'), hidden = workshop('hidden'), count = workshop('count')
  const review = workshop('preview'), accept = workshop('apply')
  const names = () => page.locator(labels).evaluateAll(list => list.map(el => el.value))
  const storage = () => page.evaluate(() => localStorage.getItem('np.npcNames.v1.ru'))
  const before = await storage()
  await frame(page, 'workshop', open)
  await click(open)
  await click(tab)
  await at(source).scrollIntoViewIfNeeded()
  await frame(page, 'source', tab, source)
  await click(source)
  await at(label).fill('Дозорный')
  await at(hidden).check()
  assert.ok(!(await at(workshop('place')).isChecked()))
  await frame(page, 'count', label, checkbox(hidden), count)
  await at(count).fill('3')
  assert.deepEqual(await names(), ['Дозорный 1', 'Дозорный 2', 'Дозорный 3'])
  await at('[data-npc-label="2"]').scrollIntoViewIfNeeded()
  await frame(page, 'dictionary', openWords)
  await click(openWords)
  const words = ['Мара', 'Тиль', 'Корн', 'Яра']
  await at(dictionary).fill(words.join('\n'))
  await at('[data-npc-action=save]').scrollIntoViewIfNeeded()
  await frame(page, 'pick', dictionary, openWords, random)
  await click(openWords)
  await click(random)
  const first = await names()
  await click(random)
  const next = await names()
  assert.notDeepEqual(next, first)
  assert.equal(new Set(next).size, 3)
  assert.ok(next.every(value => words.includes(value)))
  await at(middle).fill('Тала')
  next[1] = 'Тала'
  await at('[data-npc-label="2"]').scrollIntoViewIfNeeded()
  await frame(page, 'custom', middle, review)
  const plan = await exchange('exchange', () => click(review))
  assert.ok(plan.result.token)
  assert.ok(!plan.status.view.entities.empty_0)
  await see(accept)
  const details = await at('.rn-ws-review').innerText()
  assert.match(details, /empty_1 · Тала/)
  assert.match(details, /Скрыт от игроков · Да/)
  assert.match(details, /Вне карты/)
  await frame(page, 'apply', accept)
  const status = await apply(page, () => click(accept))
  const entities = status.view.entities
  for (let i = 0; i < next.length; i++) {
    const copy = entities['empty_' + i]
    assert.equal(copy.label, next[i])
    assert.equal(copy.fields.пост, entities.ira.fields.пост)
    assert.equal(copy.fields.имя, 'Ира')
    assert.ok(copy.hidden && !copy.position)
    assert.ok(!status.view.roster.includes(copy.id))
  }
  assert.equal(await storage(), before)
  await see(name)
  assert.equal(await at(name).innerText(), next[0])
  await frame(page, 'name', name)
  await at(name).dblclick()
  assert.equal(await at(draft).inputValue(), next[0])
  await at(draft).fill('Рун')
  const confirm = '[data-inline-save]'
  await frame(page, 'rename', draft, confirm)
  const renamed = await apply(page, () => click(confirm))
  await page.locator(draft).waitFor({ state: 'detached' })
  entities.empty_0.label = 'Рун'
  assert.deepEqual(renamed.view.entities, entities)
  assert.equal(await at(name).innerText(), 'Рун')
  const save = '[data-runner=save]'
  await frame(page, 'save', save)
  const [file] = await Promise.all([page.waitForEvent('download'), click(save)])
  assert.match(file.suggestedFilename(), /\.npsave$/i)
  const bytes = []
  for await (const chunk of await file.createReadStream()) bytes.push(chunk)
  return { entities, file: { name: file.suggestedFilename(), buffer: Buffer.concat(bytes), mimeType: 'application/octet-stream' } }
}

// A second browser context cannot inherit the first table's objects. Load
// the same illustrated example from the Web library before the save file.
async function restore({ page, click, see, exchange }, { entities, file }) {
  await click('[data-story=outpost]')
  const initial = await exchange('example', () => click('[data-operation=play]'))
  assert.ok(!initial.status.view.entities.empty_0)
  await see('.rn-hero')
  await page.waitForFunction(() => Array.from(document.querySelectorAll('.rn-hero img')).every(i => i.complete && i.naturalWidth))
  const load = '[data-runner=load]'
  await frame(page, 'restore', load)
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), click(load)])
  const { status } = await exchange('restore', () => chooser.setFiles(file))
  assert.equal(status.view.role, 'gm')
  assert.deepEqual(status.view.entities, entities)
  await see('.rn-toast:has-text("Партия восстановлена")')
  await click(world('list'))
  assert.equal(await page.locator(world('check')).count(), 9)
  for (const [id, label] of [['empty_0', 'Рун'], ['empty_1', 'Тала']]) {
    const row = page.locator(world('check', id)).locator('..').locator('[data-inline-label]')
    assert.equal(await row.innerText(), label)
  }
  console.log('Заслон · словарь, три скрытых стрелка, правка имени и восстановление в новой вкладке')
}

if (output) await mkdir(output)
await withTurnBrowser(async openPage => {
  const server = await serveRunner({ port: 0, returnWindowMs: 200 })
  let tab, fresh
  try {
    tab = await openPage(server)
    await tab.page.goto(server.url)
    await adjust(tab)
    const saved = await create(tab)
    fresh = await openPage(server)
    await fresh.page.goto(server.url)
    await restore(fresh, saved)
    assert.deepEqual(order, [])
  } finally {
    await fresh?.page.context().close()
    await tab?.page.context().close()
    await server.close()
  }
})
