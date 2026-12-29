import en from './locales/en.js'
import { setTemplateTranslator } from '../shared/wording.js'

const key = 'np.runner.language.v1'
export function readLanguage() {
  try { return globalThis.localStorage?.getItem(key) === 'en' ? 'en' : 'ru' }
  catch { return 'ru' }
}

let language = readLanguage()
export function setLanguage(next) {
  if (next !== 'ru' && next !== 'en') throw new RangeError('Unsupported language')
  language = next
  try { globalThis.localStorage?.setItem(key, next) } catch { /* Local preferences may be disabled. */ }
}

export function t(source, vars) {
  const pattern = language === 'en' && Object.hasOwn(en, source) ? en[source] : source
  if (!vars || typeof pattern !== 'string') return pattern
  return pattern.replace(/\{(\w+)\}/g, (original, name) =>
    Object.hasOwn(vars, name) ? String(vars[name]) : original)
}

setTemplateTranslator(t)
