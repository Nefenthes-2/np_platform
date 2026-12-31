// Start with an unmodified library game. Rolls and initiative vary in each
// run. Collect the first real occurrence of each lesson across those games.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { serveRunner } from './web-target.mjs'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const frames = process.argv.find(arg => arg.startsWith('--guide-screens='))?.slice('--guide-screens='.length)
const viewport = { width: 1366, height: 768 }
const story = 'watch5'
const inLibrary = '[data-story=' + story + ']'
const tool = id => '[data-runner="' + id + '"]'
const hero = id => '.rn-hero[data-actor="' + id + '"]'
const operation = id => '[data-operation="' + id + '"]'
const errors = [], saved = new Set()
const lesson = ['open', 'fighter', 'accept', 'cleric', 'examine', 'check', 'initiative',
  'rolls', 'sword', 'hit', 'flame', 'next', 'rest', 'camp', 'night', 'dawn']
let browser, service

async function frame(page, name, ...targets) {
  if (!frames || saved.has(name)) return
  assert.ok(lesson.includes(name), name)
  assert.ok(targets.length > 0 && targets.length <= 3, name)
  await page.bringToFront()
  await page.mouse.move(2, 1)
  await page.locator('.rn-moving').first().waitFor({ state: 'hidden' })
  for (const key of targets) await page.locator(key).waitFor()
  await page.evaluate(async () => {
    await document.fonts.ready
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  })
  const boxes = await page.evaluate(keys => keys.map(selector => {
    const node = document.querySelector(selector)
    const r = node.getBoundingClientRect()
    if (node.disabled || !node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)))
      throw Error('Unreachable control ' + selector)
    return r.toJSON()
  }), targets)
  await healthy(page)
  const visible = await page.locator('body').innerText()
  assert.ok(!/127\.0\.0\.1|localhost:|file:\/\/|[a-z]:[\\/]|[?]join=|#owner=/i.test(visible))
  assert.equal(await page.locator('input[type=password]:visible, .rn-invite:visible').count(), 0)
  for (const r of boxes)
    assert.ok(r.x >= 0 && r.y >= 0 && r.right <= 1367 && r.bottom <= 769 && r.width * r.height > 0, name)
  const png = await page.screenshot()
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1366, 768])
  const file = join(frames, 'w551-' + name)
  await writeFile(file + '.png', png, { flag: 'wx' })
  await writeFile(file + '.json', JSON.stringify(boxes), { flag: 'wx' })
  saved.add(name)
}

async function healthy(p) {
  const notice = p.locator('#np-note:not([hidden]):not([data-info]), #transport[open]')
  assert.deepEqual(await notice.allTextContents(), [])
}

const shortcut = key => '.rn-shortcut[data-action="' + key + '"]'
const confirm = tool('confirm')
const raider = '[data-cell="2,1"]'
const tab = name => 'dialog[open][data-current-panel="' + name + '"]'

