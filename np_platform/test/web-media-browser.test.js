// Optional UI run. Playwright launches its own disposable profile, never a
// running browser. No traces or media files leave the test process.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { decodeGenerator } from '../desktop/generator-file.js'
import { mediaType, mediaVersion, decodeMedia } from '../web/media.js'
import { open } from './web-client.js'
import { example } from '../desktop/examples.js'
import { gameController } from '../desktop/game.js'
import { buildProject, decodeSave, encodeLegacyProject } from '../packages/project/index.js'
import { asBytes, envelope } from '../packages/project/src/json.js'
import { presetGenerator } from '../packages/engine/wilderness.js'
import { sourceType, decodeImport } from '../web/import-media.js'

const enabled = process.env.PLAYWRIGHT_PATH && /[\\/]msedge\.exe$/i.test(process.env.BROWSER_PATH ?? '')
const hash = data => createHash('sha256').update(data).digest('hex')

test('PK-41 · Edge, реальная вкладка, загрузка, предпросмотр, экспорт и запуск вылазки', {
  skip: !enabled && 'Укажите PLAYWRIGHT_PATH и BROWSER_PATH для изолированного Edge',
  timeout: 90000,
}, async t => {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH)
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true })
  t.after(() => browser.close())
  const app = await open(t)
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, locale: 'ru-RU' })
  page.setDefaultTimeout(16000)
  const upload = await readFile(new URL('../web/portraits/bartender.png', import.meta.url))
  const images = [], sent = [], received = [], problems = [], checks = []
  let exported
  page.on('pageerror', e => problems.push(e.message))
  function examine(data, type) {
    const header = type === mediaType ? data.subarray(4, 4 + data.readUInt32BE(0)) : data
    const source = header.toString('utf8')
    assert.doesNotMatch(source, /;base64,|data:image\/|iVBORw0KGgo|\/9j\/4AAQ/)
    return JSON.parse(source)
  }
  async function inspect(response) {
    const request = response.request()
    const name = new URL(response.url()).pathname.slice(5)
    const incoming = response.headers(), outgoing = request.headers()
    assert.equal(response.status(), 200, name)
    assert.equal(outgoing['x-np-media'], mediaVersion)
    assert.equal(incoming['x-np-media'], mediaVersion)
    const body = request.postDataBuffer()
    const input = name === 'generatorImport' ? null : examine(body, outgoing['content-type'])
    if (name === 'generatorImport') {
      assert.equal(outgoing['content-type'], sourceType)
      assert.equal(hash(body), outgoing['x-np-sha256'])
      assert.equal(body.includes(upload.toString('base64')), false)
      assert.ok(body.includes(upload))
      assert.ok(exported.equals(await decodeImport(body)))
    }
    if (outgoing['content-type'] === mediaType) {
      assert.equal(hash(body), outgoing['x-np-sha256'])
      const { payload, op, assets } = await decodeMedia(name, body)
      sent.push(op ?? name)
      if (op === 'image') assert.equal(payload.asset.data, upload.toString('base64'))
      if (name === 'detour') assert.equal(Object.values(assets)[0].data, upload.toString('base64'))
    }
    const data = await response.body()
    const type = incoming['content-type']
    if (type.startsWith('application/json')) {
      examine(data, type)
      return
    }
    assert.equal(hash(data), incoming['x-np-sha256'])
    assert.equal(Number(incoming['content-length']), data.length)
    if (name === 'image') {
      assert.match(type, /^image\//)
      assert.equal(hash(data), input.sha256)
      images.push(input)
      return
    }
    assert.equal(type, mediaType)
    const reply = examine(data, type)
    if (input?.body?.op === 'catalog') {
      assert.ok(input.have.length && reply.refs.length)
      assert.ok(reply.refs.every(ref => ref.reuse && input.have.includes(ref.sha256)))
      assert.equal(data.length, 4 + data.readUInt32BE(0))
    }
    received.push(name)
    if (name === 'generatorExport') {
      const original = Buffer.from(await decodeMedia('npgen', data))
      assert.equal(Object.values(decodeGenerator(original).assets)[0].data, upload.toString('base64'))
    }
  }
  page.on('response', r => {
    if (r.url().startsWith(app.url + 'api/')) checks.push(inspect(r).catch(e => problems.push(e.message)))
  })
  const at = selector => page.locator(selector).first()
  const click = selector => at(selector).click()
  const image = async selector => at(selector).evaluate(async img => {
    await img.decode()
    return { width: img.naturalWidth, prefix: img.src.slice(0, 22) }
  })
  await page.goto(app.url)
  await click('[data-story=crossing]')
  await click('[data-operation=play]')
  await image('.rn-profile img')
  await click('[data-runner=tools]')
  await click('[data-runner=excursion]')
  await click('[data-trip=adapt]')
  await at('[data-gen-field=fog]').uncheck()
  await click('[data-gen-tab=backgrounds]')
  await click('[data-gen-action=add]')
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), click('[data-gen-action=pick-image]')])
  await chooser.setFiles({ name: 'Фон.png', mimeType: 'image/png', buffer: upload })
  const preview = await image('.gen-backdrop img[alt="Фон.png"]')
  assert.equal(preview.prefix, 'data:image/png;base64,')
  const [download] = await Promise.all([page.waitForEvent('download'), click('[data-trip=export]')])
  assert.match(download.suggestedFilename(), /\.npgen$/)
  const parts = []
  for await (const part of await download.createReadStream()) parts.push(part)
  exported = Buffer.concat(parts)
  const saved = decodeGenerator(exported)
  assert.equal(Object.values(saved.assets)[0].data, upload.toString('base64'))
  await click('[data-trip=discard]')
  await click('[data-trip=confirm]')
  await click('[data-trip=library]')
  const [importer] = await Promise.all([page.waitForEvent('filechooser'), click('[data-trip=import]')])
  await importer.setFiles({ name: 'Проба.npgen', mimeType: 'application/octet-stream', buffer: exported })
  await click('[data-gen-tab=backgrounds]')
  assert.deepEqual(await image('.gen-backdrop img[alt="Фон.png"]'), preview)
  await click('[data-trip=launch]')
  assert.deepEqual(await image('.rn-map-background'), preview)
  await Promise.all(checks)
  assert.deepEqual(problems, [])
  assert.deepEqual(sent.sort(), ['catalog', 'detour', 'generatorExport', 'image'])
  assert.deepEqual(received.sort(), ['generatorExport', 'generatorImport', 'generators', 'generators'])
  assert.equal(images.filter(q => q.sha256 === hash(upload)).length, 1)
  assert.equal(new Set(images.map(q => q.sessionId + '/' + q.sha256)).size, images.length)
  await page.close()
})

