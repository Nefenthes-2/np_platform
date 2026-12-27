// Repeatable local benchmark. Real Runner, isolated session, no input on live tables.
// Example: node tools/map-performance.mjs --web=dist/NP-Runner-Web-0.6.0 --out=map.json
import { strict as assert } from 'node:assert'
import { writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: {
  web: { type: 'string' }, out: { type: 'string' }, frames: { type: 'string', default: '160' },
  role: { type: 'string', default: 'both' }, width: { type: 'string', default: '1920' },
  height: { type: 'string', default: '1080' }, profile: { type: 'boolean' },
} })
const { serveRunner } = await import(values.web
  ? pathToFileURL(resolve(values.web, 'web/server.js'))
  : new URL('../web/server.js', import.meta.url))
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const viewport = { width: Number(values.width), height: Number(values.height) }
const frames = Number(values.frames)
assert.ok(Number.isInteger(frames) && frames >= 40 && frames <= 2000)
assert.ok(['both', 'player', 'gm'].includes(values.role))
const browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_PATH || undefined })
const report = { game: 'expedition', viewport, browser: browser.version(), frames, runs: [] }
const service = await serveRunner({ port: 0 })
const errors = []
const snap = page => page.evaluate(() => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(() => ok()))))

async function run(role) {
  const page = await browser.newPage({ viewport, locale: 'ru-RU' })
  page.on('pageerror', e => errors.push(e.message))
  page.on('response', r => { if (r.status() >= 400) errors.push(r.status() + ' ' + new URL(r.url()).pathname) })
  let dispatches = 0
  page.on('request', r => { if (r.url().endsWith('/api/dispatch')) dispatches++ })
  const stats = await page.context().newCDPSession(page)
  await stats.send('Performance.enable')
  const measure = async () => Object.fromEntries((await stats.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]))
  await page.goto(service.url)
  await page.click('[data-story=expedition]')
  await page.click('[data-operation=' + (role === 'gm' ? 'play' : 'practice') + ']')
  await page.waitForSelector('.rn-sheet .rn-profile')
  await snap(page)
  const grid = page.locator('.rn-grid')
  const scroll = page.locator('.rn-scroll')
  const rect = await scroll.boundingBox()
  await page.mouse.move(rect.x + rect.width * .42, rect.y + rect.height * .57)
  for (const zoom of ['initial', 'minimum']) {
    if (zoom === 'minimum') {
      for (let n = 0; n < 6; n++) {
        await page.mouse.wheel(0, 100)
        await snap(page)
      }
    }
    const size = await grid.evaluate(g => parseInt(g.style.getPropertyValue('--rn-unit')))
    assert.ok(size > 0 && (zoom !== 'minimum' || size <= 40), 'zoom ' + size)
    const dimensions = await grid.evaluate(g => [g.offsetWidth, g.offsetHeight])
    assert.deepEqual(dimensions, [128 * size, 96 * size])
    let atLimit
    if (zoom === 'minimum') {
      await page.waitForTimeout(140)
      atLimit = await scroll.evaluate(async s => {
        const grid = s.querySelector('.rn-grid')
        const origin = [s.scrollLeft, s.scrollTop]
        const r = s.getBoundingClientRect()
        const events = []
        const observer = new MutationObserver(changes => events.push(changes.length))
        observer.observe(grid, { attributes: true, attributeFilter: ['style'] })
        const start = performance.now()
        for (let n = 0; n < 20; n++) s.dispatchEvent(new WheelEvent('wheel', {
          clientX: r.x + s.clientWidth * .4, clientY: r.y + s.clientHeight * .45,
          deltaY: 100, cancelable: true, bubbles: true,
        }))
        await Promise.resolve()
        observer.disconnect()
        return { ms: +(performance.now() - start).toFixed(1), resets: events.reduce((n, d) => n + d, 0),
          drift: [s.scrollLeft - origin[0], s.scrollTop - origin[1]] }
      })
      assert.deepEqual(atLimit.drift, [0, 0])
      assert.equal(atLimit.resets, 0)
    }
    const measurePan = n => scroll.evaluate(async (s, { n, size }) => {
      const g = s.querySelector('.rn-grid')
      const next = () => new Promise(ok => requestAnimationFrame(ok))
      const animate = i => {
        // Fixed speed in CSS pixels. Bounce inside the board in both axes.
        const bounce = x => 1 - Math.abs(1 - x % 2)
        const x = s.scrollWidth - s.clientWidth, y = s.scrollHeight - s.clientHeight
        s.scrollTo(Math.floor(bounce(.07 + i * 32 / x) * x), Math.floor(bounce(.24 + i * 17 / y) * y))
      }
      animate(0)
      await next()
      await next()
      const counts = { created: 0, removed: 0 }
      const observer = new MutationObserver(list => {
        for (const entry of list) {
          counts.created += entry.addedNodes.length
          counts.removed += entry.removedNodes.length
        }
      })
      observer.observe(g, { childList: true })
      const delays = [], missed = []
      const start = await next()
      let prev = start, seen = 0, maxNodes = 0, prices = 0
      for (let i = 1; i <= n; i++) {
        animate(i)
        const now = await next()
        delays.push(now - prev)
        prev = now
        if (i % 20 === 0) {
          const r = s.getBoundingClientRect(), b = g.getBoundingClientRect()
          const x = Math.floor((r.x + s.clientWidth / 2 - b.x) / size), y = Math.floor((r.y + s.clientHeight / 2 - b.y) / size)
          if (g.querySelector('[data-cell="' + x + ',' + y + '"]')) seen++
          else missed.push({ x, y, dx:r.x - b.x, dy:r.y - b.y, scroll:[s.scrollLeft,s.scrollTop],
            focus:g.querySelector('[tabindex="0"]')?.dataset.cell })
          maxNodes = Math.max(maxNodes, g.querySelectorAll('*').length)
          prices = Math.max(prices, g.querySelectorAll('.rn-price').length)
        }
      }
      await next()
      observer.disconnect()
      delays.sort((a, b) => a - b)
      const ms = p => +delays[Math.ceil(delays.length * p) - 1].toFixed(2)
      return { size, p50: ms(.5), p95: ms(.95), p99: ms(.99), max: ms(1),
        over50: delays.filter(d => d > 50.5).length, elapsed: Math.round(prev - start),
        seen, missed, maxNodes, prices, ...counts }
    }, { n, size })
    await measurePan(20)
    const trace = []
    const collect = e => trace.push(...e.value.filter(v => ['UpdateLayoutTree', 'Layout', 'Paint', 'RasterTask'].includes(v.name)))
    if (values.profile) {
      stats.on('Tracing.dataCollected', collect)
      await stats.send('Tracing.start', { categories: 'devtools.timeline', transferMode: 'ReportEvents' })
    }
    const before = await measure()
    const result = await measurePan(frames)
    const after = await measure()
    if (values.profile) {
      const done = new Promise(ok => stats.once('Tracing.tracingComplete', ok))
      await stats.send('Tracing.end')
      await done
      stats.off('Tracing.dataCollected', collect)
      const trees = trace.filter(e => e.name === 'UpdateLayoutTree')
      const count = trees.reduce((n, e) => n + (e.args?.elementCount || e.args?.endData?.elementCount || 0), 0)
      console.log('Per screen update · elements restyled', Math.round(count / frames),
        'layout passes', trace.filter(e => e.name === 'Layout').length / frames,
        'paint passes', trace.filter(e => e.name === 'Paint').length / frames)
    }
    const cost = key => Math.round((after[key] - before[key]) * 1000)
    const data = { role, zoom, ...result, atLimit, scriptMs: cost('ScriptDuration'), layoutMs: cost('LayoutDuration'),
      styleMs: cost('RecalcStyleDuration'), taskMs: cost('TaskDuration') }
    console.log(JSON.stringify(data))
    assert.equal(result.seen, Math.floor(frames / 20), 'missing hit cells at viewport center')
    report.runs.push(data)
  }
  // Also exercise real drag capture, outside the synthetic timing loop.
  const start = await scroll.evaluate(s => { s.scrollTo(120, 110); return s.scrollLeft })
  await snap(page)
  const x = rect.x + rect.width * .55, y = rect.y + rect.height * .46
  await page.mouse.move(x, y)
  await page.mouse.down({ button: 'middle' })
  await page.mouse.move(x - 200, y - 100, { steps: 14 })
  await page.mouse.up({ button: 'middle' })
  await snap(page)
  assert.ok(await scroll.evaluate(s => s.scrollLeft) > start + 180)
  assert.equal(dispatches, 0)
  await page.close()
}
try {
  for (const role of values.role === 'both' ? ['gm', 'player'] : [values.role]) await run(role)
  assert.deepEqual(errors, [])
  if (values.out) await writeFile(values.out, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' })
} finally {
  await browser.close()
  await service.close()
}
