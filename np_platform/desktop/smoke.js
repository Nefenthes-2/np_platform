// Isolated end-to-end check of the actual desktop app. The second player gets
// a separate application process, renderer, profile and Runner service.
import { app } from 'electron'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { silentWave } from './smoke-audio.js'
import { unpackSound } from './sound-set.js'
import { basename, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { setTimeout as pause } from 'node:timers/promises'

const loopback = '127.0.0.1'

export function testDialogs(dir) {
  return {
    directory: async () => join(dir, 'Черновик'),
    destination: async (_title, _name, ext) => join(dir, 'Партия.' + ext),
    choose: async (_title, filters) =>
      _title === 'Подложка карты' && (process.argv.includes('--smoke-frontier') || process.argv.includes('--smoke-templates')) ?
        fileURLToPath(new URL('../examples/art/tidegate-court.jpg', import.meta.url)) :
      join(dir, 'Партия.' + (filters[0].extensions.find(ext => ['npsave','npent','npgen'].includes(ext)) || 'npprj')),
  }
}

function ui(win, dir, issues) {
  const web = win.webContents
  const js = code => web.executeJavaScript('(' + code + ')', true)
  const invoke = (method, ...args) => js(`window.np[${JSON.stringify(method)}](...${JSON.stringify(args)})`)
  async function until(code, label = code, timeout = 10000) {
    const start = Date.now()
    while (!await js(`(async () => !!(${code}))()`)) {
      if (Date.now() - start > timeout || issues.length) {
        const log = await js("document.body.innerText.slice(-1200)")
        throw Error(label + '\n' + issues.join('\n') + '\n' + log)
      }
      await pause(40)
    }
  }
  async function click(selector) {
    const button = `document.querySelector(${JSON.stringify(selector)})`
    await until(`${button}?.getClientRects().length && !${button}.disabled`, selector)
    await js(`${button}.click()`)
  }
  async function shot(key) {
    await js('document.fonts.ready.then(() => Promise.all(Array.from(document.images).filter(i => i.getClientRects().length).map(i => i.decode()))).then(() => true)')
    await js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))')
    web.invalidate()
    await web.capturePage(undefined, { stayHidden: true, stayAwake: true })
    await pause(120)
    const img = await web.capturePage(undefined, { stayHidden: true, stayAwake: true })
    assert.ok(!img.isEmpty(), key + ' capture is empty')
    await writeFile(join(dir, key + '.png'), img.toPNG())
    const layout = await js('({w:innerWidth, h:innerHeight, overflow: document.body.scrollWidth - innerWidth})')
    assert.ok(layout.overflow <= 1, JSON.stringify(layout))
  }
  async function perform(action, selector) {
    const rev = await js('window.np.status().then(s => s.view.revision)')
    await click(`#runner [data-action="${action}"]`)
    if (selector) await click('#runner ' + selector)
    await click('#runner [data-runner="confirm"]')
    await until(`(await window.np.status()).view.revision === ${rev + 1}`, action)
  }
  async function answer(message, choice = 'agree', snapshot) {
    await until('document.querySelector("#replace[open]")', message)
    assert.equal(await js('document.querySelector("#replace-title").textContent'), message)
    assert.equal(await js('document.activeElement.value'), 'cancel')
    assert.equal(await js('document.querySelectorAll(".np-question[open]").length'), 1)
    if (snapshot) await shot(snapshot)
    await click('#replace [value="' + choice + '"]')
    await until('!document.querySelector("#replace[open]")')
  }
  return { js, until, click, shot, invoke, perform, answer, tryClosing: () => win.close() }
}

async function practiceResponse(test) {
  const { click, until, invoke, shot, js } = test
  await click('[data-story="outpost"]')
  await click('[data-operation="practice"]')
  await until('document.querySelector(\'#runner [data-action="Залп"]\')')
  await js(`(() => {
    const cell = document.querySelector('#runner [data-cell="5,2"]')
    const r = cell.getBoundingClientRect()
    cell.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2,
      clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }))
  })()`)
  await click('#runner [data-context-action="Залп"]')
  await click('#runner [data-cell="4,4"]')
  await until('document.querySelector(".rn-aim-label").textContent.includes("Разведчик, Метатель")')
  assert.equal((await invoke('status')).view.entities.ira.fields.силы, 3)
  await click('#runner [data-runner="confirmTarget"]')
  await until('!document.querySelector("#runner .rn-picker")')
  assert.equal((await invoke('status')).view.entities.ira.fields.силы, 1)
  await click('#runner [data-runner=endTurn]')
  await until('document.querySelector("#runner [data-action=Заслон]")')
  await pause(450)
  await click('#runner [data-runner=endTurn]')
  await until('document.querySelector("#runner [data-phase=waiting] .rn-wait-count")')
  const waiting = await invoke('status')
  assert.equal(waiting.view.turns.current, 'opposition')
  assert.equal(await js('!!document.querySelector("#runner [data-runner=endTurn]")'), false)
  await shot('enemy-turn')
  await until('document.querySelector("#runner [data-phase=mine] .rn-turn-event")')
  const result = await invoke('status')
  assert.equal(result.view.turns.current, 'ira')
  assert.equal(result.view.revision, waiting.view.revision + 1)
  assert.equal(result.practiceReports.at(-1).events.length, 2)
  await click('#runner .rn-cue-actions button')
  await until('document.querySelector("#runner .rn-page-journal .rn-answered.rn-foreign")')
  assert.equal(await js('document.querySelectorAll(".rn-answered .rn-turn-event").length'), 2)
  await shot('enemy-result')
  await click('[data-tab="library"]')
  console.log('NP smoke · OK · aim, group, four-second opposing turn, summary and journal')
}

