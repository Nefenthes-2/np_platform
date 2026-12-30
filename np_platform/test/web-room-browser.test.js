// Optional Web acceptance. Real HTTP, TLS and downloads in disposable Edge
// contexts. All party data, reports and transfer checkpoints stay in tmp.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { packExamples } from '../tools/pack-examples.js'
import { buildProject, decodePack, decodeProject, decodeSave } from '../packages/project/index.js'
import { mediaVersion } from '../web/media.js'
import { serveRunner } from '../web/server.js'
import { roomPort } from './web-client.js'

const enabled = process.env.PLAYWRIGHT_PATH && /[\\/]msedge\.exe$/i.test(process.env.BROWSER_PATH ?? '')
const options = {
  skip: !enabled && 'Укажите PLAYWRIGHT_PATH и BROWSER_PATH для изолированного Edge',
  timeout: 120000,
}
const small = { width: 1024, height: 680 }
const wide = { width: 1366, height: 768 }
const hash = data => createHash('sha256').update(data).digest('hex')
const noMedia = /;base64,|data:image\/|iVBORw0KGgo|\/9j\/4AAQ|"type":"Buffer","data":\[/
const tabHeaders = new WeakMap()
const runner = key => '[data-runner="' + key + '"]'
const files = key => '[data-room-files="' + key + '"]'
const pack = key => '[data-packs="' + key + '"]'
const changes = key => '[data-changes="' + key + '"]'
const click = (p, selector) => p.locator(selector).click()
const visible = (p, selector) => p.locator(selector).waitFor()
const hidden = (p, selector) => p.locator(selector).waitFor({ state: 'hidden' })
const room = p => click(p, runner('room'))
const dismiss = async p => {
  await p.keyboard.press('Escape')
  await hidden(p, '.rn-dialog')
}

// The recipient runs the same Web server in a separate Node process.
// IPC carries a one-use launch URL only. Both worlds communicate over TLS.
if (process.send && process.argv[2] === '--web-test-receiver') {
  const peer = await serveRunner({ port: 0, storageRoot: process.cwd(), desktopPort: Number(process.argv[3]) })
  process.once('disconnect', peer.close)
  process.send(peer.ownerURL())
} else {
  test('PK-08/26/32/38 · Web, Маяк, отчёт, приоритеты до и во время партии и решение владельца', options, lighthouse)
  test('PK-20/42 · Web, Путешествие, выбор правок, экспорт .nppack и разовая выдача через Blob', options, materials)
  test('PK-21/23/42 · Web, две установки, проект и сохранение, передача вылазки с фоном', options, handover)
}

async function receiver(root, port, cleanup) {
  const cwd = join(root, 'recipient')
  await mkdir(cwd)
  const child = fork(new URL(import.meta.url), ['--web-test-receiver', String(port)], {
    cwd, execArgv: ['--preserve-symlinks'], windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  })
  let errors = ''
  child.stderr.setEncoding('utf8').on('data', text => { errors += text })
  const exit = new Promise(resolve => {
    child.once('error', e => { errors += e.message; resolve(-1) })
    child.once('exit', resolve)
  })
  cleanup.push(async () => {
    if (child.connected) child.disconnect()
    const timer = setTimeout(() => child.kill(), 5000)
    try { assert.equal(await exit, 0, errors) } finally { clearTimeout(timer) }
  })
  const [url] = await once(child, 'message', { signal: AbortSignal.timeout(15000) })
  assert.notEqual(child.pid, process.pid)
  assert.equal(new URL(url).hostname, '127.0.0.1')
  return { url, cwd }
}

async function setup(t) {
  const parent = await realpath(tmpdir())
  const root = await mkdtemp(join(parent, 'np-web-room-'))
  let app, browser
  const errors = [], cleanup = []
  t.after(async () => {
    try {
      await browser?.close()
    } finally {
      const closed = await Promise.allSettled([app?.close(), ...cleanup.map(fn => fn())])
      assert.equal(dirname(root), parent)
      assert.match(basename(root), /^np-web-room-/)
      assert.ok(!(await lstat(root)).isSymbolicLink())
      assert.equal(await realpath(root), root)
      await rm(root, { recursive: true, maxRetries: 4 })
      for (const result of closed) if (result.status === 'rejected') throw result.reason
    }
    assert.deepEqual(errors, [])
  })
  const storageRoot = join(root, 'owner')
  await mkdir(storageRoot)
  app = await serveRunner({ port: 0, storageRoot })
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH)
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true, chromiumSandbox: true })
  async function tab(url, viewport) {
    const p = await browser.newPage({ viewport, locale: 'ru-RU', acceptDownloads: true })
    p.setDefaultTimeout(15000)
    p.on('pageerror', e => errors.push(e.message))
    p.on('request', r => {
      if (new URL(r.url()).pathname !== '/api/sync') return
      const { 'x-np-client': client, 'x-np-media': media, 'x-np-session': token, 'x-np-page': page } = r.headers()
      tabHeaders.set(p, { 'x-np-client': client, 'x-np-media': media, 'x-np-session': token, 'x-np-page': page })
    })
    p.on('response', r => {
      const path = new URL(r.url()).pathname
      if (r.status() >= 400 && /\.(js|css)$/.test(path)) errors.push(path + ' ' + r.status())
    })
    await p.goto(url)
    await visible(p, 'body[data-ready=true]')
    return p
  }
  return { app, tab, root, storageRoot, cleanup }
}

