import { t } from '../locale.js'
import { box, button, el, head, input, note, span } from './widgets.js'

const materials = {
  project: ['Проект .npprj', 'Правила, ресурсы и секреты автора без прогресса партии.', 'book'],
  save: ['Сохранение .npsave', 'Весь мир со скрытыми данными и встроенным Session Pack. Для загрузки нужна точная сборка проекта.', 'save'],
  pack: ['Пакет правок .nppack', 'Выбранные правки и нужные им ресурсы без журнала и состояния мира.', 'list'],
}
const results = {
  requested: 'Запрошено', granted: 'Разрешено', declined: 'Отклонено', started: 'Передача началась',
  sent: 'Отправлено', cancelled: 'Передача отменена', revoked: 'Доступ отозван',
  disconnected: 'Связь прервана', cleared: 'Выдача закрыта', failed: 'Ошибка выдачи',
}
const phases = {
  offered: 'Ожидаем согласия получателя', preparing: 'Подготовка контрольного снимка',
  sending: 'Передача данных комнаты', verifying: 'Проверка контрольной копии',
  committing: 'Ожидаем подтверждения передачи', committed: 'Передача хоста зафиксирована',
  uncertain: 'Подтверждение передачи потеряно',
  failed: 'Ошибка передачи хоста', cancelled: 'Передача хоста отменена',
}
const material = kind => t(materials[kind][0])
const phaseText = move => t(phases[move.phase] ?? 'Передача хоста')
const activeMove = move => move?.phase && move.phase !== 'idle'
const locked = move => move?.phase === 'committed' || move?.phase === 'uncertain'
const canCancel = move => move?.id && ['offered', 'preparing', 'sending', 'verifying'].includes(move.phase)
const online = (s, id) => s.members?.find(m => m.id === id && m.online)
const owner = s => s.connection === 'host' && s.me === s.hostId
const canHost = (s, id) => s.extras.hosts?.includes(id) && s.extras.move?.available !== false && !activeMove(s.extras.move)
const warning = text => box('rn-files-warning', text)
const line = (...children) => box('rn-line rn-wrap', ...children)
const row = (...children) => box('rn-files-row', ...children)

// A cancellation can carry separate notices about bytes already sent and a
// partial checkpoint. Translate each sentence without interpreting user text.
function messageText(text) {
  const phrase = t(text)
  return phrase !== text ? phrase : text.split(/(?<=\.) (?=[А-ЯЁ])/u).map(part => t(part)).join(' ')
}

function control(key, title, glyph, click, data = {}, cls = '') {
  const b = button(title, glyph, () => {
    if (b.isConnected && !b.matches(':disabled')) click()
  }, cls)
  Object.assign(b.dataset, { roomFiles: key }, data)
  return b
}

function identity(s) {
  if (!s?.view?.sessionId || !s.me || !s.hostId || s.practice || !['gm', 'player'].includes(s.view.role) ||
      s.members?.some(m => m.id === s.me && !m.online) ||
      (!owner(s) && s.connection !== 'client') || (!s.extras?.copies && !s.extras?.move)) return
  return JSON.stringify([s.view.sessionId, s.view.role, s.connection, s.me, s.hostId, s.gmId,
    s.connectionId, s.endpoint?.host, s.endpoint?.port, !!s.extras.copies])
}

function desk(s) {
  const { requests = [], offers = [], history = [] } = s.extras.copies
  if (owner(s)) return { requests, offers, history }
  return { requests: requests.filter(r => r.from === s.me), offers: offers.filter(o => o.to === s.me) }
}

function fileInfo(file) {
  return box('rn-files-info',
    el('strong', '', file.title, ' · ', file.version),
    span('', file.name, ' · ', t('{size} байт', { size: file.size.toLocaleString(t('ru-RU')) })),
    span('rn-muted', t('Ревизия {revision}', { revision: file.revision })))
}

