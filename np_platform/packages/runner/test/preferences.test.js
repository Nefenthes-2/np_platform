import test from 'node:test'
import assert from 'node:assert/strict'
import { withinEarshot } from '../../../desktop/sound.js'
import { readLanguage, setLanguage, t } from '../locale.js'
import messages from '../locales/preferences.js'
import { readPreferences } from '../ui/preferences.js'

const base = { shape: 'square', theme: 'emerald', brightness: 100, volume: 40, muted: false }

test('Runner · the settings and sound catalogue switches languages without changing placeholders', ctx => {
  const previous = readLanguage()
  ctx.after(() => setLanguage(previous))
  const placeholders = s => (s.match(/\{\w+\}/g) ?? []).sort()
  setLanguage('en')
  for (const [source, translated] of Object.entries(messages)) {
    assert.equal(t(source), translated, source)
    assert.deepEqual(placeholders(source), placeholders(translated), source)
  }
  assert.equal(t('Записей в наборе — {count}.', { count: 13 }), 'This set contains 13 recordings.')
  setLanguage('ru')
  for (const source of Object.keys(messages)) assert.equal(t(source), source)
  assert.equal(t('Записей в наборе — {count}.', { count: 13 }), 'Записей в наборе — 13.')
})

test('Runner · locale changes preserve preferences, speaker names, authored lines and mode labels', ctx => {
  const previous = readLanguage()
  ctx.after(() => setLanguage(previous))
  const actor = 'Отмена {name} $&'
  const view = { entities: {
    listener: { controlled: true, position: { x: 1, y: 1 } },
    speaker: { id: 'Громкость', label: actor, position: { x: 0, y: 1 },
      greeting: { field: 'слова', range: 1 }, fields: { слова: 'Применить' } },
  } }
  const values = { ...base, shape: 'hex', theme: 'garnet', muted: true }
  for (const language of ['ru', 'en', 'ru']) {
    setLanguage(language)
    assert.deepEqual(readPreferences(JSON.stringify(values)), values)
    const lines = withinEarshot(view)
    assert.deepEqual(lines, [{ id: 'Громкость', name: actor, text: 'Применить' }])
    assert.equal(t('Голос · {name}', lines[0]), (language === 'en' ? 'Voice' : 'Голос') + ' · ' + actor)
    assert.equal(t('Фон · {mode}', { mode: 'Круг' }), (language === 'en' ? 'Background audio' : 'Фон') + ' · Круг')
  }
})

test('Runner · clean profile and corrupt local settings always start with usable defaults', () => {
  for (const raw of [null, undefined, '', '{', 'null', '[]', '0', 'false', '"square"', '{}']) {
    assert.deepEqual(readPreferences(raw), base)
  }
  const copy = readPreferences('{}')
  copy.volume = 1
  assert.deepEqual(readPreferences('{}'), base)
})

test('Runner · local options contain no campaign, participant or language data', () => {
  for (const shape of ['square', 'circle', 'hex']) for (const theme of ['emerald', 'night', 'garnet', 'daylight']) {
    const values = { shape, theme, brightness: 137, volume: 0, muted: true }
    const raw = JSON.stringify({ ...values, language: 'en', name: 'Ира', sessionId: 'desk', party: ['ira'] })
    assert.deepEqual(readPreferences(raw), values)
    assert.deepEqual(readPreferences(JSON.stringify(readPreferences(raw))), values)
  }
})

test('Runner · invalid properties fall back separately and cannot supply CSS', () => {
  for (const field of ['shape', 'theme', 'brightness', 'volume', 'muted']) {
    for (const invalid of [null, '75', 'false', {}, [], 'constructor', 'url(data:)', ['hex'], ['night']]) {
      const current = { shape: 'hex', theme: 'night', brightness: 78, volume: 94, muted: true }
      const raw = JSON.stringify({ ...current, [field]: invalid })
      assert.deepEqual(readPreferences(raw), { ...current, [field]: base[field] })
    }
  }
  assert.deepEqual(readPreferences('{"__proto__":{"muted":true},"volume":1e309,"brightness":-1e309}'), base)
})

test('Runner · brightness and audio bounds, independent volume and mute', () => {
  for (const [v, b, volume, brightness] of [[-1, 0, 0, 60], [0, 60, 0, 60], [100, 140, 100, 140],
    [73.6, 90.2, 74, 90], [199, 222, 100, 140]]) {
    for (const muted of [true, false]) {
      const raw = JSON.stringify({ volume: v, brightness: b, muted })
      assert.deepEqual(readPreferences(raw), { ...base, volume, brightness, muted })
    }
  }
})
