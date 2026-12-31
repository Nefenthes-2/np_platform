// The driver runs in Node, independently of requestAnimationFrame in Maker.
// Awaiting every move (or driving input from the page) hides back pressure.
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

const round = value => Math.round(value * 100) / 100

// Times are in milliseconds. Use unrounded intervals, including both edges
// of the gesture, and keep the offsets of all pauses in the exported report.
export function intervals(times, start, end) {
  const values = [], pauses = []
  let previous = start, frames = 0
  for (let i = 0; i <= times.length; i++) {
    const t = i === times.length ? end : times[i]
    if (t <= previous || t > end) continue
    const dt = t - previous
    values.push(dt)
    if (dt > 50) pauses.push({ at: round(previous - start), ms: round(dt) })
    if (i < times.length) frames++
    previous = t
  }
  values.sort((a, b) => a - b)
  return { frames, p95: round(values[Math.ceil(values.length * 0.95) - 1]),
    max: round(values.at(-1)), over50: pauses.length, pauses }
}

// Capture in the page, without layout reads or screenshots during the drag.
function arm(chart) {
  const ground = chart.querySelector('.mk-ground').getContext('2d')
  const board = chart.querySelector('.mk-board')
  const inspector = document.querySelector('[data-pane=inspector]')
  const selected = document.querySelector('[data-party=ira][aria-pressed=true]')
  let mounts = 0, removals = 0
  const cells = new MutationObserver(list => {
    for (const entry of list) {
      mounts += entry.addedNodes.length
      removals += entry.removedNodes.length
    }
  })
  cells.observe(board, { childList: true })
  const original = [chart.dataset.left, chart.dataset.top, chart.dataset.step]
  const frames = [], positions = [], terrain = [], tasks = []
  let down, first, up, moving, done, count = 0, maxInputLag = 0
  const mark = name => performance.mark('maker-camera-' + name).startTime
  const observer = new PerformanceObserver(list => {
    for (const entry of list.getEntries()) tasks.push(entry)
  })
  observer.observe({ type: 'longtask' })
  const longFrames = [], focus = []
  const slow = new PerformanceObserver(list => longFrames.push(...list.getEntries()))
  if (PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')) slow.observe({ type: 'long-animation-frame' })
  const clear = ground.clearRect
  ground.clearRect = function (...args) {
    if (down != null) terrain.push(performance.now() - down)
    return clear.apply(this, args)
  }
  const changes = new MutationObserver(() => {
    if (down == null) return
    const dx = +chart.dataset.left - original[0], dy = +chart.dataset.top - original[1]
    const last = positions.at(-1)
    if (dx === (last?.[1] ?? 0) && dy === (last?.[2] ?? 0)) return
    if (!positions.length) mark('changed')
    positions.push([performance.now(), dx, dy])
  })
  changes.observe(chart, { attributes: true, attributeFilter: ['data-left', 'data-top'] })
  const abort = new AbortController()
  const listen = (type, f) => chart.addEventListener(type, f, { capture: true, signal: abort.signal })
  listen('focusin', e => { if (count && !up) focus.push([performance.now() - down, e.target.dataset.cell]) })
  listen('pointerdown', e => {
    if (e.isTrusted) down = mark('down')
  })
  listen('pointermove', e => {
    if (e.isTrusted && down != null && !up && e.buttons) {
      if (!count++) {
        first = mark('move')
        moving = e.timeStamp
      }
      maxInputLag = Math.max(maxInputLag, performance.now() - e.timeStamp)
    }
  })
  let finish
  window.finishCamera = new Promise(resolve => { finish = resolve })
  listen('pointerup', e => {
    if (e.isTrusted) {
      up = mark('up')
      close().then(finish)
    }
  })
  const frame = () => {
    if (done) return
    frames.push(performance.now())
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
  async function close() {
    // Include a last slow release, even if the pointer was already back.
    for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame)
    done = mark('end')
    abort.abort()
    changes.disconnect()
    cells.disconnect()
    delete ground.clearRect
    tasks.push(...observer.takeRecords())
    observer.disconnect()
    longFrames.push(...slow.takeRecords())
    slow.disconnect()
    const { left, top, step } = chart.dataset
    const same = chart.isConnected && board.isConnected && inspector.isConnected &&
      !!inspector.getClientRects().length && (!selected || selected.isConnected && selected.matches('[aria-pressed=true]'))
    return { mounts, removals, frames, positions, terrain, down, first, moving, up, done, count, same, maxInputLag,
      origin: performance.timeOrigin, focus, longFrames: longFrames.filter(e => e.startTime >= down)
        .map(e => ({ at: e.startTime - down, ms: e.duration, style: e.styleAndLayoutStart ? e.startTime + e.duration - e.styleAndLayoutStart : 0,
          scripts: e.scripts.map(s => [s.sourceFunctionName, s.duration, s.forcedStyleAndLayoutDuration]) })),
      offset: [+left - original[0], +top - original[1]], zoomed: step !== original[2],
      dirty: !document.querySelector('#draft-dot').hidden, dragging: chart.classList.contains('mk-dragging'),
      tasks: tasks.filter(e => e.startTime < done && e.startTime + e.duration >= down)
        .map(e => ({ at: e.startTime - down, ms: e.duration })) }
  }
}

async function drag(cdp, { x, y, dx, dy, duration, button }) {
  const buttons = button === 'middle' ? 4 : 1
  const point = (type, distance, pressed = true) => cdp.send('Input.dispatchMouseEvent', {
    type, x: x + Math.round(dx * distance), y: y + Math.round(dy * distance),
    button, buttons: pressed ? buttons : 0, clickCount: type === 'mouseMoved' ? 0 : 1,
  })
  // Four full diagonals and returns. Do not replay a missed input burst.
  const calls = [], sent = [], start = performance.now()
  calls.push(point('mousePressed', 0))
  const period = 1000 / 120
  for (let n = 1; n * period < duration; n++) {
    const wait = start + n * period - performance.now()
    if (wait > 0) await delay(wait)
    const elapsed = performance.now() - start
    n = Math.max(n, Math.floor(elapsed / period))
    if (elapsed >= duration) break
    sent.push(elapsed)
    const phase = (n * period / duration * 16 + 1) % 4
    calls.push(point('mouseMoved', 1 - Math.abs(phase - 2)))
  }
  while (performance.now() - start < duration) await delay(1)
  calls.push(point('mouseMoved', 0), point('mouseReleased', 0, false))
  const elapsed = performance.now() - start
  await Promise.all(calls)
  return intervals(sent, 0, elapsed)
}

// In Chromium, multiple reporters can describe the same presentation.
// Count a timestamp just once and only in the measured renderer process.
function compositor(trace, data, paints) {
  if (paints) {
    const times = paints.map(t => t - data.origin)
    return presentation(times, times.find(t => t >= data.positions[0][0]), data, 'paint')
  }
  const marker = name => trace.find(e => e.name === 'maker-camera-' + name)
  const { ts, pid } = marker('down')
  const after = marker('changed').ts
  const local = time => (time - ts) / 1000 + data.down
  const events = trace.filter(e => e.pid === pid).sort((a, b) => a.ts - b.ts)
  const presents = [], submitted = new Set()
  let first
  for (const e of events) {
    const id = e.id2?.local
    if (e.name === 'SubmitCompositorFrameToPresentationCompositorFrame' && e.ph === 'b' && id) {
      if (e.ts >= after) submitted.add(id)
    }
    if (e.name !== 'SwapEndToPresentationCompositorFrame' || e.ph !== 'e') continue
    const t = local(e.ts)
    if (first == null && submitted.has(id)) first = t
    if (presents.at(-1) !== t) presents.push(t)
  }
  return presentation(presents, first, data, 'swap')
}

function presentation(presents, first, data, source) {
  assert.ok(first != null && first < data.up && presents.length, 'Missing ' + source + ' frame presentation')
  const release = presents.find(t => t >= data.up) ?? data.up
  const result = intervals(presents, data.down, release)
  return { ...result, source, firstMoveMs: round(first - data.moving), fromPressMs: round(first - data.down),
    releaseMs: round(release - data.up) }
}

// Optional performance trace. Keep only long operations on the renderer
// thread, without serializing source URLs, stacks or user data.
function profileTasks(trace) {
  const start = trace.find(e => e.name === 'maker-camera-down')
  const end = trace.find(e => e.name === 'maker-camera-end')
  return trace.filter(e => e.pid === start.pid && e.tid === start.tid && e.dur >= 20000 &&
    e.ts <= end.ts && e.ts + e.dur >= start.ts).sort((a, b) => a.ts - b.ts)
    .map(e => {
      const tag = e.args?.chrome_mojo_event_info?.mojo_interface_tag
      const task = { name: e.name, at: round((e.ts - start.ts) / 1000), ms: round(e.dur / 1000) }
      if (typeof tag === 'string' && /^[\w.]{1,80}\.mojom\.\w{1,80}$/.test(tag)) task.service = tag
      return task
    })
}

export async function measure(page, chart, gesture, paints, profile) {
  const cdp = await page.context().newCDPSession(page)
  const trace = []
  const categories = '-*,blink.user_timing,disabled-by-default-devtools.timeline.frame' +
    (profile ? ',toplevel,ipc,mojom,renderer.scheduler,devtools.timeline,blink,v8,blink_gc,disabled-by-default-v8.gc' : '')
  cdp.on('Tracing.dataCollected', ({ value }) => {
    for (const e of value) if (profile && e.dur >= 20000 || e.name.startsWith('maker-camera-') ||
      e.name === 'SubmitCompositorFrameToPresentationCompositorFrame' ||
      e.name === 'SwapEndToPresentationCompositorFrame') trace.push(e)
  })
  if (!paints || profile) await cdp.send('Tracing.start', { categories, transferMode: 'ReportEvents' })
  await chart.evaluate(arm)
  const driver = await drag(cdp, gesture)
  await page.waitForFunction(() => window.finishCamera, null, { timeout: 10000 })
  const data = await page.evaluate(() => window.finishCamera)
  await delay(175) // Flush in-flight raster work. The sampling window still ends at release.
  if (!paints || profile) {
    const done = new Promise(resolve => cdp.once('Tracing.tracingComplete', resolve))
    await cdp.send('Tracing.end')
    await done
  }
  await cdp.detach()
  assert.ok(data.down && data.first && data.up && data.positions.length, 'missing trusted input or camera response')
  const { frames, positions, up, down } = data
  const turns = positions.map(([, x]) => Math.sign(x)).filter(sign => sign)
  const crossings = turns.filter((sign, i) => i && sign !== turns[i - 1]).length
  const travel = axis => Math.max(...positions.map(p => p[axis])) - Math.min(...positions.map(p => p[axis]))
  const end = frames.filter(t => t >= up)[1]
  return {
    ...(profile && { operations: profileTasks(trace) }),
    duration: round(up - down), driver, moves: data.count, maxInputLag: round(data.maxInputLag),
    presentation: compositor(trace, data, await paints?.()), raf: intervals(frames, down, end),
    mounts: data.mounts, removals: data.removals,
    camera: intervals(positions.map(([t]) => t), down, up), passes: data.terrain.map(round),
    longTasks: data.tasks, longFrames: data.longFrames, focus: data.focus, travel: [round(travel(1)), round(travel(2))], crossings,
    offset: data.offset.map(round), same: data.same, dirty: data.dirty, zoomed: data.zoomed, dragging: data.dragging,
  }
}
