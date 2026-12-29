// Three isolated browser views of a real Runner room on loopback. Only the
// desktop bridge is substituted. No server, profile or campaign files to set up.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createSession } from '../../engine/index.js'
import { createRunnerService } from '../index.js'
import { gameBuild } from './fixture.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const origin = 'https://leadership.invalid'
const errors = [], commands = [], tables = []
const html = '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/packages/runner/style.css">' +
  '<style>html,body,main{height:100%;margin:0}</style><main></main>'
async function files(route) {
  const { pathname, origin: from } = new URL(route.request().url())
  if (from !== origin) return route.abort()
  if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: html })
  if (!/^\/packages\/(?:[\w-]+\/)+[\w-]+\.(?:js|css)$/.test(pathname)) return route.abort()
  const body = await readFile(new URL('../../..' + pathname, import.meta.url))
  return route.fulfill({ contentType: pathname.endsWith('.js') ? 'text/javascript' : 'text/css', body })
}

async function seat(language, width = 1024) {
  const page = await browser.newPage({ viewport: { width, height: 680 }, serviceWorkers: 'block' })
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(7500)
  await page.route('**/*', files)
  await page.goto(origin)
  let changes = Promise.resolve()
  const table = createRunnerService({ onChange: status => {
    changes = changes.then(() => page.evaluate(next => window.update(next), status))
      .catch(error => errors.push(error.message))
  } })
  tables.push(table)
  await page.exposeFunction('readStatus', () => table.status())
  await page.exposeFunction('issue', async command => {
    commands.push(command)
    const result = await table.dispatch(command)
    await changes
    return result
  })
  await page.exposeFunction('message', data => table.sendChat(data))
  await page.exposeFunction('leaveRoom', () => table.leave())
  await page.evaluate(async lang => {
    const { setLanguage } = await import('/packages/runner/locale.js')
    setLanguage(lang)
    const { mountRunner } = await import('/packages/runner/view.js')
    const runner = mountRunner(document.querySelector('main'), {
      status: window.readStatus, dispatch: window.issue, sendChat: window.message, leave: window.leaveRoom,
      web: {}, editionInfo() {}, generators() {},
    })
    window.update = status => { window.seat = status; runner.update(status) }
    window.update(await window.readStatus())
  }, language)
  const tool = id => page.locator('[data-runner="' + id + '"]').first()
  const pass = player => page.locator('[data-delegate="' + player + '"]')
  const escape = () => page.keyboard.press('Escape')
  const role = gm => page.waitForFunction(id => window.seat.gmId === id &&
    window.seat.view.role === (window.seat.me === id ? 'gm' : 'player'), gm)
  const room = async () => {
    await tool('room').click()
    await page.locator('.rn-room').waitFor()
    assert.ok(await page.locator('.rn-room .rn-dialog-body').evaluate(e => e.scrollWidth <= e.clientWidth + 1))
  }
  return { page, tool, room, pass, table, escape, role }
}

const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true,
  args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions'] })
