// Optional renderer QA. Use the checked-out Desktop renderer and real Runner Web.
// All browser state belongs to this run. No Electron IPC, user profile or writable bridge.
// node --preserve-symlinks tools/qa/theme-audit.mjs --out=before --shots=maker-predicate,web-paper
// node --preserve-symlinks tools/qa/theme-audit.mjs --out=after --compare=before/audit.json
// Optional PLAYWRIGHT_PATH, BROWSER_PATH, --areas=platform,maker,index,web and --width=1024 --height=680.
// Add --contrast=daylight or --contrast=all to find candidate contrast issues.
// Use a new output directory on each run. Add --strict=true to reject
// leftover green UI fills. Canvas content and user colour swatches are excluded.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { platformPage } from '../../desktop/protocol.js'
import { example } from '../../desktop/examples.js'
import { inspect, parse } from '../../desktop/inspect.js'
import { inspectPacks } from '../../desktop/pack-inspector.js'
import { gameController } from '../../desktop/game.js'
import { formatLambda } from '../../script.js'
import { buildProject } from '../../packages/project/index.js'
import { createSession } from '../../packages/engine/index.js'
import { autosaves } from '../../web/autosave.js'
import { serveRunner } from '../../web/server.js'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const options = Object.fromEntries(process.argv.slice(2).map(s => s.slice(2).split('=')))
const origin = 'http://127.0.0.1'
const viewport = { width: Number(options.width || 1366), height: Number(options.height || 768) }
const errors = []
// Playwright may append the room's temporary owner URL to its call log.
const diagnostic = e => String(e.message || e).split('\n')[0].replace(/https?:\/\/\S+/gi, '[URL]').slice(0, 360)
const desktop = gameController()
const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_PATH })
let web

async function launch(area) {
  const page = await browser.newPage({ viewport, locale: 'ru-RU', serviceWorkers: 'block' })
  page.on('pageerror', e => errors.push(area + ' ' + diagnostic(e)))
  page.setDefaultTimeout(10_000)
  page.setDefaultNavigationTimeout(30_000)
  if (area === 'web') {
    const backups = autosaves({ store: { list: () => [], write() {} } })
    web = await serveRunner({ port: 0, desktopPort: -1, backups })
    await page.route(url => url.origin !== new URL(web.url).origin, route => route.abort())
    page.on('response', r => { if (!r.ok()) errors.push('Web ' + r.status() + ' ' + new URL(r.url()).pathname) })
    await page.goto(web.ownerURL())
  } else {
    await page.route('**/*', async route => {
      const url = new URL(route.request().url())
      if (url.origin !== origin || route.request().method() !== 'GET') return route.abort()
      const response = await platformPage(new Request('np://desktop' + url.pathname))
      if (!response.ok) errors.push(area + ' ' + response.status + ' ' + url.pathname)
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers),
        body: Buffer.from(await response.arrayBuffer()) })
    })
    for (const [name, handler] of Object.entries({
      inspect, inspectPacks, parse, format: formatLambda,
      preview: source => createSession(buildProject(source)).view('gm'),
      example: async (key, mode) => {
        const source = await example(key)
        return mode === 'edit' ? source : desktop.play(source, { seed: 1 })
      },
      check: command => desktop.table.check(command),
      status: () => desktop.table.status(),
      editionInfo: () => desktop.editionInfo(),
      generators: (op, ...args) => {
        assert.equal(op, 'catalog')
        return desktop.generators(op, ...args)
      },
      exchange: (op, ...args) => {
        assert.match(op, /^(workshop|changes|music|room|files|report|library|imports|packs)\.(list|access|preview|info|read|catalog|status|formula|formulas)$/)
        return desktop.exchange(op, ...args)
      },
    })) await page.exposeFunction('audit_' + name, handler)
    await page.addInitScript(() => {
      const onQuestion = fn => { window.ask = fn }
      window.npMenu = {
        async state() { return { version: 'QA', play: [], edit: [] } },
        async open() {}, onShow() {}, onQuestion,
      }
      window.np = {
        platform: async () => {}, onShow(fn) { window.showPanel = fn }, onQuestion,
        onStatus() {}, modified() {}, example: window.audit_example,
        inspect: window.audit_inspect, inspectPacks: window.audit_inspectPacks,
        parse: window.audit_parse, format: window.audit_format, preview: window.audit_preview,
        status: window.audit_status, check: window.audit_check, editionInfo: window.audit_editionInfo,
        generators: window.audit_generators, exchange: window.audit_exchange,
      }
    })
    await page.goto(origin + '/desktop/' + area + '.html')
  }
  await page.waitForSelector('body[data-ready]')
  return page
}

