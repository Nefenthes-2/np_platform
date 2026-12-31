// Real browser media, two independent profiles and a temporary local room.
// Both tracks are silent. Duration and the native playback clock distinguish them.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { silentWave } from '../../desktop/smoke-audio.js'
import { unpackSound } from '../../desktop/sound-set.js'
import { roomPort } from '../../test/web-client.js'
import { serveRunner } from './web-target.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const frames = process.argv.find(arg => arg.startsWith('--guide-screens='))?.slice('--guide-screens='.length)
const viewport = { width: 1366, height: 768 }
const password = randomUUID()
const wave = (name, seconds) => ({ name, mimeType: 'audio/wav', buffer: silentWave(seconds * 8000) })
const tracks = { Travel: wave('Путь.wav', 8), Fight: wave('Бой.wav', 12) }
const runner = key => '[data-runner="' + key + '"]'
const part = key => '[data-import="' + key + '"]'
const row = mode => '[data-sound-row=track][data-target="' + mode + '"]'
const pick = mode => row(mode) + ' [data-sound-choose=track]'
const layer = key => '[data-map-layer="' + key + '"]'
const volume = '[data-sound-level=volume]'
const mute = '[data-sound-level=muted]'
const save = '[data-sound-save]:enabled'
const audio = '.np-sound-dialog[open]'
const errors = [], latest = new Map()
const web = await serveRunner({ port: 0 })
let browser

