// Run unchanged before and after a camera change. Counts of real DOM work are
// deterministic enough for regression checks. Report timing, never gate on FPS.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { cellAt, cellCenter } from '../../engine/grid.js'
import { cell, frame, session, table, sample } from './map-table.mjs'

const ms = value => Math.round(value * 100) / 100
function stats(samples) {
  const values = [...samples].sort((a, b) => a - b)
  const p95 = values[Math.ceil(values.length * .95) - 1]
  return { p95: values.length ? ms(p95) : null, max: ms(values.at(-1) ?? 0),
    total: ms(values.reduce((sum, n) => sum + n, 0)) }
}

// Observe the already-mounted scroller, without replacing the application's
// listeners. Its own capture phase starts the timer before Runner's handler;
// the listener added last closes it synchronously. Deferred layout is separate.
export async function measurePan(page, gesture) {
  const scroll = page.locator('.rn-scroll').first()
  const probe = await scroll.evaluateHandle(async el => {
    const board = el.querySelector('.rn-grid')
    const events = new AbortController()
    const { signal } = events
    const frames = [], gaps = [], durations = [], tasks = []
    const dom = { mounted: 0, unmounted: 0, added: 0, removed: 0 }
    const mutations = new MutationObserver(list => {
      for (const change of list) {
        for (const child of change.addedNodes) {
          if (child.nodeName === 'CANVAS') dom.added++
          if (child.dataset?.cell) dom.mounted++
        }
        for (const child of change.removedNodes) {
          if (child.nodeName === 'CANVAS') dom.removed++
          if (child.dataset?.cell) dom.unmounted++
        }
      }
    })
    const supported = PerformanceObserver.supportedEntryTypes.includes('longtask')
    const entries = new PerformanceObserver(list => tasks.push(...list.getEntries()))
    if (supported) entries.observe({ type: 'longtask' })
    const raf = () => new Promise(resolve => requestAnimationFrame(resolve))
    await raf()
    let animation, previousScroll, begin, previousFrame = await raf()
    const t0 = performance.now()
    const start = { x: el.scrollLeft, y: el.scrollTop, unit: board.querySelector('.rn-cell').offsetWidth,
      cells: board.querySelectorAll('.rn-cell').length }
    function tick(timestamp) {
      frames.push(timestamp - previousFrame)
      previousFrame = timestamp
      animation = requestAnimationFrame(tick)
    }
    animation = requestAnimationFrame(tick)
    mutations.observe(board, { childList: true, subtree: true })
    el.addEventListener('scroll', () => {
      begin = performance.now()
      if (previousScroll !== undefined) gaps.push(begin - previousScroll)
      previousScroll = begin
    }, { capture: true, signal })
    el.addEventListener('scroll', () => durations.push(performance.now() - begin), { signal })
    return async () => {
      // Include the last wheel/pointer event and the subsequent paint opportunity.
      await raf()
      await raf()
      const end = performance.now()
      cancelAnimationFrame(animation)
      events.abort()
      mutations.disconnect()
      const finish = { x: el.scrollLeft, y: el.scrollTop, cells: board.querySelectorAll('.rn-cell').length }
      tasks.push(...entries.takeRecords())
      entries.disconnect()
      return { start, ...finish, ...dom, frames, gaps, durations, elapsed: end - t0,
        tasks: supported ? tasks.filter(t => t.startTime >= t0 && t.startTime < end).map(t => t.duration) : null }
    }
  })
  let raw
  try {
    await gesture()
  } finally {
    try { raw = await probe.evaluate(stop => stop()) } finally { await probe.dispose() }
  }
  const { frames, gaps, durations, tasks, elapsed, ...result } = raw
  const animation = stats(frames), scrollGaps = stats(gaps), handlers = stats(durations)
  const long = tasks && stats(tasks)
  assert.equal(gaps.length, Math.max(0, durations.length - 1))
  assert.ok(frames.length >= 2, 'Отсутствуют кадры во время сдвига')
  return { ...result, elapsedMs: ms(elapsed), frames: frames.length, frameP95: animation.p95,
    frameMax: animation.max, framesOver50: frames.filter(n => n > 50).length,
    scrolls: durations.length, scrollGapP95: scrollGaps.p95, scrollGapMax: scrollGaps.max,
    scrollHandlerMs: handlers.total, scrollHandlerP95: handlers.p95, scrollHandlerMax: handlers.max,
    longTasks: tasks?.length ?? null, longTaskMax: long?.max ?? null, longTaskMs: long?.total ?? null }
}