const maker = (page, id) => page.locator('[data-maker="' + id + '"]:visible').first()
const tool = (page, id) => page.locator('[data-runner="' + id + '"]:visible,[data-quick="' + id + '"]:visible').first()
const settle = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
async function openExample(page, mode, id = 'lighthouse') {
  await page.locator('[data-story="' + id + '"]').first().click()
  await page.locator('[data-operation="' + mode + '"]').first().click()
  await page.waitForSelector(mode === 'edit' ? '#maker:visible' : '#runner:visible')
  await settle(page)
}

// Only measure painted UI, including generated header ornaments, inside the
// foremost dialog (if any). Game content and semantic signals are out of scope.
function computedPanels(scanContrast) {
  const ignored = [
    'svg', 'img', 'canvas', 'video', 'meter', 'progress', 'option', 'input[type=color]',
    '.gen-legend', '.gen-heat-grid', '.gen-chip', '.mk-zone-sample',
    '.rn-cell', '.rn-grid', '.rn-portrait', '.rn-avatar', '.rn-tag', '.rn-meter', '.rn-bar',
    '.rn-health', '.rn-team', '.rn-enemy', '.rn-ally', '.rn-flag', '.rn-roll', '.rn-danger',
    '.mk-cell', '.mk-tile', '.mk-chip', '.mk-portrait', '.mk-swatch', '.mk-bad', '.mk-error', '.mk-danger',
    '[data-mark-color]', '[data-ink-color]', '[data-swatch]', '[data-material]', '[data-color]',
    '[aria-invalid=true]', '[role=alert]', '.np-pref-portrait', '.np-pref-sample', '.sky',
  ].join(',')
  const label = e => {
    if (e.id) return '#' + CSS.escape(e.id)
    const classes = Array.from(e.classList).slice(0, 3)
    const data = ['maker', 'runner', 'workshop', 'quick', 'pref', 'action'].find(k => e.dataset[k])
    const target = data ? '[data-' + data + '=' + CSS.escape(e.dataset[data]) + ']' : ''
    return (classes.length ? '.' + classes.map(c => CSS.escape(c)).join('.') : e.localName) + target
  }
  const visible = e => {
    const { left, top, right, bottom } = e.getBoundingClientRect()
    const width = Math.min(innerWidth, right) - Math.max(0, left)
    const height = Math.min(innerHeight, bottom) - Math.max(0, top)
    if (width < 2 || height < 2 || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return 0
    const hit = document.elementFromPoint(Math.max(0, left) + width / 2, Math.max(0, top) + height / 2)
    if (!hit || !e.contains(hit) && !hit.contains(e)) return 0
    return Math.round(width * height)
  }
  // Probe normal text against CSS fills. Ignore images and canvas artwork and
  // report contrast candidates for visual review. Never copy text or input values.
  const pen = scanContrast && document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  const colors = new Map(), bases = new WeakMap()
  function parseColor(color) {
    if (!colors.has(color)) {
      pen.clearRect(0, 0, 1, 1)
      pen.fillStyle = color
      pen.fillRect(0, 0, 1, 1)
      const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data
      colors.set(color, [r, g, b, a / 255])
    }
    return colors.get(color)
  }
  const cover = (paint, base) => base.map((v, i) => paint[i] * paint[3] + v * (1 - paint[3]))
  function surface(el) {
    if (!el) return [255, 255, 255]
    if (bases.has(el)) return bases.get(el)
    const s = getComputedStyle(el)
    const fill = parseColor(s.backgroundColor)
    let color = cover(fill, fill[3] === 1 ? [0, 0, 0] : surface(el.parentElement))
    if (s.backgroundImage.startsWith('linear-gradient')) {
      const stops = s.backgroundImage.match(/(?:rgba?|color|oklab|oklch)\([^)]+\)/g) || []
      if (stops.length) {
        const a = cover(parseColor(stops[0]), color)
        const b = cover(parseColor(stops.at(-1)), color)
        color = a.map((v, i) => (v + b[i]) / 2)
      }
    }
    bases.set(el, color)
    return color
  }
  const luminance = rgb => rgb.map(v => v / 255)
    .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
  const hex = rgb => '#' + rgb.map(c => Math.round(c).toString(16).padStart(2, '0')).join('')
  function contrast(el, s) {
    if (el.closest(':disabled,[aria-disabled=true],input[type=range],input[type=file]')) return
    const base = surface(el)
    const ink = cover(parseColor(s.color), base)
    const a = luminance(base), b = luminance(ink)
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
    const min = parseFloat(s.fontSize) >= (Number(s.fontWeight) >= 700 ? 18.67 : 24) ? 3 : 4.5
    return { fg: hex(ink), bg: hex(base), ratio: Math.round(ratio * 100) / 100, min }
  }
  const modal = document.querySelectorAll('dialog:modal')
  const open = [...document.querySelectorAll('dialog[open],.rn-dialog,.rn-layout-menu,.rn-target-menu')].filter(e => e.getClientRects().length)
  const root = modal[modal.length - 1] || open[open.length - 1] || document.body
  const rows = []
  let id = 0
  for (const el of [root, ...root.querySelectorAll('*')]) {
    id++
    if (el.closest(ignored)) continue
    const area = visible(el)
    if (!area) continue
    const selector = (el === root ? '' : label(el.parentElement) + ' > ') + label(el)
    const text = el.matches('input,textarea,select') ||
      [...el.childNodes].some(n => n.nodeType === 3 && n.data.trim())
    const style = getComputedStyle(el)
    const read = (s, suffix) => {
      const row = { key: id + suffix, selector: selector + suffix, area, paints: {} }
      const add = (name, value) => {
        if (value && value !== 'none' && value !== 'rgba(0, 0, 0, 0)') row.paints[name] = value
      }
      if (!suffix && el.matches('input[type=checkbox],input[type=radio]') && s.appearance !== 'none') {
        add('accent-color', s.accentColor)
        rows.push(row)
        return
      }
      add('background-color', s.backgroundColor)
      if (s.backgroundImage.includes('gradient') && !s.backgroundImage.includes('url('))
        add('background-image', s.backgroundImage)
      if (text && !suffix && scanContrast) row.contrast = contrast(el, s)
      if (text || suffix && s.content !== '""') add('color', s.color)
      const sides = new Set()
      for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
        const color = s['border' + side + 'Color']
        if (parseFloat(s['border' + side + 'Width']) && !sides.has(color)) {
          sides.add(color)
          add('border-' + side.toLowerCase() + '-color', color)
        }
      }
      if (!suffix && el.scrollHeight > el.clientHeight + 1 && /scroll|auto/.test(s.overflowY))
        add('scrollbar-color', s.scrollbarColor)
      if (Object.keys(row.paints).length) rows.push(row)
    }
    read(style, '')
    for (const pseudo of ['::before', '::after']) {
      const s = getComputedStyle(el, pseudo)
      if (s.content !== 'none' && s.content !== 'normal' && s.display !== 'none') read(s, pseudo)
    }
  }
  return rows
}

