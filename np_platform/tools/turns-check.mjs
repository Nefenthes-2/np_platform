// Run from np_platform against source or the extracted Web Runner (--web=dir).
// NP_SCREENSHOTS stores the exact views and button bounds for the illustrated guide.
import { strict as assert } from 'node:assert'
import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { gameController } from '../desktop/game.js'
import { example } from '../desktop/examples.js'

const { values } = parseArgs({ options: { web: { type: 'string' } } })
const { serveRunner } = await import(values.web
  ? pathToFileURL(resolve(values.web, 'web/server.js'))
  : new URL('../web/server.js', import.meta.url))
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const shots = process.env.NP_SCREENSHOTS
if (shots) await mkdir(shots, { recursive: true })
const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_PATH || undefined })
const service = await serveRunner({ port: 0 })
const errors = []
const desktop = { width: 1366, height: 768 }
const cell = pos => '[data-cell="' + pos + '"]'
const tool = id => '[data-runner="' + id + '"]'
const tab = id => '.rn-side [data-tab="' + id + '"]'
const offer = id => '[data-context-action="' + id + '"]'
const wait = '.rn-turn-cue[data-phase=waiting]:visible'
const mine = '.rn-turn-cue[data-phase=mine]:visible'
const confirm = tool('confirmTarget')

async function client(viewport = desktop) {
  const page = await browser.newPage({ viewport, locale: 'ru-RU' })
  const commands = []
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message) })
  page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + new URL(r.url()).pathname) })
  page.on('request', r => { if (r.url().endsWith('/api/dispatch')) commands.push(r.postDataJSON()) })
  page.setDefaultTimeout(9500)
  const at = s => page.locator(s).first()
  const click = s => at(s).click()
  const right = xy => at(cell(xy)).click({ button: 'right' })
  const key = value => page.keyboard.press(value)
  const see = s => at(s).waitFor({ state: 'visible' })
  const gone = s => at(s).waitFor({ state: 'hidden' })
  const has = (s, text) => page.locator(s).filter({ hasText: text }).first().waitFor({ state: 'visible' })
  const result = method => page.waitForResponse(r => r.url().endsWith('/api/' + method))
  const shot = async (name, ...selectors) => {
    if (!shots) return
    const points = []
    for (const selector of selectors) {
      const r = await at(selector).boundingBox()
      assert.ok(r && r.x >= 0 && r.y >= 0 && r.x + r.width <= viewport.width + 1 &&
        r.y + r.height <= viewport.height + 1, selector + ' outside ' + name)
      points.push(r)
    }
    await page.screenshot({ path: join(shots, name + '.png') })
    if (points.length) await writeFile(join(shots, name + '.json'), JSON.stringify(points))
  }
  async function practice(key) {
    await page.goto(service.url)
    await click('[data-story="' + key + '"]')
    const launch = result('practice')
    await click('[data-operation=practice]')
    const data = await (await launch).json()
    assert.equal(data.status.view.role, 'player')
    await see('.rn-sheet .rn-profile')
  }
  async function commit(fn) {
    const response = result('dispatch')
    await fn()
    const { status, result: reply } = await (await response).json()
    assert.ok(reply.ok, reply.message)
    assert.equal(status.view.role, 'player')
    assert.doesNotMatch(JSON.stringify(status), /receipts|seed|password/)
    await gone('.rn-picker')
    return status.view
  }
  return { page, at, click, right, key, see, gone, has, result, shot, practice, commit, commands }
}

