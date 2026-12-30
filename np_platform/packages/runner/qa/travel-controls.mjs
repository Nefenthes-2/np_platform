// Реальный Web → TLS → ведущий. Удерживаем только выбранный HTTP-запрос
// своей страницы. Ни позицию, ни результаты проверок браузеру не подменяем.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { once } from 'node:events'
import { connect, createServer } from 'node:net'
import { createRequire } from 'node:module'
import { setTimeout as wait } from 'node:timers/promises'
import { createSession } from '../../engine/index.js'
import { buildProject } from '../../project/index.js'
import { serveRunner } from '../../../web/server.js'
import { createRunnerService } from '../index.js'

function hasPrediction(e) {
  const shape = document.documentElement.dataset.npShape
  return shape === 'square' || shape === 'hex'
    ? getComputedStyle(e).outlineStyle === 'none' && getComputedStyle(e, '::after').backgroundImage.includes('repeating-linear-gradient')
    : getComputedStyle(e).outlineStyle === 'dashed'
}

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const source = JSON.parse(await readFile(new URL('../../../examples/travel-five.json', import.meta.url), 'utf8'))
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true, args: [
  '--disable-background-networking', '--disable-sync', '--disable-component-update', '--disable-extensions',
  '--no-default-browser-check', '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
] })
const cell = (x, y) => '[data-cell="' + x + ',' + y + '"]'
const confirm = '[data-runner="confirm"]:enabled'
const walk = (x, y) => ({ kind: 'action', actor: 'p2', action: 'Walk', args: { x, y } })