// Report only unchanged painted values. Record warm trim separately so gold
// details do not outrank a whole green dialog or header.
function palette(value) {
  const values = []
  for (const match of value.matchAll(/rgba?\(([\d., %]+)\)|color\(srgb ([\d. /]+)\)/g)) {
    const [r, g, b, a = 1] = (match[1] || match[2]).trim().split(/[, /]+/).map((part, i) =>
      i === 3 ? Number(part) : Math.round(Number(part) * (match[2] ? 255 : 1)))
    if (a < .20) continue
    const green = g - r >= 6 && b - r >= 2 && b - g <= 11
    const warm = r - b >= 25 && g - b >= 11 && r - g <= 77
    if (green || warm) {
      const hex = [r, g, b, Math.round(a * 255)].slice(0, a === 1 ? 3 : 4)
      values.push({ kind: green ? 'green' : 'warm', hex: '#' + hex.map(x => x.toString(16).padStart(2, '0')).join('') })
    }
  }
  return values
}

function compare(rows, ...variants) {
  const index = list => new Map(list.map(row => [row.key, row]))
  const byTheme = variants.map(index), grouped = new Map()
  let sampled = 0, changed = 0
  for (const { key, selector, paints, area } of rows) {
    if (byTheme.some(t => t.get(key)?.selector !== selector)) continue
    for (const [property, value] of Object.entries(paints)) {
      sampled++
      const unchanged = themes.slice(1).filter((_, i) => byTheme[i].get(key).paints[property] === value)
      if (!unchanged.length) {
        changed++
        continue
      }
      const colors = palette(value)
      if (!colors.length) continue
      const id = selector + ' ' + property + ' ' + value + ' ' + unchanged
      if (!grouped.has(id)) grouped.set(id, { selector, property, value, unchanged,
        colors: colors.map(c => c.hex), kind: colors.some(c => c.kind === 'green') ? 'green' : 'warm',
        area: 0, count: 0 })
      const item = grouped.get(id)
      item.area += area
      item.count++
    }
  }
  return { sampled, changed, fixed: [...grouped.values()].sort((a, b) => b.area - a.area) }
}