async function quickstart(c) {
  const { page, at, click, key, see, has, gone, shot, commit, practice } = c
  await practice('outpost')
  await commit(() => click(tool('endTurn')))
  await has(mine, 'Лев')
  await shot('lev-turn', '.rn-turn-name', tool('endTurn'))
  await page.waitForTimeout(410)
  await commit(() => key('t'))
  await see(wait)
  await shot('wait-simple', '.rn-other-turn .rn-whose', '.rn-wait-count', '.rn-waiting')
  // Reopening the browser must not start a second timer or submit another turn.
  await page.reload()
  await has(mine, 'урон 3')
  await has(mine, '14 → 8')
  await shot('response-simple', '.rn-cue-lines', '.rn-cue-actions button')
  await click('.rn-cue-actions button')
  await see('.rn-page-journal .rn-answered')
  assert.equal(await page.locator('.rn-answered').count(), 1)
  await has('.rn-answered', 'Рана')
  await has('.rn-answered', '14 → 8')
  await shot('review-simple', tab('journal'), '.rn-answered .rn-turn-tag', '.rn-answered .rn-turn-next')
  await click(tab('actions'))
  await gone('.rn-answered')
  assert.equal(await at('.rn-turn-name').innerText(), 'Раунд 2 · Ира')
  assert.equal(c.commands.length, 2)
  console.log('Outpost · end two turns, reload during wait, two hits, one result and wound OK')
  // The Runner and desktop shell use the same safe default and dialog.
  await click('.np-head [data-tab=library]')
  await click('[data-story=outpost]')
  const practiceButton = '[data-operation=practice]'
  const modal = '#replace[open]'
  const cancel = '#replace [value=cancel]', agree = '#replace [value=agree]'
  for (const how of ['Escape', 'Enter', 'close', 'cancel', 'agree']) {
    await click(practiceButton)
    await has(modal, 'Завершить тренировку?')
    assert.ok(await at(cancel).evaluate(node => document.activeElement === node))
    if (how === 'Escape') {
      await shot('change-game', '#replace-detail', cancel, agree)
      for (const [width, height] of [[320,568],[800,390],[1366,768]]) {
        await page.setViewportSize({ width, height })
        const layout = await at(modal).evaluate(d => d.scrollWidth <= d.clientWidth && d.scrollHeight <= d.clientHeight)
        assert.ok(layout, 'Question fits ' + width)
      }
      await key('t')
      await key('Control+s')
      await see(modal)
    }
    if (['Escape', 'Enter'].includes(how)) await key(how)
    else await click('#replace [value=' + how + ']')
    await gone(modal)
    await gone(practiceButton + '[aria-busy]')
    if (how === 'agree') break
    assert.ok(await at(practiceButton).evaluate(node => document.activeElement === node))
    await click('.np-head [data-tab=runner]')
    await has('.rn-turn-name', 'Раунд 2 · Ира')
    await click('.np-head [data-tab=library]')
  }
  await has('.rn-turn-name', 'Раунд 1 · Ира')
  assert.equal(c.commands.length, 2)
  console.log('Question · safe focus, shortcuts, four cancellations, retained session and explicit replacement OK')
  // Doing nothing for four rounds lets the opponents end the drill.
  for (let round = 1; round <= 4; round++) {
    await commit(() => click(tool('endTurn')))
    await has('.rn-turn-name', 'Лев')
    await page.waitForTimeout(410)
    await commit(() => click(tool('endTurn')))
    await see(wait)
    if (round < 4) await has('.rn-turn-name', 'Раунд ' + (round + 1) + ' · Ира')
  }
  await has('.rn-turn-cue[data-phase=finished]', 'Отряд выбыл')
  await finalCheck(c, 'Отряд выбыл', 'defeat')
}

async function finalCheck(c, text, frame) {
  const { page, click, shot, has, gone, key, commands } = c
  await gone(tool('endTurn'))
  await gone('.rn-waiting')
  await has('.rn-turn-name', 'Тренировка завершена')
  await has(tool('result'), text)
  assert.ok(await c.at(tool('result') + ' .rn-caption').evaluate(n =>
    n.scrollWidth <= n.clientWidth + 1 && n.scrollHeight <= n.clientHeight + 1))
  await shot(frame, '.rn-turn-cue .rn-turn-outcome', tool('result'))
  const before = commands.length
  await page.waitForTimeout(410)
  await key('t')
  await click(tool('result'))
  await has('.rn-entries .rn-turn-outcome', text)
  await page.reload()
  await has(tool('result'), text)
  await click(tab('journal'))
  await has('.rn-entries .rn-turn-outcome', text)
  assert.equal(await page.locator('.rn-entries .rn-turn-outcome').count(), 1)
  assert.equal(commands.length, before)
  console.log('Outpost ·', frame, '· final result after the last command, no phantom turn OK')
}

