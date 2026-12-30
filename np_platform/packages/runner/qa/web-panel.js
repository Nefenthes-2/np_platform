import assert from 'node:assert/strict'

// Панель с моделируемым браузерным адаптером. Не открывает порт, новую
// вкладку или настоящий буфер обмена. Права движка проверяются отдельно.
async function install() {
  const { mountRunner } = await import('../packages/runner/view.js')
  const root = document.getElementById('runner')
  const source = await window.np.status()
  const offline = { connection: 'offline', me: null, members: [], view: null, chat: [], portraits: {} }
  let state
  const gm = { id: 'gm', name: 'Штурман', online: true }
  const guest = { id: 'a', name: 'Пилот', online: true }
  const $ = query => document.querySelector(query)
  window.$ = $
  window.loadPanel = (joinPort, local = false) => {
    window.runner.destroy()
    state = structuredClone(local ? source : offline)
    window.runner = mountRunner(root, {
      web: { joinPort },
      status: async () => state,
      join: async options => {
        window.options = options
        throw Error('Тестовый отказ')
      },
      host: async options => {
        window.options = options
        state = { ...state, connection: 'host', endpoint: { host: '127.0.0.1', port: options.port }, members: [gm] }
        return state
      },
      check: async command => {
        if (!state.view.map?.board) throw Error('Запрос вне теста связанных карт')
        if (command.kind === 'cells') return { ok:true, cells:[], revision:state.view.revision }
        if (command.kind === 'route') return { ok:true, costs:[], revision:state.view.revision,
          path:[{x:65,y:48},{x:66,y:48}] }
        return {ok:false}
      },
      dispatch: async cmd => {
        if (cmd.kind !== 'assign') throw Error('Неожиданная команда')
        const view = structuredClone(state.view)
        view.revision++
        if (cmd.player) view.assignments[cmd.actor] = cmd.player
        else delete view.assignments[cmd.actor]
        state = { ...state, view }
        window.runner.update(state)
        return { ok: true, view }
      },
    })
    window.runner.update(state)
    if (!local) {
      window.runner.showJoin()
      window.runner.update(structuredClone(offline))
    }
  }
  // Смена доски с прежним размером и координатами отличима только по её ID.
  window.panelBoard = (id, label, width = 128, height = 96) => {
    const view = structuredClone(state.view)
    view.revision++
    view.map = { board:{id,label}, tiles: Array.from({length:height},() => Array(width).fill(1)) }
    for (const actor of Object.values(view.entities)) delete actor.position
    view.entities.ira.position = width === 128 ? {x:64,y:48} : {x:4,y:3}
    state = { ...state, view }
    window.runner.update(state)
  }
  window.people = n => {
    const others = Array.from({ length: n }, (_, i) => ({ id: 'b' + i, name: 'Гость ' + (i + 1), online: true }))
    state = { ...state, members: [gm, guest, ...others] }
    window.runner.update(state)
  }
  window.fill = () => {
    $('.rn-form [name=name]').value = 'Пилот'
    $('.rn-form [name=password]').value = 'Тестовый пароль'
  }
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
    async writeText(text) {
      if (window.deny) throw Error('Запрещено')
      window.copied = text
    },
  } })
}

