// Isolated browser component test with real media elements and an independent
// TLS room. Playwright serves every request in memory. No real user profile.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { page as bundled } from '../../../desktop/protocol.js'
import { silentWave } from '../../../desktop/smoke-audio.js'
import { unpackSound } from '../../../desktop/sound-set.js'
import { createRunnerService } from '../index.js'
import { createSession } from '../../engine/index.js'
import { blankProject, buildProject } from '../../project/index.js'
import { gameBuild } from './fixture.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true,
  args: ['--disable-background-networking', '--disable-sync', '--host-resolver-rules=MAP * ~NOTFOUND'] })
const origin = 'https://runner.invalid'
const binary = 'application/octet-stream'
const html = '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/desktop/theme.css">' +
  '<link rel="stylesheet" href="/desktop/top-bar.css"><link rel="stylesheet" href="/desktop/sound.css">' +
  '<body class="np-compact"><header class="np-head"><div class="np-context"></div></header></body>'
const errors = []
const wave = (name, n = 8000) => ({ name, mimeType: 'audio/wav', buffer: silentWave(n) })
const shared = wave('Common.wav', 63000), track = wave('Travel.wav', 32000), speech = wave('Voice.wav')
const host = '127.0.0.1', password = 'Test audio room'
const cards = '.np-sound-dialog[open]'
const save = '[data-sound-save]:enabled'
const volume = '[data-sound-level=volume]'
const toggle = '[data-sound-level=muted]'
const application = async route => {
  const request = route.request()
  const url = new URL(request.url())
  if (url.origin !== origin || url.pathname === '/favicon.ico') return route.abort()
  if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: html })
  const response = await bundled({ method: 'GET', url: 'np://desktop' + url.pathname })
  if (!response.ok) errors.push(url.pathname)
  return route.fulfill({ status: response.status, contentType: response.headers.get('content-type'),
    body: Buffer.from(await response.arrayBuffer()) })
}

async function client(width, blocked = false) {
  const page = await browser.newPage({ viewport: { width, height: 560 }, acceptDownloads: true })
  page.setDefaultTimeout(7500)
  page.on('pageerror', error => errors.push(error.message))
  let chain = Promise.resolve(), frames = 0, uploaded = 0, received = 0
  const table = createRunnerService({ onChange(status) {
    if (page.isClosed()) return
    chain = chain.then(() => page.evaluate(s => window.audio.update(s, true), status))
      .catch(error => errors.push(error.message))
  } })
  await page.route('**/*', async route => {
    const req = route.request()
    if (req.url() !== origin + '/exchange') return application(route)
    const { op, payload, sessionId } = JSON.parse(decodeURIComponent(req.headers()['x-qa-meta']))
    if (op === 'upload.chunk') {
      assert.equal(req.headers()['content-type'], binary)
      payload.data = req.postDataBuffer()
      uploaded += payload.data.length
    }
    try {
      const result = await table.exchange(op, payload, sessionId)
      if (op === 'music.chunk') {
        const { data, ...fields } = result
        received += data.length
        return route.fulfill({ contentType: binary, body: data, headers: { 'x-qa-meta': JSON.stringify(fields) } })
      }
      return route.fulfill({ json: result })
    } catch (error) {
      return route.fulfill({ status: 400, json: { error: error.message } })
    } finally { frames++ }
  })
  await page.goto(origin)
  await page.evaluate(async blocked => {
    window.players = []
    const Native = window.Audio
    window.Audio = function () {
      const player = new Native()
      window.players.push(player)
      if (blocked && window.players.length === 1) {
        const play = player.play.bind(player)
        player.play = () => {
          player.play = play
          return Promise.reject(new DOMException('Gesture required', 'NotAllowedError'))
        }
      }
      return player
    }
    const { mountSound } = await import('/desktop/sound.js')
    const exchange = async (op, body, sessionId) => {
      const { data, ...payload } = body
      const headers = { 'x-qa-meta': encodeURIComponent(JSON.stringify({ op, payload, sessionId })) }
      if (data) headers['content-type'] = 'application/octet-stream'
      const res = await fetch('/exchange', { method: 'POST', headers, body: data })
      if (!res.ok) throw Error((await res.json()).error)
      if (op !== 'music.chunk') return res.json()
      return { data: new Uint8Array(await res.arrayBuffer()), ...JSON.parse(res.headers.get('x-qa-meta')) }
    }
    window.audio = mountSound(document.querySelector('.np-context'), { exchange })
  }, blocked)
  return { page, table, sync: () => chain, stats: () => ({ frames, uploaded, received }) }
}

