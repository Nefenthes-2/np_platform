// Изолированная проверка в Chromium. Страницу и модули отдаём только из этого клона.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { tryAction } from '../../../desktop/try-action.js'
import { inspect } from '../../../desktop/inspect.js'
import { workshop } from './structured-fixture.mjs'

const root = new URL('../../../', import.meta.url)
const shell = '<!doctype html><html lang="ru"><meta charset="utf-8">' +
  '<link rel="stylesheet" href="/desktop/theme.css"><link rel="stylesheet" href="/packages/maker/style.css">' +
  '<body><main class="np-maker" style="height:100vh"></main></body></html>'

async function setup(page, source) {
  await page.route('**/*', async route => {
    const { pathname, origin } = new URL(route.request().url())
    if (origin !== 'http://127.0.0.1') return route.abort()
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: shell })
    if (!/^\/(?:packages\/(?:maker|shared)\/[\w-]+\.(?:js|css)|packages\/engine\/vision\.js|desktop\/theme\.css)$/.test(pathname))
      return route.abort()
    const body = await readFile(new URL(pathname.slice(1), root))
    await route.fulfill({ contentType: pathname.endsWith('.js') ? 'text/javascript' : 'text/css', body })
  })
  await page.goto('http://127.0.0.1/')
  await page.evaluate(async source => {
    const { valueControl, valueField } = await import('/packages/maker/script-controls.js')
    const { dialog, stack } = await import('/packages/maker/ui.js')
    const root = document.querySelector('.np-maker')
    window.show = ({ fields, narrow }) => {
      root.querySelector('dialog')?.close()
      const content = stack()
      if (narrow) content.style.width = '252px'
      const editors = fields.map(([name, type, value]) => {
        const editor = valueControl(source, type, value)
        if (!editor?.structured || !editor.node.contains(editor.control)) throw Error('Нет редактора ' + type)
        editor.node.dataset.argument = name
        content.append(valueField(name, editor))
        return [name, editor]
      })
      window.read = () => Object.fromEntries(editors.map(([name, editor]) => [name, editor.read()]))
      window.inputs = 0
      window.result = null
      content.addEventListener('input', () => { window.inputs++ })
      dialog({ root }, 'Принять заказ', content, () => {
        window.result = window.read()
        return false
      })
    }
  }, source)
}

async function checkForm(page, source, onView) {
  const show = (fields, narrow = false) => page.evaluate(data => window.show(data), { fields, narrow })
  const read = () => page.evaluate(() => window.read())
  const argument = key => page.locator('[data-argument="' + key + '"]')
  const field = key => page.locator('[data-structured-field="' + key + '"]')
  const scalar = row => row.locator('[data-structured-value]')
  const mode = row => row.locator('[data-structured-presence]').first()
  const row = (key, n) => argument(key).locator('[data-structured-row]').nth(n)
  const submit = () => page.locator('dialog[open] [type=submit]').click()
  const error = page.locator('dialog[open] [role=alert]')
  async function action(parent, name) {
    const before = await page.evaluate(() => window.inputs)
    await parent.locator('[data-structured-action="' + name + '"]').click()
    assert.equal(await page.evaluate(() => window.inputs), before + 1, name)
  }
  async function add(key, value, name) {
    await action(argument(key), 'add')
    const line = row(key, -1)
    if (name !== undefined) await line.locator('[data-structured-key]').fill(name)
    if (value !== undefined) await scalar(line).fill(String(value))
    return line
  }
  async function layout() {
    const failures = await page.locator('dialog[open]').evaluate(modal => {
      const bad = []
      const bounds = modal.getBoundingClientRect()
      if (bounds.left < 0 || bounds.top < 0 || bounds.right > innerWidth || bounds.bottom > innerHeight)
        bad.push('Окно')
      for (const element of modal.querySelectorAll('.mk-modal-body, [data-structured], .mk-structured-row, .mk-structured-field')) {
        if (element.scrollWidth > element.clientWidth + 1) bad.push([element.className, element.clientWidth, element.scrollWidth])
      }
      return bad
    })
    assert.deepEqual(failures, [])
  }

  await show(Object.entries(source.rules.types.Цех.actions.Принять.params))
  await scalar(field('город')).fill('Пермь')
  assert.deepEqual((await read()).куда, { город: 'Пермь' })
  await mode(field('комната')).selectOption('null')
  assert.deepEqual((await read()).куда, { город: 'Пермь', комната: null })
  await mode(field('комната')).selectOption('value')
  await scalar(field('комната')).fill('7')
  await add('пометки', 'стекло')
  await add('пометки', 'стекло')
  await submit()
  assert.match(await error.innerText(), /повторяется/)
  assert.equal(await scalar(row('пометки', 1)).getAttribute('aria-invalid'), 'true')
  await action(row('пометки', 1), 'remove')
  assert.equal(await error.textContent(), '')
  await add('пометки', 'пломба')
  for (const n of [2, 5, 2]) await add('груз', n)
  await action(row('груз', 2), 'up')
  assert.deepEqual((await read()).груз, [2, 2, 5])
  await add('цены', 4, 'день')
  const night = await add('цены', 6, 'день')
  await submit()
  assert.match(await error.innerText(), /Ключ словаря/)
  await night.locator('[data-structured-key]').fill('ночь')
  await layout()
  await submit()
  const args = await page.evaluate(() => window.result)
  assert.deepEqual(args, { куда: { город: 'Пермь', комната: 7 }, пометки: ['стекло', 'пломба'],
    груз: [2, 2, 5], цены: { день: 4, ночь: 6 } })
  const result = tryAction(source, { actor: 'цех_1', action: 'Принять', args })
  assert.equal(result.ok, true, result.message)
  assert.deepEqual(result.log, ['Отправка Пермь'])

  const draft = { режим: 'Доступен', метки: ['верх\r\nниз'], адрес: { комната: null, город: 'Омск\r\nЦентр' }, срочно: false }
  const dictionary = { 'день\r\nсмена': 'утро\r\nдень', ' ключ ': 'ночь' }
  await show([['заказ', 'Заявка', draft], ['заметки', 'Map<String,String>', dictionary]])
  const original = JSON.stringify({ заказ: draft, заметки: dictionary })
  assert.equal(JSON.stringify(await read()), original)
  await scalar(field('срочно')).selectOption('true')
  await scalar(field('режим')).selectOption('Занят')
  await mode(field('комната')).selectOption('skip')
  const changed = await read()
  assert.equal(JSON.stringify(changed), JSON.stringify({
    заказ: { режим: 'Занят', метки: draft.метки, адрес: { город: 'Омск\r\nЦентр' }, срочно: true }, заметки: dictionary,
  }))
  await layout()
  await onView?.(page, 'order')

  await show([['доплата', 'List<Number?>?', null]])
  assert.equal((await read()).доплата, null)
  await mode(argument('доплата')).selectOption('value')
  assert.deepEqual((await read()).доплата, [])
  const item = await add('доплата')
  assert.deepEqual((await read()).доплата, [null])
  await mode(item).selectOption('value')
  assert.deepEqual((await read()).доплата, [0])
  await action(item, 'remove')
  assert.deepEqual((await read()).доплата, [])

  const key = Object.keys(source.rules.structs.Подробности)[0]
  await show([['инструкция', 'Подробности', { [key]: 'Позвонить перед доставкой' }],
    ['цены', 'Map<String,Number>', { ['Район'.repeat(32)]: 8 }], ['груз', 'List<Number>', [12.5, 42]]], true)
  await layout()
  await onView?.(page, 'narrow')
}

