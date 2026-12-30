import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { library } from '../desktop/catalog.js'
import { example } from '../desktop/examples.js'
import { signalEdition } from '../desktop/signal-demo.js'
import { createSession } from '../packages/engine/index.js'
import { buildProject, importProject, readSave, writeSave } from '../packages/project/index.js'
import { folder } from '../packages/project/spec/sample.js'
import { exportLegacy090 } from '../tools/travel/previous.mjs'

function illustrated(key) {
  const portrait = (name, data) => ({ name, mime: 'image/png', data: data.toString('base64') })
  return example(key, portrait, new URL('../web/portraits/', import.meta.url))
}

function send(game, user, command) {
  const { sessionId, revision } = game.view(user)
  const result = game.dispatch(user, { sessionId, revision, requestId: revision + 1, ...command })
  assert.ok(result.ok, result.message)
  return result.view
}

test('В каталог 0.9.0 попадают пять прежних проектов с исходными именами и порядком портретов', async t => {
  const out = await folder(t)
  for (const { key } of library) {
    const source = await illustrated(key)
    if (key === 'arena') {
      source.assets = { карта: source.assets.lev, ...Object.fromEntries(Object.entries(source.assets).reverse()) }
      source.assets.ira.name = 'Лучница.png'
    }
    const before = structuredClone(source)
    await exportLegacy090(out, key, source)
    assert.deepEqual(source, before)
  }
  const dir = join(out, 'legacy', '0.9.0')
  assert.deepEqual((await readdir(dir)).sort(), [
    'arena.npprj', 'crossing.npprj', 'expedition-signal.npprj', 'expedition.npprj', 'outpost.npprj',
  ])
  const file = join(dir, 'arena.npprj')
  const original = await readFile(file)
  const arena = await importProject(file)
  assert.deepEqual(Object.keys(arena.assets), ['ira', 'lev'])
  assert.equal(arena.assets.ira.name, 'ira.png')
  const current = await illustrated('arena')
  await assert.rejects(exportLegacy090(out, 'arena', current), { code: 'EEXIST' })
  assert.ok(original.equals(await readFile(file)))
})

test('Подмена портрета останавливает выгрузку до записи архива 0.9.0', async t => {
  const out = await folder(t)
  const source = await illustrated('outpost')
  source.assets.goblin.data = source.assets.human.data
  await assert.rejects(exportLegacy090(out, 'outpost', source), /Unexpected legacy archive/)
  assert.deepEqual(await readdir(out), [])
})

for (const key of ['arena', 'outpost']) {
  test('Сохранение 0.9.0 открывается с редакцией 1.0.1 и позволяет сыграть следующий ход · ' + key, async t => {
    const out = await folder(t)
    const source = await illustrated(key)
    await exportLegacy090(out, key, source)
    const path = join(out, 'legacy', '0.9.0', key + '.npprj')
    const build = buildProject(await importProject(path))
    const slot = join(out, key + '.npsave')
    const saved = saves[key]
    await writeFile(slot, JSON.stringify(saved) + '\n', { flag: 'wx' })
    assert.equal(build.version, '1.0.1')
    assert.equal(build.id, saved.value.buildId)
    await assert.rejects(readSave(slot, buildProject(source)), { code: 'BUILD_MISMATCH' })
    const game = createSession(build, { state: await readSave(slot, build) })
    assert.deepEqual(game.save(), saved.value)

    const arena = key === 'arena'
    for (const actor of arena ? ['ira'] : ['ira', 'lev']) {
      send(game, 'gm', { kind: 'assign', player: 'one', actor })
    }
    // A previous edition retains its own restrictions on raw and derived fields.
    for (const field of arena ? ['противник', 'дистанция'] : ['шум', 'угроза']) {
      assert.ok(Object.hasOwn(game.view('gm').entities.ira.fields, field))
      assert.ok(!Object.hasOwn(game.view('one').entities.ira.fields, field))
    }
    const turn = send(game, 'one', { kind: 'endTurn', actor: 'ira' })
    assert.equal(turn.turns.current, arena ? 'ira' : 'lev')
    if (arena) {
      assert.equal(turn.entities.ira.fields.здоровье, 77)
      const shot = send(game, 'one', { kind: 'action', actor: 'ira', action: 'Выстрел', args: { цель: 'lev' } })
      assert.equal(shot.entities.lev.fields.здоровье, 58)
      assert.equal(shot.entities.ira.fields.стрелы, 2)
    } else {
      assert.equal(turn.entities.scout.fields.здоровье, 5)
      assert.equal(turn.entities.thrower.fields.здоровье, 6)
      // The old volley receipt records noise, even without disclosure metadata.
      assert.ok(saved.value.journal[0].receipts[0].changes.some(c => c.field === 'шум'))
      assert.deepEqual(turn.journal[0].changes.map(c => c.field), ['силы'])
      const guard = send(game, 'one', { kind: 'action', actor: 'lev', action: 'Заслон', args: {} })
      assert.equal(guard.entities.lev.fields.блоки, 2)
    }
    const copy = join(out, 'следующий ход.npsave')
    await writeSave(copy, build, game.save())
    const restored = createSession(build, { state: await readSave(copy, build) })
    assert.deepEqual(restored.save().world, game.save().world)
    assert.deepEqual(restored.save().journal, game.save().journal)
  })
}

