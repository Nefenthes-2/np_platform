// Optional integration test. Playwright is a developer tool, never a runtime dependency.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { gameController } from '../desktop/game.js'
import { example } from '../desktop/examples.js'
import { library } from '../desktop/catalog.js'
import { readProject, exportProject } from '../packages/project/index.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const { serveRunner } = await import(process.env.NP_WEB_DIR
  ? pathToFileURL(resolve(process.env.NP_WEB_DIR, 'web/server.js')).href
  : '../web/server.js')
const service = await serveRunner()
const output = process.env.NP_SCREENSHOTS
const tmp = await mkdtemp(join(tmpdir(), 'np-browser-check-'))
const errors = []
const desktop = gameController()
let browser, host, guest

async function freePort() {
  const temp = createServer().listen(0, '127.0.0.1')
  await once(temp, 'listening')
  const { port } = temp.address()
  const closed = once(temp, 'close')
  temp.close()
  await closed
  return String(port)
}

async function shot(page, name) {
  if (!output || !page || page.isClosed()) return
  await mkdir(output, { recursive: true })
  await page.screenshot({ path: join(output, name + '.png') })
}

function track(page) {
  page.setDefaultTimeout(10000)
  page.on('pageerror', error => errors.push(error.message))
  page.on('response', r => {
    if (r.status() >= 400) errors.push(r.status() + ' ' + r.url())
  })
}

const visible = (p, s) => p.locator(s).first().waitFor({ state: 'visible' })
const click = (p, s) => p.locator(s).first().click()
const menu = (p, name) => click(p, '[data-runner="' + name + '"]')
const resultOf = (p, name) => p.waitForResponse(r => r.url() === service.url + 'api/' + name)
async function value(p, s, text) {
  await p.waitForFunction(([selector, needle]) =>
    document.querySelector(selector)?.innerText.includes(needle), [s, text])
}

async function play(p, name, target) {
  await click(p, '[data-action="' + name + '"]')
  if (target) await click(p, target)
  const response = resultOf(p, 'dispatch')
  await menu(p, 'confirm')
  const data = await (await response).json()
  assert.equal(data.result?.ok, true, data.error || data.result?.message)
  return data.status.view
}
async function load(p, action, file, method, confirm = false) {
  const chosen = p.waitForEvent('filechooser')
  const reply = resultOf(p, method)
  await menu(p, action)
  await (await chosen).setFiles(file)
  if (confirm) await click(p, '#replace [value="agree"]')
  const response = await reply
  assert.equal(response.status(), 200)
  await response.finished()
}
async function playStory(name, confirm) {
  await click(host, '[data-tab=library]')
  await click(host, '[data-story="' + name + '"]')
  const response = resultOf(host, 'example')
  await click(host, '[data-operation="play"]')
  if (confirm) await click(host, '#replace [value="agree"]')
  assert.equal((await response).status(), 200)
  await visible(host, '[data-runner=save]')
  await visible(host, '[data-runner=room]')
}

