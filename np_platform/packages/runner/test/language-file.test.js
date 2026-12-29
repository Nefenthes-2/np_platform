import test from 'node:test'
import assert from 'node:assert/strict'
import { englishTemplate, maxLanguageBytes, parseLanguage } from '../locales/files.js'
import { languagePack, readLanguage, setLanguage, t } from '../locale.js'

const data = { format: 'np-language-1', language: 'es-mx', name: 'Español', base: 'en',
  strings: { 'Сохранить': 'Guardar', 'Радиус {n}': 'Radio {n}', obsolete: 'unused' } }

test('Файл поставки покрывает словарь, читает BOM и не меняет имена переменных', () => {
  const full = parseLanguage('\uFEFF' + englishTemplate())
  assert.ok(Object.keys(full.strings).length > 1500)
  assert.equal(full.strings.Сохранить, 'Save')
  assert.equal(parseLanguage(JSON.stringify(data)).language, 'es-MX')
  assert.equal(parseLanguage(JSON.stringify(data)).strings.obsolete, undefined)
  assert.ok(!Object.getPrototypeOf(full.strings))
  assert.ok(Object.isFrozen(full.strings))
})

test('Установленный словарь и активный язык сохраняются одной операцией и переживают смену профиля', async tcase => {
  const store = new Map()
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  tcase.after(() => {
    setLanguage('ru', null)
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor)
    else delete globalThis.localStorage
  })
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => store.get(key), setItem: (key, value) => store.set(key, value),
  } })
  assert.equal(setLanguage('es-MX', data, true), true)
  assert.equal(store.size, 1)
  assert.equal(t('Сохранить'), 'Guardar')
  assert.equal(t('Радиус {n}', { n: 3 }), 'Radio 3')
  assert.equal(t('Открыть'), 'Open')
  assert.equal(t('ru-RU'), 'es-MX')
  assert.equal(t('Реплика «Сохранить»'), 'Реплика «Сохранить»')
  assert.throws(() => setLanguage('fr', data), RangeError)
  assert.equal(readLanguage(), 'es-MX')
  const again = await import('../locale.js?again')
  assert.equal(again.readLanguage(), 'es-MX')
  assert.equal(again.t('Сохранить'), 'Guardar')
  assert.equal(setLanguage('ru'), true)
  assert.equal(t('Сохранить'), 'Сохранить')
  assert.equal(languagePack().name, 'Español')
  const before = store.get('np.runner.language.v1')
  globalThis.localStorage.setItem = () => { throw Error('full') }
  assert.equal(setLanguage('en', null, true), false)
  assert.equal(readLanguage(), 'ru')
  assert.equal(store.get('np.runner.language.v1'), before)
  store.set('np.runner.language.v1', '{')
  assert.equal((await import('../locale.js?damaged')).readLanguage(), 'ru')
})

test('Неизвестный формат, управляющие знаки, лишние и потерянные параметры отклоняются до применения', () => {
  const bad = (edits, code) => assert.throws(() => parseLanguage(JSON.stringify({ ...data, ...edits })), { message: code })
  for (const language of ['ru', 'EN', '', 'bad/../../tag', []]) bad({ language }, 'LANGUAGE')
  bad({ base: 'it' }, 'FILE')
  bad({ name: 'не\nметка' }, 'FILE')
  bad({ strings: { 'Сохранить': false } }, 'VALUE')
  bad({ strings: { 'Радиус {n}': 'R' } }, 'VALUE')
  bad({ strings: { 'Радиус {n}': 'R {n} {extra}' } }, 'VALUE')
  bad({ strings: { 'Радиус {n}': 'R {n} {n}' } }, 'VALUE')
  bad({ strings: { 'Сохранить': 'A\u0000B' } }, 'VALUE')
  bad({ strings: { 'Сохранить': 'x'.repeat(2049) } }, 'VALUE')
  bad({ strings: { constructor: 'no', prototype: 'no', toString: 'no' } }, 'EMPTY')
  assert.throws(() => parseLanguage('{ broken }'), { message: 'FILE' })
  assert.throws(() => parseLanguage('Я'.repeat(maxLanguageBytes / 2 + 1)), { message: 'SIZE' })
})