test('Мост · точный снимок 0.9.0 продолжает путь, в новом проекте видна цель, секреты закрыты', async t => {
  const out = await folder(t)
  const source = await illustrated('crossing')
  await exportLegacy090(out, 'crossing', source)
  const old = buildProject(await importProject(join(out, 'legacy', '0.9.0', 'crossing.npprj')))
  assert.equal(old.version, '1.0.2')
  const slot = join(out, 'дорога.npsave')
  await writeFile(slot, JSON.stringify(saves.crossing) + '\n', { flag: 'wx' })
  const fresh = buildProject(source)
  await assert.rejects(readSave(slot, fresh), { code: 'BUILD_MISMATCH' })
  const game = createSession(old, { state: await readSave(slot, old) })
  assert.deepEqual(game.save(), saves.crossing.value)
  send(game, 'gm', { kind: 'assign', player: 'one', actor: 'ira' })
  const step = send(game, 'one', { kind: 'action', action: 'Идти', actor: 'ira', args: { x: 3, y: 2 } })
  assert.deepEqual(step.entities.ira.position, { x: 3, y: 2 })
  assert.ok(!Object.hasOwn(step.entities.ira.fields, 'цель'))
  const next = join(out, 'ещё шаг.npsave')
  await writeSave(next, old, game.save())
  assert.deepEqual(createSession(old, { state: await readSave(next, old) }).save().world, game.save().world)

  const current = createSession(fresh, { seed: 1 })
  send(current, 'gm', { kind: 'assign', player: 'one', actor: 'ira' })
  const player = current.view('one')
  assert.equal(player.entities.ira.fields.цель, 'Сбейте щит гоблина')
  assert.equal(player.entities.ira.fields.берег, 'shore')
  for (const other of [current.view('two').entities.ira, player.entities.lev]) {
    assert.ok(!Object.hasOwn(other.fields, 'берег'))
    assert.ok(!Object.hasOwn(other.fields, 'цель'))
  }
  assert.doesNotMatch(JSON.stringify(player), /Тайный брод|секрет|отступил/)
  for (const name of ['настил', 'фигуры']) assert.ok(!Object.hasOwn(player.entities.shore.fields, name))
})

for (const flare of [false, true]) {
  const name = flare ? 'expedition-signal' : 'expedition'
  test('Вахта видна обоим игрокам, личная вещь видна только владельцу · ' + name, async t => {
    const out = await folder(t)
    const source = await illustrated('expedition')
    await exportLegacy090(out, 'expedition', source)
    const old = buildProject(await importProject(join(out, 'legacy', '0.9.0', name + '.npprj')))
    assert.equal(old.version, flare ? '1.1.2' : '1.0.2')
    const build = buildProject(flare ? signalEdition(source) : source)
    const start = createSession(build)
    function joinPlayers(table) {
      send(table, 'gm', { kind: 'assign', player: 'one', actor: 'ira' })
      send(table, 'gm', { kind: 'assign', player: 'two', actor: 'lev' })
    }
    function checkWatch(table, owner) {
      for (const [user, hero] of [['one', 'ira'], ['two', 'lev']]) {
        const view = table.view(user)
        assert.equal(!!view.entities.glass, hero === owner)
        if (hero !== owner) assert.ok(!/латунный визир/i.test(JSON.stringify(view)))
        const rows = view.entities[hero].panels.flatMap(panel => panel.rows)
        const watch = rows.find(row => row.title === 'Вахта на тракте')
        assert.deepEqual(watch?.fields, ['час', 'помеха'])
        assert.match(watch.text, /каждые пять единиц времени/)
      }
    }
    joinPlayers(start)
    checkWatch(start, 'lev')
    const give = { kind: 'action', action: 'Отдать', actor: 'lev', args: { цель: 'glass' } }
    send(start, 'two', give)
    checkWatch(start, 'ira')
    assert.equal(build.version, flare ? '1.1.3' : '1.0.3')
    const slot = join(out, name + '.npsave')
    await writeSave(slot, build, start.save())
    const restored = createSession(build, { state: await readSave(slot, build) })
    joinPlayers(restored)
    checkWatch(restored, 'ira')
    const prior = createSession(old)
    joinPlayers(prior)
    send(prior, 'two', give)
    const legacy = join(out, 'старая партия.npsave')
    await writeSave(legacy, old, prior.save())
    await assert.rejects(readSave(legacy, build), { code: 'BUILD_MISMATCH' })
    const resumed = createSession(old, { state: await readSave(legacy, old) })
    joinPlayers(resumed)
    assert.equal(resumed.view('one').entities.glass.fields.хозяин, 'ira')
    send(resumed, 'one', { ...give, actor: 'ira' })
    assert.ok(resumed.view('two').entities.glass)
  })
}