async function fit(p) {
  const overflow = await p.locator('.rn-dialog,.rn-dialog-body,.rn-room-hub,.rn-files-panel,.rn-lobby,.rn-pack-content,.rn-sc-list')
    .evaluateAll(rows => rows.filter(r => r.clientWidth && r.scrollWidth > r.clientWidth + 2).map(r => r.className))
  assert.deepEqual(overflow, [])
}

async function response(p, method, action) {
  const exchange = method.includes('.')
  const [r] = await Promise.all([
    p.waitForResponse(item => new URL(item.url()).pathname === '/api/' + (exchange ? 'exchange' : method) &&
      (!exchange || item.request().postDataJSON().op === method)),
    action(),
  ])
  assert.equal(r.status(), 200, method + ' · ' + (r.ok() ? '' : await r.text()))
  assert.equal(r.headers()['x-np-media'], mediaVersion)
  assert.equal(r.request().headers()['x-np-media'], mediaVersion)
  if (exchange) assert.doesNotMatch(r.request().postData(), noMedia)
  return r
}

async function packet(p, method, action) {
  const r = await response(p, method, action)
  assert.match(r.headers()['content-type'], /^application\/json/)
  const text = await r.text()
  assert.doesNotMatch(text, noMedia)
  const data = JSON.parse(text)
  if (method === 'dispatch') assert.ok(data.result?.ok, data.result?.message)
  return data
}

const send = (p, method, selector) => packet(p, method, () => click(p, selector))

async function openFile(p, path) {
  const [picker] = await Promise.all([p.waitForEvent('filechooser'), click(p, '[data-operation=local]')])
  const uploaded = await response(p, 'npprj', () => picker.setFiles(path))
  await uploaded.finished()
  await visible(p, '.rn-game')
  // Edge does not always retain the response to a file-backed POST.
  const { status } = await request(p, 'status')
  assert.equal(status.connection, 'local')
  assert.equal(status.view.role, 'gm')
  return status
}

// Use the calling tab's own headers. The browser supplies the origin, CSP
// and the same loopback boundary as for normal application requests.
async function request(p, method, data = null, code = 200) {
  const headers = { 'content-type': 'application/json', ...tabHeaders.get(p) }
  assert.ok(headers['x-np-session'] && headers['x-np-page'])
  const reply = await p.evaluate(async ({ method, headers, data }) => {
    const r = await fetch('/api/' + method, { method: 'POST', headers, body: JSON.stringify(data), credentials: 'omit' })
    return { status: r.status, body: r.headers.get('content-type')?.startsWith('application/json') ? await r.text() : null }
  }, { method, headers, data })
  assert.equal(reply.status, code, method)
  assert.doesNotMatch(reply.body, noMedia)
  return JSON.parse(reply.body)
}

async function denied(p, sessionId, op, payload = {}) {
  const reply = await request(p, 'exchange', { sessionId, op, payload }, 400)
  assert.deepEqual(Object.keys(reply), ['error'])
  assert.match(reply.error, /недоступ|обновите|отклон|прав|роли/i)
}

async function connect(p, name, password, port) {
  const form = p.locator('.rn-overlay form.rn-form')
  await form.locator('input[name=name]').fill(name)
  if (port) await form.locator('input[name=port]').fill(String(port))
  await form.locator('input[name=password]').fill(password)
}

async function host(p) {
  const password = randomUUID()
  const port = await roomPort()
  await room(p)
  await connect(p, 'Мария', password, port)
  const { status } = await send(p, 'host', runner('host'))
  assert.equal(status.connection, 'host')
  assert.equal(status.endpoint.host, '127.0.0.1')
  assert.equal(status.endpoint.port, port)
  const href = await p.locator(runner('invite')).getAttribute('href')
  assert.equal(href, '/?join=' + port)
  return { url: new URL(href, p.url()).href, password, port }
}

