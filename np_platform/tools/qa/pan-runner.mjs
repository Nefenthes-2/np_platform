// Pan the actual library board at its lowest zoom. The gesture is timed by
// Node, independently of the page's animation loop. Report pauses, don't hide
// them by setting an FPS cutoff or skipping the start and release of the drag.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { serveRunner } from './web-target.mjs'
import { table, tool, frame } from '../../packages/runner/qa/map-table.mjs'
import { measurePan } from '../../packages/runner/qa/map-pan.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const screens = process.env.NP_SCREENSHOTS
const width = process.argv.includes('--compact') ? 1024 : 1366
const viewport = { width, height: width === 1024 ? 680 : 768 }
const duration = 10_000

async function run(browser, story) {
  const server = await serveRunner({ port: 0 })
  let t
  try {
    t = await table(browser, server, { viewport })
    const { at, page, commands } = t
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await at('[data-story="' + story + '"]').click()
    const { status } = await t.response('example', () => at('[data-operation=play]').click())
    const { view } = status
    await at('.rn-grid .rn-cell').waitFor()
    await at('.rn-side').waitFor()
    for (let i = 0; i < 10 && await at('.rn-grid.rn-named').count(); i++) await at(tool('zoomOut')).click()
    assert.equal(await at('.rn-grid.rn-named').count(), 0)
    const scroll = at('.rn-scroll')
    await scroll.evaluate(el => el.scrollTo(el.scrollWidth / 3, el.scrollHeight / 3))
    await frame(page)
    await wait(500)
    const region = await scroll.boundingBox()
    const x = Math.round(region.x + region.width * .69)
    const y = Math.round(region.y + region.height * .64)
    const dx = Math.round(region.width * .47)
    const dy = Math.round(region.height * .46)
    const selection = () => page.locator('.rn-strip [data-actor].rn-mark').getAttribute('data-actor')
    const selected = await selection()
    await page.mouse.move(x, y)
    if (screens) {
      await mkdir(screens, { recursive: true })
      await page.screenshot({ path: join(screens, 'pan-' + story + '-' + width + '.png') })
    }
    const first = await scroll.evaluateHandle(el => {
      const probe = new AbortController()
      const start = [el.scrollLeft, el.scrollTop]
      let down, input, visible, xMax = 0, yMax = 0, motions = 0
      el.addEventListener('pointerdown', e => {
        if (e.button === 1) down = e.timeStamp
      }, { signal: probe.signal, capture: true })
      el.addEventListener('pointermove', e => {
        if (e.buttons !== 4) return
        input ??= e.timeStamp
        motions++
      }, { signal: probe.signal, capture: true })
      el.addEventListener('scroll', () => {
        xMax = Math.max(xMax, el.scrollLeft - start[0])
        yMax = Math.max(yMax, el.scrollTop - start[1])
        if (input != null && visible == null) requestAnimationFrame(() => { visible ??= performance.now() })
      }, { signal: probe.signal })
      return () => {
        probe.abort()
        return { motions, xMax, yMax, fromDown: visible - down, fromMotion: visible - input }
      }
    })
    let sent = 0, skipped = 0
    const { start, ...pan } = await measurePan(page, async () => {
      await page.mouse.down({ button: 'middle' })
      const begin = performance.now()
      const pending = new Set()
      let failure
      try {
        const move = async (x, y) => { sent++; await page.mouse.move(x, y) }
        await move(x - 9, y - 9)
        for (let i = 1; i < 600; i++) {
          const due = begin + i * duration / 600
          const delay = due - performance.now()
          if (failure) throw failure
          if (delay > 0) await wait(delay)
          if (delay < -16 || pending.size >= 2) { skipped++; continue }
          const part = Math.min(i, 600 - i) / 300
          const hop = move(x - Math.round(9 + part * (dx - 9)), y - Math.round(9 + part * (dy - 9)))
          pending.add(hop)
          hop.then(() => pending.delete(hop), error => { failure = error })
        }
        await Promise.all(pending)
        await wait(Math.max(0, begin + duration - performance.now()))
        await move(x, y)
      } finally { await page.mouse.up({ button: 'middle' }) }
    })
    const result = await first.evaluate(end => end())
    await first.dispose()
    assert.ok(Number.isFinite(result.fromMotion) && result.motions > 0)
    assert.ok(result.xMax >= dx * .9 && result.yMax >= dy * .9, 'Движение по обеим осям')
    assert.ok(Math.abs(start.x - pan.x) < 3 && Math.abs(start.y - pan.y) < 3)
    assert.equal(await selection(), selected)
    assert.equal(commands.length, 0)
    const { tiles } = view.map
    console.log(JSON.stringify({ story, viewport, role: view.role, selected,
      board: [tiles[0].length, tiles.length], unit: start.unit, sent, skipped,
      ...result, ...pan }))
  } finally { try { await t?.close() } finally { await server.close() } }
}

const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true, args: [
  '--disable-background-networking', '--disable-component-update', '--disable-extensions', '--disable-sync',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
] })
try {
  for (const story of ['expedition', 'farhex']) await run(browser, story)
} finally { await browser.close() }
