// Hidden Edge, a local Engine and a second seat on an isolated loopback TLS table.
// Screens, check replies and snapshots live only for this run.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { setTimeout as wait } from 'node:timers/promises'
import { page as resource } from '../../../desktop/protocol.js'
import { example } from '../../../desktop/examples.js'
import { createSession } from '../../engine/index.js'
import { buildProject } from '../../project/index.js'
import { createRunnerService } from '../index.js'
import en from '../locales/action-access.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const origin = 'https://runner.invalid'
const html = '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/desktop/theme.css">' +
  '<link rel="stylesheet" href="/packages/runner/style.css"><header></header><main><section id="runner"></section></main>'
const errors = []

async function serve(route) {
  const { pathname, origin: from } = new URL(route.request().url())
  if (from !== origin || pathname === '/favicon.ico') return route.abort()
  if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: html })
  const response = await resource({ url: 'np://desktop' + pathname, method: 'GET' })
  if (!response.ok) { errors.push(pathname); return route.abort() }
  const bytes = Buffer.from(await response.arrayBuffer())
  return route.fulfill({ contentType: response.headers.get('content-type'), body: bytes })
}

async function gear({ page, status, sent, ready, manage, language, guest, settle }) {
  const potion = '[data-sheet-action="Перевязка"]'
  const hero = () => status().view.entities.ira.fields
  const bottles = hero().фляги
  assert.equal(hero().здоровье, hero().максимум)
  await page.locator('[data-panel=gear]').click()
  const b = page.locator(potion)
  const reason = guest ? 'Действие сейчас недоступно. Проверьте условия и ресурсы.' : 'Условия действия не выполнены.'
  const expected = language === 'en' ? en[reason] : reason
  await page.waitForFunction(([selector, text]) => {
    const b = document.querySelector(selector)
    return b?.disabled && b.dataset.npHint === text && b.getAttribute('aria-description')?.includes(text)
  }, [potion, expected])
  // Scrolling dismisses a tooltip. Bring the row into view before hovering.
  await b.scrollIntoViewIfNeeded()
  await page.mouse.move(1, 1)
  await settle()
  await b.hover()
  await page.locator('#np-hint').waitFor()
  assert.equal(await page.locator('#np-hint').textContent(), expected)
  assert.doesNotMatch(await page.locator('.np-sheet-result').innerText(), /types\.|\.when|self\./)
  const rect = await b.boundingBox()
  await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2)
  assert.ok(await b.evaluate(button => button !== document.activeElement))
  assert.equal(sent.length, 0)
  assert.equal(hero().фляги, bottles)
  await manage({ kind: 'set', actor: 'ira', field: 'здоровье', value: 15 })
  await ready(potion)
  await b.click()
  // The campaign removes the row with the last bottle.
  await b.waitFor({ state: 'detached' })
  assert.equal(hero().здоровье, hero().максимум)
  assert.equal(hero().фляги, bottles - 1)
  assert.deepEqual(sent.map(c => c.action), ['Перевязка'])
  await page.keyboard.press('Escape')

  // A sheet can also open a picker without a preselected item.
  await manage({ kind: 'action', actor: 'ira', action: 'Заговорить', args: {} })
  await manage({ kind: 'action', actor: 'ira', action: 'Согласие', args: {} })
  await manage({ kind: 'route', actor: 'ira', action: 'Идти', args: { x: 19, y: 47 } })
  await page.locator('[data-panel=path]').click()
  await page.locator('[data-sheet-action="Вызов"]').click()
  await page.locator('[data-target=sentinel]').click()
  await ready('[data-runner=confirm]')
  assert.equal(sent.length, 1)
}

async function relay({ page, status, sent, ready, guest }) {
  const next = '[data-runner=endTurn]', team = '[data-runner=endTeam]'
  await ready(next)
  if (guest) {
    const all = page.locator(team)
    assert.ok(await all.evaluate(b => b.disabled && b.dataset.npHint && b.dataset.npHint === b.getAttribute('aria-description')))
  } else {
    await page.locator(team).click()
    await page.locator('[data-runner=confirmTeam]').waitFor()
    await page.keyboard.press('Escape')
    assert.equal(sent.length, 0)
  }
  await page.keyboard.press('Escape')
  await page.locator('.rn-sheet[data-actor-id=""]').waitFor()
  await page.keyboard.press('t')
  await page.waitForFunction(() => document.querySelector('.rn-sheet[data-actor-id="lev"],.rn-waiting'))
  assert.deepEqual(sent.map(c => [c.kind, c.actor]), [['endTurn', 'ira']])
  assert.equal(status().view.turns.current, 'lev')
}

