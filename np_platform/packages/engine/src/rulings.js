import { counter, record, requireThat, token } from './protocol.js'
import { attachModifiers } from './modifiers.js'

// A ruling belongs to the table. Its free text never becomes NP Script.
// Rebuilding this list from history must not execute a second adjustment.
export function recordRuling(state, { actor, slot, card, change }) {
  const list = state.rulings ?? []
  const index = list.findIndex(entry => entry.actor === actor && entry.slot === slot)
  requireThat(counter(slot) && slot < 32, 'RULING', 'На одном листе доступно 32 записи')
  if (card === null) {
    requireThat(index !== -1 && change === undefined, 'RULING', 'Запись уже удалена')
    const next = list.filter((_, n) => n !== index)
    if (next.length) state.rulings = next
    else delete state.rulings
    return
  }
  requireThat(record(card) && Object.keys(card).length === 5 &&
    ['item', 'effect', 'note'].includes(card.kind) &&
    ['gm', 'owner', 'public'].includes(card.visibility) &&
    typeof card.title === 'string' && card.title.trim() && card.title === card.title.trim() &&
    card.title.length <= 64 && !/[\u0000-\u001f]/.test(card.title) &&
    typeof card.text === 'string' && card.text.length <= 480 && !card.text.includes('\0') &&
    Number.isSafeInteger(card.quantity) && card.quantity >= 1 && card.quantity <= 99999 &&
    (card.kind === 'item' || card.quantity === 1), 'RULING', 'Проверьте название, текст, количество и видимость записи')
  if (change !== undefined)
    requireThat(index === -1 && record(change) && Object.keys(change).length === 2 &&
      token(change.field) && Number.isFinite(change.by) && change.by !== 0,
    'RULING', 'Разовая поправка доступна только при добавлении записи')
  requireThat(index >= 0 || list.length < 256, 'RULING', 'В партии уже есть 256 записей. Уберите старые.')
  const next = list.slice()
  next[index < 0 ? next.length : index] = { actor, slot, card: { ...card } }
  state.rulings = next
}

export function adjustment(world, build, schema, { actor, change }) {
  if (!change) return []
  const { field, by } = change
  const fields = schema.types[build.script.entities[actor].type].fields
  const def = Object.hasOwn(fields, field) && fields[field]
  const map = build.scene.map
  requireThat(def?.writable && !def.constant && ['Number', 'Number?'].includes(def.type) &&
    !(map?.pieces.includes(actor) && (field === map.x || field === map.y)),
  'RULING', 'Выберите изменяемое число. Для координат используйте расстановку.')
  const before = world.get(actor, field)
  const value = before + by
  requireThat(Number.isFinite(before) && Number.isFinite(value) && value !== before,
    'RULING', 'Проверьте текущее значение и размер поправки')
  const receipt = world.set(actor, field, value)
  requireThat(world.get(actor, field) === value, 'RULING', 'Правила меняют итог поправки. Проверьте пределы поля.')
  return [receipt]
}

export function verifyAdjustment(entry) {
  const { receipts, command: { actor, change } } = entry
  if (change === undefined) return receipts.length === 0
  if (receipts.length !== 1 || !Array.isArray(receipts[0]?.changes)) return false
  const changes = receipts[0].changes.filter(c => c.id === actor && c.field === change.field)
  return changes.length > 0 && Number.isFinite(changes[0].before) &&
    changes[0].before + change.by === changes.at(-1).after
}

export function attachRulings(entities, state, gm, build, user) {
  attachModifiers(build, state, entities, user)
  for (const { actor, slot, card } of state.rulings ?? []) {
    if (!Object.hasOwn(entities, actor)) continue
    const entity = entities[actor]
    if (!gm && card.visibility !== 'public' && !(card.visibility === 'owner' && entity.assigned)) continue
    if (state.mentions?.(card.title) || state.mentions?.(card.text)) continue
    const cards = entity.rulings ??= []
    cards.push(gm ? { ...card, slot } : { ...card })
  }
}