async function enter(p, invite, name, owner = false) {
  if (owner) await click(p, '[data-operation=join]')
  await connect(p, name, invite.password, owner ? invite.port : undefined)
  // A sync can replace the join form before its own submit listener ends.
  // Wait for that listener's finally block, even on a detached form.
  const form = await p.locator('.rn-overlay form.rn-form').elementHandle()
  const { status } = await send(p, 'join', runner('join'))
  await p.waitForFunction(node => !node.hasAttribute('aria-busy'), form)
  await form.dispose()
  assert.equal(status.connection, 'client')
  assert.equal(status.view.role, 'player')
  assert.equal(status.extras.changes, undefined)
  assert.ok(!JSON.stringify(status).includes(invite.password))
  await hidden(p, '#np-server')
  await visible(p, '#session-state:text-is("Игрок")')
  return status
}

async function resolveLens(p, value) {
  await click(p, pack('resolve'))
  const row = p.locator('[data-pack-id="light-lens"]')
  const input = row.locator(pack('priority'))
  if (value === null) await row.locator(pack('reset')).click()
  else await input.fill(String(value))
  assert.equal(await input.inputValue(), String(value ?? 10))
  const preview = await send(p, 'packs.preview', pack('preview'))
  assert.equal(preview.result.warnings, value === null ? 1 : 0)
  await visible(p, '[data-pack-page=preview]')
  assert.match(await p.locator('.rn-pack-content').innerText(), /ценаНастройки/)
  await fit(p)
  return send(p, 'packs.confirm', pack('confirm'))
}

async function report(p, text) {
  const { result } = await send(p, 'report.open', pack('open-report'))
  assert.equal(result.text, text)
  assert.equal(await p.locator('.rn-pack-report').textContent(), text)
  await fit(p)
}

async function playerNotice(p, key) {
  // A sync carrying the new status can beat the response to the join form.
  // Even in this order the notification must stay open for the player.
  await p.waitForFunction(id => !!document.querySelector('[data-pack-page=notice]') ||
    JSON.parse(sessionStorage.getItem('np.runner.packNotices.v1'))?.includes(id), key)
  const automatic = await p.locator('[data-pack-page=notice]').isVisible()
  if (!automatic) {
    // Continue checking the room via its permanent command. The missing
    // automatic notice is still a failure at the end of the scenario.
    await room(p)
    await click(p, runner('packNotice'))
  }
  assert.equal(await p.locator('[data-packs]').count(), 1)
  assert.equal(await p.locator(pack('continue')).innerText(), 'Продолжить')
  assert.doesNotMatch(await p.locator('.rn-pack-content').innerText(), /light-lens|power-meter|ценаНастройки|конфликтов ·/i)
  await click(p, pack('continue'))
  return automatic
}

async function play(p, name, target) {
  await p.locator('[data-action="' + name + '"]').first().click()
  await click(p, target)
  const { status } = await send(p, 'dispatch', runner('confirm'))
  await hidden(p, '.rn-game[aria-busy]')
  return status.view
}

async function parameter(guest, owner, won) {
  await click(guest, runner('tools'))
  await click(guest, runner('parameters'))
  const row = '[data-parameter="0"]'
  const input = guest.locator(row + ' input')
  assert.equal(await input.inputValue(), '2')
  await input.fill('7')
  const edited = await send(guest, 'dispatch', row + ' button')
  assert.equal(edited.status.view.entities.ira.fields.лимит, 9)
  assert.equal(edited.status.extras.changes.count, 1)
  await dismiss(guest)
  await room(guest)
  const { result } = await send(guest, 'changes.list', runner('changes'))
  const [item] = result.items
  assert.equal(item.kind, 'parameter')
  assert.equal(item.author, 'Борис')
  assert.equal(item.field, 'подготовка')
  assert.deepEqual([item.before, item.after], [2, 7])
  await denied(owner, won.sessionId, 'changes.list')
  await click(guest, '[data-changes-kind=parameter] ' + changes('details'))
  await click(guest, changes('undo'))
  const undone = await send(guest, 'changes.undo', changes('confirm-undo'))
  assert.ok(undone.result.ok)
  assert.equal(undone.status.extras.changes.count, 0)
  const view = undone.status.view
  assert.equal(view.revision, won.revision + 2)
  assert.equal(view.entities.ira.fields.лимит, 4)
  assert.equal(view.entities.panel.fields.процент, 100)
  assert.equal(view.turns.current, won.turns.current)
  await visible(guest, '[data-changes-page=list]')
  await dismiss(guest)
}

