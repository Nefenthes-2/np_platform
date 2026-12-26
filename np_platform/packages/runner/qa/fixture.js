export function gameBuild() {
  const tiles = [[1, 1, 0, 1, 1], [1, 2, 1, 1, 1], [1, 1, 1, 1, 1]]
  const script = {
    name: 'Пробная вахта', version: '1.0.0',
    types: {
      Техник: {
        fields: { x: 0, y: 1, силы: { default: 4, min: 0 }, лимит: 4, код: 8197, секрет: 1743 },
        actions: {
          Шаг: {
            params: { x: 'Number', y: 'Number' },
            when: 'abs(x - self.x) + abs(y - self.y) == 1',
            cost: { силы: 'x == 1 && y == 1 ? 2 : 1' },
            do: ['self.x = x', 'self.y = y'],
          },
        },
      },
      Ключ: {
        relations: { owner: 'Техник' }, grantTo: 'owner',
        grants: {
          Передать: { params: { кому: 'Техник' }, when: 'abs(кому.x-self.x) + abs(кому.y-self.y) == 1',
            cost: { силы: 1 }, do: ['source.owner = кому'] },
          Включить: { params: { цель: 'Щит' }, cost: { силы: 2 },
            when: 'abs(цель.x-self.x) + abs(цель.y-self.y) == 1 && цель.готовность < 2',
            do: ['цель.готовность += 1'] },
        },
      },
      Щит: { fields: { x: 4, y: 1, готовность: 0, цель: 2, свет: { type: 'Boolean', calc: 'self.готовность == 2' } } },
    },
    entities: {
      ира: { type: 'Техник' }, лев: { type: 'Техник', fields: { x: 3 } },
      щит: { type: 'Щит' }, ключ: { type: 'Ключ', relations: { owner: 'ира' } },
      тайник: { type: 'Щит' },
    },
  }
  return {
    id: 'fixture.1', name: script.name, script,
    scene: { id: 'маяк', mode: 'turns', participants: ['ира', 'лев'], hidden: ['тайник'], turnStart: null,
      map: { x: 'x', y: 'y', terrain: tiles, pieces: ['ира', 'лев', 'щит'] } },
    ui: {
      entities: { ира: { label: 'Ира', portrait: 'lamp' }, лев: { label: 'Лев' },
        тайник: { label: 'Запасная линза', portrait: 'private' } },
      fields: { Техник: { секрет: { visibility: 'gm' }, код: { visibility: 'owner' }, силы: { maxField: 'лимит' } },
        Щит: { готовность: { maxField: 'цель' } } },
      actions: {
        Шаг: { label: 'Пройти', input: { kind: 'cell', x: 'x', y: 'y' } },
        Передать: { label: 'Передать ключ', input: { kind: 'entity', param: 'кому' } },
        Включить: { label: 'Настроить', input: { kind: 'entity', param: 'цель' } },
      },
    },
    assets: { lamp: { mime: 'image/png', data: 'YWJj' }, private: { mime: 'image/gif', data: 'eHl6' } },
  }
}

