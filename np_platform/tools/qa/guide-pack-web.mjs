// Real NP Runner Web room, including a second launch of the same installation.
// node --preserve-symlinks tools/qa/guide-pack-web.mjs <empty absolute folder> [--dist=<Runner-Web>]
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { lstat, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { arrows } from '../guide/geometry.mjs'

const [out, option, ...extra] = process.argv.slice(2)
assert.ok(out && isAbsolute(out) && !extra.length && (!option || /^--dist=.+/.test(option)),
  'node --preserve-symlinks tools/qa/guide-pack-web.mjs <absolute empty directory> [--dist=<Runner-Web>]')
assert.ok((await lstat(out)).isDirectory() && !(await readdir(out)).length, 'Output must be an empty directory')
const output = await realpath(out)
const dist = option && resolve(option.slice('--dist='.length))
const { serveRunner } = await import(dist ? pathToFileURL(join(dist, 'web/server.js')) : '../../web/server.js')
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const executablePath = process.env.BROWSER_PATH
assert.match(executablePath ?? '', /[\\/]msedge\.exe$/i, 'Set BROWSER_PATH to the Edge executable')
const chapters = JSON.parse(await readFile(new URL('../guide/packs-web.json', import.meta.url), 'utf8'))
const steps = chapters.flatMap(c => {
  assert.equal(c.source, 'web')
  assert.ok(c.section && c.role)
  return c.steps
})
assert.equal(new Set(steps.map(([id]) => id)).size, steps.length)
const viewport = { width: 1366, height: 768 }
const images = [], errors = []
const runner = key => '[data-runner="' + key + '"]'
const files = key => '[data-room-files="' + key + '"]'
const packs = key => '[data-packs="' + key + '"]'
const field = key => '.rn-overlay form.rn-form input[name="' + key + '"]'
const room = runner('room'), copies = files('open'), invite = runner('invite')
const name = field('name'), port = field('port'), password = field('password')
const click = (p, selector) => p.locator(selector).click()
const visible = (p, selector) => p.locator(selector).waitFor()
const hidden = (p, selector) => p.locator(selector).waitFor({ state: 'hidden' })
const hash = data => createHash('sha256').update(data).digest('hex')
const secrets = [randomBytes(12).toString('hex'), randomBytes(12).toString('hex')]

async function freePort() {
  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const number = probe.address().port
  await new Promise(done => probe.close(done))
  return number
}

async function shot(p, suffix, ...targets) {
  const id = 'pw-' + suffix
  const [expected, title, actions, ...fields] = steps[images.length]
  assert.equal(expected, id)
  assert.ok(/^pw-[a-z0-9-]+$/.test(id) && title && actions.length && actions.every(Boolean) &&
    fields.length === 3 && fields.every(Boolean), id)
  assert.equal(targets.length, actions.length, id)
  console.log(id)
  await p.bringToFront()
  await hidden(p, '.rn-toast')
  await p.mouse.move(8, 8)
  for (const selector of targets) await p.locator(selector).scrollIntoViewIfNeeded()
  const text = await p.evaluate(async () => {
    await document.fonts.ready
    await Promise.all([...document.images].filter(el => el.src && el.getClientRects().length).map(el => el.decode()))
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))
    return document.body.innerText + '\n' + [...document.querySelectorAll('input:not([type=password]),textarea')]
      .filter(el => el.getClientRects().length).map(el => el.value).join('\n')
  })
  assert.ok(!/(?:file:\/+|\b[a-z]:[\\/]|#owner=|\/Users\/|\/home\/)/i.test(text) &&
    !secrets.some(secret => text.includes(secret)), 'Private text on ' + id)
  const rects = []
  for (const selector of targets) {
    const target = p.locator(selector)
    const r = await target.boundingBox()
    assert.ok(r && r.x >= 0 && r.y >= 0 && r.width > 0 && r.height > 0 &&
      r.x + r.width <= viewport.width && r.y + r.height <= viewport.height, id + ' ' + selector + ' ' + JSON.stringify(r))
    assert.ok(await target.evaluate(node => {
      const { x, y, width, height } = node.getBoundingClientRect()
      return node.contains(document.elementFromPoint(x + width / 2, y + height / 2))
    }), 'Covered control on ' + id + ' ' + selector)
    rects.push(r)
  }
  arrows(viewport.width, viewport.height, rects.map(r => [r.x, r.y, r.width, r.height]))
  const png = await p.screenshot({ animations: 'disabled', type: 'png' })
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [viewport.width, viewport.height])
  images.push({ id, png, rects })
}

