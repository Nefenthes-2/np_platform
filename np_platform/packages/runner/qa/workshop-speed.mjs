// Dedicated desktop scenarios. The test owns the live in-memory table.
// All requests, including CSS and dynamic imports, use the desktop allowlist.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { example } from '../../../desktop/examples.js'
import { gameController } from '../../../desktop/game.js'
import { page as resource } from '../../../desktop/protocol.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const origin = 'https://workshop.invalid'
const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_PATH,
  args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND'] })
const shots = process.env.NP_SCREEN_DIR
if (shots) await mkdir(shots, { recursive: true })

async function until(condition) {
  const end = Date.now() + 6000
  while (!(await condition())) {
    if (Date.now() > end) assert.fail('Timed out waiting for ' + condition)
    await wait(25)
  }
}

async function setup(lang, run) {
  const page = await browser.newPage({ viewport: lang === 'ru' ? { width: 1024, height: 680 }
    : { width: 1366, height: 768 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(7500)
  const game = gameController(), restored = gameController()
  const commands = [], errors = []
  const state = () => ({ ...game.table.status(), portraits: {} })
  const view = () => state().view
  const by = (tool, id) => page.locator('[data-workshop="' + tool + '"]' +
    (id ? '[data-id="' + id + '"]' : ''))
  const tool = id => page.locator('[data-runner="' + id + '"]').first()
  const world = (tool, id) => page.locator('[data-world="' + tool + '"]' +
    (id ? '[data-id="' + id + '"]' : ''))
  const shot = async name => {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    const overflow = await page.locator('.rn-dialog-body:visible,.rn-ws-main:visible,.rn-world-panel:visible')
      .evaluateAll(rows => rows.filter(el => el.scrollWidth > el.clientWidth + 2).map(el => el.className))
    assert.deepEqual(overflow, [], name)
    if (shots) await page.screenshot({ path: join(shots, name + '-' + lang + '.png') })
  }
  page.on('pageerror', e => errors.push(e.message))
  try {
    await page.route('**/*', async route => {
      const url = new URL(route.request().url()), path = url.pathname
      if (url.origin !== origin || path === '/favicon.ico') return route.abort()
      if (path === '/') return route.fulfill({ contentType: 'text/html', body:
        '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/desktop/theme.css">' +
        '<link rel="stylesheet" href="/packages/runner/style.css"><style>body{display:block}</style>' +
        '<main style="width:100%;height:100%"></main>' })
      const response = await resource({ url: 'np://desktop' + path, method: 'GET' })
      if (!response.ok) { errors.push(path); return route.abort() }
      return route.fulfill({ contentType: response.headers.get('content-type'), body: Buffer.from(await response.arrayBuffer()) })
    })
    await page.goto(origin)
    const source = await example('lighthouse')
    source.rules.types.Техник.fields.сдвиг = { default: -7, min: -10, max: 10 }
    Object.assign(source.campaign.entities.lev.fields, { силы: 3, подготовка: 4 })
    source.campaign.ui.parameters = [{ id: 'ira', field: 'сдвиг' }]
    game.play(source, { seed: 1 })
    await page.exposeFunction('statusNow', state)
    await page.exposeFunction('exchangeNow', async (...args) => {
      assert.match(args[0], /^workshop\.(list|preview|apply)$/)
      const answer = await game.exchange(...args)
      return { answer, state: state() }
    })
    await page.exposeFunction('dispatchNow', async command => {
      const { ok, message, code } = await game.table.dispatch(command)
      commands.push({ command, ok, message, code })
      return { ok, message, code, view: view() }
    })
    await page.exposeFunction('checkNow', command => game.table.check(command))
    await page.evaluate(async lang => {
      const { setLanguage } = await import('/packages/runner/locale.js')
      setLanguage(lang)
      const { mountRunner } = await import('/packages/runner/view.js')
      window.runner = mountRunner(document.querySelector('main'), {
        status: window.statusNow, dispatch: window.dispatchNow, check: window.checkNow,
        async exchange(...args) {
          const { answer, state } = await window.exchangeNow(...args)
          runner.update(state)
          return answer
        },
      })
      runner.update(await window.statusNow())
    }, lang)
    const actions = { page, lang, by, tool, world, shot, game, commands, view }
    await run(actions)
    restored.recover(source, game.download())
    assert.deepEqual(restored.table.status().view.entities, view().entities)
    assert.deepEqual(errors, [])
    console.log(lang, run.name, '· UI and save round trip OK')
  } catch (reason) {
    if (shots) await page.screenshot({ path: join(shots, 'failure-' + lang + '.png') })
    console.error(errors, commands.map(x => [x.command.kind, x.code]), (await page.locator('body').innerText()).slice(-540))
    throw reason
  } finally {
    await page.close()
    await Promise.all([game.close(), restored.close()])
  }
}

async function numbers({ page, lang, by, tool, world, shot, game, commands, view }) {
  const offset = () => view().entities.ira.fields.сдвиг
  const amounts = () => ['ira', 'lev'].map(id => view().entities[id].fields.силы)
  const sheet = page.locator('.rn-dialog.rn-sheet')
  const field = sheet.locator('input[aria-label="сдвиг"]')
  await tool('sheet').click()
  assert.equal(await field.inputValue(), '=-7')
  await field.fill('/0')
  await field.press('Enter')
  assert.match(await sheet.locator('[aria-invalid=true]').first().getAttribute('aria-label'), /сдвиг/)
  assert.equal(commands.length, 0)
  await page.locator('.rn-toast:visible button').click()
  await field.fill('+5')
  assert.match(await sheet.locator('[data-number-preview]').filter({ hasText: '→' }).innerText(), /-7 → -2/)
  await shot('sheet-edit')
  const changed = await game.table.dispatch({ kind: 'set', actor: 'ira', field: 'сдвиг', value: -6 })
  assert.ok(changed.ok)
  await page.evaluate(async () => runner.update(await window.statusNow()))
  await field.press('Enter')
  assert.equal(commands.length, 0)
  assert.equal(offset(), -6)
  assert.match(await sheet.locator('[data-number-preview]').filter({ hasText: '→' }).innerText(), /-6 → -1/)
  await field.press('Enter')
  await sheet.waitFor({ state: 'detached' })
  assert.equal(offset(), -1)
  assert.equal(commands.at(-1).command.expression, '+5')
  assert.equal(Object.hasOwn(commands.at(-1).command, 'value'), false)
  await tool('tools').click()
  await tool('parameters').click()
  const parameter = page.locator('[data-parameter="0"] [data-number-edit]')
  assert.equal(await parameter.inputValue(), '=-1')
  await parameter.fill('=-7')
  await parameter.press('Enter')
  await until(() => offset() === -7)
  assert.equal(commands.at(-1).command.expression, '=-7')
  await page.keyboard.press('Escape')

  await world('list').click()
  for (const id of ['lev', 'ira']) await world('check', id).check()
  await world('operation').selectOption('set')
  await world('field').selectOption(JSON.stringify(['силы', 'Number']))
  const amount = world('value')
  assert.deepEqual(amounts(), [4, 3])
  const before = game.download()
  await amount.fill('*2')
  await world('batch').click()
  await until(() => commands.length === 3)
  assert.equal(commands.at(-1).code, 'NUMBER_MAX')
  await until(async () => (await page.locator('.rn-world-feedback').innerText()).includes(lang === 'en' ? 'Maximum' : 'Максимум'))
  assert.deepEqual(game.download(), before)
  await page.locator('.rn-toast:visible button').click()
  await amount.fill('/2')
  const preview = await page.locator('.rn-world-panel [data-number-preview]').innerText()
  assert.match(preview, /4 → 2/)
  assert.match(preview, /3 → 1.5/)
  await shot('mixed-values')
  await world('batch').click()
  await until(() => commands.length === 4)
  assert.deepEqual(amounts(), [2, 1.5])
  await world('undo').click()
  await until(() => commands.at(-1).command.kind === 'undoBrush')
  assert.deepEqual(amounts(), [4, 3])
  await page.keyboard.press('Escape')

  const unchanged = game.download()
  await tool('workshop').click()
  await by('create').click()
  await by('source', 'campaign:ira').click()
  const number = name => page.locator('[data-workshop=field][data-field="' + name + '"]')
  assert.equal(await number('сдвиг').inputValue(), '=-7')
  await number('сдвиг').fill('/0')
  await by('preview').click()
  assert.match(await by('error').innerText(), lang === 'en' ? /divide by zero/ : /Делить на ноль/)
  await number('сдвиг').fill('-2')
  await number('силы').fill('5')
  await by('preview').click()
  await until(async () => (await by('error').innerText()).includes('силы'))
  await number('силы').fill('2')
  await by('preview').click()
  await by('apply').waitFor()
  await by('back').click()
  assert.equal(await number('сдвиг').inputValue(), '-2')
  await by('cancel').click()
  assert.deepEqual(game.download(), unchanged)
}

try {
  for (const lang of ['ru', 'en']) {
    await setup(lang, numbers)
  }
} finally { await browser.close() }