const screens = {}
const themes = ['emerald', 'night', 'garnet', 'daylight']
const folder = options.out && resolve(options.out)
const shots = new Set((options.shots || '').split(','))
async function theme(page, name) {
  await page.evaluate(id => {
    document.documentElement.dataset.npTheme = id
    for (const animation of document.getAnimations()) {
      if (animation instanceof CSSTransition) animation.finish()
    }
  }, name)
  await settle(page)
}

async function sample(page, name) {
  assert(!screens[name], name + ' already measured')
  await page.mouse.move(1, 1)
  await settle(page)
  const base = await page.locator('html').getAttribute('data-np-theme')
  const rows = [], proxies = []
  try {
    for (const id of themes) {
      await theme(page, id)
      if (id !== 'emerald' && ['desktop-library', 'web-library'].includes(name)) {
        const contrast = await page.locator('#library button.np-primary').evaluate(button => {
          const luminance = color => color.match(/\d+/g).slice(0, 3).map(v => Number(v) / 255)
            .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
            .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
          const light = luminance(getComputedStyle(button).backgroundColor)
          const dark = luminance(getComputedStyle(button.querySelector('svg')).color)
          return (Math.max(light, dark) + 0.05) / (Math.min(light, dark) + 0.05)
        })
        assert.ok(contrast >= 4.5, name + ' · ' + id + ' · play icon contrast ' + contrast)
      }
      proxies.push(await page.evaluate(() => getComputedStyle(document.querySelector(
        'body[data-component=platform],.np-head')).getPropertyValue('--np-panel').trim()))
      rows.push(await page.evaluate(computedPanels, options.contrast === id || options.contrast === 'all'))
      if (folder && (shots.has('all') || shots.has(name) || shots.has(id)))
        await page.screenshot({path: join(folder, name + '-' + id + '.png'), animations: 'disabled'})
    }
  } finally {
    await theme(page, base || 'emerald')
  }
  assert.equal(new Set(proxies).size, themes.length, name + ' did not receive all theme palettes')
  const result = compare(...rows)
  for (const [i, list] of rows.entries()) {
    const checked = list.filter(row => row.contrast)
    if (!checked.length) continue
    const issues = new Map()
    for (const { selector, contrast: pair } of checked) {
      if (pair.ratio < pair.min) issues.set(selector + pair.fg + pair.bg, { selector, ...pair })
    }
    result.contrast ??= {}
    result.contrast[themes[i]] = { checked: checked.length, review: [...issues.values()] }
  }
  result.palette = Object.fromEntries(themes.map((id, i) => [id, proxies[i]]))
  assert(result.sampled, 'No visible styles on ' + name)
  screens[name] = result
  const fills = result.fixed.filter(x => x.property.startsWith('background') && x.kind === 'green')
  console.log(name, result.changed + '/' + result.sampled, fills.length, fills[0]?.selector || '')
}

async function escape(page) {
  await page.keyboard.press('Escape')
  await settle(page)
}

