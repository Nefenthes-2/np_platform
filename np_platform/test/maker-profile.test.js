import assert from 'node:assert/strict'
import { readFile, readdir } from 'node:fs/promises'
import test from 'node:test'
import { readMakerPreferences } from '../desktop/maker-preferences.js'
import { mountMakerProfile } from '../desktop/maker-profile.js'
import en, { commands, hints, placeholders, help } from '../desktop/maker-english.js'
import inspector from '../packages/maker/inspector-en.js'
import modifier from '../packages/maker/modifier-english.js'
import { tools } from '../packages/maker/map.js'
import { gameIcons } from '../packages/shared/game-symbols.js'
import runner from '../packages/runner/locales/en.js'
import { readPreferences } from '../packages/runner/ui/preferences.js'

test('standalone Maker restores only the validated local display settings', () => {
  const defaults = { theme: 'emerald', shape: 'square', brightness: 100, language: 'ru' }
  for (const value of [null, undefined, 'null', '[1]', '{', '{"language":"other","theme":"custom","brightness":"90"}'])
    assert.deepEqual(readMakerPreferences(value), defaults)
  for (const theme of ['night', 'emerald', 'garnet', 'daylight']) {
    const raw = JSON.stringify({ theme, language: 'en', shape: 'hex', brightness: 126.9, muted: true, draft: 'secret' })
    assert.deepEqual(readMakerPreferences(raw), { theme, language: 'en', shape: 'hex', brightness: 127 })
    assert.equal(readMakerPreferences(raw).brightness, readPreferences(raw).brightness)
  }
  assert.equal(readMakerPreferences('{"brightness":1}').brightness, 60)
  assert.equal(readMakerPreferences('{"brightness":250}').brightness, 140)
})

const settings = 'np.runner.preferences.v1'
const language = 'np.runner.language.v1'

// No renderer or user profile is required for these checks. Real controls,
// including in-progress edits, are tested in tools/qa/maker-profile.mjs.
function shell(t, data = {}, denied = false) {
  const values = new Map(Object.entries(data))
  const style = new Map()
  const root = { lang: 'ru', dataset: {}, style: {
    getPropertyValue: key => style.get(key), setProperty: (key, value) => style.set(key, value),
  } }
  const events = new EventTarget()
  const document = { body: {}, documentElement: root, querySelectorAll: () => [] }
  const localStorage = { getItem(key) {
    if (denied) throw Error('Storage disabled')
    return values.get(key) ?? null
  } }
  let listening = false
  class Observer {
    observe(element, options) {
      assert.equal(element, document.body)
      assert.deepEqual(options.attributeFilter, ['data-np-hint', 'aria-label', 'placeholder'])
      listening = true
    }
    takeRecords() { return [] }
    disconnect() { listening = false }
  }
  for (const [key, value] of Object.entries({ document, localStorage, window: events, MutationObserver: Observer })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { configurable: true, value })
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original)
      else delete globalThis[key]
    })
  }
  const preference = () => [root.lang, root.dataset.npTheme, root.dataset.npBrightness,
    style.get('--np-brightness'), listening]
  const emit = key => events.dispatchEvent(Object.assign(new Event('storage'), { key }))
  return { values, preference, emit }
}

for (const state of ['missing', 'damaged', 'denied']) {
  test('Maker uses Runner defaults without writing to ' + state + ' storage', t => {
    const data = state === 'damaged' ? { [settings]: '{', [language]: '??' } : {}
    const denied = state === 'denied'
    const { values, preference } = shell(t, data, denied)
    const profile = mountMakerProfile({ readPreferences, readLanguage: () => 'ru' })
    assert.deepEqual(preference(), ['ru', 'emerald', '100', '100%', false])
    assert.deepEqual(Object.fromEntries(values), data)
    profile.destroy()
  })
}

test('local refresh keeps preferences, clamps brightness, and supports a custom locale', t => {
  let selected = 'en'
  const value = JSON.stringify({ theme: 'night', brightness: 43.8, shape: 'hex', volume: 39 })
  const { values, preference } = shell(t, { [language]: selected, [settings]: value })
  const profile = mountMakerProfile({ t: key => key, readLanguage: () => selected,
    readPreferences: raw => { assert.equal(typeof raw, 'string'); return readPreferences(raw) } })
  assert.deepEqual(preference(), ['en', 'night', '60', '60%', true])
  assert.equal(document.documentElement.dataset.npShape, 'hex')
  assert.equal(values.get(settings), value)
  selected = 'fr-CA'
  values.set(language, JSON.stringify({ language: selected, pack: { language: selected, base: 'en', strings: {} } }))
  values.set(settings, JSON.stringify({ theme: 'garnet', brightness: 127.6 }))
  profile.refresh()
  assert.deepEqual(preference(), ['fr-CA', 'garnet', '128', '128%', true])
  assert.equal(document.documentElement.dataset.npShape, 'square')
  selected = 'ru'
  profile.refresh()
  assert.deepEqual(preference(), ['ru', 'garnet', '128', '128%', false])
  profile.destroy()
})