async function benchmark(t, grid, small) {
  const { page, at, commands } = t
  const scroll = at('.rn-scroll')
  const box = await scroll.boundingBox()
  if (small) {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    for (let i = 0; i < 5; i++) {
      await page.mouse.wheel(0, 100)
      await frame(page)
    }
  }
  await scroll.evaluate(el => el.scrollTo(el.scrollWidth / 2, el.scrollHeight / 2))
  await page.waitForFunction(() => {
    const grid = document.querySelector('.rn-grid')
    const tile = grid.querySelector('.rn-cell')
    const scroll = document.querySelector('.rn-scroll')
    const size = tile.offsetWidth
    return grid.querySelectorAll('.rn-cell').length >= scroll.clientWidth * scroll.clientHeight / size ** 2
  })
  // Canvas blocks finish immediately, empty keyboard targets follow when idle.
  await scroll.evaluate(el => new Promise(resolve => {
    let end
    const changes = new MutationObserver(settle)
    changes.observe(el.querySelector('.rn-grid'), { childList: true, subtree: true })
    function settle() {
      clearTimeout(end)
      end = setTimeout(() => { changes.disconnect(); resolve() }, 300)
    }
    settle()
  }))
  const from = [box.x + box.width * .78, box.y + box.height * .64]
  const to = [box.x + box.width * .19, box.y + box.height * .16]
  await page.mouse.move(...from)
  const stats = await page.context().newCDPSession(page)
  await stats.send('Performance.enable')
  const metrics = async () => Object.fromEntries((await stats.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]))
  const initial = await metrics()
  const trace = process.argv.includes('--trace') && small && grid === 'hex'
  const events = [], reasons = new Map(), subtrees = new Set()
  if (trace) {
    stats.on('Tracing.dataCollected', packet => {
      for (const { name, args } of packet.value) {
        if (!name.includes('InvalidationTracking')) continue
        const data = args.data || {}
        if (data.reason?.includes('subtree')) subtrees.add(data.nodeId)
        const key = [name.split('Invalidation')[0], data.nodeName?.split(' ')[0], data.reason, data.extraData, data.selectorPart].join(' ')
        reasons.set(key, (reasons.get(key) || 0) + 1)
      }
      for (const e of packet.value) if (e.name === 'UpdateLayoutTree' && e.dur > 15000)
        events.push([Math.round(e.dur / 1000), e.args?.elementCount,
          e.args?.beginData?.stackTrace?.slice(0, 3).map(f => f.functionName + '@' + f.lineNumber)])
    })
    await stats.send('Tracing.start', { categories: 'devtools.timeline,disabled-by-default-devtools.timeline.stack,disabled-by-default-devtools.timeline.invalidationTracking' })
  }
  let shifted
  const { start, ...pan } = await measurePan(page, async () => {
    await page.mouse.down({ button: 'middle' })
    await page.mouse.move(...to, { steps: 28 })
    await frame(page)
    shifted = await scroll.evaluate(el => [el.scrollLeft, el.scrollTop])
    await page.mouse.move(...from, { steps: 28 })
    await page.mouse.up({ button: 'middle' })
  })
  assert.ok(shifted[0] - start.x >= from[0] - to[0] - 3 && shifted[1] - start.y >= from[1] - to[1] - 3, 'СКМ')
  assert.ok(Math.abs(start.x - pan.x) <= 2 && Math.abs(start.y - pan.y) <= 2)
  assert.ok(pan.cells < 2500 && pan.scrolls >= 5)
  assert.equal(commands.length, 0)
  assert.ok(pan.mounted + pan.unmounted < 32, 'An empty pan must retain the current window of buttons')
  const after = await metrics()
  if (trace) {
    const stop = new Promise(resolve => stats.once('Tracing.tracingComplete', resolve))
    await stats.send('Tracing.end')
    await stop
    for (const backendNodeId of [...subtrees].slice(0, 5)) {
      const { node } = await stats.send('DOM.describeNode', { backendNodeId }).catch(() => ({}))
      if (node) console.log('Invalidated element', node.nodeName, node.attributes?.slice(0, 2))
    }
    console.log('Most frequent invalidations', [...reasons].sort((a,b) => b[1] - a[1]).slice(0, 14))
    console.log('Recalculations over 15 ms [ms, elements, calls]', JSON.stringify(events.slice(0, 16)))
  }
  await stats.detach()
  const rendering = Object.fromEntries(['LayoutCount', 'RecalcStyleCount', 'LayoutDuration', 'RecalcStyleDuration'].map(name =>
    [name, ms((after[name] - initial[name]) * (name.endsWith('Duration') ? 1000 : 1))]))
  // Keep the original handler columns for comparisons against older runs.
  console.log(JSON.stringify({ grid, unit: start.unit, before: start.cells, ...pan, ...rendering,
    workMs: pan.scrollHandlerMs, workP95: pan.scrollHandlerP95 }))
  assert.ok(await at('.rn-scroll:has(.rn-grid)').isVisible())
}

// Scroll to completely different terrain. Its empty cell has no DOM node
// during the gesture; a right click must target its exact coordinates now,
// even before the keyboard buttons of the new viewport have all been built.
async function hitAfterPan({ page, at, commands }, grid) {
  const box = await at('.rn-scroll').boundingBox()
  const x = box.x + box.width * .74, y = box.y + box.height * .5
  await page.mouse.move(x, y)
  await page.mouse.down({ button: 'middle' })
  await page.mouse.move(box.x + box.width * .16, y, { steps: 6 })
  await frame(page)
  const rect = await at('.rn-grid').boundingBox()
  const size = await at('.rn-grid .rn-cell').evaluate(button => button.offsetWidth)
  const pos = cellAt({ grid }, { x: x - rect.x, y: y - rect.y }, size)
  const center = cellCenter({ grid }, pos, size)
  const target = cell(pos.x, pos.y)
  assert.equal(await at(target).count(), 0, 'Кнопка за пределами старого окна')
  await page.mouse.up({ button: 'middle' })
  await page.mouse.click(rect.x + center.x, rect.y + center.y, { button: 'right' })
  await at('.rn-target-menu').waitFor()
  assert.equal(await at('.rn-target-menu').getAttribute('aria-label'), 'Клетка ' + pos.x + ', ' + pos.y)
  await page.keyboard.press('Escape')
  await at(target + ':focus').waitFor()
  assert.equal(commands.length, 0)
  console.log(grid, 'ПКМ сразу после сдвига, возврат фокуса в клетку', pos)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await session(async (browser, server) => {
    for (const grid of process.argv.includes('--trace') ? ['hex'] : ['square', 'hex']) {
      const t = await table(browser, server)
      try {
        await t.open(await sample(grid))
        if (!process.argv.includes('--trace')) await benchmark(t, grid, false)
        await benchmark(t, grid, true)
        await hitAfterPan(t, grid)
      } finally { await t.close() }
    }
  })
}
