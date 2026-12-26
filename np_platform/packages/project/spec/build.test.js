import test from 'node:test'
import assert from 'node:assert/strict'
import { compileProject } from '../../../script.js'
import { buildProject, fromScript, ProjectError } from '../index.js'
import { sample } from './sample.js'

test('Замена целой сущности, происхождение и раздельное редактирование слоёв', () => {
  const source = sample()
  const before = structuredClone(source)
  const build = buildProject(source)
  assert.deepEqual(source, before)
  assert.deepEqual(build.overrides, [{ id: 'ник', from: 'packs[0]', to: 'campaign' }])
  assert.equal(build.origins.ник, 'campaign')
  assert.equal(build.origins['порт:почта'], 'rules')
  const world = compileProject(build.script)
  assert.equal(world.get('ник', 'опыт'), 2)
  assert.equal(world.get('ник', 'y'), 0)
  assert.equal(world.get('письмо.1', 'owner'), 'вика')
  assert.equal(build.ui.fields.Курьер.заметка.visibility, 'gm')
  assert.equal(build.ui.fields.Курьер.силы.maxField, 'лимит')
  assert.equal(build.ui.fields.Курьер.заметка.label, 'Подсказка ведущему')
  world.run('вика', 'Передать', { кому: 'ник' })
  assert.equal(world.get('письмо.1', 'owner'), 'ник')
  build.script.entities.ник.fields.x = 2
  build.ui.entities.вика.label = 'Пробный запуск'
  build.scene.participants.reverse()
  assert.deepEqual(source, before)
  delete source.campaign.entities.ник
  const restored = buildProject(source)
  assert.equal(restored.origins.ник, 'packs[0]')
  assert.equal(restored.script.entities.ник.fields.опыт, 8)
})

test('Последний пакет определяет объект. Повторный ID пакета и попытка изменить правила запрещены', () => {
  const source = sample()
  delete source.campaign.entities.ник
  source.packs.push({ id: 'ночь', version: '2', entities: { ник: { type: 'Курьер', fields: { x: 1 } } } })
  const first = buildProject(source)
  assert.deepEqual(first.script.entities.ник.fields, { x: 1 })
  source.packs.reverse()
  const second = buildProject(source)
  assert.equal(second.script.entities.ник.fields.опыт, 8)
  assert.notEqual(first.id, second.id)
  source.packs[0].id = source.packs[1].id
  assert.throws(() => buildProject(source), { code: 'DUPLICATE', path: 'packs[1].id' })
  source.packs[0].types = {}
  assert.throws(() => buildProject(source), { code: 'KEY', path: 'packs[0].types' })
})

test('ID сборки сохраняет порядок срабатывания правил равного приоритета', () => {
  const source = sample()
  const triggers = {
    прибавь: { event: 'итог', do: ['self.опыт += 1'] },
    удвой: { event: 'итог', do: ['self.опыт = self.опыт * 2'] },
  }
  source.rules.types.Курьер.triggers = triggers
  const first = buildProject(source)
  assert.equal(first.id, buildProject(JSON.parse(JSON.stringify(source))).id)
  source.rules.types.Курьер.triggers = Object.fromEntries(Object.entries(triggers).reverse())
  const second = buildProject(source)
  const final = ({ script }) => {
    const world = compileProject(script)
    world.emit('вика', 'итог')
    return world.get('вика', 'опыт')
  }
  assert.equal(final(first), 6)
  assert.equal(final(second), 5)
  assert.notEqual(first.id, second.id)
})

test('NP Script открывается самостоятельно, без карты, обязательных пакетов и боевых полей', () => {
  const rules = { types: { Ученик: { fields: { репутация: 10 } } }, entities: { лёня: { type: 'Ученик' } } }
  const source = fromScript(rules)
  source.rules.types.Ученик.fields.репутация++
  assert.equal(rules.types.Ученик.fields.репутация, 10)
  delete source.campaign.ui
  delete source.campaign.entities
  delete source.packs
  delete source.assets
  const build = buildProject(source)
  assert.equal(build.scene.mode, 'free')
  assert.equal(build.scene.map, null)
  assert.deepEqual(build.scene.participants, ['лёня'])
  assert.deepEqual(build.assets, {})
  assert.equal(compileProject(build.script).get('лёня', 'репутация'), 11)
})

test('Ошибка в исходном слое указывает путь к ссылке или формуле', () => {
  const source = sample()
  const letter = source.campaign.entities['письмо.1']
  delete source.campaign.entities['письмо.1']
  source.packs[0].entities['письмо.1'] = letter
  letter.relations.owner = 'снят'
  assert.throws(() => buildProject(source), {
    code: 'MISSING_REF', path: 'packs[0].entities.письмо.1.relations.owner',
  })
  letter.relations.owner = 'вика'
  source.rules.types.Работник.fields.лимит.calc = 'self.опыт +'
  assert.throws(() => buildProject(source), error => {
    assert.ok(error instanceof ProjectError)
    assert.equal(error.code, 'SYNTAX')
    assert.match(error.path, /^rules\.types\.Работник\.fields\.лимит\.calc$/)
    assert.equal(typeof error.position, 'number')
    return true
  })
})

test('До запуска отклоняются недоступные и занятые позиции, битая карта, ошибочные цели и портреты', () => {
  for (const [modify, path] of [
    [s => s.scene.participants.push('ник'), 'scene.participants[2]'],
    [s => s.scene.hidden.push('тайник'), 'scene.hidden[1]'],
    [s => s.entities.ник.fields.x = 0, 'scene.map.pieces[1]'],
    [s => s.entities.ник.fields.x = 2, 'scene.map.pieces[1]'],
    [s => s.entities.ник.fields.x = 3, 'scene.map.pieces[1]'],
    [s => s.scene.map.terrain.field = 'полы', 'scene.map.terrain.field'],
    [s => s.scene.map.terrain = [[1, 1], [1]], 'scene.map.terrain[1]'],
    [s => s.scene.map.terrain = [[1, -1]], 'scene.map.terrain[0][1]'],
    [s => s.ui.entities.вика.portrait = 'нет', 'ui.entities.вика.portrait'],
    [s => s.ui.fields.Работник.заметка.visibility = 'всем', 'ui.fields.Работник.заметка.visibility'],
    [s => s.ui.fields.Работник.силы.maxField = 'нет', 'ui.fields.Работник.силы.maxField'],
    [s => s.ui.actions.Идти.input.y = 'пусто', 'ui.actions.Идти.input.y'],
    [s => s.ui.actions.Передать.input.param = 'цель', 'ui.actions.Передать.input.param'],
    [s => s.ui.actions.Читать = {}, 'ui.actions.Читать'],
  ]) {
    const source = sample()
    modify(source.campaign)
    assert.throws(() => buildProject(source), { path: 'campaign.' + path })
  }
})
