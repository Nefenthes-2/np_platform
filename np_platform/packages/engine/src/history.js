import { requireThat } from './protocol.js'

// Журнал содержит уже вычисленные изменения, в том числе для формул.
// При загрузке идём от снимка к началу, а затем вперёд вместе с очередью.
// Воспроизводим только нужные флаги, без повторных бросков и событий.
export function flagHistory(build, world, journal) {
  if (!journal.length) return
  const values = new Map()
  function watch(condition) {
    if (!condition) return
    const { id, field } = condition
    if (!values.has(id)) values.set(id, new Map())
    const fields = values.get(id)
    if (!fields.has(field)) fields.set(field, world.get(id, field))
  }
  for (const portal of build.scene.portals ?? []) watch(portal.when)
  for (const mode of build.modes.values()) {
    for (const rule of mode.after) {
      watch(rule.when)
      watch(mode.exitWhen)
      watch(build.modes.get(rule.to).enterWhen)
    }
  }
  if (build.conditionalPieces) {
    for (const { scene } of build.atlas?.areas.values() ?? [build])
      for (const [id, field] of Object.entries(scene.map.presence ?? {})) watch({ id, field })
  }
  if (!values.size) return
  const valid = ok => requireThat(ok, 'STATE', 'Изменения условий расходятся со снимком')
  for (let i = journal.length - 1; i >= 0; i--) {
    const receipts = journal[i]?.receipts
    valid(Array.isArray(receipts))
    for (let j = receipts.length - 1; j >= 0; j--) {
      const changes = receipts[j]?.changes
      valid(Array.isArray(changes))
      for (let k = changes.length - 1; k >= 0; k--) {
        const change = changes[k]
        const fields = values.get(change?.id)
        if (!fields?.has(change.field)) continue
        valid(typeof change.before === 'boolean' && fields.get(change.field) === change.after)
        fields.set(change.field, change.before)
      }
    }
  }
  return {
    get: (id, field) => values.get(id)?.get(field),
    // Успешная постановка копии с условием требует её появления.
    // До штампа этого ID не существовало, в том числе при просмотре
    // снимка после удаления предмета.
    addPiece(id, field) { values.set(id, new Map([[field, true]])) },
    advance(receipt) {
      for (const { id, field, after } of receipt.changes) {
        const fields = values.get(id)
        if (fields?.has(field)) fields.set(field, after)
      }
    },
  }
}
