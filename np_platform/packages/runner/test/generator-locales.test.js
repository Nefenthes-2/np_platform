import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { generateLocation, presetGenerator } from '../../engine/wilderness.js'
import { validateGenerator } from '../../project/generators.js'
import { gameIcons, gameIconChoices } from '../../shared/game-symbols.js'
import { changeRows, generatorChoices, groups, layouts, surfaces } from '../../shared/generator-model.js'
import { setTemplateTranslator, templateIssue, templateTranslator } from '../../shared/wording.js'
import { readLanguage, setLanguage, t } from '../locale.js'
import generator from '../locales/generator.js'

const language = readLanguage()
test.afterEach(() => {
  setLanguage(language)
  setTemplateTranslator(t)
})

test('Без Runner остаются русские строки, подстановки не переводят и не разбирают значения повторно', () => {
  setLanguage('en')
  setTemplateTranslator()
  const original = templateTranslator
  const name = 'Лес {number} <b>$&</b>'
  assert.equal(original('№ {number} · {name}', { number: 2, name }), '№ 2 · ' + name)
  assert.equal(original('Карта {id}', Object.create({ id: 8 })), 'Карта {id}')
  setTemplateTranslator(t)
  assert.equal(templateTranslator('№ {number} · {name}', { number: 2, name }), '#2 · ' + name)
  assert.equal(original('Карта'), 'Карта')
  setLanguage('ru')
  assert.equal(templateTranslator('№ {number} · {name}', { number: 2, name }), '№ 2 · ' + name)
})

test('Каждая подпись общего редактора есть в словаре Runner с теми же параметрами', () => {
  const keys = new Set()
  for (const module of ['generator-editor', 'generator-model', 'generator-preview', 'game-symbols', 'wording']) {
    const source = readFileSync(new URL('../../shared/' + module + '.js', import.meta.url), 'utf8')
    for (const match of source.matchAll(/\bt\('([^'\n]+)'/gu)) keys.add(match[1])
  }
  assert.deepEqual(keys, new Set(Object.keys(generator)))
  const parameters = text => (text.match(/\{\w+\}/g) || []).sort()
  setLanguage('en')
  for (const [source, translation] of Object.entries(generator)) {
    assert.equal(t(source), translation)
    assert.ok(translation.trim())
    assert.doesNotMatch(translation, /[а-яё]/iu)
    assert.deepEqual(parameters(source), parameters(translation), source)
  }
  assert.equal(t('Лист'), 'Sheet')
  assert.equal(t('Действие'), 'Operation')
})

test('Английские варианты для Runner не меняют значки Maker, коды и подписи новых строк', () => {
  setLanguage('en')
  const icons = gameIconChoices(templateTranslator)
  assert.equal(icons.length, 27)
  assert.deepEqual(icons.map(([id, , path]) => [id, path]), gameIcons.map(([id, , path]) => [id, path]))
  assert.equal(icons.find(([id]) => id === 'leaf')[1], 'Leaf')
  assert.equal(gameIcons.find(([id]) => id === 'leaf')[1], 'Лист')
  const choices = generatorChoices(templateTranslator)
  assert.equal(choices.groups.sites.label, 'Sites')
  assert.equal(groups.sites.label, 'Точки')
  assert.equal(choices.layouts[0][1], 'River and crossings')
  assert.equal(layouts[0][1], 'Река и переправы')
  assert.equal(choices.surfaces[1][1], 'Forest')
  assert.equal(surfaces[1][1], 'Лес')
  const template = presetGenerator('blank')
  for (const key of ['palette', 'palette', 'sites', 'entities']) changeRows(template, key, 0, 'add', {})
  assert.equal(template.name, 'Чистая площадка')
  assert.deepEqual(template.palette.map(({ label }) => label), ['Трава', 'Лес'])
  assert.equal(template.sites[0].label, 'Новая точка')
  assert.equal(template.entities[0].label, 'Новый объект')
  assert.equal(validateGenerator(template), template)
  setLanguage('ru')
  assert.deepEqual(gameIconChoices(t), gameIcons)
  assert.deepEqual(generatorChoices(t), generatorChoices())
})

test('Ошибки проекта и предпросмотра локализуются отдельно от ссылок и значений автора', () => {
  function check(run, expected) {
    assert.throws(run, error => {
      const detail = error.detail || error.message
      setLanguage('ru')
      assert.equal(templateIssue(t, detail), detail)
      setLanguage('en')
      assert.match(templateIssue(t, detail), expected)
      return true
    })
  }
  const template = presetGenerator('forest')
  check(() => validateGenerator({ ...template, name: '' }), /up to 80 characters/)
  check(() => validateGenerator({ ...template, radius: 34 }), /from 1 to 32/)
  check(() => validateGenerator({ ...template, siteCount: 7 }), /site count to 3/)
  check(() => validateGenerator({ ...template, entityCount: 22 }), /object count to 3/)
  const id = 'Карта «Лист» {id} $&'
  check(() => validateGenerator({ ...template, backgrounds: [{ asset: id, weight: 1 }] }, { assets: {} }),
    /^“Карта «Лист» \{id\} \$&” was not found$/)
  const options = { template, grid: 'square', count: 1, seed: '1' }
  check(() => presetGenerator('unknown'), /forest, ruins, cave or open ground/)
  check(() => generateLocation({ grid: 'hex', biome: 'unknown' }), /forest, ruins or cave/)
  check(() => generateLocation({ ...options, count: 0 }), /1–8 pieces/)
  check(() => generateLocation({ ...options, seed: '' }), /1–64 printable characters/)
  template.entities[0].heat = Array(25).fill(0)
  check(() => validateGenerator(template), /sector/)
  assert.equal(templateIssue(t, 'Карта'), 'Карта')
})