async function lighthouse(t) {
  const { app, tab, root, storageRoot } = await setup(t)
  await packExamples(root)
  const file = join(root, 'lighthouse-packs.npprj')
  const original = hash(await readFile(file))
  const local = await tab(app.ownerURL(), small)
  const start = await openFile(local, file)
  assert.equal(start.view.entities.ira.fields.ценаНастройки, 2)
  assert.equal(start.extras.packs.count, 1)
  await visible(local, '[data-pack-page=notice]')
  assert.match(await local.locator('.rn-pack-alert').innerText(), /Конфликтов · 1/)
  const folder = join(storageRoot, 'logs', 'conflicts')
  const reports = () => readdir(folder).then(files => files.filter(name => name.endsWith('.txt')))
  const initial = await reports()
  assert.equal(initial.length, 1)
  const text = await readFile(join(folder, initial[0]), 'utf8')
  assert.match(text, /Предупреждений 1/)
  assert.match(text, /Победитель power-meter/)
  assert.ok(!text.includes(root))
  await report(local, text)
  await click(local, pack('back'))
  const first = await resolveLens(local, 20)
  assert.equal(first.result.pending, false)
  assert.equal(first.status.view.revision, 0)
  assert.equal(first.status.view.entities.ira.fields.ценаНастройки, 1)
  assert.equal(first.status.extras.packs.warning, false)
  await hidden(local, '.rn-dialog')
  const previous = await reports()
  assert.equal(previous.length, 2)

  await play(local, 'Шаг', '[data-cell="1,1"]')
  await play(local, 'Шаг', '[data-cell="2,1"]')
  await play(local, 'Передать', '[data-target=lev]')
  await send(local, 'dispatch', runner('endTurn'))
  const half = await play(local, 'Настроить', '[data-target=panel]')
  assert.equal(half.entities.panel.fields.процент, 50)
  assert.equal(half.entities.lev.fields.силы, 3)
  await room(local)
  await click(local, runner('packs'))
  const reset = await resolveLens(local, null)
  const current = reset.status.view
  assert.notEqual(current.sessionId, half.sessionId)
  assert.equal(current.revision, half.revision)
  assert.equal(current.turns.current, 'lev')
  assert.equal(current.entities.lev.fields.ценаНастройки, 2)
  assert.equal(current.entities.lev.fields.силы, 3)
  assert.equal(current.entities.panel.fields.процент, 50)
  await visible(local, '[data-pack-page=notice]')
  await click(local, pack('continue'))
  const invite = await host(local)
  const guest = await tab(invite.url, wide)
  const joined = await enter(guest, invite, 'Борис')
  assert.equal(joined.extras.packs.warning, true)
  assert.equal(joined.extras.packs.count, null)
  assert.equal(joined.extras.packs.hasReport, undefined)
  assert.doesNotMatch(JSON.stringify(joined), /light-lens|power-meter|запасная линза|записка|receipts/)
  const automatic = await playerNotice(guest, joined.extras.packs.key)
  await denied(guest, joined.view.sessionId, 'report.open')
  const spectator = await tab(invite.url, small)
  const second = await enter(spectator, invite, 'Нина')
  const otherNotice = await playerNotice(spectator, second.extras.packs.key)
  await denied(spectator, second.view.sessionId, 'changes.list')
  const again = await packet(spectator, 'start', () => spectator.reload())
  assert.equal(again.status.me, second.me)
  assert.equal(again.status.extras.packs.key, second.extras.packs.key)
  await visible(spectator, 'body[data-ready=true]')
  await room(spectator)
  await visible(spectator, runner('packNotice'))
  assert.equal(await spectator.locator(runner('packs')).count(), 0)
  await dismiss(spectator)
  await fit(local)
  await click(local, '[data-delegate="' + joined.me + '"]')
  const delegated = await send(local, 'dispatch', runner('confirmDelegate'))
  assert.equal(delegated.status.view.role, 'player')
  await denied(local, delegated.status.view.sessionId, 'report.read')
  await visible(guest, '#session-state:text-is("Ведущий · в гостях")')
  await room(guest)
  await click(guest, runner('packs'))
  const [fresh] = (await reports()).filter(name => !previous.includes(name))
  await report(guest, await readFile(join(folder, fresh), 'utf8'))
  await click(guest, pack('back'))
  for (const agree of [false, true]) {
    const proposal = await resolveLens(guest, 20)
    assert.equal(proposal.result.pending, true)
    assert.equal(proposal.status.view.entities.lev.fields.ценаНастройки, 2)
    await visible(local, '.rn-room-badge')
    await room(local)
    assert.equal(await local.locator(runner('packs')).count(), 0)
    await click(local, runner('packApproval'))
    await visible(local, pack('approve'))
    await fit(local)
    const { status } = await send(local, 'packs.answer', pack(agree ? 'approve' : 'decline'))
    assert.equal(status.view.revision, half.revision)
    assert.equal(status.view.role, 'player')
    assert.equal(status.view.sessionId === delegated.status.view.sessionId, !agree)
    await hidden(local, '.rn-room-badge')
    if (!agree) {
      await room(guest)
      await click(guest, runner('packs'))
    }
  }
  await guest.locator('.rn-details [data-np-hint="Цена настройки · 1"]').waitFor({ state: 'attached' })
  const won = await play(guest, 'Настроить', '[data-target=panel]')
  assert.equal(won.entities.lev.fields.ценаНастройки, 1)
  assert.equal(won.entities.panel.fields.процент, 100)
  assert.equal(won.entities.lev.fields.силы, 2)
  await parameter(guest, local, won)
  await room(guest)
  await click(guest, runner('packs'))
  await click(guest, pack('open-report'))
  await visible(guest, '.rn-pack-report')
  await room(local)
  await click(local, '[data-delegate]')
  const returned = await send(local, 'dispatch', runner('confirmDelegate'))
  await visible(guest, '#session-state:text-is("Игрок")')
  await hidden(guest, '.rn-pack-report')
  await denied(guest, returned.status.view.sessionId, 'report.open')
  assert.equal(await guest.locator('.rn-pack-report').count(), 0)
  assert.equal(hash(await readFile(file)), original)
  assert.deepEqual({ Борис: automatic, Нина: otherNotice }, { Борис: true, Нина: true },
    'Вкладка уже запомнила предупреждение, но оно закрылось до ответа игрока. Проверьте завершение join после sync.')
}

