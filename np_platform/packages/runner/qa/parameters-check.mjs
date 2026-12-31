// Изолированный стол с дополняемой кампанией. Никаких запущенных серверов не требуется.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { example } from '../../../desktop/examples.js'
import { signalEdition } from '../../../desktop/signal-demo.js'
import { encodeProject } from '../../project/index.js'
import { serveRunner } from '../../../web/server.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const shots = process.env.NP_SCREENSHOTS
const errors = [], commands = []
const desktop = process.argv.includes('--desktop')
const narrow = desktop ? { width: 1024, height: 680 } : { width: 390, height: 600 }
const regular = desktop ? { width: 1366, height: 768 } : { width: 1024, height: 600 }
let browser, page
const tool = name => page.locator('[data-runner="' + name + '"]').first()
const row = index => page.locator('[data-parameter="' + index + '"]')
const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
const response = method => page.waitForResponse(r => r.url() === server.url + 'api/' + method).then(r => r.json())

async function open(doc) {
  page = await browser.newPage({ viewport: { width: 1024, height: 600 }, locale: 'ru-RU', serviceWorkers: 'block' })
  page.setDefaultTimeout(12000)
  await page.route(url => url.origin !== new URL(server.url).origin, route => route.abort())
  page.on('pageerror', e => errors.push(e.message))
  page.on('request', r => { if (r.url().endsWith('/api/dispatch')) commands.push(r.postDataJSON()) })
  await page.goto(server.url)
  await page.locator('body[data-ready=true]').waitFor()
  await frame()
  const [dialog] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[data-operation=local]').press('Enter')])
  const ready = response('npprj')
  await dialog.setFiles({ name: 'Параметры.npprj', mimeType:'application/octet-stream', buffer: encodeProject(doc) })
  const { status, error } = await ready
  assert.equal(status?.view.role, 'gm', error)
  await tool('tools').click()
  assert.equal(await tool('editions').isVisible(), true)
  return status.view
}

async function shot(name) {
  await frame()
  const excess = await page.locator('.rn-dialog-body').evaluate(node => node.scrollWidth - node.clientWidth)
  assert.ok(excess <= 1, 'Горизонтальная прокрутка · ' + excess)
  if (shots) await page.screenshot({path:join(shots, name + '.png')})
}

async function dispatch(run, stale = false) {
  const [packet] = await Promise.all([response('dispatch'), run()])
  if (stale) assert.equal(packet.result?.code, 'STALE', packet.error ?? packet.result?.message)
  else assert.equal(packet.result?.ok, true, packet.error ?? packet.result?.message)
  await frame()
  return packet.status.view
}

// В другом действии ведущего успевает измениться настоящий мир, пока запрос в пути.
// Исходный запрос со старой ревизией должен быть отклонён настоящим Engine.
async function race(command) {
  await page.route(server.url + 'api/dispatch', async route => {
    const { sessionId, revision } = route.request().postDataJSON()
    const prior = await route.fetch({ postData: { sessionId, revision, requestId: randomUUID(), ...command } })
    const packet = await prior.json()
    if (!packet.result?.ok) errors.push(packet.error || packet.result?.message)
    await route.continue()
  }, { times: 1 })
}