async function winTraining(c) {
  const { page, click, right, see, has, practice, commit } = c
  await practice('outpost')
  const act = async (target, action, also) => {
    await right(target)
    await see(offer(action) + ':enabled')
    await click(offer(action))
    if (also) await click(cell(also))
    await see(confirm + ':enabled')
    return commit(() => click(confirm))
  }
  const end = async () => {
    await page.waitForTimeout(410)
    return commit(() => click(tool('endTurn')))
  }
  const position = e => [e.position.x, e.position.y].join(',')
  await act('5,2', 'Залп', '4,4')
  await end()
  await act('3,4', 'Заслон')
  const shoved = await act('4,4', 'Таран')
  await c.shot('pushed', cell('3,4'), cell(position(shoved.entities.thrower)), tool('endTurn'))
  await end()
  await see(wait)
  await has(mine, 'Щит')
  const second = await act('5,2', 'Залп', position(shoved.entities.thrower))
  await c.shot('reserve', cell('5,2'), cell(position(shoved.entities.thrower)), cell(position(second.entities.reserve)))
  await end()
  await act('5,2', 'Копьё')
  await end()
  await see(wait)
  await has(mine, 'Резервист')
  const reserve = position(second.entities.reserve)
  await act(reserve, 'Залп')
  await act('2,2', 'Перевязка')
  await c.shot('last-shot', cell(reserve), cell('2,2'), tool('endTurn'))
  await end()
  const result = await act(reserve, 'Копьё')
  for (const id of ['ira', 'lev']) assert.equal(result.entities[id].fields.монеты, 12)
  await has('.rn-turn-cue[data-phase=finished]', 'Победа')
  await finalCheck(c, 'Победа · каждому 12 монет', 'victory')
}