// Проверяем точки подключения, включая сброс уже показанного результата пробы.
async function checkDialogs(page, source, onView) {
  await page.exposeFunction('submitAction', tryAction)
  await page.evaluate(async doc => {
    const root = document.querySelector('.np-maker')
    root.querySelector('dialog[open]')?.close()
    const { openTrial } = await import('/packages/maker/trial.js')
    openTrial({ root, api: { tryAction: window.submitAction } }, doc, 'Цех', 'actions', 'Принять')
  }, source)
  const trial = page.locator('.mk-trial[open]')
  const output = trial.locator('.mk-trial-output')
  const submit = () => trial.locator('[type=submit]').click()
  const success = () => output.getByText('Отправка Пермь', { exact: true }).waitFor()
  const list = trial.locator('[data-structured="List"][aria-label="груз"]')
  const add = list.locator('[data-structured-action="add"]')
  assert.equal(await trial.locator('[data-structured]').count(), 4)
  await trial.locator('[data-structured-field="город"] textarea').fill('Пермь')
  await submit()
  await success()
  await add.click()
  assert.match(await output.innerText(), /Нажмите/)
  await list.locator('[data-structured-value]').fill('2.5')
  await submit()
  await success()
  assert.match(await output.innerText(), /2\.5/)
  await onView?.(page, 'trial')
  await list.locator('[data-structured-action="remove"]').click()
  assert.match(await output.innerText(), /Нажмите/)
  await page.keyboard.press('Escape')

  const draft = structuredClone(source)
  const address = { комната: null, город: 'Омск\r\nЦентр' }
  draft.rules.types.Цех.fields.адрес.default = address
  const inspection = inspect(draft)
  assert.deepEqual(inspection.errors, [])
  await page.evaluate(async ({ source, inspection }) => {
    const { fieldDialog } = await import('/packages/maker/rule-forms.js')
    const root = document.querySelector('.np-maker')
    fieldDialog({ root, source, inspection, api: {}, edit: (_title, write) => {
      const next = structuredClone(source)
      write(next)
      window.saved = next
    } }, 'Цех', 'адрес')
  }, { source: draft, inspection })
  const form = page.locator('dialog[open]')
  await form.locator('[data-structured-field="комната"] select').selectOption('value')
  await form.locator('[data-structured-field="комната"] input').fill('4')
  await form.locator('button[type=submit]').click()
  await form.waitFor({ state: 'detached' })
  const saved = await page.evaluate(() => window.saved)
  assert.deepEqual(Object.entries(saved.rules.types.Цех.fields.адрес.default), [['комната', 4], ['город', address.город]])
  assert.equal(inspect(saved).entities.цех_1.fields.город, address.город)
}

export async function checkStructuredValues(onView) {
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
  const browser = await chromium.launch({ headless: true,
    ...(process.env.BROWSER_PATH ? { executablePath: process.env.BROWSER_PATH } : {}) })
  try {
    const page = await browser.newPage({ viewport: { width: 1024, height: 680 }, serviceWorkers: 'block' })
    page.setDefaultTimeout(4500)
    const source = workshop()
    source.rules.structs.Подробности = { ['ПримечаниеКДоставке'.repeat(10)]: 'String' }
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    await setup(page, source)
    await checkForm(page, source, onView)
    await checkDialogs(page, source, onView)
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await checkStructuredValues()
  console.log('NP Maker · составные значения и проба действия, 1024×680 · OK')
}
