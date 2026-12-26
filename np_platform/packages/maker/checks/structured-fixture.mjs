import { newProject } from '../model.js'

// Пример из справки NP Script о типах с заказом, который можно принять в пробе.
export function workshop() {
  const source = newProject('Доставка из мастерской', 'workshop')
  source.rules.enums = { Режим: ['Доступен', 'Занят'] }
  source.rules.structs = {
    Адрес: { город: 'String', комната: 'Number?' },
    Заявка: { адрес: 'Адрес', срочно: 'Boolean', режим: 'Режим', примечание: 'String?', метки: 'Set<String>' },
  }
  source.rules.types.Цех = {
    fields: {
      адрес: { type: 'Адрес', default: { город: 'Омск' } },
      город: { type: 'String', calc: 'self.адрес.город' },
      метки: { type: 'Set<String>' },
      вес: { type: 'List<Number>' },
      тарифы: { type: 'Map<String,Number>', default: { ночь: 6 } },
    },
    actions: {
      Принять: {
        params: { куда: 'Адрес', пометки: 'Set<String>', груз: 'List<Number>', цены: 'Map<String,Number>' },
        do: ['self.адрес = куда', 'self.метки = пометки', 'self.вес = груз', 'self.тарифы = цены',
          "log('Отправка', self.город)"],
      },
    },
  }
  source.campaign.entities.цех_1 = { type: 'Цех' }
  source.campaign.scene.participants = ['цех_1']
  return source
}