async function drill(c) {
  const { page, at, click, right, key, see, gone, has, shot, practice, commit, commands } = c
  await practice('outpost')
  await shot('round', cell('5,2'), tool('endTurn'), tab('journal'))
  await right('5,2')
  await see(offer('Залп') + ':enabled')
  await has(offer('Рывок'), 'Недоступно')
  assert.equal(await at(offer('Рывок')).isDisabled(), true)
  assert.equal(await page.locator(offer('Отход')).count(), 0)
  await shot('on-scout', offer('Залп'), offer('Рывок'))
  await key('Escape')
  await gone('.rn-target-menu')
  assert.ok(await at(cell('5,2')).evaluate(n => n === document.activeElement))
  await key('Shift+F10')
  await see(offer('Залп') + ':enabled')
  await key('Home')
  await key('Enter')
  await see(confirm + ':enabled')
  await has('.rn-aim-label', 'Разведчик')
  await shot('first-target', '.rn-aim-label', cell('4,4'), tool('cancelTarget'))
  await click(cell('4,4'))
  await has('.rn-aim-label', 'Разведчик, Метатель')
  await see(confirm + ':enabled')
  await click(tab('sheet'))
  await see('.rn-sheet')
  await gone('.rn-aim-order')
  await click(tab('actions'))
  await see(confirm + ':enabled')
  assert.equal(await page.locator('[data-target-member][aria-pressed=true]').count(), 2)
  await right('4,4')
  await has('.rn-context-item', 'Убрать из группы')
  await page.getByRole('menuitem', { name: /Убрать из группы/ }).click()
  await has('.rn-picker', 'Выбрано 1')
  await click(cell('4,4'))
  await see(confirm + ':enabled')
  await has('.rn-aim-label', 'Разведчик, Метатель')
  assert.equal(commands.length, 0)
  await shot('both-targets', '.rn-aim-label', confirm, '.rn-target-group .rn-targets')
  const after = await commit(() => key('Enter'))
  assert.deepEqual(commands[0].args, { цели: ['scout', 'thrower'] })
  assert.equal(after.entities.ira.fields.силы, 1)
  await right('5,2')
  await has(offer('Залп'), 'Недоступно')
  await shot('no-points', offer('Залп'), tool('endTurn'))
  await key('Escape')
  await commit(() => click(tool('endTurn')))
  await see('[data-action="Заслон"]:enabled')
  await has(mine, 'Лев')
  await shot('handover', '.rn-turn-name', cell('5,2'))
  await right('5,2')
  await see(offer('Копьё') + ':enabled')
  await has(offer('Таран'), 'Недоступно')
  await shot('not-adjacent', offer('Таран'), offer('Копьё'))
  await key('Escape')
  await right('4,4')
  await see(offer('Таран') + ':enabled')
  await shot('adjacent', offer('Таран'), offer('Копьё'))
  await click(offer('Таран'))
  await see(confirm + ':enabled')
  await click(tool('cancelTarget'))
  await gone('.rn-picker')
  await right('3,4')
  await see(offer('Заслон') + ':enabled')
  await shot('protect', offer('Заслон'))
  await click(offer('Заслон'))
  await see(confirm + ':enabled')
  await shot('shield', confirm, tool('endTurn'))
  await commit(() => click(confirm))
  await page.waitForTimeout(410)
  const start = Date.now()
  const pending = await commit(() => click(tool('endTurn')))
  assert.equal(pending.turns.current, 'opposition')
  await see(wait)
  await see('.rn-waiting')
  await gone(tool('endTurn'))
  await has('.rn-whose', 'Чужой ход')
  assert.equal(await page.locator('[data-action]:enabled').count(), 0)
  await shot('opposition', '.rn-wait-count', '.rn-waiting', tab('chat'))
  await key('t')
  await right('5,2')
  await has('.rn-target-menu', 'Сейчас ходит')
  const unavailable = page.locator('[data-context-action]')
  assert.ok(await unavailable.count() > 0)
  assert.ok(await unavailable.evaluateAll(buttons =>
    buttons.every(b => b.disabled && b.dataset.npHint?.includes('Сейчас ходит'))))
  await key('Escape')
  await click(tab('chat'))
  await at('.rn-chat input').fill('Держим позицию!')
  await see(wait)
  await has(mine, 'Щит')
  const elapsed = Date.now() - start
  assert.ok(elapsed >= 3900 && elapsed < 7500, elapsed)
  assert.equal(commands.length, 4)
  assert.equal(await at('.rn-chat input').inputValue(), 'Держим позицию!')
  assert.match(await at(mine).innerText(), /Ваш ход ·\s*Ира/)
  assert.equal(await page.locator('.rn-turn-cue .rn-turn-event').count(), 2)
  await shot('blocked', '.rn-cue-lines', '.rn-cue-actions button', '.rn-chat input')
  await click('.rn-cue-actions button')
  await see('.rn-answered.rn-foreign')
  await has('.rn-answered', 'Чужой ход')
  assert.equal(await page.locator('.rn-answered .rn-turn-event').count(), 2)
  assert.ok(await at('.rn-log').evaluate(el => el.scrollWidth <= el.clientWidth + 1))
  const colors = await page.locator('.rn-entries .rn-entity-name').evaluateAll(nodes =>
    nodes.map(n => [n.dataset.nameId, getComputedStyle(n).color]))
  const ids = new Map(colors)
  assert.ok(ids.size >= 5)
  assert.ok(colors.every(([id, color]) => color === ids.get(id)))
  assert.equal(new Set(ids.values()).size, ids.size)
  await shot('enemy-log', '.rn-turn-tag', '.rn-answered .rn-turn-event', '[data-window-dock="journal"]')
  await page.reload()
  await click(tab('journal'))
  await see('.rn-answered')
  assert.equal(await page.locator('.rn-answered .rn-turn-event').count(), 2)
  await gone('.rn-turn-cue')
  console.log('Outpost · two targets, keyboard, disabled actions, shield, countdown', elapsed, 'ms, focus and journal OK')
}

