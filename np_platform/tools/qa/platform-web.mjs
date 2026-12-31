// Real Web library and Runner, including the browser file picker and HTTP codec.
// The server has an ephemeral loopback port. All project files stay in memory.
// --replace also confirms replacement and checks the owner's pre-change snapshot.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { example } from '../../desktop/examples.js'
import { buildProject, decodeProject, encodeProject } from '../../packages/project/index.js'
import { autosaves, serveRunner } from './web-target.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const scriptURL = new URL('../../examples/barfight.npscript', import.meta.url)
const script = await readFile(scriptURL)
const original = await example('lighthouse', (name, png) => ({
  name, mime: 'image/png', data: png.toString('base64'),
}), new URL('../../web/portraits/', import.meta.url))
const archive = encodeProject(original)
const originalHash = sha(archive)
const portraits = Object.entries(original.assets).map(([id, asset]) => [id, Buffer.from(asset.data, 'base64')])
assert.equal(portraits.length, 3)
const prefixes = portraits.map(([, png]) => png.subarray(0, 48).toString('base64'))
const file = (name, buffer) => ({ name, buffer, mimeType: 'application/octet-stream' })
const projectFile = file('Маяк.npprj', archive)
const saved = []
const backups = process.argv.includes('--replace') ? autosaves({ store: {
  list: () => [],
  write({ name, reason, revision }) { saved.push({ name, reason, revision }) },
} }) : undefined
const service = await serveRunner({ port: 0, backups })
let browser, page
const errors = [], events = [], checks = []
const api = method => service.url + 'api/' + method
const reply = method => page.waitForResponse(api(method))
const op = id => page.locator('[data-operation="' + id + '"]')
const field = id => page.locator('[data-blank="' + id + '"]')
const choose = id => page.locator('[data-blank-source="' + id + '"]').click()
const runner = id => page.locator('[data-runner="' + id + '"]').first()
const desktop = process.argv.includes('--desktop')
const sizes = desktop ? [[1366, 768], [1024, 680]] : [[1024, 680], [720, 480], [568, 320], [390, 844], [320, 568]]

// Inspect the wire, not the hydrated JS objects. The local project API can
// represent an image as a string, but neither HTTP direction should do so.
function noMedia(text, where) {
  assert.ok(!/data:image\/|;base64,|[A-Za-z0-9+/]{512}/i.test(text), 'Encoded media in ' + where)
  for (const prefix of prefixes) assert.ok(!text.includes(prefix), 'Portrait in ' + where)
}

function inspectTraffic() {
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => {
    if (!request.url().startsWith(api(''))) return
    const method = new URL(request.url()).pathname.slice(5)
    events.push(method)
    const headers = request.headers()
    if (headers['content-type']?.startsWith('application/json')) {
      try { noMedia(request.postData(), 'request ' + method) } catch (error) { errors.push(error.message) }
    }
  })
  page.on('response', response => {
    const path = new URL(response.url()).pathname
    if (!response.ok()) errors.push(path + ' HTTP ' + response.status())
    if (!path.startsWith('/api/')) return
    checks.push((async () => {
      const type = response.headers()['content-type']
      if (type?.startsWith('application/json')) noMedia(await response.text(), 'response ' + path)
      else {
        assert.ok(['/api/image', '/api/project', '/api/save'].includes(path), 'Unexpected binary response ' + path)
        const bytes = await response.body()
        assert.equal(sha(bytes), response.headers()['x-np-sha256'], path)
        assert.equal(bytes.length, Number(response.headers()['content-length']), path)
      }
    })().catch(error => errors.push(path + ' ' + error.message)))
  })
}

async function reported(response) {
  const packet = await response.json()
  assert.ok(response.ok(), packet.error)
  assert.equal(packet.status.connection, 'local')
  assert.equal(packet.status.view.role, 'gm')
  return packet.status
}

async function library() {
  await page.locator('[data-tab=library]').click()
  await page.locator('#library').waitFor()
}

