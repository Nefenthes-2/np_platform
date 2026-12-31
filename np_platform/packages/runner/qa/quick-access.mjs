// Real Web practice, an empty table and two TLS guests sharing one isolated browser profile.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { openRules } from '../../../desktop/open-rules.js'
import { example } from '../../../desktop/examples.js'
import { serveRunner } from '../../../web/server.js'
import { buildProject } from '../../project/index.js'
import { createSession } from '../../engine/index.js'
import { createRunnerService } from '../index.js'
import { cell, frame, session, table, tool } from './map-table.mjs'

const narrow = { width: 1024, height: 680 }
const wide = { width: 1366, height: 768 }
const dialog = 'dialog.rn-command-search[open]'
const query = dialog + ' input'
const confirm = tool('confirm') + ':enabled'
const favorite = name => '[data-favorite="' + name + '"]'
const star = name => '.rn-actions [data-pin="' + name + '"]'
let folder

async function shot(page, name) {
  if (!process.env.QUICK_ACCESS_QA) return
  if (!folder) {
    await mkdir(process.env.QUICK_ACCESS_QA, { recursive: true })
    folder = await mkdtemp(join(process.env.QUICK_ACCESS_QA, 'web-'))
  }
  await page.mouse.move(2, 2)
  await frame(page)
  await page.screenshot({ path: join(folder, name + '.png') })
}

function tools({ page, at }) {
  const click = selector => at(selector).click()
  const key = value => page.keyboard.press(value)
  const find = async (text = '') => {
    await key('Control+K')
    await at(query + ':focus').waitFor()
    if (text) await at(query).fill(text)
  }
  const gone = () => at(dialog).waitFor({ state: 'detached' })
  const pin = name => click(dialog + ' [data-pin="' + name + '"]')
  const rows = () => page.locator(dialog + ' .rn-find-name').allTextContents()
  const order = () => page.locator('.rn-fav-go').evaluateAll(nodes => nodes.map(b => b.dataset.favorite))
  return { click, key, find, gone, pin, rows, order }
}

async function practice(browser, server) {
  const tab = await table(browser, server, { viewport: narrow })
  const { page, at, response, commands, command, close } = tab
  const { click, key, find, gone, pin, rows, order } = tools(tab)
  try {
    await click('[data-story=outpost]')
    await response('practice', () => click('[data-operation=practice]'))
    await at(tool('search')).focus()
    await find()
    await key('ArrowDown')
    assert.equal(await at('.rn-find-row[aria-selected=true] .rn-find-name').textContent(), 'Залп')
    await key('ArrowUp')
    await key('Escape')
    await at(tool('search') + ':focus').waitFor()
    await click(tool('search'))
    await at(query).fill('метатель')
    await key('Enter')
    await gone()
    await at(cell(4, 4) + ':focus').waitFor()
    await click(cell(2, 2))
    await find()
    await pin('Залп')
    await pin('Рывок')
    await pin('Перевязка')
    await click('[data-filter=favorites]')
    assert.deepEqual(await rows(), ['Залп', 'Рывок', 'Перевязка'])
    await click('.rn-find-row:has([data-pin="Рывок"]) [data-control=up]')
    assert.deepEqual(await rows(), ['Рывок', 'Залп', 'Перевязка'])
    const blocked = '.rn-find-row:has([data-pin="Перевязка"]) .rn-find-open:disabled'
    await at(blocked).waitFor()
    assert.match(await at(blocked).innerText(), /недоступно/)
    await shot(page, 'outpost-order')
    await key('Escape')
    await click('[data-tab=actions]')
    assert.deepEqual(await order(), ['Рывок', 'Залп', 'Перевязка'])
    assert.equal(await at(favorite('Перевязка')).isDisabled(), true)
    await click(star('Перевязка'))
    assert.deepEqual(await order(), ['Рывок', 'Залп'])
    await at(star('Перевязка') + ':focus').waitFor()
    await click('.rn-fav-all')
    await click('[data-control=down]:enabled')
    assert.deepEqual(await rows(), ['Залп', 'Рывок'])
    await key('Escape')
    await at('.rn-fav-all:focus').waitFor()
    await shot(page, 'outpost-panel')
    // The pinned order must not take over digit 2 from the usual action.
    await key('2')
    await at('[data-target-member=scout]').waitFor()
    await key('Escape')
    await click(tool('mapNotes'))
    await at('[data-note=x]').fill('2')
    await at('[data-note=y]').fill('2')
    await click('[data-note=open]')
    const note = 'Сухая переправа\nКлад у ивы'
    await at('[data-note=text]').fill(note)
    await click('[data-note=save]')
    await find('ИВЫ')
    assert.deepEqual(await rows(), ['Сухая переправа'])
    await key('Enter')
    await gone()
    assert.equal(await at('[data-note=text]').inputValue(), note)
    await key('Escape')
    await find('Залп')
    await key('Enter')
    await at('[data-target-member=scout]:focus').waitFor()
    await key('Escape')
    await click('[data-tab=actions]')
    await click(favorite('Залп'))
    for (const id of ['scout', 'thrower']) await click('[data-target-member=' + id + ']')
    await at(confirm).waitFor()
    assert.match(await at('.rn-preview').innerText(), /Силы −2/)
    assert.equal(commands.length, 0)
    await shot(page, 'outpost-price')
    const view = await command(() => click(confirm))
    assert.deepEqual(commands.map(c => [c.actor, c.action, c.args]), [['ira', 'Залп', { цели: ['scout', 'thrower'] }]])
    assert.equal(view.entities.ira.fields.силы, 1)
    await command(() => click(tool('endTurn')))
    await find()
    await click('[data-filter=favorites]')
    assert.deepEqual(await rows(), [])
    assert.match(await at('.rn-find-hero').innerText(), /Лев/)
    console.log('Web RU · notes, focus, reordering, slots, targets, price, dispatch, second character OK')
  } finally { await close() }
}

