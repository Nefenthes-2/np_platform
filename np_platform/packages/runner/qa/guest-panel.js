import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { example } from '../../../desktop/examples.js'
import { createSession } from '../../engine/index.js'
import { buildProject } from '../../project/index.js'

// Обычный игрок проходит через preload и TLS. Ведущий управляет только
// своим столом. Доступа из renderer к session и исходной сборке нет.
export async function checkGuestPanel({ win, run, wait, click, shot, game, other, sent }) {
  const guest = game.table
  const gm = other
  const build = buildProject(await example('lighthouse'))
  const password = randomUUID()
  gm.open(createSession(build), build)
  const { endpoint } = await gm.host({ host: '127.0.0.1', port: 0, password })
  const { me } = await guest.join({ ...endpoint, name: 'Кира', password })
  const play = async cmd => {
    const result = await gm.dispatch(cmd)
    assert.ok(result.ok, result.message)
    await wait('(await window.np.status()).view.revision === ' + result.view.revision)
  }
  const assign = (actor, player = me) => play({ kind: 'assign', actor, player })
  const key = code => run('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{bubbles:true,cancelable:true,code:"' + code + '",key:"' + code + '"}))')
  const size = async (w, h) => {
    win.setContentSize(w, h)
    await wait('Math.abs(innerWidth-' + w + ')<=1 && Math.abs(innerHeight-' + h + ')<=1')
  }
  const checkChoice = () => wait('document.querySelector("[data-runner=confirm]:enabled") && document.querySelector(".rn-target[data-cell]")')
  const action = '[data-action="Шаг"]'
  const first = '[data-cell="1,1"]'
  await size(1024, 600)
  await wait('document.querySelector("[data-runner=request]") && !document.querySelector("[data-action]")')
  assert.match(await run('document.querySelector(".rn-party").innerText'), /назначения/)
  await play({ kind: 'pool', participants: ['lev'] })
  await click('[data-runner=request]')
  await click('[data-request=lev]')
  await wait('document.querySelector(".rn-lobby").innerText.includes("Запрос отправлен")')
  assert.deepEqual(gm.status().requests, [{ player: me, actor: 'lev' }])
  await assign('lev')
  await key('Escape')
  await wait('document.querySelector("[data-action]")?.disabled')
  await click('[data-runner=sheet]')
  await play({ kind: 'time', amount: 1 })
  assert.equal(await run('document.querySelector(".rn-dialog-title").innerText'), 'Лев')
  await key('Escape')
  await assign('ira')
  await wait('document.querySelector(".rn-hero.rn-mark")?.dataset.actor==="ira"')
  await click('[data-cell="4,1"]')
  await click('[data-runner=returnActor]')
  assert.equal(await run('document.querySelector(".rn-sheet").dataset.actorId'), 'ira')
  const start = sent.length
  await click(action)
  await wait('document.querySelectorAll(".rn-allowed[data-cell]").length === 3')
  assert.deepEqual(sent.slice(start), [['check', 'cells']])
  await click(first)
  await checkChoice()
  await run('window.beforeTile = document.querySelector(".rn-target[data-cell]")')
  await play({ kind: 'time', amount: 3 })
  await wait('document.querySelector(".rn-time").innerText==="4"')
  await checkChoice()
  assert.equal(await run('window.beforeTile === document.querySelector(".rn-target[data-cell]")'), true)
  assert.match(await run('document.querySelector(".rn-preview").innerText'), /Силы −2/)
  await click('[data-runner=chat]')
  await run('document.querySelector(".rn-chat input").value="Черновик"')
  await gm.sendChat('Проверка канала')
  await wait('document.querySelector(".rn-chat-list").innerText.includes("Проверка канала")')
  await shot('guest-chat')
  const layout = await run(`['.rn-chat','.rn-side','.rn-actions','.rn-picker-panel','[data-runner=confirm]'].map(q => {
    const el = document.querySelector(q), {top, bottom, width} = el.getBoundingClientRect()
    return { top, bottom, width, scroll: el.scrollTop }
  })`)
  assert.ok(layout[0].top >= layout.at(-1).bottom, JSON.stringify(layout))
  assert.ok(await run('[...document.querySelectorAll("[data-cell]")].every(e=>{ const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)) })'))
  await key('Escape')
  await checkChoice()
  await click('[data-runner=dice]')
  await click('[data-die=d8]')
  assert.equal(await run('document.querySelector("[name=notation]").value'), 'd8')
  await run('document.querySelector("[name=notation]").value="2d6+3"')
  await click('[data-runner=roll]')
  await wait('document.querySelector(".rn-message[data-roll]") && !document.querySelector(".rn-chat").hidden')
  assert.equal(await run('document.querySelector(".rn-chat input").value'), 'Черновик')
  assert.match(await run('document.querySelector(".rn-message[data-roll]").innerText'), /Кости/)
  await gm.sendChat('/w Кира Записка в конверте')
  await wait('document.querySelector(".rn-private")?.innerText.includes("Лично вам")')
  await click('[data-reply-gm]')
  assert.equal(await run('document.querySelector("[data-runner=replyGM]").getAttribute("aria-pressed")'), 'true')
  assert.equal(await run('document.querySelector(".rn-chat input").value'), '')
  await run('document.querySelector(".rn-chat input").value="Отвечаю лично"')
  await click('[data-runner=send]')
  await wait('document.querySelector("[data-runner=replyGM]:enabled") && document.querySelector(".rn-chat-list").innerText.includes("Лично → ведущему")')
  const answer = gm.status().chat.at(-1)
  assert.equal(answer.whisper.id, 'gm')
  assert.equal(answer.from, me)
  assert.equal(answer.text, 'Отвечаю лично')
  await click('[data-runner=replyGM]')
  assert.equal(await run('document.querySelector(".rn-chat input").value'), 'Черновик')
  await checkChoice()
  await key('Escape')
  await checkChoice()
  await shot('guest-choice')
  await run('(()=>{ const submit=document.querySelector("[data-runner=confirm]"); submit.click(); submit.click() })()')
  await wait('!document.querySelector(".rn-picker") && (await window.np.status()).view.entities.ira.position.x===1')
  assert.equal(gm.status().view.entities.ira.fields.силы, 2)
  assert.deepEqual(sent.filter(([method]) => method === 'dispatch').slice(-2), [['dispatch','requestControl'],['dispatch','action']])
  await click(action)
  await click('[data-cell="2,1"]')
  await checkChoice()
  await play({ kind: 'pause', paused: true })
  await wait('!document.querySelector(".rn-picker,[data-action]:enabled") && document.querySelector(".rn-whose")?.textContent.includes("Пауза")')
  assert.equal(await run('!!document.querySelector("[data-runner=endTurn]")'), false)
  await play({ kind: 'pause', paused: false })
  await assign('ira', null)
  await wait('document.querySelector(".rn-hero.rn-mark")?.dataset.actor==="lev"')
  await assign('lev', null)
  await wait('document.querySelector("[data-runner=request]") && !document.querySelector("[data-action]")')
  guest.leave()
  gm.close()

  await game.train(await example('crossing'))
  await wait('document.querySelector("[data-mode=Travel]")')
  for (const [w, h] of [[1366, 768], [1024, 600], [860, 600], [680, 600], [390, 844]]) {
    await size(w, h)
    await shot('guest-' + w)
    assert.ok(await run('document.querySelector(".rn-sea").clientWidth > 300 && document.querySelector(".rn-sea").clientHeight > 160'))
    assert.ok(await run('[...document.querySelectorAll(".rn-mode .rn-caption,.rn-whose,.rn-summary,.rn-turn-name")].every(e=>e.scrollWidth<=e.clientWidth+1)'))
    assert.ok(await run('document.querySelector(".rn-summary").getBoundingClientRect().bottom<=document.querySelector(".rn-side").getBoundingClientRect().bottom'))
  }
  await size(680, 600)
  await click('[data-cell="8,2"]')
  await checkChoice()
  await wait('document.querySelectorAll(".rn-trail").length===3')
  assert.match(await run('document.querySelector(".rn-preview").innerText'), /Остановка в \(4, 2\)/)
  await click('[data-runner=confirm]')
  await wait('document.querySelector("[data-mode=Fight]")')
  assert.equal(game.table.status().view.entities.ira.position.x, 4)

  // Такая же вкладка гостя в настоящем renderer, включая IPC и закрытый
  // стол тренировки. Движок сам проверяет шаг и объявляет его цену.
  await size(1024, 600)
  await game.train(await example('expedition'))
  await wait('document.querySelector(\'[data-cell="12,47"].rn-mine\')')
  await wait('document.querySelector("[data-runner=minimap]").getClientRects().length')
  assert.ok(await run('document.querySelectorAll(".rn-cell").length < 800'))
  const release = code => run('document.dispatchEvent(new KeyboardEvent("keyup",{bubbles:true,cancelable:true,code:"' + code + '",key:"' + code + '"}))')
  const single = async code => { await key(code); await release(code) }
  const startStep = sent.length
  await single('ArrowRight')
  await wait('document.querySelector(\'[data-cell="13,47"].rn-mine\')')
  assert.deepEqual(sent.slice(startStep), [['check', 'action'], ['dispatch', 'action']])
  assert.equal(await run('!!document.querySelector(".rn-picker")'), false)
  await shot('guest-step')
  await click('[data-panel=gear]')
  await wait('document.querySelector("dialog[data-character-panel][open]")')
  const before = sent.length
  await single('ArrowUp')
  await single('Digit1')
  // Панель вправе сама проверить доступность своих кнопок через check(action).
  assert.ok(sent.slice(before).every(([method, kind]) => method === 'check' && kind === 'action'))
  assert.equal(await run('!!document.querySelector(".rn-picker")'), false)
  assert.deepEqual(game.table.status().view.entities.ira.position, { x: 13, y: 47 })
  await run('document.querySelector("dialog[data-character-panel] button").click()')
  await wait('!document.querySelector("dialog[data-character-panel][open]")')
  await single('KeyK')
  await wait('document.querySelector("[data-bind=east]")')
  await click('[data-bind=east]')
  await run('document.querySelector("[data-bind=east]").dispatchEvent(new KeyboardEvent("keydown",{bubbles:true,cancelable:true,code:"KeyE",key:"у"}))')
  await click('[data-runner=saveKeys]')
  await single('KeyE')
  await wait('document.querySelector(\'[data-cell="14,47"].rn-mine\')')
  assert.equal(game.table.status().view.entities.ira.position.x, 14)
  await shot('guest-map')

  if (process.argv.includes('--parcel')) await courier()
  if (process.argv.includes('--arena')) await impulse()

  async function impulse() {
    await size(1280,700)
    await game.train(await example('arena'))
    await wait('document.querySelector("[data-action=Импульс]")')
    const before = game.table.status().view
    const saved = sent.length
    const point = '[data-cell="10,7"]'
    await click('[data-action=Импульс]')
    await wait('document.querySelector(\'[data-cell="10,7"].rn-allowed.rn-piece\')')
    await click(point)
    await checkChoice()
    await wait('document.querySelectorAll(".rn-area").length === 9')
    assert.ok(await run('!!document.querySelector(\'[data-cell="10,7"].rn-area.rn-target\')'))
    assert.match(await run('document.querySelector(".rn-preview").textContent'),/−30.*−8/)
    assert.equal(game.table.status().view.revision,before.revision)
    assert.ok(sent.slice(saved).every(([method,kind]) => method === 'check' && kind === 'cells'))
    await shot('guest-arena')
    await click('[data-runner=confirm]')
    await wait('!document.querySelector(".rn-area,.rn-picker,.rn-game[aria-busy]")')
    const after = game.table.status().view
    assert.equal(after.revision,before.revision+1)
    assert.equal(before.entities.ira.fields.силы - after.entities.ira.fields.силы,30)
    assert.equal(before.entities.ira.fields.фокус - after.entities.ira.fields.фокус,8)
    assert.deepEqual(sent.slice(saved).filter(([method]) => method === 'dispatch'),[['dispatch','action']])
    console.log('Арена · Импульс по занятой клетке, область 3×3, затраты после подтверждения')
  }

  async function courier() {
    // Настройка движения вправо сохраняется за профилем тренировки.
    await game.train(await example('parcel'))
    await wait('document.querySelector("[data-board=yard]")')
    const view = () => game.table.status().view
    const hero = () => view().entities.ira
    const expectCommand = async runCommand => {
      const revision = view().revision
      await runCommand()
      await wait('(await window.np.status()).view.revision > ' + revision +
        ' && !document.querySelector(".rn-game[aria-busy], .rn-picker")')
      assert.equal(view().revision, revision + 1)
    }
    const sign = name => expectCommand(() => click('[data-sheet-action="' + name + '"]'))
    const go = async keys => {
      const moves = { E:'KeyE', W:'ArrowLeft', S:'ArrowDown', N:'ArrowUp' }
      for (const letter of keys) await expectCommand(() => single(moves[letter]))
    }
    const use = async (name, x, y) => {
      const cell = '[data-cell="' + x + ',' + y + '"]'
      await click('[data-action="' + name + '"]')
      await wait('document.querySelector(' + JSON.stringify(cell + '.rn-allowed') + ')')
      await click(cell)
      await checkChoice()
      await expectCommand(() => click('[data-runner=confirm]'))
    }
    assert.equal(view().entities.safe, undefined)
    await click('[data-panel=passport]')
    for (const name of ['Механик','Техника','Техника','Начать']) await sign(name)
    await run('document.querySelector("dialog[data-character-panel] button").click()')
    await wait('!document.querySelector("dialog[data-character-panel][open]")')
    await go('EEEEEE')
    assert.deepEqual(hero().position,{x:9,y:4})
    await use('Перейти',10,4)
    await wait('document.querySelector("[data-board=depot]")')
    assert.deepEqual(hero().position,{x:2,y:4})
    assert.equal(view().entities.gate, undefined)
    await shot('guest-depot')
    await go('ESEEEEN')
    await use('Взять',8,4)
    assert.equal(hero().fields.везу,true)
    await go('SWWWWNW')
    await use('Перейти',1,4)
    await wait('document.querySelector("[data-board=yard]")')
    assert.equal(view().entities.safe, undefined)
    await go('WWWWWWW')
    await use('Сдать',2,3)
    assert.equal(hero().fields.сдано,true)
    assert.equal(hero().fields.марки,12)
    await click('[data-panel=delivery]')
    await shot('guest-delivery')
    console.log('Почтовый двор · обе карты, сдача посылки, 12 марок, ревизия',view().revision)
  }
}
