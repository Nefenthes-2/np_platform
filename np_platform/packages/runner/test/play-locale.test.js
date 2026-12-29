import test from 'node:test'
import assert from 'node:assert/strict'
import { readLanguage, setLanguage, t } from '../locale.js'
import play from '../locales/play.js'
import { costText, refusal } from '../ui/actions.js'
import { legendOf, tileInfo } from '../ui/camera.js'
import { contextOffers } from '../ui/context.js'
import { travelTitle } from '../ui/travel-log.js'
import { readable, targets } from '../ui/widgets.js'

function english(ctx) {
  const previous = readLanguage()
  ctx.after(() => setLanguage(previous))
  setLanguage('en')
}

test('Runner · the English catalogue includes every play phrase and preserves its parameters', ctx => {
  english(ctx)
  const fields = text => (text.match(/\{\w+\}/g) ?? []).sort()
  for (const [source, translation] of Object.entries(play)) {
    assert.equal(t(source), translation, source)
    assert.deepEqual(fields(translation), fields(source), source)
  }
})

test('Runner · translated controls keep author text, terrain, target IDs and rule errors intact', ctx => {
  english(ctx)
  const label = 'Журнал {count} $&'
  const actor = { id: 'Ира', type: 'Игрок', label, fieldInfo: { запас: { label: 'Действия' } },
    actions: [{ name: 'Выполнить', params: { цели: 'Set<Цель>' }, groupParams: ['цели'] }] }
  const first = { id: 'Лес', type: 'Цель', label }
  const view = { entities: { Ира: actor, Лес: first, Пост: { ...first, id: 'Пост' } } }
  const before = structuredClone(view)
  assert.equal(readable(view, true), 'Yes')
  assert.equal(readable(view, 'Да'), 'Да')
  assert.equal(readable(view, 'Лес'), label)
  assert.equal(costText(view, [{ id: 'Ира', field: 'запас', amount: 2 }], true), 'Travel cost · Действия 2')
  assert.deepEqual(targets(view, 'Цель').map(e => e.label), [label + ' · #1', label + ' · #2'])
  const [offer] = contextOffers(view, actor, { entity: first })
  assert.equal(offer.action.name, 'Выполнить')
  assert.deepEqual(offer.args, { цели: ['Лес'] })
  assert.deepEqual(view, before)
  const map = { tiles: [[1, 0]], fog: { rows: ['20'] },
    landscape: { rows: ['aa'], legend: { a: { kind: 'forest', label: 'Лес', badge: 'Нет' } } } }
  const legend = legendOf(map)
  assert.equal(tileInfo(map, legend, 0, 0).label, 'Лес · Нет · ×1')
  assert.equal(tileInfo(map, legend, 1, 0).label, 'Unexplored cell')
  assert.equal(refusal({ code: 'RULE', message: 'Сбросить' }), 'Сбросить')
  assert.equal(refusal({ code: 'RULE', message: 'Проверьте цель, параметры и доступные ресурсы' }, true),
    t('Пройти не удалось. Выберите ближнюю клетку или проверьте запас ресурсов.'))
})

test('Runner · 21 travel commands use different plural forms in Russian and English', ctx => {
  english(ctx)
  const view = { entities: { a: { label: 'Лес {commands}' } } }
  for (const [count, noun] of [[1, 'команда'], [2, 'команды'], [11, 'команд'], [21, 'команда'], [111, 'команд']]) {
    const group = { entries: Array(count).fill({ actor: 'a' }) }
    setLanguage('en')
    assert.equal(travelTitle(group, view), 'Travel · Лес {commands} · ' + count + (count === 1 ? ' command' : ' commands'))
    setLanguage('ru')
    assert.equal(travelTitle(group, view), 'Путь · Лес {commands} · ' + count + ' ' + noun)
  }
})
