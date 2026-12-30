// Изолированная локальная игра. Все правки вносим через мастерскую ведущего.
import assert from 'node:assert/strict'

const workshop = '[data-quick=workshop]'
const control = key => '[data-workshop="' + key + '"]'
const ira = control('entity') + '[data-id="ira"]'
const element = selector => 'document.querySelector(' + JSON.stringify(selector) + ')'
const description = 'Связная дозора. Ждёт гонца у моста.'

export async function accessTutorial({ win, table, frames, testPath }) {
  assert.ok(process.argv.includes('--smoke-platform-access') && process.argv.includes('--smoke'))
  const { app } = await import('electron')
  assert.equal(app.getPath('userData'), testPath)
  assert.equal(win.isVisible(), false)
  const { js, until, click, invoke } = table
  const { web } = frames.get('runner')
  const status = () => invoke('status')
  const start = await status()
  assert.equal(start.connection, 'local')
  assert.equal(start.view.role, 'gm')
  assert.equal(start.view.name, 'Северный тракт')
  const initial = start.view.entities.ira
  assert.equal(initial.label, 'Ира')
  assert.equal(initial.type, 'Следопыт')
  assert.ok(!initial.description)
  assert.deepEqual(initial.position, { x: 12, y: 47 })
  assert.equal(initial.fields.силы, 6)
  assert.equal(initial.fields.запас, 6)
  const { x, y } = initial.position
  const cell = '.rn-cell[data-cell="' + x + ',' + y + '"]'
  const peek = '.rn-peek[aria-label="Ира"]:not([hidden])'
  const value = key => js(element(control(key)) + '.value')
  const scroll = key => js(element(control(key)) + '.scrollIntoView({block:"center"})')
  const press = key => click(control(key))
  const move = (x, y) => web.sendInputEvent({ type: 'mouseMove', x: Math.round(x), y: Math.round(y) })
  const leaveCard = () => move(90, 500) // Свободное место под двумя портретами.

  // Координаты нужны для стрелок. Видимость в DOM ещё не гарантирует,
  // что мишень не закрыта рамкой прокрутки или соседним окном.
  async function point(name, ...selectors) {
    const visible = await js('(' + JSON.stringify(selectors) + ').every(selector => {' +
      'const node = document.querySelector(selector), r = node.getBoundingClientRect();' +
      'return node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) })')
    assert.ok(visible, name)
    await table.point('pa94-' + name, ...selectors)
  }

  // У ведущего лист виден при любых правах, поэтому сверяем и сами настройки.
  async function access() {
    const { view, extras } = await status()
    const { card, fields, actions } = await invoke('exchange', 'workshop.access',
      { id: 'ira', stamp: extras.workshop.stamp }, view.sessionId)
    return { card: { visibility: 'public', inventoryVisibility: 'owner', ...card }, fields, actions }
  }

  async function fill(key, text) {
    await js('(() => { const input = ' + element(control(key)) + '; input.value = ' + JSON.stringify(text) +
      '; input.dispatchEvent(new Event("input",{bubbles:true})); input.dispatchEvent(new Event("change",{bubbles:true})) })()')
    assert.equal(await value(key), text, key)
  }

  async function hover(text) {
    await until(element(cell) + '?.getClientRects().length', 'Фигура Иры на карте')
    const r = await js(element(cell) + '.getBoundingClientRect().toJSON()')
    move(r.x + r.width / 2, r.y + r.height / 2)
    await until(element(peek) + ' && ' + element(cell) + '.matches(":hover")', 'Карточка Иры при наведении')
    assert.equal(await js(element(peek + ' .rn-bio') + '?.textContent'), text)
    // Keep short labels intact beside a long value, including at the default zoom.
    assert.equal(await js(`[...document.querySelectorAll('${peek} .rn-detail > span:first-child')]
      .filter(el => ['Задача', 'Сводка'].includes(el.textContent))
      .filter(el => el.getBoundingClientRect().height <= parseFloat(getComputedStyle(el).lineHeight) + 1).length`), 2)
  }

  async function open(first) {
    leaveCard()
    await until('!' + element(peek))
    await click(workshop)
    await press('objects')
    await click(ira)
    if (first) await point('select', control('objects'), ira, control('access'))
    await press('access')
    await until(element(control('visibility')) + ' && ' + element(control('preview')) + '.disabled')
  }

  async function review(before, restore) {
    await press('preview')
    await until(element('dialog.rn-workshop[data-step=review][aria-busy=false]'))
    const lines = await js('Array.from(document.querySelectorAll(".rn-ws-summary li"), row => row.textContent)')
    const changes = restore ? [
      'Карточка · Команде и владельцу → Всем', 'Инвентарь · Только ГМу → Владельцу персонажа',
      'Команда · Дозор → по правилам', 'Описание будет удалено.', 'Опыт · Владельцу персонажа → исходное правило',
      'Передать · Только ГМу → исходное правило',
    ] : [
      'Карточка · Всем → Команде и владельцу', 'Инвентарь · Владельцу персонажа → Только ГМу',
      'Команда · по правилам → Дозор', 'Описание · ' + description, 'Опыт · Всем → Владельцу персонажа',
      'Передать · Всем → Только ГМу',
    ]
    for (const line of changes) assert.ok(lines.includes(line), line)
    assert.equal(lines[0], 'ira · Ира · Следопыт')
    assert.ok(lines.includes('Поля типа «Следопыт» и наследников без собственных настроек'))
    assert.ok(lines.includes('Одноимённые действия во всей партии'))
    const preview = (await status()).view
    assert.equal(preview.sessionId, before.sessionId)
    assert.deepEqual(preview.entities, before.entities)
  }

  async function apply(before) {
    await press('apply')
    await until('!' + element('dialog.rn-workshop') + ' && (await np.status()).view.sessionId !== ' +
      JSON.stringify(before.sessionId), 'Ведущий применил правку')
    const after = (await status()).view
    assert.deepEqual(after.assignments, before.assignments)
    assert.deepEqual(after.entities.ira.fields, initial.fields)
    assert.deepEqual(after.entities.ira.position, initial.position)
    assert.equal(after.revision, before.revision)
    return after
  }

  const original = await access()
  await hover(initial.description)
  await point('open', cell, workshop)
  await open(true)
  assert.equal(await value('visibility'), 'public')
  assert.equal(await value('inventory'), 'owner')
  await fill('visibility', 'protected')
  await fill('inventory', 'private')
  await fill('team', 'Дозор')
  await point('team', control('visibility'), control('inventory'), control('team'))
  await fill('description', description)
  await fill('field', 'опыт')
  assert.equal(await value('field-visibility'), 'public')
  await fill('field-visibility', 'owner')
  await scroll('description')
  await point('note', control('description'), control('field'), control('field-visibility'))
  await fill('action', 'Отдать')
  assert.equal(await value('action-visibility'), 'public')
  await fill('action-visibility', 'private')
  await scroll('field-reset')
  await point('trade', control('action'), control('action-visibility'), control('preview'))

  await review(start.view, false)
  await point('review', control('back'), control('apply'))
  await press('back')
  assert.equal(await value('description'), description)
  await review(start.view, false)
  const changed = await apply(start.view)
  assert.equal(changed.entities.ira.description, description)
  const applied = await access()
  assert.equal(applied.fields.find(row => row.name === 'опыт').visibility, 'owner')
  assert.equal(applied.actions.find(row => row.name === 'Отдать').visibility, 'private')
  await hover(description)
  await point('result', cell, workshop)
  await open(false)
  assert.equal(await value('description'), description)
  assert.equal(await value('visibility'), 'protected')
  assert.equal(await value('team'), 'Дозор')
  assert.equal(await value('inventory'), 'private')
  await scroll('description')
  await point('reset', control('reset-card'))
  await press('reset-card')
  assert.equal(await value('visibility'), 'public')
  assert.equal(await value('inventory'), 'owner')
  assert.equal(await value('team'), '')
  assert.equal(await value('description'), '')
  await fill('field', 'опыт')
  await fill('action', 'Отдать')
  assert.equal(await value('field-visibility'), 'owner')
  assert.equal(await value('action-visibility'), 'private')
  await scroll('field-reset')
  await point('rules', control('field-reset'), control('action-reset'), control('preview'))
  await press('field-reset')
  await press('action-reset')
  assert.equal(await value('field-visibility'), 'public')
  assert.equal(await value('action-visibility'), 'public')
  await review(changed, true)
  await point('finish', control('apply'))
  const restored = await apply(changed)
  assert.deepEqual(restored.entities, start.view.entities)
  assert.deepEqual(await access(), original)
  await hover(initial.description)
  leaveCard()
}