async function dialog(page, name, control, within, marker = 'dialog[open]:visible,.rn-dialog:visible') {
  const count = await page.locator(marker).count()
  await control.click()
  await page.locator(marker).nth(count).waitFor()
  await sample(page, name)
  if (within) await within()
  await escape(page)
  await page.locator(marker).nth(count).waitFor({ state: 'hidden' })
}

async function library(page, prefix) {
  await sample(page, prefix + '-library')
  if (prefix !== 'web') {
    await page.evaluate(() => window.showPanel({ classic: true, action: 'library' }))
    await page.locator('body.np-classic').waitFor()
    await sample(page, prefix + '-classic')
    await page.evaluate(() => window.showPanel({ classic: false, action: 'library' }))
    await page.locator('body.np-compact').waitFor()
    await page.evaluate(() => {
      window.ask({ section: 'NP Platform', message: 'Открыть другой проект?',
        detail: 'Несохранённые изменения будут потеряны.', action: 'Открыть' })
    })
    await page.locator('#replace[open]').waitFor()
    await sample(page, prefix + '-confirm')
    await escape(page)
  }
  await dialog(page, prefix + '-blank', page.locator(
    prefix === 'web' ? '[data-operation=blank]' : '[data-quick=blank]'))
}

async function generatorTabs(page, prefix) {
  const tabs = page.locator('.np-generator:visible [data-gen-tab]')
  const ids = await tabs.evaluateAll(items => items.map(el => el.dataset.genTab))
  assert.equal(ids[0], 'general')
  assert(ids.length >= 5)
  for (const id of ids.slice(1)) {
    await page.locator('.np-generator:visible [data-gen-tab="' + id + '"]').click()
    await sample(page, prefix + '-generator-' + id)
  }
}

async function makerPanels(page) {
  const by = id => maker(page, id)
  const open = (id, button = by(id), nested) => dialog(page, 'maker-' + id, button, nested)
  const section = async id => { await by(id).click(); await sample(page, 'maker-' + id) }
  await library(page, 'maker')
  await openExample(page, 'edit')
  await sample(page, 'maker-map')
  await open('docks', page.locator('[data-dock=panes]'))
  await page.locator('[data-tool=zone]').click()
  await page.locator('[data-zone-preset=trap]').click()
  await page.locator('.mk-tile[data-cell="0,0"]').click()
  await by('edit-zone').waitFor()
  await sample(page, 'maker-zones')
  await open('edit-zone')
  await section('rules')
  await open('common-rules', by('common-rules'), async () => {
    for (const id of ['add-function', 'add-enum', 'add-struct']) await open(id)
  })
  const step = page.locator('button').filter({ hasText: /^Шаг\s*Клетка/ }).first()
  await open('action', step, async () => {
    for (const id of ['predicate', 'expression', 'effect'])
      await open(id, page.locator('dialog[open] [data-visual=' + id + ']').first())
  })
  await open('add-status', by('add-status'), () =>
    open('hook', page.locator('.mk-status-hook-button').first()))
  await section('entities')
  await page.locator('[data-entity=ira]').first().click()
  await open('access', page.getByText('Карточка и доступ', { exact: true }).first())
  await open('entity-library', by('entity-library'), async () => {
    await page.locator('[data-library-tab=entities]').click()
    await page.locator('[data-library-entry=ira]').click()
    await open('use-sample')
  })
  await section('campaign')
  for (const id of ['modes', 'timers', 'parameters', 'generators', 'packs', 'panels', 'privacy', 'assets']) {
    await page.locator('[data-campaign="' + id + '"]').click()
    await sample(page, 'maker-' + id)
    if (id === 'modes') await open('mode', page.locator('.mk-main [data-mode] .mk-item').first())
    if (id === 'modes') await open('portal-graph')
    if (id === 'parameters') await open('add-parameter')
    if (id === 'generators') await open('forest', page.locator('[data-generator-preset=forest]'),
      () => generatorTabs(page, 'maker'))
    if (id === 'packs') await open('pack-copy', page.locator('[data-pack=upgrade]'))
  }
  await open('preview')
  await by('file').click()
  await by('source').click()
  await page.locator('.mk-source-json').waitFor()
  await sample(page, 'maker-source')
}