// Для одного сценария размыкаем только тестовую пару TCP. Содержимое
// остаётся зашифрованным. Ведущий и второй игрок продолжают партию.
async function localLink(port) {
  const sockets = new Set()
  const server = createServer(client => {
    const host = connect({ host: '127.0.0.1', port })
    for (const [from, to] of [[client, host], [host, client]]) {
      sockets.add(from)
      from.on('error', () => from.destroy())
      from.on('close', () => { sockets.delete(from); to.destroy() })
      from.pipe(to)
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const cut = () => { for (const socket of sockets) socket.destroy() }
  return { port: server.address().port, cut, close() { cut(); server.close() } }
}

async function room(project, exercise) {
  const gm = createRunnerService(), other = createRunnerService()
  const pending = new Set(), errors = [], commands = [], checks = []
  const page = await browser.newPage({ locale: 'ru-RU', viewport: { width: 1366, height: 768 }, serviceWorkers: 'block' })
  page.setDefaultTimeout(9000)
  const see = selector => page.locator(selector).first().waitFor({ state: 'visible' })
  const click = selector => page.locator(selector).first().click()
  const key = name => page.keyboard.press(name)
  const status = () => gm.status().view
  const settle = () => page.locator('.rn-game[aria-busy=true]').waitFor({ state: 'detached' })
  const synced = async () => {
    const revision = status().revision
    await page.waitForFunction(rev => document.querySelector('.rn-footer .rn-push')?.textContent.endsWith('/ ' + rev), revision)
    const deadline = Date.now() + 5000
    while (other.status().view?.revision !== revision && Date.now() < deadline) await wait(10)
    assert.equal(other.status().view.revision, revision)
    return revision
  }
  async function send(client, cmd) {
    const result = await client.dispatch(cmd)
    assert.ok(result.ok, result.message)
    return synced()
  }
  const gmSend = cmd => send(gm, cmd)
  const rival = cmd => send(other, cmd)
  const point = async (x, y) => {
    const rect = await page.locator(cell(x, y)).boundingBox()
    return [rect.x + rect.width / 2, rect.y + rect.height / 2]
  }
  const dispatch = async run => {
    const [response] = await Promise.all([page.waitForResponse(r => r.url().endsWith('/api/dispatch')), run()])
    const reply = (await response.json()).result
    await synced()
    await settle()
    assert.ok(reply.ok, reply.message)
    assert.ok(!reply.duplicate)
    return response.request().postDataJSON()
  }
  async function hold(method, run) {
    const url = new URL('/api/' + method, page.url()).href
    let release
    const gate = new Promise(resolve => { release = resolve })
    pending.add(release)
    await page.route(url, async route => {
      if (await gate === 'drop') await route.abort()
      else await route.continue()
    }, { times: 1 })
    const [request] = await Promise.all([page.waitForRequest(url), run()])
    return { cmd: request.postDataJSON(), drop() {
      release('drop')
      pending.delete(release)
    }, async resume({ held = false } = {}) {
      release()
      pending.delete(release)
      const response = await request.response()
      assert.equal(response.status(), 200)
      const reply = (await response.json()).result
      if (method === 'dispatch') {
        await synced()
        // While held, a second intentional request can already own aria-busy.
        // Waiting for idle here would deadlock that request's release.
        if (!held) await settle()
      }
      return reply
    } }
  }
  const faceAt = async (sx, sy, x, y) => {
    await see(cell(sx, sy) + '.rn-mine[data-predicted="' + x + ',' + y + '"]')
    assert.equal(await page.locator(cell(sx, sy) + ' .rn-portrait').evaluate(hasPrediction), true)
    await page.waitForFunction(([from, to]) => {
      const face = document.querySelector(from + ' .rn-portrait')?.getBoundingClientRect()
      const dest = document.querySelector(to)?.getBoundingClientRect()
      return face && dest && Math.abs(face.x + face.width / 2 - dest.x - dest.width / 2) < 3 &&
        Math.abs(face.y + face.height / 2 - dest.y - dest.height / 2) < dest.height * .15
    }, [cell(sx, sy), cell(x, y)])
  }
  let server, link
  try {
    const build = buildProject(project)
    gm.open(createSession(build, { seed: 903 }), build)
    const password = randomUUID()
    const { endpoint } = await gm.host({ host: '127.0.0.1', port: 0, name: 'Мастер', password })
    const { me: second } = await other.join({ ...endpoint, name: 'Второй', password })
    if (exercise === disconnect) link = await localLink(endpoint.port)
    const port = link?.port ?? endpoint.port
    server = await serveRunner({ port: 0, desktopPort: port, returnWindowMs: 200 })
    await page.route(u => u.origin !== new URL(server.url).origin, route => route.abort())
    page.on('pageerror', e => errors.push(e.message))
    page.on('request', r => {
      // The action panel also asks about Signal on every new revision.
      // Keep every movement check, including an unexpected probe or route.
      if (r.url().endsWith('/api/check')) {
        const cmd = r.postDataJSON()
        if (cmd.action !== 'Signal' || cmd.kind !== 'action') checks.push(cmd)
      }
      if (r.url().endsWith('/api/dispatch')) commands.push(r.postDataJSON())
    })
    page.on('response', r => { if (!r.ok()) errors.push(r.status() + ' ' + new URL(r.url()).pathname) })
    await page.goto(server.url + '?join=' + port)
    assert.deepEqual(errors, [])
    await page.locator('.rn-overlay input[name="name"]').fill('Первый')
    await page.locator('.rn-overlay input[name="password"]').fill(password)
    const joined = page.waitForResponse(r => r.url().endsWith('/api/join'))
    await click('[data-runner="join"]')
    const { status: guest } = await (await joined).json()
    assert.equal(guest.view.role, 'player')
    await gmSend({ kind: 'assign', actor: 'p1', player: guest.me })
    await gmSend({ kind: 'assign', actor: 'p2', player: second })
    await see(cell(2, 2) + '.rn-mine')
    assert.equal(await page.locator('[data-runner=endTurn]').count(), 0)
    await key('t')
    await exercise({ page, see, click, key, status, synced, dispatch, gmSend, rival, hold, faceAt, point,
      me: guest.me, checks, commands, cut: link?.cut })
    assert.deepEqual(errors, [])
    assert.equal(await page.locator('[data-predicted]').count(), 0)
  } catch (error) {
    if (errors.length) console.error('Ошибки страницы', errors)
    throw error
  } finally {
    for (const release of pending) release('drop')
    await page.context().close()
    await server?.close()
    link?.close()
    other.close()
    gm.close()
  }
}

function travelState(view, steps) {
  const { fields } = view.entities.p1
  assert.equal(fields.steps, steps)
  assert.equal(fields.energy, 1000)
}

function checkPrice(answer, steps) {
  assert.ok(answer.ok, answer.message)
  assert.deepEqual(answer.costs, [{ id: 'p1', field: 'energy', amount: steps }])
  if (steps > 1) assert.equal(answer.path.length, steps)
}

async function pricedRoute(page, steps, run) {
  const [response, result] = await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/api/check') && r.request().postDataJSON().kind === 'route'),
    run(),
  ])
  checkPrice((await response.json()).result, steps)
  return result
}

async function race({ page, see, click, key, status, gmSend, rival, hold, faceAt, point, commands, checks }) {
  const before = status()
  const probe = await hold('check', () => key('ArrowRight'))
  assert.equal(probe.cmd.revision, before.revision)
  assert.match(await page.locator('.rn-map-label').innerText(), /Проверяем шаг/)
  assert.equal(await page.locator('[data-predicted]').count(), 0)
  await rival(walk(3, 4))
  const step = await hold('dispatch', async () => checkPrice(await probe.resume(), 1))
  assert.deepEqual(step.cmd, probe.cmd)
  assert.equal(commands.length, 1)
  await faceAt(2, 2, 3, 2)
  assert.match(await page.locator('.rn-map-label').innerText(), /ждём подтверждения/)
  await rival(walk(4, 4))
  await faceAt(2, 2, 3, 2)
  assert.deepEqual(status().entities.p1, before.entities.p1)
  assert.equal(await page.locator(cell(3, 2) + '.rn-piece').count(), 0)
  assert.equal((await step.resume()).ok, true)
  assert.equal(status().revision, before.revision + 3)
  travelState(status(), 1)
  await see(cell(3, 2) + '.rn-mine')
  assert.equal(await page.locator('[data-predicted]').count(), 0)

  const loss = await hold('dispatch', () => key('ArrowDown'))
  await faceAt(3, 2, 3, 3)
  await rival(walk(3, 3))
  await see(cell(3, 3) + '.rn-piece:not(.rn-mine)')
  assert.equal(await page.locator('[data-predicted]').count(), 0)
  assert.equal((await loss.resume()).code, 'OCCUPIED')
  await see(cell(3, 2) + '.rn-mine')
  assert.equal(await page.locator(cell(3, 2) + ' .rn-portrait').evaluate(e => getComputedStyle(e).transform), 'none')
  await see('.rn-toast.rn-error')
  assert.match(await page.locator('.rn-toast').innerText(), /занята/)
  travelState(status(), 1)
  await rival(walk(4, 4))
  assert.equal(commands.length, 2)
  assert.match(await page.locator('.rn-toast').innerText(), /занята/)
  console.log('Два гостя · старая проверка, видимый прогноз, подтверждение и откат при конфликте')

  const origin = status().revision
  await page.mouse.move(...await point(3, 2))
  await page.mouse.down()
  await page.mouse.move(...await point(6, 2), { steps: 8 })
  await page.locator('.rn-preview').filter({ hasText: 'Шагов 3 · Цена пути · Энергия 3' }).waitFor()
  assert.equal(await page.locator('.rn-move-hint').textContent(), source.campaign.ui.actions.Walk.hint)
  const routeCheck = checks.findLast(c => c.kind === 'route' && c.args.x === 6)
  await rival(walk(5, 4))
  await see('.rn-drag-ghost')
  await page.mouse.up()
  await see(confirm)
  await rival(walk(6, 4))
  const route = await hold('dispatch', () => click(confirm))
  assert.equal(route.cmd.revision, origin)
  assert.deepEqual(route.cmd, routeCheck)
  await faceAt(3, 2, 6, 2)
  assert.equal((await route.resume()).ok, true)
  travelState(status(), 4)
  await see(cell(6, 2) + '.rn-mine')
  const chosenAt = status().revision
  await click(cell(7, 2))
  await see(confirm)
  assert.match(await page.locator('.rn-preview').innerText(), /Цена пути · Энергия 1/)
  await rival({ kind: 'action', actor: 'p2', action: 'Signal', args: {} })
  const stale = await hold('dispatch', () => click(confirm))
  assert.equal(stale.cmd.revision, chosenAt)
  assert.equal((await stale.resume()).code, 'STALE')
  assert.match(await page.locator('.rn-toast').innerText(), /изменилось/)
  await see(cell(6, 2) + '.rn-mine')
  travelState(status(), 4)
  console.log('Перетаскивание · два обновления без смены запроса, отказ после смены состояния')

  await page.route(new URL('/api/dispatch', page.url()).href, route => route.abort(), { times: 1 })
  await key('ArrowRight')
  await page.locator('.rn-toast').filter({ hasText: 'Нет подтверждения' }).waitFor()
  const count = commands.length
  await wait(450)
  assert.equal(commands.length, count)
  travelState(status(), 4)
  assert.equal(await page.locator('[data-predicted]').count(), 0)
  await gmSend({ kind: 'pause', paused: true })
  await key('ArrowRight')
  await gmSend({ kind: 'pause', paused: false })
  assert.equal(commands.length, count)
  console.log('Прерванный HTTP-запрос и пауза · нет повтора, прогноз сброшен')
}

async function repeat({ page, status, rival, hold, commands }) {
  const first = await hold('dispatch', () => page.keyboard.down('ArrowRight'))
  try {
    await rival(walk(3, 4))
    await wait(420)
    assert.equal(commands.length, 1)
    const second = await hold('dispatch', async () => {
      const result = await first.resume({ held: true })
      assert.ok(result.ok && !result.duplicate)
    })
    await page.keyboard.up('ArrowRight')
    assert.notEqual(first.cmd.requestId, second.cmd.requestId)
    assert.equal(second.cmd.revision, first.cmd.revision + 2)
    assert.deepEqual(second.cmd.args, { x: 4, y: 2 })
    assert.ok((await second.resume()).ok)
    await wait(420)
    assert.equal(commands.length, 2)
    assert.equal(status().entities.p1.fields.steps, 2)
  } finally { await page.keyboard.up('ArrowRight') }
  console.log('Удержание · шаг только после ответа, чужая ревизия не мешает, отпускание останавливает')
}

async function steering({ page, key, see, click, dispatch, gmSend, me, commands, checks, status }) {
  await gmSend({ kind: 'assign', actor: 'p3', player: me })
  await click(cell(2, 6))
  await see('.rn-sheet[data-actor-id=p3]')
  await key('w')
  await see('.rn-picker')
  await click(cell(2, 2))
  // С выбранным шагом это цель движения. Отмена возвращает обычный выбор героя.
  await see(confirm)
  await see('.rn-side [data-tab=actions][aria-selected=true]')
  assert.equal(await page.locator('.rn-sheet').getAttribute('data-actor-id'), 'p3')
  await key('Escape')
  await click(cell(2, 2))
  await see('.rn-sheet[data-actor-id=p1]')
  assert.equal(await page.locator('.rn-picker').count(), 0)
  await click(cell(2, 6))
  const step = await dispatch(() => key('ArrowRight'))
  assert.equal(step.actor, 'p3')
  assert.deepEqual(status().entities.p3.position, { x: 3, y: 6 })
  assert.equal(status().entities.p1.fields.steps, 0)
  await click(cell(2, 4))
  await see('.rn-sheet[data-actor-id=p2]')
  const count = checks.length
  await key('ArrowRight')
  await key('w')
  await key('1')
  await click(cell(3, 4))
  assert.equal(await page.locator('.rn-picker').count(), 0)
  assert.equal(checks.length, count)
  assert.equal(commands.length, 1)
  await key('Home')
  await see('.rn-sheet[data-actor-id=p3]')
  await gmSend({ kind: 'mode', mode: 'Fight', participants: ['p1', 'p3'] })
  await see('[data-runner=endTurn]')
  await click('[data-runner=chat]')
  await key('t')
  await key('Escape')
  await key('j')
  await see('.rn-journal .rn-window-handle:focus')
  await key('t')
  await key('Escape')
  assert.equal(commands.length, 1)
  const turn = status().turns.current
  const end = await dispatch(() => page.keyboard.down('t'))
  assert.equal(end.actor, turn)
  assert.equal(end.kind, 'endTurn')
  assert.notEqual(status().turns.current, turn)
  await wait(420)
  await page.keyboard.down('t')
  await page.keyboard.up('t')
  await wait(250)
  assert.equal(commands.length, 2)
  assert.equal(status().revision, end.revision + 1)
  console.log('Два своих героя, осмотр чужого и возврат. T только в бою, без повтора, чата и диалога')
}

async function through({ page, key, hold, gmSend, status, faceAt, commands }) {
  // Видимая фигура вне состава допускает проход, но не общую остановку.
  await gmSend({ kind:'place', actor:'p2', x:4, y:4 })
  await gmSend({ kind:'place', actor:'p3', x:2, y:3 })
  const step = await pricedRoute(page, 2, () => hold('dispatch', () => key('ArrowDown')))
  assert.equal(step.cmd.kind, 'route')
  assert.deepEqual(step.cmd.args, { x: 2, y: 4 })
  await faceAt(2, 2, 2, 4)
  assert.ok((await step.resume()).ok)
  assert.equal(commands.length, 1)
  const { p1, p3 } = status().entities
  assert.deepEqual(p1.position, { x: 2, y: 4 })
  travelState(status(), 2)
  assert.deepEqual(p3.position, { x: 2, y: 3 })
  assert.equal(await page.locator('.rn-picker').count(), 0)
  console.log('Проход по стрелке · один маршрут, две оплаченные клетки, финиш за видимой фигурой')
}

async function shared({ key, rival, dispatch, status, commands, see, click, page }) {
  await rival(walk(2, 3))
  const first = await dispatch(() => key('ArrowDown'))
  assert.equal(first.kind,'action')
  assert.deepEqual(first.args,{ x:2, y:3 })
  assert.deepEqual(status().map.stacks,[{ x:2, y:3, ids:['p2','p1'] }])
  await click(cell(2,3))
  await see('[data-stack-actor=p2]')
  await click('[data-stack-actor=p2]')
  await see('.rn-sheet[data-actor-id=p2]')
  await key('ArrowRight')
  assert.equal(commands.length,1)
  await key('Home')
  await see('.rn-sheet[data-actor-id=p1]')
  await click(cell(2,3))
  await see('[data-stack-actor=p2]')
  await rival(walk(3,3))
  await page.locator('.rn-stack-list').waitFor({ state:'detached' })
  assert.equal(await page.locator('.rn-stack-size').count(),0)
  await rival(walk(2,3))
  await see(cell(2,3)+'.rn-mine[data-stack-size="2"]')
  assert.deepEqual(status().map.stacks[0].ids,['p1','p2'])
  const mine = await dispatch(() => key('ArrowLeft'))
  assert.equal(mine.actor,'p1')
  assert.deepEqual(status().entities.p1.position,{ x:1, y:3 })
  assert.deepEqual(status().entities.p2.position,{ x:2, y:3 })
  assert.equal(status().entities.p1.fields.steps,2)
  assert.equal(commands.length,2)
  console.log('Общая клетка двух гостей · осмотр без управления, выход во время выбора и шаг нижней фигурой')
}

async function corridor({ page, key, gmSend, rival, dispatch, status, commands, checks, see }) {
  await gmSend({ kind:'place', actor:'p1', x:2, y:1 })
  await rival(walk(2, 3))
  for (const actor of ['p3', 'p4']) {
    await gmSend({ kind:'place', actor, x:2, y:4 })
    await gmSend({ ...walk(2,3), actor })
  }
  await gmSend({ kind:'place', actor:'p1', x:2, y:2 })
  await see(cell(2,3) + ' .rn-stack-size')
  const step = await pricedRoute(page, 2, () => dispatch(() => key('ArrowDown')))
  assert.deepEqual(checks.map(c => [c.kind, c.args]), [['action',{x:2,y:3}], ['route',{x:2,y:4}]])
  assert.equal(commands.length, 1)
  assert.deepEqual(step, checks[1])
  assert.deepEqual(status().map.stacks,[{ x:2, y:3, ids:['p2','p3','p4'] }])
  travelState(status(), 2)
  console.log('Узкий проход · четвёртому негде разойтись, оплачены две клетки за одну команду')
}

async function blocked({ page, key, see, rival, gmSend, status, commands, checks }) {
  await rival(walk(2, 3))
  const revision = status().revision
  await key('ArrowDown')
  await page.locator('.rn-toast').filter({ hasText: 'занята' }).waitFor()
  assert.equal(status().revision, revision)
  assert.equal(commands.length, 0)
  assert.equal(checks.length, 0)

  // При явном запрете сохраняется и старое поведение удержания.
  await gmSend({ kind: 'place', actor: 'p2', x: 6, y: 2 })
  await page.keyboard.down('ArrowRight')
  try {
    await see(cell(5, 2) + '.rn-mine')
    await page.locator('.rn-toast').filter({ hasText: 'занята' }).waitFor()
    await wait(350)
  } finally { await page.keyboard.up('ArrowRight') }
  assert.equal(commands.length, 3)
  assert.equal(checks.length, 3)
  assert.equal(status().entities.p1.fields.steps, 3)
  assert.deepEqual(status().entities.p1.position, { x: 5, y: 2 })
  console.log('Запрет прохода · три шага при удержании, остановка до фигуры без запроса на занятую клетку')
}

async function detour({ page, key, gmSend, status, commands, checks }) {
  await gmSend({ kind:'place', actor:'p2', x:4, y:4 })
  await gmSend({ kind:'place', actor:'p3', x:2, y:3 })
  const revision = status().revision
  await key('ArrowDown')
  await page.locator('.rn-toast').filter({ hasText: 'обхода' }).waitFor()
  assert.equal(checks.at(-1).kind, 'route')
  assert.equal(status().revision, revision)
  assert.equal(commands.length, 0)
  console.log('Дорогой участок · предложенный движком обход требует выбора на карте')
}

async function clickStep({ page, click, status, rival, hold, commands }) {
  const revision = status().revision
  const probe = await hold('check', () => click(cell(3, 2)))
  await rival(walk(3, 4))
  const step = await hold('dispatch', () => probe.resume())
  assert.equal(step.cmd.revision, revision)
  assert.deepEqual(step.cmd, probe.cmd)
  assert.equal((await step.resume()).ok, true)
  assert.equal(commands.length, 1)
  travelState(status(), 1)
  assert.equal(await page.locator('.rn-picker').count(), 0)
  console.log('Бесплатный щелчок · один запрос с исходной ревизией даже после движения соседа')
}

async function hidden({ page, key, gmSend, status, commands, checks, hold, faceAt }) {
  await gmSend({ kind: 'hide', actor: 'p3', hidden: true })
  await gmSend({ kind: 'place', actor: 'p3', x: 3, y: 2 })
  assert.equal(await page.locator(cell(3, 2) + '.rn-piece').count(), 0)
  await key('ArrowRight')
  await page.locator('.rn-toast.rn-error').waitFor()
  assert.doesNotMatch(await page.locator('.rn-toast').innerText(), /Нина|p3|занята|скрыт/)
  assert.equal(checks.length, 1)
  assert.equal(commands.length, 0)
  assert.equal(await page.locator('[data-predicted]').count(), 0)
  await gmSend({ kind: 'place', actor: 'p3', x: 2, y: 6 })
  const step = await hold('dispatch', () => key('ArrowRight'))
  await faceAt(2, 2, 3, 2)
  await gmSend({ kind: 'assign', actor: 'p1', player: null })
  assert.equal(await page.locator('[data-predicted], .rn-piece, [data-action]').count(), 0)
  assert.equal((await step.resume()).ok, false)
  assert.equal(status().entities.p1.fields.steps, 0)
  assert.equal(commands.length, 1)
  console.log('Скрытая фигура и отзыв прав · причина защищена, после отзыва на карте нет портретов')
}

async function strict({ page, click, see, key, gmSend, status, rival, hold, commands }) {
  await click('[data-action=Signal]')
  await see(confirm)
  const signal = await hold('dispatch', () => click(confirm))
  assert.equal(signal.cmd.action, 'Signal')
  assert.equal(await page.locator('[data-predicted]').count(), 0)
  await rival(walk(3, 4))
  assert.equal((await signal.resume()).code, 'STALE')
  assert.equal(status().entities.p1.fields.signals, 0)
  await gmSend({ kind: 'mode', mode: 'Fight', participants: ['p1', 'p2'] })
  await see('[data-runner=endTurn]')
  await key('ArrowRight')
  await see(confirm)
  assert.equal(commands.length, 1)
  const fight = await hold('dispatch', () => click(confirm))
  assert.equal(fight.cmd.action, 'Walk')
  assert.equal(await page.locator('[data-predicted]').count(), 0)
  await gmSend({ kind: 'time', amount: 1 })
  assert.equal((await fight.resume()).code, 'STALE')
  assert.equal(status().entities.p1.fields.steps, 0)
  assert.equal(commands.length, 2)
  console.log('Сигнал в путешествии и шаг в бою · строгая версия, без прогноза и автоповтора')
}

async function disconnect({ page, see, click, key, hold, status, cut, commands }) {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const before = status().entities.p1
  const step = await hold('dispatch', () => key('ArrowRight'))
  await see(cell(2, 2) + '[data-predicted="3,2"]')
  const face = page.locator(cell(2, 2) + ' .rn-portrait')
  assert.equal(await face.evaluate(e => getComputedStyle(e).transform), 'none')
  assert.equal(await face.evaluate(hasPrediction), true)
  cut()
  await see('[data-runner=reconnect]')
  step.drop()
  assert.match(await page.locator('.rn-welcome').innerText(), /Связь потеряна/)
  assert.equal(await page.locator('[data-predicted], .rn-piece, [data-action]').count(), 0)
  assert.deepEqual(status().entities.p1, before)
  await click('[data-runner=reconnect]')
  await see(cell(2, 2) + '.rn-mine')
  assert.deepEqual(status().entities.p1, before)
  assert.equal(commands.length, 1)
  console.log('Уменьшенная анимация и обрыв TLS · экран возврата без старых фигур, повторного шага нет')
}

async function battle({ page, see, key, click, point, gmSend, status, hold, dispatch, me, commands, checks }) {
  await gmSend({ kind: 'assign', actor: 'p3', player: me })
  await gmSend({ kind: 'set', actor: 'p1', field: 'energy', value: 0 })
  assert.equal(status().entities.p1.fields.energy, 0)
  await gmSend({ kind: 'mode', mode: 'Fight', participants: ['p1', 'p2', 'p3'] })
  assert.equal(status().entities.p1.fields.energy, 1000)
  const before = status().revision
  assert.equal(status().turns.current, 'p1')
  const drag = async (x, y, toX, toY) => {
    await page.mouse.move(...await point(x, y))
    await page.mouse.down()
    await page.mouse.move(...await point(toX, toY), { steps: 6 })
    await page.mouse.up()
  }
  await page.keyboard.down('ArrowRight')
  try {
    await see(confirm)
    await wait(410)
    await page.keyboard.down('ArrowRight')
    await see(cell(3, 2) + '.rn-target:focus')
    assert.match(await page.locator('.rn-preview').innerText(), /Энергия −1/)
    assert.equal(await page.locator('.rn-move-hint').count(), 0)
    assert.equal(commands.length, 0)
    assert.equal(status().revision, before)
    await key('t')
    assert.equal(commands.length, 0)
  } finally { await page.keyboard.up('ArrowRight') }
  const step = await hold('dispatch', () => key('Enter'))
  assert.equal(await page.locator('[data-predicted]').count(), 0)
  assert.equal(step.cmd.revision, before)
  assert.equal(step.cmd.kind, 'action')
  assert.deepEqual(step.cmd.args, { x: 3, y: 2 })
  assert.ok((await step.resume()).ok)
  assert.equal(status().entities.p1.fields.energy, 999)
  assert.equal(status().entities.p1.fields.steps, 1)
  assert.equal(status().turns.current, 'p1')

  await drag(3, 2, 4, 2)
  await see(confirm)
  await key('Escape')
  assert.equal(commands.length, 1)
  await drag(3, 2, 5, 2)
  await see(confirm)
  await see(cell(5, 2) + '.rn-target:focus')
  assert.match(await page.locator('.rn-preview').innerText(), /Шагов 2.*Энергия −2/)
  assert.equal(status().revision, before + 1)
  const route = await hold('dispatch', () => key('Enter'))
  assert.equal(route.cmd.kind, 'route')
  assert.equal(await page.locator('[data-predicted]').count(), 0)
  assert.ok((await route.resume()).ok)
  assert.deepEqual(status().entities.p1.position, { x: 5, y: 2 })
  assert.equal(status().entities.p1.fields.energy, 997)
  assert.equal(status().entities.p1.fields.steps, 3)
  assert.equal(status().turns.current, 'p1')

  await click(cell(2, 6))
  const count = checks.length
  await key('ArrowRight')
  await drag(2, 6, 3, 6)
  assert.equal(await page.locator('.rn-picker').count(), 0)
  assert.equal(checks.length, count)
  assert.equal(status().entities.p3.fields.steps, 0)
  const end = await dispatch(() => key('t'))
  assert.equal(end.actor, 'p1')
  assert.equal(status().turns.current, 'p2')
  await click('[data-actor=p1]')
  await key('ArrowRight')
  assert.equal(await page.locator('.rn-picker').count(), 0)
  assert.equal(commands.length, 3)
  assert.equal(status().entities.p1.fields.energy, 997)
  await gmSend({ kind: 'endTurn', actor: 'p2' })
  assert.equal(status().turns.current, 'p3')
  assert.equal(status().entities.p1.fields.energy, 997)
  await gmSend({ kind: 'endTurn', actor: 'p3' })
  assert.equal(status().turns.current, 'p1')
  assert.equal(status().entities.p1.fields.energy, 1000)
  assert.equal(status().entities.p1.fields.steps, 3)
  console.log('Бой · цена шага и пути, отмена, восстановление только в начале своего хода')
}

async function explicit({ page, key, click, see, gmSend, dispatch, status, commands }) {
  await gmSend({ kind: 'mode', mode: 'Fight', participants: ['p1', 'p2'] })
  await key('ArrowRight')
  assert.equal(await page.locator('.rn-picker').count(), 0)
  await click('[data-action=Stride]')
  await key('ArrowRight')
  await see(confirm)
  await see(cell(3, 2) + '.rn-target:focus')
  assert.equal(commands.length, 0)
  const step = await dispatch(() => key('Enter'))
  assert.equal(step.action, 'Stride')
  assert.equal(status().entities.p1.fields.steps, 1)
  console.log('Бой · при двух способах ходьбы срабатывает только выбранный')
}

const cases = { race, repeat, steering, clickStep, hidden, shared, corridor, through, blocked, detour,
  strict, disconnect, battle, explicit }
try {
  const selected = process.argv.slice(2)
  for (const name of selected.length ? selected : Object.keys(cases)) {
    assert.ok(Object.hasOwn(cases, name), name)
    const project = structuredClone(source)
    if (name === 'explicit') {
      const { rules, campaign } = project
      rules.types.Walker.actions.Stride = structuredClone(rules.types.Walker.actions.Walk)
      campaign.ui.actions.Stride = { ...structuredClone(campaign.ui.actions.Walk), label: 'Манёвр' }
      campaign.scene.modes.Fight.actions.push('Stride')
      campaign.scene.modes.Fight.movement.push('Stride')
    }
    if (name === 'clickStep') delete project.rules.types.Walker.actions.Walk.cost
    if (name === 'corridor') {
      delete project.campaign.scene.map.fog
      for (const y of [2,3,4]) for (const x of [1,3]) project.campaign.scene.map.terrain[y][x] = 0
    }
    if (name === 'through' || name === 'detour') {
      const { scene } = project.campaign
      scene.participants = scene.practice = scene.participants.filter(id => id !== 'p3')
    }
    if (name === 'blocked') project.campaign.scene.modes.Travel.blockPieces = true
    if (name === 'detour') project.campaign.scene.map.terrain[3][2] = 9
    console.log('Travel · ' + name)
    await room(project, cases[name])
  }
} finally { await browser.close() }
