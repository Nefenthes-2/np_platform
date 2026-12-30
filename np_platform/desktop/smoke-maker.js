import assert from 'node:assert/strict'

export async function runMaker(test, win) {
  win.setContentSize(1024, 680)
  await displaySettings(test)
  await lesson(test)
  win.setContentSize(1440, 900)
  await test.click('[data-story="lighthouse"]')
  await editor(test)
}

async function displaySettings({ click, js, until }) {
  const button = '.np-maker-settings [data-pref-action=apply]'
  await click('[data-quick=settings]')
  for (const [field, value] of [['theme', 'daylight'], ['shape', 'hex'], ['language', 'en']]) {
    await js(`(() => {
      const field = document.querySelector('.np-maker-settings [data-pref=${field}]')
      field.value = '${value}'
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)
  }
  await until('document.documentElement.dataset.npTheme === "daylight" && document.documentElement.dataset.npShape === "hex"')
  await click(button)
  await until('document.documentElement.lang === "en" && !document.querySelector(".np-maker-settings")')
  assert.match(await js('document.querySelector("[data-tab=maker]").textContent'), /Resume project/)
  await click('[data-quick=settings]')
  await click('.np-maker-settings [data-pref-action=reset]')
  await click(button)
  await until('document.documentElement.lang === "ru" && !document.querySelector(".np-maker-settings")')
  assert.equal(await js('document.documentElement.dataset.npTheme'), 'emerald')
  assert.equal(await js('document.documentElement.dataset.npShape'), 'square')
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
  const { js, click, invoke, until, shot } = test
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
  // The actual close event must leave the unsaved project intact.
  test.tryClosing()
  await until('document.querySelector("#replace[open]")')
  test.tryClosing()
  await js('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{bubbles:true,ctrlKey:true,key:"s",code:"KeyS"}))')
  await test.answer('Выйти из приложения?', 'cancel', 'question-exit')
  assert.equal(await js('document.querySelector("#draft-dot").hidden'), false)
  await click('[data-tab="library"]')
  await click('[data-operation="blank"]')
  await test.answer('Открыть другой проект?', 'cancel', 'question-project')
  await until('!document.querySelector("[data-operation=blank]").hasAttribute("aria-busy")')
  assert.equal(await js('document.querySelector("#draft-dot").hidden'), false)
  await click('[data-tab="maker"]')
  await click('#maker [data-action="Шаг"] .mk-item')
  await click('#maker [data-maker="try-action"]')
  await click('#maker .mk-trial button[type="submit"]')
  await until('document.querySelector("#maker .mk-trial-output :is(.mk-ok,.mk-alert)")', 'Проба при живом столе')
  await click('#maker .mk-trial .mk-modal-foot button[type="button"]')
  await click('#maker dialog[open] .mk-form > .mk-heading .mk-mini')

  await click('[data-maker="preview"]')
  await until('document.querySelector(".mk-quick-test[open] [data-quick=run]")')
  await js("(() => {const a=document.querySelector('[data-quick=action]'); a.value='Шаг'; a.dispatchEvent(new Event('change'))})()")
  await click('.mk-quick-test [data-cell="1,1"]')
  await click('[data-quick="run"]')
  await until('document.querySelector("[data-quick=result]").textContent.includes("Шаг")')
  assert.equal(await js('document.querySelector("[data-quick=result]").dataset.state'), 'ok')
  await shot('maker-f5')
  await click('[data-quick="close"]')
  await until('!document.querySelector(".mk-quick-test")')
  assert.equal(await js('document.querySelector("#draft-dot").hidden'), false)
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
  console.log('NP smoke · OK · Maker F5, exit, draft and file confirmations')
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

async function testAndExport({ click, until, shot }) {
  await until('document.querySelector(".mk-quick-test[open]")')
  await shot('maker-trial')
  await click('[data-quick=close]')
  await click('[data-maker=export]')
  await until('document.querySelector("#maker").textContent.includes(".npprj")')
}

export async function makeMapBadge(test, point) {
  const { click, js, until, invoke } = test
  const story = '[data-story="expedition"]'
  const edit = '[data-operation="edit"]'
  const map = '[data-maker="map"]', land = '[data-tool="land"]'
  const road = '.mk-palette button[aria-label*="Тракт"]'
  const pencil = '#maker button[data-np-hint="Изменить покрытие"]'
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
  await testAndExport(test)
}

// Build the Maker half of the tutorial in an unmodified local copy. The
// independently launched Runner checks the exported project, not the trial.
export async function studioMaker({ click, until, js }, point) {
  await click('[data-story="lighthouse"]')
  await point('studio-copy', '[data-story="lighthouse"]', '[data-operation="edit"]')
  await click('[data-operation="edit"]')
  await until('document.querySelectorAll("#maker [data-cell]").length === 15')
  await point('studio-test', '[data-maker="preview"]')
  await js('document.body.dispatchEvent(new KeyboardEvent("keydown", {key:"F5", code:"F5", bubbles:true, cancelable:true}))')
  await until('document.querySelector(".mk-quick-test[open] [data-quick=run]")')
  await js("(() => {const a=document.querySelector('[data-quick=action]'); a.value='Шаг'; a.dispatchEvent(new Event('change'))})()")
  await click('.mk-quick-test [data-cell="1,1"]')
  await point('studio-move', '[data-quick=action]', '.mk-quick-test [data-cell="1,1"]', '[data-quick=run]')
  await click('[data-quick=run]')
  await until('document.querySelector("[data-quick=result]").dataset.state === "ok"')
  assert.match(await js('document.querySelector("[data-quick=result]").textContent'), /4\s+→\s+2/)
  await point('studio-result', '[data-quick=result]', '[data-quick=close]')
  await click('[data-quick=close]')
  await until('!document.querySelector(".mk-quick-test")')
  assert.equal(await js('document.querySelector("#draft-dot").hidden'), true)
  await point('studio-export', '[data-maker=export]')
  await click('[data-maker=export]')
  await until('document.querySelector("#maker").innerText.includes(".npprj")')
}

export async function makeTeams(test, point) {
  const { click, js, until, invoke } = test
  const story = '[data-story="relay"]'
  const campaign = '[data-maker="campaign"]'
  const modes = '[data-campaign="modes"]'
  const edit = '[data-mode="Fight"] .mk-item'
  const members = '.mk-mode-form .mk-modal-foot button[data-np-hint*="Состав"]'
  const open = '[data-maker="teams"]'
  const earlier = '[data-team="1"] button[data-np-hint="Команда выше"]'
  const shift = '[data-team-member="boris"] button[data-np-hint="Участник выше"]'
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
  await testAndExport(test)
}
