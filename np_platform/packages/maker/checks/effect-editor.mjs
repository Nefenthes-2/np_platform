// From packages/maker: node --preserve-symlinks checks/effect-editor.mjs
// All requests are fulfilled from this checkout. No external server or active game.
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { parse, inspect } from '../../../desktop/inspect.js'
import { compileProject, formatLambda } from '../../../script.js'
import { buildProject, decodeProject, encodeProject } from '../../project/index.js'
import { exampleRule, longName, original, params } from './effect-fixture.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const shots = process.env.NP_SCREENSHOTS
const errors = []
const root = new URL('../../../', import.meta.url)
const shell = '<!doctype html><html lang="ru"><meta charset="utf-8"><link rel="stylesheet" href="/desktop/theme.css">' +
  '<link rel="stylesheet" href="/packages/maker/style.css"><body><header class="np-head">NP Maker</header>' +
  '<main><section id="maker" class="np-maker"></section></main></body></html>'
const csp = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data: 'self'"
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true,
  args: ['--disable-background-networking','--disable-sync','--no-default-browser-check','--no-first-run',
    '--disable-component-update','--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
let page
const modal = () => page.locator('dialog[open]').last()
const tool = name => modal().locator('[data-effect="' + name + '"]')
const item = i => modal().locator('[data-effect-row="' + i + '"]')
const action = (i, name) => item(i).locator('[data-effect="' + name + '"]').click()
const result = () => page.evaluate(() => window.saves)
const source = () => page.evaluate(() => window.untouched)

function project(commands) {
  const { entities, ...rules } = exampleRule(commands)
  return { format: 1, id: 'watch', name: rules.name, version: rules.version, rules,
    campaign: { entities, scene: { id: 'пост', mode: 'free', participants: ['ира', 'лев'] }, ui: {} } }
}

function execute(commands, ready = true) {
  const doc = project(commands)
  doc.campaign.entities.ира.fields = { готов: ready }
  const copy = decodeProject(encodeProject(doc), 'watch.npprj')
  assert.deepEqual(copy.rules.types.Ключ.grants.Передать.do, commands)
  const world = compileProject(buildProject(copy).script)
  const { log } = world.run('ира', 'Передать', { цель: 'лев', число: 2 })
  return { world, log }
}

async function setup() {
  if (shots) await mkdir(shots, { recursive: true })
  page = await browser.newPage({ viewport: { width: 1024, height: 680 }, locale: 'ru-RU', serviceWorkers: 'block' })
  page.setDefaultTimeout(9000)
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', async route => {
    const { origin, pathname } = new URL(route.request().url())
    if (origin !== 'http://127.0.0.1') return route.abort()
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: shell, headers: { 'Content-Security-Policy': csp } })
    if (!/^\/(?:packages\/maker\/[\w-]+\.(?:js|css)|packages\/engine\/vision\.js|desktop\/theme\.css)$/.test(pathname))
      return route.abort()
    const body = await readFile(new URL(pathname.slice(1), root))
    return route.fulfill({ contentType: pathname.endsWith('.js') ? 'text/javascript' : 'text/css', body })
  })
  await page.exposeFunction('parseNP', parse)
  await page.exposeFunction('formatNP', formatLambda)
  const doc = project([])
  const inspection = inspect(doc)
  assert.deepEqual(inspection.errors, [])
  await page.goto('http://127.0.0.1/')
  await page.evaluate(async ({ doc, inspection, params }) => {
    const { openEffects } = await import('/packages/maker/effect-dialog.js')
    const { schema } = inspection
    const root = document.querySelector('#maker')
    const ctx = { root, source: doc, inspection, state: { type: 'Ключ' },
      api: { parse: window.parseNP, format: window.formatNP } }
    const scope = { fields: schema.types.Путник.fields, selfType: 'Путник', params,
      grantedBy: schema.types.Ключ.fields, sourceType: 'Ключ' }
    window.showEffects = value => {
      window.saves = []
      window.untouched = value
      openEffects(ctx, { ...scope, value, category: 'effect', onApply: next => window.saves.push(next) })
    }
    window.loadExpression = async value => {
      const { expression } = await import('/packages/maker/script-controls.js')
      const control = expression(ctx, 'Последствия', value, 'effect', null, { scope: () => scope })
      root.append(control.node)
      window.readExpression = control.read
    }
  }, { doc, inspection, params })
}

async function open(value) {
  await page.evaluate(value => window.showEffects(value), value)
  await modal().locator('[data-effect=kind]:enabled').waitFor()
}

