// Real Web practice and a guest over TLS. Keep captures optional and out of the sources.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import { serveRunner } from '../../../web/server.js'
import { example } from '../../../desktop/examples.js'
import { buildProject } from '../../project/index.js'
import { createRunnerService } from '../index.js'
import { createSession } from '../../engine/index.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const hand = '[data-runner=endTurn]', whole = '[data-runner=endTeam]'
const cue = '.rn-turn-cue:not([hidden])'
const latest = '.rn-log-row.rn-turn-highlight[aria-current=true]'
const cell = (x, y) => '[data-cell="' + x + ',' + y + '"]'
const confirm = '[data-runner=confirm]:enabled'
const endpoint = name => r => r.url().endsWith('/api/' + name)
let folder

// Reuse the same isolated Web profile, network policy and command checks in the guide.
export async function withTurnBrowser(run) {
  const errors = []
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true, args: [
    '--disable-background-networking', '--disable-sync', '--disable-component-update', '--disable-extensions',
    '--no-default-browser-check', '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
  ] })
  try {
    await run((server, options) => client(browser, errors, server, options))
    assert.deepEqual(errors, [])
  } finally { await browser.close() }
}

async function client(browser, errors, server, { narrow = false, lang = 'ru', reduced = false } = {}) {
  const page = await browser.newPage({ serviceWorkers: 'block', locale: lang, reducedMotion: reduced ? 'reduce' : 'no-preference',
    viewport: narrow ? { width: 1024, height: 680 } : { width: 1366, height: 768 } })
  page.setDefaultTimeout(7500)
  page.on('pageerror', e => errors.push(e.message))
  await page.route(url => url.origin !== new URL(server.url).origin, route => route.abort())
  await page.addInitScript(language => localStorage.setItem('np.runner.language.v1', language), lang)
  const sent = []
  page.on('request', request => { if (endpoint('dispatch')(request)) sent.push(request.postDataJSON()) })
  const at = selector => page.locator(selector).first()
  const click = selector => at(selector).click()
  const see = selector => at(selector).waitFor()
  const key = value => page.keyboard.press(value)
  async function shot(name) {
    if (!process.env.TURN_QA) return
    if (!folder) {
      await mkdir(process.env.TURN_QA, { recursive: true })
      folder = await mkdtemp(join(process.env.TURN_QA, 'run-'))
    }
    await page.mouse.move(2, 2)
    await page.screenshot({ path: join(folder, name + '.png') })
  }
  async function exchange(name, run) {
    const [response] = await Promise.all([page.waitForResponse(endpoint(name)), run()])
    assert.equal(response.status(), 200)
    return response.json()
  }
  async function dispatch(run) {
    const { result } = await exchange('dispatch', run)
    assert.ok(result.ok, result.message)
    assert.ok(!result.duplicate)
    await page.locator('.rn-game[aria-busy=true]').waitFor({ state: 'detached' })
    return result
  }
  return { page, at, click, see, key, shot, sent, exchange, dispatch }
}

