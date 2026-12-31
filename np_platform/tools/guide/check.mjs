import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFile } from 'node:fs/promises'
import { sections } from './sections.mjs'
import assert from 'node:assert/strict'
const { chromium }=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const browser=await chromium.launch({executablePath:process.env.BROWSER_PATH,headless:true})
const p=await browser.newPage({viewport:{width:1366,height:768},acceptDownloads:true,offline:true})
const errs=[]
p.on('pageerror',e=>errs.push(e.message))
p.on('request',req=>{if(/^https?:/.test(req.url()))errs.push('external')})
p.setDefaultTimeout(7500)
p.setDefaultNavigationTimeout(45000)
try {
 await p.goto(pathToFileURL(resolve(process.argv[2])).href)
 // The page already parsed the guide. Transferring every embedded PNG via
 // DevTools here duplicates tens of megabytes and can time out on first load.
 const lessons=await p.evaluate(() => data.map(({id,title,actions}) => ({id,title,actions})))
 const { chapters, title } = sections(process.argv[3])
 assert.ok((await p.title()).includes(title))
 const idx = chapters.length > 1 ? 1 : 0
 assert.deepEqual(lessons.map(l => l.id), chapters.flatMap(c => c.steps.map(s => s[0])))
 const badges = lessons.reduce((n,r) => n + r.actions.length,0)
 const sizes = [[1366,768],[1024,680]]
 if (!process.argv.includes('--desktop')) sizes.push([390,844],[320,640])
 for(const [w,h] of sizes){
   await p.setViewportSize({width:w,height:h})
   const heading = await p.locator('header .brand').evaluate(el => {
     const label = document.createRange()
     label.selectNodeContents(el)
     const download = document.querySelector('#export').getBoundingClientRect()
     return { lines: label.getClientRects().length, fits: download.right <= innerWidth }
   })
   assert.deepEqual(heading, { lines: 1, fits: true }, 'Guide heading at ' + w)
   const section = p.locator('#mobile')
   assert.equal(await section.locator('option').count(), new Set(chapters.map(c=>c.section)).size)
   if (idx) {
     await section.selectOption({index:idx})
     await p.waitForURL('**#'+chapters[idx].steps[0][0])
   }
   if (w >= 1024) {
     await p.locator('#toc').click()
     const last = p.locator('#chapters button').last()
     assert.ok(await last.isVisible())
     assert.equal(await p.evaluate(() => document.activeElement.dataset.section),chapters[idx].section)
     await p.keyboard.press('Escape')
     assert.equal(await p.evaluate(() => document.activeElement.id),'toc')
     await p.locator('#toc').click()
     await last.click()
     await p.waitForURL('**#'+chapters.at(-1).steps[0][0])
     assert.ok(await p.locator('#sections').isHidden())
   }
   for(const [i,row] of lessons.entries()){
      await p.evaluate(id=>location.hash=id,row.id)
      await p.waitForFunction(t=>document.querySelector('#title').textContent===t,row.title)
      const state=await p.evaluate(async()=>{
        const img=document.querySelector('#picture img')
        await img.decode()
        const badges=[...document.querySelectorAll('#picture svg g.target')]
        return {
          over:document.documentElement.scrollWidth>innerWidth+1 || img.getBoundingClientRect().bottom > innerHeight + 1,
          empty:[...document.querySelectorAll('#actions li,#edge-text,#note,#expect')].some(e=>!e.textContent),
          size:[img.naturalWidth,img.naturalHeight],
          marks:badges.length,
          within:badges.every(b=>{const r=b.getBBox();return r.x>=0&&r.y>=0&&r.x+r.width<=1366&&r.y+r.height<=768})
        }
      })
      assert.deepEqual(state,{over:false,empty:false,size:[1366,768],marks:row.actions.length,within:true},row.id+' at '+w+' '+JSON.stringify(state))
      if (process.env.NP_SCREENSHOTS && (
        w===1366 && ['pw-download','pw-consent','pm-price','pm-matrix','pr-step','pr-session','pr-export','studio-move','02-bridge','07-list','11a-assign','13-settings','16-language-file','server-open','server-mode','server-price','server-policy','server-select','server-back','tpl-sample','tpl-heat','tpl-author-bg','tpl-objects','tpl-look','tpl-receive','tpl-plan','tpl-update','outpost','response-simple','both-targets','on-scout','action','group-fight','open-chat','stack','maker-sign','two-choices','free-paths','relay-ink','map-far','map-choice','maker-teams','layout-menu','gate-d','gate-keys','trip-c','trip-point','maker-art','gate-a'].includes(row.id)
        || w===390 && ['pw-offer','pm-priority','pr-compare','wait-simple','studio-export'].includes(row.id)))
        await p.screenshot({path:join(process.env.NP_SCREENSHOTS,'guide-'+w+'-'+row.id+'.png')})
    }
    console.log(w,'all steps and marks in bounds')
 }
 await p.setViewportSize({width:1366,height:768})
 await p.locator('#picture').click()
 await p.locator('#scale').click()
 await p.locator('#stage.zoom').waitFor()
 await p.keyboard.press('Escape')
 await p.locator('#zoom[open]').waitFor({state:'hidden'})
 await p.locator('[data-score=bug]').click()
 await p.locator('#memo').fill('Проверка экспорта')
 await p.reload()
 if (!await p.locator('#details').getAttribute('open').then(value => value != null)) await p.locator('#details summary').click()
 assert.equal(await p.locator('#memo').inputValue(),'Проверка экспорта')
 const [file]=await Promise.all([p.waitForEvent('download'),p.locator('#export').click()])
 assert.match(await p.locator('#export').innerText(), /Скачать заметки · 1/)
 assert.ok(file.suggestedFilename().endsWith('-notes.md'))
 if (process.argv[3] === '--packs') assert.ok(file.suggestedFilename().startsWith('NP-Packs-'))
 const report=await readFile(await file.path(),'utf8')
 assert.ok(report.includes('Проверка экспорта')&&report.includes('Есть проблема')&&report.includes('Ожидалось'))
 assert.deepEqual(errs,[])
 console.log('Offline navigation,', lessons.length, 'images,', badges, 'arrows, zoom, local review and Markdown export OK')
} finally { await browser.close() }
