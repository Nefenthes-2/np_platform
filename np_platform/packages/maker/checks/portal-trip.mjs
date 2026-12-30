// Complete the passage built with Maker using an isolated Web room. The
// guest votes in a real client. No fixture may bypass the GM's decision.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { encodeProject, decodeSave, buildProject } from '../../project/index.js'
import { serveRunner } from '../../../web/server.js'
import { roomPort } from '../../../test/web-client.js'

export async function checkPortalTrip(browser, project, shot) {
  const app = await serveRunner({ port: 0 })
  const errors = []
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, locale: 'ru',
    reducedMotion: 'reduce', serviceWorkers: 'block' })
  context.setDefaultTimeout(10000)
  context.on('page', p => p.on('pageerror', err => errors.push(err.message)))
  const asset = (name, buffer) => ({ name, buffer, mimeType: 'application/octet-stream' })
  const file = asset('arches.npprj', encodeProject(project))
  const link = project.campaign.scene.portals[0]
  const runner = (p, key) => p.locator('[data-runner="' + key + '"]').first()
  const poll = (p, key) => p.locator('[data-portal="' + key + '"]')
  async function send(page, name, click) {
    const [response] = await Promise.all([page.waitForResponse(app.url + 'api/' + name), click()])
    const packet = await response.json()
    assert.equal(response.status(), 200, packet.error)
    assert.notEqual(packet.result?.ok, false, packet.result?.message)
    return packet.status
  }
  async function upload(page, control, name, file) {
    const [picker] = await Promise.all([page.waitForEvent('filechooser'), control.click()])
    return send(page, name, () => picker.setFiles(file))
  }
  async function open() {
    const page = await context.newPage()
    await page.goto(app.url)
    const { view } = await upload(page, page.locator('[data-operation=local]'), 'npprj', file)
    assert.equal(view.map.board.id, link.from.board)
    await runner(page, 'workshop').waitFor()
    return page
  }
  async function move(page, x, y) {
    await page.bringToFront()
    await page.locator('.rn-hero[data-actor=north]').click()
    const { view } = await send(page, 'dispatch', () => page.locator('[data-cell="' + x + ',' + y + '"]').dblclick())
    assert.deepEqual(view.entities.north.position, { x, y })
    return view
  }
  try {
    const host = await open(), password = randomUUID()
    await runner(host, 'room').click()
    await host.locator('.rn-overlay input[name=port]').fill(String(await roomPort()))
    await host.locator('.rn-overlay input[name=password]').fill(password)
    await runner(host, 'host').click()
    const [guest] = await Promise.all([context.waitForEvent('page'), runner(host, 'invite').click()])
    await guest.locator('.rn-overlay input[name=name]').fill('Мирон')
    await guest.locator('.rn-overlay input[name=password]').fill(password)
    const joined = await send(guest, 'join', () => runner(guest, 'join').click())
    assert.equal(joined.view.role, 'player')
    await host.bringToFront()
    if (await host.locator('.rn-room').isVisible()) await host.keyboard.press('Escape')

    const first = await move(host, 2, 2)
    assert.equal(first.portal.id, link.id)
    await guest.bringToFront()
    await poll(guest, 'dialog').waitFor()
    const selected = (page) => page.locator('[data-portal=go][data-choice="' + link.id + '"]')
    await send(guest, 'exchange', () => selected(guest).click())
    await host.bringToFront()
    await host.waitForFunction(() => document.querySelector('.rn-portal-count')?.textContent === '1')
    await shot(host, 'portal-poll')
    const no = await send(host, 'dispatch', () => poll(host, 'stay').click())
    assert.equal(no.view.portal, undefined)
    assert.equal(no.view.map.board.id, 'start')
    for (const page of [guest, host]) {
      await poll(page, 'dialog').waitFor({ state: 'hidden' })
      await poll(page, 'open').waitFor({ state: 'hidden' })
    }
    const left = await move(host, 1, 2)
    assert.equal(left.portal, undefined)
    const again = await move(host, 2, 2)
    assert.ok(again.portal.revision > first.portal.revision)
    await guest.bringToFront()
    await poll(guest, 'dialog').waitFor()
    assert.equal(await selected(guest).locator('.rn-portal-count').innerText(), '0')
    await send(guest, 'exchange', () => selected(guest).click())
    await host.bringToFront()
    await host.waitForFunction(() => document.querySelector('.rn-portal-count')?.textContent === '1')
    const yes = await send(host, 'dispatch', () => selected(host).click())
    assert.equal(yes.view.map.board.id, 'arch')
    assert.deepEqual(yes.view.entities.north.position, link.to.spawn)
    await poll(guest, 'dialog').waitFor({ state: 'hidden' })
    await shot(host, 'portal-arrival')

    const [download] = await Promise.all([host.waitForEvent('download'), runner(host, 'save').click()])
    const chunks = []
    for await (const chunk of await download.createReadStream()) chunks.push(chunk)
    const saved = asset(download.suggestedFilename(), Buffer.concat(chunks))
    assert.match(saved.name, /\.npsave$/)
    assert.ok(decodeSave(saved.buffer, buildProject(project)).journal.length)
    const restored = await open()
    const loaded = await upload(restored, runner(restored, 'load'), 'restore', saved)
    assert.equal(loaded.view.map.board.id, 'arch')
    assert.deepEqual(loaded.view.entities.north.position, link.to.spawn)
    assert.equal(loaded.view.portal, undefined)
    // The destination door is at (3, 3), separate from the arrival tile.
    const entered = await move(restored, 3, 3)
    assert.equal(entered.portal, undefined)
    assert.equal(entered.map.board.id, 'arch')
    assert.deepEqual(errors, [])
    console.log('Maker → Runner · guest votes, GM declines, fresh vote, one-way passage and save restored')
  } finally {
    await context.close()
    await app.close()
  }
}
