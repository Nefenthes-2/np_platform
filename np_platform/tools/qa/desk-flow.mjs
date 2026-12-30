// Desktop table rehearsal. Use real controls and a separate local browser profile.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { serveRunner } from './web-target.mjs'
import { lesson } from './guide-shots.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const service = await serveRunner({ port: 0 })
const guide = await lesson('desk', 'dk60')
const output = process.env.NP_SCREENSHOTS
const errors = []
const control = id => '[data-runner="' + id + '"]'
const panel = id => '[data-window="' + id + '"]'
const dock = id => '[data-window-dock="' + id + '"]'
const tab = id => '.rn-side [data-tab="' + id + '"]'
const bounds = el => el.evaluate(e => {
  const { x, y, width, height } = e.getBoundingClientRect()
  return [x, y, width, height].map(Math.round)
})
const near = (a, b) => assert.ok(a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= 1),
  JSON.stringify({ actual: a, expected: b }))
const middle = r => [r.x + r.width / 2, r.y + r.height / 2]
let browser

// Exercise the real Tab order. A focused control behind another panel
// can have a perfectly valid layout rectangle and still be invisible.
async function walkFocus(page) {
  const start = '.rn-menu [data-runner=library]'
  await page.locator(start).focus()
  const visited = new Set()
  for (let i = 0; i < 160; i++) {
    await page.keyboard.press('Tab')
    const row = await page.evaluate(start => {
      const el = document.activeElement
      const r = el.getBoundingClientRect()
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)
      const name = el.dataset.runner || el.dataset.tab || el.dataset.windowDock || el.className
      return { name, first: el.matches(start), obscured: el.matches(':focus-visible') && !el.contains(hit),
        coveredBy: hit?.closest('[data-window]')?.dataset.window || hit?.tagName }
    }, start)
    assert.ok(!row.obscured, row.name + ' covered by ' + row.coveredBy)
    if (row.first) {
      for (const key of ['zoomIn', 'sheet', 'chat', 'journal']) assert.ok(visited.has(key), key)
      return
    }
    visited.add(row.name)
  }
  assert.fail('Tab did not return to the start of the menu')
}

