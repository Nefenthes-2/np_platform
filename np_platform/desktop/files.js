import { dialog, nativeImage } from 'electron'
import { basename, extname } from 'node:path'

const safeName = name => String(name || 'campaign').replace(/[^\p{L}\p{N}_ -]/gu, '_').slice(0, 60).trim() || 'campaign'

export function portrait(name, bytes) {
  const img = nativeImage.createFromBuffer(bytes)
  if (img.isEmpty()) throw Error('Изображение не читается. Выберите другой файл.')
  const { width, height } = img.getSize()
  if (width * height > 16777216) throw Error('Изображение слишком велико. Подойдёт размер до 16 мегапикселей.')
  const reduced = Math.max(width, height) <= 384 ? img : img.resize(
    width >= height ? { width: 384, quality: 'best' } : { height: 384, quality: 'best' })
  return { name: basename(name, extname(name)) + '.png', mime: 'image/png', data: reduced.toPNG().toString('base64') }
}

export function desktopDialogs(win) {
  return {
    async choose(title, filters) {
      const result = await dialog.showOpenDialog(win, { title, filters, properties: ['openFile'] })
      return result.canceled ? null : result.filePaths[0]
    },
    async directory() {
      const result = await dialog.showOpenDialog(win, {
        title: 'Папка авторского проекта', properties: ['openDirectory', 'createDirectory'],
        buttonLabel: 'Сохранить в папке',
      })
      return result.canceled ? null : result.filePaths[0]
    },
    async destination(title, name, ext) {
      const result = await dialog.showSaveDialog(win, {
        title, defaultPath: safeName(name) + '.' + ext, filters: [{ name: title, extensions: [ext] }],
      })
      if (result.canceled) return null
      return result.filePath.toLowerCase().endsWith('.' + ext) ? result.filePath : result.filePath + '.' + ext
    },
    async confirm(message, detail, action) {
      const { response } = await dialog.showMessageBox(win, {
        type: 'question', buttons: ['Отмена', action], defaultId: 0, cancelId: 0, message, detail,
      })
      return response === 1
    },
  }
}