test('Maker follows the personal portrait shape without changing the table or profile', t => {
  const { values, emit } = shell(t)
  const profile = mountMakerProfile({ readPreferences, readLanguage: () => 'ru' })
  for (const [shape, expected] of [['circle', 'circle'], ['hex', 'hex'], ['square', 'square'], ['invalid', 'square']]) {
    const raw = JSON.stringify({ shape })
    values.set(settings, raw)
    emit(settings)
    assert.equal(document.documentElement.dataset.npShape, expected)
    assert.equal(values.get(settings), raw)
  }
  profile.destroy()
})

test('sibling storage updates work before the cached locale is reloaded and stop on destroy', t => {
  let cached = 'ru'
  const { values, preference, emit } = shell(t)
  const profile = mountMakerProfile({ readPreferences, readLanguage: () => cached })
  values.set(language, 'en')
  emit('unrelated')
  assert.equal(preference()[0], 'ru')
  emit(language)
  assert.equal(preference()[0], 'en')
  values.set(settings, JSON.stringify({ theme: 'night', brightness: 170 }))
  emit(settings)
  assert.deepEqual(preference(), ['en', 'night', '140', '140%', true])
  cached = 'en'
  profile.refresh()
  values.clear()
  emit(null)
  assert.deepEqual(preference(), ['ru', 'emerald', '100', '100%', false])
  profile.destroy()
  profile.destroy()
  values.set(language, 'en')
  emit(language)
  profile.refresh()
  assert.equal(preference()[0], 'ru')
})

test('a rejected language pack cannot replace the locale validated by Runner', t => {
  const { values, emit, preference } = shell(t)
  const profile = mountMakerProfile({ readPreferences, readLanguage: () => 'ru' })
  for (const languageId of ['en', 'fr']) {
    values.set(language, JSON.stringify({ language: languageId, pack: { language: languageId, base: 'en' } }))
    emit(language)
    assert.equal(preference()[0], 'ru')
  }
  profile.destroy()
})

test('Maker English keys are plain text and all substitutions remain available', () => {
  function params(s) { return [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort() }
  for (const group of [commands, hints, placeholders, help]) {
    for (const [source, translated] of Object.entries(group)) {
      assert.ok(translated.trim(), source)
      assert.equal(en[source], translated, source)
      assert.deepEqual(params(translated), params(source), source)
      assert.doesNotMatch(translated, /<\/?(?:script|img|a|div|span)\b/i)
    }
  }
  // Scoped dictionaries must be safe even when the same key is used by an author.
  for (const group of [inspector, modifier]) for (const [source, translated] of Object.entries(group)) {
    assert.ok(translated.trim(), source)
    assert.deepEqual(params(translated), params(source), source)
    assert.doesNotMatch(translated, /<\/?(?:script|img|a|div|span)\b/i)
  }
  assert.equal(en['Повторить'], 'Redo')
  assert.equal(en['Нет связи'], 'No relation')
  assert.equal(en['Добавить команду'], 'Add team')
  assert.equal(en['Добавить команду NP Script'], 'Add command')
  for (const [, caption, tooltip] of tools) {
    assert.ok(commands[caption], caption)
    assert.ok(commands[tooltip], tooltip)
  }
  for (const [, label] of gameIcons) assert.ok(en[label] || runner[label], label)
})

test('literal Maker actions, headers and field labels have English entries', async () => {
  const folder = new URL('../packages/maker/', import.meta.url)
  const missing = new Set()
  const literal = /\b(?:button|mini|heading|labeled|toggle|section|dialog|jsonDialog|confirmEdit|command|empty|title|badge|hint)\((?:ctx, |'[\w-]+', )?'([^'\n]+)'(?!\s*\+)/g
  for (const file of await readdir(folder)) {
    if (!file.endsWith('.js')) continue
    const code = await readFile(new URL(file, folder), 'utf8')
    for (const [, label] of code.matchAll(literal)) {
      if (!/[а-яё]/i.test(label)) continue
      const base = label.replace(/ · (?:Ctrl \+ [A-Z]|F\d+|[A-Z])$/, '')
      const scoped = /^(?:inspector-|selection-|map(?:-menu)?\.js|entities\.js)/.test(file) && Object.hasOwn(inspector, base)
      const adjustment = ['modifier-form.js', 'trial.js'].includes(file) && Object.hasOwn(modifier, base)
      if (!scoped && !adjustment && !Object.hasOwn(en, base)) missing.add(file + ' — ' + label)
    }
  }
  assert.deepEqual([...missing], [])
})