async function run(browser, guest, language, story = 'arena') {
  const build = buildProject(await example(story))
  const engine = createSession(build, { seed: 1 })
  const host = createRunnerService(), actor = guest ? createRunnerService() : host
  const checks = [], sent = []
  const page = await browser.newPage({ serviceWorkers: 'block', locale: language,
    viewport: guest ? { width: 1024, height: 680 } : { width: 1366, height: 768 } })
  page.on('pageerror', e => errors.push(e.message))
  page.setDefaultTimeout(6500)
  const status = () => actor.status()
  const push = () => page.evaluate(s => window.publish(s), status())
  const settle = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const quick = '[data-action="Стойка"]', side = '[data-offer="Стойка"]'
  const context = '[data-context-action="Стойка"]', confirm = '[data-runner="confirm"]'
  const ready = selector => page.locator(selector + ':enabled').waitFor({ state: 'attached' })
  const count = () => checks.filter(c => c.action === 'Стойка').length
  async function disabled(selector, expected, label = 'Стойка') {
    await page.waitForFunction(([selector, text, label]) => {
      const b = document.querySelector(selector)
      return b?.disabled && b.dataset.npHint === text && b.getAttribute('aria-label') === label &&
        b.getAttribute('aria-description')?.includes(text)
    }, [selector, expected, label])
  }
  async function manage(command) {
    const reply = await host.dispatch(command)
    assert.ok(reply.ok, reply.message)
    const timeout = Date.now() + 5000
    while (status().view.revision !== reply.view.revision) {
      if (Date.now() > timeout) assert.fail('Outdated guest')
      await wait(10)
    }
    await push()
    await settle()
  }
  let release
  try {
    host.open(engine, build)
    if (guest) {
      const password = randomUUID()
      const { endpoint } = await host.host({ host: '127.0.0.1', port: 0, password })
      const seat = await actor.join({ ...endpoint, name: 'Лея', password })
      const result = await host.dispatch({ kind: 'assign', actor: 'ira', player: seat.me })
      assert.ok(result.ok)
      for (let i = 0; i < 250 && !status().view.entities.ira?.controlled; i++) await wait(10)
      assert.ok(status().view.entities.ira?.controlled)
    }
    const before = engine.save()
    await page.route('**/*', serve)
    await page.exposeFunction('checkCommand', async command => {
      checks.push(command)
      const result = await actor.check(command)
      if (command.action === 'Стойка' && !result.ok && !release)
        await new Promise(resolve => { release = resolve })
      return result
    })
    await page.exposeFunction('sendCommand', async command => {
      sent.push(command)
      return { result: await actor.dispatch(command), state: status() }
    })
    await page.goto(origin)
    await page.evaluate(async ({ state, language }) => {
      const { installHints } = await import('/desktop/hints.js')
      installHints()
      const { setLanguage } = await import('/packages/runner/locale.js')
      const { profileName, actionKey, writeKeys } = await import('/packages/runner/ui/bindings.js')
      const { mountRunner } = await import('/packages/runner/view.js')
      document.documentElement.dataset.npTheme = language === 'en' ? 'night' : 'classic'
      setLanguage(language)
      const ira = state.view.entities.ira
      if (state.view.turns.current === 'ira' && ira.actions.some(a => a.name === 'Стойка')) {
        const binding = name => actionKey(state.view, ira, ira.actions.find(a => a.name === name))
        writeKeys(state.view.role, { [binding('Стойка')]: 'KeyB', [binding('Выстрел')]: 'KeyV' },
          localStorage, profileName(state))
      }
      window.publish = next => { state = next; window.runner.update(next) }
      window.runner = mountRunner(document.querySelector('#runner'), {
        status: async () => state, check: window.checkCommand,
        dispatch: async command => {
          const value = await window.sendCommand(command)
          window.publish(value.state)
          return value.result
        },
      })
    }, { state: status(), language })
    await page.locator('.rn-game').waitFor()
    if (story !== 'arena') {
      const exercise = story === 'expedition' ? gear : relay
      await exercise({ page, status, sent, ready, manage, language, guest, settle })
      await page.evaluate(() => window.runner.destroy())
      console.log(language, guest ? 'TLS player' : 'GM', story, 'OK')
      return
    }
    await ready(quick)
    await page.locator('.rn-side-tab[data-tab=actions]').click()
    await ready(side)
    assert.equal(await page.locator(side).getAttribute('aria-label'), 'Стойка')
    assert.equal(await page.locator(quick).getAttribute('aria-label'), 'Стойка')
    assert.ok(checks.every(c => c.kind === 'action' && ['Выстрел', 'Клинок', 'Стойка'].includes(c.action)))
    assert.deepEqual(checks.find(c => c.action === 'Стойка').args, {})
    assert.equal(count(), 1)
    for (let i = 0; i < 4; i++) await push()
    const fire = '[data-action="Выстрел"]', turn = '[data-runner=endTurn]'
    const self = page.locator('[data-cell="4,7"]'), lev = page.locator('[data-cell="10,7"]')
    await ready(fire)
    assert.deepEqual(checks.filter(c => c.action === 'Выстрел').map(c => c.args), [{ цель: 'lev' }])
    if (guest) {
      // The card being inspected is not the actor. Both advertised keys must work.
      for (const key of ['v', '2']) {
        await lev.click()
        await page.locator('.rn-sheet[data-actor-id=lev]').waitFor()
        assert.match(await page.locator(fire).getAttribute('aria-description'), /V.*2/)
        await page.keyboard.press(key)
        await ready('[data-target=lev]')
        await page.locator('.rn-sheet[data-actor-id=ira]').waitFor({ state: 'attached' })
        await page.keyboard.press('Escape')
      }
    }
    await lev.click({ button: 'right' })
    await page.locator('[data-context-action="Выстрел"]:enabled').click()
    const above = page.locator('[data-runner=confirmTarget]')
    await above.waitFor()
    await ready('[data-runner=confirmTarget]')
    await page.waitForFunction(() => {
      const row = document.querySelector('[data-target=ira]')
      return row?.disabled && row.dataset.npHint && row.getAttribute('aria-description') === row.dataset.npHint
    })
    await self.click()
    await page.waitForFunction(() => {
      const a = document.querySelector('[data-runner=confirmTarget]'), b = document.querySelector('[data-runner=confirm]')
      return a?.disabled && b?.disabled && a.dataset.npHint === b.dataset.npHint && a.dataset.npHint === a.getAttribute('aria-description')
    })
    await above.hover()
    await page.locator('#np-hint').waitFor()
    assert.equal(await page.locator('#np-hint').textContent(), await above.getAttribute('aria-description'))
    assert.doesNotMatch(await above.getAttribute('aria-description'), /Enter|types\./)
    await page.locator('[data-target=lev]').click()
    await ready('[data-runner=confirmTarget]')
    assert.match(await above.getAttribute('data-np-hint'), /Enter/)
    assert.equal(checks.filter(c => c.action === 'Выстрел').length, 2)
    assert.ok(await page.locator(turn).evaluate(b => b.disabled && b.dataset.npHint.includes('Esc')))
    await page.keyboard.press('t')
    await settle()
    assert.equal(sent.length, 0)
    await page.keyboard.press('Escape')
    await ready(turn)
    await page.locator('.rn-side-tab[data-tab=actions]').click()
    await self.click({ button: 'right' })
    await ready(context)
    await page.locator(context).click()
    await ready(confirm)
    await page.keyboard.press('Escape')
    await page.locator(side).click()
    await ready(confirm)
    await page.keyboard.press('Escape')
    await page.keyboard.press('4')
    await ready(confirm)
    await page.keyboard.press('Escape')
    await page.keyboard.press('b')
    await ready(confirm)
    assert.equal(count(), 1)
    assert.deepEqual(engine.save(), before)
    await page.locator(confirm).click()
    const checking = language === 'en' ? 'Checking…' : 'Проверка…'
    await disabled(quick, checking)
    const info = page.locator('[data-describe="Стойка"]')
    await info.press('Enter')
    await page.locator('.rn-description .rn-negative').waitFor()
    assert.ok(await page.locator('.rn-description [aria-pressed=true]').evaluate(b =>
      b.dataset.npHint && b.dataset.npHint === b.getAttribute('aria-label')))
    for (let i = 0; i < 250 && !release; i++) await wait(10)
    assert.ok(release)
    release()
    const ru = guest ? 'Действие сейчас недоступно. Проверьте условия и ресурсы.' : 'Условия действия не выполнены.'
    const denial = language === 'en' ? en[ru] : ru
    await disabled(quick, denial)
    await disabled(side, denial)
    assert.equal(await page.locator('.rn-description .rn-negative').innerText(), denial)
    await page.keyboard.press('Escape')
    await page.locator(quick).hover()
    const hint = page.locator('#np-hint')
    await hint.waitFor()
    assert.equal(await hint.textContent(), denial)
    assert.equal(await page.locator('[title]').count(), 0)
    await self.click({ button: 'right' })
    await disabled(context, denial)
    await page.keyboard.press('Escape')
    const after = engine.save()
    for (const key of ['4', 'b']) {
      await page.keyboard.press(key)
      await settle()
      assert.equal(await page.locator('form.rn-picker').count(), 0)
    }
    assert.equal(count(), 2)
    assert.equal(sent.length, 1)
    const none = 'Нет доступных целей для этого действия.'
    const unavailable = language === 'en' ? en[none] : none
    await disabled(fire, unavailable, 'Выстрел')
    await disabled('[data-offer="Выстрел"]', unavailable, 'Выстрел')
    await lev.click({ button: 'right' })
    await page.locator('[data-context-action="Выстрел"]:disabled').waitFor()
    await page.keyboard.press('Escape')
    for (const key of ['v', '2']) {
      await page.keyboard.press(key)
      await settle()
      assert.equal(await page.locator('form.rn-picker').count(), 0)
    }
    assert.equal(checks.filter(c => c.action === 'Выстрел').length, 4)
    assert.deepEqual(engine.save(), after)
    await page.locator(turn).click()
    await ready(quick)
    await ready(fire)
    assert.equal(count(), 3)
    assert.equal(sent[1].kind, 'endTurn')
    if (guest) {
      await manage({ kind: 'mode', mode: 'Duel' })
      await manage({ kind: 'endTurn', actor: 'ira' })
      const turn = language === 'en' ? 'Current turn · Лев' : 'Сейчас ходит Лев'
      await disabled(quick, turn)
      await self.click({ button: 'right' })
      await disabled(context, turn)
      await page.keyboard.press('Escape')
      await manage({ kind: 'pause', paused: true })
      assert.equal(await page.locator(quick).count(), 0)
      await manage({ kind: 'pause', paused: false })
      await manage({ kind: 'assign', actor: 'ira', player: null })
      assert.equal(await page.locator(quick).count(), 0)
      await page.keyboard.press('4')
      assert.equal(await page.locator('form.rn-picker').count(), 0)
    }
    assert.equal(sent.length, 2)
    assert.equal(sent[0].action, 'Стойка')
    await page.evaluate(() => window.runner.destroy())
    console.log(language, guest ? 'TLS player' : 'GM', checks.length, 'checks, stance and endTurn')
  } catch (error) {
    console.error(language, guest ? 'TLS player' : 'GM', checks.map(cmd => cmd.action),
      await page.evaluate(() => ({
        buttons: [...document.querySelectorAll('[data-action],[data-context-action],[data-runner="confirm"]')]
          .map(b => [b.dataset.action ?? b.dataset.contextAction ?? 'confirm', b.disabled, b.dataset.npHint]),
        notice: document.querySelector('.rn-toast')?.textContent,
      })))
    throw error
  } finally {
    release?.()
    await page.close()
    if (guest) await actor.close()
    await host.close()
  }
}

const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true,
  args: ['--disable-background-networking', '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND'] })
try {
  for (const language of ['ru', 'en']) for (const guest of [false, true]) {
    await run(browser, guest, language)
    await run(browser, guest, language, 'expedition')
    if (language === 'ru') await run(browser, guest, language, 'relay')
  }
  assert.deepEqual(errors, [])
} finally {
  if (errors.length) console.error(errors)
  await browser.close()
}