async function download(p, method, button, suffix) {
  const [file, r] = await Promise.all([
    p.waitForEvent('download'), response(p, method, () => click(p, button)),
  ])
  const headers = r.headers()
  assert.equal(headers['content-type'], 'application/octet-stream')
  assert.equal(headers['cache-control'], 'no-store')
  assert.equal(headers['content-encoding'], undefined)
  assert.ok(file.url().startsWith('blob:' + new URL(p.url()).origin + '/'))
  assert.ok(file.suggestedFilename().endsWith(suffix))
  assert.equal(file.suggestedFilename(), decodeURIComponent(headers['x-np-name']))
  const body = await r.body()
  assert.equal(Number(headers['content-length']), body.length)
  assert.equal(hash(body), headers['x-np-sha256'])
  const parts = []
  for await (const part of await file.createReadStream()) parts.push(part)
  const bytes = Buffer.concat(parts)
  assert.equal(bytes.length, body.length)
  assert.equal(hash(bytes), hash(body))
  return { bytes, request: r.request() }
}

async function crossing(p) {
  await click(p, '[data-story=crossing]')
  const { status } = await send(p, 'example', '[data-operation=play]')
  assert.equal(status.view.mode.flow, 'free')
  assert.equal(status.extras.packs, undefined)
  await visible(p, '.rn-game')
}

async function capture(p, id, label) {
  await click(p, changes('capture'))
  await p.locator(changes('template')).selectOption(id)
  await p.locator(changes('label')).fill(label)
  const data = await send(p, 'changes.capture', changes('confirm-capture'))
  assert.ok(data.result.ok)
  await visible(p, '[data-changes-page=list]')
  await visible(p, '.rn-sc-row:has-text("' + label + '")')
}

function sentry(bytes, png) {
  assert.ok(bytes.includes(png))
  assert.ok(!bytes.includes(png.toString('base64')))
  const doc = decodePack(bytes)
  assert.equal(doc.format, 2)
  assert.match(doc.id, /^session-/)
  assert.deepEqual(Object.keys(doc.assets), ['goblin'])
  assert.equal(hash(Buffer.from(doc.assets.goblin.data, 'base64')), hash(png))
  const ids = Object.keys(doc.entities)
  assert.equal(ids.length, 1)
  const [id] = ids
  assert.equal(doc.ui.entities[id].label, 'Дозорный')
  assert.equal(doc.ui.entities[id].portrait, 'goblin')
  assert.equal(doc.entities[id].type, 'Страж')
  assert.equal(doc.entities[id].fields.x, 0)
  assert.equal(doc.entities[id].fields.y, 0)
  assert.equal(doc.entities[id].fields.секрет, undefined)
  assert.doesNotMatch(JSON.stringify(doc.entities), /Тайный брод|Лампа|журнал/)
  for (const key of ['world', 'journal', 'sessionChanges', 'generators']) assert.equal(doc[key], undefined)
  return doc
}