async function guests(browser) {
  const host = createRunnerService()
  const profile = await browser.newContext({ viewport: wide, locale: 'en', serviceWorkers: 'block' })
  const password = randomUUID()
  let server, first, second
  async function enter(port, name) {
    const tab = await table(profile, server, { locale: 'en', url: server.url + '?join=' + port })
    const { at, response } = tab
    await at('.rn-overlay input[name=name]').fill(name)
    await at('.rn-overlay input[name=password]').fill(password)
    const { status } = await response('join', () => at(tool('join')).click())
    assert.equal(status.view.role, 'player')
    return { ...tab, me: status.me }
  }
  try {
    const source = await example('lighthouse')
    // The library key has a public card. Give it owner-only visibility
    // here to test revocation of the item as well as both granted actions.
    source.campaign.ui.entities.key.ownerField = 'owner'
    const build = buildProject(source)
    host.open(createSession(build, { seed: 1 }), build)
    const { endpoint } = await host.host({ host: '127.0.0.1', port: 0, name: 'Мастер', password })
    server = await serveRunner({ port: 0, desktopPort: endpoint.port, returnWindowMs: 200 })
    first = await enter(endpoint.port, 'Первая')
    const { page, at, commands } = first
    const { click, key, find, gone, pin, rows } = tools(first)
    const step = favorite('Шаг')
    const pause = active => host.exchange('room.break', { active, text: active ? 'Чай' : '' }, host.status().view.sessionId)
    async function send(command) {
      const result = await host.dispatch(command)
      assert.ok(result.ok, result.message)
      await page.waitForFunction(rev => document.querySelector('.rn-footer .rn-push')?.textContent.endsWith('/ ' + rev),
        host.status().view.revision)
    }
    await send({ kind: 'assign', actor: 'ira', player: first.me })
    await find('ключ')
    await click(dialog + ' [data-filter=objects]')
    assert.deepEqual(await rows(), ['Ключ'])
    assert.match(await at('.rn-find-detail').innerText(), /Object · Ключ/)
    await key('Enter')
    await gone()
    await at('.rn-identity h2').filter({ hasText: 'Ключ' }).waitFor()
    assert.equal(commands.length, 0)
    await click('.rn-hero[data-actor=ira]')
    await click('[data-tab=actions]')
    await click(star('Шаг'))
    await find('Шаг')
    await pause(true)
    await at(step + ':disabled').waitFor()
    assert.match(await at(step).getAttribute('aria-description'), /paused/)
    assert.match(await at('.rn-find-open:disabled').innerText(), /paused/)
    await key('Enter')
    await at(dialog).waitFor()
    await pause(false)
    await at(step + ':enabled').waitFor()
    await send({ kind: 'endTurn', actor: 'ira' })
    assert.match(await at(step + ':disabled').getAttribute('data-np-hint'), /Current turn · Лев/)
    assert.match(await at('.rn-find-open:disabled').innerText(), /Current turn · Лев/)
    await shot(page, 'guest-turn')
    await send({ kind: 'endTurn', actor: 'lev' })
    await at(step + ':enabled').waitFor()
    await key('Escape')
    await find('Лев')
    const former = await at('.rn-find-open').elementHandle()
    await send({ kind: 'hide', actor: 'lev', hidden: true })
    assert.deepEqual(await rows(), [])
    await former.evaluate(node => node.click())
    await key('Enter')
    await at(dialog).waitFor()
    await send({ kind: 'hide', actor: 'lev', hidden: false })
    await key('Enter')
    await at(dialog).waitFor()
    await key('Escape')
    await find('Шаг')
    await send({ kind: 'delegate', player: first.me })
    await gone()
    await find('Шаг')
    assert.equal(await at(dialog + ' [data-pin]').getAttribute('aria-pressed'), 'false')
    await send({ kind: 'delegate', player: host.status().hostId })
    await gone()
    await find('Шаг')
    assert.equal(await at(dialog + ' [data-pin]').getAttribute('aria-pressed'), 'true')
    await at(query).fill('ключ')
    await pin('Передать')
    await shot(page, 'guest-grant')
    assert.equal(commands.length, 0)
    await key('Escape')
    await click('[data-tab=actions]')
    for (const x of [1, 2]) {
      await click(step)
      await click(cell(x, 1))
      await first.command(() => click(confirm))
    }
    await click(favorite('Передать') + ':enabled')
    await click(cell(3, 1))
    await first.command(() => click(confirm))
    assert.deepEqual(commands.map(c => [c.action, c.args]), [
      ['Шаг', { x: 1, y: 1 }], ['Шаг', { x: 2, y: 1 }], ['Передать', { target: 'lev' }],
    ])
    await find('ключ')
    assert.deepEqual(await rows(), [])
    assert.equal(await at(favorite('Передать')).count(), 0)
    await at(query).fill('Шаг')
    second = await enter(endpoint.port, 'Вторая')
    assert.notEqual(first.me, second.me)
    assert.ok(await second.page.evaluate(() => Object.keys(localStorage).some(key => key.startsWith('np.runner.favorites.'))))
    await send({ kind: 'assign', actor: 'ira', player: second.me })
    await gone()
    await second.at('[data-action="Шаг"]').waitFor()
    await tools(second).find('Шаг')
    assert.equal(await second.at(dialog + ' [data-pin]').getAttribute('aria-pressed'), 'false')
    await tools(second).key('Escape')
    await send({ kind: 'assign', actor: 'lev', player: second.me })
    await second.page.waitForFunction(() => document.querySelector('.rn-hero[data-actor=lev] .rn-you'))
    await tools(second).find('ключ')
    await tools(second).click(dialog + ' [data-filter=objects]')
    assert.deepEqual(await tools(second).rows(), ['Ключ'])
    await tools(second).key('Enter')
    await second.at('.rn-identity h2').filter({ hasText: 'Ключ' }).waitFor()
    assert.equal(second.commands.length, 0)
    console.log('TLS Web EN · two profiles, intermission, turn, hidden piece, role, grant transfer and control OK')
  } finally {
    await second?.close()
    await first?.close()
    await profile.close()
    await server?.close()
    host.close()
  }
}

