import { box, button, el, head, note, span } from './widgets.js'

const label = item => item.name + ' · ' + item.version + ' · ' + item.id
const row = (title, value) => box('rn-detail', span('', title), span('', value))

function list(title, total, lines) {
  if (!total) return null
  return el('details', 'rn-edition-list', el('summary', '', title + ' · ' + total),
    ...lines.map(text => el('p', '', text)), total > lines.length && note('Показаны первые ' + lines.length + '.'))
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
      if (active() && file) notify((api.web ? 'Передано для скачивания · ' : 'Сохранено · ') + file.path)
    }
    return box('rn-line rn-wrap',
      control('project', 'Кампания .npprj', 'save', save(api.saveEdition)),
      control('save', 'Партия .npsave', 'save', save(api.saveGame)))
  }

  function compare(plan) {
    const { from, to, edits, changes, undo, assigned } = plan
    const apply = control('apply', undo ? 'Вернуть прежнюю партию' : 'Применить правила', 'check', async () => {
      const next = await api.applyEdition(plan.token)
      if (!next?.view) return
      update(next)
      report((undo ? 'Партия возвращена.' : 'Правила обновлены.') +
        (assigned ? ' Подтвердите назначения в комнате.' : ' Сохраните партию новым файлом.'))
    }, true)
    display(undo ? 'Возврат к предыдущей партии' : 'Сравнение правил',
      row('Сейчас · запись\u00a0' + from.revision, label(from)),
      row('После смены · запись\u00a0' + to.revision, label(to)),
      undo ? note('Вернутся прежние правила и позиция до смены. Текущая партия останется в памяти для обратного перехода.')
        : note('Позиции, история и броски сохранятся. У существующих полей останутся значения из партии. Формулы пересчитаются.'),
      row('После смены', plan.mode + ' · время ' + plan.time + (plan.round ? ' · раунд ' + plan.round : '')),
      changes && row('Новых объектов', changes.added),
      changes && list('Что изменится в партии', changes.affected + changes.added, changes.values),
      list('Изменения проекта', edits.count, edits.names),
      !!assigned && note('Комната останется открытой. Подтвердите назначения заново в «Комнате».'),
      note('Сохранить текущую версию на диск до смены'),
      backups(), box('rn-line rn-wrap', control('cancel', 'Назад', 'back', open), apply))
  }

  function choose(fn) {
    return async active => {
      const plan = await fn()
      if (active() && plan) compare(plan)
    }
  }

  async function open() {
    const anchor = note('Читаю сведения о партии…')
    display('Правила партии', anchor)
    try {
      const { current, previous, sample } = await api.editionInfo()
      if (!anchor.isConnected) return
      const draft = api.draftName?.()
      display('Правила партии',
        row('За столом', label(current)),
        note('Сравните версии. До подтверждения партия останется без изменений.'),
        !!sample && api.compareSample && control('sample', sample, 'star', choose(api.compareSample)),
        box('rn-line rn-wrap', control('file', 'Сравнить с файлом', 'open', choose(api.compareFile), !draft),
          !!draft && control('draft', 'Сравнить с Maker', 'edit', choose(api.compareDraft), true)),
        !!draft && note('В Maker открыт проект «' + draft + '». Будут учтены изменения черновика.'),
        previous && head('Вернуться к партии'),
        previous && note(label(previous) + ' · запись ' + previous.revision),
        previous && control('previous', 'Проверить возврат', 'back', choose(api.comparePrevious)),
        note('Одна предыдущая версия хранится в памяти до следующей смены, загрузки или выхода. Для хранения на диске сохраните оба файла.'),
        backups(), button('Назад', 'back', back))
    } catch (error) {
      if (anchor.isConnected) {
        anchor.remove()
        notify(error.message, true)
      }
    }
  }
  return open()
}
