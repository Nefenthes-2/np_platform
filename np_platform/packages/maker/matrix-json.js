// Format JSON at the boundary of the source editor, never on a keystroke.
// Inspect values, not the serialized text: a string can itself look like a row.
function numericMatrix(value) {
  const width = value[0]?.length
  return width > 0 && value.every(row => Array.isArray(row) && row.length === width &&
    row.every(Number.isFinite))
}

function literal(value) {
  return Object.is(value, -0) ? '-0' : JSON.stringify(value)
}

export function formatSource(value) {
  function print(item, indent) {
    if (item === null || typeof item !== 'object') return literal(item)
    const inner = indent + '  '
    const array = Array.isArray(item)
    const lines = []
    if (array && numericMatrix(item)) {
      for (const row of item) lines.push('[' + row.map(literal).join(', ') + ']')
    } else if (array) {
      for (const part of item) lines.push(print(part, inner) ?? 'null')
    } else {
      for (const [key, part] of Object.entries(item)) {
        const rendered = print(part, inner)
        if (rendered !== undefined) lines.push(JSON.stringify(key) + ': ' + rendered)
      }
    }
    const body = lines.length ? '\n' + inner + lines.join(',\n' + inner) + '\n' + indent : ''
    return array ? '[' + body + ']' : '{' + body + '}'
  }
  return print(value, '')
}