async function empty(browser, server) {
  const tab = await table(browser, server)
  const { page, commands, close, open } = tab
  const { find, rows, key } = tools(tab)
  try {
    await open(openRules({ grid: 'hex', width: 10, height: 7 }))
    await find()
    assert.deepEqual(await rows(), [])
    await key('Enter')
    await page.locator(dialog).waitFor()
    await key('Escape')
    assert.equal(commands.length, 0)
    console.log('Web · empty table without a hero OK')
  } finally { await close() }
}

// Use the same character and action names under two project IDs in the same store.
async function reopen(browser, server) {
  const profile = await browser.newContext({ viewport: narrow, serviceWorkers: 'block' })
  const source = await example('lighthouse')
  const { entities, scene, ui } = source.campaign
  entities.station.fields.настил = Array.from({ length: 8 }, () => Array(12).fill(1))
  ui.entities.ira.label = 'Дежурный техник северного участка гидроэлектрической станции'
  ui.actions.Шаг.label = 'Осмотретьдорогудонаблюдательногопунктаисделатьпервыйшагвперёд'
  for (let i = 0; i < 60; i++) {
    const id = 'panel' + i
    entities[id] = structuredClone(entities.panel)
    Object.assign(entities[id].fields, { x: i % 12, y: 2 + Math.floor(i / 12) })
    scene.map.pieces.push(id)
    ui.entities[id] = { label: 'Станционный щит ' + (i + 1) }
  }
  const sessions = new Set()
  try {
    for (const [index, project] of [source, { ...source, id: 'other-station' }, source].entries()) {
      const tab = await table(profile, server)
      const { page, open, at, close } = tab
      const { click, key, find, rows, order } = tools(tab)
      try {
        sessions.add((await open(project)).sessionId)
        await click('[data-tab=actions]')
        assert.deepEqual(await order(), index === 2 ? ['Шаг'] : [])
        if (index) continue
        await click(star('Шаг'))
        await find()
        assert.ok(await page.locator('.rn-favorites,.rn-actions,.rn-find-scroll,' + dialog)
          .evaluateAll(nodes => nodes.every(node => node.scrollWidth <= node.clientWidth)))
        assert.equal((await rows()).length, 40)
        await click('.rn-find-more')
        assert.equal((await rows()).length, 68)
        await at(query).fill('станционный щит 60')
        await key('Enter')
        await at(cell(11, 6) + ':focus').waitFor()
        assert.equal(tab.commands.length, 0)
      } finally { await close() }
    }
    assert.equal(sessions.size, 3)
    console.log('Web · 68 results, long captions, same profile reopening two projects OK')
  } finally { await profile.close() }
}

await session(async (browser, server) => {
  await practice(browser, server)
  await empty(browser, server)
  await reopen(browser, server)
  await guests(browser)
})
