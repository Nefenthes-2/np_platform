// Presentation is derived from the already filtered view. No world reference
// here: a panel must never turn a private field into a text or target channel.
function panelsFor(table, entity) {
  for (const type of [entity.type, ...(entity.ancestors ?? [])])
    if (Object.hasOwn(table, type)) return table[type]
  return []
}

function matches(hero, rule) {
  return rule.when === undefined ||
    (Object.hasOwn(hero.fields, rule.when) && hero.fields[rule.when] === true)
}

function renderPanel(def, hero, entities, offered, mentions) {
  const rows = []
  for (const row of def.rows) {
    if (!matches(hero, row) || mentions?.(row.title) || mentions?.(row.text)) continue
    const list = row.each === undefined ? [hero.id] : hero.fields[row.each]
    if (!Array.isArray(list)) continue
    const actions = (row.actions ?? []).filter(name => offered.has(name))
    for (const id of list) {
      if (typeof id !== 'string' || !Object.hasOwn(entities, id)) continue
      const target = entities[id]
      const fields = (row.fields ?? []).filter(k => Object.hasOwn(target.fields, k))
      if (!fields.length && !actions.length && !row.title && !row.text && !row.each) continue
      const entry = { fields, actions }
      if (row.each !== undefined) entry.item = id
      if (row.title) entry.title = row.title
      if (row.text) entry.text = row.text
      rows.push(entry)
    }
  }
  return { id: def.id, label: def.label, rows }
}

export function attachPanels(ui, entities, mentions) {
  if (!ui) return
  for (const hero of Object.values(entities)) {
    const types = [hero.type, ...(hero.ancestors ?? [])]
    for (const [name, field] of Object.entries(hero.fieldInfo)) {
      for (const key of ['compact','signed']) for (const type of types) {
        const value = ui.fields?.[type]?.[name]?.[key]
        if (typeof value === 'boolean') {
          field[key] = value
          break
        }
      }
    }
    const { icon, greeting } = ui.entities?.[hero.id] ?? {}
    if (greeting && typeof hero.fields[greeting.field] === 'string' && hero.fields[greeting.field].trim())
      hero.greeting = { field: greeting.field, range: greeting.range ?? 2 }
    if (icon) hero.icon = icon
    const offered = new Set()
    for (const action of hero.actions) {
      const flags = ui.actions?.[action.name]
      if (flags?.panelOnly) action.panelOnly = true
      if (flags?.icon) action.icon = flags.icon
      if (action.input?.kind === 'cell' && !action.input.movement && flags?.input?.area)
        action.input.area = flags.input.area
      if (typeof flags?.hint === 'string' && !mentions?.(flags.hint)) action.hint = flags.hint
      offered.add(action.name)
    }
    if (!ui.panels || !(hero.assigned || hero.controlled)) continue
    const panels = panelsFor(ui.panels, hero)
      .filter(panel => matches(hero, panel) && !mentions?.(panel.label))
      .map(panel => renderPanel(panel, hero, entities, offered, mentions))
      .filter(panel => panel.rows.length)
    if (panels.length) hero.panels = panels
  }
}
