import test from 'node:test'
import assert from 'node:assert/strict'
import { buildProject } from '../index.js'
import { createSession } from '../../engine/index.js'
import { sample } from './sample.js'

function forge(...packs) {
  return {
    format: 1, pack_format: 2, id: 'forge', name: 'Мастерская', version: '1',
    rules: {
      types: {
        Weapon: { fields: { damage: 8, weight: 3, sharp: true, rune: { type: 'String?', default: 'Огонь' } } },
        Blade: { extends: 'Weapon' },
      },
      entities: { sword: { type: 'Blade' } },
    },
    packs, campaign: { scene: { id: 'field', mode: 'free', participants: ['sword'] } },
  }
}

function patch(id, fields, options = {}) {
  return { format: 2, id, version: '1', entities: { sword: { fields } }, ...options }
}

const portrait = id => ({ entities: { sword: { portrait: id } } })
const play = build => createSession(build, { seed: 1 }).view('gm').entities.sword.fields

function rejects(doc, code, path) {
  const original = structuredClone(doc)
  assert.throws(() => buildProject(doc), error => {
    assert.equal(error.code, code)
    assert.equal(error.path, path)
    assert.equal(error.report.errors[0].code, code)
    assert.equal(error.report.errors[0].path, path)
    return true
  })
  assert.deepEqual(doc, original)
}

for (const conflict_policy of ['fluid', 'atomic']) {
  test(`PK-07 · ${conflict_policy} · перекрытый неверный урон указывает на исходный индекс пакета`, () => {
    // Порядок в документе противоположен очереди применения.
    const balance = patch('balance', { damage: 15 }, { priority: 20 })
    const broken = patch('forge.old', { damage: 'wrong' }, { conflict_policy })
    rejects(forge(balance, broken), 'TYPE', 'packs[1].entities.sword.fields.damage')
  })
}

test('PK-07 · кампания не скрывает null в обязательном числовом поле пакета', () => {
  const doc = forge(patch('training', { damage: null }))
  doc.campaign.entities = { sword: { fields: { damage: 0 } } }
  rejects(doc, 'TYPE', 'packs[0].entities.sword.fields.damage')
})

test('PK-07 · замена портрета в следующем пакете не скрывает отсутствующий ресурс', () => {
  const old = patch('old', { weight: 1 }, { ui: portrait('lost') })
  const art = patch('art', { damage: 15 }, { assets: sample().assets, ui: portrait('аватар') })
  rejects(forge(old, art), 'MISSING_REF', 'packs[0].ui.entities.sword.portrait')
})

test('PK-34 · atomic проигрывает по урону, но обязан указать существующий портрет', () => {
  const set = patch('set', { damage: 10 }, { conflict_policy: 'atomic', ui: portrait('аватар') })
  const doc = forge(set, patch('balance', { damage: 15 }))
  rejects(doc, 'MISSING_REF', 'packs[0].ui.entities.sword.portrait')
})

test('PK-34 · собственный портрет пропущенного пакета проверяется и возвращается вместе с ним', () => {
  const set = patch('set', { damage: 10 }, {
    conflict_policy: 'atomic', ui: portrait('аватар'), assets: sample().assets,
  })
  const doc = forge(set, patch('balance', { damage: 15 }))
  const skipped = buildProject(doc)
  assert.equal(play(skipped).damage, 15)
  assert.equal(skipped.packManifest.find(p => p.id === 'set').skipped, true)
  assert.equal(skipped.ui.entities?.sword?.portrait, undefined)
  assert.deepEqual(skipped.assets, {})

  doc.pack_settings = { balance: { enabled: false } }
  const active = buildProject(doc)
  assert.equal(play(active).damage, 10)
  assert.equal(active.ui.entities.sword.portrait, 'аватар')
  assert.deepEqual(active.assets, set.assets)
})

