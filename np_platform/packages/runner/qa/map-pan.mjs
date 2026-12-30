// Run unchanged before and after a camera change. Counts of real DOM work are
// deterministic enough for regression checks. Report timing, never gate on FPS.
import assert from 'node:assert/strict'
import { cellAt, cellCenter } from '../../engine/grid.js'
import { cell, frame, session, table, sample } from './map-table.mjs'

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
  const start = await scroll.evaluate(el => {
    const board = el.querySelector('.rn-grid')
    let t0, prev
    const run = window.pan = { mounted: 0, unmounted: 0, added: 0, removed: 0, frames: [], durations: [] }
    const observer = new MutationObserver(list => {
      for (const change of list) {
        for (const child of change.addedNodes) {
          if (child.nodeName === 'CANVAS') run.added++
          if (child.dataset?.cell) run.mounted++
        }
        for (const child of change.removedNodes) {
          if (child.nodeName === 'CANVAS') run.removed++
          if (child.dataset?.cell) run.unmounted++
        }
      }
    })
    observer.observe(board, { childList: true, subtree: true })
    const events = new AbortController()
    window.addEventListener('scroll', e => {
      if (e.target !== el) return
      t0 = performance.now()
      if (prev) run.frames.push(t0 - prev)
      prev = t0
    }, { capture: true, signal: events.signal })
    el.addEventListener('scroll', () => run.durations.push(performance.now() - t0), { signal: events.signal })
    window.finishPan = () => { observer.disconnect(); events.abort() }
    return { x: el.scrollLeft, y: el.scrollTop, unit: board.querySelector('.rn-cell').offsetWidth,
      cells: board.querySelectorAll('.rn-cell').length }
  })
  await page.mouse.down({ button: 'middle' })
  await page.mouse.move(...to, { steps: 28 })
  await frame(page)
  const shifted = await scroll.evaluate(el => [el.scrollLeft, el.scrollTop])
  assert.ok(shifted[0] - start.x >= from[0] - to[0] - 3 && shifted[1] - start.y >= from[1] - to[1] - 3, 'СКМ')
  await page.mouse.move(...from, { steps: 28 })
  await page.mouse.up({ button: 'middle' })
  await frame(page)
  const pan = await scroll.evaluate(el => {
    window.finishPan()
    return { ...window.pan, x: el.scrollLeft, y: el.scrollTop, cells: el.querySelectorAll('.rn-cell').length }
  })
  assert.ok(Math.abs(start.x - pan.x) <= 2 && Math.abs(start.y - pan.y) <= 2)
  assert.ok(pan.cells < 2500 && pan.durations.length >= 5)
  assert.equal(commands.length, 0)
  assert.ok(pan.mounted + pan.unmounted < 32, 'An empty pan must retain the current window of buttons')
  const ms = value => Math.round(value * 100) / 100
  const p95 = values => ms(values.sort((a, b) => a - b)[Math.floor(values.length * .95)])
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
  const { durations, frames, ...rest } = pan
  console.log(JSON.stringify({ grid, unit: start.unit, before: start.cells, ...rest, scrolls: durations.length, ...rendering,
    workMs: ms(durations.reduce((a, b) => a + b, 0)), workP95: p95(durations), frameP95: p95(frames) }))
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