async function sharedTile(test) {
  const { click, until, invoke, shot, perform, js } = test
  const first = (await invoke('status')).view
  await click('[data-story="travel-five"]')
  await click('[data-operation="practice"]')
  await test.answer('Завершить тренировку?', 'close', 'question-practice')
  await until('!document.querySelector("[data-operation=practice]").hasAttribute("aria-busy")')
  assert.deepEqual((await invoke('status')).view, first)
  await click('[data-operation="practice"]')
  await test.answer('Завершить тренировку?')
  await click('#runner [data-actor="p1"]')
  const before = (await invoke('status')).view
  assert.equal(before.role, 'player')
  await click('#runner [data-tab="actions"]')
  await click('#runner [data-describe="Walk"]')
  await until('document.querySelector("#runner .rn-description.rn-pinned:not([hidden])")')
  assert.equal(await js('document.querySelector("#runner [data-action=Walk]").hasAttribute("title")'), false)
  await click('#runner [data-window-close=description]')
  await click('#runner [data-tab="sheet"]')
  await perform('Walk','[data-cell="2,4"]')
  await click('#runner [data-stack-size="2"]')
  await click('#runner [data-stack-actor=p2]')
  await until('document.querySelector("#runner .rn-sheet[data-actor-id=p2]")')
  await click('#runner [data-runner=chat]')
  await click('#runner [data-runner=journal]')
  await until('[".rn-chat",".rn-journal"].every(q=>document.querySelector(q+".rn-window:not([hidden])"))')
  await shot('shared-cell')
  await click('#runner .rn-journal .rn-expand')
  await click('#runner [data-window-close=journal]')
  await click('#runner [data-window-close=chat]')
  const travel = (await invoke('status')).view
  assert.deepEqual(travel.map.stacks, [{ x:2, y:4, ids:['p2','p1'] }])
  assert.equal(travel.revision, before.revision + 1)
  assert.ok(travel.journal.every(e => !('stackedOn' in e)))
  await click('#runner [data-runner=mode]')
  await click('#runner [data-mode-id=Fight]')
  await click('#runner [data-runner=confirmMode]')
  await until('document.querySelector("#runner [data-mode=Fight]")')
  const battle = (await invoke('status')).view
  assert.equal(battle.revision, travel.revision + 1)
  assert.equal(battle.map.stacks, undefined)
  assert.deepEqual(battle.entities.p2.position,{ x:2, y:4 })
  assert.deepEqual(battle.entities.p1.position,{ x:2, y:3 })
  assert.equal(battle.entities.p1.fields.steps, 2)
  assert.equal(battle.entities.p1.fields.energy, 1000)
  await click('[data-tab="library"]')
  console.log('NP smoke · OK · floating panels and shared tile to Fight')
}

// Starts the same training room a player opens in the library. It has no
// privileged IPC commands for preparing the combat or setting the shield.
async function playerCrossing(test) {
  const { click, until, invoke, shot, perform, js } = test
  await click('[data-story="crossing"]')
  await click('[data-operation="practice"]')
  await test.answer('Завершить тренировку?')
  await until('(await window.np.status()).practice && document.querySelector("#runner [data-mode=Travel]")', 'Тренировка за игрока')
  const guest = await invoke('status')
  assert.equal(guest.view.role, 'player')
  assert.ok(guest.view.entities.ira.controlled && guest.view.entities.lev.controlled)
  assert.doesNotMatch(JSON.stringify(guest.view), /Тайный брод|отступил|секрет|receipts|seed/)
  assert.equal(await js('document.querySelectorAll("#runner [data-runner=save], #runner [data-runner=tools]").length'), 0)

  async function change(mode) {
    await click('#runner [data-runner=mode]')
    await click(`#runner [data-mode-id="${mode}"]`)
    await click('#runner [data-runner=confirmMode]')
    await until(`(await window.np.status()).view.mode.id === "${mode}" && document.querySelector("#runner [data-mode=${mode}]")`)
  }

  await change('Camp')
  await perform('Зарядить')
  await change('Travel')
  await perform('Идти', '[data-cell="4,2"]')
  await until('document.querySelector("#runner [data-mode=Fight]")')
  assert.deepEqual((await invoke('status')).view.entities.ira.position, { x: 4, y: 2 })
  await perform('Бросок', '[data-target="goblin"]')
  const middle = (await invoke('status')).view
  assert.equal(middle.entities.goblin.fields.щит, 2)
  assert.ok(!middle.modes.some(m => m.id === 'Travel'))
  await shot('crossing-fight')
  await perform('Бросок', '[data-target="goblin"]')
  await change('Travel')
  await perform('Идти', '[data-cell="8,2"]')
  await perform('Зажечь', '[data-target="panel"]')
  const end = (await invoke('status')).view
  assert.equal(end.entities.panel.fields.горит, true)
  assert.equal(end.revision, guest.view.revision + 9)
  await shot('crossing-win')
  await click('[data-tab="library"]')
  console.log('NP smoke · OK · Crossing player, 9 accepted commands')
}

