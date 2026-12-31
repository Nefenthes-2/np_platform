import { inlineEnglish } from '../../shared/inline-name.js'
import { npcEnglish } from '../../shared/npc-names.js'
import { numberEditEnglish } from '../../shared/number-edit.js'

export default {
  ...numberEditEnglish,
  ...npcEnglish,
  ...inlineEnglish,
  'Сначала примените правку или закройте Мастерскую.': 'Apply your current edit or close the workshop first.',
  'Проверьте имена всех экземпляров.': 'Check the names of all copies.',
  'Правила ограничивают начальное значение «{field}».': 'The rules limit the starting value of “{field}”.',
  'Примеры на карте': 'Examples on the map',
  'Значение изменилось. Проверьте результат и снова нажмите «Изменить».': 'The value changed. Review the result and click “Change” again.',
  'Выберите числовое поле.': 'Select a numeric field.',
  'Правило изменило результат. Проверьте ограничения поля и эффекты.': 'A rule changed the result. Check the field limits and effects.',
  '+5, -7, *2, /3 · =-7 задаёт число': '+5, -7, *2, /3 · =-7 sets a number',
  'Изменение числа': 'Number change',
}
