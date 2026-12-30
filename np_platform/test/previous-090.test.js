import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { library } from '../desktop/catalog.js'
import { example } from '../desktop/examples.js'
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

test('В каталог 0.9.0 попадают только «Арена» и «Заслон», с прежними именами и порядком портретов', async t => {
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
  assert.deepEqual((await readdir(dir)).sort(), ['arena.npprj', 'outpost.npprj'])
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

// Captured with Engine and Project from a7c872f (0.9.0), seed 1. Each GM
// played one action. These include the original session IDs and receipts,
// before journal entries gained disclosure metadata.
const saves = {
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
