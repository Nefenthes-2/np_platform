import { readFile } from 'node:fs/promises'
import { fromScript } from '../packages/project/index.js'

const files = {
  crossing: 'crossing.json',
  lighthouse: 'lighthouse.json',
  barfight: 'barfight.npscript',
  workshop: 'workshop.npscript',
}
const location = file => new URL('../examples/' + file, import.meta.url)

async function illustrated(doc, makePortrait, ids, portraitRoot) {
  if (makePortrait) {
    for (const id of ids) {
      doc.assets[id] = await makePortrait(id + '.png', await readFile(new URL(id + '.png', portraitRoot)))
      doc.campaign.ui.entities[id].portrait = id
    }
  }
  return doc
}

export async function example(key, makePortrait, portraitRoot = location('art/')) {
  if (!Object.hasOwn(files, key)) throw new Error('В библиотеке нет такого примера.')
  const data = JSON.parse(await readFile(location(files[key]), 'utf8'))
  if (key === 'crossing')
    return illustrated(data, makePortrait, ['ira', 'lev', 'goblin', 'panel'], portraitRoot)
  if (key === 'lighthouse') {
    // Иллюстрации для поставки хранятся отдельно, чтобы JSON было удобно читать.
    // При экспорте у проекта уже есть всё внутри, как у любого авторского проекта.
    return illustrated(data, makePortrait, ['ira', 'lev', 'panel'], portraitRoot)
  }
  const doc = fromScript(data)
  if (key === 'workshop') {
    doc.description = 'Мастерская без карты. Действие «Работа.Показать» даёт пропуск. Передайте его другому мастеру через поле owner.'
    doc.campaign.scene.participants = ['а', 'б']
    doc.campaign.ui = {
      entities: { а: { label: 'Мастер А' }, б: { label: 'Мастер Б' }, карта: { label: 'Пропуск' } },
      actions: { 'Работа.Показать': { label: 'Показать пропуск' } },
    }
    return doc
  }
  doc.description = 'Человек, гоблин и бармен. Сблизьтесь и атакуйте. У каждого по четыре очка действия за ход.'
  const pieces = data.entities.pub.relations.fighters
  doc.campaign.scene = {
    id: 'pub', mode: 'turns', participants: pieces, hidden: [], turnStart: 'turn_start',
    map: { x: 'x', y: 'y', terrain: { id: 'pub', field: 'tiles' }, pieces },
  }
  doc.campaign.ui = {
    entities: {
      human: { label: 'Человек' }, goblin: { label: 'Гоблин' },
      bartender: { label: 'Бармен' }, pub: { label: 'Таверна' },
    },
    actions: {
      'Move.Walk': { label: 'Шаг', input: { kind: 'cell', x: 'x', y: 'y' } },
      'Attack.Punch': { label: 'Удар', input: { kind: 'entity', param: 'target' } },
      'Attack.Bite': { label: 'Укус', input: { kind: 'entity', param: 'target' } },
    },
    fields: {
      Animate: {
        HP: { label: 'Здоровье', maxField: 'HP_max' }, AP: { label: 'Действия', maxField: 'AP_max' },
        STR: { label: 'Сила' }, ATK: { label: 'Атака' },
        HP_max: { label: 'Предел здоровья' }, AP_max: { label: 'Предел действий' },
        bar: { label: 'Место' }, standing: { label: 'На ногах' },
      },
      Human: { ALC: { label: 'Множитель удара' } },
      Bar: { tiles: { label: 'Покрытие', visibility: 'gm' }, fighters: { label: 'Участники' } },
    },
  }
  return illustrated(doc, makePortrait, pieces, portraitRoot)
}

export function emptyProject(id) {
  return {
    format: 1, id, name: 'Новая кампания', version: '1.0.0',
    rules: { name: 'Новые правила', version: '1.0.0', types: {} }, packs: [], assets: {},
    campaign: { entities: {}, ui: { actions: {}, fields: {}, entities: {} },
      scene: { id: 'start', mode: 'free', participants: [], turnStart: null, hidden: [], map: null } },
  }
}
