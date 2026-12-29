import dialogs from './dialogs.js'
import play from './play.js'
import palette from './palette.js'
import generator from './generator.js'


// The Russian source phrase is also the fallback when a translation is missing.
export default {
  ...dialogs, ...play, ...palette, ...generator,
  'Настройки': 'Settings',
  'Закрыть': 'Close',
  'Отмена': 'Cancel',
  'Ведущий': 'Game master',
  'Игрок': 'Player',
  'Кампания': 'Campaign',
  'Журнал': 'Log',
  'Новый проект': 'New project',
  'Открыть': 'Open',
  'Сохранить': 'Save',
  'Применить': 'Apply',
}
