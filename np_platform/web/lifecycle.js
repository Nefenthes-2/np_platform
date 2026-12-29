import { randomBytes } from 'node:crypto'
import { browserTable } from './table.js'

const secret = () => randomBytes(32).toString('hex')
const failure = (status, message) => Object.assign(Error(message), { status })
const stale = () => failure(409, 'Состав столов или партия изменились. Проверьте обновлённые данные и подтвердите ещё раз.')

// A document, a seat in a room and a game have different lifetimes.
// Only the launcher can mint a ticket. It never appears in HTTP paths or invitations.
export function lifecycle({ desktopPort, returnWindowMs, idleMs, heartbeatMs, background, backups, storageRoot, saveBackground, stop }) {
  const tabs = new Map(), tickets = new Map()
  const all = () => [...tabs.values()]
  const canJoin = number => number === desktopPort || all().some(t => t.table.port === number)
  let timer, vacantSince, closed = false, preparing = false
  function active() {
    return background || all().some(t => !t.detached || t.table.playing || t.table.busy || t.pending || t.finalizing)
  }
  function reconsider() {
    if (all().some(t => !t.detached)) vacantSince = null
    else vacantSince ??= Date.now()
    if (closed || active()) {
      clearTimeout(timer)
      timer = null
    } else if (!timer) {
      timer = setTimeout(() => {
        timer = null
        if (!closed && !active()) stop()
      }, Math.max(0, vacantSince + idleMs - Date.now()))
      timer.unref()
    }
  }

  function issue() {
    if (closed) throw Error('Сервер остановлен.')
    const now = Date.now()
    for (const [key, until] of tickets) if (until <= now) tickets.delete(key)
    if (tickets.size >= 64) throw Error('Откройте уже запущенное окно NP Runner.')
    const key = secret()
    tickets.set(key, now + 120000)
    // Give a relaunch during the idle countdown a full window to open the browser.
    if (vacantSince) {
      vacantSince = now
      clearTimeout(timer)
      timer = null
      reconsider()
    }
    return key
  }

  function release(id) {
    const tab = tabs.get(id)
    if (!tab) return
    clearTimeout(tab.expire)
    tabs.delete(id)
    tab.table.close()
  }

  async function expire(id, tab) {
    if (tabs.get(id) !== tab || !tab.detached || tab.finalizing || tab.failed || tab.pending || tab.table.busy) return
    tab.finalizing = true
    try {
      // Capture and disconnect in the same event-loop turn. A player's last
      // acknowledged move is included, and there is no further writable room.
      const saved = tab.table.archive('disconnect')
      tab.table.hostOffline()
      await saved
      release(id)
    } catch {
      // Failed disk write: retain the local game for the owner to rescue.
      tab.failed = true
    } finally {
      tab.finalizing = false
      reconsider()
    }
  }

  function detach(id, tab, soft = false) {
    if (tabs.get(id) !== tab || tab.finalizing) return
    if (tab.detached) {
      if (!soft) tab.soft = false
      return
    }
    tab.detached = Date.now()
    tab.soft = soft
    tab.confirmation = null
    tab.expire = setTimeout(() => expire(id, tab), returnWindowMs)
    tab.expire.unref()
    reconsider()
  }

  function attach(tab) {
    clearTimeout(tab.expire)
    tab.detached = 0
    tab.failed = tab.soft = false
    tab.confirmation = null
    tab.seen = Date.now()
    reconsider()
  }
  function touch(id, tab, page) {
    if (tabs.get(id) !== tab || tab.page !== page || tab.finalizing || tab.detached && !tab.soft) return false
    if (tab.detached) attach(tab)
    else tab.seen = Date.now()
    return true
  }

  function sweep() {
    const now = Date.now()
    for (const [id, tab] of tabs) {
      if (tab.detached) {
        if (now - tab.detached >= returnWindowMs) void expire(id, tab)
      } else {
        const idle = tab.watching ? heartbeatMs : tab.table.active ? 2 * 60 * 60 * 1000 : 2 * 60 * 1000
        if (!tab.pending && now - tab.seen >= idle) detach(id, tab, true)
      }
    }
  }

  function start(token, arg) {
    const joinPort = arg?.joinPort ?? null
    if (joinPort !== null && (!Number.isInteger(joinPort) || joinPort < 1024 || joinPort > 65535))
      throw Error('Неверная ссылка для входа.')
    let tab = tabs.get(token), resumed = false
    if (token && (!tab || tab.finalizing)) throw failure(410, 'Сеанс вкладки завершён.')
    if (tab && tab.joinPort !== joinPort) throw Error('Приглашение относится к другой вкладке.')
    const owner = arg?.ticket != null
    if (owner) {
      if (token || joinPort || !(tickets.get(arg.ticket) > Date.now()))
        throw failure(403, 'Ссылка владельца недействительна. Заново запустите NP Runner Web.')
      tickets.delete(arg.ticket)
    }
    if (!tab) {
      sweep()
      // Reclaim only a closed owner document, never a guest or another open window.
      const prior = owner && [...tabs].filter(([, t]) => t.owner && t.detached && t.table.playing &&
        !t.pending && !t.table.busy && !t.finalizing).sort((a, b) => b[1].detached - a[1].detached)[0]
      if (prior) {
        tabs.delete(prior[0])
        tab = prior[1]
        resumed = true
      } else {
        if (tabs.size >= 32) {
          const idle = [...tabs].find(([, t]) => t.detached && !t.table.active && !t.pending)
          if (idle) release(idle[0])
          else if (!owner || tabs.size >= 33) throw Error('Слишком много открытых столов. Закройте лишние вкладки и подождите.')
        }
        tab = { owner, joinPort, page: 0, pending: 0, table: browserTable({
          joinPort, canJoin, backups: owner ? backups : null, storageRoot: owner ? storageRoot : undefined,
        }) }
      }
      token = secret()
      tabs.set(token, tab)
    }
    tab.watching = arg?.watch === true
    attach(tab)
    return { token, page: ++tab.page, owner: tab.owner, recovery: !!(backups && tab.owner), resumed, ...tab.table.snapshot() }
  }

  // This fingerprint stays server-side. Polling alone does not invalidate a confirmation.
  function fingerprint() {
    return JSON.stringify([background, ...[...tabs].map(([key, t]) =>
      [key, t.page, !!t.detached, t.table.activity, t.table.port, t.table.playing])])
  }
  function describe(tab) {
    const others = all().filter(t => t !== tab)
    const nonce = secret()
    tab.confirmation = { nonce, until: Date.now() + 60000, stamp: fingerprint() }
    return {
      background, idleSeconds: Math.ceil(idleMs / 1000), nonce,
      otherTabs: others.filter(t => !t.detached).length,
      otherTables: others.filter(t => t.table.playing).length,
      rooms: all().filter(t => t.table.port).length,
      playing: tab.table.playing, canSave: tab.table.canSave,
    }
  }
  function archiveAll() {
    return Promise.all(all().filter(t => !t.finalizing).map(t => t.table.archive('exit')))
  }
  function authorize(tab, arg) {
    if (!tab.owner || tab.joinPort || tab.table.guest || tab.detached || arg?.page !== tab.page)
      throw failure(403, 'Только владелец локального сервера может им управлять.')
    if (tab.table.busy || preparing) throw stale()
  }
  async function manage(tab, method, arg) {
    authorize(tab, arg)
    if (method === 'backupList' || method === 'backupPolicy') {
      if (!backups) throw Error('Для автосохранений запустите приложение из своей папки.')
      const result = await (method === 'backupList' ? backups.list() : backups.update(arg.options))
      authorize(tab, arg)
      return result
    }
    if (method === 'serverInfo') return describe(tab)
    if (method === 'serverBackground') {
      if (typeof arg.background !== 'boolean') throw Error('Выберите режим работы сервера.')
      if (background !== arg.background) {
        saveBackground(arg.background)
        background = arg.background
        reconsider()
      }
      return describe(tab)
    }
    if (method !== 'serverStop' || arg.confirm !== true) throw failure(403, 'Подтвердите остановку сервера.')
    const prior = tab.confirmation
    tab.confirmation = null
    if (!prior || prior.nonce !== arg.nonce || prior.until <= Date.now() || prior.stamp !== fingerprint() ||
        all().some(t => t.pending || t.table.busy)) throw stale()
    preparing = true
    try {
      await archiveAll()
      await backups?.drain()
      // A guest may still make a move over TLS while the disks are busy.
      if (prior.stamp !== fingerprint() || all().some(t => t.pending || t.table.busy)) throw stale()
      return { stopped: true }
    } finally { preparing = false }
  }

  const interval = setInterval(sweep, Math.min(1000, heartbeatMs))
  interval.unref()
  return {
    tabs, start, detach, issue, manage, reconsider, touch, authorize,
    async close(archived) {
      closed = true
      clearTimeout(timer)
      clearInterval(interval)
      tickets.clear()
      const saving = archived ? null : archiveAll()
      for (const id of tabs.keys()) release(id)
      try { await saving } finally { await backups?.drain() }
    },
  }
}