async function open() {
  await op('blank').click()
  await page.locator('#np-blank[open]').waitFor()
  assert.equal(await page.locator('[data-blank-source=current]').count(), 0)
  assert.ok(await page.locator('[data-blank-source=open] input').isChecked())
}

async function pick(button, upload) {
  const [dialog] = await Promise.all([page.waitForEvent('filechooser'), button.click()])
  await dialog.setFiles(upload)
}

async function start(name, upload) {
  await field('name').fill(name)
  const [response] = await Promise.all([reply(upload ? 'blankFile' : 'blank'), field('create').click()])
  const { view, portraits: visible } = await reported(response)
  assert.equal(view.name, name)
  assert.equal(view.revision, 0)
  assert.equal(view.turns.mode, 'free')
  assert.deepEqual(view.entities, {})
  assert.deepEqual(visible, {})
  await page.locator('#runner').waitFor()
  assert.equal(await page.locator('#context').textContent(), name)
  const request = response.request()
  if (upload) {
    const headers = request.headers()
    const header = decodeURIComponent(headers['x-np-blank'])
    noMedia(header, 'X-NP-Blank')
    const options = JSON.parse(header)
    assert.equal(options.name, name)
    assert.equal(options.source, 'file')
    assert.equal(headers['x-np-rules'], upload.name.split('.').at(-1))
    const bytes = request.postDataBuffer()
    assert.equal(sha(bytes), headers['x-np-sha256'])
    for (const prefix of prefixes) assert.ok(!bytes.includes(prefix), 'Encoded portrait in upload')
    if (upload.name.endsWith('.json')) {
      // Older project JSON stores PNGs inline. Only the binary frame and
      // stripped source may reach the server, even on the blank-file path.
      assert.equal(headers['content-type'], 'application/x-np-source')
      const stripped = bytes.subarray(4 + bytes.readUInt32BE(0)).toString()
      noMedia(stripped, 'legacy import')
      const { assets } = JSON.parse(stripped)
      for (const [id, png] of portraits) {
        assert.equal(assets[id].data, '')
        assert.ok(bytes.includes(png))
      }
    } else {
      assert.equal(headers['content-type'], 'application/octet-stream')
      assert.ok(bytes.equals(upload.buffer), 'Unexpected upload bytes')
    }
  } else assert.equal(request.postDataJSON().name, name)
  return view
}

async function saveCopy(button, note, needsProject) {
  const [response, download] = await Promise.all([reply('save'), page.waitForEvent('download'), button.click()])
  assert.equal(response.headers()['content-type'], 'application/octet-stream')
  assert.match(download.suggestedFilename(), /\.npsave$/)
  const confirmation = note.filter({ hasText: download.suggestedFilename() })
  await confirmation.waitFor()
  const text = await confirmation.innerText()
  assert.ok(text.includes(download.suggestedFilename()), text)
  assert.equal(text.includes('.npprj'), needsProject, text)
  return response.body()
}

async function serverSave(needsProject) {
  await page.locator('#np-server').click()
  await page.locator('#server-panel[open]').waitFor()
  await saveCopy(page.locator('#server-save'), page.locator('#server-notice'), false)
  const hint = page.locator('#server-project-hint')
  assert.equal(await hint.isVisible(), needsProject)
  assert.equal((await page.locator('#server-save').getAttribute('aria-describedby')).includes('server-project-hint'), needsProject)
  if (needsProject) assert.match(await hint.innerText(), /\.npprj/)
  await page.locator('#server-close').click()
}