async function client(test, port) {
  const { click, until, invoke, perform, shot, js } = test
  await click('[data-operation="join"]')
  await until('document.querySelector("#runner [data-runner=join]")')
  const options = { host: loopback, port, password: process.env.NP_SMOKE_PASSWORD, name: 'Механик' }
  await js(`(() => {
    for (const [k,v] of Object.entries(${JSON.stringify(options)}))
      document.querySelector('#runner .rn-form [name=' + k + ']').value = v
  })()`)
  await click('#runner [data-runner="join"]')
  await until('(await window.np.status()).connection === "client"')
  const player = await invoke('status')
  assert.equal(player.connection, 'client')
  assert.ok(player.portraits.ira?.startsWith('data:image/png;base64,'))
  assert.doesNotMatch(JSON.stringify(player.view), /Под лестницей|записка|seed|receipts/)
  const denied = await invoke('dispatch', { kind: 'set', actor: 'ira', field: 'силы', value: 0 })
  assert.equal(denied.ok, false)
  await until('(await window.np.status()).view.entities.ira.controlled', 'Передача персонажа')
  await until('(await window.np.status()).chat.some(m => m.text === "Есть связь")', 'Чат ведущего')
  await perform('Шаг', '[data-cell="1,1"]')
  await shot('player')
  await invoke('sendChat', 'Ход принят')
  await until('(await window.np.status()).chat.some(m => m.text === "Вижу ход")', 'Подтверждение')
  await invoke('leave')
}

function launch(flag, env = {}) {
  const args = [...app.isPackaged ? [] : [app.getAppPath()], '--smoke', flag]
  const child = spawn(process.execPath, args, {
    env: { ...process.env, ...env }, windowsHide: true, stdio: 'inherit',
  })
  let exited = false
  const result = new Promise(resolve => {
    child.once('error', error => { exited = true; resolve(error.message) })
    child.once('exit', code => { exited = true; resolve(code) })
  })
  return {
    stop: () => { if (!exited) child.kill() },
    done: async () => assert.equal(await Promise.race([result, pause(30000, 'timeout', { ref: false })]), 0),
  }
}

async function restore(test, folder, dir) {
  assert.match(folder, /^NP-smoke-[a-zA-Z0-9]{6}$/)
  const file = 'Партия.npsave'
  await copyFile(join(tmpdir(), folder, file), join(dir, file))
  // The independent distribution must also accept saves from the built-in scenario.
  if (app.isPackaged) {
    await copyFile(join(process.resourcesPath, '..', 'campaigns', 'lighthouse.npprj'), join(dir, 'Партия.npprj'))
    await test.click('[data-operation="local"]')
  } else {
    await test.click('[data-story="lighthouse"]')
    await test.click('[data-operation="play"]')
  }
  await test.click('#runner [data-runner="load"]')
  await test.until('(await window.np.status()).view.entities.panel.fields.готовность === 1')
  const { view } = await test.invoke('status')
  assert.equal(view.turns.current, 'lev')
  assert.equal(view.entities.lev.fields.силы, 2)
  assert.equal(view.entities.key.fields.owner, 'lev')
  await test.perform('Настроить', '[data-target="panel"]')
  assert.equal((await test.invoke('status')).view.entities.panel.fields.свет, true)
  await test.shot('light-after-restoring')
}

