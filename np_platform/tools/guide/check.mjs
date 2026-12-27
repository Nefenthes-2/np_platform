import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
const { chromium }=createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const browser=await chromium.launch({executablePath:process.env.BROWSER_PATH,headless:true})
const p=await browser.newPage({viewport:{width:1366,height:768},acceptDownloads:true,offline:true})
const errs=[]
p.on('pageerror',e=>errs.push(e.message))
p.on('request',req=>{if(/^https?:/.test(req.url()))errs.push('external')})
p.setDefaultTimeout(7500)
try {
 await p.goto(pathToFileURL(resolve(process.argv[2])).href)
 // The page already parsed the guide. Transferring every embedded PNG via
 // DevTools here duplicates tens of megabytes and can time out on first load.
 const lessons=await p.evaluate(() => data.map(({id,title,actions}) => ({id,title,actions})))
 const chapters = JSON.parse(await readFile(new URL('./chapters.json',import.meta.url), 'utf8'))
 assert.deepEqual(lessons.map(l => l.id), chapters.flatMap(c => c.steps.map(s => s[0])))
 const badges = lessons.reduce((n,r) => n + r.actions.length,0)
 for(const [w,h] of [[1366,768],[1024,680],[390,844],[320,640]]){
   await p.setViewportSize({width:w,height:h})
   for(const [i,row] of lessons.entries()){
      await p.evaluate(id=>location.hash=id,row.id)
      await p.waitForFunction(t=>document.querySelector('#title').textContent===t,row.title)
      const state=await p.evaluate(async()=>{
        const img=document.querySelector('#picture img')
        await img.decode()
        const badges=[...document.querySelectorAll('#picture svg g.target')]
        return {
          over:document.documentElement.scrollWidth>innerWidth+1,
          empty:[...document.querySelectorAll('#actions li,#edge-text,#note,#expect')].some(e=>!e.textContent),
          size:[img.naturalWidth,img.naturalHeight],
          marks:badges.length,
          within:badges.every(b=>{const r=b.getBBox();return r.x>=0&&r.y>=0&&r.x+r.width<=1366&&r.y+r.height<=768})
        }
      })
      assert.deepEqual(state,{over:false,empty:false,size:[1366,768],marks:row.actions.length,within:true},row.id+' at '+w+' '+JSON.stringify(state))
      if (process.env.NP_SCREENSHOTS && (
        w===1366 && ['outpost','response-simple','both-targets','on-scout','action','group-fight','open-chat','stack','maker-sign','two-choices','free-paths','relay-ink','map-far','map-choice','maker-teams','layout-menu'].includes(row.id)
        || w===390 && row.id==='wait-simple'))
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
 const report=await readFile(await file.path(),'utf8')
 assert.ok(report.includes('Проверка экспорта')&&report.includes('Есть проблема')&&report.includes('Ожидалось'))
 assert.deepEqual(errs,[])
 console.log('Offline navigation,', lessons.length, 'images,', badges, 'arrows, zoom, local review and Markdown export OK')
} finally { await browser.close() }
