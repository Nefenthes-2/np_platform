import { readFileSync } from 'node:fs'

// Сохранены правила демонстрации для восьми направлений. На гексах
// хост отсекает две лишние цели, даже если when автора их разрешает.
export function plaza() {
  const source = JSON.parse(readFileSync(new URL('../../../examples/travel-five.json', import.meta.url)))
  source.rules.grid = 'hex'
  return source
}

export const walk = (x, y, actor = 'p1') => ({ kind: 'action', actor, action: 'Walk', args: { x, y } })
export const route = (x, y, actor) => ({ ...walk(x, y, actor), kind: 'route' })
export const cells = (actor = 'p1') => ({ kind: 'cells', actor, action: 'Walk' })
export const assign = (actor = 'p1', player = 'a') => ({ kind: 'assign', actor, player })

// В «Пяти путниках» открытое значение после шага уже восстановлено.
// В закрытом журнале отдельно проверяем расход на каждой клетке.
export function paidEnergy(saved, actor) {
  return saved.journal
    .filter(({ command }) => command.action === 'Walk' && command.actor === actor)
    .flatMap(entry => entry.receipts.flatMap(receipt => receipt.changes))
    .filter(change => change.id === actor && change.field === 'energy' && change.before > change.after)
    .map(change => change.before - change.after)
}
