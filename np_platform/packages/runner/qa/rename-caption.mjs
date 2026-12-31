// Browser clicks on real captions, including the first click that selects
// a different actor. Text editing must never consume a turn or a movement.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { gameController } from '../../../desktop/game.js'
import { modifierProject } from '../../engine/qa/modifiers.js'
import { serveRunner } from '../../../web/server.js'
import { cell, frame, session, table, tool } from './map-table.mjs'

const field = '[data-inline-name]'
const tag = id => '.rn-tag[data-rename-actor="' + id + '"]'
const card = id => '.rn-hero-title[data-rename-actor="' + id + '"]'
const sheet = '.rn-identity h2'
const apply = request => request.url().endsWith('/api/exchange') &&
  request.postDataJSON().op === 'workshop.apply'
const gone = node => node.waitFor({ state: 'hidden' })
async function shot(page, name) {
  if (process.env.NP_SCREENSHOTS)
    await page.screenshot({ path: join(process.env.NP_SCREENSHOTS, 'caption-' + name + '.png') })
}

async function local(browser, server, locale, viewport) {
  const t = await table(browser, server, { locale, viewport })
  const { page, at, open, commands } = t
  const apps = []
  page.on('request', request => { if (apply(request)) apps.push(request) })
  try {
    const start = await open(modifierProject(locale === 'ru' ? 'square' : 'hex'))
    await at(tool('workshop')).waitFor()
    await at(card('vera')).click()
    await at(card('vera')).click()
    await frame(page)
    assert.equal(await at(field).count(), 0)
    const label = at(tag('mark'))
    await label.dblclick()
    await at(field).waitFor()
    assert.equal(await at(field).inputValue(), 'Марк')
    await at(field).fill('Проба')
    await shot(page, locale + '-map')
    await page.keyboard.press('Escape')
    await gone(at(field))
    assert.equal(await label.textContent(), 'Марк')
    await at(cell(0, 1) + ' .rn-portrait').evaluate(node => {
      const r = node.getBoundingClientRect()
      return [r.x + r.width / 2, r.y + r.height / 2]
    }).then(([x, y]) => page.mouse.dblclick(x, y))
    await frame(page)
    assert.equal(await at(field).count(), 0)
    assert.equal(await at(sheet).textContent(), 'Вера')
    await at(card('mark')).dblclick()
    await at(field).fill('Марк Северный')
    assert.equal(apps.length, 0)
    const [reply] = await Promise.all([page.waitForResponse(r => apply(r.request())), page.keyboard.press('Enter')])
    const { result, status } = await reply.json()
    assert.ok(result.ok)
    const end = status.view
    assert.deepEqual(Object.keys(end.entities), Object.keys(start.entities))
    assert.deepEqual(end.entities.mark.position, start.entities.mark.position)
    assert.deepEqual(end.entities.mark.fields, start.entities.mark.fields)
    assert.equal(end.entities.mark.label, 'Марк Северный')
    await gone(at(field))
    await page.waitForFunction(sel => document.querySelector(sel)?.textContent === 'Марк Северный', tag('mark'))
    await label.click()
    await at(sheet).dblclick()
    assert.equal(await at(field).inputValue(), 'Марк Северный')
    await page.keyboard.press('Escape')
    await at(cell(2, 1)).focus()
    await page.keyboard.press('F2')
    assert.equal(await at(field).inputValue(), 'Марк Северный')
    await shot(page, locale + '-key')
    await page.keyboard.press('Escape')
    assert.equal(apps.length, 1)
    assert.equal(commands.length, 0)
    await at(tool('tableStatus')).click()
    await at('[data-table=break]').click()
    await gone(at('[data-table-status]'))
    await at(tool('intermission')).click()
    await at('[data-table=resume]:enabled').waitFor()
    await page.keyboard.press('Escape')
    await gone(at('[data-table-status]'))
    await at(card('mark')).dblclick()
    await frame(page)
    assert.equal(await at(field).count(), 0)
    assert.equal(apps.length, 1)
    console.log('Runner · ' + locale + ' · подписи, выбор, тело, отмена, однократное применение, F2, перерыв')
  } catch (error) {
    await shot(page, locale + '-failed')
    throw error
  } finally { await t.close() }
}

async function rights(browser) {
  const game = gameController()
  let server, t
  try {
    game.play(modifierProject())
    const host = game.table
    const password = randomUUID()
    const { endpoint } = await host.host({ host: '127.0.0.1', port: 0, name: 'Стол', password })
    server = await serveRunner({ port: 0, desktopPort: endpoint.port })
    t = await table(browser, server, { url: server.url + '?join=' + endpoint.port })
    const { page, at } = t
    await at('.rn-overlay input[name=name]').fill('Игрок')
    await at('.rn-overlay input[name=password]').fill(password)
    const { status } = await t.response('join', () => at(tool('join')).click())
    const send = async command => {
      const result = await host.dispatch(command)
      assert.ok(result.ok, result.message)
    }
    await send({ kind: 'assign', actor: 'vera', player: status.me })
    await at('.rn-cell.rn-mine').waitFor()
    await at(card('vera')).dblclick()
    await page.keyboard.press('F2')
    assert.equal(await at(field).count(), 0)
    await send({ kind: 'delegate', player: status.me })
    await at(tool('workshop')).waitFor()
    await at(tag('vera')).dblclick()
    await at(field).fill('Не сохранять')
    await send({ kind: 'delegate', player: host.status().me })
    await gone(at(field))
    await gone(at(tool('workshop')))
    assert.equal(host.status().view.entities.vera.label, 'Вера')
    assert.equal(await page.locator('[data-inline-rename][open]').count(), 0)
    console.log('Runner · гость, делегированный ведущий, отзыв при открытом вводе')
  } finally {
    await t?.close()
    await server?.close()
    game.close()
  }
}

await session(async (browser, server) => {
  await local(browser, server, 'ru', { width: 1366, height: 768 })
  await local(browser, server, 'en', { width: 1024, height: 680 })
  await rights(browser)
})