async function offer(p, to, kind) {
  await click(p, files('give') + '[data-member="' + to + '"]')
  const select = files('choose') + '[data-kind=' + kind + ']'
  const { result } = await packet(p, 'copy.preview', async () => {
    await click(p, select)
    if (kind !== 'pack') return
    const options = p.locator('.rn-files-picks label')
    await options.filter({ hasText: 'Дозорный' }).locator('input').check()
    await click(p, files('preview'))
  })
  assert.equal(result.to, to)
  assert.equal(result.kind, kind)
  if (kind === 'pack') assert.deepEqual(result.items, ['Дозорный'])
  return grantOnce(p, result)
}

async function grantOnce(p, result) {
  await visible(p, files('grant'))
  assert.equal(await p.locator(files('persistent')).isChecked(), false)
  await fit(p)
  const granted = await send(p, 'copy.grant', files('grant'))
  await visible(p, files('revoke'))
  return { id: granted.result.id, size: result.size }
}

async function requestSave(local, player, guest) {
  for (const agree of [false, true]) {
    await room(player)
    await click(player, files('open'))
    const request = await send(player, 'copy.request', files('request') + '[data-kind=save]')
    await visible(local, '.rn-room-badge')
    await click(local, files('open'))
    const { result } = await send(local, 'copy.preview', files('review') + '[data-kind=save]')
    assert.equal(result.requestId, request.result.id)
    assert.equal(result.to, guest.me)
    await visible(local, files('grant'))
    const warning = await local.locator('.rn-files-warning').innerText()
    assert.match(warning, /скрытые данные.*Session Pack.*точная сборка/)
    assert.equal(await player.locator(files('receive')).count(), 0)
    await denied(player, guest.view.sessionId, 'copy.receive', { id: result.id })
    await dismiss(player)
    if (agree) return grantOnce(local, result)
    await send(local, 'copy.decline', files('decline'))
    await hidden(local, '.rn-room-badge')
    await click(local, '.rn-files-history summary')
    await visible(local, '.rn-files-history strong:text-is("Отклонено")')
    await denied(player, guest.view.sessionId, 'copy.receive', { id: request.result.id })
    await click(local, files('back'))
  }
}

async function receive(p, grant, kind, suffix) {
  await visible(p, '.rn-room-badge')
  assert.equal(await p.locator('.rn-room-badge').innerText(), '1')
  await room(p)
  assert.match(await p.locator('.rn-files-panel').innerText(), /Копии · 1/)
  await click(p, files('open'))
  const button = files('receive') + '[data-kind=' + kind + ']'
  assert.equal(await p.locator(button).getAttribute('data-id'), grant.id)
  await fit(p)
  const { bytes, request: from } = await download(p, 'copy.receive', button, suffix)
  assert.equal(grant.size, bytes.length)
  await visible(p, '.rn-files-feedback:text-is("Копия получена.")')
  await hidden(p, button)
  await hidden(p, '.rn-room-badge')
  const { sessionId, op, payload } = from.postDataJSON()
  await denied(p, sessionId, op, payload)
  await dismiss(p)
  return bytes
}