test('PK-31 · Edge, квадратная карта → гексы 4K → возврат без повторной передачи', {
  skip: !enabled && 'Укажите PLAYWRIGHT_PATH и BROWSER_PATH для изолированного Edge',
  timeout: 90000,
}, async t => {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH)
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true })
  t.after(() => browser.close())
  const app = await open(t)
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, locale: 'ru-RU' })
  page.setDefaultTimeout(18000)
  const requests = [], errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('request', r => {
    if (r.url() === app.url + 'api/image') requests.push(r.postDataJSON())
  })
  const at = selector => page.locator(selector).first()
  const click = selector => at(selector).click()
  async function submit(button) {
    const [response] = await Promise.all([page.waitForResponse(app.url + 'api/dispatch'), click(button)])
    const { result, status } = await response.json()
    assert.ok(result.ok, result.message)
    await at('.rn-game[aria-busy]').waitFor({ state: 'hidden' })
    return status.view
  }
  async function target(x, y, action) {
    await at('[data-cell="' + x + ',' + y + '"]').click({ button: 'right' })
    await click('[data-context-action="' + action + '"]:enabled')
    return submit('[data-runner=confirmTarget]:enabled')
  }
  async function use(action) {
    await click('.rn-quick [data-action="' + action + '"]')
    return submit('.rn-picker .rn-primary:enabled')
  }
  async function background(width) {
    const image = at('.rn-map-background')
    await page.waitForFunction(w => document.querySelector('.rn-map-background')?.naturalWidth === w, width)
    await image.evaluate(img => img.decode())
    const viewport = await at('.rn-sea').boundingBox()
    for (let i = 0; i < 10; i++) {
      const box = await image.boundingBox()
      if (box.width <= viewport.width + 2 && box.height <= viewport.height + 2) return
      await click('[data-runner=zoomOut]')
    }
  }
  await page.goto(app.url)
  await click('[data-story=tidegate]')
  await click('[data-operation=practice]')
  await background(1672)
  assert.ok(!requests.some(r => r.id === 'courtArt'))
  await target(20, 8, 'Идти')
  assert.equal((await use('Войти')).map.grid, 'hex')
  await background(4096)
  await target(5, 4, 'Манёвр')
  await target(9, 4, 'Выстрел')
  await submit('[data-runner=endTurn]')
  await target(5, 5, 'Манёвр')
  await target(9, 4, 'Выстрел')
  assert.equal((await use('Выйти')).map.background, 'riverArt')
  await background(1672)
  assert.deepEqual(requests.filter(r => ['riverArt', 'courtArt'].includes(r.id)).map(r => r.id), ['riverArt', 'courtArt'])
  assert.deepEqual(errors, [])
  await page.close()
})

