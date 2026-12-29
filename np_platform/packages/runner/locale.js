import en from './locales/en.js'
import { parseLanguage } from './locales/files.js'
import { setTemplateTranslator } from '../shared/wording.js'

const key = 'np.runner.language.v1'
let language = 'ru', pack = null

// Old installations store "en" or "ru". If a pack is installed, store the
// language and the pack in one write, so cancel or a full disk leaves both intact.
try {
  const stored = globalThis.localStorage?.getItem(key)
  if (stored === 'en') language = 'en'
  else if (stored?.startsWith('{')) {
    const saved = JSON.parse(stored)
    pack = parseLanguage(JSON.stringify(saved.pack))
    if (saved.language === 'en' || saved.language === pack.language) language = saved.language
  }
} catch { /* Damaged or unavailable storage falls back to Russian. */ }

export const readLanguage = () => language
export const languagePack = () => pack

export function setLanguage(next, custom = pack, requireStorage = false) {
  const checked = custom && custom !== pack ? parseLanguage(JSON.stringify(custom)) : custom
  if (next !== 'ru' && next !== 'en' && (!checked || checked.language !== next))
    throw new RangeError('Unsupported language')
  try {
    const value = checked ? JSON.stringify({ language: next, pack: checked }) : next
    globalThis.localStorage.setItem(key, value)
  } catch {
    // Programmatic previews (including Node) can also switch in memory.
    if (requireStorage) return false
  }
  language = next
  pack = checked
  return true
}

export function t(source, vars) {
  const custom = pack?.language === language ? pack : null
  if (custom && source === 'ru-RU') return language
  const base = custom?.base ?? language
  const pattern = custom && Object.hasOwn(custom.strings, source) ? custom.strings[source]
    : base === 'en' && Object.hasOwn(en, source) ? en[source] : source
  if (!vars || typeof pattern !== 'string') return pattern
  return pattern.replace(/\{(\w+)\}/g, (original, name) =>
    Object.hasOwn(vars, name) ? String(vars[name]) : original)
}

setTemplateTranslator(t)