test('PK-07 · выключенный пакет со старым значением и отсутствующим портретом не мешает запуску', () => {
  const old = patch('old', { damage: 'wrong' }, { priority: 20, ui: portrait('lost') })
  const doc = forge(old, patch('balance', { damage: 15 }))
  doc.pack_settings = { old: { enabled: false } }
  const build = buildProject(doc)
  assert.equal(play(build).damage, 15)
  assert.equal(build.ui.entities?.sword?.portrait, undefined)
  assert.equal(build.packReport.overlaps, 0)
})

test('PK-01 · частичные правки унаследованных полей сохраняют 0, false и допустимый null', () => {
  const practice = patch('practice', { damage: 0, sharp: false })
  const plain = patch('plain', { rune: null })
  const build = buildProject(forge(practice, plain))
  assert.deepEqual(play(build), { damage: 0, weight: 3, sharp: false, rune: null })
  assert.equal(build.packReport.warnings, 0)
})

test('PK-01 · дополнение берёт тип, объект и портрет из обязательного пакета', () => {
  const catalog = {
    format: 2, id: 'catalog', version: '1', assets: sample().assets,
    rules: { types: { MagicBlade: { extends: 'Blade', fields: { charges: 5 } } } },
    entities: { spare: { type: 'MagicBlade' } },
  }
  const repair = {
    format: 2, id: 'repair', version: '1', requires: [{ id: 'catalog' }],
    entities: { spare: { fields: { charges: 2 } } },
    ui: { entities: { spare: { portrait: 'аватар' } } },
  }
  const build = buildProject(forge(catalog, repair))
  const spare = createSession(build, { seed: 1 }).view('gm').entities.spare
  assert.equal(spare.type, 'MagicBlade')
  assert.equal(spare.fields.charges, 2)
  assert.equal(spare.fields.damage, 8)
  assert.equal(spare.portrait, 'аватар')
})

test('Ошибка вложенного значения указывает на элемент проигравшего списка', () => {
  const p = forge(patch('old', { costs: [{ amount: 0 }, { amount: 'семь' }] }),
    patch('new', { costs: [{ amount: 5 }] }))
  p.rules.structs = { Cost: { amount: 'Number' } }
  p.rules.types.Weapon.fields.costs = { type: 'List<Cost>' }
  rejects(p, 'TYPE', 'packs[0].entities.sword.fields.costs[1].amount')
  p.packs[0].entities.sword.fields.costs[1].amount = 7
  assert.deepEqual(play(buildProject(p)).costs, [{ amount: 5 }])
})

test('У пропущенной правки проверяются ссылки, в том числе на добавленный ею объект', () => {
  const set = patch('set', { damage: 1, bonus: 2 }, { conflict_policy: 'atomic',
    rules: { types: { Weapon: { fields: { bonus: 0 } } } } })
  set.entities.reserve = { type: 'Blade' }
  set.entities.sword.relations = { copies: ['reserve'] }
  const doc = forge(set, patch('balance', { damage: 2 }))
  doc.rules.types.Weapon.relations = { copies: 'List<Weapon>' }
  const result = buildProject(doc)
  assert.equal(result.script.entities.reserve, undefined)
  assert.equal(result.script.types.Weapon.fields.bonus, undefined)
  set.entities.sword.relations.copies.push('gone')
  rejects(doc, 'MISSING_REF', 'packs[0].entities.sword.relations.copies[1]')
  set.entities.sword.relations.copies = [{ toString: 'name' }]
  rejects(doc, 'MISSING_REF', 'packs[0].entities.sword.relations.copies[0]')
})

test('Переопределение умолчания и скрытый ссылкой фон должны быть допустимы даже при проигрыше', () => {
  const set = patch('set', { damage: 1 }, { conflict_policy: 'atomic',
    rules: { types: { Weapon: { fields: { weight: { default: 'три' } } } } },
    maps: { cave: { map: { background: 'night' } } } })
  const doc = forge(set, patch('balance', { damage: 2 }))
  rejects(doc, 'TYPE', 'packs[0].rules.types.Weapon.fields.weight.default')
  set.rules.types.Weapon.fields.weight.default = 3
  rejects(doc, 'MISSING_REF', 'packs[0].maps.cave.map.background')
})