async function network(test) {
  const { until, invoke, js, click } = test
  const opening = invoke('example', 'lighthouse', 'play')
  await test.answer('Сменить партию?')
  await opening
  const password = randomBytes(20).toString('hex')
  const status = await invoke('host', { host: loopback, port: 0, password, name: 'Мастер' })
  const child = launch('--smoke-peer=' + status.endpoint.port, { NP_SMOKE_PASSWORD: password })
  try {
    await until('(await window.np.status()).members.some(m => m.online && m.name === "Механик")', 'Второе окно', 20000)
    const player = await js('window.np.status().then(s => s.members.find(m => m.name === "Механик").id)')
    await click('#runner [data-runner="room"]')
    await until('document.querySelector("#runner .rn-lobby select")?.options.length > 1')
    await js(`(() => {
      const field = document.querySelector('#runner .rn-lobby select')
      field.value = ${JSON.stringify(player)}
      field.form.requestSubmit()
    })()`)
    await until(`(await window.np.status()).view.assignments.ira === ${JSON.stringify(player)}`)
    // Keep an unsaved form in Maker while the guest moves on the hosted map.
    await click('#runner .rn-dialog-title button')
    await click('.np-head [data-tab="maker"]')
    await click('#maker [data-maker="rules"]')
    await click('#maker [data-type="Техник"]')
    await click('#maker [data-field="лимит"] button')
    await until('document.querySelector("#maker dialog[open] textarea")')
    await js(`(() => {
      const field = document.querySelector('#maker dialog[open] textarea')
      field.value = '6 + self.подготовка'
      field.dispatchEvent(new Event('input',{bubbles:true}))
    })()`)
    await until('document.querySelector("#maker dialog .mk-preview").textContent.includes("Ира = 8")')
    const before = (await invoke('status')).view
    await invoke('sendChat', 'Есть связь')
    await until('(await window.np.status()).chat.some(m => m.text === "Ход принят")', 'Ход второго окна', 20000)
    const now = await invoke('status')
    assert.equal(now.view.sessionId, before.sessionId)
    assert.equal(now.view.revision, before.revision + 1)
    assert.equal(now.view.entities.ira.fields.силы, 2)
    assert.equal(now.view.entities.ira.position.x, 1)
    assert.equal(await js('document.querySelector("#maker dialog[open] textarea").value'), '6 + self.подготовка')
    await click('#maker dialog[open] button[type="submit"]')
    await until('!document.querySelector("#draft-dot").hidden && !document.querySelector("#maker dialog[open]")')
    await click('.np-head [data-tab="runner"]')
    await until('!document.querySelector("#runner").hidden && document.querySelector(\'#runner [data-cell="1,1"] .rn-tag\')?.textContent === "Ира"')
    assert.deepEqual((await invoke('status')).view, now.view)
    assert.equal(now.view.entities.ira.fields.лимит, 4)
    console.log('NP smoke · OK · live TLS guest moved while GM edited a Maker draft, session retained')
    await invoke('sendChat', 'Вижу ход')
    await child.done()
  } finally {
    child.stop()
    await invoke('leave')
  }
}

async function lesson(test) {
  const { js, click, until, shot } = test
  await click('[data-operation="lesson"]')
  await until('!document.querySelector("#maker").hidden && document.querySelector("#maker .mk-inspector .mk-primary")',
    'Учебный проект')
  await shot('maker-lesson')
  await click('#maker .mk-inspector .mk-primary')
  await until('document.querySelector("#maker .mk-trial[open]")')
  await js("(() => { const n = document.querySelector('#maker .mk-trial [aria-label=\"Владелец для пробы\"]'); n.value = 'ira'; n.dispatchEvent(new Event('input',{bubbles:true})) })()")
  await click('#maker .mk-trial button[type="submit"]')
  await until('document.querySelector("#maker .mk-trial-output .mk-ok")', 'Проба выданной способности')
  assert.match(await js('document.querySelector("#maker .mk-trial-output").innerText'), /7\s+→\s+9/)
  await shot('maker-badge-trial')
  await click('#maker .mk-trial .mk-modal-foot button[type="button"]')
  await until('document.querySelector("#draft-dot").hidden && !document.querySelector("#maker dialog[open]")')
  await click('[data-tab="library"]')
}

async function trial(test) {
  const { js, click, until, shot } = test
  await click('#maker [data-action="Шаг"] .mk-item')
  await click('#maker [data-visual="effect"]')
  await until('document.querySelectorAll("#maker [data-effect-row]").length === 2', 'Две команды шага')
  await click('#maker [data-effect="apply"]')
  await click('#maker [data-maker="try-action"]')
  await until('document.querySelector("#maker .mk-trial[open]")')
  await js("['x', 'y'].forEach(k => { const n = document.querySelector('#maker .mk-trial [aria-label=' + k + ']'); n.value = '1'; n.dispatchEvent(new Event('input',{bubbles:true})) })")
  await click('#maker .mk-trial button[type="submit"]')
  await until('document.querySelector("#maker .mk-trial-output .mk-ok")', 'Проба шага')
  assert.match(await js('document.querySelector("#maker .mk-trial-output").innerText'), /4\s+→\s+2/)
  await shot('maker-action-trial')
  await click('#maker .mk-trial .mk-modal-foot button[type="button"]')
  await click('#maker dialog[open] .mk-form > .mk-heading .mk-mini')
  await until('document.querySelector("#draft-dot").hidden && !document.querySelector("#maker dialog[open]")')
}

