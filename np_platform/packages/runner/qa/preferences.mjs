// Offline DOM test. Load the two real shells and Runner without launching a
// room, a server, Electron, or the user's browser profile. No external origin.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { example } from '../../../desktop/examples.js'
import { silentWave } from '../../../desktop/smoke-audio.js'
import { roomMusic } from '../src/music.js'
import { packSound } from '../../../desktop/sound-set.js'
import { buildProject } from '../../project/index.js'
import { createSession } from '../../engine/index.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const source = await example('lighthouse', (name, data) => ({ name, mime: 'image/png', data: data.toString('base64') }))
function fixture(hex) {
  const project = structuredClone(source)
  if (hex) {
    project.rules.grid = 'both'
    project.campaign.scene.map.grid = 'hex'
  }
  const game = createSession(buildProject(project), { seed: 1 })
  const { sessionId, revision } = game.view('gm')
  assert.ok(game.dispatch('gm', { kind: 'assign', actor: 'ira', player: 'p', sessionId, revision, requestId: 1 }).ok)
  return {
    connection: 'client', me: 'p', members: [{ id: 'p', name: 'Игрок' }], chat: [],
    view: game.view('p'),
    portraits: Object.fromEntries(Object.entries(source.assets).map(([id, a]) => [id, 'data:' + a.mime + ';base64,' + a.data])),
  }
}
const tables = { web: fixture(false), desktop: fixture(true) }
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true, args: [
  '--disable-background-networking', '--disable-sync', '--disable-component-update', '--disable-extensions',
  '--no-default-browser-check', '--no-first-run', '--host-resolver-rules=MAP * ~NOTFOUND',
] })
const origin = 'https://np.invalid'
const key = 'np.runner.preferences.v1'
const initial = { shape: 'square', theme: 'emerald', brightness: 100, volume: 40, muted: false }
const trigger = '#np-preferences', panel = '#np-preferences-panel'
const pref = field => '[data-pref="' + field + '"]'
const action = id => '[data-pref-action="' + id + '"]'
const sizes = process.argv.includes('--desktop') ? [[1024,680],[1366,768],[1920,1080]] :
  [[1366,768],[1024,680],[981,720],[940,650],[721,680],[568,320],[480,640],[390,844],[320,568]]
const errors = []
const mime = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg' }

async function intercept(route) {
  const url = new URL(route.request().url())
  const path = url.pathname
  if (url.origin !== origin || !/^\/(?:desktop|web|packages|examples\/art)\/[\w./-]+$/.test(path)) {
    errors.push('Unexpected request ' + path)
    return route.abort()
  }
  try {
    let body = await readFile(new URL('../../..' + path, import.meta.url))
    const ext = path.split('.').pop()
    if (ext === 'html') {
      body = body.toString().replace(/<script\b[^>]*><\/script>/g, '')
      if (!body.includes('preferences.css')) body = body.replace('</head>',
        '<link rel="stylesheet" href="/packages/runner/ui/preferences.css"></head>')
    }
    await route.fulfill({ contentType: mime[ext], body })
  } catch (e) {
    errors.push(e.message)
    await route.abort()
  }
}

