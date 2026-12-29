import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { componentCommands } from '../../desktop/components.js'
import { example, emptyProject } from '../../desktop/examples.js'
import { inspect, parse } from '../../desktop/inspect.js'
import { inspectPacks } from '../../desktop/pack-inspector.js'
import { tryAction } from '../../desktop/try-action.js'
import { formatLambda } from '../../script.js'
import { decodeProject } from '../../packages/project/index.js'
import { readGuide } from './legacy.mjs'

// This small project is the state reached at the end of the first workshop.
// The more advanced example below is read from the original lesson download.
function counter() {
  const draft = emptyProject('observatory-counter')
  draft.rules.types.Купол = {
    fields: { кадры: { type: 'Number', default: 0 }, сигнал: { type: 'Number', calc: 'self.кадры * 2' } },
    actions: { Снимок: { do: ['self.кадры += 1'] } },
  }
  draft.campaign.entities.dome = { type: 'Купол' }
  draft.campaign.ui.entities.dome = { label: 'Купол' }
  draft.campaign.scene.participants = ['dome']
  return draft
}

export async function collectMaker({ page, picture, portrait, origin, workshop }) {
  const { files } = await readGuide(workshop)
  const original = decodeProject(files.get('observatory').bytes)
  let project = original
  const api = componentCommands('maker', {
    inspect, parse, format: formatLambda, inspectPacks, tryAction,
    blank: () => emptyProject('observatory-counter'),
    open: () => project,
    example: async key => key === 'guard'
      ? JSON.parse(await readFile(new URL('../../examples/guard.json', import.meta.url), 'utf8'))
      : example(key, portrait, new URL('../../web/portraits/', import.meta.url)),
  })
  let state
  await page.exposeFunction('callMaker', async (method, ...args) => {
    const result = await api.get(method)(...args)
    if (method === 'preview') state = result
    if (method === 'probe' && result?.ok) state = result.view
    return result
  })
  await page.addInitScript(() => {
    window.np = { modified() {}, onQuestion() {} }
    for (const key of ['inspect', 'parse', 'format', 'inspectPacks', 'tryAction', 'blank', 'open', 'example', 'preview', 'probe'])
      window.np[key] = (...args) => window.callMaker(key, ...args)
  })
  const at = selector => page.locator(selector).first()
  const wait = selector => at(selector).waitFor()
  const click = selector => at(selector).click()
  const open = '[data-operation="open"]', edit = '[data-operation="edit"]'
  const preview = '[data-maker="preview"]', action = '[data-quick="action"]', run = '[data-quick="run"]'
  const close = '[data-quick="close"]', result = '[data-quick="result"]', sheet = '.mk-quick-sheet summary'
  const projects = async () => {
    await page.goto(origin + '/desktop/maker.html')
    await wait('body[data-ready="true"]')
  }
  const cover = 'В NP Maker выберите пример в разделе «Проекты».'
  const trial = '«Проба» открывается в NP Maker на копии черновика. Для выхода нажмите «В черновик».'
  await projects()
  await picture('lesson/badge/1', '«Учебный проект» открывает копию «Знака стража».', '[data-operation="lesson"]')
  await click('[data-operation="lesson"]')
  await wait(preview)
  await projects()
  await picture('lesson/observatory-counter/1', 'Для опыта нужен проект без карты и готовых правил.', '[data-operation="blank"]')
  await click('[data-operation="blank"]')
  await wait(preview)
  for (const [key, steps] of [
    ['crossing', ['tpl-author', 'lesson/signal-rule/1', 'lesson/sound-every/1']],
    ['expedition', ['maker-north']], ['tidegate', ['maker-gate']], ['relay', ['maker-shelf']],
    ['outpost', ['lesson/volley/1']], ['barfight', ['lesson/priority/1']], ['travel-five', ['travel/modes']],
  ]) {
    await projects()
    const story = '[data-story="' + key + '"]'
    await click(story)
    await wait(story + '[aria-pressed=true]')
    for (const id of steps) await picture(id, cover, story, edit)
    await click(edit)
    await wait(preview)
  }

  async function perform(name) {
    const prior = state.revision
    await at(action).selectOption(name)
    await click(run)
    await wait('.mk-quick-test:not([aria-busy]) [data-quick="result"][data-state="ok"]')
    assert.equal(state.revision, prior + 1, name)
  }
  await projects()
  project = counter()
  await click(open)
  await wait(preview)
  const probe = (n, ...selectors) => picture('lesson/observatory-button/' + n, trial, ...selectors)
  await probe(8, '[data-maker="inspect"]', preview)
  await click(preview)
  await probe(9, action)
  await at(action).selectOption('Снимок')
  await probe(10, run)
  await perform('Снимок')
  assert.equal(state.entities.dome.fields.сигнал, 2)
  await probe(11, run, result, close)
  await perform('Снимок')
  assert.equal(state.entities.dome.fields.сигнал, 4)
  await click(close)
  assert.equal(inspect(project).entities.dome.fields.кадры, 0)

  const variant = (n, ...selectors) => picture('lesson/observatory-variant/' + n, trial, ...selectors)
  await projects()
  await picture('lesson/observatory-variant/1', 'Откройте скачанный проект в NP Maker.', open)
  project = structuredClone(original)
  project.rules.types.Купол.fields.порог.default = 4
  await click(open)
  await wait(preview)
  await variant(13, preview)
  await click(preview)
  await variant(14, sheet)
  await click(sheet)
  assert.equal(state.entities.mira.fields.порог, 4)
  await at(action).selectOption('Настроить')
  await variant(15, action, run)
  await perform('Настроить')
  await perform('Снимок')
  await perform('Снимок')
  assert.equal(state.entities.mira.fields.этап, 'Передача')
  await at(action).selectOption('Передать')
  await variant(16, action, run)
  await perform('Передать')
  assert.equal(state.entities.mira.fields.пульт, 'Ян')
  const yan = '[data-quick-actor="yan"]'
  await variant(17, yan)
  await click(yan)
  await at(action).selectOption('Отправить')
  await variant(18, action, run)
  await perform('Отправить')
  const { этап, заряд, кадры, сигнал } = state.entities.yan.fields
  assert.deepEqual([этап, заряд, кадры, сигнал], ['Открытие', 1, 2, 4])
  await click(sheet)
  await variant(19, sheet, close)
  await click(close)
  assert.equal(original.rules.types.Купол.fields.порог.default, 6)
}