async function fits(page) {
  const result = await page.locator(cards).evaluate(dialog => {
    const r = dialog.getBoundingClientRect()
    return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight &&
      dialog.scrollWidth <= dialog.clientWidth + 1
  })
  assert.ok(result, 'Dialog overflows the viewport')
}

async function running(page, size) {
  await page.waitForFunction(bytes => {
    const p = window.players[0]
    return !p.paused && p.readyState > 1 && Math.abs(p.duration - (bytes - 44) / 16000) < .02
  }, size)
}
async function select(page, selector, file) {
  await page.locator(selector).setInputFiles(file)
  await page.getByText(file.name, { exact: true }).first().waitFor()
  await page.locator(save).waitFor()
}
async function dismiss(page) {
  await page.keyboard.press('Escape')
  await page.locator(cards).waitFor({ state: 'detached' })
}

let owner, guest
try {
  owner = await client(1024)
  guest = await client(395, true)
  const gm = owner.page, player = guest.page
  const build = gameBuild()
  build.scene.modes = { Camp: { flow: 'free', label: 'Длинное название режима '.repeat(3).trim() } }
  build.script.types.Щит.fields.фраза = { type: 'String', default: 'Реплика' }
  build.ui.entities.щит = { label: 'Оракул', greeting: { field: 'фраза', range: 1 } }
  owner.table.open(createSession(build), build)
  const { endpoint } = await owner.table.host({ host, port: 0, password, name: 'Организатор' })
  const joined = await guest.table.join({ ...endpoint, name: 'Делегат', password })
  assert.ok(owner.table.dispatch({ kind: 'assign', actor: 'лев', player: joined.me }).ok)
  await owner.sync()
  await guest.sync()
  assert.equal(await player.locator('#np-music').isVisible(), false)
  await gm.locator('#np-music').click()
  assert.equal(await gm.locator('[data-sound=track]').count(), 3)
  assert.equal(await gm.locator('[data-sound-level]').count(), 0)
  await fits(gm)
  await select(gm, '[data-sound=common]', shared)
  await running(gm, shared.buffer.length)
  await player.locator('#np-sound[data-blocked=true]').waitFor()
  await player.locator('#np-sound').click()
  await running(player, shared.buffer.length)
  await fits(player)
  const speaker = player.locator('#np-sound')
  const box = await player.locator(cards).boundingBox(), icon = await speaker.boundingBox()
  assert.ok(box.width <= 296 && box.height <= 56, JSON.stringify(box))
  assert.ok(Math.abs(box.y - (icon.y + icon.height) - 6) <= 1)
  assert.equal(await player.locator('dialog:modal').count(), 0)
  assert.equal(await player.locator('[data-sound]').count(), 0)
  await player.locator(volume).press('Home')
  await player.locator(volume).press('ArrowRight')
  assert.equal(await player.evaluate(() => window.players[0].volume), 0.01)
  await player.locator(toggle).click()
  assert.equal(await player.locator('#np-sound').getAttribute('data-quiet'), 'true')
  assert.equal(await gm.evaluate(() => window.players[0].muted), false)
  await dismiss(player)
  await speaker.click()
  await player.setViewportSize({ width: 320, height: 540 })
  await fits(player)
  await player.mouse.click(15, 375)
  await player.locator(cards).waitFor({ state: 'detached' })
  await speaker.click()
  await speaker.click()
  await player.locator(cards).waitFor({ state: 'detached' })
  await player.setViewportSize({ width: 395, height: 560 })
  await select(gm, '[data-sound=track][data-mode=Travel]', track)
  await running(gm, shared.buffer.length)
  await select(gm, '[data-sound=voice]', speech)
  await gm.waitForFunction(() => window.players[1].readyState > 1)
  const downloaded = gm.waitForEvent('download')
  await gm.locator(save).click()
  const file = await downloaded
  const bytes = await readFile(await file.path())
  const clips = await unpackSound(new Blob([bytes]), build.name)
  assert.equal(clips.length, 3)
  for (const [i, selected] of [shared, track, speech].entries())
    assert.deepEqual(Buffer.from(await clips[i].file.arrayBuffer()), selected.buffer)
  await gm.locator('[data-sound=set]').setInputFiles(speech)
  await gm.locator('.np-audio-warning:not(:empty)').waitFor()
  assert.equal(await gm.locator('.np-music-info span').count(), 3)
  await gm.locator('[data-sound=set]').setInputFiles(await file.path())
  await gm.locator('[data-sound-apply]').waitFor()
  assert.ok(owner.table.dispatch({ kind: 'delegate', player: joined.me }).ok)
  await player.locator('#np-music').waitFor()
  await gm.locator(cards).waitFor({ state: 'detached' })
  assert.equal(await gm.locator('[data-sound-apply]').count(), 0)
  assert.equal(await player.evaluate(() => window.players[0].muted), true)
  await player.locator('#np-music').click()
  await fits(player)
  assert.equal(await player.locator('.np-music-info span').count(), 3)
  await player.locator('[data-sound-playback]').click()
  await gm.waitForFunction(() => !window.players[0].src && window.players[0].paused)
  await player.locator('[data-sound-playback]:enabled').click()
  await running(gm, shared.buffer.length)
  await player.locator('[data-sound=set]').setInputFiles(await file.path())
  await player.locator('[data-sound-apply]').click()
  await player.locator(save).waitFor()
  assert.equal((await player.locator('.np-audio-warning').textContent()), '')
  assert.ok(guest.stats().uploaded >= bytes.length)
  assert.ok((await guest.table.dispatch({ kind: 'mode', mode: 'Travel' })).ok)
  await running(gm, track.buffer.length)
  await player.locator('[data-sound-row][data-target=Travel] [data-sound-remove]').click()
  await running(gm, shared.buffer.length)
  await player.locator('[data-sound-clear]').click()
  await player.locator('[data-sound-apply]').click()
  await gm.waitForFunction(() => !window.players[0].src)
  await dismiss(player)
  await owner.sync()
  await guest.sync()
  assert.equal(owner.stats().uploaded, shared.buffer.length + track.buffer.length + speech.buffer.length)
  assert.ok(guest.stats().received >= shared.buffer.length)
  console.log('TLS, GM handoff, audio, dialogue, binary file round-trip', owner.stats(), guest.stats())
  guest.table.close()
  for (const map of [false, true]) {
    const blank = buildProject(blankProject(undefined, { map }))
    owner.table.open(createSession(blank), blank)
    await owner.sync()
    await gm.locator('#np-music').click()
    await fits(gm)
    await select(gm, '[data-sound=common]', speech)
    await running(gm, speech.buffer.length)
    await dismiss(gm)
    console.log('blank', { map })
  }
  assert.deepEqual(errors, [])
} catch (error) {
  for (const ui of [owner, guest]) if (ui) console.error(ui.stats(), await ui.page.evaluate(() => ({
    dialog: document.querySelector('dialog')?.textContent?.slice(0, 640),
    players: window.players?.map(p => [p.paused, p.readyState, p.error?.message, p.duration]),
  })))
  console.error(errors)
  throw error
} finally {
  for (const ui of [guest, owner]) if (ui) {
    ui.table.close()
    await ui.sync()
  }
  await browser.close()
}