async function run(blank) {
  const desktop = { width: 1366, height: 768 }
  const page = await browser.newPage({ viewport: desktop, locale: 'ru-RU', serviceWorkers: 'block' })
  page.setDefaultTimeout(7500)
  page.setDefaultNavigationTimeout(30000)
  let calls = 0
  page.on('pageerror', e => errors.push(e.message))
  page.on('request', req => { if (req.url().endsWith('/api/dispatch')) calls++ })
  const at = sel => page.locator(sel).first()
  const key = k => page.keyboard.press(k)
  const click = sel => at(sel).click()
  const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  const shot = async (id, ...sels) => {
    await frame()
    if (output && !blank) await page.screenshot({ path: join(output, id + '.png') })
    if (!blank) await guide.shot(page, id, ...sels.map(at))
  }
  const focus = async sel => assert.ok(await at(sel).evaluate(el => el === document.activeElement),
    'Expected ' + sel + ', focused ' + await page.evaluate(() => document.activeElement.tagName + '.' + document.activeElement.className))
  const drag = async (sel, to, cancel = false) => {
    await page.mouse.move(...middle(await at(sel).boundingBox()))
    await page.mouse.down()
    await page.mouse.move(...to, { steps: 10 })
    if (cancel) await key('Escape')
    await page.mouse.up()
    await frame()
  }
  const viewport = async (width, height) => {
    await page.setViewportSize({ width, height })
    await frame()
    const bad = await page.evaluate(() => Array.from(document.querySelectorAll('.rn-floats > .rn-window, .rn-menu, .rn-side-tabs, .rn-handover, .rn-right, .rn-hero'))
      .filter(el => el.getClientRects().length).filter(el => {
        const { x, y, right, bottom } = el.getBoundingClientRect()
        const floating = el.closest('.rn-floats')
        return (floating && (x < -1 || y < -1 || right > innerWidth + 1 || bottom > innerHeight + 1)) ||
          (el.scrollWidth > el.clientWidth + 2 && !['auto', 'scroll'].includes(getComputedStyle(el).overflowX))
      }).map(el => [el.className, el.scrollWidth, el.clientWidth]))
    assert.deepEqual(bad, [], 'Layout at ' + width)
  }
  const changeLanguage = async (language, theme) => {
    await at('[data-pref=language]').selectOption(language)
    if (theme) await click('[data-pref-option=' + theme + ']')
    const save = '[data-pref-action=apply]'
    if (language === 'en') await shot('apply', save)
    await Promise.all([page.waitForEvent('domcontentloaded'), click(save)])
    await at('html[lang=' + language + '] body[data-ready=true] .rn-game').waitFor()
    await frame()
    assert.equal(await at('html').getAttribute('data-np-theme'), 'daylight')
  }
  const prefs = '#np-preferences', prefsClose = '[data-pref-action=close]'
  const chat = panel('chat'), log = panel('journal'), grip = chat + ' .rn-window-grip'
  const handle = chat + ' .rn-window-handle', logHandle = log + ' .rn-window-handle'
  const layout = control('layout')
  try {
    await page.goto(service.url)
    await at('body[data-ready=true]').waitFor()
    if (blank) {
      await click('[data-operation=blank]')
      await click('[data-blank-source=open]')
      await at('[data-blank=map]').check()
      await click('[data-blank=create]')
    } else {
      await click('[data-story=outpost]')
      await shot('start', '[data-story=outpost]', '[data-operation=play]')
      await click('[data-operation=play]')
    }
    await at('.rn-grid .rn-cell').waitFor()
    await frame()
    const names = async expected => {
      for (const [i, id] of ['open', 'save', 'load'].entries()) {
        const button = at('.rn-menu ' + control(id))
        assert.equal(await button.getAttribute('aria-label'), expected[i])
        assert.ok((await button.getAttribute('data-np-hint')).startsWith(expected[i]))
      }
    }
    await names(['Открыть кампанию', 'Сохранить партию', 'Загрузить сохранение'])
    await shot('chat', tab('chat'))
    await click(tab('chat'))
    await shot('free', dock('chat'))
    const side = await bounds(at('.rn-side'))
    assert.ok((await bounds(at(chat)))[3] >= side[3] - 64, 'Use the whole right panel')
    await click(dock('chat'))
    await at('.rn-floats ' + chat).waitFor()
    await shot('move', handle)
    const old = await bounds(at(chat))
    await drag(handle, [300, 235], true)
    near(await bounds(at(chat)), old)
    await drag(handle, [300, 235])
    const [x, y, w, h] = await bounds(at(chat))
    assert.ok(x < 320 && y < 300)
    await shot('resize', grip, tab('journal'))
    const [gx, gy] = middle(await at(grip).boundingBox())
    await drag(grip, [gx + 76, gy + 52])
    near(await bounds(at(chat)), [x, y, w + 76, h + 52])
    await at(handle).focus()
    await key('ArrowRight')
    await key('Shift+ArrowDown')
    const moved = await bounds(at(chat))
    near(moved, [x + 16, y, w + 76, h + 68])
    await click(tab('journal'))
    await shot('log', dock('journal'))
    await at(dock('journal')).focus()
    await key('Enter')
    await at('.rn-floats ' + log).waitFor()
    await focus(logHandle)
    const journal = await bounds(at(log))
    await shot('prefs', prefs)
    await click(prefs)
    await focus(prefsClose)
    await key('Shift+Tab')
    await focus('[data-pref-action=apply]')
    await key('Tab')
    await focus(prefsClose)
    await key('Escape')
    await focus(prefs)
    await click(prefs)
    await shot('light', '[data-pref-option=daylight]', '[data-pref=language]')
    await changeLanguage('en', 'daylight')
    await at('.rn-floats ' + log).waitFor()
    await at('.rn-floats ' + chat).waitFor()
    near(await bounds(at(chat)), moved)
    near(await bounds(at(log)), journal)
    await names(['Open campaign', 'Save game', 'Load saved game'])
    assert.equal(await at('.rn-chat-list').innerText(), 'Chat messages will appear here.')
    await walkFocus(page)
    await viewport(1024, 680)
    await walkFocus(page)
    await at(logHandle).focus()
    await key('ArrowRight')
    await focus(logHandle)
    await at(handle).focus()
    await key('Shift+ArrowUp')
    await key('Shift+ArrowDown')
    await viewport(1920, 1080)
    await viewport(1366, 768)
    near(await bounds(at(chat)), moved)
    await shot('windows', layout)
    await click(layout)
    await key('Escape')
    await focus(layout)
    await key('Enter')
    await shot('reset', '[data-layout=reset]')
    await click('[data-layout=reset]')
    await focus(layout)
    for (const id of ['journal', 'chat']) {
      assert.equal(await page.locator('.rn-floats ' + panel(id) + ':visible').count(), 0)
      await click(tab(id))
      await at('.rn-side ' + panel(id)).waitFor()
    }
    assert.equal(await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('np.runner.window.v1.')).length), 0)
    await click(tab('sheet'))
    await shot('return', prefs)
    await click(prefs)
    await changeLanguage('ru')
    await viewport(1024, 680)
    assert.equal(calls, 0)
    assert.deepEqual(errors, [])
    console.log(blank ? 'Blank' : 'Outpost', 'two panels, keyboard, mouse, Esc, language, light theme, geometry, reset OK')
  } finally { await page.close() }
}

try {
  if (output) await mkdir(output, { recursive: true })
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true })
  await run(false)
  guide.done()
  await run(true)
} finally {
  await browser?.close()
  await service.close()
}
