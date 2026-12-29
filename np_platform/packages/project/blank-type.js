function neutral(type) {
  if (!type || typeof type !== 'object' || Array.isArray(type)) return false
  const keys = Object.keys(type)
  if (!keys.length) return true
  if (keys.length !== 1 || keys[0] !== 'fields') return false
  const { fields } = type
  return !!fields && typeof fields === 'object' && !Array.isArray(fields) && !Object.keys(fields).length
}

// Shared by Maker and Project. Never reuse an author's type with behaviour,
// inheritance or a nonempty field list as the neutral placeholder.
export function blankTypeName(rules = {}) {
  const types = rules.types ?? {}
  const reserved = [rules.structs, rules.enums, rules.functions].filter(Boolean)
  for (let i = 0; ; i++) {
    const name = i ? 'NPBlank_' + i : 'NPBlank'
    if (reserved.some(group => Object.hasOwn(group, name))) continue
    if (!Object.hasOwn(types, name) || neutral(types[name])) return name
  }
}