async function setup(page, language = 'ru') {
  await page.evaluate(async ({ status, language }) => {
    const { readLanguage, setLanguage } = await import('/packages/runner/locale.js')
    if (readLanguage() !== language) throw Error('Unexpected stored language')
    document.documentElement.lang = language
    const { mountPreferences } = await import('/packages/runner/ui/preferences.js')
    const { mountSound } = await import('/desktop/sound.js')
    const { mountLibrary } = await import('/desktop/library.js')
    const { mountRunner } = await import('/packages/runner/view.js')
    const $ = sel => document.querySelector(sel)
    mountLibrary($('#library'))
    window.media = []
    window.Audio = new Proxy(Audio, { construct(target, args) {
      const audio = Reflect.construct(target, args)
      media.push(audio)
      return audio
    } })
    window.sound = mountSound($('.np-context'), { async exchange(op, payload, sessionId) {
      const body = op === 'upload.chunk' ? { ...payload, data: Array.from(payload.data) } : payload
      const { result, mix } = await window.mixBridge(op, body, sessionId, window.speaker?.view)
      if (mix) sound.update({ ...window.speaker, extras: { music: mix } }, true)
      return op === 'music.chunk' ? { ...result, data: Uint8Array.from(result.data) } : result
    } })
    window.changes = []
    window.prefs = mountPreferences($('.np-context'), {
      sound, language, onLanguage(code) { changes.push(code); setLanguage(code) },
    })
    window.sent = []
    const web = !!$('#np-server')
    if (web) $('#np-server').hidden = false
    const runner = mountRunner($('#runner'), {
      web, status: async () => status, dispatch: async cmd => { sent.push(cmd); return { ok: false } },
      check: async () => ({ ok: false, code: 'RULE' }),
    })
    window.setTable = active => {
      $('#library').hidden = active
      $('#runner').hidden = !active
      $('#context').textContent = active ? status.view.name : ''
      $('#session-state').hidden = false
      $('#session-state').textContent = active ? 'Игрок · тренировка' : 'Этот компьютер'
      sound.update(status, active)
      if (active) runner.update(status)
      for (const tab of document.querySelectorAll('[data-tab]')) {
        if (tab.dataset.tab === (active ? 'runner' : 'library')) tab.setAttribute('aria-current', 'page')
        else tab.removeAttribute('aria-current')
      }
    }
    setTable(false)
  }, { status: tables[new URL(page.url()).pathname.split('/')[1]], language })
}

async function shot(page, name) {
  if (!process.argv.includes('--show')) return
  const image = await page.screenshot({ type: 'jpeg', quality: 87 })
  console.log('IMAGE ' + name + ' ' + image.toString('base64'))
}

async function layout(page, mode) {
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height })
    const bad = await page.evaluate(() => {
      const check = ['.np-head','.np-context','#np-preferences','#np-sound','#np-server',
        '#np-preferences-panel[open]','#np-preferences-panel[open] .np-pref-body']
      const problems = []
      for (const selector of check) {
        const node = document.querySelector(selector)
        if (!node?.offsetWidth) continue
        const rect = node.getBoundingClientRect()
        if (rect.left < -1 || rect.right > innerWidth + 1 || rect.top < -1 || rect.bottom > innerHeight + 1 ||
            node.scrollWidth > node.clientWidth + 1) problems.push([selector, rect.toJSON(), node.scrollWidth])
      }
      return problems
    })
    assert.deepEqual(bad, [], mode + ' ' + width + '×' + height + ' ' + JSON.stringify(bad))
    if (mode.startsWith('web-preview') && [1024,320].includes(width)) await shot(page, mode + '-' + width)
  }
  await page.setViewportSize({ width: 1366, height: 768 })
}

async function state(page, expected, stored) {
  const actual = await page.evaluate(key => {
    const { npShape: shape, npTheme: theme, npBrightness } = document.documentElement.dataset
    return {
      shown: { shape, theme, brightness: Number(npBrightness), ...sound.getLevels() },
      audio: media.map(m => [m.volume, m.muted]), storage: JSON.parse(localStorage.getItem(key)),
      sound: document.querySelector('[data-sound-level=volume]') && [Number(document.querySelector('[data-sound-level=volume]').value),
        document.querySelector('[data-sound-level=muted]').getAttribute('aria-pressed')],
    }
  }, key)
  assert.deepEqual(actual.shown, expected)
  assert.deepEqual(actual.storage, stored)
  if (actual.sound) assert.deepEqual(actual.sound, [expected.volume, String(expected.muted)])
  assert.deepEqual(actual.audio, Array(2).fill([expected.volume / 100, expected.muted]))
}

async function checkFaces(page, shape) {
  const faces = await page.locator('.np-runner .rn-portrait:visible').evaluateAll(nodes => nodes.map(n => {
    const s = getComputedStyle(n)
    return { cell: !!n.closest('.rn-cell'), hero: !!n.closest('.rn-hero'), ghost: n.matches('.rn-drag-ghost'),
      radius: s.borderRadius, border: s.borderTopWidth, outline: s.outlineStyle, shadow: s.boxShadow, clip: s.clipPath }
  }))
  assert.ok(faces.some(f => f.cell) && faces.some(f => f.hero))
  for (const f of faces) {
    if (shape === 'circle') assert.equal(f.radius, '50%')
    else {
      assert.equal(f.radius, '0px')
      assert.equal(f.border, '0px')
      assert.equal(f.outline, 'none')
      assert.equal(f.shadow, 'none')
      assert.equal(f.clip.startsWith('polygon('), shape === 'hex')
    }
  }
  return faces
}