async function close(run) {
  const count = await page.locator('dialog[open]').count()
  await run()
  await page.waitForFunction(n => document.querySelectorAll('dialog[open]').length === n - 1, count)
}
const escape = () => close(() => page.keyboard.press('Escape'))
const save = () => close(() => tool('save').click())
const apply = () => close(() => tool('apply').click())
async function add(kind) {
  await tool('kind').selectOption(kind)
  await tool('add').click()
  await tool('save').waitFor()
}
async function value(mode, data, index = 0) {
  const part = modal().locator('.mk-effect-value').nth(index)
  await part.locator('[data-effect=mode]').selectOption(mode)
  const control = part.locator('[data-effect=value]')
  if (mode === 'field' || mode === 'boolean') await control.selectOption(data)
  else if (data !== undefined) await control.fill(String(data))
}
async function shot(name) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const bad = await modal().evaluate(node => {
    const inspect = selector => [...node.querySelectorAll(selector)].some(n =>
      n.offsetWidth && n.scrollWidth > n.clientWidth + 2)
    const { x, right, y, bottom } = node.getBoundingClientRect()
    return x < 0 || y < 0 || right > innerWidth || bottom > innerHeight ||
      inspect('.mk-modal-body,.mk-modal-foot,.mk-effect-row,.mk-effect-controls,.mk-effect-branch')
  })
  assert.equal(bad, false, 'Прокрутка по горизонтали · ' + name)
  if (shots) await page.screenshot({path:join(shots, name + '.png')})
}

// A single event-loop turn keeps a slow frame from masking a lost key.
async function rapidKeys() {
  const positions = await item(1).locator('[data-effect=inspect]').evaluate(button => {
    button.focus()
    function press(key, modifiers) {
      const code = key.length === 1 ? 'Key' + key.toUpperCase() : key
      const event = new KeyboardEvent('keydown', { key, code, ...modifiers, bubbles: true, cancelable: true })
      document.activeElement.dispatchEvent(event)
      if (document.activeElement.dataset.effect !== 'inspect') return null
      const row = document.activeElement.closest('[data-effect-row]')
      return event.defaultPrevented && row?.textContent.includes('let') ? Number(row.dataset.effectRow) : null
    }
    return [
      press('ArrowUp', { altKey: true }), press('z', { ctrlKey: true }),
      press('y', { ctrlKey: true }), press('z', { ctrlKey: true }),
      press('ArrowDown', { altKey: true }), press('z', { ctrlKey: true }),
      press('z', { ctrlKey: true, shiftKey: true }), press('z', { ctrlKey: true }),
    ]
  })
  assert.deepEqual(positions, [0, 1, 0, 1, 2, 1, 2, 1], 'Фокус следует за let при перестановке и отмене')
}

async function preserve() {
  const commands = original()
  await open(commands)
  await shot('mixed')
  await action(1, 'inspect')
  assert.match(await modal().innerText(), /подпись/)
  await escape()
  await rapidKeys()
  await item(1).locator('button').first().press('Alt+ArrowUp')
  await page.keyboard.press('Control+z')
  assert.equal(await item(0).getAttribute('data-effect-kind'), 'add')
  assert.equal(await item(1).locator('[data-effect=inspect]:focus').count(), 1)
  // Exhaust the history on each side by clicking, then immediately use the keyboard.
  await tool('redo').click()
  await page.keyboard.press('Control+z')
  assert.equal(await item(0).getAttribute('data-effect-kind'), 'add')
  await page.keyboard.press('Control+y')
  await tool('undo').click()
  await page.keyboard.press('Control+y')
  assert.equal(await item(0).getAttribute('data-effect-kind'), 'opaque')
  await page.keyboard.press('Control+z')
  assert.equal(await item(0).getAttribute('data-effect-kind'), 'add')
  await action(2, 'delete')
  assert.equal(await modal().locator('[data-effect-row]').count(), 4)
  await tool('undo').click()
  await tool('redo').click()
  await tool('undo').click()
  await action(4, 'edit')
  await tool('then').click()
  await add('log')
  await value('text', 'Черновик')
  await save()
  await apply()
  await escape()
  await apply()
  assert.deepEqual(await result(), [commands])
  assert.deepEqual(await source(), commands)

  await open(commands)
  await action(0, 'edit')
  await tool('value').fill('')
  await tool('save').click()
  await modal().locator('.mk-form > [role=alert]').filter({ hasText: /введите число/ }).waitFor()
  await tool('value').fill('7')
  await close(() => page.keyboard.press('Control+Enter'))
  assert.equal(await item(0).locator('[data-effect=edit]:focus').count(), 1)
  await escape()
  assert.deepEqual(await result(), [])
  assert.deepEqual(await source(), commands)

  await open(commands)
  await action(0, 'edit')
  await tool('formula').click()
  await modal().getByLabel('Число', { exact: true }).fill('3')
  await shot('nested-formula')
  await close(() => page.keyboard.press('Control+Enter'))
  await save()
  await action(4, 'edit')
  await tool('else').click()
  await add('log')
  await value('text', 'Отбой')
  await save()
  await apply()
  await shot('branch')
  await save()
  await apply()
  const [changed] = await result()
  assert.deepEqual(changed, ['self.силы += 3', ...commands.slice(1, 4), { ...commands[4], else: ["log('Отбой')"] }])
  assert.deepEqual(execute(changed, false).log, ['self.силы привет', 'self.силы 7', 'Отбой'])
  assert.deepEqual(await source(), commands)
  console.log('Смешанный исходник, перестановка, отмена, проверка ввода, формула и вложенные ветки OK')
}