async function materials(t) {
  const { app, tab } = await setup(t)
  const local = await tab(app.ownerURL(), wide)
  await crossing(local)
  const png = await readFile(new URL('../web/portraits/goblin.png', import.meta.url))
  await room(local)
  await click(local, runner('changes'))
  await capture(local, 'goblin', 'Дозорный')
  await capture(local, 'panel', 'Лампа')
  assert.match(await local.locator(changes('count')).innerText(), /2 из 2/)
  await local.locator('.rn-sc-row:has-text("Лампа") ' + changes('select')).uncheck()
  const preview = await send(local, 'changes.preview', changes('preview'))
  assert.deepEqual(preview.result.assetIds, ['goblin'])
  assert.deepEqual(preview.result.items, ['Дозорный'])
  await visible(local, '.rn-sc-export')
  assert.equal(await local.locator(changes('maker')).count(), 0)
  await click(local, '.rn-sc-export summary')
  await local.locator(changes('name')).fill('Дозор у моста')
  await local.locator(changes('priority')).fill('17')
  await local.locator(changes('policy')).selectOption('atomic')
  await fit(local)
  const exported = await download(local, 'changes.export', changes('export'), '.nppack')
  const doc = sentry(exported.bytes, png)
  assert.equal(doc.name, 'Дозор у моста')
  assert.equal(doc.priority, 17)
  assert.equal(doc.conflict_policy, 'atomic')
  await visible(local, '[data-changes-page=exported]')
  await dismiss(local)
  const invite = await host(local)
  const player = await tab(invite.url, small)
  const guest = await enter(player, invite, 'Нина')
  assert.doesNotMatch(JSON.stringify(guest), /Тайный брод|Дозорный|Лампа/)
  const revoked = await offer(local, guest.me, 'pack')
  await visible(player, '.rn-room-badge')
  await room(player)
  await click(player, files('open'))
  await visible(player, files('receive') + '[data-kind=pack]')
  for (const kind of ['project', 'save']) {
    await denied(player, guest.view.sessionId, 'copy.preview', { to: guest.me, kind })
  }
  await send(local, 'copy.revoke', files('revoke'))
  await hidden(player, files('receive'))
  await hidden(player, '.rn-room-badge')
  await denied(player, guest.view.sessionId, 'copy.receive', { id: revoked.id })
  await dismiss(player)
  await click(local, files('back'))
  const grant = await offer(local, guest.me, 'pack')
  assert.notEqual(grant.id, revoked.id)
  const copy = sentry(await receive(player, grant, 'pack', '.nppack'), png)
  assert.notEqual(copy.id, doc.id)
  assert.equal(copy.priority, 0)
  assert.equal(copy.conflict_policy, 'fluid')
  assert.deepEqual(copy.entities, doc.entities)
  await hidden(local, files('revoke'))
  await click(local, '.rn-files-history summary')
  await visible(local, '.rn-files-history strong:text-is("Отправлено")')
  await visible(local, '.rn-files-history strong:text-is("Доступ отозван")')
}

async function trip(p, image) {
  await click(p, runner('tools'))
  await click(p, runner('excursion'))
  await click(p, '[data-trip=adapt]')
  await p.locator('[data-gen-field=fog]').uncheck()
  await click(p, '[data-gen-tab=backgrounds]')
  await click(p, '[data-gen-action=add]')
  const [picker] = await Promise.all([p.waitForEvent('filechooser'), click(p, '[data-gen-action=pick-image]')])
  await picker.setFiles({ name: 'Фон.png', mimeType: 'image/png', buffer: image })
  await p.locator('.gen-backdrop img[alt="Фон.png"]').evaluate(img => img.decode())
  await click(p, '[data-trip=save]')
  await visible(p, '[data-trip=template]')
  await p.locator('.rn-trip-code input').fill('web-room-085')
  const { status, result } = await send(p, 'detour', '[data-trip=launch]')
  assert.ok(result.ok, result.message)
  assert.ok(status.excursion)
  assert.equal(status.extras.changes.away, true)
  assert.equal(status.extras.changes.count, 1)
  await p.locator('.rn-map-background').evaluate(img => img.decode())
  return status
}

async function checkpoint(root, id, phase, project, save) {
  assert.match(id, /^[0-9a-f-]{36}$/)
  const dir = join(root, 'transfers', (phase === 'committed' ? 'out-' : 'in-') + id)
  const marker = JSON.parse(await readFile(join(dir, phase + '.json'), 'utf8'))
  assert.equal(marker.id, id)
  for (const [field, path, data] of [['project', 'project.npprj', project], ['save', 'game.npsave', save]]) {
    assert.equal(hash(await readFile(join(dir, path))), hash(data))
    assert.deepEqual(marker[field], { size: data.length, checksum: hash(data) })
  }
  return marker
}

async function assign(p, member) {
  await p.locator('[data-assign=ira] select').selectOption(member)
  const { status } = await send(p, 'dispatch', '[data-assign=ira] button[type=submit]')
  assert.equal(status.view.assignments.ira, member)
  return status.view
}