function itemsList(items) {
  return items?.length ? el('ul', 'rn-files-items', ...items.map(name => el('li', '', name))) : null
}

function access(persistent) {
  return persistent ? t('До отключения') : t('Один раз')
}

function confirmed(op, answer) {
  if (!answer) return false
  if (op === 'copy.receive') return typeof answer.ok === 'boolean'
  if (op === 'copy.request' || op === 'copy.grant') return !!answer.id
  if (op === 'copy.decline' || op === 'copy.revoke') return answer.ok === true
  if (op === 'copy.selection') return Array.isArray(answer)
  return true
}

function historyList(history) {
  const list = el('details', 'rn-files-history',
    el('summary', '', t('История выдач · {count}', { count: history.length })))
  list.addEventListener('toggle', () => {
    if (!list.open || list.childElementCount > 1) return
    list.append(note(t('«Отправлено» означает, что хост передал файл целиком. Запись на устройстве получателя не проверяется.')))
    for (const entry of history) {
      const when = new Date(entry.at).toLocaleString(t('ru-RU'))
      list.append(row(line(el('strong', '', t(results[entry.result] ?? 'Выдача копии')), span('rn-muted', when)),
        span('', entry.by !== entry.to && entry.byName + ' → ', entry.toName, ' · ', material(entry.kind)),
        span('rn-muted', t('Ревизия {revision}', { revision: entry.revision }),
          entry.result !== 'requested' && ' · ' + access(entry.persistent))))
    }
  })
  return list
}

