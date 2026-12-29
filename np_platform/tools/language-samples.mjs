import { englishTemplate, parseLanguage } from '../packages/runner/locales/files.js'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

export const spanishSample = { format: 'np-language-1', name: 'Español · demo', language: 'es', base: 'en',
  strings: { 'Библиотека': 'Biblioteca', 'Кампании': 'Campañas', 'Открыть': 'Abrir', 'Сохранить': 'Guardar',
    'Загрузить': 'Cargar', 'Комната': 'Sala', 'Настройки NP Runner': 'Preferencias de NP Runner',
    'Язык': 'Idioma', 'Свой перевод': 'Mi traducción', 'Убрать перевод': 'Quitar traducción',
    'Применить': 'Aplicar', 'Отмена': 'Cancelar', 'Радиус {n}': 'Radio {n}' } }

export async function exportLanguages(dir) {
  const folder = join(dir, 'languages')
  await mkdir(folder)
  const full = englishTemplate()
  const partial = JSON.stringify(spanishSample, null, 2) + '\n'
  for (const [file, text] of [['English.json', full], ['Español-demo.json', partial]]) {
    parseLanguage(text)
    await writeFile(join(folder, file), text, { flag: 'wx' })
  }
}
