import { expedition } from './expedition.js'

// На палубе и в трюме разные предметы стоят в одной клетке.
// Общие персонажи переходят вместе, у причала нет тумана.
export function ship() {
  const source = expedition()
  const { campaign: { entities, scene, ui }, rules: { types } } = source
  const grid = (x, y, cost) => Array.from({ length: y }, () => Array(x).fill(cost))
  Object.assign(entities.lev.fields, { x: 3, подготовка: 5 })
  Object.assign(entities.panel.fields, { x: 2, y: 3 })
  entities.crate = structuredClone(entities.panel)
  entities.tunnel = { type: 'Основа', fields: { пол: grid(7, 5, 2) } }
  types.Основа = { fields: { пол: { type: 'List<List<Number>>' } } }
  ui.entities.crate = { label: 'Закрытый отсек' }
  ui.entities.tunnel = { label: 'Чертёж трюма' }
  ui.entities.key.ownerField = 'owner'
  const { Станция: world, Техник: hero } = types
  Object.assign(world.fields, {
    место: { type: 'String', default: 'deck' }, время: 0,
    ещёСетка: { type: 'List<List<Number>>', default: grid(7, 5, 2) },
    сигнал: { type: 'Number', calc: 'self.ящик.готовность' },
  })
  Object.assign(world.relations, { ящик: 'Щит', первая: 'Техник', второй: 'Техник' })
  Object.assign(entities.station.relations, { ящик: 'crate', первая: 'ira', второй: 'lev' })
  world.triggers = { Часы: { event: 'час', do: ['self.время += 1'] } }
  hero.actions.Шаг.when = 'рядом(self, x, y)'
  hero.actions.Шаг.cost = { силы: 1 }
  const transfer = (board, a, b) => [
    "self.станция.место = '" + board + "'",
    'self.станция.первая.x = ' + a, 'self.станция.первая.y = 2',
    'self.станция.второй.x = ' + b, 'self.станция.второй.y = 2',
  ]
  hero.actions.Спуск = { when: "self.станция.место == 'deck'", do: transfer('hold', 1, 5) }
  hero.actions.Подъём = { when: "self.станция.место == 'hold'", do: transfer('deck', 9, 10) }
  hero.actions.Авария = { do: ["self.сигналы += roll('1d6')", ...transfer('hold', 1, 1)] }
  hero.actions.Сбой = { do: transfer('unknown', 1, 2) }
  scene.timers = [{ id: 'station', event: 'час', every: 2 }]
  scene.modes = {
    Travel: { flow: 'free', to: ['Fight'], movement: ['Шаг'] },
    Fight: { flow: 'turns', initiative: { field: 'подготовка' }, to: ['Travel'] },
  }
  scene.zones = [{ mode: 'Fight', cells: [{ x: 4, y: 1 }], participants: ['ira'] }]
  scene.atlas = {
    home: 'deck', id: 'station', field: 'место',
    boards: {
      hold: {
        label: 'Нижний трюм',
        map: {
          x: 'x', y: 'y', terrain: { id: 'tunnel', field: 'пол' }, pieces: ['ira', 'lev', 'crate'],
          fog: { radius: 2 }, landscape: {
            legend: { D: { label: 'Доски', kind: 'floor' } }, rows: Array(5).fill('DDDDDDD'),
          },
        },
        zones: [{ mode: 'Fight', cells: [{ x: 4, y: 2 }] }],
      },
      pier: {
        label: 'Причал',
        map: { x: 'x', y: 'y', terrain: grid(9, 5, 3), pieces: ['ira', 'lev'] },
      },
    },
  }
  return source
}
