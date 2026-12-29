import dialogs from './dialogs.js'
import play from './play.js'
import palette from './palette.js'
import generator from './generator.js'
import table from './table.js'
import library from './library.js'
import web from './web.js'
import preferences from './preferences.js'

// The Russian source phrase is also the fallback when a translation is missing.
export default {
  ...table, ...library, ...web, ...preferences, ...dialogs, ...play, ...palette, ...generator,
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