async function editor(test) {
  const { js, click, invoke, until, shot, perform } = test
  await click('[data-operation="edit"]')
  await assert.rejects(invoke('readJSON', '{"fields":{"HP":2,"\\u0048P":3}}'), /дважды/)
  assert.deepEqual(await invoke('readJSON', '{"fields":{"HP":2}}'), { fields: { HP: 2 } })
  await until('!document.querySelector("#maker").hidden && document.querySelector("#maker").innerText.length > 10')
  await until('document.querySelectorAll("#maker [data-cell]").length === 15')
  await shot('maker')
  await click('[data-maker="rules"]')
  await click('#maker [data-type="Техник"]')
  await shot('maker-rules')
  await trial(test)
  await click('#maker [data-field="лимит"] button')
  await click('#maker [data-visual="expression"]')
  await until('document.querySelector("#maker .mk-formula [data-formula-preview]")?.textContent.includes("подготовка")',
    'Загрузка визуальной формулы')
  await shot('maker-formula-tree')
  await click('#maker .mk-formula button[type="submit"]')
  await until('!document.querySelector("#maker .mk-formula[open]")')
  const formula = value => js(`(() => {
    const control = document.querySelector('#maker dialog[open] textarea')
    control.value = ${JSON.stringify(value)}
    control.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await formula('self.???')
  await until('document.querySelector("#maker dialog textarea").getAttribute("aria-invalid") === "true"', 'Диагностика формулы')
  await formula('3 + self.подготовка')
  await until('document.querySelector("#maker dialog .mk-preview").textContent.includes("Ира = 5")')
  await shot('maker-formula')
  await click('#maker dialog[open] button[type="submit"]')
  await until('!document.querySelector("#draft-dot").hidden && !document.querySelector("#maker dialog[open]")')
  // The actual close event must leave both the project and the table intact.
  test.tryClosing()
  await until('document.querySelector("#replace[open]")')
  test.tryClosing()
  await js('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{bubbles:true,ctrlKey:true,key:"s",code:"KeyS"}))')
  await test.answer('Выйти из приложения?', 'cancel', 'question-exit')
  assert.equal(await js('document.querySelector("#draft-dot").hidden'), false)
  // В партии уже сделали шаг, а в Maker черновик с другим лимитом.
  await click('[data-tab="library"]')
  await click('[data-operation="blank"]')
  await test.answer('Открыть другой проект?', 'cancel', 'question-project')
  await until('!document.querySelector("[data-operation=blank]").hasAttribute("aria-busy")')
  assert.equal(await js('document.querySelector("#draft-dot").hidden'), false)
  await click('[data-story="lighthouse"]')
  await click('[data-operation="play"]')
  await test.answer('Завершить тренировку?')
  await until('!document.querySelector("#runner").hidden && (await window.np.status()).view.entities.ira?.fields.лимит === 4')
  await perform('Шаг', '[data-cell="1,1"]')
  const baseline = (await invoke('status')).view
  assert.equal(baseline.entities.ira.fields.силы, 2)
  // An isolated Maker trial must neither advance nor replace an active table.
  await click('[data-tab="maker"]')
  await click('#maker [data-action="Шаг"] .mk-item')
  await click('#maker [data-maker="try-action"]')
  await click('#maker .mk-trial button[type="submit"]')
  await until('document.querySelector("#maker .mk-trial-output :is(.mk-ok,.mk-alert)")', 'Проба при живом столе')
  await click('#maker .mk-trial .mk-modal-foot button[type="button"]')
  await click('#maker dialog[open] .mk-form > .mk-heading .mk-mini')
  await click('[data-tab="runner"]')
  assert.deepEqual((await invoke('status')).view, baseline)
  await click('#runner [data-runner="tools"]')
  await click('#runner [data-runner="editions"]')
  await click('#runner [data-edition="draft"]')
  await until('document.querySelector("[data-edition=apply]")')
  await shot('maker-edition')
  await click('#runner [data-edition="apply"]')
  await until('(await window.np.status()).view.entities.ira.fields.лимит === 5')
  const revised = (await invoke('status')).view
  assert.equal(revised.entities.ira.fields.силы, baseline.entities.ira.fields.силы)
  assert.deepEqual(revised.entities.ira.position, baseline.entities.ira.position)
  assert.equal(revised.revision, baseline.revision)
  await click('#runner [data-runner="tools"]')
  await click('#runner [data-runner="editions"]')
  await click('#runner [data-edition="previous"]')
  await click('#runner [data-edition="apply"]')
  await until('(await window.np.status()).view.entities.ira.fields.лимит === 4')
  assert.deepEqual((await invoke('status')).view.entities, baseline.entities)
  await click('[data-tab="maker"]')
  await click('[data-maker="preview"]')
  await test.answer('Сменить партию?', 'agree', 'question-replace')
  await until('!document.querySelector("#runner").hidden && (await window.np.status()).view.entities.ira.fields.силы === 5')
  await perform('Шаг', '[data-cell="1,1"]')
  await click('[data-tab="maker"]')
  await click('[data-maker="undo"]')
  await until('document.querySelector("#draft-dot").hidden')
  await click('[data-maker="entities"]')
  await shot('maker-entities')
  await click('[data-maker="campaign"]')
  await shot('maker-campaign')
  await click('[data-maker="save"]')
  await until('document.querySelector("#maker").innerText.includes("Черновик сохранён")')
  await click('[data-maker="export"]')
  await until('document.querySelector("#maker").innerText.includes(".npprj")')
  const standalone = await invoke('open')
  const copy = invoke('saveDraft', standalone, true)
  await test.answer('Заменить project.json?', 'cancel', 'question-file')
  assert.equal(await copy, null)
  console.log('NP smoke · OK · styled training, exit, draft, table and file confirmations')
  assert.equal(standalone.campaign.ui.entities.ira.portrait, 'ira')
  assert.equal(await invoke('exportEntity', standalone, 'ira'), true)
  const template = await invoke('pickEntity')
  assert.equal(template.type, 'Техник')
  assert.ok(template.portrait?.data)
  const variant = await invoke('importEntity', standalone, template, { id: 'guest' })
  assert.equal(variant.campaign.entities.guest.relations.станция, 'station')
  assert.ok(!variant.campaign.scene.participants.includes('guest'))
  assert.equal(standalone.rules.types.Техник.fields.лимит.calc, '2 + self.подготовка')
  standalone.rules.types.Техник.fields.лимит.calc = 'self.???'
  assert.match((await invoke('inspect', standalone)).errors[0].path, /лимит/)
  assert.equal(await js('document.getElementById("np-note").hidden'), true)
  await click('[data-tab="library"]')
}

async function localSound(test, win, dir) {
  const { click, js, until } = test
  const path = join(dir, 'Local.npaudio')
  await click('#np-sound')
  const clip = silentWave(800)
  await js(`(() => {
    const bytes = Uint8Array.from(atob('${clip.toString('base64')}'), c => c.charCodeAt(0))
    const files = new DataTransfer()
    files.items.add(new File([bytes], 'Silence.wav', { type:'audio/wav' }))
    const field = document.querySelector('[data-sound=common]')
    field.files = files.files
    field.dispatchEvent(new Event('change'))
  })()`)
  const received = new Promise(resolve => {
    win.webContents.session.once('will-download', (event, item) => {
      item.setSavePath(path)
      item.once('done', (_e, status) => resolve(status))
    })
  })
  await click('[data-sound-save]')
  assert.equal(await Promise.race([received, pause(8000,'timeout',{ref:false})]), 'completed')
  const files = await unpackSound(new Blob([await readFile(path)]), 'Barfight')
  assert.equal(files.length, 1)
  assert.equal(files[0].id, '')
  assert.deepEqual(Buffer.from(await files[0].file.arrayBuffer()), clip)
  await js('document.querySelector(".np-sound-dialog").close()')
  await until('!document.querySelector(".np-sound-dialog[open]")')
}

async function play(test, win, dir) {
  const { js, until, click, invoke, shot, perform } = test
  await click('[data-operation="local"]')
  await test.answer('Сменить партию?')
  await until('!document.querySelector("#runner").hidden && document.querySelectorAll("#runner [data-cell]").length === 15')
  const start = await invoke('status')
  assert.equal(start.view.turns.current, 'ira')
  assert.equal(start.view.entities.ira.fields.силы, 4)
  assert.equal(start.view.entities.ira.position.x, 0)
  assert.ok(start.portraits.lev?.startsWith('data:image/png;base64,'))
  await shot('runner')
  win.setContentSize(1024, 680)
  await until('innerWidth <= 1040')
  await shot('runner-small')
  await perform('Шаг', '[data-cell="1,1"]')
  await perform('Шаг', '[data-cell="2,1"]')
  await perform('Передать', '[data-target="lev"]')
  await click('#runner [data-runner="endTurn"]')
  await until('(await window.np.status()).view.turns.current === "lev"')
  win.setContentSize(1440, 900)
  await perform('Настроить', '[data-target="panel"]')
  const after = await invoke('status')
  assert.equal(after.view.entities.panel.fields.готовность, 1)
  await click('#runner [data-runner="save"]')
  await until('document.querySelector("#runner").innerText.includes("Сохранено")')
  await invoke('example', 'lighthouse', 'play')
  await click('#runner [data-runner="load"]')
  await until('(await window.np.status()).view.entities.panel.fields.готовность === 1')
  const resumed = await invoke('status')
  assert.notEqual(after.view.sessionId, resumed.view.sessionId)
  assert.equal(resumed.view.entities.lev.fields.силы, 2)
  await perform('Настроить', '[data-target="panel"]')
  assert.equal((await invoke('status')).view.entities.panel.fields.свет, true)
  await shot('light')
  await click('[data-tab="library"]')
  await click('[data-story="barfight"]')
  await click('[data-operation="play"]')
  await test.answer('Сменить партию?')
  await until('document.querySelectorAll("#runner [data-cell]").length === 50')
  await until('!document.querySelector("#runner").hidden && document.querySelector("#context").innerText === "Barfight"')
  await shot('barfight')
  await localSound(test, win, dir)
  await perform('Move.Walk', '[data-cell="2,2"]')
  await perform('Move.Walk', '[data-cell="2,3"]')
  await perform('Attack.Punch', '[data-target="goblin"]')
  assert.equal((await invoke('status')).view.entities.human.fields.AP, 0)
  await click('#runner [data-runner="endTurn"]')
  await until('(await window.np.status()).view.turns.current === "goblin"')
  await perform('Attack.Bite', '[data-target="human"]')
  assert.ok((await invoke('status')).view.entities.human.fields.HP < 20)
  await click('#runner [data-runner="tools"]')
  await click('#runner [data-remove="goblin"]')
  await click('#runner [data-runner="confirmRemove"]')
  await until('(await window.np.status()).view.turns.current === "bartender"')
  assert.equal((await invoke('status')).view.entities.goblin.position.x, 3)
  await click('[data-tab="library"]')
  await click('[data-story="workshop"]')
  await click('[data-operation="play"]')
  await test.answer('Сменить партию?')
  await until('(await window.np.status()).view.turns.mode === "free"')
  await until('!document.querySelector("#runner").hidden && document.querySelector("#runner").innerText.includes("Пропуск")')
  assert.equal(await js('document.querySelectorAll("#runner [data-cell]").length'), 0)
  await shot('workshop')
  await perform('Работа.Показать')
  assert.equal((await invoke('status')).view.entities.а.fields.энергия, 2)
}

// Capture the same in-app buttons used by the standalone, annotated tutorial.
function guidePoints({ js, until, shot }, dir) {
  return async function point(id, ...selectors) {
    await until(`(${JSON.stringify(selectors)}).every(s => document.querySelector(s)?.getClientRects().length)`, id)
    await shot(id)
    const points = await js(`(${JSON.stringify(selectors)}).map(s => document.querySelector(s).getBoundingClientRect().toJSON())`)
    for (const r of points) assert.ok(r.x >= 0 && r.y >= 0 && r.right <= 1367 && r.bottom <= 769, id + ' ' + JSON.stringify(r))
    await writeFile(join(dir, id + '.json'), JSON.stringify(points))
  }
}

async function makeMapBadge(test, dir) {
  const { click, js, until, invoke } = test
  const point = guidePoints(test, dir)
  const story = '[data-story="expedition"]'
  const edit = '[data-operation="edit"]'
  const map = '[data-maker="map"]', land = '[data-tool="land"]'
  const road = '.mk-palette button[aria-label*="Тракт"]'
  const pencil = '#maker button[title="Изменить покрытие"]'
  const field = '[data-maker="material-badge"]'
  const apply = '#maker dialog[open] button[type="submit"]'
  const preview = '[data-maker="preview"]'
  await click(story)
  await point('maker-north', story, edit)
  await click(edit)
  await click(map)
  await point('maker-land', map, land)
  await click(land)
  await click(road)
  await point('maker-palette', road, pencil)
  await click(pencil)
  await until('document.querySelector(\'[data-maker="material-badge"]\')')
  await js("(() => { const field = document.querySelector('[data-maker=material-badge]'); field.value='Т'; field.dispatchEvent(new Event('input',{bubbles:true})); field.focus() })()")
  await point('maker-sign', field, apply)
  await click(apply)
  await until('!document.querySelector("#draft-dot").hidden && !document.querySelector("#maker dialog[open]")')
  await point('maker-check', preview, '[data-maker="undo"]')
  await click(preview)
  await until('!document.querySelector("#runner").hidden && (await window.np.status()).view?.map?.landscape?.legend?.d?.badge === "Т"')
  const { view } = await invoke('status')
  assert.equal(view.map.landscape.rows[47][14], 'd')
  await point('maker-sign-play', '#runner [data-cell="14,47"]', '#runner [data-runner="tileLabels"]')
  console.log('NP smoke · OK · Maker authoring to Runner, custom badge on the road')
}

async function makeTeams(test, dir) {
  const { click, js, until, invoke } = test
  const point = guidePoints(test, dir)
  const story = '[data-story="relay"]'
  const campaign = '[data-maker="campaign"]'
  const modes = '[data-campaign="modes"]'
  const edit = '[data-mode="Fight"] .mk-item'
  const members = '.mk-mode-form .mk-modal-foot button[title*="Состав"]'
  const open = '[data-maker="teams"]'
  const earlier = '[data-team="1"] button[title="Команда выше"]'
  const shift = '[data-team-member="boris"] button[title="Участник выше"]'
  const close = '.mk-teams-dialog button[type=submit]'
  const apply = '.mk-mode-form button[type=submit]'
  const preview = '[data-maker="preview"]'
  await click(story)
  await point('maker-shelf', story, '[data-operation="edit"]')
  await click('[data-operation="edit"]')
  await click(campaign)
  await point('maker-modes', campaign, modes)
  await click(modes)
  await point('maker-fight', edit)
  await click(edit)
  await click(members)
  await js("document.querySelector('[data-maker=teams]').scrollIntoView({block:'center'})")
  await point('maker-roster', members, open)
  await click(open)
  await point('maker-teams', earlier, shift)
  await click(earlier)
  await click(shift)
  await until('document.querySelector("[data-team-member]")?.dataset.teamMember === "boris"')
  await point('maker-first', '[data-team-member="boris"] select', close)
  await click(close)
  await until('!document.querySelector(".mk-teams-dialog[open]")')
  assert.equal(await js('document.querySelector("#draft-dot").hidden'), true)
  await point('maker-apply', apply)
  await click(apply)
  await until('!document.querySelector("#draft-dot").hidden && !document.querySelector("#maker dialog[open]")')
  await point('maker-try', preview, '[data-maker="undo"]')
  await click(preview)
  await until('!document.querySelector("#runner").hidden && (await window.np.status()).view.turns.current === "boris"')
  const view = (await invoke('status')).view
  assert.equal(view.turns.team.label, 'Восток')
  assert.equal(view.turns.team.nextActor, 'nina')
  await point('maker-first-turn', '.rn-turn-name', '[data-runner="endTurn"]')
  console.log('NP smoke · OK · Maker authoring to Runner preview, Boris then Nina')
}

export async function run(win, dir, issues, startupError) {
  console.log('NP smoke · ' + dir)
  win.setContentSize(1440, 900)
  const test = ui(win, dir, issues)
  await test.until('document.body.dataset.ready === "true"', 'Инициализация окна')
  assert.deepEqual(await test.js('[...document.styleSheets].map(s=>new URL(s.href).pathname)'), [
    '/desktop/theme.css','/desktop/library.css','/packages/maker/style.css','/packages/runner/style.css','/desktop/panels.css',
  ])
  assert.equal(await test.js('typeof require'), 'undefined')
  const peer = process.argv.find(arg => arg.startsWith('--smoke-peer='))
  const resume = process.argv.find(arg => arg.startsWith('--smoke-resume='))
  if (peer) {
    await client(test, Number(peer.split('=')[1]))
  } else if (resume) {
    await restore(test, resume.split('=')[1], dir)
  } else if (process.argv.includes('--smoke-templates')) {
    win.setContentSize(1366, 768)
    const { makeTemplates } = await import('./smoke-templates.js')
    await makeTemplates(test, guidePoints(test, dir), dir)
  } else if (process.argv.includes('--smoke-frontier')) {
    win.setContentSize(1366, 768)
    const { makeFrontier } = await import('./smoke-frontier.js')
    await makeFrontier(test, guidePoints(test, dir))
  } else if (process.argv.includes('--smoke-labels')) {
    win.setContentSize(1366, 768)
    await makeMapBadge(test, dir)
  } else if (process.argv.includes('--smoke-teams')) {
    win.setContentSize(1366, 768)
    await makeTeams(test, dir)
  } else {
    const message = 'Проверьте расположение файлов приложения. <b>проверка</b> # 1 & 2'
    const notice = await startupError(message)
    try {
      const check = ui(notice, dir, issues)
      await check.until('document.querySelector("#reason").textContent === ' + JSON.stringify(message))
      assert.equal(await check.js('typeof window.np'), 'undefined')
      assert.equal(await check.js('!!document.querySelector("#reason b")'), false)
      await check.shot('question-startup')
    } finally { notice.destroy() }
    await test.shot('library')
    win.setContentSize(1024, 680)
    await lesson(test)
    win.setContentSize(1440, 900)
    await practiceResponse(test)
    await sharedTile(test)
    await playerCrossing(test)
    await test.click('[data-story="lighthouse"]')
    await editor(test)
    await play(test, win, dir)
    const child = launch('--smoke-resume=' + basename(dir))
    try { await child.done() } finally { child.stop() }
    await network(test)
  }
  assert.deepEqual(issues, [])
  await writeFile(join(dir, 'result.json'), JSON.stringify({ ok: true, peer: !!peer, resume: !!resume }))
  console.log('NP smoke · OK · ' + (peer ? 'client' : resume ? 'fresh process' : 'desktop + host'))
}