async function exercise(attempt, size) {
  const page = await browser.newPage({ viewport: size, locale: 'ru-RU', serviceWorkers: 'block' })
  page.setDefaultTimeout(7500)
  page.on('pageerror', e => errors.push(e.message))
  page.on('response', r => {
    const path = new URL(r.url()).pathname
    if (r.status() >= 400 && !(r.status() === 410 && path === '/api/image'))
      errors.push([path, r.status()])
  })
  let view
  const fields = id => view.entities[id].fields
  const snap = (name, ...targets) => size === viewport && frame(page, name, ...targets)
  const click = key => page.locator(key).click()
  async function send(button, method = 'dispatch') {
    const [reply] = await Promise.all([page.waitForResponse(service.url + 'api/' + method), click(button)])
    assert.equal(reply.status(), 200, method)
    const { status, result } = await reply.json()
    if (view) {
      assert.ok(result.ok, result.message || result.code)
      assert.equal(status.view.revision, view.revision + 1)
    }
    view = status.view
    assert.equal(view.role, 'player')
    await healthy(page)
  }

  async function choose(id) {
    await click(hero(id))
    await page.locator('.rn-sheet[data-actor-id="' + id + '"]').waitFor()
  }
  async function panel(id, name) {
    await click('[data-panel=' + id + ']')
    const body = page.locator(tab(id))
    await body.waitFor()
    const focus = name === 'check' ? '.np-sheet-row:last-of-type .np-sheet-stats'
      : name === 'rolls' ? '[data-item=raider] .np-sheet-stats' : '.np-sheet-row:first-of-type .np-sheet-stats'
    await snap(name, tab(id) + ' ' + focus, tab(id) + ' button:not([data-tab])')
    const visible = await body.innerText()
    await page.keyboard.press('Escape')
    await body.waitFor({ state: 'hidden' })
    return visible
  }
  async function action(id, target) {
    await click(shortcut(id))
    if (target) await click(target)
    await page.locator(confirm + ':enabled').waitFor()
    if (id === 'Дуэль') await snap('accept', confirm)
    if (id === 'Меч') await snap('hit', confirm)
    await send(confirm)
    await page.locator(confirm).waitFor({ state: 'hidden' })
  }
  try {
    await page.goto(service.url)
    await page.locator('body[data-ready=true]').waitFor()
    await page.locator('.np-shelf-search input').fill('5e')
    await click(inLibrary)
    await snap('open', '.np-shelf-search input', inLibrary, operation('practice'))
    await send(operation('practice'), 'practice')
    await page.locator('#runner').waitFor()
    await page.waitForFunction(() => {
      const faces = [...document.querySelectorAll('.rn-hero img')]
      return faces.length === 2 && faces.every(i => i.complete && i.naturalWidth)
    })
    const defense = size !== viewport
    if (defense) {
      // The practice button may leave the cursor over Rada. Her preview
      // must not steal the first click on either member of the party.
      await page.locator('[data-cell="1,1"]').hover()
      await page.locator('.rn-peek[aria-label="Рада"]').waitFor()
      for (const id of ['ira', 'lev']) assert.ok(await page.locator(hero(id)).evaluate(button => {
        const { x, y, width, height } = button.getBoundingClientRect()
        return button.contains(document.elementFromPoint(x + width / 2, y + height / 2))
      }))
    }
    await choose('ira')
    const style = defense ? 'Оборона' : 'Дуэль', training = defense ? 'Реакция' : 'Стойкость'
    await snap('fighter', hero('ira'), shortcut(style))
    await action(style)
    assert.equal(fields('ira').броня, defense ? 19 : 18)
    await choose('lev')
    await snap('cleric', hero('lev'), shortcut(training))
    await action(training)
    assert.equal(fields('lev').предел, defense ? 9 : 10)
    assert.equal(view.mode.id, 'Deck')
    await choose('ira')
    await snap('examine', hero('ira'), shortcut('Осмотр'))
    await action('Осмотр')
    const check = fields('ira')
    assert.equal(check.проверка, check.осмотрКубик + 3)
    assert.equal(view.mode.id, 'Gate')
    assert.match(await panel('watch', 'check'), /настил/i)
    await snap('initiative', shortcut('Начать'))
    await action('Начать')
    assert.equal(view.mode.id, 'Fight')
    assert.ok(fields(view.turns.current).инициатива >= fields(view.turns.order[1]).инициатива)
    await choose(view.turns.current)
    assert.match(await panel('fight', 'rolls'), /инициатив/i)
    const startingOrder = view.turns.order.slice()
    let flames = 0, attacks = 0
    while (view.mode.id === 'Fight' && fields('ira').бой) {
      assert.ok(view.turns.round < 60, 'Fight did not end')
      const id = view.turns.current
      await choose(id)
      if (fields(id).хиты > 0) {
        if (id === 'ira') {
          if (fields(id).дыхание && fields(id).хиты < 9) await action('ВтороеДыхание')
          await snap('sword', shortcut('Меч'), raider)
          await action('Меч', raider)
          attacks++
          assert.equal(fields(id).итого, fields(id).кубик + 5)
        } else if (fields('ira').хиты === 0 && !fields('ira').погиб && fields(id).ячейки) {
          const left = fields(id).ячейки
          await action('Лечение', '[data-cell="1,1"]')
          assert.equal(fields(id).ячейки, left - 1)
          assert.ok(fields('ira').хиты > 0)
        } else if (flames && fields(id).ячейки) {
          const left = fields(id).ячейки
          await action('Касание', raider)
          assert.equal(fields(id).ячейки, left - 1)
        } else {
          await snap('flame', shortcut('Пламя'), raider)
          await action('Пламя', raider)
          flames++
          assert.equal(fields(id).итого, fields(id).кубик + 1)
        }
      }
      if (view.mode.id === 'Fight' && fields('ira').бой) {
        await snap('next', tool('endTurn'))
        await send(tool('endTurn'))
      }
    }
    if (!fields('ira').хиты && !fields('lev').хиты) {
      await choose(view.turns.current)
      await action('Итог')
      assert.equal(view.mode.id, 'Lost')
      assert.match(fields('ira').итог, /Оба выбыли/)
      console.log('Both defenders defeated', attempt)
      return
    }
    assert.equal(view.mode.id, 'Camp')
    assert.equal(fields('raider').хиты, 0)
    const heroes = ['ira', 'lev'].filter(id => !fields(id).погиб)
    const down = heroes.find(id => !fields(id).хиты)
    if (down) {
      await choose(heroes.find(id => id !== down))
      await action('Переждать')
      assert.equal(fields(down).хиты, 1)
    }
    for (const id of heroes) {
      await choose(id)
      if (heroes.length === 2) await snap(id === 'lev' ? 'camp' : 'rest', hero(id), shortcut('Час'))
      const spend = size !== viewport && fields(id).хиты < fields(id).предел
      await action(spend ? 'Кость' : 'Час')
    }
    assert.equal(view.mode.id, 'Night')
    await snap('night', shortcut('Ночлег'))
    await action('Ночлег')
    assert.equal(view.mode.id, 'Dawn')
    for (const id of heroes) {
      assert.equal(fields(id).хиты, fields(id).предел)
      assert.equal(fields(id).кость, 1)
    }
    if (heroes.includes('lev')) assert.equal(fields('lev').ячейки, 2)
    assert.match(await panel('watch', 'dawn'), /Дозор окончен/)
    await healthy(page)
    console.log('Watch', attempt, size.width, check.проверка, startingOrder, attacks, flames, fields('ira').итог)
  } catch (error) {
    console.error(view?.mode.id, view?.turns.current, await page.locator('body').innerText().then(s => s.slice(-420)))
    throw error
  } finally { await page.close() }
}

try {
  if (frames) await mkdir(frames)
  service = await serveRunner({ port: 0 })
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true,
    args: ['--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-extensions',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
  await exercise(1, viewport)
  for (let index = 2; frames && saved.size < lesson.length && index <= 8; index++)
    await exercise(index, viewport)
  if (frames) assert.deepEqual(lesson.filter(name => !saved.has(name)), [])
  await exercise(0, { width: 1024, height: 680 })
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await service?.close()
}