async function signal(doc) {
  const initial = await open(doc)
  await tool('parameters').press('Enter')
  const number = row(0).locator('input'), save = row(0).locator('button')
  await number.waitFor()
  assert.equal(await number.getAttribute('min'), '1')
  assert.equal(await number.getAttribute('max'), '12')
  assert.equal(await number.inputValue(), '6')
  assert.match(await row(0).innerText(), /Шагов на ракету/)
  assert.match(await row(0).innerText(), /только следующий запуск/)
  await shot('parameters')
  await page.setViewportSize(narrow)
  await number.fill('13')
  await number.press('Enter')
  assert.match(await row(0).getByRole('status').innerText(), /от 1 до 12/)
  assert.equal(await number.getAttribute('aria-invalid'), 'true')
  assert.equal(commands.length, 0)
  await shot('validation')
  await number.fill('4')
  await race({ kind: 'set', actor: 'flare', field: 'длительность', value: 8 })
  const changed = await dispatch(() => number.press('Enter'), true)
  assert.equal(changed.entities.flare.fields.длительность, 8)
  assert.equal(commands[0].revision, initial.revision)
  assert.equal(commands[0].sessionId, initial.sessionId)
  assert.equal(await number.inputValue(), '4')
  assert.match(await row(0).innerText(), /Сейчас · 8/)
  await shot('conflict')
  await save.press('Enter')
  assert.equal(commands.length, 1)
  const updated = await dispatch(() => number.press('Enter'))
  assert.equal(commands[1].revision, changed.revision)
  assert.equal(commands[1].expression, '4')
  assert.equal(Object.hasOwn(commands[1], 'value'), false)
  assert.equal(updated.entities.flare.fields.длительность, 4)
  assert.match(await row(0).innerText(), /Применено/)
  const toggle = row(1).locator('select')
  for (const allow of [false, true]) {
    await toggle.selectOption(String(allow))
    const result = await dispatch(() => row(1).locator('button').press('Enter'))
    assert.equal(result.entities.flare.fields.запуск, allow)
  }
  await page.keyboard.press('Escape')
  await page.setViewportSize(regular)
  await page.locator('[data-panel="gear"]').click()
  const fired = await dispatch(() => page.locator('[data-sheet-action="Сигнал"]').click())
  assert.equal(fired.entities.ira.fields.сигнал, 4)
  assert.equal(fired.entities.ira.fields.зрение, 11)
  assert.equal(fired.entities.flare.fields.заряды, 1)
  await page.keyboard.press('Escape')
  await page.locator('dialog[data-character-panel][open]').waitFor({ state: 'detached' })
  await tool('sheet').click()
  await page.setViewportSize(narrow)
  const clear = page.locator('[data-clear-status="Подсветка"]')
  const confirm = tool('confirmClear')
  const draft = page.locator('.rn-dialog.rn-sheet .rn-form-row input[data-number-edit]').first()
  await draft.fill('777')
  await clear.press('Enter')
  await page.keyboard.press('Escape')
  assert.equal(await confirm.count(), 0)
  assert.equal(await draft.inputValue(), '777')
  assert.equal(await clear.evaluate(node => document.activeElement === node), true)
  await clear.press('Enter')
  await page.keyboard.press('Tab')
  assert.equal(await confirm.evaluate(node => document.activeElement === node), true)
  await shot('clear')
  await race({ kind: 'time', amount: 1 })
  const stale = await dispatch(() => confirm.press('Enter'), true)
  assert.ok(stale.entities.ira.statuses.Подсветка)
  assert.equal(await draft.inputValue(), '777')
  assert.equal(await confirm.evaluate(node => document.activeElement === node), true)
  const ended = await dispatch(() => page.keyboard.press('Enter'))
  assert.equal(ended.entities.ira.statuses.Подсветка, undefined)
  assert.equal(ended.entities.ira.fields.сигнал, 0)
  assert.equal(ended.entities.ira.fields.зрение, 8)
  assert.equal(ended.entities.flare.fields.заряды, 1)
  assert.deepEqual(commands.map(c => c.kind), ['set','set','set','set','action','clear','clear'])
  await page.locator('.rn-dialog').waitFor({ state: 'detached' })
  await page.setViewportSize(regular)
  await tool('sheet').click()
  await tool('statusName').selectOption('Подсветка')
  await dispatch(() => tool('applyStatus').click())
  await tool('sheet').click()
  await clear.click()
  await race({ kind: 'clear', actor: 'ira', status: 'Подсветка' })
  const expired = await dispatch(() => confirm.click(), true)
  assert.equal(expired.entities.ira.statuses.Подсветка, undefined)
  assert.equal(await confirm.isDisabled(), true)
  assert.equal(await page.locator('.rn-status-ask button:focus').innerText(), 'Отмена')
  assert.match(await page.locator('.rn-status-ask').innerText(), /снято или истекло/)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await tool('objects').click()
  await page.locator('[data-object="flare"]').click()
  await tool('sheet').click()
  const owner = page.locator('.rn-dialog.rn-sheet form').filter({ hasText: 'Владелец' })
  assert.equal(await owner.locator('select').inputValue(), 'ira')
  await owner.locator('select').selectOption('lev')
  const transfer = await dispatch(() => owner.locator('button').click())
  assert.equal(transfer.entities.flare.fields.владелец, 'lev')
  assert.equal(transfer.entities.ira.actions.some(a => a.name === 'Сигнал'), false)
  assert.ok(transfer.entities.lev.actions.some(a => a.name === 'Сигнал'))
  await tool('objects').click()
  await page.locator('[data-object="lev"]').click()
  await page.locator('[data-panel="gear"]').click()
  const used = await dispatch(() => page.locator('[data-sheet-action="Сигнал"]').click())
  assert.equal(used.entities.lev.fields.сигнал, 4)
  assert.equal(used.entities.flare.fields.заряды, 0)
  await page.close()
  console.log('Ракетница · диапазон, разрешение, конфликт ревизий set и clear, клавиатура, завершение эффекта и смена владельца')
}