async function room(openPage, story, exercise, options) {
  const host = createRunnerService(), other = createRunnerService()
  let server, tab
  try {
    const build = buildProject(await example(story))
    host.open(createSession(build, { seed: 1 }), build)
    const password = randomUUID()
    const { endpoint } = await host.host({ host: '127.0.0.1', port: 0, name: 'Мастер', password })
    const { me: second } = await other.join({ ...endpoint, name: 'Второй', password })
    server = await serveRunner({ port: 0, desktopPort: endpoint.port, returnWindowMs: 200 })
    tab = await openPage(server, options)
    const { page, at, click, exchange } = tab
    await page.goto(server.url + '?join=' + endpoint.port)
    await at('.rn-overlay input[name=name]').fill('Первый')
    await at('.rn-overlay input[name=password]').fill(password)
    const { status: guest } = await exchange('join', () => click('[data-runner=join]'))
    assert.equal(guest.view.role, 'player')
    // The host may have delegated. Always inspect the current GM's projection.
    const view = () => host.status().view.role === 'gm' ? host.status().view : other.status().view
    async function sync(revision = view().revision) {
      await page.waitForFunction(rev => document.querySelector('.rn-footer .rn-push')?.textContent.endsWith('/ ' + rev), revision)
      const deadline = Date.now() + 5000
      for (const seat of [host, other]) {
        while (seat.status().view?.revision !== revision && Date.now() < deadline) await wait(10)
        assert.equal(seat.status().view.revision, revision)
      }
      return revision
    }
    async function send(client, command) {
      const result = await client.dispatch(command)
      assert.ok(result.ok, result.message)
      return sync(client.status().view.revision)
    }
    await send(host, { kind: 'assign', actor: 'ira', player: guest.me })
    await exercise({ ...tab, view, sync, second, first: guest.me, host: cmd => send(host, cmd), other: cmd => send(other, cmd) })
  } finally {
    await tab?.page.context().close()
    await server?.close()
    other.close()
    host.close()
  }
}

async function practice(openPage, story, exercise, options) {
  const server = await serveRunner({ port: 0, returnWindowMs: 200 })
  let tab
  try {
    tab = await openPage(server, options)
    await tab.page.goto(server.url)
    await tab.click('[data-story=' + story + ']')
    await tab.exchange('practice', () => tab.click('[data-operation=practice]'))
    await tab.see(hand)
    await exercise(tab)
  } finally {
    await tab?.page.context().close()
    await server.close()
  }
}

async function readResult({ at, key, see }, tag) {
  const link = at(cue + ' .rn-cue-actions button')
  await link.focus()
  await key('Tab')
  await key('Shift+Tab')
  await see(cue + ' .rn-cue-actions button:first-child:focus')
  await key('Enter')
  await see(latest + ':focus')
  assert.equal(await at(latest + ' .rn-turn-tag').innerText(), tag)
  assert.ok(await at(latest).evaluate(row => {
    const rect = row.getBoundingClientRect()
    const area = row.closest('.rn-entries').getBoundingClientRect()
    return rect.bottom > area.top && rect.top < area.bottom
  }))
}

async function outpost(tab, reduced) {
  const { at, click, dispatch, key, see, sent, shot } = tab
  const label = reduced ? 'outpost-reduced' : 'outpost'
  assert.equal(await at(hand).getAttribute('aria-label'), 'Передать ход · Лев')
  assert.equal(await at(whole).getAttribute('aria-label'), 'Завершить ход команды')
  await shot(label + '-start')
  await dispatch(() => click(hand))
  await see(hand + '[data-turn=team]')
  assert.equal(await at(hand).getAttribute('aria-label'), 'Завершить ход команды')
  await wait(400) // A deliberate second turn after the double-click guard.
  await dispatch(() => click(hand))
  await see(cue + '[data-phase=waiting]')
  const started = Date.now()
  assert.match(await at(cue + ' [role=status]').innerText(), /Автоматический ход.*Отряд противника/s)
  assert.equal(await at(cue + ' .rn-wait-count').getAttribute('aria-hidden'), 'true')
  assert.equal(await at(cue + ' .rn-wait-progress').isVisible(), !reduced)
  if (reduced) {
    for (const selector of ['.rn-waiting .rn-entity-name', '.rn-hero.rn-turn .rn-hero-title']) {
      const label = at(selector)
      assert.match(await label.innerText(), /Отряд противника/)
      assert.ok(await label.evaluate(e => e.scrollHeight <= e.clientHeight + 1 && e.scrollWidth <= e.clientWidth + 1))
    }
  }
  await shot(label + '-waiting')
  await key('t')
  await see(cue + '[data-phase=mine]')
  const elapsed = Date.now() - started
  assert.ok(elapsed >= 3000 && elapsed <= 5000, 'Пауза ответа в миллисекундах — ' + elapsed)
  assert.deepEqual(sent.map(c => [c.kind, c.actor]), [['endTurn', 'ira'], ['endTeam', 'lev']])
  assert.equal(await at(cue).locator('.rn-turn-event').count(), 2)
  assert.match(await at(cue).innerText(), /Лев.*14 → 8.*Рана/s)
  await shot(label + '-answer')
  await readResult(tab, 'Ответ противника')
  assert.equal(await at(latest + '.rn-foreign.rn-answered').locator('.rn-turn-event').count(), 2)
  await shot(label + '-log')
  console.log('Заслон · ' + elapsed + ' мс · ' + (reduced ? 'без движения' : 'обычный вид'))
}

