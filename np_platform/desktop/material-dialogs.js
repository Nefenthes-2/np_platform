import { basename, extname } from 'node:path'
import { writeMaterial } from './material-files.js'

const extensions = new Set(['npprj', 'nppack', 'npsave'])
const expired = () => { throw Error('Партия или материал изменились. Проверьте выбор заново.') }

// Paths originate in the OS dialog only. The renderer and the remote host
// can never choose a target path or receive the contents of a downloaded file.
export function materialActions(game, dialogs, review) {
  let choosing = false
  return async function exchange(op, data, sessionId) {
    if (!['copy.receive', 'changes.export', 'changes.open'].includes(op))
      return game.exchange(op, data, sessionId)
    if (choosing) throw Error('Сначала завершите выбор файла.')
    choosing = true
    try {
      const receiving = op === 'copy.receive'
      const valid = () => {
        const status = game.table.status()
        if (!sessionId || status.view?.sessionId !== sessionId || status.practice) return false
        if (receiving) return status.connection === 'client'
        return status.view.role === 'gm' && ['local', 'host'].includes(status.connection) &&
          status.extras?.changes?.revision === data.revision
      }
      if (!valid()) expired()
      if (op === 'changes.open') {
        const source = game.project()
        if (source.pack_format !== 2 && !await dialogs.confirm('Подготовить копию для NP Maker?',
          'Старая кампания будет преобразована в отдельном черновике. Исходная сборка и открытая партия сохранятся.',
          'Подготовить копию')) return { ok: false }
        if (!valid()) expired()
        const pack = await game.exchange(op, data, sessionId)
        if (!valid()) expired()
        return review({ source, pack: pack.bytes, valid })
      }

      // Cancellation before begin leaves even a one-time grant available.
      const offer = receiving && game.table.status().extras?.copies?.offers.find(item => item.id === data.id)
      if (receiving && !offer) expired()
      const name = receiving ? offer.name : 'Изменения ведущего.nppack'
      const ext = extname(name).slice(1).toLowerCase()
      if (!extensions.has(ext)) expired()
      let file
      const conflicts = new Set()
      for (;;) {
        const path = await dialogs.destination(receiving ? 'Получить копию' : 'Экспорт изменений ведущего',
          basename(name, '.' + ext), ext)
        if (!path) return { ok: false }
        if (conflicts.has(path)) throw Error('Это имя уже занято другой версией. Выберите другое имя.')
        if (!valid()) expired()
        file ??= await game.exchange(op, data, sessionId)
        if (!valid() || extname(file.name).slice(1).toLowerCase() !== ext) expired()
        try {
          await writeMaterial(path, file.bytes)
          return { ok: true }
        } catch (error) {
          if (error.code !== 'CONFLICT') throw error
          conflicts.add(path)
          if (!await dialogs.confirm('Выбрать новое имя?', 'На этом месте уже есть другая версия. Она сохранена.',
            'Выбрать имя')) return { ok: false }
        }
      }
    } finally { choosing = false }
  }
}