try {
  const host = await seat('ru'), a = await seat('en'), b = await seat('ru', 360)
  const h = host.page, p = a.page
  const build = gameBuild(), password = randomUUID()
  host.table.open(createSession(build, { seed: 1 }), build)
  const { endpoint } = await host.table.host({ host: '127.0.0.1', port: 0, name: 'Портовый мастер', password })
  const name = 'Аня {name} $& <i>'
  const { me: an } = await a.table.join({ ...endpoint, name, password })
  const joinLev = async () => (await b.table.join({ ...endpoint, name: 'Лев', password })).me
  let lev = await joinLev()
  const roles = id => Promise.all([host.role(id), a.role(id), b.role(id)])
  await roles(host.table.status().me)

  // Legacy guests cannot lead. A roster update must also refresh an open room.
  await host.room()
  await host.pass(lev).waitFor()
  await h.evaluate(async id => {
    const current = await window.readStatus()
    delete current.members.find(m => m.id === id).canLead
    window.update(current)
  }, lev)
  assert.equal(await host.pass(lev).count(), 0)
  await h.evaluate(async () => window.update(await window.readStatus()))
  await host.pass(lev).waitFor()
  await b.room()
  assert.equal(await b.page.locator('[data-delegate], [data-assign], [data-runner=pool]').count(), 0)
  await b.escape()

  await host.pass(an).click()
  const confirm = host.tool('confirmDelegate'), cancel = host.tool('cancelDelegate')
  const warning = await h.locator('.rn-confirm').innerText()
  assert.ok(warning.includes(name) && warning.includes('секреты') && warning.includes('Доступ к файлам'))
  assert.ok(await cancel.evaluate(e => e === document.activeElement))
  await cancel.press('Enter')
  assert.ok(await host.pass(an).evaluate(e => e === document.activeElement))
  await host.pass(an).click()
  assert.ok((await host.table.dispatch({ kind: 'time', amount: 1 })).ok)
  await h.locator('.rn-confirm [role=alert]').waitFor()
  assert.ok(await confirm.isDisabled())
  await cancel.click()
  // Leaving and rejoining with the same name must not transfer an earlier choice.
  await host.pass(lev).click()
  b.table.leave()
  await h.locator('.rn-confirm [role=alert]').waitFor()
  const previous = lev
  lev = await joinLev()
  assert.notEqual(lev, previous)
  await h.waitForFunction(id => window.seat.members.some(m => m.id === id), lev)
  assert.ok(await confirm.isDisabled())
  await cancel.click()
  assert.equal(await host.pass(previous).count(), 0)
  assert.ok(await host.pass(lev).isVisible())
  assert.equal(commands.length, 0)
  const { view: before, hostId: original } = host.table.status()
  await host.pass(an).click()
  await confirm.evaluate(button => { button.click(); button.click() })
  await roles(an)
  assert.equal(commands.length, 1)
  assert.deepEqual(commands[0], { kind: 'delegate', player: an, sessionId: before.sessionId,
    revision: before.revision, requestId: commands[0].requestId })
  assert.ok(commands[0].requestId)
  const owner = host.table.status().hostId
  assert.notEqual(owner, original)
  assert.equal(host.table.status().view.entities.тайник, undefined)
  assert.equal(a.table.status().view.entities.ира.fields.секрет, 1743)
  assert.equal(a.table.status().view.revision, before.revision)

  await host.room()
  assert.equal(await host.pass(owner).innerText(), 'Вернуть роль ведущего')
  assert.equal(await h.locator('[data-assign], [data-runner=pool]').count(), 0)
  assert.equal(await h.locator('[data-delegate]').count(), 1)
  assert.ok(await host.tool('invite').isVisible())
  await a.room()
  assert.equal(await a.tool('invite').count(), 0)
  assert.equal(await a.pass(owner).innerText(), 'Pass role')
  assert.deepEqual(await p.locator('[data-assign=ира] option').evaluateAll(opts => opts.map(o => o.value)), ['', owner, lev])
  await a.tool('pool').click()
  await p.locator('[data-pool=ира]').check()
  await a.tool('savePool').click()
  await h.locator('[data-request=ира]').click()
  await p.locator('[data-decline=ира]').click()
  await h.locator('[data-request=ира]').click()
  await p.locator('[data-grant=ира]').click()
  await h.waitForFunction(() => window.seat.view.entities.ира.controlled)
  assert.equal(await p.locator('[data-assign=ира] select').inputValue(), owner)
  await a.escape()
  await host.escape()

  await a.tool('tools').click()
  assert.equal(await p.locator('[data-runner=editions], [data-runner=excursion]').count(), 0)
  await a.escape()
  await a.tool('help').click()
  const help = await p.locator('.rn-help').innerText()
  assert.ok(help.includes('/w ') && !help.includes('Ctrl + S') && !help.includes('.npgen'))
  await a.escape()
  await a.tool('clock').click()
  await p.locator('[data-clock=advance]').click()
  await h.waitForFunction(() => window.seat.view.time === 2)
  await a.tool('dice').click()
  await a.tool('referee').click()
  await p.locator('[name=actor]').selectOption('ира')
  await p.locator('[name=field]').selectOption('секрет')
  await p.locator('[name=limit]').fill('2')
  await a.tool('checkRoll').click()
  await a.tool('checkResult').waitFor()
  assert.equal(a.table.status().chat.length, 0)
  await a.escape()
  await a.tool('chat').click()
  await p.locator('.rn-chat input').fill('/w "Портовый мастер" Пора домой')
  await a.tool('send').click()
  await h.waitForFunction(() => window.seat.chat.at(-1)?.text === 'Пора домой')
  assert.equal(b.table.status().chat.length, 0)
  await a.tool('chat').click()

  // The host and the GM can open confirmations at the same revision.
  await host.room()
  await host.pass(owner).click()
  await h.evaluate(() => { window.oldButton = document.querySelector('[data-runner=confirmDelegate]') })
  await a.room()
  await a.pass(lev).click()
  assert.match(await p.locator('.rn-confirm').innerText(), /GM secrets.*\n.*access the files/s)
  await a.tool('confirmDelegate').click()
  await roles(lev)
  await h.evaluate(() => window.oldButton.click())
  assert.equal(commands.filter(cmd => cmd.kind === 'delegate').length, 2)
  assert.equal(await h.locator('.rn-confirm').count(), 0)
  assert.equal(await a.tool('clock').count(), 0)
  assert.equal(host.table.status().chat.length, 0)
  await b.room()
  assert.equal(await b.page.locator('[data-assign=ира] select').inputValue(), owner)
  await b.pass(owner).click()
  await b.tool('cancelDelegate').click()
  await b.escape()
  await b.tool('clock').click()
  await b.page.locator('[data-clock=start]').click()
  await b.page.locator('.np-clock-running').waitFor()
  await host.room()
  await host.pass(owner).click()
  await confirm.click()
  await roles(owner)
  assert.equal(await b.page.locator('.np-clock-running, [data-runner=clock]').count(), 0)
  assert.deepEqual(commands.filter(cmd => cmd.kind === 'delegate').map(cmd => cmd.player), [an, lev, owner])
  await host.room()
  assert.equal(await h.locator('[data-assign=ира] select').inputValue(), '')
  assert.deepEqual(await h.locator('[data-assign=ира] option').evaluateAll(opts => opts.map(o => o.value)), ['', an, lev])
  await host.pass(an).click()
  await confirm.click()
  await roles(an)
  await host.room()
  await h.getByRole('button', { name: 'Закрыть комнату', exact: true }).click()
  await h.locator('.rn-confirm .rn-primary').click()
  await h.waitForFunction(() => window.seat.connection === 'local' && window.seat.view.role === 'gm')
  await host.room()
  assert.equal(await h.locator('[data-delegate]').count(), 0)
  assert.deepEqual(errors, [])
} finally {
  for (const table of tables.reverse()) table.close()
  await browser.close()
}
console.log('Runner · передача, смена, возврат, устаревшие подтверждения, назначения, часы, жребий и /w · OK')