async function project(checkSave) {
  await runner('tools').click()
  const [info] = await Promise.all([reply('editionInfo'), runner('editions').click()])
  const { view } = await reported(info)
  if (checkSave !== undefined) {
    const saved = await saveCopy(page.locator('[data-edition=save]'), page.locator('.rn-editions [role=status]'), checkSave)
    assert.ok(saved.length)
  }
  const [response] = await Promise.all([reply('project'), page.waitForEvent('download'),
    page.locator('[data-edition=project]').click()])
  assert.equal(response.headers()['content-type'], 'application/octet-stream')
  const bytes = await response.body()
  for (const prefix of prefixes) assert.ok(!bytes.includes(prefix), 'Encoded portrait in export')
  assert.equal(bytes.toString('ascii', 0, 2), 'PK')
  const source = decodeProject(bytes, 'export.npprj')
  assert.equal(source.name, view.name)
  await page.keyboard.press('Escape')
  await page.locator('.rn-editions').waitFor({ state: 'hidden' })
  return { source, bytes, view }
}

async function fullscreen() {
  const button = op('full')
  if (!await page.evaluate(() => document.fullscreenEnabled)) {
    assert.ok(await button.isHidden())
    return 'unsupported'
  }
  const initial = await button.getAttribute('aria-label')
  for (const active of [true, false]) {
    await button.click()
    await page.waitForFunction(({ active, initial }) => {
      const label = document.querySelector('#np-full').getAttribute('aria-label')
      return !!document.fullscreenElement === active && !!label && (label !== initial) === active
    }, { active, initial })
  }
  return 'enter/exit'
}

async function smallScreens() {
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height })
    await open()
    await choose('file')
    await field('create').click()
    assert.equal(await field('file').getAttribute('aria-invalid'), 'true')
    const layout = await page.evaluate(() => {
      const issues = []
      for (const el of document.querySelectorAll('.np-head, #library, #np-blank, #np-blank form, .np-blank-body'))
        if (el.scrollWidth > el.clientWidth + 1) issues.push('overflow ' + (el.id || el.className || el.tagName))
      for (const el of document.querySelectorAll('#np-blank, #np-blank button, #np-blank [role=alert]')) {
        const box = el.getBoundingClientRect()
        if (!box.width || box.x < 0 || box.y < 0 || box.right > innerWidth || box.bottom > innerHeight)
          issues.push('outside ' + (el.dataset.blank || el.id))
      }
      return issues
    })
    if (layout.length) errors.push(width + '×' + height + ' ' + layout.join(', '))
    await page.keyboard.press('Escape')
    await page.locator('#np-blank').waitFor({ state: 'detached' })
  }
  assert.equal(events.filter(method => method.startsWith('blank')).length, 0)
  await page.setViewportSize({ width: 1024, height: 680 })
}

async function fileCampaign(upload, name) {
  await library()
  await open()
  await choose('file')
  assert.equal(await field('grid').inputValue(), 'auto')
  await pick(field('file'), upload)
  await start(name, upload)
  const { source } = await project()
  assert.deepEqual(source.campaign.entities, {})
  assert.deepEqual(source.campaign.scene.map.pieces, [])
  return source
}

async function originalGame() {
  await library()
  const images = portraits.map(async ([id, png]) => {
    const response = await page.waitForResponse(r => r.url() === api('image') && r.request().postDataJSON().id === id)
    assert.equal(response.headers()['content-type'], 'image/png')
    assert.equal(response.request().postDataJSON().sha256, sha(png))
    assert.ok((await response.body()).equals(png), id)
  })
  const [opened] = await Promise.all([reply('npprj'), pick(op('local'), projectFile), ...images])
  const status = await reported(opened)
  assert.equal(sha(opened.request().postDataBuffer()), originalHash)
  assert.equal(status.view.name, original.name)
  assert.equal(status.view.turns.mode, 'turns')
  assert.deepEqual(Object.keys(status.view.entities).sort(), Object.keys(original.campaign.entities).sort())
  for (const [id, png] of portraits)
    assert.deepEqual(status.portraits[id], { mime: 'image/png', size: png.length, sha256: sha(png) })
  await page.waitForFunction(() => [...document.querySelectorAll('#runner img')].some(img =>
    img.complete && img.naturalWidth && /^(data:image|blob:)/.test(img.src)))
  await serverSave(false)
  const { source, bytes } = await project(false)
  assert.equal(buildProject(source).id, buildProject(original).id)
  assert.equal(sha(bytes), originalHash)
  return status.view
}

