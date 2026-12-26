// Measure the real guest form on short-lived, private loopback rooms. Supply
// NP_COMPARE_ROOT to include a second source checkout, never an existing room.
import { strict as assert } from 'node:assert'
import { createRequire } from 'node:module'
import { resolve, sep } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { setTimeout as pause } from 'node:timers/promises'

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright')
const current = fileURLToPath(new URL('../',import.meta.url))
const browser = await chromium.launch({executablePath:process.env.BROWSER_PATH,headless:true})
const runs = 12

async function run(name, root) {
  const local = file => import(pathToFileURL(resolve(root,file)).href)
  const { serveRunner } = await local('web/server.js')
  const { gameController } = await local('desktop/game.js')
  const { example } = await local('desktop/examples.js')
  const gm = gameController()
  let service, page
  try {
    gm.play(await example('lighthouse',(name,buf)=>({name,mime:'image/png',data:buf.toString('base64')}),
      pathToFileURL(resolve(root,'web/portraits')+sep)),{seed:7})
    const password = 'local-sample-table'
    const {endpoint:{port}} = await gm.table.host({host:'127.0.0.1',name:'Ведущий',password,port:0})
    service = await serveRunner({desktopPort:port})
    page = await browser.newPage({locale:'ru-RU',viewport:{width:1366,height:768}})
    page.setDefaultTimeout(9000)
    let count = 0
    const errors = []
    page.on('request',req=>{ if (req.url().endsWith('/api/check')) count++ })
    page.on('pageerror',err=>errors.push(err.message))
    await page.goto(service.url+'?join='+port)
    await page.locator('.rn-overlay input[name="name"]').fill('Игрок')
    await page.locator('.rn-overlay input[name="password"]').fill(password)
    const entering = page.waitForResponse(r=>r.url().endsWith('/api/join'))
    await page.locator('[data-runner="join"]').first().click()
    const { status } = await (await entering).json()
    assert.equal(status.view.role,'player')
    assert.ok(gm.table.dispatch({kind:'assign',actor:'ira',player:status.me}).ok)
    await page.locator('[data-action="Шаг"]:enabled').first().waitFor({state:'visible'})
    const initial = gm.table.status().view.revision
    const samples = []
    for (let i=0;i<runs+2;i++) {
      const before = count
      // One task removes the human pause between choosing the action and the target.
      // Measure when the control becomes enabled, without Playwright polling delays.
      const ms = await page.evaluate(() => new Promise((resolve,reject) => {
        const observer = new MutationObserver(() => {
          const btn = document.querySelector('[data-runner="confirm"]:enabled')
          if (!btn || !btn.getClientRects().length) return
          const elapsed = performance.now()-start
          observer.disconnect()
          clearTimeout(timer)
          resolve(elapsed)
        })
        const timer = setTimeout(()=>{observer.disconnect(); reject(Error('Step unavailable'))},5000)
        observer.observe(document.querySelector('#runner'),{subtree:true,childList:true,attributes:true,attributeFilter:['disabled']})
        const start = performance.now()
        document.querySelector('[data-action="Шаг"]').click()
        document.querySelector('[data-cell="1,1"]').click()
      }))
      // Allow secondary checks of other visible cells to finish before counting.
      await pause(220)
      const hints = count - before
      if (i>=2) samples.push({ms:Math.round(ms*10)/10,hints})
      await page.keyboard.press('Escape')
      await page.locator('[data-runner="confirm"]').first().waitFor({state:'hidden'})
      await pause(45)
    }
    assert.equal(gm.table.status().view.revision,initial)
    assert.deepEqual(errors,[])
    const times = samples.map(s=>s.ms).sort((a,b)=>a-b)
    const middle = times.length/2
    const median = Math.round((times[middle-1]+times[middle])*5)/10
    console.log(JSON.stringify({name,engine:browser.version(),median,range:[times[0],times.at(-1)],samples}))
  } finally { await page?.close(); await service?.close(); gm.close() }
}

try {
  const versions = [['current',current]]
  if (process.env.NP_COMPARE_ROOT) versions.unshift(['previous',process.env.NP_COMPARE_ROOT])
  if (process.argv.includes('--current-first')) versions.reverse()
  for (const [name,root] of versions) await run(name,root)
} finally { await browser.close() }