async function drag(page, shape) {
  const origin = page.locator('.rn-cell.rn-mark.rn-mine.rn-turn.rn-draggable')
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  await origin.locator('.rn-portrait img').waitFor()
  const rect = await origin.boundingBox()
  if (shape !== 'circle') {
    const marker = await origin.evaluate(el => {
      const { content, top, height } = getComputedStyle(el, '::before')
      return { content, bottom: parseFloat(top) + parseFloat(height),
        start: el.querySelector('.rn-portrait').getBoundingClientRect().top - el.getBoundingClientRect().top }
    })
    assert.notEqual(marker.content, 'none')
    assert.ok(marker.bottom <= marker.start + 1, JSON.stringify(marker))
  }
  await page.mouse.move(rect.x + rect.width * .5, rect.y + rect.height * .5)
  await page.mouse.down()
  await page.mouse.move(rect.x + rect.width * 1.5, rect.y + rect.height * .5, { steps: 4 })
  await page.locator('.rn-drag-ghost').waitFor()
  assert.ok((await checkFaces(page, shape)).some(f => f.ghost))
  await page.mouse.move(10, 10)
  await page.mouse.up()
  await page.locator('.rn-drag-ghost').waitFor({ state: 'detached' })
}

// Measure an actual rendered pixel. A root-only filter misses top-layer
// dialogs; filtering a wrapper instead can move a fixed-position child.
async function brightness(page, selector, percent) {
  const point = await page.locator(selector).evaluate(node => {
    const fixed = document.createElement('span')
    fixed.style.cssText = 'position:fixed;top:13px;left:9px'
    document.querySelector('#runner:not([hidden]) .np-runner, #library:not([hidden])').append(fixed)
    const top = fixed.getBoundingClientRect().top
    fixed.remove()
    const sample = document.createElement('span')
    sample.id = 'sample'
    sample.style.cssText = 'position:absolute;top:50%;left:50%;height:10px;width:10px;background:#646464;z-index:200'
    node.append(sample)
    const box = sample.getBoundingClientRect()
    return { top, x: Math.round(box.x + 3), y: Math.round(box.y + 3) }
  })
  assert.equal(point.top, 13)
  const png = await page.screenshot({ clip: { x: point.x, y: point.y, width: 4, height: 4 } })
  const pixel = await page.evaluate(async data => {
    document.getElementById('sample').remove()
    const image = new Image()
    image.src = 'data:image/png;base64,' + data
    await image.decode()
    const ctx = document.createElement('canvas').getContext('2d')
    ctx.drawImage(image, 0, 0)
    return Array.from(ctx.getImageData(1,1,1,1).data).slice(0, 3)
  }, png.toString('base64'))
  assert.ok(pixel.every(v => Math.abs(v - percent) <= 1), selector + ' ' + pixel + ' vs ' + percent)
}

async function checkLabels(page, code) {
  const en = code === 'en'
  assert.equal(await page.getAttribute(trigger, 'aria-label'), en ? 'NP Runner settings' : 'Настройки NP Runner')
  assert.equal(await page.textContent(panel + ' h2'), en ? 'NP Runner settings' : 'Настройки NP Runner')
  assert.equal(await page.inputValue(pref('language')), code)
  assert.deepEqual(await page.locator(pref('language') + ' option').allTextContents(), ['Русский', 'English'])
  assert.deepEqual(await page.locator('[data-pref-option]').allTextContents(), en
    ? ['Square', 'Circle', 'Hex', 'Emerald', 'Midnight', 'Garnet', 'Daylight']
    : ['Квадрат', 'Круг', 'Гекс', 'Изумруд', 'Полночь', 'Гранат', 'Дневной свет'])
  assert.deepEqual(await page.locator(panel + ' footer button').allTextContents(),
    en ? ['Reset', 'Cancel', 'Apply'] : ['Сбросить', 'Отмена', 'Применить'])
  assert.equal(await page.getAttribute(action('close'), 'aria-label'),
    en ? 'Close without changes' : 'Закрыть без изменений')
  if (en) assert.doesNotMatch((await page.textContent(panel)).replace('Русский', ''), /\p{Script=Cyrillic}/u)
  for (const label of en ? ['Volume', 'Brightness', 'Mute'] : ['Громкость', 'Яркость', 'Без звука']) {
    assert.equal(await page.locator(panel).getByLabel(label, { exact: true }).count(), 1, label)
  }
  const language = page.locator(panel).getByRole('combobox', { name: en ? 'Language' : 'Язык', exact: true })
  assert.equal(await language.count(), 1)
}

