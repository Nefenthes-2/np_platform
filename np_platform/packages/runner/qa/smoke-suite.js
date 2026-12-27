import { mkdtempSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as pause } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { home, page } from '../../../desktop/protocol.js'
import { example } from '../../../desktop/examples.js'
import { gameController } from '../../../desktop/game.js'
import { createRunnerService } from '../index.js'
import { createSession } from '../../engine/index.js'
import { buildProject } from '../../project/index.js'
import { checkWebPanel } from './web-panel.js'
import { checkGuestPanel } from './guest-panel.js'

export function runSmoke({ app, BrowserWindow, ipcMain, nativeImage, protocol }) {
  const dir = mkdtempSync(join(tmpdir(), 'runner-smoke-'))
  app.setPath('userData', dir)
  protocol.registerSchemesAsPrivileged([{ scheme: 'np', privileges: { standard: true, secure: true, supportFetchAPI: true } }])
  app.whenReady().then(start).catch(error => { console.error(error); app.exit(1) })
  setTimeout(() => { console.error('Истекло время проверки интерфейса.'); app.exit(1) }, 90000).unref()

  function start() {
    protocol.handle('np', async request => {
      // The test entry point deliberately has no route in the packaged app.
      if (request.method === 'GET' && request.url === new URL('../packages/runner/qa/mount.js', home).href) {
        return new Response(await readFile(new URL('./mount.js', import.meta.url)), {
          headers: { 'Content-Type': 'text/javascript; charset=utf-8' },
        })
      }
      const result = await page(request)
      if (request.url !== home) return result
      const markup = (await result.text()).replace('<link rel="stylesheet" href="../packages/maker/style.css">', '')
        .replace('src="./app.js"', 'src="../packages/runner/qa/mount.js"')
      return new Response(markup, { headers: result.headers })
    })

    const win = new BrowserWindow({ width: 1440, height: 900, show: false, useContentSize: true, frame: false,
      webPreferences: { nodeIntegration: false, sandbox: true, contextIsolation: true, backgroundThrottling: false,
        preload: fileURLToPath(new URL('../../../desktop/preload.cjs', import.meta.url)) } })
    const web = win.webContents
    const errors = []
    web.on('console-message', event => { if (event.level === 'error') errors.push(event.message) })
    const game = gameController({ onChange: status => web.send('np:status', status) })
    const other = createRunnerService()
    const sent = []
    ipcMain.handle('np:call', async (_, method, args) => {
      try {
        assert.ok(['status', 'dispatch', 'check', 'host', 'join', 'reconnect', 'sendChat', 'leave'].includes(method))
        if (method === 'dispatch' || method === 'check') sent.push([method, args[0].kind])
        return { success: true, value: await game.table[method](...args) }
      } catch (error) { return { success: false, error: { message: error.message } } }
    })

    const run = code => web.executeJavaScript(code)
    const query = selector => 'document.querySelector(' + JSON.stringify(selector) + ')'
    async function wait(code) {
      for (let i = 0; i < 200; i++) {
        if (await run('(async()=>!!(' + code + '))()')) return
        await pause(25)
      }
      throw Error(code + '\n' + errors.join('\n') + '\n' + await run('document.body.innerText.slice(0,1200)'))
    }
    async function click(selector) {
      await wait(query(selector) + '?.getClientRects().length && !' + query(selector) + '.disabled')
      await run(query(selector) + '.click()')
    }
    async function shot(name) {
      web.invalidate()
      await run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))')
      await pause(320)
      assert.ok(await run('[...document.querySelectorAll(".rn-menu,.rn-game,.rn-party")].every(e=>e.scrollWidth<=e.clientWidth+1)'))
      if (process.argv.includes('--shots')) {
        const image = await web.capturePage(undefined, { stayHidden: true })
        writeFileSync(join(dir, name + '.png'), image.resize({ width: win.getContentSize()[0] }).toPNG())
      }
    }
    async function action(key, target) {
      const revision = game.table.status().view.revision
      await click('[data-action="' + key + '"]')
      if (target) {
        await wait(query(target) + '.classList.contains("rn-allowed")')
        await click(target)
      }
      await click('[data-runner="confirm"]')
      await wait('(await window.np.status()).view.revision > ' + revision)
      await wait('document.querySelector(".rn-picker-panel").hidden')
    }
    // Состояние меняется от хоста без клика по экрану и потери фокуса.
    // Отделяем остановку удержания на границе паузы от остановки по blur.
    async function checkPauseHold() {
      game.play(await example('expedition'))
      await wait('document.querySelector(\'[data-cell="12,47"].rn-mark\')')
      const key = (type, repeat = false) => run('document.dispatchEvent(new KeyboardEvent(' +
        JSON.stringify(type) + ',{code:"ArrowRight",key:"ArrowRight",bubbles:true,cancelable:true,repeat:' + repeat + '}))')
      for (const paused of [true,false]) {
        const { revision, entities } = game.table.status().view
        const destination = entities.ira.position.x + 1
        await key('keydown')
        await wait('document.querySelector(\'[data-cell="' + destination + ',47"].rn-mark\') && !document.querySelector(".rn-game[aria-busy]")')
        const answer = await game.table.dispatch({kind:'pause',paused})
        assert.equal(answer.ok,true)
        await wait('!!document.querySelector(".rn-whose") === ' + paused)
        await key('keydown',true)
        await pause(460)
        await key('keyup')
        assert.equal(game.table.status().view.entities.ira.position.x,destination)
        assert.equal(game.table.status().view.revision,revision+2)
      }
      await key('keydown')
      await key('keyup')
      await wait('document.querySelector(\'[data-cell="15,47"].rn-mark\') && !document.querySelector(".rn-game[aria-busy]")')
      console.log('Ведущий · смена паузы прерывает удержание в обе стороны, следующее нажатие работает')
    }
    async function smoke() {
      console.log(dir)
      await win.loadURL(home)
      await wait('document.body.dataset.ready')
      if (process.argv.includes('--guest')) {
        await checkGuestPanel({ win, run, wait, click, shot, game, other, sent })
        assert.deepEqual(errors, [])
        console.log('NP Runner · guest OK')
        return
      }
      if (process.argv.includes('--web-panel')) {
        game.play(await example('lighthouse'))
        await checkWebPanel({ win, run, wait, click, shot })
        assert.deepEqual(errors, [])
        console.log('NP Runner · web panel OK')
        return
      }
      await run('window.runner.showJoin()')
      await wait(query('[data-runner=join]'))
      assert.equal(game.table.status().connection, 'offline')
      await click('.rn-dialog-title button')
      const picture = (name, buffer) => ({
        name, mime: 'image/png', data: nativeImage.createFromBuffer(buffer).resize({ width: 320 }).toPNG().toString('base64'),
      })
      const lighthouse = await example('lighthouse', picture)
      game.play(lighthouse)
      await wait('document.querySelectorAll("[data-cell]").length === 15')
      await shot('table')
      await click('[data-action="Шаг"]')
      await wait(query('[data-cell="1,1"]') + '.classList.contains("rn-allowed")')
      await wait('document.querySelectorAll(".rn-cell.rn-allowed").length === 3')
      assert.equal(await run('document.querySelectorAll(".rn-cell.rn-allowed").length'), 3)
      await shot('step')
      await click('.rn-picker button')
      await action('Шаг', '[data-cell="1,1"]')
      assert.equal(game.table.status().view.entities.ira.fields.силы, 2)
      win.setContentSize(1024, 628)
      await wait('innerWidth <= 1025 && document.querySelector(".rn-scroll").scrollWidth <= document.querySelector(".rn-scroll").clientWidth + 1 && document.querySelector(".rn-scroll").scrollHeight <= document.querySelector(".rn-scroll").clientHeight + 1')
      await shot('small')
      assert.ok(await run('document.querySelector("[data-action=Настроить] .rn-short-label").offsetHeight < 23'))
      assert.ok(await run('[...document.querySelectorAll(".rn-tag,.rn-action .rn-caption")].every(e=>e.scrollWidth<=e.clientWidth+1)'))
      assert.ok(await run('document.querySelectorAll(".rn-side-page:not([hidden])").length === 1 && document.querySelector(".rn-log").hidden'))
      await click('.rn-side [data-tab=actions]')
      assert.ok(await run('document.querySelector(".rn-actions").offsetHeight > 0 && document.querySelector(".rn-side").getBoundingClientRect().bottom <= document.querySelector(".rn-footer").getBoundingClientRect().top + 1'))
      await click('.rn-side [data-tab=sheet]')
      await action('Шаг', '[data-cell="2,1"]')
      await action('Передать', '[data-target="lev"]')
      await click('[data-runner=endTurn]')
      await wait('document.querySelector(".rn-turn-name").textContent.includes("Лев")')
      await action('Настроить', '[data-cell="4,1"]')
      assert.equal(game.table.status().view.entities.panel.fields.готовность, 1)
      await action('Настроить', '[data-cell="4,1"]')
      assert.ok(game.table.status().view.entities.panel.fields.свет)
      await click('[data-cell="4,1"]')
      assert.match(await run('document.querySelector(".rn-sheet").innerText'), /запасная линза/)
      await click('[data-runner=journal]')
      await wait(query('.rn-window.rn-journal:not([hidden])'))
      assert.equal(await run('document.querySelector(".rn-body").inert'), false)
      await shot('journal')
      await click('.rn-journal .rn-expand')
      await click('[data-window-close=journal]')
      await click('[data-runner=room]')
      await wait(query('.rn-dialog.rn-room'))
      await shot('room')
      await click('.rn-dialog-title button')
      await click('[data-runner=chat]')
      await run('document.querySelector(".rn-chat input").value="<b>Море</b>"')
      await click('[data-runner=send]')
      await wait('document.querySelector(".rn-message")?.innerText.includes("<b>Море</b>")')
      assert.equal(await run('!!document.querySelector(".rn-message b")'), false)
      await click('[data-runner=chat]')
      game.play(await example('workshop'))
      await wait('document.querySelectorAll(".rn-free .rn-object").length === 3')
      await shot('workshop')
      await action('Работа.Показать')
      await click('.rn-free .rn-object:last-child')
      await click('[data-runner=sheet]')
      await run('document.querySelector(".rn-dialog select").value="б"')
      await click('.rn-dialog .rn-form-row button')
      await wait('document.querySelector(".rn-overlay").hidden')
      await click('[data-actor="б"]')
      await action('Работа.Показать')
      assert.equal(game.table.status().view.entities.б.fields.энергия, 2)
      game.play(await example('barfight', picture), { seed: 175 })
      await wait('document.querySelectorAll("[data-cell]").length === 50')
      await shot('bar')
      assert.ok(await run('[...document.querySelectorAll(".rn-hero")].every(e=>e.scrollHeight<=e.clientHeight+1)'))
      await action('Move.Walk', '[data-cell="2,2"]')
      await action('Move.Walk', '[data-cell="2,3"]')
      const before = game.table.status().view.entities.goblin.fields.HP
      await action('Attack.Punch', '[data-cell="3,4"]')
      const after = game.table.status().view.entities.goblin.fields.HP
      assert.ok(after < before)
      await click('.rn-side [data-tab=journal]')
      assert.ok((await run('document.querySelector(".rn-log").innerText')).includes(before + ' → ' + after))
      await shot('hit')
      await click('[data-cell="3,4"]')
      await click('[data-runner=sheet]')
      await click('[data-remove="goblin"]')
      assert.match(await run('document.querySelector(".rn-dialog").innerText'), /Фигура останется на карте/)
      assert.equal(game.table.status().view.turns.order.length, 3)
      await click('[data-runner=confirmRemove]')
      await wait('!document.querySelector("[data-actor=goblin]")')
      for (const id of ['human', 'bartender']) {
        await click('[data-runner=tools]')
        await click('[data-remove="' + id + '"]')
        await click('[data-runner=confirmRemove]')
        await wait('!document.querySelector("[data-actor=' + id + ']")')
      }
      assert.equal(await run('document.querySelectorAll(".rn-cell.rn-piece").length'), 3)
      assert.equal(await run('document.querySelector(".rn-turn-name").textContent'), 'Очередь пуста')
      assert.equal(await run('!!document.querySelector("[data-runner=endTurn]")'), false)
      await shot('empty-queue')
      await checkPauseHold()
      game.play(lighthouse)
      const { endpoint } = await game.table.host({ host: '127.0.0.1', port: 0, password: 'для проверки' })
      const { me } = await other.join({ ...endpoint, name: 'Игрок', password: 'для проверки' })
      await game.table.dispatch({ kind: 'assign', actor: 'ira', player: me })
      await other.sendChat('В комнате')
      await wait('document.querySelector("[data-runner=room]").textContent.includes("2")')
      await click('[data-runner=room]')
      await shot('roster')
      assert.ok(await run('document.querySelectorAll(".rn-side-page:not([hidden])").length === 1 && document.querySelector(".rn-log").hidden'))
      await click('.rn-side [data-tab=actions]')
      assert.ok(await run('document.querySelector(".rn-actions").offsetHeight > 0 && document.querySelector(".rn-side").getBoundingClientRect().bottom <= document.querySelector(".rn-footer").getBoundingClientRect().top + 1'))
      await click('.rn-side [data-tab=sheet]')
      game.table.leave()
      other.leave()
      const build = buildProject(lighthouse)
      other.open(createSession(build), build)
      const remote = await other.host({ host: '127.0.0.1', port: 0, password: 'локальная проверка' })
      await run('window.runner.showJoin()')
      await wait(query('.rn-join'))
      await run(`document.querySelector('.rn-join [name=name]').value = 'Вахтенный'
        document.querySelector('.rn-join [name=host]').value = '127.0.0.1'
        document.querySelector('.rn-join [name=port]').value = '${remote.endpoint.port}'
        document.querySelector('.rn-join [name=password]').value = 'локальная проверка'`)
      await click('[data-runner=join]')
      await wait('(await window.np.status()).connection === "client" && !document.querySelector("[data-runner=tools]")')
      await other.dispatch({ kind: 'assign', actor: 'ira', player: game.table.status().me })
      await wait(query('[data-action="Шаг"]'))
      await shot('player')
      await action('Шаг', '[data-cell="1,1"]')
      assert.equal(other.status().view.entities.ira.fields.силы, 2)
      await click('[data-cell="4,1"]')
      assert.doesNotMatch(await run('document.querySelector(".np-runner").textContent'), /запасная линза/)
      assert.equal(await run('!!document.querySelector("[data-runner=save]")'), false)
      assert.deepEqual(errors, [])
      console.log('NP Runner · smoke OK')
    }

    smoke().then(() => finish(0), error => { console.error(error, errors); finish(1) })
    function finish(code) {
      other.close()
      game.close()
      win.destroy()
      app.exit(code)
    }
  }
}
