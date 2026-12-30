import { app } from 'electron'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { copyFile, readFile } from 'node:fs/promises'
import { silentWave } from './smoke-audio.js'
import { unpackSound } from './sound-set.js'
import { basename, join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as pause } from 'node:timers/promises'

import { exportProject } from '../packages/project/index.js'
import { example } from './examples.js'
import { portrait } from './files.js'

const loopback = '127.0.0.1'

export async function runRunner(test, win, dir) {
  await practiceResponse(test)
  await sharedTile(test)
  await playerCrossing(test)
  await fileEdition(test, dir)
  await play(test, win, dir)
  const child = launch('--smoke-resume=' + basename(dir))
  try { await child.done() } finally { child.stop() }
  await network(test)
}

async function practiceResponse(test) {
  const { click, until, invoke, shot, js } = test
  await click('[data-story="outpost"]')
  await click('[data-operation="practice"]')
  await until('document.querySelector(\'#runner [data-action="Залп"]\')')
  await until(`document.querySelector('#runner [data-cell="5,2"]')?.getClientRects().length`)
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

export async function client(test, port) {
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

export async function restore(test, folder, dir) {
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
    await click('#runner .rn-dialog-title button')
    // The host can leave the table UI without interrupting the room.
    await click('.np-head [data-tab="library"]')
    const before = (await invoke('status')).view
    await invoke('sendChat', 'Есть связь')
    await until('(await window.np.status()).chat.some(m => m.text === "Ход принят")', 'Ход второго окна', 20000)
    const now = await invoke('status')
    assert.equal(now.view.sessionId, before.sessionId)
    assert.equal(now.view.revision, before.revision + 1)
    assert.equal(now.view.entities.ira.fields.силы, 2)
    assert.equal(now.view.entities.ira.position.x, 1)
    await click('.np-head [data-tab="runner"]')
    await until('!document.querySelector("#runner").hidden && document.querySelector(\'#runner [data-cell="1,1"] .rn-tag\')?.textContent === "Ира"')
    assert.deepEqual((await invoke('status')).view, now.view)
    assert.equal(now.view.entities.ira.fields.лимит, 4)
    console.log('NP smoke · OK · live TLS guest moved while the host was in the library, session retained')
    await invoke('sendChat', 'Вижу ход')
    await child.done()
  } finally {
    child.stop()
    await invoke('leave')
  }
}

async function fileEdition(test, dir) {
  const { click, until, invoke, perform, shot } = test
  const path = join(dir, 'Партия.npprj')
  const source = await example('lighthouse', portrait)
  const draft = structuredClone(source)
  draft.rules.types.Техник.fields.лимит.calc = '3 + self.подготовка'
  await exportProject(path, draft)
  await click('[data-story="lighthouse"]')
  await click('[data-operation="play"]')
  await test.answer('Завершить тренировку?')
  await until('!document.querySelector("#runner").hidden && (await window.np.status()).view.entities.ira?.fields.лимит === 4')
  await perform('Шаг', '[data-cell="1,1"]')
  const baseline = (await invoke('status')).view
  assert.equal(baseline.entities.ira.fields.силы, 2)
  await click('#runner [data-runner="tools"]')
  await click('#runner [data-runner="editions"]')
  await click('#runner [data-edition="file"]')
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
  await click('[data-tab="library"]')
  await click('[data-operation="local"]')
  await test.answer('Сменить партию?', 'agree', 'question-replace')
  await until('!document.querySelector("#runner").hidden && (await window.np.status()).view.entities.ira.fields.силы === 5')
  await perform('Шаг', '[data-cell="1,1"]')
  await click('[data-tab="library"]')
  await exportProject(path, source)
}

async function localSound(test, win, dir) {
  const { click, js, until } = test
  const path = join(dir, 'Local.npaudio')
  await click('#np-sound')
  await until('document.querySelector("[data-sound-level=volume]")?.getClientRects().length')
  await js('document.querySelector(".np-sound-dialog").close()')
  await until('!document.querySelector(".np-sound-dialog[open]")')
  await click('#np-music')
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
  await until('document.querySelector("[data-sound-save]:enabled")')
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

// A renderer reload must not start a new game, consume a turn, or recover the
// disposable playtest's coordinates. Exercise the packaged browser profile.
export async function studioRunner({ click, until, invoke, js, perform }, point, win) {
  const { view } = await invoke('status')
  assert.equal(view.entities.ira.fields.силы, 4)
  assert.deepEqual(view.entities.ira.position, { x: 0, y: 1 })
  await until('document.querySelector(\'#runner [data-cell="1,1"]\')?.getClientRects().length')
  await point('studio-start', '#runner [data-cell="0,1"]', '#runner [data-action="Шаг"]')
  await perform('Шаг', '[data-cell="1,1"]')
  const after = (await invoke('status')).view
  assert.equal(after.entities.ira.fields.силы, 2)
  await point('studio-save', '#runner [data-runner="save"]', '#np-preferences')
  const doc = 'document.documentElement'
  assert.equal(await js(doc + '.dataset.npShape'), 'square')
  for (const language of ['en', 'ru']) {
    await click('#np-preferences')
    if (language === 'en') {
      await click('[data-pref-option=hex]')
      await click('[data-pref-option=garnet]')
      await js('document.querySelector("[data-pref=language]").value = "en"')
    } else await click('[data-pref-action=reset]')
    let timer, done
    const loaded = new Promise((resolve, reject) => {
      done = resolve
      win.webContents.once('did-finish-load', done)
      timer = setTimeout(() => reject(Error('Смена языка не завершилась')), 15000)
    })
    try {
      await js('setTimeout(() => document.querySelector("[data-pref-action=apply]").click(), 35)')
      await loaded
    } finally {
      clearTimeout(timer)
      win.webContents.removeListener('did-finish-load', done)
    }
    await until('document.body.dataset.ready === "true" && document.querySelector("[data-world=paint]")')
    assert.equal(await js(doc + '.lang'), language)
    assert.equal(await js(doc + '.dataset.npTheme'), language === 'en' ? 'garnet' : 'emerald')
    assert.equal(await js(doc + '.dataset.npShape'), language === 'en' ? 'hex' : 'square')
    // Compact menus may collapse the caption into a labelled icon.
    const save = 'document.querySelector("#runner [data-runner=save]")'
    const label = language === 'en' ? 'Save' : 'Сохранить'
    assert.equal(await js(save + '.getAttribute("aria-label")'), label)
    assert.equal(await js(save + '.dataset.npHint'), label + ' (Ctrl + S)')
    assert.equal(await js(save + '.querySelector(".rn-caption").textContent'), label)
    assert.equal(await js('document.querySelector("#context").innerText'), view.name)
    const result = await invoke('status')
    assert.equal(result.view.sessionId, after.sessionId)
    assert.equal(result.view.revision, after.revision)
    assert.deepEqual(result.view.entities.ira, after.entities.ira)
  }
  console.log('NP smoke · OK · exported start, actual step, EN, RU, same game')
}