async function scenarios() {
  const viewport = { width: 1366, height: 768 }
  browser = await chromium.launch({ headless: true,
    ...(process.env.BROWSER_PATH ? { executablePath: process.env.BROWSER_PATH } : {}) })
  const ctx = await browser.newContext({ viewport, acceptDownloads: true })
  ctx.on('page', track)
  host = await ctx.newPage()
  await host.goto(service.url)
  await visible(host, 'body[data-ready=true]')
  assert.equal(await host.locator('[data-tab=maker]').count(), 0)
  assert.deepEqual(await host.locator('[data-story]').evaluateAll(items=>items.map(i=>i.dataset.story)),
    library.map(item=>item.key))
  for (const story of library) {
    await click(host,'[data-story="' + story.key + '"]')
    await value(host, '#story-title', story.title)
    await host.locator('#scene-art').evaluate(image=>image.decode())
    await click(host, '[data-operation=guide]')
    await visible(host, '#guide[open] ol li')
    assert.equal(await host.locator('#guide-title').textContent(), story.title)
    const instructions = await host.locator('#guide ol li').allTextContents()
    assert.ok(instructions.length > 1 && instructions.every(s => s.trim()), story.key)
    if (story.key === 'relay') {
      assert.match(instructions.join(' '), /Передать ход · Лев/)
      assert.match(instructions.join(' '), /Завершить ход команды/)
    }
    if (story.key === 'expedition') assert.match(instructions[0], /Aa/)
    await click(host, '#guide button')
    await host.locator('#guide').waitFor({ state: 'hidden' })
  }
  await click(host, '[data-story="lighthouse"]')
  await shot(host, 'web-library')
  await click(host, '[data-operation=guide]')
  await value(host, '#guide', 'Передайте')
  await click(host, '#guide button')
  await playStory('lighthouse', false)
  await visible(host, '[data-action="Шаг"]')
  await shot(host, 'web-runner')
  console.log('Library and game table OK')

  const port = await freePort()
  const password = 'example-local-room'
  await menu(host, 'room')
  await host.locator('.rn-overlay input[name="port"]').fill(port)
  await host.locator('.rn-overlay input[name="password"]').fill(password)
  await menu(host, 'host')
  await visible(host, '[data-runner=invite]')
  const link = host.locator('[data-runner=invite]')
  assert.equal(await link.getAttribute('href'), '/?join=' + port)
  const other = ctx.waitForEvent('page', { timeout: 10000 })
  await link.click()
  guest = await other
  await guest.setViewportSize({ width: 1024, height: 600 })
  await visible(guest, '[data-runner=join]')
  assert.equal(await guest.locator('.rn-overlay input').count(), 2)
  await guest.locator('.rn-overlay input[name="name"]').fill('Кира')
  await guest.locator('.rn-overlay input[name="password"]').fill(password)
  const joined = resultOf(guest, 'join')
  await menu(guest, 'join')
  const player = await (await joined).json()
  assert.equal(player.status?.view.role, 'player')
  assert.doesNotMatch(JSON.stringify(player), /запасная линза|записка|receipts|seed|example-local-room/)
  await value(host, '.rn-lobby', 'Кира')
  const assign = host.locator('.rn-lobby form').first()
  await assign.locator('select').selectOption({ label: 'Кира' })
  await assign.getByRole('button', { name: 'Назначить', exact: true }).click()
  await value(host, '.rn-lobby', 'управляет Кира')
  await shot(host, 'web-room')
  await host.keyboard.press('Escape')
  await visible(guest, '[data-action="Шаг"]')
  assert.equal(await guest.locator('[data-runner=save]').count(), 0)
  const firstStep = await play(guest, 'Шаг', '[data-cell="1,1"]')
  assert.equal(firstStep.entities.ira.fields.силы, 2)
  await value(host, '[data-actor=ira]', '2 / 4')
  await shot(guest, 'web-player')
  console.log('Invitation, assignment, private view and first player move OK')
  const resumed = resultOf(guest, 'start')
  await guest.reload()
  const again = await (await resumed).json()
  assert.equal(again.status.me, player.status.me)
  assert.equal(again.status.view.revision, firstStep.revision)
  assert.equal(again.status.view.entities.ira.fields.силы, 2)
  await host.reload()
  await value(host, '#session-state', 'Ведущий')
  await menu(guest, 'chat')
  await guest.locator('.rn-chat input').fill('Слышу вас')
  await menu(guest, 'send')
  await menu(host, 'chat')
  await value(host, '.rn-chat-list', 'Слышу вас')
  await menu(host, 'chat')
  await menu(guest, 'chat')
  await play(guest, 'Шаг', '[data-cell="2,1"]')
  await play(guest, 'Передать', '[data-target="lev"]')
  await menu(guest, 'endTurn')
  await value(host, '.rn-toolbar', 'Лев')
  const after = await play(host, 'Настроить', '[data-target="panel"]')
  assert.equal(after.entities.panel.fields.готовность, 1)
  assert.equal(after.entities.lev.fields.силы, 2)
  const saving = host.waitForEvent('download')
  await menu(host, 'save')
  const download = await saving
  assert.match(download.suggestedFilename(), /\.npsave$/)
  const file = join(tmp, 'Лев.npsave')
  await download.saveAs(file)
  console.log('Reload of both tabs, chat, key transfer, change of turn and download OK')
  await menu(host, 'room')
  await host.getByRole('button', { name: 'Закрыть комнату', exact: true }).click()
  await host.getByRole('button', { name: 'Подтвердить', exact: true }).click()
  await value(host, '#session-state', 'За столом')
  await value(guest, '#session-state', 'Этот компьютер')
  assert.equal(await guest.locator('[data-action]').count(), 0)
  await guest.close()

  let projectFile
  if (process.env.NP_CAMPAIGNS) projectFile = join(process.env.NP_CAMPAIGNS, 'lighthouse.npprj')
  else {
    projectFile = join(tmp, 'Маяк.npprj')
    const project = await example('lighthouse', async name => ({
      name, mime: 'image/png', data: (await readFile(new URL('../web/portraits/' + name, import.meta.url))).toString('base64'),
    }))
    await exportProject(projectFile, project)
  }
  desktop.play(await readProject(projectFile))
  const restored = await desktop.load(file)
  assert.equal(restored.view.entities.lev.fields.силы, 2)
  const copy = join(tmp, 'Из настольной NP.npsave')
  await desktop.save(copy)
  await load(host, 'open', projectFile, 'npprj', true)
  await value(host, '[data-actor=ira]', '4 / 4')
  await load(host, 'load', copy, 'restore')
  await value(host, '.rn-toolbar', 'Лев')
  await value(host, '[data-actor=lev]', '2 / 4')
  const end = await play(host, 'Настроить', '[data-target="panel"]')
  assert.equal(end.entities.panel.fields.свет, true)
  await shot(host, 'web-light')
  console.log('Desktop game controller, portable campaign and Lighthouse finale OK')

  await playStory('barfight', true)
  await play(host, 'Move.Walk', '[data-cell="2,2"]')
  await play(host, 'Move.Walk', '[data-cell="2,3"]')
  const punch = await play(host, 'Attack.Punch', '[data-target="goblin"]')
  assert.equal(punch.entities.human.fields.AP, 0)
  await shot(host, 'web-barfight')
  await playStory('workshop', true)
  const workshop = await play(host, 'Работа.Показать')
  assert.equal(workshop.entities.а.fields.энергия, 2)
  assert.equal(await host.locator('[data-cell]').count(), 0)
  await shot(host, 'web-workshop')
  assert.deepEqual(errors, [])
  console.log('Barfight, Workshop and console OK')
}

try { await scenarios() }
catch (error) {
  for (const [page, name] of [[host, 'host'], [guest, 'guest']]) {
    if (!page || page.isClosed()) continue
    await shot(page, 'error-' + name)
    console.error(name, (await page.locator('body').innerText()).slice(-800))
  }
  console.error(errors)
  throw error
} finally {
  await browser?.close()
  desktop.close()
  await service.close()
  await rm(tmp, { recursive: true, force: true })
}
