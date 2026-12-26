// A granted action transfers the key while its referring actor remains self.
export const longName = 'максимальноДлиннаяПодписьПоказателяДляПроверкиШириныОкнаРедактораПоследствий'
export const params = { цель: 'Разведчик', число: 'Number' }

export function exampleRule(commands = []) {
  return {
    name: 'Смена дозора', version: '1.0.0',
    types: {
      Путник: {
        fields: {
          силы: { default: 4, min: 0 }, запас: 2, готов: true, снято: 0, получено: 0,
          записка: { type: 'String', default: '' }, итог: { calc: 'self.силы + self.запас' },
          [longName]: 1,
        },
        relations: { напарник: 'Путник?', отряд: 'Set<Путник>' },
        statuses: {
          Дозор: { duration: 3, maxStacks: 3, on_expire: ['self.снято += 1'] },
        },
        triggers: { Ответ: { event: 'Прибытие', do: ['self.получено += event.value'] } },
      },
      Разведчик: { extends: 'Путник', fields: { зрение: 1 } },
      Ключ: {
        fields: { заряд: 3 }, relations: { владелец: 'Путник?' }, grantTo: 'владелец',
        grants: { Передать: { params, do: commands } },
      },
    },
    entities: {
      ира: { type: 'Путник', relations: { напарник: 'лев' } },
      лев: { type: 'Разведчик' },
      ключ: { type: 'Ключ', relations: { владелец: 'ира' } },
    },
  }
}

export function original() {
  return [
    '  self.силы  += (1)   ',
    { let: { подпись: "'self.силы'" }, do: ["log(подпись, 'привет')"] },
    { for_each: 'self.отряд', as: 'участник', do: ['участник.силы += 2'] },
    { log: ['self.силы', { var: 'self.силы' }] },
    { if: ' self.готов   == true ', then: ['  source.заряд  -=  1 '] },
  ]
}
