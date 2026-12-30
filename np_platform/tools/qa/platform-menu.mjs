// Isolate layout, keyboard access and navigation requests from Electron.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { platformPage } from '../../desktop/protocol.js'
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const browser = await chromium.launch({ headless:true, executablePath:process.env.BROWSER_PATH })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', async route => {
    const location = new URL(route.request().url())
    assert.equal(location.origin, 'http://desktop')
    const r = await platformPage(new Request('np://desktop' + location.pathname))
    if (r.status !== 200) errors.push('Not found ' + location.pathname)
    await route.fulfill({ status:r.status,headers:Object.fromEntries(r.headers),body:Buffer.from(await r.arrayBuffer()) })
  })
  await page.addInitScript(() => {
    const active = []
    const opened = new Date(2026,11,29,18,35).getTime()
    const play = ['Ворота прилива','Северный тракт','Маяк · цена настройки','Склад у причала'].map((name,i) =>
      ({id:'p'+i, name,key:['tidegate','expedition',null,'parcel'][i], recentAt:opened, updatedAt:opened-i*86400000}))
    const edit = [{ ...play[1],id:'e3',name:'Новый проект',key:null,missing:true }]
    window.active = active
    window.npMenu = {
      async state() {return {version:'0.9.51',play,edit}},
      async open(value) {active.push(value)}, onShow() {}, onQuestion() {},
      async forget(section, id) {const rows=section==='play'?play:edit; rows.splice(rows.findIndex(i=>i.id===id),1)},
      async clear(group) {(group==='play'?play:edit).length=0},
    }
  })
  page.setDefaultTimeout(4500)
  await page.goto('http://desktop/desktop/platform.html')
  await page.waitForSelector('body[data-ready]')
  // The keyboard, a disabled button, and a native dialog all use the same
  // themed text-only hint. There must be no browser title competing with it.
  assert.equal(await page.locator('[title]').count(), 0)
  const tip = page.locator('#np-hint')
  await page.locator('#classic').hover()
  await tip.waitFor()
  assert.equal(await tip.innerText(), 'Прежний вид')
  await page.keyboard.press('Tab')
  await page.evaluate(() => {
    const d = document.createElement('dialog')
    const b = document.createElement('button')
    b.id = 'hint-check'
    b.disabled = true
    b.textContent = 'Ход'
    b.dataset.npHint = '<img src=x> · Пропустите ход'
    b.setAttribute('aria-describedby', 'previous')
    d.append(b)
    document.body.append(d)
    d.showModal()
  })
  const check = page.locator('#hint-check')
  await check.hover()
  await tip.waitFor()
  assert.equal(await tip.innerText(), '<img src=x> · Пропустите ход')
  assert.equal(await tip.locator('img').count(), 0)
  assert.equal(await check.getAttribute('aria-describedby'), 'previous np-hint')
  await check.evaluate(b => b.dataset.npHint = 'Новое правило')
  await page.waitForFunction(() => document.getElementById('np-hint')?.textContent === 'Новое правило')
  await check.evaluate(b => b.closest('dialog').close())
  await tip.waitFor({state:'detached'})
  assert.equal(await check.getAttribute('aria-describedby'), 'previous')
  await check.evaluate(b => b.closest('dialog').remove())
  await page.keyboard.press('Tab')
  await page.locator('#classic').focus()
  await tip.waitFor()
  assert.equal(await tip.innerText(), 'Прежний вид')
  await page.keyboard.press('Escape')
  await tip.waitFor({state:'detached'})
  await page.mouse.move(0,0)
  async function checkNames() {
    const labels = await page.locator('#choices [data-action] .copy').evaluateAll(rows => rows.map(row => row.firstChild.data))
    assert.deepEqual(labels.slice(0, 2), ['Maker', 'Runner'])
    assert.equal(await page.locator('.brand').innerText(), 'NP Platform')
  }
  await checkNames()
  const click = id => page.locator('[data-action="'+id+'"]').click()
  const shot = async key => {
    await page.evaluate(() => Promise.all([...document.images].map(img => img.decode())))
    if (process.env.NP_SCREENSHOTS) await page.screenshot({path:join(process.env.NP_SCREENSHOTS,key+'.png'),animations:'disabled'})
  }
  for(const [width,height] of [[1440,900],[1024,680],[1366,768],[1920,1080]]){
    await page.setViewportSize({width,height})
    const card = await page.locator('.compass').boundingBox()
    const side = await page.locator('#recents').boundingBox()
    assert.ok(card.x>side.x+side.width && card.y>42 && card.y+card.height<height-34)
    assert.ok(Math.abs(card.x+card.width/2-width/2)<1)
    assert.ok(await page.locator('#choices').evaluate(el=>el.clientHeight>=el.scrollHeight))
    await shot('menu-'+width)
  }
  await page.setViewportSize({width:1366,height:768})
  // A themed background with the original menu panels is a partial update.
  const palette = async () => {
    // When the preview closes, its swatch can leave the pointer over Maker.
    await page.mouse.move(1, 1)
    return page.evaluate(() => {
      const css = selector => getComputedStyle(document.querySelector(selector))
      return [
        css('.compass').borderTopColor, css('.compass').backgroundImage,
        css('#choices [data-action=maker]').backgroundImage, css('#recent-heading').color,
        css('#recents').backgroundColor, css('#bottom button').borderTopColor,
        [css('.sky').filter, css('.sky').backgroundImage].join(' '), css('.brand').color,
      ]
    })
  }
  const emerald = await palette()
  const switchTheme = async id => {
    await click('settings')
    await page.click('[data-pref-option="'+id+'"]')
    await page.waitForSelector('html[data-np-theme="'+id+'"]')
    return palette()
  }
  for(const id of ['night','garnet','daylight']){
    const preview = await switchTheme(id)
    assert.ok(preview.every((v,i)=>v!==emerald[i]), id+' must change every launcher surface')
    await page.keyboard.press('Escape')
    assert.deepEqual(await palette(), emerald)
    assert.deepEqual(await switchTheme(id), preview)
    await page.click('[data-pref-action=apply]')
    await page.waitForSelector('#np-preferences-panel:not([open])',{state:'attached'})
    assert.deepEqual(await palette(), preview)
    await page.reload()
    await page.waitForSelector('body[data-ready]')
    assert.deepEqual(await palette(), preview)
    await shot('menu-'+id)
    await switchTheme('emerald')
    await page.click('[data-pref-action=apply]')
    assert.deepEqual(await palette(), emerald)
  }
  await page.setViewportSize({width:1024,height:680})
  await click('maker')
  await click('runner'); await click('new'); await click('online'); await click('player')
  await click('host'); await shot('host-menu'); await click('blank')
  for(let i=0;i<2;i++) await page.keyboard.press('Escape')
  await click('local');await click('open')
  for(let i=0;i<3;i++) await page.keyboard.press('Escape')
  await page.click('#edit')
  assert.ok(await page.locator('[data-recent=e3]').isDisabled())
  await page.click('#play')
  await page.click('[data-remove=p1]')
  assert.equal(await page.locator('[data-recent]').count(),3)
  await page.click('[data-recent=p0]')
  assert.deepEqual(await page.evaluate(()=>window.active),[
    {target:'maker',action:'resume'}, {target:'runner',action:'join'},
    {target:'runner',action:'blank',online:true},{target:'runner',action:'open',online:false},
    {target:'runner',action:'recent',id:'p0'}])
  await page.click('#minimize')
  await page.click('#recent-toggle')
  const box=await page.locator('#recent-heading').boundingBox()
  await page.mouse.move(box.x+4,box.y+3)
  await page.mouse.down()
  await page.mouse.move(440,177,{steps:10})
  await page.mouse.up()
  assert.ok(await page.locator('#recents[data-moved]').isVisible())
  await page.click('#pin')
  await click('settings')
  assert.equal(await page.locator('#np-preferences-title').innerText(),'Настройки NP Platform')
  await shot('platform-settings')
  await page.keyboard.press('Escape')
  await page.click('#language')
  await page.click('[data-language=en]')
  await page.waitForSelector('html[lang=en] body[data-ready]')
  await checkNames()
  await shot('platform-en')
  assert.equal(await page.locator('[data-action=settings]').innerText(),'Settings')
  await page.click('#clear');await page.keyboard.press('Escape')
  assert.equal(await page.locator('[data-recent]').count(),4)
  await page.click('#clear');await page.locator('.np-question button[value=agree]').click()
  await page.waitForSelector('.empty')
  assert.doesNotMatch(await page.locator('.empty').first().innerText(), /NP (Maker|Runner)/)
  await shot('platform-empty')
  await page.click('#classic')
  assert.deepEqual(await page.evaluate(()=>active.at(-1)),{target:'runner',action:'resume',classic:true})
  assert.deepEqual(errors,[])
  console.log('Menu centered at 4 sizes, history, local/network, roles, preferences, classic UI, locale and cancellation OK')
} finally { await browser.close() }