async function response(p, op, selector) {
  const exchange = op.includes('.')
  const [r] = await Promise.all([
    p.waitForResponse(item => new URL(item.url()).pathname === '/api/' + (exchange ? 'exchange' : op) &&
      (!exchange || item.request().postDataJSON().op === op)),
    click(p, selector),
  ])
  assert.equal(r.status(), 200, op + ' HTTP ' + r.status())
  return r
}

async function send(p, op, selector) {
  const reply = await (await response(p, op, selector)).json()
  if (op === 'dispatch') assert.ok(reply.result?.ok, reply.result?.message)
  return reply
}

async function ownerTab(browser, server) {
  const p = await browser.newPage({ viewport, locale: 'ru-RU', acceptDownloads: true })
  p.context().setDefaultTimeout(15000)
  p.context().on('page', watch)
  watch(p)
  await p.goto(server.ownerURL())
  await visible(p, 'body[data-ready=true]')
  await visible(p, '#np-server')
  return p
}

function watch(p) {
  p.on('pageerror', e => errors.push(e.message))
  p.on('response', r => {
    const url = new URL(r.url())
    if (r.status() >= 400 && r.status() !== 410) errors.push(url.pathname + ' ' + r.status())
  })
}

async function invited(p, number) {
  assert.equal(await p.locator(invite).getAttribute('href'), '/?join=' + number)
  const [tab] = await Promise.all([p.context().waitForEvent('page'), click(p, invite)])
  await visible(tab, runner('join'))
  assert.equal(new URL(tab.url()).search, '?join=' + number)
  return tab
}

async function fill(p, who, secret, number) {
  await p.locator(name).fill(who)
  if (number) await p.locator(port).fill(String(number))
  assert.equal(await p.locator(password).getAttribute('type'), 'password')
  await p.locator(password).fill(secret)
}

async function enter(p) {
  const { status } = await send(p, 'join', runner('join'))
  assert.equal(status.view.role, 'player')
  assert.equal(status.connection, 'client')
  await visible(p, '#session-state:text-is("Игрок")')
  await hidden(p, '.rn-dialog')
  return status.me
}

async function assign(p, member, suffix) {
  const select = '[data-assign=ira] select', button = '[data-assign=ira] button[type=submit]'
  await p.locator(select).selectOption(member)
  await shot(p, suffix, select, button)
  const { status } = await send(p, 'dispatch', button)
  assert.equal(status.view.assignments.ira, member)
  return status.view
}

async function openGame(p, sample) {
  const [chooser] = await Promise.all([p.waitForEvent('filechooser'), click(p, '[data-operation=local]')])
  await chooser.setFiles(sample)
  // Start at the table from the local exercise, with no pending pack choice.
  await click(p, packs('resolve'))
  await p.locator('[data-pack-id="light-lens"] ' + packs('priority')).fill('20')
  const preview = await send(p, 'packs.preview', packs('preview'))
  assert.equal(preview.result.warnings, 0)
  const { status } = await send(p, 'packs.confirm', packs('confirm'))
  assert.equal(status.view.entities.ira.fields.ценаНастройки, 1)
  await hidden(p, '.rn-dialog')
}

