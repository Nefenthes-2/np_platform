import { t } from '../locale.js'
import { box, button, el, head, note, span } from './widgets.js'

const label = item => item.name + ' · ' + item.version + ' · ' + item.id
const row = (title, value) => box('rn-detail', span('', title), span('', value))

function list(title, total, lines) {
  if (!total) return null
  return el('details', 'rn-edition-list', el('summary', '', title + ' · ' + total),
    ...lines.map(text => el('p', '', text)), total > lines.length && note(t('Показаны первые {count}.', { count: lines.length })))
}

export function saveNotice(file) {
  if (file.needsProject) return t('Для открытия .npsave нужен исходный проект. Сохраните «Кампания .npprj» в меню «Ведущий» → «Правила партии».')
  if (file.needsSave) return t('Файл партии изменился или пропал. Сохраните «Партия .npsave» ещё раз.')
  if (file.profileProject) return t('Кампания хранится в профиле. Для переноса сохраните .npprj через «Ведущий» → «Правила партии».')
  return ''
}

export function rulesDialog({ api, show, report, update, back, status }) {
  const sessionId = status().view.sessionId
  let pending = false
  let message
  function notify(text, error = false) {
    message.classList.toggle('rn-ruling-error', error)
    message.hidden = false
    message.textContent = text
    message.scrollIntoView({ block: 'nearest' })
  }
  function display(title, ...parts) {
    message = note('')
    message.setAttribute('role', 'status')
    message.hidden = true
    show('editions', title, ...parts, message)
  }
  function control(key, caption, glyph, action, primary = false) {
    const b = button(caption, glyph, async () => {
      if (pending || status().view?.sessionId !== sessionId) return
      pending = b.disabled = true
      b.setAttribute('aria-busy', 'true')
      const target = message
      target.hidden = true
      try {
        await action(() => target.isConnected && status().view?.sessionId === sessionId)
      } catch (error) {
        if (target.isConnected) notify(error.message, true)
      } finally {
        pending = b.disabled = false
        b.removeAttribute('aria-busy')
      }
    }, primary ? 'rn-primary' : '')
    b.dataset.edition = key
    return b
  }

  function backups() {
    const save = fn => async active => {
      const file = await fn()
      if (!active() || !file) return
      const result = api.web ? t('Передано для скачивания · {path}', { path: file.path })
        : t('Сохранено · {path}', { path: file.path })
      notify([saveNotice(file), result].filter(Boolean).join(' '), !!(file.needsProject || file.needsSave))
    }
    return box('rn-line rn-wrap',
      control('project', t('Кампания .npprj'), 'save', save(api.saveEdition)),
      control('save', t('Партия .npsave'), 'save', save(api.saveGame)))
  }

  function compare(plan) {
    const { from, to, edits, changes, undo, assigned } = plan
    const apply = control('apply', undo ? t('Вернуть прежнюю партию') : t('Применить правила'), 'check', async () => {
      const next = await api.applyEdition(plan.token)
      if (!next?.view) return
      update(next)
      report((undo ? t('Партия возвращена.') : t('Правила обновлены.')) + ' ' +
        (assigned ? t('Подтвердите назначения в комнате.') : t('Сохраните партию новым файлом.')))
    }, true)
    display(undo ? t('Возврат к предыдущей партии') : t('Сравнение правил'),
      row(t('Сейчас · запись\u00a0{revision}', { revision: from.revision }), label(from)),
      row(t('После смены · запись\u00a0{revision}', { revision: to.revision }), label(to)),
      undo ? note(t('Вернутся прежние правила и позиция до смены. Текущая партия останется в памяти для обратного перехода.'))
        : note(t('Позиции, история и броски сохранятся. У существующих полей останутся значения из партии. Формулы пересчитаются.')),
      row(t('После смены'), t('{mode} · время {time}', { mode: plan.mode, time: plan.time }) +
        (plan.round ? ' · ' + t('раунд {round}', { round: plan.round }) : '')),
      changes && row(t('Новых объектов'), changes.added),
      changes && list(t('Что изменится в партии'), changes.affected + changes.added, changes.values),
      list(t('Изменения проекта'), edits.count, edits.names),
      !!assigned && note(t('Комната останется открытой. Подтвердите назначения заново в «Комнате».')),
      note(t('Сохранить текущую версию на диск до смены')),
      backups(), box('rn-line rn-wrap', control('cancel', t('Назад'), 'back', open), apply))
  }

  function choose(fn) {
    return async active => {
      const plan = await fn()
      if (active() && plan) compare(plan)
    }
  }

  async function open() {
    const anchor = note(t('Читаю сведения о партии…'))
    display(t('Правила партии'), anchor)
    try {
      const { current, previous, sample } = await api.editionInfo()
      if (!anchor.isConnected) return
      const draft = api.draftName?.()
      display(t('Правила партии'),
        row(t('За столом'), label(current)),
        note(t('Сравните версии. До подтверждения партия останется без изменений.')),
        !!sample && api.compareSample && control('sample', sample, 'star', choose(api.compareSample)),
        box('rn-line rn-wrap', control('file', t('Сравнить с файлом'), 'open', choose(api.compareFile), !draft),
          !!draft && control('draft', t('Сравнить с Maker'), 'edit', choose(api.compareDraft), true)),
        !!draft && note(t('В Maker открыт проект «{name}». Будут учтены изменения черновика.', { name: draft })),
        previous && head(t('Вернуться к партии')),
        previous && note(t('{name} · запись {revision}', { name: label(previous), revision: previous.revision })),
        previous && control('previous', t('Проверить возврат'), 'back', choose(api.comparePrevious)),
        note(t('Одна предыдущая версия хранится в памяти до следующей смены, загрузки или выхода. Для хранения на диске сохраните оба файла.')),
        backups(), button(t('Назад'), 'back', back))
    } catch (error) {
      if (anchor.isConnected) {
        anchor.remove()
        notify(error.message, true)
      }
    }
  }
  return open()
}