async function arena(tab) {
  const { at, click, dispatch, see, sent, shot } = tab
  await dispatch(() => click(hand))
  await see(cue + '[data-phase=mine]')
  const message = await at(cue).innerText()
  assert.match(message, /Your turn again.*Ира.*Round 2/s)
  assert.doesNotMatch(message, /Ориентир|Нажмите/)
  assert.deepEqual(sent.map(c => c.kind), ['endTurn'])
  await shot('arena-answer')
  await readResult(tab, 'Turn returned')
  assert.match(await at(latest + ' .rn-turn-next').innerText(), /Ира.*Round 2/s)
  await shot('arena-log')
  console.log('Арена · повторный ход того же героя · EN')
}

async function cancelAndPass({ at, click, key, see, sent, dispatch }) {
  await click(whole)
  await see('[data-runner=confirmTeam]')
  await key('t')
  await key('Escape')
  await at('[data-runner=confirmTeam]').waitFor({ state: 'hidden' })
  assert.equal(sent.length, 0)
  await dispatch(() => key('t'))
  await see(hand + '[data-turn=team]')
  assert.deepEqual(sent.map(c => [c.kind, c.actor]), [['endTurn', 'ira']])
  await at(cue + ' button').focus()
  await wait(3800) // The ordinary one-line result closes after 3600 ms without focus.
  assert.ok(await at(cue + ' button:focus').isVisible())
  console.log('Два дозора · модальное окно, отмена и немедленная передача')
}

async function relay(tab) {
  const { host, other, second, at, see, key, sent, shot, dispatch, view, sync } = tab
  await host({ kind: 'assign', actor: 'lev', player: second })
  await see(whole + ':disabled')
  assert.equal(await at(hand).getAttribute('aria-label'), 'Передать ход · Лев')
  assert.match(await at(whole).getAttribute('aria-description'), /других игроков/)
  await shot('relay-start')
  await dispatch(() => at(hand).dblclick())
  await see('.rn-waiting')
  assert.match(await at('.rn-waiting').innerText(), /Лев/)
  await key('t')
  await sync()
  assert.equal(view().turns.current, 'lev')
  await shot('relay-wait')
  await other({ kind: 'endTeam', actor: 'lev' })
  await see(cue + '[data-phase=other]')
  assert.match(await at(cue).innerText(), /Нина/)
  await readResult(tab, 'Чужой ход')
  await shot('relay-answer')
  await host({ kind: 'hide', actor: 'nina', hidden: true })
  assert.doesNotMatch(await at('.rn-log').textContent(), /Нина/)
  assert.match(await at('.rn-waiting').innerText(), /Другой участник/)
  assert.equal(await at(latest).count(), 0)
  assert.doesNotMatch(await at('.rn-game').innerText(), /Ожидание ведущего|Ожидайте ведущего/)
  assert.deepEqual(sent.map(c => [c.kind, c.actor]), [['endTurn', 'ira']])
  await shot('relay-hidden')
  console.log('Два дозора · два игрока · чужой ход и скрытая фигура')
}

