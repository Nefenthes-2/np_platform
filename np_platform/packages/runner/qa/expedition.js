import { gameBuild } from './fixture.js'

// Искусственный проект. На старте оба техника и щит стоят в центре.
// Скрытый тайник и дальний маячок имеют разные права видимости.
export function expeditionBuild() {
  const build = gameBuild()
  build.name = 'Карта полигона'
  build.id = 'fixture.expedition'
  const { entities, types } = build.script
  entities.ира.fields = { x: 64, y: 48 }
  entities.лев.fields = { x: 61, y: 50 }
  entities.щит.fields = { x: 68, y: 48 }
  entities.маячок = { type: 'Щит', fields: { x: 106, y: 74 } }
  delete types.Техник.actions.Шаг.cost
  types.Техник.actions.Манёвр = { ...types.Техник.actions.Шаг, cost: { силы: 1 } }
  build.scene.mode = 'Travel'
  build.scene.modes = {
    Travel: { flow: 'free', actions: ['Шаг','Передать','Включить'], movement: ['Шаг'], to: ['Fight'] },
    Fight: { flow: 'turns', actions: ['Манёвр','Передать'], movement: ['Манёвр'], to: ['Travel'] },
  }
  build.ui.actions.Манёвр = { ...build.ui.actions.Шаг, label: 'Манёвр' }
  build.ui.actions.Шаг.hint = 'По горизонтали и вертикали'
  build.ui.entities.щит = { label: 'Калибратор', portrait: 'meter' }
  build.ui.entities.маячок = { label: 'Дальняя антенна', portrait: 'distant' }
  build.ui.entities.лев.portrait = 'lev'
  build.assets.meter = { mime: 'image/png', data: 'YW50ZW5uYQ==' }
  build.assets.distant = { mime: 'image/png', data: 'ZmFyYXlheQ==' }
  build.assets.lev = { mime: 'image/png', data: 'c2NvdXQ=' }
  const map = build.scene.map
  map.pieces.push('маячок')
  map.fog = { radius: 6 }
  const legend = {
    A: { label: 'Луг', kind: 'grass' },
    B: { label: 'Роща', kind: 'forest', opaque: true },
    C: { label: 'Утёс', kind: 'rock' },
    D: { label: 'Река', kind: 'water', opaque: false },
    E: { label: 'Тракт', kind: 'road' },
    F: { label: 'Песок', kind: 'sand' },
    G: { label: 'Топь', kind: 'marsh' },
    H: { label: 'Дальняя наледь', kind: 'snow', color: '#b0ddf8' },
    I: { label: 'Настил', kind: 'floor' },
    J: { label: 'Стена', kind: 'wall' },
    K: { label: 'Мост', kind: 'bridge' },
    L: { label: 'Руины', kind: 'ruins' },
  }
  function code(x, y) {
    if (y === 48) return x === 60 ? 'K' : 'E'
    if (x === 60) return 'D'
    if (x === 59 || x === 61) return 'F'
    if (x === 64 && y === 46) return 'J'
    if (x > 64 && y < 47 && x < 69) return y === 46 && x === 67 ? 'L' : 'I'
    if (y > 70 && x > 100) return 'H'
    if (y < 44 && x < 64) return 'C'
    if (y > 50 && x < 64) return 'G'
    if (y > 49 && x > 66) return 'B'
    return 'A'
  }
  const rows = Array.from({ length: 96 }, (_, y) => Array.from({ length: 128 }, (_, x) => code(x,y)).join(''))
  map.landscape = { legend, rows }
  map.terrain = rows.map(row => [...row].map(c => 'CDJ'.includes(c) ? 0 : 'BG'.includes(c) ? 2 : 1))
  return build
}