async function advance(originalView) {
  await runner('tools').click()
  const [response] = await Promise.all([reply('dispatch'),
    page.locator('.rn-tools').getByRole('button', { name: 'Добавить', exact: true }).click()])
  const { view } = await reported(response)
  assert.equal(view.sessionId, originalView.sessionId)
  assert.equal(view.revision, originalView.revision + 1)
  return view
}

async function cancelReplacement(view) {
  const writes = saved.length
  await library()
  const count = () => events.filter(method => method.startsWith('blank')).length
  const before = count()
  await open()
  await choose('file')
  await pick(field('file'), projectFile)
  await field('cancel').click()
  await open()
  await choose('empty')
  await field('create').click()
  await page.locator('#replace[open] [value=cancel]').click()
  await op('resume').click()
  const after = await project()
  assert.equal(count(), before)
  assert.deepEqual(after.view, view)
  assert.equal(sha(after.bytes), originalHash)
  assert.equal(saved.length, writes)
}

async function confirmReplacement(view) {
  // The ordinary library example is the control for both blank routes.
  for (const method of ['blank', 'blankFile', 'example']) {
    const writes = saved.length
    await library()
    if (method === 'example') {
      // No new images in flight when the browser closes after this control.
      await page.locator('[data-story=relay]').click()
      await op('play').click()
    } else {
      await open()
      if (method === 'blankFile') {
        await choose('file')
        await pick(field('file'), projectFile)
      }
      await field('create').click()
    }
    const [response] = await Promise.all([reply(method), page.locator('#replace[open] [value=agree]').click()])
    const next = await reported(response)
    assert.notEqual(next.view.sessionId, view.sessionId)
    const copies = saved.slice(writes).filter(item => item.reason === 'replace')
    if (copies.length !== 1 || copies[0].name !== view.name || copies[0].revision !== view.revision)
      errors.push(method + ': missing or incorrect replace snapshot for ' + view.name + ' r' + view.revision)
    if (method !== 'example') view = await advance(next.view)
  }
}

async function ordinaryTab() {
  // A fresh tab with no owner ticket or autosave safety net.
  page = await browser.newPage({ viewport: { width: 1024, height: 680 }, serviceWorkers: 'block', acceptDownloads: false })
  page.setDefaultTimeout(8000)
  inspectTraffic()
  await page.goto(service.url)
  await page.locator('body[data-ready=true]').waitFor()
  assert.ok(await page.locator('#np-server').isHidden())
  await open()
  const original = await start('До первого хода')
  await saveCopy(runner('save'), page.locator('.rn-toast'), true)
  await runner('workshop').click()
  await page.locator('[data-workshop=source][data-id="template:fighter"]').click()
  await page.locator('[data-workshop=label]').fill('Дозорный')
  await page.locator('[data-workshop=preview]').click()
  await page.locator('[data-workshop=apply]').click()
  await page.locator('dialog.rn-workshop[open]').waitFor({ state: 'hidden' })
  const { view } = await project()
  assert.notEqual(view.sessionId, original.sessionId)
  assert.equal(view.revision, 0)
  assert.equal(Object.values(view.entities)[0].label, 'Дозорный')
  const before = events.filter(method => method === 'blank').length
  await library()
  await open()
  await choose('empty')
  await field('create').click()
  await page.locator('#replace[open] [value=cancel]').click()
  assert.equal(events.filter(method => method === 'blank').length, before)
  await op('resume').click()
  assert.deepEqual((await project(true)).view, view)
  await library()
  await page.locator('[data-story=relay]').click()
  await op('play').click()
  const [response] = await Promise.all([reply('example'), page.locator('#replace[open] [value=agree]').click()])
  assert.notEqual((await reported(response)).view.sessionId, view.sessionId)
  await saveCopy(runner('save'), page.locator('.rn-toast'), false)

  await library()
  await page.locator('[data-story=expedition]').click()
  await op('play').click()
  await runner('tools').click()
  await runner('editions').click()
  await page.locator('[data-edition=sample]').click()
  const [applied] = await Promise.all([reply('applyEdition'), page.locator('[data-edition=apply]').click()])
  assert.equal((await reported(applied)).needsProject, true)
  await saveCopy(runner('save'), page.locator('.rn-toast'), true)
}