async function arena(c) {
  const { page, at, right, click, key, see, has, gone, shot, practice, commit, commands } = c
  await practice('arena')
  await right('10,7')
  await see(offer('Выстрел') + ':enabled')
  await see(offer('Импульс') + ':enabled')
  await has(offer('Клинок'), 'Недоступно')
  await shot('arena-options', cell('10,7'), offer('Выстрел'), offer('Импульс'))
  await click(offer('Выстрел'))
  await see(confirm + ':enabled')
  assert.equal(await at('[data-target=lev]').getAttribute('aria-pressed'), 'true')
  await key('Escape')
  await gone('.rn-aim-order')
  await right('10,7')
  await click(offer('Импульс'))
  await see(confirm + ':enabled')
  await has('.rn-aim-label', '10, 7')
  assert.equal(commands.length, 0)
  await shot('area', '.rn-cell.rn-target', '.rn-aim-label', confirm)
  await commit(() => click(confirm))
  assert.deepEqual(commands[0].args, { x: 10, y: 7 })
  await right('10,7')
  await has(offer('Импульс'), 'Недоступно')
  await key('Escape')
  const after = await commit(() => click(tool('endTurn')))
  assert.equal(after.turns.current, 'ira')
  assert.equal(after.turns.round, 2)
  await see(mine)
  await gone(wait)
  await shot('arena-return', '.rn-turn-cue', tab('journal'))
  console.log('Arena · single target, occupied area, cooldown, same-character return OK')
}

async function shared(c) {
  const { page, at, right, click, key, see, gone, shot, practice, commit, commands } = c
  await practice('travel-five')
  await click('[data-actor="p1"]')
  await right('2,4')
  await see(offer('Walk') + ':enabled')
  await click(offer('Walk'))
  await see(confirm + ':enabled')
  await shot('share-aim', cell('2,4'), '.rn-aim-label', confirm)
  const shared = await commit(() => click(confirm))
  assert.deepEqual(shared.map.stacks, [{ x: 2, y: 4, ids: ['p2', 'p1'] }])
  await right('2,4')
  assert.deepEqual(await page.locator('[data-context-entity]').evaluateAll(ns => ns.map(n => n.dataset.contextEntity)), ['p1', 'p2'])
  await shot('which-piece', '[data-context-entity=p1]', '[data-context-entity=p2]')
  await click('[data-context-entity=p2]')
  await at('.rn-context-footer button').click()
  await see('.rn-sheet[data-actor-id=p2]')
  await gone('.rn-target-menu')
  assert.equal(commands.length, 1)
  await right('2,4')
  await key('Escape')
  await gone('.rn-target-menu')
  console.log('Travel · route to a teammate and contextual choice within a stack OK')
}