async function checkSoundLabels(page, code, muted) {
  const en = code === 'en'
  const button = page.locator('#np-sound')
  const soundPanel = page.locator('.np-sound-dialog')
  await page.evaluate(() => sound.update(window.speaker = { connection: 'local', view: {
    sessionId: 'lines', role: 'gm', revision: 1, name: 'Журнал', mode: { id: 'walk', label: 'Круг' },
    entities: {
      listener: { controlled: true, position: { x: 1, y: 1 } },
      voice: { id: 'voice', label: 'Сбросить', greeting: { field: 'line', range: 1 },
        position: { x: 2, y: 1 }, fields: { line: 'Закрыть' } },
    },
  } }, true))
  assert.equal(await button.getAttribute('aria-label'), muted
    ? (en ? 'Sound off' : 'Звук выключен') : (en ? 'Volume · 40%' : 'Громкость · 40%'))
  assert.equal(await page.textContent('.np-caption strong'), 'Сбросить')
  assert.equal(await page.textContent('.np-caption span'), 'Закрыть')
  assert.equal(await page.getAttribute('.np-caption', 'data-np-hint'), en ? 'Read the full line' : 'Прочесть реплику целиком')
  await button.click()
  assert.equal(await soundPanel.getAttribute('aria-label'), en ? 'My audio' : 'Мой звук')
  assert.equal(await soundPanel.getByLabel(en ? 'Volume' : 'Громкость', { exact: true }).count(), 1)
  const toggle = soundPanel.locator('[data-sound-level=muted]')
  assert.equal(await toggle.getAttribute('aria-pressed'), String(muted))
  assert.equal(await toggle.getAttribute('aria-label'), muted ? (en ? 'Unmute' : 'Включить') : (en ? 'Mute' : 'Выключить'))
  await page.locator('#np-music').click()
  assert.equal(await soundPanel.getAttribute('aria-label'), en ? 'Audio system' : 'Аудиосистема')
  assert.equal(await soundPanel.locator('[data-sound-save]').textContent(), en ? 'Save sound set' : 'Сохранить набор')
  assert.equal(await soundPanel.locator('blockquote').textContent(), 'Сбросить · Закрыть')
  const labels = await soundPanel.locator('.np-audio-files strong').evaluateAll(nodes => nodes.map(n => n.firstChild.textContent))
  assert.deepEqual(labels, en ? ['Shared music', 'Music · Круг', 'Voice · Сбросить']
    : ['Общая музыка', 'Музыка · Круг', 'Голос · Сбросить'])
  const upload = buffer => soundPanel.locator('[data-sound=set]').setInputFiles({
    name: 'Журнал.npaudio', mimeType: 'application/octet-stream', buffer,
  })
  await upload(Buffer.from('invalid'))
  await soundPanel.locator('.np-audio-warning:not(:empty)').waitFor()
  assert.equal(await soundPanel.locator('.np-audio-warning').textContent(), en
    ? 'The sound set is damaged or uses an unknown format.' : 'Набор звука повреждён или имеет неизвестный формат.')
  const voice = { key: 'voice', id: 'voice', label: 'Открыть', file: new Blob([silentWave()], { type: 'audio/wav' }) }
  const pack = async clips => upload(Buffer.from(await packSound('Журнал', clips).arrayBuffer()))
  await pack([voice])
  const apply = soundPanel.locator('[data-sound-apply]')
  await apply.waitFor()
  assert.equal(await soundPanel.locator('.np-sound-confirm p').textContent(),
    en ? 'This set contains one recording.' : 'Записей в наборе — 1.')
  await apply.click()
  await soundPanel.locator('.np-music-info span').filter({ hasText: 'Открыть' }).waitFor()
  await pack([voice, { ...voice, key: 'track', id: '' }])
  await apply.waitFor()
  assert.equal(await soundPanel.locator('.np-sound-confirm p').textContent(), en
    ? 'This set contains 2 recordings. This will replace the current recordings.'
    : 'Записей в наборе — 2. Текущие записи будут заменены.')
  await page.keyboard.press('Escape')
  await page.evaluate(() => setTable(true))
  await page.evaluate(() => window.clearMixer())
}

