// Shared by Maker and the GM's table. No project, game state or DOM is
// retained here. The parent owns assets and decides when to commit a copy.
// The exported defaults also supply new row names and Maker's captions.
// Only the editor requests a separate, localized set of choices.
export function generatorChoices(t = source => source) {
  const groups = {
    palette: { label: t('Рельеф'), add: t('Добавить покрытие'), limit: 16 },
    backgrounds: { label: t('Фоны'), add: t('Добавить фон'), limit: 8 },
    sites: { label: t('Точки'), add: t('Добавить точку'), limit: 16, count: 'siteCount', max: 9 },
    entities: { label: t('Объекты'), add: t('Добавить объект'), limit: 16, count: 'entityCount', max: 24 },
  }
  const layouts = [
    ['river', t('Река и переправы')], ['rooms', t('Комнаты и проходы')],
    ['tunnels', t('Тоннели и пещеры')], ['open', t('Открытая площадка')],
  ]
  const surfaces = [
    ['grass', t('Трава'), '#617a48'], ['forest', t('Лес'), '#285842'],
    ['rock', t('Скалы'), '#707677'], ['water', t('Вода'), '#28678b'],
    ['road', t('Дорога'), '#b08a55'], ['sand', t('Песок'), '#d2b479'],
    ['marsh', t('Болото'), '#536c55'], ['snow', t('Снег'), '#c4d6dc'],
    ['floor', t('Пол'), '#877053'], ['wall', t('Стена'), '#393e44'],
    ['bridge', t('Мост'), '#9d6243'], ['ruins', t('Руины'), '#837b68'],
  ]
  const interactions = [
    ['inspect', t('Изучить')], ['take', t('Подобрать')], ['talk', t('Поговорить')], ['toggle', t('Переключить')],
  ]
  const zones = [
    ['any', t('Вся карта')], ['start', t('Ближе к старту')], ['far', t('Дальше от старта')],
    ['center', t('Ближе к центру')], ['edge', t('По краям')],
  ]
  return { groups, layouts, surfaces, interactions, zones }
}

export const { groups, layouts, surfaces, interactions, zones } = generatorChoices()

export function effectiveGrid(template, context) {
  if (template.grid !== 'auto') return template.grid
  if (context.policy === 'hex' || context.policy === 'square') return context.policy
  return context.grid === 'hex' ? 'hex' : 'square'
}

// Leave room for the suffix even at the UTF-16 limit. Never split a surrogate.
export function freeName(base, taken) {
  const name = base.trim() || 'Вылазка'
  const used = new Set(taken.map(value => String(value).trim().toLowerCase()))
  for (let i = 1; ; i++) {
    const suffix = i === 1 ? '' : ' ' + i
    const stem = name.slice(0, 80 - suffix.length).replace(/[\uD800-\uDBFF]$/, '').trimEnd()
    if (!used.has((stem + suffix).toLowerCase())) return stem + suffix
  }
}

export function quota(template, key) {
  const active = template[key].filter(row => row.weight > 0)
  if (key === 'sites') return { min: 0, max: Math.min(groups.sites.max, active.length) }
  const total = field => active.reduce((sum, row) => sum + (row[field] || 0), 0)
  return { min: total('min'), max: Math.min(groups.entities.max, total('max')) }
}

export function createRow(template, key, assets) {
  const labels = template[key].map(row => row.label)
  if (key === 'backgrounds') {
    const ids = Object.keys(assets)
    return { asset: ids.find(id => !template.backgrounds.some(b => b.asset === id)) || ids[0] || '', weight: 50 }
  }
  if (key === 'palette') {
    const [kind, label, color] = surfaces.find(([k]) => !template.palette.some(row => row.kind === k)) || surfaces[0]
    return { label: freeName(label, labels), kind, color, cost: kind === 'wall' ? 0 : 1, weight: 50 }
  }
  if (key === 'sites') return { label: freeName('Новая точка', labels), weight: 50 }
  return { label: freeName('Новый объект', labels), min: 0, max: 1, interaction: 'inspect', weight: 50 }
}

// A first entry should appear in the preview. From then on preserve the
// chosen total, unless a deliberate list change makes it impossible.
export function changeRows(template, key, index, action, assets) {
  const rows = template[key]
  const { count, limit } = groups[key]
  if (action === 'up' || action === 'down') {
    const target = index + (action === 'up' ? -1 : 1)
    if (!rows[target] || !rows[index]) return index
    rows.splice(target, 0, ...rows.splice(index, 1))
    return target
  }
  if (action === 'remove') {
    rows.splice(index, 1)
    index = Math.max(0, Math.min(index, rows.length - 1))
  } else {
    if (rows.length >= limit) return index
    const row = action === 'copy' ? structuredClone(rows[index]) : createRow(template, key, assets)
    if (action === 'copy' && row.label) row.label = freeName(row.label, rows.map(item => item.label))
    index = action === 'copy' ? index + 1 : rows.length
    rows.splice(index, 0, row)
  }
  if (count) {
    const { min, max } = quota(template, key)
    if (min <= max) {
      const first = action === 'add' && rows.length === 1
      template[count] = Math.max(min, Math.min(max, first ? 1 : template[count]))
    }
  }
  return index
}

export function generatorAssets(template) {
  const ids = new Set()
  for (const [group, key] of [['backgrounds', 'asset'], ['entities', 'portrait']]) {
    if (Array.isArray(template?.[group]))
      for (const row of template[group]) if (row?.[key]) ids.add(row[key])
  }
  return ids
}

export function sectorLine(start, end) {
  const x = start % 5, y = Math.floor(start / 5)
  const dx = end % 5 - x, dy = Math.floor(end / 5) - y
  const n = Math.max(Math.abs(dx), Math.abs(dy), 1)
  return Array.from({ length: n }, (_, i) =>
    Math.round(y + dy * (i + 1) / n) * 5 + Math.round(x + dx * (i + 1) / n))
}

// A drag, a continuous slider adjustment or typing into one input is one
// edit. Snapshots contain just a small JSON template, never base64 images.
export class GeneratorDraft {
  constructor(template) {
    this.original = structuredClone(template)
    this.value = structuredClone(template)
    this.past = []
    this.future = []
  }

  edit(at, apply, token) {
    const before = structuredClone(this.value)
    apply(this.value)
    if (JSON.stringify(before) === JSON.stringify(this.value)) return false
    if (!token || token !== this.token) {
      this.past.push({ value: before, at })
      if (this.past.length > 100) this.past.shift()
    }
    this.token = token
    this.future.length = 0
    return true
  }

  travel(at, redo = false) {
    const from = redo ? this.future : this.past
    if (!from.length) return
    const entry = from.pop()
    const to = redo ? this.past : this.future
    to.push({ value: this.value, at })
    this.value = entry.value
    this.token = null
    return entry.at
  }

  reset(at) {
    return this.edit(at, () => { this.value = structuredClone(this.original) })
  }
}
