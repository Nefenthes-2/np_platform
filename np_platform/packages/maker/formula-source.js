import { check, own, record, same } from './model.js'

export async function readFormula(api, category, value) {
  check(category === 'expression' || category === 'predicate', 'Выберите формулу или условие.')
  if (value === undefined || typeof value === 'string' && !value.trim()) return undefined
  const parsed = await api.parse(category, value)
  check(parsed?.category === category && own(parsed, 'tree'), 'NP Script не вернул дерево выражения.')
  return parsed.tree
}

// Keep the author's surrounding text, including spacing, quote style, method
// notation and brackets. These ranges are a formatting aid only. The bridge
// parses the result again and must recover the exact tree before it can be used.
function ranges(text) {
  const tokens = [], stack = [tokens]
  const words = /'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[\p{L}_][\p{L}\p{N}_]*|&&|\|\||=>|==|!=|>=|<=|\S/gu
  for (const match of text.matchAll(words)) {
    const sign = match[0]
    const token = { sign, start: match.index, end: match.index + sign.length }
    if (sign === ')' || sign === ']') {
      stack.pop()
      stack.at(-1).at(-1).end = token.end
    } else {
      stack.at(-1).push(token)
      if (sign === '(' || sign === '[') {
        token.inside = []
        stack.push(token.inside)
      }
    }
  }
  return tokens
}

function argumentsOf(tokens, key, count) {
  while (tokens.length === 1 && tokens[0].sign === '(') tokens = tokens[0].inside
  if (key === 'lambda' && count === 2 && tokens[1]?.sign === '=>')
    return [tokens.slice(0, 1), tokens.slice(2)]
  const last = tokens.at(-1)
  if (key === 'get' && count === 2) {
    if (tokens.length > 1 && last.sign === '[') return [tokens.slice(0, -1), last.inside]
    if (tokens.length > 2 && tokens.at(-2).sign === '.') return [tokens.slice(0, -2), tokens.slice(-1)]
  }
  if (last?.sign === '(' && tokens.at(-2)?.sign === key) {
    const parts = tokens.length > 2 && tokens.at(-3).sign === '.' ? [tokens.slice(0, -3)] : []
    let start = 0
    last.inside.forEach(({ sign }, i) => {
      if (sign === ',') { parts.push(last.inside.slice(start, i)); start = i + 1 }
    })
    if (start < last.inside.length) parts.push(last.inside.slice(start))
    if (parts.length === count) return parts
  }
  if (key === 'if' && count === 3) {
    const q = tokens.findIndex(t => t.sign === '?')
    let depth = 1
    for (let i = q + 1; q >= 0 && i < tokens.length; i++) {
      if (tokens[i].sign === '?') depth++
      if (tokens[i].sign === ':' && --depth === 0)
        return [tokens.slice(0, q), tokens.slice(q + 1, i), tokens.slice(i + 1)]
    }
  }
  if (count === 1 && (key === 'not' || key === '-')) return [tokens.slice(1)]
  if (count !== 2) return
  const symbol = key === 'and' ? '&&' : key === 'or' ? '||' : key
  for (let i = tokens.length - 2; i > 0; i--) {
    if (tokens[i].sign !== symbol) continue
    if (symbol === '-' && /^[+\-*/%!<>=&|?:]+$/.test(tokens[i - 1].sign)) continue
    return [tokens.slice(0, i), tokens.slice(i + 1)]
  }
}

function partsOf(node, tokens) {
  if (!record(node)) return
  const [key] = Object.keys(node)
  const args = node[key]
  if (!Array.isArray(args)) return
  const parts = argumentsOf(tokens, key, args.length)
  if (parts?.every(p => p.length)) return { key, args, parts }
}

function preserveText(source, formatted, before, after) {
  const edits = []
  const grouped = tokens => tokens.length === 1 && tokens[0].sign === '('
  function compare(a, b, from, to) {
    if (same(a, b)) return
    const old = partsOf(a, from), next = partsOf(b, to)
    const wrapped = next?.args.findIndex(child => same(child, a)) ?? -1
    if (wrapped < 0 && old && next && old.key === next.key && old.args.length === next.args.length) {
      old.parts.forEach((part, i) => compare(old.args[i], next.args[i], part, next.parts[i]))
      return
    }
    // On a change of operator or a wrap, retain the original spelling of
    // unchanged operands, including opaque selectors and quoted literals.
    const start = to[0].start
    let text = formatted.slice(start, to.at(-1).end)
    if (typeof a === 'string' && typeof b === 'string' && from.length === 1 &&
      from[0].sign === a && /^[\p{L}_][\p{L}\p{N}_]*$/u.test(b)) text = b
    for (let i = (next?.parts.length ?? 0) - 1; i >= 0; i--) {
      const keep = i === wrapped ? from : old && same(old.args[i], next.args[i]) && old.parts[i]
      if (!keep) continue
      const target = next.parts[i]
      let raw = source.slice(keep[0].start, keep.at(-1).end)
      if (grouped(target) && !grouped(keep)) raw = '(' + raw + ')'
      text = text.slice(0, target[0].start - start) + raw + text.slice(target.at(-1).end - start)
    }
    edits.push({ start: from[0].start, end: from.at(-1).end, text })
  }
  compare(before, after, ranges(source), ranges(formatted))
  for (const { start, end, text } of edits.reverse()) source = source.slice(0, start) + text + source.slice(end)
  return source
}

// The text parser represents -2 as a primitive number rather than a unary call.
function foldSign(tree) {
  if (Array.isArray(tree)) return tree.map(foldSign)
  if (!record(tree)) return tree
  const [op] = Object.keys(tree)
  if (!Array.isArray(tree[op]) || Object.keys(tree).length !== 1) return tree
  const args = tree[op].map(foldSign)
  if (op === '-' && args.length === 1 && typeof args[0] === 'number') return -args[0]
  return { [op]: args }
}

export async function formulaResult(api, { category, value }, original, edited) {
  check(edited !== undefined, 'Заполните формулу.')
  const unchanged = original !== undefined && same(original, edited)
  const textSource = value === undefined || typeof value === 'string'
  if (unchanged && textSource) return { value, preview: value }
  const tree = textSource ? foldSign(edited) : edited
  const wrapped = record(value) && own(value, 'category') && own(value, 'tree')
  // Only nested strings are literals. A raw string at the root is always read
  // as source code, so it must carry the quotes supplied by formatLambda.
  if (!textSource && (typeof tree !== 'string' || wrapped)) {
    const next = unchanged ? value : wrapped ? { ...value, tree } : tree
    if (!unchanged) check(same(await readFormula(api, category, next), tree), 'Не удалось сохранить дерево без изменений.')
    try { return { value: next, preview: await api.format({ category, tree }) } }
    catch { return { value: next, preview: JSON.stringify(tree), asTree: true } }
  }
  const formatted = await api.format({ category, tree })
  check(typeof formatted === 'string', 'NP Script не вернул текст формулы.')
  if (textSource && original !== undefined) {
    const candidate = preserveText(value, formatted, original, tree)
    if (candidate !== formatted) {
      try {
        if (same(await readFormula(api, category, candidate), tree)) return { value: candidate, preview: candidate }
      } catch { /* Changed precedence may require the formatter's parentheses. */ }
    }
  }
  check(same(await readFormula(api, category, formatted), tree), 'Текст не сохраняет структуру формулы.')
  return { value: formatted, preview: formatted }
}