async function roles(owner, number) {
  await shot(owner, 'room', room)
  await click(owner, room)
  await fill(owner, 'Мария', secrets[0], number)
  await shot(owner, 'create', name, port, password, runner('host'))
  const { status } = await send(owner, 'host', runner('host'))
  assert.equal(status.endpoint.host, '127.0.0.1')
  assert.equal(status.endpoint.port, number)
  await shot(owner, 'invite', '.rn-address', invite)
  const gm = await invited(owner, number)
  await fill(gm, 'Нина', secrets[0])
  await shot(gm, 'join', name, password, runner('join'))
  const nina = await enter(gm)
  const delegate = '[data-delegate="' + nina + '"]'
  await shot(owner, 'role', delegate)
  await click(owner, delegate)
  await shot(owner, 'confirm', runner('confirmDelegate'))
  const change = await send(owner, 'dispatch', runner('confirmDelegate'))
  assert.equal(change.status.hostId, change.status.me)
  assert.equal(change.status.gmId, nina)
  await visible(owner, '#session-state:text-is("Владелец · игрок")')
  await visible(gm, '#session-state:text-is("Ведущий · в гостях")')
  await click(gm, room)
  const before = await assign(gm, change.status.hostId, 'assign')
  await gm.keyboard.press('Escape')
  await hidden(gm, '.rn-dialog')
  return { gm, nina, before }
}

async function share(owner, gm, nina, sample) {
  const give = files('give') + '[data-member="' + nina + '"]'
  const project = files('choose') + '[data-kind=project]'
  const grant = files('grant'), repeat = files('persistent')
  // Mark the whole label so the arrow cannot cover the consent text.
  const allow = 'label:has(> ' + repeat + ')'
  await click(owner, room)
  await shot(owner, 'give', give)
  await click(owner, give)
  await shot(owner, 'file', project)
  const preview = await send(owner, 'copy.preview', project)
  assert.equal(preview.result.to, nina)
  assert.equal(preview.result.kind, 'project')
  assert.ok(!await owner.locator(repeat).isChecked())
  await shot(owner, 'once', '.rn-files-warning', allow, grant)
  const once = await send(owner, 'copy.grant', grant)
  await visible(gm, '.rn-room-badge')
  await shot(gm, 'notice', room)
  await click(gm, room)
  await shot(gm, 'copies', copies)
  const receive = files('receive') + '[data-kind=project]'
  await click(gm, copies)
  assert.equal(await gm.locator(receive).getAttribute('data-id'), once.result.id)
  await shot(gm, 'download', '.rn-files-info', receive)
  const [file, received] = await Promise.all([
    gm.waitForEvent('download'), response(gm, 'copy.receive', receive),
  ])
  assert.match(file.suggestedFilename(), /\.npprj$/i)
  assert.ok(file.url().startsWith('blob:'))
  const stream = await file.createReadStream()
  const pieces = []
  for await (const part of stream) pieces.push(part)
  const digest = hash(Buffer.concat(pieces))
  assert.equal(digest, received.headers()['x-np-sha256'])
  assert.equal(digest, hash(await readFile(sample)))
  await hidden(gm, receive)
  await hidden(owner, files('revoke'))
  assert.match(await owner.locator('.rn-files-history summary').innerText(), /История выдач/)
  await click(owner, files('back'))
  await click(owner, give)
  await send(owner, 'copy.preview', files('choose') + '[data-kind=save]')
  await owner.locator(repeat).check()
  await shot(owner, 'access', allow, grant)
  const access = await send(owner, 'copy.grant', grant)
  const save = files('receive') + '[data-kind=save]'
  assert.equal(await gm.locator(save).getAttribute('data-id'), access.result.id)
  const history = '.rn-files-history summary'
  await click(owner, history)
  const sent = '.rn-files-history strong:text-is("Отправлено")'
  await visible(owner, sent)
  await shot(owner, 'revoke', sent, files('revoke'))
  await send(owner, 'copy.revoke', files('revoke'))
  await hidden(gm, save)
  await visible(owner, '.rn-files-history strong:text-is("Доступ отозван")')
  await click(owner, files('back'))
}