export async function checkWebPanel({ win, run, wait, click, shot }) {
  await wait('document.querySelector("[data-runner=room]")')
  await run('window.runner.showJoin()')
  assert.equal(await run('!!document.querySelector(".rn-join [name=host]")'), true)
  await click('.rn-dialog-title button')
  await click('[data-runner=room]')
  assert.ok(await run('!!document.querySelector(".rn-room select[name=host]") && document.querySelector(".rn-room").innerText.includes("VPN")'))
  await run('(' + install.toString() + ')()')
  async function size(w, h) {
    win.setContentSize(w, h)
    await wait('Math.abs(innerWidth-' + w + ')<=1 && Math.abs(innerHeight-' + h + ')<=1')
  }
  const expected = port => ({ host: '127.0.0.1', port, name: 'Пилот', password: 'Тестовый пароль' })
  await size(1024, 600)
  await run('loadPanel(50123)')
  assert.deepEqual(await run('[...document.querySelectorAll(".rn-join input")].map(e=>e.name)'), ['name', 'password'])
  assert.match(await run('$(".rn-join").innerText'), /50123/)
  await shot('web-join')
  await run('fill()')
  await click('[data-runner=join]')
  assert.deepEqual(await run('window.options'), expected(50123))
  await run('loadPanel(null)')
  assert.equal(await run('$(".rn-join [name=port]").valueAsNumber'), 47821)
  assert.equal(await run('!!$(".rn-join [name=host]")'), false)
  await run('fill(); $(".rn-join [name=port]").value = "49111"')
  await click('[data-runner=join]')
  assert.deepEqual(await run('window.options'), expected(49111))
  await run('loadPanel(50123,true)')
  await click('[data-runner=room]')
  assert.equal(await run('$(".rn-room [name=port]").valueAsNumber'), 47821)
  assert.equal(await run('!!$(".rn-room [name=host]")'), false)
  await shot('web-create')
  await run('fill(); $(".rn-room [name=port]").value = "49007"')
  await click('[data-runner=host]')
  await wait('$("[data-runner=invite]")')
  assert.deepEqual(await run('window.options'), expected(49007))
  assert.deepEqual(await run('(()=>{const a=$("[data-runner=invite]");return [a.getAttribute("href"),a.target,a.rel]})()'),
    ['/?join=49007', '_blank', 'noopener noreferrer'])
  const url = await run('location.origin + "/?join=49007"')
  assert.equal(await run('$(".rn-invitation input").value'), url)
  await click('[data-runner=copyInvite]')
  assert.equal(await run('window.copied'), url)
  await run('window.deny=true')
  await click('[data-runner=copyInvite]')
  await wait('$(".rn-invitation").innerText.includes("Ctrl+C")')
  assert.ok(await run('document.activeElement.selectionEnd === $(".rn-invitation input").value.length'))
  await run('people(0); $("[data-assign=ira] select").value="a"; people(1)')
  assert.equal(await run('$("[data-assign=ira] select").value'), 'a')
  await click('[data-assign=ira] button[type=submit]')
  await wait('$("[data-assign=ira]").innerText.includes("управляет Пилот")')
  await click('[data-assign=ira] button[type=button]')
  await wait('$("[data-assign=ira]").innerText.includes("ведёте вы")')

  for (const [w, h] of [[1024, 600], [1280, 620]]) {
    await size(w, h)
    if (!await run('$(".rn-room") !== null')) await click('[data-runner=room]')
    await run('people(0); $(".rn-room .rn-dialog-body").scrollTop=0')
    await shot('web-room-' + w)
    assert.ok(await run('$("[data-assign=lev] button").getBoundingClientRect().bottom <= $(".rn-dialog-body").getBoundingClientRect().bottom + 1'))
    await run('people(20); $(".rn-room .rn-dialog-body").scrollTop=99999')
    const bounds = await run('(()=>{const b=$(".rn-room .rn-dialog-body"), r=$(".rn-room").getBoundingClientRect(), end=$("[data-assign=lev] button").getBoundingClientRect();return [r.top,r.bottom,b.scrollTop,end.bottom,innerHeight,b.scrollWidth-b.clientWidth]})()')
    const [top, bottom, scroll, end, height, overflow] = bounds
    assert.ok(top >= 0 && bottom <= height + 1 && scroll > 0 && end <= bottom && end >= top && overflow <= 1, JSON.stringify(bounds))
    await click('.rn-dialog-title button')
    await click('.rn-side [data-tab=actions]')
    await shot('web-table-' + w)
    assert.ok(await run('[...document.querySelectorAll(".rn-tag")].every(e=>e.scrollWidth<=e.clientWidth+1)'))
    assert.ok(await run('[...document.querySelectorAll(".rn-hero,.rn-end,.rn-shortcut,.rn-action")].every(e=>{const r=e.getBoundingClientRect();return r.top>=0 && r.bottom<=innerHeight+1 && r.height>0})'))
    assert.ok(await run('$(".rn-end").getBoundingClientRect().right<=innerWidth && $(".rn-strip").scrollHeight<=$(".rn-strip").clientHeight+1'))
    assert.ok(await run('$(".rn-actions").getBoundingClientRect().bottom <= $(".rn-footer").getBoundingClientRect().top + 1'))
    await click('.rn-side [data-tab=journal]')
    assert.ok(await run('$(".rn-log").clientHeight >= $(".rn-side").clientHeight - 46 && !$(".rn-actions").getClientRects().length'))
    await click('.rn-side [data-tab=sheet]')
  }

  await run('loadPanel(null,true)')
  assert.equal(await run('!!$("[data-board]")'), false)
  await run('panelBoard("pier","Старая пристань")')
  await wait('$("[data-board=pier]") && $(\'[data-cell="64,48"].rn-mark\')')
  await click('[data-action=Шаг]')
  await click('[data-cell="66,48"]')
  await wait('document.querySelectorAll(".rn-trail").length===2')
  // Electron на дисплее с дробным DPI округляет координаты до физических пикселей.
  const before = await run('(()=>{ const c=$(".rn-scroll"); c.scrollTo(138,400); return [c.scrollLeft,c.scrollTop] })()')
  assert.ok(Math.abs(before[0]-138) < 1 && Math.abs(before[1]-400) < 1)
  await run('panelBoard("pier","Старая пристань")')
  await wait('$(".rn-picker")')
  assert.deepEqual(await run('[$(".rn-scroll").scrollLeft, $(".rn-scroll").scrollTop]'), before)
  await run('panelBoard("room","Мастерская <север>")')
  await wait('$("[data-board=room]") && $(\'[data-cell="64,48"].rn-mark\')')
  assert.equal(await run('!!$(".rn-picker,.rn-target,.rn-trail,.rn-allowed")'), false)
  assert.ok(await run('$(".rn-scroll").scrollLeft > 1500 && $(".rn-scroll").scrollTop > 1200'))
  assert.equal(await run('$("[data-board=room]").dataset.npHint'), 'Мастерская <север> · 128 × 96')
  assert.equal(await run('$(".rn-board-name").childElementCount'), 0)
  assert.equal(await run('$(".np-runner").textContent.includes("Старая пристань")'), false)
  await shot('atlas-wide')
  await size(680,600)
  await run('panelBoard("hall","Зал с очень длинным названием пристани и мастерской",9,7)')
  await wait('$(\'[data-cell="4,3"].rn-mark\')')
  assert.equal(await run('document.querySelectorAll(".rn-cell").length'), 63)
  assert.ok(await run('$("[data-board=hall]").dataset.npHint.endsWith(" · 9 × 7")'))
  assert.ok(await run('$(".rn-captionbar").scrollWidth <= $(".rn-captionbar").clientWidth + 1'))
  assert.ok(await run('$(".rn-details .rn-detail:last-child").getBoundingClientRect().bottom <= $("[data-runner=details]").getBoundingClientRect().top + 1'))
  await shot('atlas-small')
}
