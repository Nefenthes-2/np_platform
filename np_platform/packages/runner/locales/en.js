import portal from './portal.js'
import blank from './blank.js'
import imports from './imports.js'
import workshop from './workshop.js'
import { soundEN } from './sound.js'
import paper from './paper.js'
import access from './action-access.js'
import platform from './platform.js'
import dialogs from './dialogs.js'
import play from './play.js'
import palette from './palette.js'
import generator from './generator.js'
import table from './table.js'
import library from './library.js'
import web from './web.js'
import preferences from './preferences.js'
import packs from './pack-dialogs.js'
import changes from './session-dialogs.js'
import files from './room-files.js'
import mapLayers from './map-layers.js'
import playerView from './player-view.js'
import modifiers from './modifiers.js'
import tableStatus from './table-status.js'
import editorSpeed from './editor-speed.js'
import { quickAccess } from './quick-access.js'
import { personalMap } from './personal-map.js'
import turnFeedback from './turn-feedback.js'
import hub from './room-hub.js'

// The Russian source phrase is also the fallback when a translation is missing.
export default {
  ...portal, ...access, ...soundEN, ...platform, ...blank, ...paper, ...workshop, ...table, ...library, ...web, ...preferences, ...dialogs, ...play, ...palette, ...generator,
  ...packs, ...changes, ...files, ...hub, ...imports, ...modifiers, ...tableStatus, ...editorSpeed, ...personalMap, ...quickAccess, ...turnFeedback, ...playerView, ...mapLayers,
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
