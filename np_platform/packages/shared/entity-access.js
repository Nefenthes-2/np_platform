// Filling a blank must not silently publish either side's protected data.
// Role and inventory are independent, with owner-only inventory by default.
const levels = ['public', 'protected', 'owner', 'private']
const level = (value, fallback) => value === 'gm' ? 'private' : value ?? fallback

export function fillCard(previous, sample) {
  const ui = { ...sample }
  if (!previous) return ui
  const conflict = previous.team && sample?.team && previous.team !== sample.team
  if (previous.team !== undefined) ui.team = previous.team
  if (previous.description !== undefined) ui.description = previous.description
  for (const [k, fallback] of [['visibility','public'], ['inventoryVisibility','owner']]) {
    const before = level(previous[k], fallback), after = level(sample?.[k], fallback)
    if (conflict && (before === 'protected' || after === 'protected')) ui[k] = 'private'
    else if (levels.indexOf(before) > levels.indexOf(after)) ui[k] = before
  }
  return ui
}