async function exercise(shell) {
  const page = await browser.newPage({ offline: true, serviceWorkers: 'block', locale: 'ru-RU' })
  page.on('pageerror', e => errors.push(e.stack))
  page.setDefaultTimeout(5000)
  await page.route('**/*', intercept)
  await page.exposeFunction('clearMixer', () => room.clear())
  let current
  const room = roomMusic({ viewFor: () => current, frozen: () => false, refresh() {} })
  await page.exposeFunction('mixBridge', async (op, payload, sessionId, view) => {
    current = view
    const seat = { id: 'editor', gm: true, host: true, sessionId }
    if (op === 'upload.chunk') payload.data = Buffer.from(payload.data)
    const result = await room.exchange(seat, op, payload)
    if (op === 'music.chunk') return { result: { ...result, data: Array.from(result.data) } }
    return { result, mix: op === 'music.set' ? room.summary(seat, current) : null }
  })
  const click = selector => page.locator(selector).click()
  const choose = id => click('[data-pref-option="' + id + '"]')
  const storedLanguage = () => page.evaluate(() => changes)
  const active = () => page.evaluate(() => document.activeElement.dataset.prefAction)
  const setRange = (id, value) => page.locator(id).evaluate((el, value) => {
    el.value = value
    el.dispatchEvent(new Event('input', { bubbles: true }))
  }, value)
  await page.goto(origin + '/' + shell + '/index.html')
  await setup(page)
  await state(page, initial, null)
  await layout(page, shell + '-library')
  assert.ok(await page.locator('#np-sound').isHidden())
  await click(trigger)
  await checkLabels(page, 'ru')
  assert.equal(await active(), 'close')
  await page.keyboard.press('Shift+Tab')
  assert.equal(await active(), 'apply')
  await page.keyboard.press('Tab')
  assert.equal(await active(), 'close')
  await layout(page, shell + '-preview')
  await choose('hex')
  await choose('night')
  await page.locator(pref('brightness')).press('Home')
  await page.locator(pref('volume')).press('End')
  await click(pref('muted'))
  await page.selectOption(pref('language'), 'en')
  const dark = { shape: 'hex', theme: 'night', brightness: 60, volume: 100, muted: true }
  await state(page, dark, null)
  await brightness(page, panel, 60)
  await page.keyboard.press('Escape')
  await state(page, initial, null)
  assert.equal(await active(), 'open')
  assert.deepEqual(await storedLanguage(), [])
  await page.evaluate(() => setTable(true))
  await page.locator('[data-actor=ira]').first().waitFor()
  await layout(page, shell + '-table')
  await page.evaluate(() => {
    const caption = document.querySelector('.np-caption')
    caption.hidden = false
    caption.textContent = 'Реплика персонажа с длинным именем. '.repeat(5)
  })
  await layout(page, shell + '-caption')
  await page.evaluate(() => { document.querySelector('.np-caption').hidden = true })
  await checkSoundLabels(page, 'ru', initial.muted)
  if (shell === 'web') await shot(page, 'table-square')
  await drag(page, 'square')
  await click(trigger)
  await choose('circle')
  await choose('garnet')
  await checkFaces(page, 'circle')
  await page.locator(pref('brightness')).press('End')
  await page.locator(pref('volume')).press('Home')
  await page.selectOption(pref('language'), 'en')
  await page.keyboard.press('Control+s')
  await page.keyboard.press('t')
  assert.deepEqual(await page.evaluate(() => sent), [])
  const bright = { shape: 'circle', theme: 'garnet', brightness: 140, volume: 0, muted: false }
  await state(page, bright, null)
  await brightness(page, panel, 140)
  await click(action('apply'))
  await state(page, bright, bright)
  await brightness(page, '.rn-cell.rn-turn', 140)
  assert.deepEqual(await storedLanguage(), ['en'])
  await page.reload()
  await setup(page, 'en')
  await state(page, bright, bright)
  await page.evaluate(() => setTable(true))
  await drag(page, 'circle')
  await click(trigger)
  await checkLabels(page, 'en')
  await layout(page, shell + '-preview-en')
  await click(action('reset'))
  await state(page, initial, bright)
  assert.equal(await page.inputValue(pref('language')), 'ru')
  await click(action('cancel'))
  await state(page, bright, bright)
  await click(trigger)
  await choose('hex')
  await choose('night')
  await setRange(pref('brightness'), 100)
  await setRange(pref('volume'), 55)
  await click(pref('muted'))
  await click(action('apply'))
  const hex = { ...dark, volume: 55, brightness: 100 }
  await state(page, hex, hex)
  assert.deepEqual(await storedLanguage(), [])
  if (shell === 'desktop') await shot(page, 'table-night-hex')
  await drag(page, 'hex')
  await checkSoundLabels(page, 'en', hex.muted)
  await click('#np-sound')
  assert.equal(await page.getAttribute('[data-sound-level=muted]', 'aria-label'), 'Unmute')
  await setRange('[data-sound-level=volume]', 73)
  await click('[data-sound-level=muted]')
  assert.equal(await page.getAttribute('[data-sound-level=muted]', 'aria-label'), 'Mute')
  const adjusted = { ...hex, volume: 73, muted: false }
  await state(page, adjusted, adjusted)
  await page.keyboard.press('Escape')
  await page.evaluate(() => sound.update(window.speaker, true))
  await click('#np-music')
  await page.locator('[data-sound=common]').setInputFiles({
    name: 'silence.wav', mimeType: 'audio/wav', buffer: silentWave(),
  })
  await page.waitForFunction(() => media[0].readyState >= 2 && !media[0].paused)
  await page.keyboard.press('Escape')
  await click(trigger)
  assert.equal(await page.inputValue(pref('volume')), '73')
  assert.ok(!await page.isChecked(pref('muted')))
  await click(pref('muted'))
  assert.ok(await page.evaluate(() => media[0].paused))
  await state(page, { ...adjusted, muted: true }, adjusted)
  await click(action('close'))
  await page.waitForFunction(() => !media[0].paused)
  await state(page, adjusted, adjusted)
  await page.reload()
  await setup(page, 'en')
  await state(page, adjusted, adjusted)
  await page.evaluate(() => prefs.open())
  await click(action('reset'))
  await click(action('apply'))
  assert.deepEqual(await storedLanguage(), ['ru'])
  await state(page, initial, initial)
  await page.reload()
  await setup(page, 'ru')
  await page.evaluate(() => prefs.open())
  await checkLabels(page, 'ru')
  await choose('daylight')
  await state(page, { ...initial, theme: 'daylight' }, initial)
  await click(action('apply'))
  await page.reload()
  await setup(page, 'ru')
  const daylight = { ...initial, theme: 'daylight' }
  await state(page, daylight, daylight)
  await click(trigger)
  await choose('night')
  await page.evaluate(() => prefs.close())
  await state(page, daylight, daylight)
  await click(trigger)
  await click(action('reset'))
  await click(action('apply'))
  await state(page, initial, initial)
  // The host can close the native dialog during a preview.
  await click(trigger)
  await choose('circle')
  await page.locator(panel).evaluate(dialog => dialog.close())
  await page.waitForFunction(() => document.documentElement.dataset.npShape === 'square')
  await state(page, initial, initial)
  await page.evaluate(key => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (k, value) {
      if (k === key) throw new DOMException('Full', 'QuotaExceededError')
      return original.call(this, k, value)
    }
  }, key)
  await click(trigger)
  await choose('garnet')
  await click(action('apply'))
  await state(page, { ...initial, theme: 'garnet' }, initial)
  await page.locator('.np-pref-warning').waitFor()
  await click(trigger)
  assert.ok((await page.locator(panel + ' header p').textContent()).includes('до закрытия'))
  await click(action('cancel'))
  assert.deepEqual(await page.evaluate(() => sent), [])
  assert.deepEqual(errors, [])
  await page.close()
  console.log(shell + ': passed, ru → en → ru, ' + sizes.length + ' viewports × 5 states')
}

try {
  await exercise('web')
  await exercise('desktop')
} finally { await browser.close() }