async function route(tab) {
  const { host, other, second, at, see, key, click, view, sent, shot, dispatch, sync } = tab
  const destination = cell(14, 47)
  await host({ kind: 'delegate', player: second })
  await see(cell(12, 47) + '.rn-mine')
  await click('[data-action="Идти"]')
  await click(destination)
  await see(confirm)
  assert.match(await at('.rn-preview').innerText(), /Силы 2/)
  const before = view().entities.ira.position
  const revision = await other({ kind: 'paint', cells: [{ x: 14, y: 47 }], cost: 2 })
  await see('[data-runner=confirm]:disabled')
  assert.match(await at('.rn-preview').innerText(), /Цена прохода изменилась/)
  await shot('route-invalid')
  await at(destination).dblclick()
  await see(confirm)
  assert.match(await at('.rn-preview').innerText(), /Силы 3/)
  assert.equal(sent.length, 0)
  assert.deepEqual(view().entities.ira.position, before)
  await shot('route-quoted')
  await dispatch(() => at(destination).dblclick())
  await sync()
  assert.deepEqual(sent.map(c => [c.kind, c.actor, c.action, c.args, c.revision]),
    [['route', 'ira', 'Идти', { x: 14, y: 47 }, revision]])
  assert.deepEqual(view().entities.ira.position, { x: 14, y: 47 })
  await see(destination + '.rn-mine')
  await click('[data-action="Идти"]')
  await click(cell(12, 47))
  await see(confirm)
  await click(cell(11, 47))
  await see(confirm)
  assert.match(await at('.rn-preview').innerText(), /11, 47/)
  await other({ kind: 'assign', actor: 'ira', player: null })
  assert.equal(await at(confirm).count(), 0)
  await key('Enter')
  assert.equal(sent.length, 1)
  assert.deepEqual(view().entities.ira.position, { x: 14, y: 47 })
  console.log('Северный тракт · цена 2 → 3 · одна команда · смена цели и отзыв управления')
}

// Hold an actual successful quote, without replacing the host response.
// Once rights or terrain change, even a late success cannot confirm a move.
async function lateQuote({ page, host, other, second, at, see, click, view, sent, key }) {
  await host({ kind: 'delegate', player: second })
  await see(cell(12, 47) + '.rn-mine')
  await click('[data-action="Идти"]')
  const url = new URL('/api/check', page.url()).href
  const quoted = r => r.request().url() === url && r.request().postDataJSON().kind === 'route'
  let resume, ready
  const gate = new Promise(resolve => { resume = resolve })
  const held = new Promise(resolve => { ready = resolve })
  await page.route(url, async route => {
    if (!quoted(route)) return route.continue()
    const response = await route.fetch()
    ready(await response.json())
    await gate
    try { await route.fulfill({ response }) }
    finally { await response.dispose() }
  })
  try {
    await at(cell(14, 47)).dblclick()
    const quote = await Promise.race([held, wait(5000, null, { ref: false })])
    assert.equal(quote?.result?.ok, true)
    assert.equal(quote.result.costs[0].amount, 2)
    await other({ kind: 'paint', cells: [{ x: 14, y: 47 }], cost: 2 })
    const answer = page.waitForResponse(quoted)
    resume()
    await (await answer).finished()
    await page.waitForFunction(() => document.querySelector('.rn-preview')?.textContent.includes('Цена прохода изменилась'))
    await key('Enter')
    assert.equal(await at(confirm).count(), 0)
    assert.deepEqual(sent, [])
    assert.deepEqual(view().entities.ira.position, { x: 12, y: 47 })
    console.log('Северный тракт · опоздавший положительный ответ не разрешил движение')
  } finally { resume() }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await withTurnBrowser(async openPage => {
    await practice(openPage, 'relay', cancelAndPass, { narrow: true })
    await practice(openPage, 'arena', arena, { lang: 'en' })
    for (const reduced of [false, true]) {
      await practice(openPage, 'outpost', tab => outpost(tab, reduced), { reduced, narrow: reduced })
    }
    await room(openPage, 'relay', relay, { narrow: true })
    await room(openPage, 'expedition', route)
    await room(openPage, 'expedition', lateQuote)
  })
}
