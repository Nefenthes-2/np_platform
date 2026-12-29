import play from './play.js'
import generator from './generator.js'


// The Russian source phrase is also the fallback when a translation is missing.
export default {
  ...play, ...generator,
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
