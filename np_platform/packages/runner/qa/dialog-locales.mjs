import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { example } from '../../../desktop/examples.js'
import { signalEdition } from '../../../desktop/signal-demo.js'
import { encodeProject } from '../../project/index.js'
import { serveRunner } from '../../../web/server.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
let browser, page
const errors = []
// Подписи из проекта совпадают с фразами интерфейса и содержат знаки подстановки.
const doc = signalEdition(await example('expedition'))
doc.campaign.ui.entities.ira.label = 'Сохранить {name} $&'
doc.campaign.ui.actions.Сигнал.label = 'Журнал'
doc.campaign.ui.parameters[0].label = 'Применить'
const buffer = encodeProject(doc)
const server = await serveRunner({ port: 0, desktopPort: -1 })

async function run(lang) {
  const commands = [], messages = []
  page = await browser.newPage({ viewport: { width: 1024, height: 680 }, locale: 'ru-RU', serviceWorkers: 'block' })
  page.on('pageerror', e => errors.push(e.message))
  page.on('request', request => {
    if (request.url().endsWith('/api/dispatch')) {
      // Два независимых стола дают разные ID. Ревизии и содержимое команд должны совпасть.
      const { sessionId, requestId, ...body } = request.postDataJSON()
      assert.ok(sessionId && requestId)
      commands.push(body)
    }
    if (request.url().endsWith('/api/sendChat')) messages.push(request.postDataJSON())
  })
  page.on('response', r => {
    if (r.status() >= 400) errors.push([new URL(r.url()).pathname, r.status()])
  })
  page.setDefaultTimeout(15000)
  await page.route(url => url.origin !== new URL(server.url).origin, route => route.abort())
  await page.addInitScript(lang => localStorage.setItem('np.runner.language.v1', lang), lang)
  const en = lang === 'en'
  const tool = id => page.locator('[data-runner="' + id + '"]').first()
  const by = (attr, id) => page.locator('[data-' + attr + '="' + id + '"]').first()
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const response = method => page.waitForResponse(r => r.url() === server.url + 'api/' + method).then(r => r.json())
  async function close() {
    await page.keyboard.press('Escape')
    await settle()
  }
  async function send(action) {
    const [answer] = await Promise.all([response('dispatch'), action()])
    assert.ok(answer.result?.ok, answer.error || answer.result?.message)
    await settle()
    return answer.status.view
  }
  async function panel(ru, english, selector = '.rn-dialog') {
    const dialog = page.locator(selector).first()
    await dialog.waitFor()
    await settle()
    assert.equal(await dialog.getAttribute('aria-label'), en ? english : ru)
    const body = dialog.locator('.rn-dialog-body, .np-sheet-content').first()
    assert.ok(await body.evaluate(e => e.scrollWidth <= e.clientWidth + 1), english)
    return dialog
  }

  await page.goto(server.url)
  await page.locator('body[data-ready=true]').waitFor()
  const [dialog] = await Promise.all([page.waitForEvent('filechooser'), page.locator('[data-operation=local]').press('Enter')])
  const ready = response('npprj')
  await dialog.setFiles({ name: 'Шаблон.npprj', mimeType: 'application/octet-stream', buffer })
  const { status, error } = await ready
  assert.equal(status?.view.role, 'gm', error)
  await tool('tools').click()
  await panel('Ведущий', 'Game master')
  await tool('parameters').click()
  await panel('Параметры партии', 'Session parameters')
  const row = index => by('parameter', index)
  const amount = row(0).locator('input')
  assert.equal(await row(0).locator('label').innerText(), 'Применить')
  await amount.fill('13')
  await amount.press('Enter')
  assert.equal(await row(0).getByRole('status').innerText(), en ? 'Enter a number from 1 to 12.' : 'Введите число от 1 до 12.')
  assert.equal(commands.length, 0)
  await amount.fill('4')
  const edited = await send(() => amount.press('Enter'))
  assert.equal(edited.entities.flare.fields.длительность, 4)
  const allowed = row(1).locator('select')
  assert.equal(await allowed.locator('option[value="false"]').innerText(), en ? 'No' : 'Нет')
  for (const allow of [false, true]) {
    await allowed.selectOption(String(allow))
    const result = await send(() => row(1).locator('button').press('Enter'))
    assert.equal(result.entities.flare.fields.запуск, allow)
  }
  await close()

  await by('panel', 'gear').click()
  await panel('Лист персонажа Сохранить {name} $&', 'Character sheet for Сохранить {name} $&', 'dialog[data-character-panel]')
  const signal = by('sheet-action', 'Сигнал')
  assert.equal(await signal.innerText(), 'Журнал')
  const fired = await send(() => signal.click())
  assert.equal(fired.entities.ira.fields.сигнал, 4)
  assert.equal(fired.entities.flare.fields.заряды, 1)
  await close()
  await tool('sheet').click()
  await by('clear-status', 'Подсветка').click()
  const clear = tool('confirmClear')
  assert.equal(await clear.innerText(), en ? 'Clear status' : 'Снять состояние')
  const clean = await send(() => clear.click())
  assert.equal(clean.entities.ira.statuses.Подсветка, undefined)
  assert.equal(clean.entities.ira.fields.сигнал, 0)

  await tool('sheet').click()
  const ruling = key => by('ruling', key)
  await ruling('add').click()
  await panel('Новая запись · Сохранить {name} $&', 'New entry · Сохранить {name} $&')
  await ruling('title').fill('Отмена')
  await ruling('quantity').fill('2')
  await ruling('text').fill('Применить {target} $&')
  await ruling('visibility').selectOption('owner')
  const rulingView = await send(() => ruling('save').click())
  const entry = rulingView.entities.ira.rulings[0]
  assert.equal(entry.title, 'Отмена')
  assert.equal(entry.kind, 'item')
  assert.equal(entry.quantity, 2)
  assert.equal(entry.visibility, 'owner')
  assert.equal(entry.text, 'Применить {target} $&')
  await tool('sheet').click()
  assert.match(await ruling('entry').innerText(), /Отмена × 2/)
  await close()

  await tool('clock').click()
  const clock = page.locator('.np-clock-dialog')
  assert.equal(await clock.locator('h2').innerText(), (en ? 'Game time · ' : 'Игровое время · ') + rulingView.time)
  await clock.locator('input').fill('3')
  const advanced = await send(() => by('clock', 'advance').click())
  assert.equal(advanced.time, rulingView.time + 3)

  await tool('bindings').click()
  await panel('Клавиши ведущего', 'GM key bindings')
  assert.equal(await by('bind', 'north').getAttribute('aria-label'), en ? 'Step up · ↑' : 'Шаг вверх · ↑')
  await by('bind', 'north').click()
  await page.keyboard.press('ArrowDown')
  assert.equal(await tool('swapKeys').innerText(), en ? 'Swap' : 'Обменять')
  await tool('swapKeys').click()
  await tool('saveKeys').click()
  await tool('bindings').click()
  assert.equal(await by('bind', 'north').getAttribute('aria-label'), en ? 'Step up · ↓' : 'Шаг вверх · ↓')
  await close()

  const { x, y } = advanced.entities.ira.position
  await tool('mark').click()
  await by('cell', x + ',' + y).click()
  await panel('Отметка · (' + x + ', ' + y + ')', 'Map note · (' + x + ', ' + y + ')')
  await tool('markText').fill('Вернуться к персонажу')
  const marked = await send(() => tool('saveMark').click())
  assert.deepEqual(marked.map.marks, [{ x, y, text: 'Вернуться к персонажу', shared: false }])

  await tool('room').click()
  const room = await panel('Игра на этом компьютере', 'Play on this computer')
  assert.equal(await room.locator('[name=name]').inputValue(), 'Ведущий')
  assert.equal(await room.locator('[name=name]').getAttribute('placeholder'), en ? 'Name at the table' : 'Имя за столом')
  await room.getByRole('button', { name: en ? 'At the table' : 'За столом', exact: true }).click()
  const seat = room.locator('.rn-form-row').first()
  await seat.locator('input').fill('Отмена')
  const assigned = await send(() => seat.locator('button').first().click())
  assert.equal(assigned.assignments.ira, 'local:Отмена')
  await close()

  await tool('tools').click()
  await tool('editions').click()
  await panel('Правила партии', 'Session rules')
  assert.equal(await by('edition', 'file').innerText(), en ? 'Compare with a file' : 'Сравнить с файлом')
  await close()
  await tool('help').click()
  const help = await panel('Как играть', 'How to play')
  assert.ok((await help.innerText()).includes('/roll 2d6+3'))
  await close()
  await tool('tileLabels').click()
  await panel('Подписи на клетках', 'Cell labels')
  await close()

  await tool('dice').click()
  await panel('Бросить кубики', 'Roll dice')
  await tool('referee').click()
  const referee = await panel('Разовая проверка', 'One-off check')
  await referee.locator('[name=limit]').fill('12345')
  const [roll] = await Promise.all([response('sendChat'), tool('checkRoll').click()])
  const total = roll.result.roll.total
  const outgoing = 'Проверка ведущего · неудача. Бросок 1d20 → ' + total
  assert.deepEqual(messages[0], { kind: 'gmRoll', formula: 'd20' })
  assert.ok((await tool('checkResult').innerText()).includes(outgoing))
  await referee.locator('[name=note]').fill('Секрет')
  await Promise.all([response('sendChat'), tool('shareCheck').click()])
  assert.equal(messages[1], outgoing)
  await close()
  await tool('dice').click()
  await page.locator('[name=notation]').fill('2d6+3')
  await Promise.all([response('sendChat'), tool('roll').click()])
  assert.equal(messages[2], '/roll 2d6+3')
  assert.equal(messages.length, 3)
  await page.close()
  return commands
}

try {
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true,
    args: ['--disable-background-networking', '--disable-sync', '--no-default-browser-check', '--no-first-run',
      '--disable-component-update', '--disable-extensions', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
  const ru = await run('ru')
  const en = await run('en')
  assert.deepEqual(en, ru)
  assert.deepEqual(en.map(c => c.kind), ['set', 'set', 'set', 'action', 'clear', 'ruling', 'time', 'mark', 'assign'])
  assert.deepEqual(errors, [])
  console.log('NP Runner · русский и английский · 9 команд, 3 сообщения и проверки окон при 1024×680')
} catch (e) {
  if (page && !page.isClosed()) console.error((await page.locator('body').innerText()).slice(-420))
  console.error(errors)
  throw e
} finally {
  await browser?.close()
  await server.close()
}
