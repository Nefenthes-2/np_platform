// Run inside --smoke with an isolated profile. Only the OS file chooser is
// replaced. The image goes through the normal importer and renderer.
import assert from 'node:assert/strict'

export async function makeFrontier({ js, click, until, invoke }, point, author) {
  if (author) {
    const button = key => '[data-maker="' + key + '"]'
    const select = key => 'document.querySelector(' + JSON.stringify(key) + ')'
    const press = key => click(button(key))
    const close = async () => {
      const dialogs = 'document.querySelectorAll("#maker dialog[open]")'
      const count = await js(dialogs + '.length')
      assert.ok(count > 0)
      await js('Array.from(' + dialogs + ').at(-1).querySelector("button[data-np-hint=Закрыть]").click()')
      await until(dialogs + '.length === ' + (count - 1))
    }
    const visible = async (label, key) => {
      const match = 'Array.from(document.querySelectorAll("#maker button")).find(b => b.textContent.trim() === ' +
          JSON.stringify(label) + ' && b.getClientRects().length)'
      await until(match, label)
      await js(match + '.dataset.smoke = ' + JSON.stringify(key))
      return '[data-smoke="' + key + '"]'
    }
    const center = selector => js(select(selector) + '.scrollIntoView({block:"center",inline:"nearest"})')
    const board = button('board-picker')
    const choose = async id => {
      await js(`(() => { const b = ${select(board)}
        b.value = ${JSON.stringify(id)}
        b.dispatchEvent(new Event('change', { bubbles: true }))
      })()`)
      await until(select(board) + '.value === ' + JSON.stringify(id) + ' && document.querySelector(".mk-chart[data-background=ready]")')
    }
    const story = '[data-story="tidegate"]', edit = '[data-operation="edit"]'
    await click(story)
    await center(story)
    await point('maker-gate', story, edit)
    await click(edit)
    await press('rules')
    await point('maker-rules', button('rules'), button('common-rules'))
    await press('common-rules')
    await point('maker-group', button('grid-rules'))
    await press('grid-rules')
    assert.equal(await js(select(button('grid-policy')) + '.value'), 'both')
    await point('maker-policy', button('grid-policy'), '#maker dialog[aria-label="Сетки карт"] button[type=submit]')
    await close()
    await close()
    await press('map')
    await until('document.querySelector(".mk-chart[data-background=ready]")')
    assert.equal(await js(select(board) + '.value'), '')
    const grid = await visible('Сетка', 'river-grid')
    await point('maker-river', button('map'), board, grid)
    await choose('court')
    await until('document.querySelector("[data-maker=map-viewport][data-grid=hex]")')
    const court = await visible('Сетка', 'court-grid')
    await point('maker-court', board, court)
    await click(court)
    const file = await visible('Выбрать файл', 'background')
    const image = button('map-background')
    assert.equal(await js(select(button('map-grid')) + '.value'), 'hex')
    assert.equal(await js(select(image) + '.value'), 'courtArt')
    await point('maker-art', button('map-grid'), image, file)
    await click(file)
    await until(select(image) + '.value === "image1" && document.querySelector(".mk-backdrop img")?.naturalWidth === 4096', 'Подложка 4K')
    assert.equal(await js('document.querySelector(".mk-backdrop img").naturalHeight'), 2365)
    await until('document.querySelector("[data-maker=grid-fit][data-ready=true]")')
    await click('[data-fit="cancel"]')
    await until('!document.querySelector("[data-maker=grid-fit]")')
    await close()
    assert.equal(await js('document.querySelector("#draft-dot").hidden'), true)
    await press('campaign')
    const modes = '[data-campaign="modes"]', travel = '[data-mode="Travel"] .mk-item'
    await click(modes)
    await point('maker-travel', button('campaign'), modes, travel)
    await click(travel)
    const events = await visible('События', 'events')
    await point('maker-step', events)
    await click(events)
    const policy = '[data-event="stepEnd"]', field = 'input[list="mk-step-end-events"]'
    await until(select(field) + '?.getClientRects().length')
    await center(field)
    assert.equal(await js(select(field) + '.value'), 'передышка')
    assert.equal(await js(select(policy) + '.value'), 'custom')
    await point('maker-recharge', policy, field, '#maker dialog[open] button[type=submit]')
    await close()
    await point('maker-test', button('preview'))
    await press('preview')
    await until('document.querySelector(".mk-quick-test[open]")')
    await click('[data-quick="close"]')
    await press('export')
    await until('document.querySelector("#maker").textContent.includes(".npprj")')
    return
  }
  if (!(await invoke('status')).view) {
    await click('[data-story=tidegate]')
    await click('[data-operation=play]')
  }
  const art = 'document.querySelector("#runner .rn-map-background")?.naturalWidth'
  await until(art + ' === 1672', 'Квадраты и подложка реки')
  const move = await invoke('dispatch', { kind:'route', actor:'ira', action:'Идти', args:{ x:20, y:8 } })
  assert.ok(move.ok, move.message)
  const enter = await invoke('dispatch', { kind:'action', actor:'ira', action:'Войти', args:{} })
  assert.ok(enter.ok, enter.message)
  await until(art + ' === 4096', 'Гексы и подложка двора')
  const status = await invoke('status')
  assert.equal(status.view.mode.id, 'Fight')
  assert.equal(status.view.map.grid, 'hex')
  assert.equal(status.view.entities.ira.fields.силы, 4)
  assert.equal(status.portraits.riverArt, undefined)
  assert.ok(status.portraits.courtArt.startsWith('data:image/jpeg;base64,'))
  console.log('NP smoke · OK · Maker mixed grid, 4K import and cancellation, stepEnd, Runner river → court')
}
