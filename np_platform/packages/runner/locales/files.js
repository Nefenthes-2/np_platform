import en from './en.js'

// Portable translations are inert text, never modules or campaign rules.
// Ship the English keys with every build so a translation can start as a copy.
export const maxLanguageBytes = 1024 * 1024

export function englishTemplate() {
  const strings = { ...en }
  delete strings['ru-RU'] // Derived from the BCP 47 language tag.
  return JSON.stringify({ format: 'np-language-1', language: 'en-US', name: 'English (US)', base: 'en', strings }, null, 2) + '\n'
}

const invalidText = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e]/
const names = text => Array.from(text.matchAll(/\{(\w+)\}/g), m => m[1]).sort().join(',')

export function parseLanguage(raw) {
  if (typeof raw !== 'string' || raw.length > maxLanguageBytes ||
      new TextEncoder().encode(raw).byteLength > maxLanguageBytes) throw Error('SIZE')
  let data
  try { data = JSON.parse(raw.replace(/^\uFEFF/, '')) } catch { throw Error('FILE') }
  if (data?.format !== 'np-language-1' || !['ru', 'en'].includes(data.base) ||
      typeof data.name !== 'string' || !data.name.trim() || Array.from(data.name).length > 40 ||
      /[\s\u200b]/u.test(data.name[0]) || /[\r\n\t]/.test(data.name) || invalidText.test(data.name) ||
      !data.strings || typeof data.strings !== 'object' || Array.isArray(data.strings)) throw Error('FILE')
  let language
  try {
    if (typeof data.language === 'string' && data.language.length <= 35)
      language = Intl.getCanonicalLocales(data.language)[0]
  } catch { /* report a short, localized hint below */ }
  if (!language || ['ru', 'en'].includes(language)) throw Error('LANGUAGE')
  const strings = Object.create(null)
  for (const [source, value] of Object.entries(data.strings)) {
    if (source === 'ru-RU' || !Object.hasOwn(en, source)) continue // ignore obsolete entries
    if (typeof value !== 'string' || !value.trim() || value.length > 2048 || invalidText.test(value) ||
        names(value) !== names(source)) {
      const error = Error('VALUE')
      error.source = source
      throw error
    }
    strings[source] = value
  }
  if (!Object.keys(strings).length) throw Error('EMPTY')
  return Object.freeze({ format: data.format, language, name: data.name.trim(), base: data.base,
    strings: Object.freeze(strings) })
}
