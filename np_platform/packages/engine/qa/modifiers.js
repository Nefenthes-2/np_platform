// Небольшая кампания для проверки ручной поправки и двух независимых точек правил.
export function modifierProject(grid = 'square') {
  return {
    format: 1, id: 'check-station', name: 'Проба связи', version: '1.0.0',
    rules: {
      grid: 'both',
      types: {
        Связист: {
          fields: {
            x: 0, y: 1, навык: 6, помехи: 17, силы: 30, отчёты: 0, сигнал: 0, принято: false,
            чутьё: { type: 'Number', calc: 'self.помехи + 1' },
          },
          actions: {
            Настроить: {
              params: { проверка: 'Number' }, when: 'проверка >= 4',
              cost: { силы: 2 }, do: ['self.сигнал = проверка + roll("d6")', 'self.отчёты += 1'],
            },
            Перехват: {
              params: { итог: 'Number', цель: 'Связист' }, when: 'цель.id != self.id',
              cost: { силы: 1 }, do: ['self.принято = итог >= 18', 'self.отчёты += 1'],
            },
            Отдохнуть: { do: ['self.силы += 2'] },
          },
        },
      },
    },
    campaign: {
      entities: { vera: { type: 'Связист' }, mark: { type: 'Связист', fields: { x: 2 } } },
      scene: {
        id: 'станция', mode: 'free', participants: ['vera', 'mark'],
        map: { grid, x: 'x', y: 'y', terrain: [[1, 1, 1], [1, 1, 1]], pieces: ['vera', 'mark'] },
      },
      ui: {
        entities: { vera: { label: 'Вера' }, mark: { label: 'Марк' } },
        fields: { Связист: { навык: { label: 'Точность' }, помехи: { visibility: 'private' }, принято: { visibility: 'private' } } },
        actions: {
          Настроить: { label: 'Настроить антенну', modifier: { field: 'навык', param: 'проверка' } },
          Перехват: { input: { kind: 'entity', param: 'цель' }, modifier: { field: 'чутьё', param: 'итог' } },
        },
      },
    },
  }
}
