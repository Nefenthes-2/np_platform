import { readFile } from 'node:fs/promises'
import { fromScript } from '../packages/project/index.js'
import { library } from './catalog.js'
import { signalEdition } from './signal-demo.js'

export function sampleFor(key) {
  if (key === 'expedition') return { label: 'Пример с ракетницей', create: signalEdition }
}

const location = file => new URL('../examples/' + file, import.meta.url)

async function illustrated(doc, makePortrait, portraits, portraitRoot) {
  if (makePortrait) {
    for (const [id, key] of Object.entries(portraits)) {
      doc.assets[key] ??= await makePortrait(key + '.png', await readFile(new URL(key + '.png', portraitRoot)))
      doc.campaign.ui.entities[id].portrait = key
    }
  }
  return doc
}

export async function example(key, makePortrait, portraitRoot = location('art/')) {
  const story = library.find(row => row.key === key)
  if (!story) throw new Error('В библиотеке нет такого примера.')
  const data = JSON.parse(await readFile(location(story.file), 'utf8'))
  if (key === 'tidegate') {
    // Keep the editable rules readable in Git. Like the portraits, the two
    // illustrations travel inside the exported project, with no external URL.
    const scene = data.campaign.scene
    for (const [map, id, name, mime] of [
      [scene.map, 'riverArt', 'tidegate-river.png', 'image/png'],
      [scene.atlas.boards.court.map, 'courtArt', 'tidegate-court.jpg', 'image/jpeg'],
    ]) {
      data.assets[id] = { name, mime, data: (await readFile(location('art/' + name))).toString('base64') }
      map.background = id
    }
  }
  if (story.file.endsWith('.json'))
    return illustrated(data, makePortrait, story.portraits, portraitRoot)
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
  doc.version = '0.1.1'
  doc.description = 'Человек, гоблин и бармен. Сблизьтесь и атакуйте. В бою у каждого четыре очка действия за ход. В путешествии доступен только шаг, очки сразу вернутся.'
  const pieces = data.entities.pub.relations.fighters
  doc.campaign.scene = {
    id: 'pub', mode: 'turns', participants: pieces, hidden: [], turnStart: 'turn_start',
    modes: { Travel: { flow: 'free', actions: ['Move.Walk'], movement: ['Move.Walk'],
      stepStart: 'turn_start', stepEnd: 'turn_start' } },
    map: { x: 'x', y: 'y', terrain: { id: 'pub', field: 'tiles' }, pieces },
  }
  doc.campaign.ui = {
    entities: {
      human: { label: 'Человек' }, goblin: { label: 'Гоблин' },
      bartender: { label: 'Бармен' }, pub: { label: 'Таверна' },
    },
    actions: {
      'Move.Walk': { label: 'Шаг', input: { kind: 'cell', x: 'x', y: 'y' }, icon: 'route', hint: 'Цена зависит от настила. В путешествии очки вернутся после шага, в бою — в начале следующего хода.' },
      'Attack.Punch': { label: 'Удар', input: { kind: 'entity', param: 'target' }, icon: 'sword', hint: 'Выберите соседа на ногах.' },
      'Attack.Bite': { label: 'Укус', input: { kind: 'entity', param: 'target' }, icon: 'fire', hint: 'Сблизьтесь с целью до одной клетки.' },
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
  return illustrated(doc, makePortrait, story.portraits, portraitRoot)
}

export function emptyProject(id) {
  return {
    format: 1, id, name: 'Новая кампания', version: '1.0.0',
    rules: { name: 'Новые правила', version: '1.0.0', types: {} }, packs: [], assets: {},
    campaign: { entities: {}, ui: { actions: {}, fields: {}, entities: {} },
      scene: { id: 'start', mode: 'free', participants: [], turnStart: null, hidden: [], map: null } },
  }
}