// Captured with Engine and Project from a7c872f (0.9.0), seed 1. Each GM
// played one action. These include the original session IDs and receipts,
// before journal entries gained disclosure metadata.
const saves = {
  crossing: {
    "kind": "np-save",
    "format": 1,
    "checksum": "846a00ab8abf87b1082dca95c7c72ea1360a397436ab669dab850590188e9b54",
    "value": {
      "version": 1,
      "buildId": "cdb9b5e8cc9fe29da794a6d5bc15dc8cab9db07a01f81d85c12bd63fdf8ad742",
      "revision": 1,
      "time": 0,
      "scene": "bridge",
      "mode": "Travel",
      "roster": [
        "ira",
        "lev"
      ],
      "paused": false,
      "modeAccess": true,
      "turns": {
        "mode": "free",
        "participants": [
          "ira",
          "lev"
        ],
        "order": [],
        "current": null,
        "round": 0
      },
      "assignments": {},
      "pending": [],
      "hidden": [],
      "journal": [
        {
          "revision": 1,
          "kind": "action",
          "text": "Ира — Идти",
          "user": "gm",
          "command": {
            "sessionId": "6fe15a36-b12f-4ec0-a402-80801dacf592",
            "revision": 0,
            "requestId": 1,
            "kind": "action",
            "action": "Идти",
            "actor": "ira",
            "args": {
              "x": 2,
              "y": 2
            }
          },
          "receipts": [
            {
              "changes": [
                {
                  "id": "ira",
                  "field": "x",
                  "before": 1,
                  "after": 2
                }
              ],
              "recomputed": [
                "ira.x"
              ],
              "warnings": [],
              "rolls": [],
              "log": [],
              "events": [
                {
                  "id": "ira",
                  "field": "x",
                  "before": 1,
                  "after": 2,
                  "value": null,
                  "name": "change"
                }
              ],
              "suppressed": []
            },
            {
              "changes": [],
              "recomputed": [],
              "warnings": [],
              "rolls": [],
              "log": [],
              "events": [
                {
                  "id": "ira",
                  "field": "",
                  "before": null,
                  "after": null,
                  "value": null,
                  "name": "дорога"
                }
              ],
              "suppressed": []
            }
          ],
          "refs": [
            "ira",
            "shore"
          ],
          "motion": {
            "from": {
              "x": 1,
              "y": 2
            },
            "path": [
              {
                "x": 2,
                "y": 2
              }
            ]
          },
          "public": {
            "revision": 1,
            "text": "Ира — Идти",
            "kind": "action",
            "actor": "ira",
            "action": "Идти"
          }
        }
      ],
      "world": {
        "entities": {
          "ira": {
            "type": "Путник",
            "fields": {
              "x": 2,
              "y": 2,
              "запас": 4,
              "силы": 4,
              "урон": 2
            },
            "relations": {
              "берег": "shore"
            }
          },
          "lev": {
            "type": "Путник",
            "fields": {
              "x": 1,
              "y": 3,
              "запас": 4,
              "силы": 4,
              "урон": 2
            },
            "relations": {
              "берег": "shore"
            }
          },
          "goblin": {
            "type": "Страж",
            "fields": {
              "x": 6,
              "y": 2,
              "прочность": 6,
              "щит": 6,
              "секрет": "Тайный брод у старой мельницы"
            }
          },
          "panel": {
            "type": "Фонарь",
            "fields": {
              "x": 9,
              "y": 2,
              "горит": false
            }
          },
          "shore": {
            "type": "Берег",
            "fields": {
              "настил": [
                [1,1,1,0,0,0,0,1,1,1,1],
                [1,1,2,1,0,0,1,1,0,1,1],
                [1,1,1,1,1,1,1,1,1,1,1],
                [1,1,1,1,1,1,1,1,1,1,1],
                [1,0,1,1,0,0,1,2,1,0,1],
                [1,1,1,0,0,0,0,1,1,1,1]
              ]
            },
            "relations": {
              "фигуры": [
                "ira",
                "lev",
                "goblin",
                "panel"
              ],
              "страж": "goblin",
              "фонарь": "panel"
            }
          }
        },
        "seed": 1
      }
    }
  },
  arena: {
    kind: 'np-save', format: 1, checksum: 'd9e0cd7d861f183c5fd02db9a4cb27379dde30e4ba59881a846744fd10bf5326',
    value: {
      version: 1, buildId: '519942e3ba9356d844625e52c007a3427fa25b209da70f0505d9778f9f7367fa', revision: 1,
      time: 0, scene: 'arena', mode: 'Fight', roster: ['ira', 'lev'], paused: false, modeAccess: true,
      turns: { mode: 'turns', participants: ['ira'], order: ['ira'], current: 'ira', round: 1 },
      assignments: {}, pending: [], hidden: [],
      journal: [
        {
          revision: 1, kind: 'action', text: 'Ира — Выстрел', user: 'gm',
          command: {
            revision: 0, sessionId: '735f5721-1b29-4a1b-a365-8d1960d68b2d', requestId: 1, kind: 'action',
            actor: 'ira', action: 'Выстрел', args: { цель: 'lev' },
          },
          receipts: [
            {
              changes: [
                { id: 'ira', field: 'силы', before: 100, after: 72 },
                { id: 'ira', field: 'стрелы', before: 4, after: 3 },
                { id: 'ira', field: 'приём', before: 'Атак пока нет', after: 'Выстрел' },
                { id: 'ira', field: 'шанс', before: 0, after: 74 },
                { id: 'ira', field: 'исход', before: '—', after: 'Промах' },
                { id: 'ira', field: 'бросок', before: 0, after: 53 },
                { id: 'ira', field: 'защитаЦели', before: 0, after: 20 },
                { id: 'ira', field: 'кость', before: 0, after: 6 },
                { id: 'ira', field: 'мощность', before: 0, after: 27 },
                { id: 'ira', field: 'урон', before: 0, after: 21 },
                { id: 'ira', field: 'исход', before: 'Промах', after: 'Попадание' },
                { id: 'lev', field: 'здоровье', before: 98, after: 77 },
              ],
              recomputed: [
                'ira.силы', 'ira.стрелы', 'ira.совет', 'ira.приём', 'ira.шанс', 'ira.исход', 'ira.бросок',
                'ira.защитаЦели', 'ira.кость', 'ira.мощность', 'ira.урон', 'ira.исход', 'lev.здоровье',
                'ring.итог',
              ],
              warnings: [],
              rolls: [{ sides: 100, dice: [53], bonus: 0, total: 53 }, { sides: 6, dice: [6], bonus: 0, total: 6 }],
              log: [
                'Ира • Выстрел • силы − 28 • стрел в колчане 3 • дистанция 6 • d100 53 • порог 74',
                'Попадание • база 21 + d6 6 = 27 • броня, % 20 • урон 21 • Лев • здоровье 77',
              ],
              events: [
                { id: 'ira', field: 'силы', before: 100, after: 72, value: null, name: 'change' },
                { id: 'ira', field: 'стрелы', before: 4, after: 3, value: null, name: 'change' },
                { id: 'ira', field: '', before: null, after: null, value: 'Выстрел', name: 'Атака' },
                {
                  id: 'ira', field: 'приём', before: 'Атак пока нет', after: 'Выстрел', value: null,
                  name: 'change',
                },
                { id: 'ira', field: 'шанс', before: 0, after: 74, value: null, name: 'change' },
                { id: 'ira', field: 'исход', before: '—', after: 'Промах', value: null, name: 'change' },
                { id: 'ira', field: 'бросок', before: 0, after: 53, value: null, name: 'change' },
                { id: 'ira', field: 'защитаЦели', before: 0, after: 20, value: null, name: 'change' },
                { id: 'ira', field: 'кость', before: 0, after: 6, value: null, name: 'change' },
                { id: 'ira', field: 'мощность', before: 0, after: 27, value: null, name: 'change' },
                { id: 'ira', field: 'урон', before: 0, after: 21, value: null, name: 'change' },
                { id: 'ira', field: 'исход', before: 'Промах', after: 'Попадание', value: null, name: 'change' },
                { id: 'lev', field: 'здоровье', before: 98, after: 77, value: null, name: 'change' },
              ],
              suppressed: [],
            },
          ],
          refs: ['ira', 'lev'],
          public: { revision: 1, text: 'Ира — Выстрел', kind: 'action', actor: 'ira', action: 'Выстрел' },
        },
      ],
      world: {
        entities: {
          ira: {
            type: 'Искра',
            fields: {
              x: 4, y: 7, имя: 'Ира', уровень: 2, сила: 5, ловкость: 7, разум: 6, харизма: 4, восприятие: 5,
              вера: 4, менталика: 5, клинок: 5, лук: 4, пластины: 10, здоровье: 95, силы: 72, фокус: 30,
              стрелы: 3, жребий: 13, инициатива: 25, ценаУдара: 24, ценаСтрелы: 28, закрыт: false,
              горит: false, приём: 'Выстрел', шанс: 74, бросок: 53, кость: 6, мощность: 27, защитаЦели: 20,
              урон: 21, откат: 0, ожог: 0,
            },
            relations: { поле: 'ring', противник: 'lev' },
            statuses: { Поединок: { stacks: 1, remaining: null } },
          },
          lev: {
            type: 'Страж',
            fields: {
              x: 10, y: 7, имя: 'Лев', уровень: 2, сила: 7, ловкость: 5, разум: 5, харизма: 4, восприятие: 5,
              вера: 3, менталика: 5, клинок: 5, лук: 3, пластины: 15, здоровье: 77, силы: 100, фокус: 25,
              стрелы: 4, жребий: 1, инициатива: 11, ценаУдара: 24, ценаСтрелы: 28, закрыт: false,
              горит: false, приём: 'Атак пока нет', шанс: 0, бросок: 0, кость: 0, мощность: 0, защитаЦели: 0,
              урон: 0, тактика: 'Атака', выбор: 0, отступал: false,
            },
            relations: { поле: 'ring', противник: 'ira' },
            statuses: { Поединок: { stacks: 1, remaining: null } },
          },
          ring: {
            type: 'Ринг',
            fields: {
              плитки: [
                [2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2],
                [2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2],
                [2, 1, 1, 2, 2, 1, 1, 1, 1, 1, 2, 2, 1, 1, 2],
                [2, 1, 2, 2, 1, 1, 1, 1, 1, 1, 1, 2, 2, 1, 2],
                [2, 1, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 1, 2],
                [2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2],
                [2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2],
                [2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2],
                [2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2],
                [2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2],
                [2, 1, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2, 1, 2],
                [2, 1, 2, 2, 1, 1, 1, 1, 1, 1, 1, 2, 2, 1, 2],
                [2, 1, 1, 2, 2, 1, 1, 1, 1, 1, 2, 2, 1, 1, 2],
                [2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2],
                [2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2],
              ],
              раунд: 1, предел: 12, судьи: false, автобой: true,
            },
            relations: { ира: 'ira', лев: 'lev' },
          },
        },
        seed: 3031295957,
      },
    },
  },
  outpost: {
    kind: 'np-save', format: 1, checksum: '8cf985f528adee8fc37447323096cd1ddf219ba2d3fca93178a4015230a36d7a',
    value: {
      version: 1, buildId: '4534ac07a0773176032db8dec6ad837825d1a8aa2ad6d41b97103a0927c6440b', revision: 1,
      time: 0, scene: 'outpost', mode: 'Fight', roster: ['ira', 'lev'], paused: false, modeAccess: true,
      turns: { mode: 'turns', participants: ['ira', 'lev'], order: ['ira', 'lev'], current: 'ira', round: 1 },
      assignments: {}, pending: [], hidden: [],
      journal: [
        {
          revision: 1, kind: 'action', text: 'Ира — Залп', user: 'gm',
          command: {
            revision: 0, sessionId: '767c9959-1a10-4d81-9b46-d6719afde750', requestId: 1, kind: 'action',
            actor: 'ira', action: 'Залп', args: { цели: ['scout', 'thrower'] },
          },
          receipts: [
            {
              changes: [
                { id: 'ira', field: 'силы', before: 3, after: 1 },
                { id: 'ira', field: 'шум', before: 0, after: 2 },
                { id: 'ira', field: 'угроза', before: 0, after: 2 },
                { id: 'scout', field: 'здоровье', before: 8, after: 5 },
                { id: 'thrower', field: 'здоровье', before: 9, after: 6 },
              ],
              recomputed: [
                'ira.силы', 'ira.статус', 'ira.шум', 'ira.угроза', 'scout.здоровье', 'scout.жив',
                'thrower.здоровье', 'thrower.жив',
              ],
              warnings: [], rolls: [],
              log: ['Ира • залп → Разведчик • урон 3', 'Ира • залп → Метатель • урон 3'],
              events: [
                { id: 'ira', field: 'силы', before: 3, after: 1, value: null, name: 'change' },
                { id: 'ira', field: 'шум', before: 0, after: 2, value: null, name: 'change' },
                { id: 'ira', field: 'угроза', before: 0, after: 2, value: null, name: 'change' },
                { id: 'scout', field: 'здоровье', before: 8, after: 5, value: null, name: 'change' },
                { id: 'thrower', field: 'здоровье', before: 9, after: 6, value: null, name: 'change' },
              ],
              suppressed: [],
            },
          ],
          refs: ['ira', 'scout', 'thrower'],
          public: { revision: 1, text: 'Ира — Залп', kind: 'action', actor: 'ira', action: 'Залп' },
        },
      ],
      world: {
        entities: {
          ira: {
            type: 'Стрелок',
            fields: {
              x: 2, y: 2, имя: 'Ира', запас: 12, здоровье: 12, скорость: 6, запасСил: 3, силы: 1,
              дальность: 6, шум: 2, монеты: 0, блоки: 0, ранен: false, бинты: 2,
            },
            relations: { пост: 'post', напарник: 'lev', товарищи: ['ira', 'lev'], цели: ['scout', 'thrower', 'reserve'] },
          },
          lev: {
            type: 'Защитник',
            fields: {
              x: 3, y: 4, имя: 'Лев', запас: 14, здоровье: 14, скорость: 5, запасСил: 3, силы: 3,
              дальность: 5, шум: 0, монеты: 0, блоки: 0, ранен: false, щиты: 1,
            },
            relations: { пост: 'post', напарник: 'ira', товарищи: ['ira', 'lev'], цели: ['scout', 'thrower', 'reserve'] },
            statuses: { Вахта: { stacks: 1, remaining: null } },
          },
          scout: {
            type: 'Противник',
            fields: {
              x: 5, y: 2, имя: 'Разведчик', запас: 8, здоровье: 5, скорость: 5, вышел: true, ранит: false,
              сила: 3, цель: '—', дистанция: 0, опасность: 0, урон: 0,
            },
            relations: { пост: 'post' },
          },
          thrower: {
            type: 'Противник',
            fields: {
              x: 4, y: 4, имя: 'Метатель', запас: 9, здоровье: 6, скорость: 4, вышел: true, ранит: true,
              сила: 3, цель: '—', дистанция: 0, опасность: 0, урон: 0,
            },
            relations: { пост: 'post' },
          },
          reserve: {
            type: 'Противник',
            fields: {
              x: 8, y: 3, имя: 'Резервист', запас: 9, здоровье: 9, скорость: 6, вышел: false, ранит: false,
              сила: 4, цель: '—', дистанция: 0, опасность: 0, урон: 0,
            },
            relations: { пост: 'post' },
          },
          post: {
            type: 'Пост',
            fields: {
              настил: [
                [1, 1, 1, 1, 1, 1, 1, 1, 1],
                [1, 1, 1, 0, 1, 0, 1, 1, 1],
                [1, 1, 1, 1, 1, 1, 1, 1, 1],
                [1, 1, 1, 1, 1, 1, 1, 1, 1],
                [1, 1, 1, 1, 1, 1, 1, 1, 1],
                [1, 1, 1, 0, 1, 0, 1, 1, 1],
                [1, 1, 1, 1, 1, 1, 1, 1, 1],
              ],
              раунд: 1, лимит: 6, аптечка: true, попытка: false, ушли: false, прорыв: false, выплачено: false,
              ходОтряда: 0, погоня: 0, бросокОтряда: 0, бросокПогони: 0,
            },
            relations: { отряд: ['ira', 'lev'], враги: ['scout', 'thrower', 'reserve'], резерв: 'reserve' },
          },
        },
        seed: 1,
      },
    },
  },
}