async function guests() {
  const host = gameController()
  const password = 'turn-feedback-test'
  host.play(await example('outpost'), { seed: 1 })
  const { endpoint: { port } } = await host.table.host({ host: '127.0.0.1', name: 'Ведущий', password, port: 0 })
  const web = await serveRunner({ desktopPort: port, port: 0 })
  const dispatch = cmd => {
    const reply = host.table.dispatch(cmd)
    assert.ok(reply.ok, reply.message)
  }
  async function seat(id, label) {
    const guest = await client()
    const { page, at, click, result } = guest
    await page.goto(web.url + '?join=' + port)
    await at('.rn-overlay input[name="name"]').fill(label)
    await at('.rn-overlay input[name="password"]').fill(password)
    const joining = result('join')
    await click(tool('join'))
    const { status } = await (await joining).json()
    assert.equal(status.view.role, 'player')
    dispatch({ kind: 'assign', actor: id, player: status.me })
    await guest.see('.rn-sheet[data-actor-id=' + id + ']')
    return guest
  }
  try {
    const one = await seat('ira', 'Нина')
    const two = await seat('lev', 'Борис')
    await two.has('.rn-waiting', 'Ира')
    await two.gone(tool('endTurn'))
    await two.shot('remote-wait', '.rn-whose', '.rn-waiting', tab('journal'))
    await one.see(tool('endTurn') + ':enabled')
    // A GM update invalidates an open, already verified menu.
    await one.right('5,2')
    await one.see(offer('Залп') + ':enabled')
    dispatch({ kind: 'time', amount: 1 })
    await one.gone('.rn-target-menu')
    assert.equal(one.commands.length, 0)
    await one.right('5,2')
    await one.click(offer('Залп'))
    await one.commit(() => one.click(confirm))
    await two.click(tab('journal'))
    await two.has('.rn-foreign', 'Залп')
    await one.commit(() => one.click(tool('endTurn')))
    await two.has(mine, 'Лев')
    await two.see(tool('endTurn'))
    await one.has('.rn-waiting', 'Лев')
    await one.gone(wait)
    await two.shot('remote-lev', '.rn-turn-cue', '.rn-foreign', tool('endTurn'))
    await one.click(tab('journal'))
    await two.right('4,4')
    await two.click(offer('Таран'))
    await two.commit(() => two.click(confirm))
    await one.has('.rn-foreign', 'Таран')
    await two.commit(() => two.click(tool('endTurn')))
    await one.has(mine, 'Ира')
    await one.see('.rn-foreign .rn-turn-next [data-name-id=ira]')
    await one.shot('remote-ira', '.rn-turn-cue', '.rn-foreign .rn-turn-tag')
    await two.has('.rn-waiting', 'Ира')
    assert.equal(one.commands.length, 2)
    assert.equal(two.commands.length, 2)
    assert.equal(host.table.status().view.turns.round, 2)
    for (const guest of [one, two]) {
      assert.equal(await guest.page.locator('.rn-wait-count').count(), 0)
      assert.doesNotMatch(await guest.at('.rn-log').innerText(), /ударов|seed|receipts|password|opposition/i)
    }
    await one.page.close()
    await two.page.close()
    console.log('Two different guest seats · ordinary handover, foreign rows and menu invalidation OK')
  } finally {
    await web.close()
    host.close()
  }
}

async function narrow() {
  const c = await client({ width: 390, height: 600 })
  const { page, at, right, click, see, practice, key } = c
  await practice('outpost')
  for (const [width, height] of [[390,600],[320,568],[320,640],[390,844],[800,440],[1024,680]]) {
    await page.setViewportSize({ width, height })
    await page.waitForTimeout(100)
    for (const id of ['journal', 'chat', 'actions', 'sheet']) {
      await click(tab(id))
      await see('.rn-page-' + id)
      const bad = await page.evaluate(() => Array.from(document.querySelectorAll(
        '.rn-side-tabs,.rn-side-tab,.rn-side-page,.rn-captionbar,.rn-docked,.rn-window-bar,.rn-chat form'))
        .filter(n => n.getClientRects().length && n.scrollWidth > n.clientWidth + 2).map(n => n.className))
      assert.deepEqual(bad, [], width + ' ' + JSON.stringify(bad))
    }
    const party = await at('.rn-party').boundingBox()
    assert.ok(party.y + party.height <= height + 1, 'Visible party at ' + width + '×' + height)
    await right('5,2')
    await see(offer('Залп') + ':enabled')
    const menu = await at('.rn-target-menu').boundingBox()
    assert.ok(menu.x >= 0 && menu.y >= 0 && menu.x + menu.width <= width + 1 && menu.y + menu.height <= height + 1)
    await click(offer('Залп'))
    await see(confirm + ':enabled')
    assert.ok(await at('.rn-captionbar').evaluate(el => el.scrollWidth <= el.clientWidth + 2))
    await key('Escape')
    await c.shot('turns-' + width + '-' + height)
  }
  await page.close()
  console.log('Side tabs, menu and confirmation fit all six viewport sizes')
}

const c = await client()
try {
  await drill(c)
  for (const scope of [quickstart, winTraining, arena, shared]) {
    const exercise = await client()
    try { await scope(exercise) }
    catch (e) { await exercise.shot('turns-' + scope.name + '-error'); throw e }
    finally { await exercise.page.close() }
  }
  await guests()
  await narrow()
  assert.deepEqual(errors, [])
} catch (error) {
  await c.shot('turns-error')
  console.error((await c.page.locator('body').innerText()).slice(-660))
  throw error
} finally {
  await browser.close()
  await service.close()
}
