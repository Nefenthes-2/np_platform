// Maker uses the Russian source directly. Runner supplies its own translator
// before opening the editor. Each instance keeps the function it received.
export function russian(source, vars) {
  if (!vars || typeof source !== 'string') return source
  return source.replace(/\{(\w+)\}/g, (original, name) =>
    Object.hasOwn(vars, name) ? String(vars[name]) : original)
}

export let templateTranslator = russian

export function setTemplateTranslator(t) {
  templateTranslator = t ?? russian
}

// Project and Engine report diagnostics in Russian. Match only their known
// messages at the boundary, leaving paths, IDs and unknown errors untouched.
const notices = [
  t => t('ожидался объект'),
  t => t('неизвестное поле'),
  t => t('недопустимый ID'),
  t => t('укажите название в одну строку без управляющих символов'),
  t => t('нужен список'),
  t => t('для сетки 5×5 укажите ровно 25 значений'),
  t => t('оставьте хотя бы один доступный сектор или задайте строке нулевой вес'),
  t => t('при нулевом весе минимум должен быть равен нулю'),
  t => t('максимум должен быть не меньше минимума'),
  t => t('ожидается true или false'),
  t => t('нужна подпись от 1 до 6 символов без пробелов по краям, переносов строк и управляющих символов'),
  t => t('нужен цвет в формате #RRGGBB, например #528740'),
  t => t('Выберите лес, руины, пещеру или чистую площадку.'),
  t => t('Выберите лес, руины или пещеру.'),
  t => t('Выберите квадратную или шестиугольную сетку.'),
  t => t('Неизвестный размер карты.'),
  t => t('Для зерна карты укажите от 1 до 64 печатных символов.'),
  t => t('Плотность должна быть целым числом от 0 до 100.'),
  t => t('Для выхода на карту выберите от 1 до 8 фигур.'),
  t => t('Не удалось разместить все точки и объекты с видимыми проходами. Расширьте выделенные сектора, уменьшите количество или выберите карту побольше.'),
]
const known = new Map(notices.map(format => [format(russian), format]))

export function templateIssue(t, detail) {
  const format = known.get(detail)
  if (format) return format(t)
  let match
  if ((match = /^не найдено «(.*)»$/su.exec(detail)))
    return t('не найдено «{id}»', { id: match[1] })
  if ((match = /^нужно целое число от (\d+) до (\d+)$/.exec(detail)))
    return t('нужно целое число от {min} до {max}', { min: match[1], max: match[2] })
  if ((match = /^нужна непустая строка длиной до (\d+)$/.exec(detail)))
    return t('нужна непустая строка длиной до {limit}', { limit: match[1] })
  if ((match = /^допускается до (\d+) записей$/.exec(detail)))
    return t('допускается до {limit} записей', { limit: match[1] })
  if ((match = /^выберите значение из списка (.+)$/.exec(detail)))
    return t('выберите значение из списка {options}', { options: match[1] })
  if ((match = /^выберите встроенный знак из списка (.+)$/.exec(detail)))
    return t('выберите встроенный знак из списка {options}', { options: match[1] })
  if ((match = /^выберите вид клетки из списка (.+)$/.exec(detail)))
    return t('выберите вид клетки из списка {options}', { options: match[1] })
  if ((match = /^уменьшите число точек до (\d+) или добавьте строки с положительным весом$/.exec(detail)))
    return t('уменьшите число точек до {count} или добавьте строки с положительным весом', { count: match[1] })
  if ((match = /^сумма минимумов равна (\d+)\. Снизьте её до 24 или меньше$/.exec(detail)))
    return t('сумма минимумов равна {count}. Снизьте её до 24 или меньше', { count: match[1] })
  if ((match = /^увеличьте число объектов до (\d+) или уменьшите минимумы в строках$/.exec(detail)))
    return t('увеличьте число объектов до {count} или уменьшите минимумы в строках', { count: match[1] })
  if ((match = /^уменьшите число объектов до (\d+) или увеличьте максимумы в строках с положительным весом$/.exec(detail)))
    return t('уменьшите число объектов до {count} или увеличьте максимумы в строках с положительным весом', { count: match[1] })
  return detail
}