async function transfer(browser, server, owner, gm, number, before) {
  const next = await ownerTab(browser, server)
  const joinRoom = '[data-operation=join]'
  await shot(next, 'owner', '#np-server', joinRoom)
  await click(next, joinRoom)
  await fill(next, 'Борис', secrets[0], number)
  await shot(next, 'connect', name, port, password, runner('join'))
  const boris = await enter(next)
  const move = files('move') + '[data-member="' + boris + '"]'
  await visible(owner, move + ':enabled')
  await shot(owner, 'transfer', move)
  await click(owner, move)
  await shot(owner, 'offer', '.rn-files-warning', files('offer'))
  await send(owner, 'move.offer', files('offer'))
  await visible(next, '.rn-room-badge')
  await click(next, room)
  await click(next, copies)
  await shot(next, 'accept', files('accept'))
  await click(next, files('accept'))
  const fresh = await freePort()
  await fill(next, 'Борис', secrets[1], fresh)
  const consent = files('consent'), host = files('host')
  assert.ok(!await next.locator(consent).isChecked())
  await next.locator(consent).check()
  await shot(next, 'consent', name, port, password, 'label:has(> ' + consent + ')', host)
  const { result, status } = await send(next, 'move.receive', host)
  assert.ok(result.ok)
  assert.equal(status.connection, 'host')
  assert.equal(status.me, status.gmId)
  assert.equal(status.me, status.hostId)
  assert.equal(status.endpoint.host, '127.0.0.1')
  assert.equal(status.endpoint.port, fresh)
  assert.notEqual(status.view.sessionId, before.sessionId)
  assert.equal(status.view.revision, before.revision)
  assert.equal(status.view.entities.ira.fields.ценаНастройки, 1)
  assert.deepEqual(status.view.pending, ['ira'])
  await visible(owner, '.rn-welcome-card')
  await visible(gm, '.rn-welcome-card')
  await visible(next, '#np-server')
  await click(next, room)
  await shot(next, 'reinvite', '.rn-address', invite)
  const player = await invited(next, fresh)
  await fill(player, 'Мария', secrets[1])
  const maria = await enter(player)
  const assigned = await assign(next, maria, 'restore')
  assert.equal(assigned.revision, before.revision + 1)
  await player.locator('[data-action="Шаг"]').first().click()
  await click(player, '[data-cell="1,1"]')
  const moved = await send(player, 'dispatch', runner('confirm'))
  assert.deepEqual(moved.status.view.entities.ira.position, { x: 1, y: 1 })
}

const parent = await realpath(tmpdir())
const temp = await mkdtemp(join(parent, 'np-guide-web-'))
let browser, server
try {
  if (!dist) await (await import('../pack-examples.js')).packExamples(temp)
  const sample = join(dist ? join(dist, 'packs') : temp, 'lighthouse-packs.npprj')
  server = await serveRunner({ port: 0, storageRoot: temp })
  assert.equal(new URL(server.url).hostname, '127.0.0.1')
  browser = await chromium.launch({ executablePath, headless: true, chromiumSandbox: true })
  const owner = await ownerTab(browser, server)
  await openGame(owner, sample)
  const number = await freePort()
  const { gm, nina, before } = await roles(owner, number)
  await share(owner, gm, nina, sample)
  await transfer(browser, server, owner, gm, number, before)
  assert.deepEqual(errors, [])
  assert.equal(images.length, steps.length)
} finally {
  try {
    await browser?.close()
  } finally {
    try { await server?.close() } finally {
      assert.equal(dirname(temp), parent)
      assert.match(basename(temp), /^np-guide-web-/)
      assert.equal(await realpath(temp), temp)
      await rm(temp, { recursive: true, maxRetries: 4 })
    }
  }
}

for (const { id, png, rects } of images) {
  const path = join(output, id)
  await writeFile(path + '.png', png, { flag: 'wx' })
  await writeFile(path + '.json', JSON.stringify(rects), { flag: 'wx' })
}
console.log(images.length, 'steps,', images.reduce((sum, item) => sum + item.rects.length, 0), 'controls')