// Bind each page to one physical connection. The GM can be a guest, and the
// owner can be a player. A room update never substitutes for a preview token.
export function roomFiles({ api, status, show, close, room, setLive, connectionForm }) {
  function available(s) {
    return typeof api?.exchange === 'function' && identity(s)
  }

  function actions(member) {
    const s = status(), key = available(s)
    if (!key || !owner(s) || locked(s.extras.move) || !member?.online || member.id === s.me ||
        online(s, member.id)?.name !== member.name) return null
    const { id, name } = member
    const valid = () => {
      const now = status()
      return available(now) === key && online(now, id)?.name === name
    }
    const group = box('rn-line rn-wrap rn-files-actions')
    if (s.extras.copies) {
      const give = control('give', t('Выдать копию'), 'send', () => {
        if (valid() && status().extras.copies) choose(id, name)
      }, { member: id })
      give.setAttribute('aria-label', t('Выдать копию · {name}', { name }))
      group.append(give)
    }
    if (s.extras.move || s.extras.hosts) {
      const move = control('move', t('Передать хост'), 'group', () => {
        if (valid() && canHost(status(), id)) offer(id, name)
      }, { member: id })
      move.setAttribute('aria-label', t('Передать хост · {name}', { name }))
      move.disabled = !canHost(s, id)
      if (move.disabled) {
        move.dataset.npHint = activeMove(s.extras.move) ? t('Передача хоста уже началась.')
          : s.extras.move?.available === false ? t('Передача хоста недоступна на этом компьютере.')
            : t('Этот клиент не может открыть комнату на своём устройстве.')
        move.setAttribute('aria-description', move.dataset.npHint)
      }
      group.append(move)
    }
    return group.childElementCount ? group : null
  }

  function panel() {
    const s = status(), key = available(s)
    if (!key) return null
    const move = s.extras.move
    if (!s.extras.copies && !activeMove(move)) return null
    const showCopies = s.extras.copies && !locked(move)
    const title = showCopies ? t('Материалы комнаты') : t('Передача хоста')
    const entry = control('open', title, 'open', () => {
      if (available(status()) === key) open()
    })
    const panel = box('rn-line rn-wrap rn-files-panel', entry)
    if (showCopies) {
      const { requests, offers } = desk(s)
      panel.append(span('rn-muted', t('Запросы · {count}', { count: requests.length })),
        span(offers.length ? 'rn-good' : 'rn-muted', t('Копии · {count}', { count: offers.length })))
    }
    if (activeMove(move)) panel.append(span(move.phase === 'uncertain' ? 'rn-negative' : 'rn-good', phaseText(move)))
    return panel
  }

  function screen(title, back = open) {
    const s = status(), key = available(s), sessionId = s.view.sessionId
    const content = el('fieldset', 'rn-files-content')
    const feedback = box('rn-files-feedback')
    feedback.setAttribute('role', 'status')
    const goBack = control('back', back === room ? t('В комнату') : t('Назад'), 'back', () => {
      if (current()) back()
    }, {}, 'rn-flat')
    const root = box('rn-files', line(goBack, feedback), content)
    let refresh, busy, retired = false
    function current() {
      if (retired) return false
      if (root.isConnected && key && key === available(status())) return true
      retired = true
      refresh = null
      content.querySelectorAll('input[type=password]').forEach(field => { field.value = '' })
      content.replaceChildren()
      root.replaceChildren()
      if (root.isConnected) close()
      return false
    }
    function notify(text, error = false) {
      feedback.textContent = text
      feedback.classList.toggle('rn-negative', error)
      if (error) feedback.scrollIntoView({ block: 'nearest' })
    }
    function live() {
      if (current()) refresh?.(status())
    }
    async function run(op, data, done, failed) {
      if (!current() || busy || locked(status().extras.move)) return
      busy = op
      content.disabled = true
      root.setAttribute('aria-busy', 'true')
      notify(t('Ожидаем ответа…'))
      try {
        const answer = await api.exchange(op, data, sessionId)
        if (!current() || locked(status().extras.move)) return
        if (answer?.ok === false && (op !== 'copy.receive' || answer.message))
          throw Error(answer.message || t('Операция отклонена.'))
        if (!confirmed(op, answer)) throw Error(t('Нет подтверждения. Обновите список.'))
        content.disabled = false
        notify('')
        done(answer)
      } catch (error) {
        if (current() && !locked(status().extras.move)) {
          failed?.()
          notify(messageText(error?.message || 'Операция отклонена.'), true)
        }
      } finally {
        busy = null
        content.disabled = false
        root.removeAttribute('aria-busy')
        live()
      }
    }
    root.addEventListener('click', event => {
      if (!current()) event.stopPropagation()
    }, true)
    show('copies', title, root)
    setLive(live)
    return { content, notify, current, run, watch(fn) { refresh = fn; live() }, get busy() { return busy } }
  }

  function materialChoices(pick, requested) {
    const choices = box('rn-files-list')
    for (const [kind, [, hint, glyph]] of Object.entries(materials)) {
      const sent = requested?.some(r => r.kind === kind)
      const action = !requested ? kind === 'pack' ? t('Выбрать правки') : t('Предпросмотр')
        : sent ? t('Запрос отправлен') : t('Запросить')
      const b = control(requested ? 'request' : 'choose', action, glyph, () => pick(kind), { kind })
      b.disabled = !!sent
      b.setAttribute('aria-label', action + ' · ' + material(kind))
      choices.append(box('rn-files-choice', box('', el('strong', '', material(kind)), note(t(hint))), b))
    }
    return choices
  }

  function open(message, error = false) {
    const s = status()
    if (!available(s) || (!s.extras.copies && !activeMove(s.extras.move))) return
    const page = screen(s.extras.copies ? t('Материалы комнаты') : t('Передача хоста'), room)
    const transfer = box('rn-files-list'), copies = box('rn-files-list')
    page.content.append(transfer, copies)
    if (typeof message === 'string') page.notify(message, error)
    let lastMove, lastCopies
    page.watch(s => {
      const { move } = s.extras
      if (!s.extras.copies && !activeMove(move)) return close()
      const nextMove = JSON.stringify(move)
      if (nextMove !== lastMove) {
        lastMove = nextMove
        transfer.replaceChildren()
        if (activeMove(move)) transfer.append(moveCard(page, s, move))
        else if (move?.message && move.available !== false) transfer.append(warning(messageText(move.message)))
        else if (owner(s) && move?.available === false) transfer.append(note(t('Передача хоста недоступна на этом компьютере.')))
      }
      const next = locked(move) ? null : JSON.stringify(s.extras.copies)
      if (lastCopies === next) return
      lastCopies = next
      const expanded = copies.querySelector(':scope > details')?.open
      copies.replaceChildren()
      if (!s.extras.copies || locked(move)) return
      const { requests, offers, history } = desk(s)
      if (requests.length) {
        copies.append(head(owner(s) ? t('Запросы участников') : t('Мои запросы')))
        for (const r of requests) {
          const entry = row(line(el('strong', '', material(r.kind)), owner(s) ? r.fromName : t('На рассмотрении')))
          if (owner(s)) {
            const review = r.kind === 'pack' && !r.keys ? t('Выбрать правки') : t('Предпросмотр')
            entry.append(line(control('review', review, 'eye', () => {
              if (page.current()) issue(r.from, r.fromName, r.kind, r)
            }, { id: r.id, kind: r.kind }), decline(page, r.id)))
          }
          copies.append(entry)
        }
      }
      copies.append(head(owner(s) ? t('Выданные разрешения') : t('Доступные копии')))
      if (!offers.length) copies.append(note(owner(s) ? t('Чтобы выдать копию, выберите участника в комнате.')
        : t('Здесь появятся копии, которые разрешит получить владелец.')))
      for (const file of offers) {
        const { id, kind } = file
        const entry = row(line(el('strong', '', material(kind)), owner(s) && file.toName,
          span('rn-good', access(file.persistent))), fileInfo(file))
        if (file.active) entry.append(span('rn-good', t('Идёт передача')))
        if (owner(s)) {
          if (file.items?.length) entry.append(el('details', 'rn-files-history',
            el('summary', '', t('Состав копии')), itemsList(file.items)))
          entry.append(line(control('revoke', t('Отозвать'), 'close', () =>
            page.run('copy.revoke', { id }, () => page.notify(t('Доступ отозван'))), { id, kind })))
        } else {
          if (file.persistent && kind !== 'project') entry.append(note(t('При получении хост подготовит актуальную копию.')))
          const get = control('receive', t('Получить копию'), 'save', () =>
            page.run('copy.receive', { id }, answer =>
              page.notify(answer?.ok ? t('Копия получена.') : t('Получение отменено.'))), { id, kind }, 'rn-primary')
          get.disabled = offers.some(o => o.active)
          entry.append(line(get, decline(page, id)))
        }
        copies.append(entry)
      }
      if (!owner(s)) copies.append(head(t('Запросить у владельца')),
        materialChoices(request, requests), note(t('Получение копии не меняет роли участников и владельца комнаты.')))
      else if (history.length) {
        const list = historyList(history)
        list.open = !!expanded
        copies.append(note(t('Отзыв остановит выдачу. Уже полученные данные останутся у участника.')), list)
      }
    })

    function request(kind) {
      page.run('copy.request', { kind }, () => page.notify(t('Запрос отправлен')))
    }
  }

  function decline(page, id) {
    return control('decline', t('Отклонить'), 'close', () =>
      page.run('copy.decline', { id }, () => open(t('Отклонено'))), { id })
  }

  function choose(id, name) {
    const page = screen(t('Выдать копию · {name}', { name }), room)
    page.content.append(note(t('Выберите один материал. Перед выдачей проверьте его состав.')),
      materialChoices(kind => {
        if (page.current()) issue(id, name, kind)
      }))
    page.watch(s => {
      if (locked(s.extras.move)) open()
      else if (!s.extras.copies || online(s, id)?.name !== name) open(t('Участник отключился.'))
    })
  }

  function issue(to, name, kind, request) {
    const selectable = kind === 'pack' && !request?.keys
    const page = screen(t('Выдать копию · {name}', { name }), request ? open : () => choose(to, name))
    const selection = box('rn-files-list'), preview = box('rn-files-list')
    const search = input('', 'search', t('Поиск по правкам'))
    search.dataset.roomFiles = 'search'
    search.setAttribute('aria-label', search.placeholder)
    const count = note('')
    const empty = note(t('Совпадений нет.'))
    const footer = line()
    const reload = control('reload', t('Обновить список правок'), 'load', load)
    const review = control('preview', t('Предпросмотр'), 'eye', prepare, { kind }, 'rn-primary')
    const checks = []
    let proposal
    if (selectable) footer.append(reload)
    footer.append(review)
    const reject = request && decline(page, request.id)
    if (reject) footer.append(reject)
    page.content.append(head(material(kind)), selection, footer, preview)
    function valid(s) {
      return !!s.extras.copies && !locked(s.extras.move) && online(s, to)?.name === name &&
        (!request || desk(s).requests.some(r => r.id === request.id && r.from === to && r.kind === kind))
    }
    function reset() {
      proposal = null
      if (reject) footer.append(reject)
      preview.replaceChildren()
      selection.hidden = false
      footer.hidden = false
      const enabled = checks.filter(c => !c.disabled)
      const selected = enabled.filter(c => c.checked).length
      count.textContent = t('Выбрано · {count} из {total}', { count: selected, total: enabled.length })
      review.disabled = selectable && !selected
    }
    function filter() {
      const term = search.value.toLocaleLowerCase().trim()
      for (const field of checks) {
        const label = field.parentElement
        label.hidden = !label.textContent.toLocaleLowerCase().includes(term)
      }
      empty.hidden = !term || checks.some(c => !c.parentElement.hidden)
    }
    search.addEventListener('input', filter)
    function load() {
      reset()
      page.run('copy.selection', {}, rows => {
        if (!valid(status())) return
        const selected = new Set(checks.filter(c => c.checked).map(c => c.value))
        const choices = box('rn-files-picks')
        checks.length = 0
        for (const { key, label, excluded } of rows) {
          const field = input(key, 'checkbox')
          field.dataset.roomFiles = 'change'
          field.disabled = !!excluded
          field.checked = !excluded && selected.has(key)
          field.addEventListener('change', reset)
          checks.push(field)
          choices.append(el('label', 'rn-check', field, span('', label,
            excluded && span('rn-muted', t(' · исключено из экспорта')))))
        }
        const many = checks.length > 8
        if (!many) search.value = ''
        selection.replaceChildren(checks.some(c => !c.disabled)
          ? note(t('Отметьте правки для этой копии.')) : note(t('Нет доступных правок для выдачи.')),
          ...(many ? [search] : []), choices, empty, ...(many ? [count] : []))
        filter()
        reset()
      })
    }
    function prepare() {
      if (!page.current() || !valid(status())) return
      reset()
      const keys = selectable ? checks.filter(c => !c.disabled && c.checked).map(c => c.value) : request?.keys
      if (selectable && !keys.length) return
      // Only the owner choosing a new subset may supply keys. A GM's request
      // is bound by its ID; the desk returns the exact selection for review.
      const payload = { to, kind, ...(request && { requestId: request.id }), ...(selectable && { keys }) }
      page.run('copy.preview', payload, file => {
        if (!valid(status())) return
        if (!file?.id || file.to !== to || file.toName !== name || file.kind !== kind ||
            file.requestId !== request?.id || file.revision !== status().view.revision ||
            (keys && (JSON.stringify(file.keys) !== JSON.stringify(keys) ||
              !Array.isArray(file.items) || file.items.length !== keys.length)))
          throw Error('Подтверждение устарело. Откройте предпросмотр заново.')
        proposal = file
        const persistent = input('', 'checkbox')
        persistent.dataset.roomFiles = 'persistent'
        const once = control('grant', t('Выдать один раз'), 'send', () => {
          if (!page.current() || !valid(status()) || proposal !== file) return
          if (file.revision !== status().view.revision) return stale()
          page.run('copy.grant', { id: file.id, persistent: persistent.checked },
            () => open(t('Копия доступна получателю.')), reset)
        }, {}, 'rn-primary')
        persistent.addEventListener('change', () => {
          once.dataset.npHint = once.querySelector('.rn-caption').textContent =
            persistent.checked ? t('Разрешить до отключения') : t('Выдать один раз')
        })
        const edit = control('edit', selectable ? t('Изменить выбор') : t('Обновить предпросмотр'),
          selectable ? 'edit' : 'load', selectable ? reset : prepare)
        selection.hidden = footer.hidden = true
        preview.replaceChildren(fileInfo(file), note(t('Сборка · {id}', { id: file.buildId })),
          warning(t(file.warning || materials[kind][1])))
        if (file.items?.length) preview.append(head(t('Состав копии')), itemsList(file.items))
        if (kind !== 'pack' || file.keys?.length) preview.append(el('label', 'rn-check', persistent,
          t('Разрешить повторное получение до отключения')))
        preview.append(line(edit, reject, once))
        const scroll = preview.closest('.rn-dialog-body')
        if (scroll) scroll.scrollTop = 0
        edit.focus({ preventScroll: true })
      })
    }
    function stale() {
      reset()
      page.notify(t('Подтверждение устарело. Откройте предпросмотр заново.'), true)
    }
    page.watch(s => {
      if (!valid(s)) return open(page.busy || locked(s.extras.move) ? '' : t('Запрос или передача уже недоступны. Обновите список.'))
      if (proposal && proposal.revision !== s.view.revision) stale()
    })
    if (!page.current()) return
    if (selectable) load()
    else prepare()
  }

  function cancelMove(page, move) {
    return control('cancel', move.phase === 'offered' && move.to === status().me ? t('Отклонить') : t('Отменить передачу'),
      'close', () => {
        if (!page.current()) return
        const now = status().extras.move
        if (now?.id === move.id && canCancel(now))
          page.run('move.cancel', { id: move.id }, () => open(t('Передача хоста отменена')))
      }, { id: move.id })
  }

  function moveCard(page, s, move) {
    const title = head(phaseText(move))
    const card = row(title)
    card.dataset.phase = move.phase
    if (move.fromName && move.toName) card.append(span('', move.fromName, ' → ', move.toName))
    if (move.title) card.append(span('rn-muted', move.title, ' · ', move.version, ' · ',
      t('Ревизия {revision}', { revision: move.revision })))
    if (move.phase === 'uncertain') {
      card.append(warning(t('Не запускайте стол. Сверьте обе копии в папках transfers.')))
      return card
    }
    if (move.message) card.append(note(messageText(move.message)))
    else if (move.phase === 'committed') card.append(note(t('Прежняя комната закрыта. Дождитесь нового приглашения.')))
    const sent = move.received ?? move.sent
    if (move.phase === 'sending' && move.size > 0 && Number.isFinite(sent)) {
      const progress = el('progress')
      progress.max = move.size
      progress.value = sent
      progress.setAttribute('aria-label', phaseText(move))
      card.append(line(progress, Math.floor(100 * progress.position) + '%'))
    }
    if (move.phase === 'failed') card.append(note(t('Уточните, запущена ли новая комната. Только после этого владелец может восстановить партию из контрольного снимка.')))
    if (!canCancel(move)) return card
    const target = s.connection === 'client' && move.to === s.me
    if (!owner(s) && !target) return card
    card.append(warning(move.warning ? messageText(move.warning) : t('Уже переданные данные нельзя отозвать.')))
    const accept = target && move.phase === 'offered' && control('accept', t('Настроить новую комнату'), 'group', () => {
      if (page.current() && incoming(status(), move.id)) receive(move.id)
    }, { id: move.id }, 'rn-primary')
    card.append(line(accept, cancelMove(page, move)))
    return card
  }

  function consequences() {
    return box('rn-files-list',
      warning(t('Новый владелец получит полную сборку, сохранение со скрытыми данными мира и весь Session Pack. Уже переданные данные нельзя отозвать.')),
      note(t('Прежняя комната закроется. Новый владелец станет ведущим, разошлёт новое приглашение и заново подтвердит назначения.')),
      note(t('Чтобы сменить только ведущего и оставить файлы на месте, используйте передачу роли. Для получения файла достаточно выдать копию.')))
  }

  function offer(to, name) {
    const page = screen(t('Передать хост · {name}', { name }), room)
    const { revision, name: title } = status().view
    const valid = s => canHost(s, to) && online(s, to)?.name === name && s.view.revision === revision
    const confirm = control('offer', t('Предложить передачу хоста'), 'send', () => {
      if (page.current() && valid(status())) page.run('move.offer', { to }, () => open())
    }, { member: to }, 'rn-primary')
    page.content.append(head(t('Получатель · {name}', { name })),
      note([title, t('Ревизия {revision}', { revision })].filter(Boolean).join(' · ')), consequences(), confirm)
    page.watch(s => {
      if (!valid(s)) open(!activeMove(s.extras.move) ? t('Партия или состав комнаты изменились. Выберите участника заново.') : '')
    })
  }

  function incoming(s, id) {
    const move = s.extras.move
    return move?.phase === 'offered' && move.id === id && move.to === s.me && s.connection === 'client' &&
      (!move.from || move.from === s.hostId)
  }

  async function receive(id) {
    const page = screen(t('Принять хост'))
    const progress = box('rn-files-list'), holder = box('rn-files-list')
    page.content.append(progress, holder)
    let receiving = false, previous
    page.watch(s => {
      const move = s.extras.move
      const now = JSON.stringify(move)
      if (now === previous) return
      previous = now
      if (incoming(s, id)) {
        progress.replaceChildren(head(move.fromName ? t('Предложение от {name}', { name: move.fromName }) : t('Передача хоста')),
          consequences(), line(cancelMove(page, move)))
      } else if (receiving && move?.id === id && move.to === s.me) {
        holder.replaceChildren()
        progress.replaceChildren(moveCard(page, s, move))
      } else open()
    })
    try {
      const create = connectionForm ?? (await import('./dialogs.js')).connectionForm
      if (!page.current() || !incoming(status(), id)) return
      const { addresses, view: { sessionId } } = status()
      const consent = input('', 'checkbox')
      consent.required = true
      consent.dataset.roomFiles = 'consent'
      const form = create({ addresses: addresses?.length ? addresses : ['127.0.0.1'] }, true, async host => {
        if (!page.current() || !incoming(status(), id) || !consent.checked || receiving || page.busy) return
        receiving = true
        page.notify(t('Ожидаем ответа…'))
        try {
          const result = await api.exchange('move.receive', { id, host }, sessionId)
          if (!page.current() || page.busy) return
          if (result?.ok === false) throw Error(result.message || t('Операция отклонена.'))
          close()
        } catch (error) {
          if (!page.current() || page.busy) return
          const reason = messageText(error?.message || 'Операция отклонена.')
          if (!incoming(status(), id)) open(reason, true)
          else page.notify(reason, true)
        } finally { receiving = false }
      }, api.web)
      const submit = form.querySelector('button[type=submit]')
      submit.dataset.roomFiles = 'host'
      submit.before(el('label', 'rn-check', consent, t('Принимаю хост со всеми данными партии.')))
      holder.append(form)
    } catch (error) {
      if (page.current()) page.notify(messageText(error?.message || 'Операция отклонена.'), true)
    }
  }

  return { actions, panel, open }
}
