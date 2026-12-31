// Run on an isolated local table. Set NP_SCREENSHOTS to keep the optional captures.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { modifierProject } from '../../engine/qa/modifiers.js'
import { encodeProject } from '../../project/index.js'
import { serveRunner } from '../../../web/server.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const shots = process.env.NP_SCREENSHOTS
if (shots) await mkdir(shots, { recursive: true })
const server = await serveRunner({ port: 0, desktopPort: -1 })
let browser
const errors = []

async function run(lang, viewport, grid) {
  const page = await browser.newPage({ viewport, locale: lang, serviceWorkers: 'block' })
  const en = lang === 'en'
  const packets = [], chat = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => {
    if (request.url().endsWith('/api/dispatch')) packets.push(request.postDataJSON())
    if (request.url().endsWith('/api/sendChat')) chat.push(request.postDataJSON())
  })
  page.on('response', r => { if (r.status() >= 400) errors.push([new URL(r.url()).pathname, r.status()]) })
  page.setDefaultTimeout(10000)
  await page.route(url => url.origin !== new URL(server.url).origin, route => route.abort())
  await page.addInitScript(lang => localStorage.setItem('np.runner.language.v1', lang), lang)
  const tool = id => page.locator('[data-runner="' + id + '"]').first()
  const by = id => page.locator('[data-modifier="' + id + '"]').first()
  const control = name => page.locator('.rn-gm-check [name="' + name + '"]')
  const response = method => page.waitForResponse(r => r.url() === server.url + 'api/' + method).then(r => r.json())
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const dialog = page.locator('.rn-dialog:visible')
  async function shot(key) {
    await settle()
    for (const body of await page.locator('.rn-dialog-body:visible').all())
      assert.ok(await body.evaluate(e => e.scrollWidth <= e.clientWidth + 1), key + ' horizontal overflow')
    if (shots) await page.screenshot({ path: join(shots, lang + '-' + key + '.png') })
  }
  async function send(input) {
    const [answer] = await Promise.all([response('dispatch'), input()])
    assert.equal(answer.result?.ok, true, answer.error || answer.result?.message)
    await settle()
    return answer.status.view
  }
  try {
    await page.goto(server.url)
    await page.locator('body[data-ready=true]').waitFor()
    const [choose] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[data-operation=local]').press('Enter')])
    const ready = response('npprj')
    const doc = modifierProject(grid)
    await choose.setFiles({ name: 'Проба связи.npprj', mimeType: 'application/octet-stream', buffer: encodeProject(doc) })
    const { status, error } = await ready
    assert.equal(status?.view.role, 'gm', error)

    // One closed roll, a genuine lost request and a delayed next response.
    await tool('dice').click()
    await tool('referee').click()
    const offset = control('offset'), reason = control('modifierReason')
    await control('actor').selectOption('vera')
    await control('field').selectOption('навык')
    await offset.fill('2')
    const help = en ? 'Help from the night shift' : 'Помощь дежурного'
    await reason.fill(help)
    await control('limit').fill('12')
    await shot('manual')
    const url = server.url + 'api/sendChat'
    await page.route(url, route => route.abort('connectionreset'), { times: 1 })
    await tool('checkRoll').press('Enter')
    await dialog.locator('[role=alert]:not(:empty)').waitFor()
    assert.equal(await reason.inputValue(), help)
    assert.equal(await offset.inputValue(), '2')
    const [roll] = await Promise.all([response('sendChat'), tool('checkRoll').click()])
    const total = roll.result.roll.total
    await tool('checkResult').waitFor()
    const result = await tool('checkResult').innerText()
    assert.ok(result.includes(help) && result.includes('+ 2 = ' + (total + 8)), result)
    assert.equal(await offset.inputValue(), '0')
    assert.equal(await reason.inputValue(), '')
    assert.deepEqual(chat, [{ kind: 'gmRoll', formula: 'd20' }, { kind: 'gmRoll', formula: 'd20' }])
    await Promise.all([response('sendChat'), tool('shareCheck').click()])
    assert.equal(typeof chat[2], 'string')
    assert.ok(!chat[2].includes(help) && !chat[2].includes('навык'))
    await offset.fill('2')
    await reason.fill(help)
    let resume
    const gate = new Promise(resolve => { resume = resolve })
    const waiting = page.waitForRequest(url)
    await page.route(url, async route => { await gate; await route.continue() }, { times: 1 })
    const back = response('sendChat')
    await tool('checkRoll').click()
    await waiting
    try {
      await offset.fill('-1')
      await reason.fill('Другая проверка')
    } finally { resume() }
    await back
    await settle()
    assert.equal(await reason.inputValue(), 'Другая проверка')
    assert.equal(await offset.inputValue(), '-1')
    assert.equal(packets.length, 0)
    await page.keyboard.press('Escape')

    await tool('sheet').click()
    await by('open').press('Enter')
    assert.equal(await dialog.getAttribute('aria-label'), (en ? 'Check modifier' : 'Поправка к проверке') + ' · Вера')
    assert.equal(await by('visibility').inputValue(), 'gm')
    assert.equal(await by('action').inputValue(), 'Настроить')
    await by('by').fill('0')
    assert.equal(await by('save').isDisabled(), true)
    await by('by').fill('−1')
    assert.equal(await by('preview').innerText(), 'Точность · 6 − 1 = 5')
    await by('visibility').selectOption('owner')
    const cause = en ? 'Interference {by} $&' : 'Помехи на линии'
    await by('reason').fill(cause)
    await shot('check')
    const view = await send(() => by('reason').press('Enter'))
    assert.equal(view.revision, 1)
    assert.equal(view.entities.vera.fields.навык, 6)
    assert.equal(packets[0].kind, 'modifier')
    await tool('sheet').click()
    const card = await by('entry').innerText()
    assert.ok(card.includes('6 − 1 = 5') && card.includes(cause))
    await page.keyboard.press('Escape')
    await page.locator('[data-action="Настроить"]').click()
    const perform = tool('confirm')
    await perform.waitFor()
    await page.locator('[data-runner=confirm]:enabled').waitFor()
    const preview = await page.locator('.rn-preview:visible').first().innerText()
    assert.ok(preview.includes('6 − 1 = 5') && preview.includes(cause), preview)
    const done = await send(() => perform.press('Enter'))
    assert.equal(done.revision, 2)
    assert.equal(packets[1].kind, 'action')
    assert.deepEqual(packets[1].args ?? {}, {})
    assert.equal(done.entities.vera.fields.навык, 6)
    assert.equal(done.entities.vera.fields.отчёты, 1)
    assert.equal(done.journal[1].modifier.total, 5)
    assert.equal(done.entities.vera.actions[0].modifier.by, 0)
    await tool('journal').click()
    await page.locator('.rn-log-row').filter({ hasText: cause }).first().waitFor()
    const log = await page.locator('.rn-log:visible').first().innerText()
    assert.ok(log.includes('6 − 1 = 5') && log.includes(en ? 'modifier −1' : 'поправка −1'), log)
    await shot('journal')
    await page.keyboard.press('Escape')

    // Unused correction can be withdrawn from the sheet without a roll.
    await tool('sheet').click()
    await by('open').click()
    await by('action').selectOption('Перехват')
    await dialog.getByRole('button', { name: '+2', exact: true }).click()
    assert.equal(await by('preview').innerText(), 'чутьё · 18 + 2 = 20')
    await send(() => by('save').click())
    await tool('sheet').click()
    await by('entry').locator('button').click()
    const clean = await send(() => by('remove').click())
    assert.equal(packets[3].by, null)
    assert.deepEqual(clean.entities.vera.fields, done.entities.vera.fields)
    assert.equal(clean.entities.vera.actions.find(a => a.name === 'Перехват').modifier.by, 0)
    assert.equal(packets.length, 4)
    console.log(lang, grid, viewport.width, '· manual roll, retry, delayed reply, rule check, journal, cancellation')
  } finally { await page.close() }
}

try {
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true,
    args: ['--disable-background-networking'] })
  await run('ru', { width: 1366, height: 768 }, 'square')
  await run('en', { width: 1024, height: 680 }, 'hex')
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await server.close()
}
