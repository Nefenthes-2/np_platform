// A fresh Runner Web and a new browser context per case. No installed tables.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { cell, frame, point, session, table, tool } from './map-table.mjs'

const world = (id, value) => '[data-world="' + id + '"]' + (value ? '[data-id="' + value + '"]' : '')
const blank = '[data-context-quick=""]'
const panel = '[data-runner="world-palette"]'

async function capture(page, name) {
  if (!process.env.NP_SCREENSHOTS) return
  await mkdir(process.env.NP_SCREENSHOTS, { recursive: true })
  await frame(page)
  await page.screenshot({ path: join(process.env.NP_SCREENSHOTS, name + '.png') })
}

async function start(t, kind) {
  if (kind === 'expedition') {
    await t.at('[data-story=expedition]').click()
    await t.response('example', () => t.at('[data-operation=play]').click())
  } else {
    await t.at('[data-operation=blank]').click()
    await t.at('[data-blank-source=' + kind + ']').click()
    await t.at('[data-blank=map]').check()
    await t.response('blank', () => t.at('[data-blank=create]').click())
  }
  await t.at(world('add')).waitFor()
}

function isApply(r) {
  return r.url().endsWith('/api/exchange') && r.request().postDataJSON().op === 'workshop.apply'
}

async function apply(t, act, position) {
  const [response] = await Promise.all([t.page.waitForResponse(isApply), act()])
  const { result, status, error } = await response.json()
  assert.equal(error, undefined, error)
  assert.equal(result.ok, true)
  assert.equal(result.sessionId, status.view.sessionId)
  const entity = status.view.entities[result.id]
  assert.deepEqual(entity.position, position)
  if (position) await t.at(cell(position.x, position.y)).locator('.rn-portrait').waitFor()
  await frame(t.page)
  return { view: status.view, entity }
}

async function first(t, kind, locale) {
  const { page, at } = t
  await start(t, kind)
  const position = kind === 'expedition' ? { x: 13, y: 47 } : { x: 10, y: 7 }
  await at(cell(position.x, position.y)).click({ button: 'right' })
  const item = at(blank)
  assert.equal(await item.innerText(), locale === 'en' ? 'Create empty entity…' : 'Создать пустую сущность…')
  assert.equal(await at('.rn-target-menu [role=menuitem]').getAttribute('data-context-quick'), '')
  assert.equal(await page.locator('.rn-create-menu').count(), 0)
  await capture(page, kind + '-menu')
  const { entity } = await apply(t, () => item.click(), position)
  assert.equal(entity.id, 'empty_0')
  assert.equal(await at(panel).getAttribute('data-mode'), '')
  assert.equal(await page.locator('dialog[open]').count(), 0)
  console.log(kind, locale, '· two clicks, one empty piece', position)
  return entity
}

async function reuse(t, source) {
  const { page, at } = t
  const camera = () => at('.rn-scroll').evaluate(scroller => [
    scroller.querySelector('.rn-grid').style.getPropertyValue('--rn-unit'),
    scroller.scrollLeft, scroller.scrollTop,
  ])
  if (process.argv.includes('--zoom')) {
    const [before] = await camera()
    await at(tool('zoomIn')).click()
    await frame(page)
    assert.notEqual((await camera())[0], before)
  }
  const initial = await camera()
  const { x, y } = source.position
  await at(world('add')).click()
  assert.equal(await at(world('repeat')).isChecked(), false)
  await at(world('repeat')).check()
  const pick = world('use-source', 'campaign:' + source.id)
  await at(pick).scrollIntoViewIfNeeded()
  const start = await point(page, pick)
  const target = await point(page, cell(x + 1, y))
  await page.mouse.move(...start)
  await page.mouse.down()
  await page.mouse.move(...target, { steps: 12 })
  await at('.rn-source-drag').waitFor()
  const ids = new Set([source.id])
  for (const column of [x + 1, x + 2, x + 3]) {
    const act = column === x + 1 ? () => page.mouse.up() : () => at(cell(column, y)).click()
    const { entity } = await apply(t, act, { x: column, y })
    await at(panel + '[data-repeat="true"][aria-busy="false"]').waitFor()
    assert.equal(entity.type, source.type)
    ids.add(entity.id)
    assert.deepEqual(await camera(), initial)
  }
  assert.equal(ids.size, 4)
  assert.equal(t.commands.length, 0)
  await page.keyboard.press('Escape')
  assert.equal(await at(panel).getAttribute('data-mode'), '')
  console.log('Reused', source.id, 'by drag and two clicks · camera', initial)
}

async function pinned(t) {
  const { page, at } = t
  const id = 'template:fighter'
  await at(world('add')).click()
  await at(world('pin-source', id)).click()
  await page.keyboard.press('Escape')
  const position = { x: 9, y: 8 }
  await at(cell(position.x, position.y)).click({ button: 'right' })
  const choice = at('[data-context-quick="' + id + '"]')
  await choice.waitFor()
  await capture(page, 'favorite')
  const { entity } = await apply(t, () => choice.click(), position)
  assert.equal(entity.type, 'Character')
  assert.equal(await at(panel).getAttribute('data-mode'), '')
  await at(cell(8, 8)).focus()
  await page.keyboard.press('Shift+F10')
  await at(blank).waitFor()
  await page.keyboard.press('ArrowDown')
  assert.equal(await at(blank).evaluate(b => b === document.activeElement), true)
  await apply(t, () => page.keyboard.press('Enter'), { x: 8, y: 8 })
  assert.equal(t.commands.length, 0)
}

await session(async (browser, server) => {
  for (const kind of ['empty', 'expedition', 'open']) {
    const locale = kind === 'expedition' ? 'en' : 'ru'
    const viewport = kind === 'empty' ? { width: 1366, height: 768 } : { width: 1024, height: 680 }
    const t = await table(browser, server, { viewport, locale })
    try {
      const source = await first(t, kind, locale)
      if (kind === 'open') await pinned(t)
      else await reuse(t, source)
    } finally { await t.close() }
  }
})