async function many(doc) {
  const { fields } = doc.rules.types.Ракетница
  const { parameters } = doc.campaign.ui
  fields.пароль = { type: 'String', default: 'ira' }
  doc.campaign.ui.fields.Ракетница.пароль = { label: 'Код доступа' }
  parameters.push({ id: 'flare', field: 'пароль', hint: '<b>Точный текст</b>' })
  for (let i = parameters.length; i < 64; i++) {
    fields['запас' + i] = { default: i, min: 0 }
    parameters.push({ id: 'flare', field: 'запас' + i })
  }
  await open(doc)
  await tool('parameters').click()
  await page.setViewportSize(narrow)
  assert.equal(await page.locator('[data-parameter]').count(), 64)
  const search = page.getByRole('searchbox')
  await search.fill('запас63')
  assert.equal(await page.locator('[data-parameter]').count(), 1)
  await row(63).locator('input').fill('124')
  await search.fill('код доступа')
  const field = row(2).locator('input')
  assert.equal(await field.inputValue(), 'ira')
  assert.equal(await row(2).locator('b').count(), 0)
  const text = '<i>Цена</i> "Тест"  '
  await field.fill(text)
  await field.press('ArrowLeft')
  const updated = await dispatch(() => field.press('Enter'))
  assert.equal(updated.entities.flare.fields.пароль, text)
  assert.equal(await row(2).locator('i').count(), 0)
  await field.fill('')
  const empty = await dispatch(() => field.press('Enter'))
  assert.equal(empty.entities.flare.fields.пароль, '')
  await search.fill('запас63')
  assert.equal(await row(63).locator('input').inputValue(), '124')
  await row(63).locator('button').press('Enter')
  const last = await dispatch(() => row(63).locator('button').click())
  assert.equal(last.entities.flare.fields.запас63, 124)
  await shot('search')
  await page.close()
  console.log('64 параметра · поиск, подпись поля, строка без разметки, пустая строка и сохранение ввода')
}

const server = await serveRunner({ port:0, desktopPort:-1 })
try {
  if (shots) await mkdir(shots, { recursive:true })
  browser = await chromium.launch({ executablePath:process.env.BROWSER_PATH, headless:true,
    args:['--disable-background-networking','--disable-sync','--no-default-browser-check','--no-first-run',
      '--disable-component-update','--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
  const doc = await example('expedition')
  await open(doc)
  assert.equal(await tool('parameters').count(), 0)
  await page.close()
  await signal(signalEdition(doc))
  await many(signalEdition(doc))
  assert.deepEqual(errors, [])
  console.log('NP Runner · параметры партии и снятие состояний OK')
} catch (error) {
  console.error(errors, commands.map(cmd => cmd.kind))
  if (page && !page.isClosed()) {
    console.error((await page.locator('body').innerText()).slice(-900))
    if (shots) await page.screenshot({path:join(shots, 'failure.png')})
  }
  throw error
} finally {
  await browser?.close()
  await server.close()
}