async function author() {
  const text = "Ключ 'Север' \\ <b>проверка</b>"
  await open(undefined)
  await add('set')
  await tool('target').selectOption('self.' + longName)
  assert.equal(await tool('target').locator('[value="self.итог"]').count(), 0)
  await shot('long')
  await tool('target').selectOption('self.напарник.силы')
  assert.match(await modal().innerText(), /self\.напарник != null/)
  await tool('target').selectOption('self.записка')
  await value('text', text)
  await save()
  assert.equal(await item(0).locator('b').count(), 0)
  await add('add')
  await tool('target').selectOption('source.заряд')
  await tool('operator').selectOption('sub')
  await value('field', 'число')
  await save()
  await add('give')
  await tool('target').selectOption('self.отряд')
  await value('field', 'цель')
  await save()
  await add('apply')
  await tool('target').selectOption('цель')
  await tool('name').fill('Дозор')
  await value('number', 0)
  await tool('save').click()
  await modal().locator('.mk-form > [role=alert]').filter({ hasText: /целое число/ }).waitFor()
  await value('number', 2)
  await shot('status')
  await save()
  await add('remove')
  await tool('target').selectOption('цель')
  await modal().getByRole('button', { name: 'Дозор', exact: true }).click()
  await save()
  await add('emit')
  await tool('target').selectOption('цель')
  await tool('name').fill('Прибытие')
  await value('field', 'число')
  await save()
  await add('take')
  await tool('target').selectOption('self.отряд')
  await value('field', 'цель')
  await save()
  await add('if')
  await value('field', 'self.готов')
  await tool('then').click()
  await add('log')
  await value('field', 'self.записка')
  await tool('part').click()
  await value('field', 'source.заряд', 1)
  await shot('journal')
  await save()
  await apply()
  await save()
  await add('link')
  await tool('target').selectOption('source.владелец')
  await value('field', 'цель')
  assert.equal(await tool('value').locator('[value="source"]').count(), 0)
  await shot('owner')
  await save()
  assert.deepEqual(await result(), [])
  await shot('compiled')
  await apply()
  const [commands] = await result()
  assert.equal(commands.length, 9)
  const { world, log } = execute(commands)
  assert.deepEqual(log, [text + ' 1'])
  assert.deepEqual(world.get('ира', 'отряд'), [])
  assert.equal(world.get('лев', 'снято'), 1)
  assert.equal(world.get('лев', 'получено'), 2)
  assert.equal(world.get('ключ', 'владелец'), 'лев')
  assert.ok(world.actions('лев').some(a => a.name === 'Передать'))
  console.log('Девять команд из форм · .npprj, игровой журнал, статус, набор, событие и передача способности OK')
}

async function native() {
  const wrapped = parse('effect', original())
  await open(wrapped)
  await action(4, 'edit')
  await tool('then').click()
  await add('log')
  await value('text', 'self.запас')
  await save()
  await apply()
  await save()
  await apply()
  const [output] = await result()
  const expected = structuredClone(wrapped)
  expected.tree[4].then.push({ log: ['self.запас'] })
  assert.deepEqual(output, expected)
  assert.equal(compileProject(exampleRule(output)).run('ира', 'Передать', { число: 2, цель: 'лев' }).log.at(-1), 'self.запас')

  const commands = ['self.силы = (', { другое: [1, 2] }, 'self.готов = false']
  await open(commands)
  await action(2, 'edit')
  await value('boolean', 'true')
  await save()
  await apply()
  assert.deepEqual(await result(), [[...commands.slice(0, 2), 'self.готов = true']])

  await page.evaluate(commands => window.loadExpression(commands), original())
  await page.locator('[data-visual=effect]').click()
  await action(0, 'edit')
  await value('number', -2.5)
  await save()
  await apply()
  assert.deepEqual(await page.evaluate(() => window.readExpression()), ['self.силы += -2.5', ...original().slice(1)])
  console.log('Вложенное дерево, повреждённая соседняя строка и возврат в стандартное поле Maker OK')
}

try {
  await setup()
  await preserve()
  await author()
  await native()
  assert.deepEqual(errors, [])
  console.log('NP Maker · последствия 1024×680 OK')
} catch (error) {
  console.error(errors)
  if (page && !page.isClosed()) {
    console.error((await page.locator('body').innerText()).slice(-950))
    if (shots) await page.screenshot({path:join(shots, 'failure.png')})
  }
  throw error
} finally {
  await browser.close()
}