try {
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
  page = await browser.newPage({ viewport: { width: 1024, height: 680 }, serviceWorkers: 'block', acceptDownloads: false })
  page.setDefaultTimeout(8000)
  inspectTraffic()
  await page.goto(service.ownerURL())
  await page.locator('body[data-ready=true]').waitFor()
  const full = await fullscreen()
  await smallScreens()
  const ownerPage = page
  await ordinaryTab()
  page = ownerPage
  await open()
  const ready = await start('Новый стол')
  assert.equal(ready.map.tiles.length, 16)
  assert.equal(ready.map.tiles[0].length, 24)
  await serverSave(true)
  const initial = await project()
  assert.deepEqual(initial.source.campaign.templates.map(row => row.id), ['fighter', 'npc', 'object', 'supplies'])

  await library()
  await open()
  await choose('empty')
  assert.equal((await start('Без карты')).map, null)
  assert.deepEqual((await project()).source.campaign.templates, [])

  await library()
  await open()
  await choose('example')
  await field('example').selectOption('lighthouse')
  await field('grid').selectOption('hex')
  await field('width').fill('13')
  await field('height').fill('9')
  const hex = await start('Сетка без фигур')
  assert.equal(hex.map.grid, 'hex')
  assert.equal(hex.map.tiles.length, 9)
  assert.equal(hex.map.tiles[0].length, 13)

  // Use the narrow library again with an active table and its Resume button.
  await page.setViewportSize(desktop ? { width: 1024, height: 680 } : { width: 320, height: 568 })
  assert.equal(await fullscreen(), full)
  const rules = await fileCampaign(file('Правила.npscript', script), 'Правила из файла')
  const raw = JSON.parse(script)
  assert.deepEqual(rules.rules.types, raw.types)
  assert.deepEqual(rules.campaign.templates.map(row => row.id).sort(), Object.keys(raw.entities).sort())
  assert.ok((await readFile(scriptURL)).equals(script))
  await page.setViewportSize(desktop ? { width: 1366, height: 768 } : { width: 390, height: 844 })
  const legacy = file('Маяк.json', Buffer.from(JSON.stringify(original)))
  for (const upload of [projectFile, legacy]) {
    const fresh = await fileCampaign(upload, 'Копия ' + upload.name)
    assert.notEqual(fresh.id, original.id)
    assert.deepEqual(Object.keys(fresh.assets).sort(), Object.keys(original.assets).sort())
    for (const [id, png] of portraits) {
      assert.ok(Buffer.from(fresh.assets[id].data, 'base64').equals(png), id)
      assert.equal(fresh.campaign.templates.find(row => row.id === id)?.ui.portrait, id)
    }
  }
  await page.setViewportSize({ width: 1024, height: 680 })
  const active = await advance(await originalGame())
  await cancelReplacement(active)
  if (backups) await confirmReplacement(active)
  assert.equal(sha(archive), originalHash)
  await Promise.all(checks)
  assert.deepEqual(errors, [])
  console.log('Platform Web OK · open, empty, example, .npscript, .npprj, JSON, original, cancel, workshop r0, save hints · ' +
    sizes.length + ' sizes · fullscreen ' + full + ' · 3 binary PNGs · ' + checks.length + ' HTTP responses' +
    (backups ? ' · replacement snapshots OK' : ''))
} catch (error) {
  console.error('Platform Web', errors, events.slice(-16))
  if (page) console.error(await page.evaluate(() => [...document.querySelectorAll('#np-note, #transport, .rn-dialog h2')]
    .filter(el => el.getClientRects().length).map(el => el.innerText.slice(0, 180))).catch(() => []))
  throw error
} finally {
  await browser?.close()
  await service.close()
}