async function runnerPanels(page, prefix) {
  const button = key => tool(page, key)
  const open = (id, control = button(id), within) => dialog(page, prefix + '-' + id, control, within)
  await library(page, prefix)
  await open('preferences', page.locator('#np-preferences'))
  if (prefix === 'web') {
    await open('server', page.locator('#np-server'), () =>
      open('backups', page.locator('#server-backups')))
    await open('guide', page.locator('[data-operation=guide]'))
  }
  await openExample(page, 'play')
  await sample(page, prefix + '-table')
  await page.locator('.rn-piece').first().click({ button: 'right' })
  await page.locator('.rn-target-menu').waitFor()
  await sample(page, prefix + '-context')
  await escape(page)
  await open('sound', page.locator('#np-sound'))
  await open('music', page.locator('#np-music'))
  await dialog(page, prefix + '-layout', button('layout'), null, '.rn-layout-menu:visible')
  for (const id of ['details', 'mode', 'clock', 'bindings', 'room', 'tools', 'help', 'paper', 'import', 'catalog']) await open(id)
  for (const [main, id, type] of [['room', 'changes', 'changes'], ['tools', 'excursion', 'trip'],
    ['tools', 'editions', 'editions']]) {
    await button(main).click()
    await button(id).click()
    await page.locator('.rn-dialog.rn-' + type).waitFor()
    await sample(page, prefix + '-' + id)
    if (id === 'excursion') {
      await page.locator('[data-trip=adapt]:visible').click()
      await page.locator('.np-generator:visible').waitFor()
      await sample(page, prefix + '-generator-general')
      await generatorTabs(page, prefix)
      await page.locator('[data-trip=discard]').click()
      await page.locator('.np-generator').waitFor({ state: 'hidden' })
    }
    await escape(page)
  }
  await open('workshop', button('workshop'), async () => {
    await page.locator('[data-workshop=entity][data-id=ira]').click()
    await page.locator('[data-workshop=access]').click()
    await page.locator('[data-workshop=reset-card]').waitFor()
    await sample(page, prefix + '-access')
    await page.locator('[data-workshop=formulas]').click()
    await page.locator('[data-workshop=formula]').first().waitFor()
    await sample(page, prefix + '-formulas')
  })
}

async function audit(area) {
  const page = await launch(area)
  try {
    if (area === 'platform') {
      await sample(page, 'platform')
      await dialog(page, 'platform-settings', page.locator('[data-action=settings]'))
    } else if (area === 'maker') await makerPanels(page)
    else await runnerPanels(page, area === 'index' ? 'desktop' : 'web')
  } finally {
    await page.close()
  }
}

const fill = item => item.kind === 'green' && item.property.startsWith('background')
const names = data => new Set(Object.values(data).flatMap(screen =>
  screen.fixed.filter(fill).map(item => item.selector + ' ' + item.property)))
try {
  if (folder) await mkdir(folder)
  for (const area of (options.areas || 'platform,maker,index,web').split(',')) {
    assert(['platform', 'maker', 'index', 'web'].includes(area))
    try { await audit(area) } catch (e) {
      console.error(area, diagnostic(e))
      errors.push(area + ': ' + diagnostic(e))
    }
  }
  const fixed = names(screens)
  console.log(Object.keys(screens).length, 'screens,', fixed.size, 'fixed green surfaces')
  if (options.compare) {
    const before = JSON.parse(await readFile(options.compare, 'utf8'))
    assert.deepEqual(before.viewport, viewport)
    const common = Object.keys(before.screens).filter(id => Object.hasOwn(screens, id))
    assert(common.length, 'No matching screens')
    console.log('Compared', common.length, 'screens, only those present in both runs')
    const original = names(common.map(id => before.screens[id]))
    const current = names(common.map(id => screens[id]))
    console.log('Removed', [...original].filter(key => !current.has(key)))
    console.log('Added', [...current].filter(key => !original.has(key)))
  }
  if (folder) await writeFile(join(folder, 'audit.json'),
    JSON.stringify({ viewport, themes, screens }, null, 2) + '\n', { flag: 'wx' })
  assert.deepEqual(errors, [])
  if (options.strict) assert.deepEqual([...fixed], [], 'Green interface surfaces survived a theme change')
} finally {
  await browser.close()
  await web?.close()
  await desktop.close()
}