async function handover(t) {
  const { app, tab, root, storageRoot, cleanup } = await setup(t)
  const local = await tab(app.ownerURL(), small)
  await crossing(local)
  const image = await readFile(new URL('../web/portraits/bartender.png', import.meta.url))
  const live = await trip(local, image)
  const invite = await host(local)
  const peer = await receiver(root, invite.port, cleanup)
  const next = await tab(peer.url, wide)
  await visible(next, '#np-server')
  const target = await enter(next, invite, 'Борис', true)
  const player = await tab(invite.url, small)
  const guest = await enter(player, invite, 'Нина')
  assert.equal(target.view.sessionId, live.view.sessionId)
  assert.equal(guest.view.sessionId, live.view.sessionId)
  const before = await assign(local, guest.me)
  await visible(player, '.rn-map-background')
  const give = async (kind, suffix) => {
    const grant = kind === 'save' ? await requestSave(local, player, guest) : await offer(local, guest.me, kind)
    await denied(next, target.view.sessionId, 'copy.receive', { id: grant.id })
    const bytes = await receive(player, grant, kind, suffix)
    await hidden(local, files('revoke'))
    await click(local, files('back'))
    return bytes
  }
  const project = await give('project', '.npprj')
  const basis = buildProject(decodeProject(project))
  const save = await give('save', '.npsave')
  const state = decodeSave(save, basis)
  assert.equal(state.excursion.state.revision, before.revision)
  assert.equal(state.sessionChanges.changes[0].kind, 'library')
  assert.ok(!project.includes(image))
  assert.ok(save.includes(image))
  assert.ok(!save.includes(image.toString('base64')))
  assert.equal(hash(Buffer.from(state.generatorLibrary.assets[before.map.background].data, 'base64')), hash(image))
  assert.ok(await local.locator(files('move') + '[data-member="' + guest.me + '"]').isDisabled())
  await click(local, files('move') + '[data-member="' + target.me + '"]')
  const { result: { id } } = await send(local, 'move.offer', files('offer'))
  await visible(next, '.rn-room-badge')
  await room(next)
  await click(next, files('open'))
  await click(next, files('accept'))
  const port = await roomPort(), password = randomUUID()
  await connect(next, 'Борис', password, port)
  assert.ok(!await next.locator(files('consent')).isChecked())
  await next.locator(files('consent')).check()
  await fit(next)
  const { result, status } = await send(next, 'move.receive', files('host'))
  assert.equal(result.ok, true)
  assert.equal(status.connection, 'host')
  assert.equal(status.endpoint.host, '127.0.0.1')
  assert.equal(status.endpoint.port, port)
  assert.equal(status.me, status.gmId)
  assert.equal(status.me, status.hostId)
  assert.notEqual(status.view.sessionId, before.sessionId)
  assert.equal(status.view.revision, before.revision)
  assert.deepEqual(status.view.pending, ['ira'])
  assert.deepEqual(status.view.map, before.map)
  assert.deepEqual(status.extras.changes, live.extras.changes)
  assert.deepEqual(status.excursion, live.excursion)
  await visible(next, '#np-server')
  await visible(local, '.rn-welcome-card')
  await visible(player, '.rn-welcome-card')
  assert.match(await local.locator('.rn-welcome-card').innerText(), /Передача хоста зафиксирована.*нового приглашения/)
  assert.match(await player.locator('.rn-welcome-card').innerText(), /нового приглашения/)
  const out = await checkpoint(storageRoot, id, 'committed', project, save)
  assert.equal(out.buildId, basis.id)
  assert.equal(out.revision, before.revision)
  assert.deepEqual(await checkpoint(peer.cwd, id, 'received', project, save), out)
  await room(next)
  const href = await next.locator(runner('invite')).getAttribute('href')
  assert.equal(href, '/?join=' + port)
  const link = new URL(href, next.url()).href
  assert.notEqual(link, invite.url)
  const rejoined = await tab(link, small)
  const back = await enter(rejoined, { password }, 'Нина')
  assert.notEqual(back.me, guest.me)
  assert.equal(back.view.sessionId, status.view.sessionId)
  assert.deepEqual(back.extras.copies.offers, [])
  assert.ok(!back.view.entities.ira?.controlled)
  const confirmed = await assign(next, back.me)
  assert.equal(confirmed.revision, before.revision + 1)
  await dismiss(next)
  await rejoined.locator('[data-action="Идти"]').first().click()
  await rejoined.locator('.rn-cell.rn-allowed').first().click()
  const moved = await send(rejoined, 'dispatch', runner('confirm'))
  const ira = moved.status.view.entities.ira
  assert.equal(ira.fields.шаги, confirmed.entities.ira.fields.шаги + 1)
  assert.notDeepEqual(ira.position, confirmed.entities.ira.position)
  const final = (await request(next, 'status')).status.view
  assert.equal(final.revision, confirmed.revision + 1)
  assert.deepEqual(final.entities.ira.position, ira.position)
}