async function frame(page, name, ...targets) {
  if (!frames) return
  const path = join(frames, 'mt60-' + name)
  await page.bringToFront()
  await page.mouse.move(2, 1)
  for (const selector of targets) await page.locator(selector).first().waitFor()
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  const text = await page.locator('body').innerText()
  assert.ok(!text.includes(password) && !/127\.0\.0\.1|localhost:|file:\/\/|[a-z]:[\\/]Users[\\/]|[?]join=|#owner=/i.test(text))
  assert.equal(await page.locator('input[type=password]:visible, .rn-invite:visible').count(), 0)
  const boxes = []
  for (const selector of targets) {
    const target = page.locator(selector).first()
    const box = await target.boundingBox()
    const { x, y, width, height } = box
    assert.ok(x >= 0 && y >= 0 && x + width <= viewport.width && y + height <= viewport.height &&
      width * height > 0, name + ' ' + selector + ' ' + JSON.stringify(box))
    assert.ok(await target.evaluate(node => {
      const r = node.getBoundingClientRect()
      return node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
    }), name + ' ' + selector)
    boxes.push(box)
  }
  const bytes = await page.screenshot()
  assert.equal(bytes.readUInt32BE(16), viewport.width)
  assert.equal(bytes.readUInt32BE(20), viewport.height)
  await writeFile(path + '.png', bytes, { flag: 'wx' })
  await writeFile(path + '.json', JSON.stringify(boxes), { flag: 'wx' })
}

function watch(page, packet) {
  if (packet.status && packet.seq > (latest.get(page)?.seq ?? -1)) latest.set(page, packet)
  return packet.status
}

async function current(page, revision) {
  const end = Date.now() + 20000
  while ((latest.get(page)?.status.view?.revision ?? -1) < revision) {
    if (Date.now() > end) throw new Error('No update at revision ' + revision)
    await pause(40)
  }
  return latest.get(page).status
}

async function client(url) {
  const p = await browser.newPage({ viewport, locale: 'ru-RU', serviceWorkers: 'block' })
  p.setDefaultTimeout(20000)
  p.on('pageerror', e => errors.push(e.message))
  p.on('response', r => {
    const path = new URL(r.url()).pathname
    if (r.status() === 410 && path === '/api/image') return
    if (r.status() >= 400) errors.push([r.status(), path])
    if (path === '/api/sync' && r.ok()) r.json().then(data => watch(p, data)).catch(() => {
      if (!p.isClosed()) errors.push('Incomplete table update')
    })
  })
  // Observe the actual audio elements. Do not stub play(), pause() or the decoder.
  await p.addInitScript(() => {
    window.players = []
    window.Audio = new Proxy(window.Audio, {
      construct(target, args) {
        const element = Reflect.construct(target, args)
        window.players.push(element)
        return element
      },
    })
  })
  await p.goto(url)
  await p.locator('body[data-ready=true]').waitFor()
  return p
}

async function command(p, method, perform, op) {
  const [response] = await Promise.all([p.waitForResponse(r => r.url() === web.url + 'api/' + method &&
    (!op || r.request().headers()['content-type']?.includes('json') && r.request().postDataJSON().op === op)), perform()])
  assert.equal(response.status(), 200, method)
  const packet = await response.json()
  if (packet.result?.ok !== undefined) assert.ok(packet.result.ok, packet.result.message || op || method)
  return watch(p, packet)
}

async function picture(p, previous) {
  await p.waitForFunction(old => {
    const image = document.querySelector('.rn-map-background')
    return image?.complete && image.naturalWidth && image.src !== old
  }, previous)
  return p.locator('.rn-map-background').getAttribute('src')
}

async function seats(host) {
  await host.locator('[data-story=tidegate]').click()
  await frame(host, 'story', '[data-story=tidegate]', '[data-operation=play]')
  const initial = await command(host, 'example', () => host.locator('[data-operation=play]').click())
  assert.equal(initial.view.role, 'gm')
  assert.equal(initial.view.mode.id, 'Travel')
  assert.equal(initial.view.map.background, 'riverArt')
  assert.deepEqual([initial.view.map.tiles[0].length, initial.view.map.tiles.length], [32, 18])
  assert.deepEqual(initial.view.entities.ira.position, { x: 3, y: 8 })
  assert.deepEqual(initial.view.entities.lev.position, { x: 4, y: 8 })
  await picture(host)
  await frame(host, 'room', runner('room'))
  await host.locator(runner('room')).click()
  await host.locator('.rn-overlay input[name=port]').fill(String(await roomPort()))
  await host.locator('.rn-overlay input[name=password]').fill(password)
  await command(host, 'host', () => host.locator(runner('host')).click())
  const url = await host.locator(runner('invite')).getAttribute('href')
  assert.match(url, /^\/\?join=\d+$/)
  const guest = await client(new URL(url, web.url).href)
  await guest.locator('.rn-overlay input[name=name]').fill('Тая')
  await guest.locator('.rn-overlay input[name=password]').fill(password)
  const joined = await command(guest, 'join', () => guest.locator(runner('join')).click())
  assert.equal(joined.view.role, 'player')
  await host.bringToFront()
  const assign = host.locator('[data-assign=ira]')
  await assign.locator('select').selectOption(joined.me)
  const grant = await command(host, 'dispatch', () => assign.locator('button[type=submit]').click())
  assert.equal(grant.view.assignments.ira, joined.me)
  assert.ok((await current(guest, grant.view.revision)).view.entities.ira.controlled)
  await host.keyboard.press('Escape')
  await picture(guest)
  await checkPlayer(guest)
  return { guest, player: joined.me }
}

async function checkPlayer(page) {
  for (const selector of ['#np-music', runner('import'), runner('workshop')])
    assert.equal(await page.locator(selector).isVisible(), false, selector)
}

async function running(p, mode, volume) {
  await p.bringToFront()
  const duration = (tracks[mode].buffer.length - 44) / 16000
  await p.waitForFunction(({ duration, volume }) => {
    const a = window.players[0]
    return a && !a.paused && !a.muted && a.readyState > 1 &&
      Math.abs(a.duration - duration) < .02 && Math.abs(a.volume - volume) < .001
  }, { duration, volume })
  const position = await p.evaluate(() => window.players[0].currentTime)
  await p.waitForFunction(t => Math.abs(window.players[0].currentTime - t) > .05, position)
}

async function choose(p, button, file) {
  const [input] = await Promise.all([p.waitForEvent('filechooser'), p.locator(button).click()])
  await input.setFiles(file)
}

async function soundSet(p) {
  const [file] = await Promise.all([p.waitForEvent('download'), p.locator(save).click()])
  assert.match(file.suggestedFilename(), /\.npaudio$/)
  const bytes = await readFile(await file.path())
  const clips = await unpackSound(new Blob([bytes]), 'Ворота прилива')
  assert.equal(clips.length, 2)
  for (const [mode, wave] of Object.entries(tracks)) {
    const clip = clips.find(c => c.key === 'track' && c.id === mode)
    assert.equal(clip?.label, wave.name)
    assert.ok(Buffer.from(await clip.file.arrayBuffer()).equals(wave.buffer))
  }
  return bytes
}

async function mix(host, guest) {
  await frame(host, 'system', '#np-music')
  await host.locator('#np-music').click()
  await frame(host, 'tracks', pick('Travel'), pick('Fight'))
  for (const [mode, file] of Object.entries(tracks)) {
    await choose(host, pick(mode), file)
    await host.locator(row(mode)).getByText(file.name, { exact: true }).waitFor()
    await host.locator(save).waitFor()
  }
  await host.locator(row('Travel') + '[data-active=true]').waitFor()
  await frame(host, 'save', save)
  const bytes = await soundSet(host)
  await host.keyboard.press('Escape')
  await host.locator(audio).waitFor({ state: 'detached' })
  await running(host, 'Travel', .4)
  await running(guest, 'Travel', .4)
  return bytes
}

async function localSettings(host, guest) {
  const revision = latest.get(host).status.view.revision
  await frame(guest, 'speaker', '#np-sound')
  await guest.locator('#np-sound').click()
  assert.equal(await guest.locator(volume).inputValue(), '40')
  await frame(guest, 'volume', volume, mute)
  for (const key of ['Home', 'PageUp', 'PageUp']) await guest.locator(volume).press(key)
  assert.equal(await guest.locator(volume).inputValue(), '20')
  await running(guest, 'Travel', .2)
  await guest.locator(mute).click()
  await guest.locator('#np-sound[data-quiet=true]').waitFor()
  await guest.keyboard.press('Escape')
  await guest.locator(audio).waitFor({ state: 'detached' })
  await quiet(guest)
  await running(host, 'Travel', .4)
  await frame(guest, 'layers', runner('mapLayers'))
  await guest.locator(runner('mapLayers')).press('Enter')
  assert.ok(await guest.locator(layer('image')).evaluate(n => document.activeElement === n))
  const layers = ['image', 'terrain', 'zones', 'grid', 'labels', 'fog', 'ink', 'notes']
  for (const name of layers)
    assert.ok(await guest.locator(layer(name)).isChecked())
  await frame(guest, 'hide', layer('image'), layer('grid'))
  await guest.keyboard.press('Space')
  await guest.locator('.rn-map-background').waitFor({ state: 'detached' })
  await guest.locator(layer('grid')).uncheck()
  assert.equal(await guest.locator('.rn-layer-picker input:checked').count(), layers.length - 2)
  await picture(host)
  assert.ok(await host.locator(layer('image')).isChecked())
  assert.ok(await host.locator(layer('grid')).isChecked())
  await frame(guest, 'reset', '[data-layers-reset]')
  await guest.locator('[data-layers-reset]').click()
  assert.equal(await guest.locator('.rn-layer-picker input:checked').count(), layers.length)
  await guest.keyboard.press('Escape')
  assert.ok(await guest.locator(runner('mapLayers')).evaluate(n => document.activeElement === n))
  await picture(guest)
  for (const p of [host, guest]) assert.equal(latest.get(p).status.view.revision, revision)
}

async function quiet(p) {
  await p.waitForFunction(() => {
    const a = window.players[0]
    return a.muted && a.paused && Math.abs(a.volume - .2) < .001
  })
}

// A restart can leave the right song playing and still interrupt everyone.
async function observePlayback(p) {
  await p.evaluate(() => {
    const current = window.players[0]
    window.interruptions = []
    for (const type of ['pause', 'emptied', 'loadstart', 'error'])
      current.addEventListener(type, () => window.interruptions.push(type))
  })
}

// The picture is the only board property allowed to change in this exercise.
function retained({ me, hostId, gmId, view, extras }) {
  const { background, ...geometry } = view.map
  const { role, mode, roster, assignments } = view
  const actors = Object.values(view.entities).map(({ id, position, assigned, controlled }) =>
    ({ id, position, assigned, controlled }))
  const { playing, active, clips } = extras.music
  return { me, hostId, gmId, geometry, role, mode, roster, assignments, actors, playing, active, clips }
}

async function changeArt(host, guest, remove) {
  await host.bringToFront()
  const before = [latest.get(host).status, latest.get(guest).status]
  const [a, b] = await Promise.all([picture(host), picture(guest)])
  assert.equal(before[0].extras.music.clips.length, 2)
  assert.equal(before[1].extras.music.clips, undefined)
  assert.equal(before[0].extras.music.active.id, before[1].extras.music.active.id)
  await frame(host, remove ? 'changed' : 'import', runner('import'))
  await host.locator(runner('import')).click()
  if (remove) {
    await frame(host, 'remove', part('remove-background'))
    await host.locator(part('remove-background')).click()
  } else {
    await frame(host, 'image', part('image'))
    await choose(host, part('image'), {
      name: 'Двор.jpg', mimeType: 'image/jpeg',
      buffer: await readFile(new URL('../../examples/art/tidegate-court.jpg', import.meta.url)),
    })
    await host.locator(part('preview')).waitFor()
    assert.equal(await host.locator(part('image-mode')).inputValue(), 'background')
    await frame(host, 'preview', part('image-mode'), part('preview'))
    await host.locator(part('preview')).click()
  }
  await host.locator(part('apply')).waitFor()
  await frame(host, remove ? 'confirm' : 'apply', part('apply'))
  const status = await command(host, 'exchange', () => host.locator(part('apply')).click(), 'workshop.apply')
  await host.locator(part('window')).waitFor({ state: 'detached' })
  const after = [status, await current(guest, status.view.revision)]
  for (const [i, page] of [host, guest].entries()) {
    assert.deepEqual(retained(after[i]), retained(before[i]))
    if (remove) {
      assert.equal(after[i].view.map.background, undefined)
      await page.locator('.rn-map-background').waitFor({ state: 'detached' })
    } else {
      assert.ok(after[i].view.map.background)
      assert.notEqual(after[i].view.map.background, before[i].view.map.background)
      await picture(page, i ? b : a)
    }
  }
  assert.equal(after[0].view.map.background, after[1].view.map.background)
  await checkPlayer(guest)
  await quiet(guest)
  await running(host, 'Travel', .4)
  assert.deepEqual(await host.evaluate(() => window.interruptions), [])
}

async function changeMode(host, guest, bytes) {
  await frame(host, 'mode', runner('mode'))
  await host.locator(runner('mode')).click()
  await frame(host, 'fight', '[data-mode-id=Fight]')
  await host.locator('[data-mode-id=Fight]').click()
  await frame(host, 'switch', runner('confirmMode'))
  const status = await command(host, 'dispatch', () => host.locator(runner('confirmMode')).click())
  assert.equal(status.view.mode.id, 'Fight')
  const visitor = await current(guest, status.view.revision)
  assert.equal(visitor.view.mode.id, 'Fight')
  assert.equal(status.extras.music.active.id, status.extras.music.clips.find(c => c.target === 'Fight').id)
  assert.equal(status.extras.music.active.id, visitor.extras.music.active.id)
  await quiet(guest)
  await running(host, 'Fight', .4)
  await frame(guest, 'quiet', '#np-sound')
  await guest.locator('#np-sound').click()
  assert.equal(await guest.locator(volume).inputValue(), '20')
  await frame(guest, 'resume', mute)
  await guest.locator(mute).click()
  await guest.keyboard.press('Escape')
  await running(guest, 'Fight', .2)
  await host.bringToFront()
  await host.locator('#np-music').click()
  await host.locator(row('Fight') + '[data-active=true]').waitFor()
  await frame(host, 'finish', row('Fight') + ' .np-music-info')
  assert.ok((await soundSet(host)).equals(bytes))
  await host.keyboard.press('Escape')
}

async function delegate(host, guest, player, bytes) {
  async function give(id) {
    await host.bringToFront()
    if (id === player) await frame(host, 'handoff', runner('room'))
    await host.locator(runner('room')).click()
    await host.locator('[data-delegate="' + id + '"]').click()
    const status = await command(host, 'dispatch', () => host.locator(runner('confirmDelegate')).click())
    if (await host.locator('.rn-room').isVisible()) await host.keyboard.press('Escape')
    return status
  }
  const transfer = await give(player)
  assert.equal(transfer.view.role, 'player')
  assert.equal(transfer.extras.music.clips, undefined)
  await guest.locator('#np-music').waitFor()
  await checkPlayer(host)
  await guest.bringToFront()
  await frame(guest, 'delegated', '#np-music')
  await guest.locator('#np-music').click()
  await frame(guest, 'download', save)
  assert.ok((await soundSet(guest)).equals(bytes))
  await guest.keyboard.press('Escape')
  await running(guest, 'Fight', .2)
  const back = await give(transfer.hostId)
  assert.equal(back.view.role, 'gm')
  assert.equal(back.extras.music.clips.length, 2)
  await guest.locator('#np-music').waitFor({ state: 'hidden' })
  await checkPlayer(guest)
  await running(host, 'Fight', .4)
  await running(guest, 'Fight', .2)
}

// Start an unrelated table with the same campaign. It must not inherit sound
// from the first room until the GM actually selects and applies the file.
async function reopen(bytes) {
  const page = await client(web.url)
  await page.locator('[data-story=tidegate]').click()
  await command(page, 'example', () => page.locator('[data-operation=play]').click())
  await picture(page)
  await page.locator('#np-music').click()
  assert.equal(await page.locator(save).count(), 0)
  const open = '.np-music-buttons button:has-text("Открыть набор")'
  await frame(page, 'open', open)
  await choose(page, open, { name: 'Ворота прилива.npaudio', mimeType: 'application/octet-stream', buffer: bytes })
  const apply = '[data-sound-apply]'
  await frame(page, 'restore', apply)
  assert.equal(await page.locator(save).count(), 0)
  await page.locator(apply).click()
  await page.locator(row('Travel') + '[data-active=true]').waitFor()
  await running(page, 'Travel', .4)
  assert.ok((await soundSet(page)).equals(bytes))
}

async function compact(host, guest) {
  const size = { width: 1024, height: 680 }
  for (const [page, trigger, panel, control] of [
    [host, '#np-music', audio, save],
    [host, runner('import'), part('window'), part('image')],
    [guest, runner('mapLayers'), '.rn-layer-picker', '[data-layers-reset]'],
    [guest, '#np-sound', audio, volume],
  ]) {
    await page.setViewportSize(size)
    await page.bringToFront()
    await page.locator(trigger).click()
    await page.locator(control).scrollIntoViewIfNeeded()
    const dialog = page.locator(panel)
    assert.ok(await dialog.evaluate(el => {
      const { x, y, right, bottom } = el.getBoundingClientRect()
      return x >= -1 && y >= -1 && right <= innerWidth + 1 && bottom <= innerHeight + 1 &&
        el.scrollWidth <= el.clientWidth + 1
    }), panel)
    await page.locator(control).click({ trial: true })
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
  }
}

try {
  if (frames) await mkdir(frames, { recursive: true })
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
  const host = await client(web.url)
  const { guest, player } = await seats(host)
  console.log('Tidegate, player controls Ira')
  const bytes = await mix(host, guest)
  console.log('Sound set confirmed', bytes.length)
  await observePlayback(host)
  await localSettings(host, guest)
  console.log('Personal volume, mute and local layers')
  await changeArt(host, guest, false)
  await changeArt(host, guest, true)
  console.log('Background replaced and removed, same geometry, music and permissions')
  await changeMode(host, guest, bytes)
  console.log('Fight, native clocks and identical download')
  await delegate(host, guest, player, bytes)
  console.log('Music access passed to the guest and back')
  await compact(host, guest)
  console.log('Desktop Web 1024 × 680')
  await reopen(bytes)
  console.log('Restored the original .npaudio in a fresh game')
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await web.close()
}