test('PK-41 · Edge отделяет картинки старого проекта и сохранения до первого HTTP-запроса', {
  skip: !enabled && 'Укажите PLAYWRIGHT_PATH и BROWSER_PATH для изолированного Edge',
  timeout: 90000,
}, async t => {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH)
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true })
  t.after(() => browser.close())
  const app = await open(t)
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, locale: 'ru-RU' })
  page.setDefaultTimeout(16000)
  const portraits = new URL('../web/portraits/', import.meta.url)
  const picture = (name, bytes) => ({ name, mime: 'image/png', data: bytes.toString('base64') })
  const source = await example('crossing', picture, portraits)
  const build = buildProject(source), game = gameController()
  t.after(() => game.close())
  game.play(source, { seed: 414 })
  const file = await readFile(new URL('bartender.png', portraits))
  const { id, asset } = game.generators('image', { asset: picture('Фон.png', file) })
  const template = { ...presetGenerator('forest'), fog: false, backgrounds: [{ asset: id, weight: 85 }] }
  game.generators('write', { stamp: game.generators('catalog').stamp, templates: [template], assets: { [id]: asset } })
  const state = decodeSave(game.download(), build)
  const oldSave = asBytes(envelope('np-save', state), 'game.npsave')
  const visit = async (selector, op, name, buffer, images) => {
    const [picker] = await Promise.all([page.waitForEvent('filechooser'), page.locator(selector).first().click()])
    const [response] = await Promise.all([page.waitForResponse(app.url + 'api/' + op),
      picker.setFiles({ name, mimeType: 'application/octet-stream', buffer })])
    assert.equal(response.status(), 200)
    const request = response.request(), raw = request.postDataBuffer()
    assert.equal(request.headers()['content-type'], sourceType)
    assert.equal(request.headers()['x-np-sha256'], hash(raw))
    assert.ok(images.length > 0)
    for (const img of images) {
      assert.equal(raw.includes(img.data), false)
      assert.ok(raw.includes(Buffer.from(img.data, 'base64')))
    }
    assert.ok(buffer.equals(await decodeImport(raw)))
    await response.finished()
  }
  await page.goto(app.url)
  await visit('[data-operation=local]', 'npprj', 'Мост.npprj', encodeLegacyProject(source), Object.values(source.assets))
  await page.locator('.rn-game').waitFor({ state: 'visible' })
  await visit('[data-runner=load]', 'restore', 'Партия.npsave', oldSave, [asset])
  const [response] = await Promise.all([page.waitForResponse(app.url + 'api/save'), page.locator('[data-runner=save]').first().click()])
  const copy = await response.body()
  assert.equal(response.status(), 200)
  assert.equal(response.headers()['x-np-sha256'], hash(copy))
  assert.equal(response.headers()['content-length'], String(copy.length))
  assert.ok(copy.includes(file) && !copy.includes(asset.data))
  assert.deepEqual(decodeSave(copy, build).generatorLibrary, state.generatorLibrary)
  await page.close()
})
