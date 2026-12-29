// Two missing illustrations in the first NP manual. Both peers, the TCP
// relay and a fresh browser profile live only for this check.
import assert from 'node:assert/strict'
import { gameController } from '../../desktop/game.js'
import { example } from '../../desktop/examples.js'
import { randomUUID } from 'node:crypto'
import { createServer, connect } from 'node:net'
import { once } from 'node:events'
import { setTimeout as pause } from 'node:timers/promises'

async function waitFor(test) {
  for (let n = 0; n < 200; n++) {
    if (test()) return
    await pause(25)
  }
  throw Error('Нет подтверждения от тестовой комнаты')
}

export async function collectLan({ page, picture, portrait, origin }) {
  const host = gameController(), guest = gameController()
  const peer = '127.0.0.1', password = randomUUID()
  const wires = new Set()
  const cut = () => { for (const socket of wires) socket.destroy() }
  let proxy
  try {
    const project = await example('lighthouse', portrait, new URL('../../web/portraits/', import.meta.url))
    host.play(project, { seed: 808 })
    const { endpoint } = await host.table.host({ host: peer, port: 0, name: 'Ведущий', password })
    proxy = createServer(a => {
      const b = connect(endpoint.port, peer)
      for (const socket of [a, b]) {
        wires.add(socket)
        socket.on('error', () => socket.destroy())
        socket.on('close', () => {
          wires.delete(socket)
          const other = socket === a ? b : a
          other.destroy()
        })
      }
      a.pipe(b).pipe(a)
    })
    proxy.listen(0, peer)
    await once(proxy, 'listening')
    const seat = await guest.table.join({ ...endpoint, host: peer, port: proxy.address().port, name: 'Лада', password })
    const admission = await host.table.dispatch({ kind: 'assign', actor: 'ira', player: seat.me })
    assert.equal(admission.ok, true, admission.message)
    await waitFor(() => guest.table.status().view?.entities.ira.controlled)
    const step = await guest.table.dispatch({ kind: 'action', actor: 'ira', action: 'Шаг', args: { x: 1, y: 1 } })
    assert.equal(step.ok, true, step.message)

    function verifyParty() {
      const gm = host.table.status().view, player = guest.table.status().view
      for (const view of [gm, player]) {
        const { x, y, силы } = view.entities.ira.fields
        assert.deepEqual([x, y, силы], [1, 1, 2])
        const moves = view.journal.filter(event => event.kind === 'action').map(event => event.command ?? event)
        assert.deepEqual(moves.map(move => [move.actor, move.action]), [['ira', 'Шаг']])
      }
      assert.ok(gm.entities.panel.fields.записка)
      assert.equal(player.entities.panel.fields.записка, undefined)
      assert.equal(player.entities.ira.controlled, true)
      assert.equal(player.revision, gm.revision)
    }
    verifyParty()

    await page.goto(origin)
    await page.exposeFunction('statusForGuest', () => guest.table.status())
    await page.exposeFunction('message', (text, session) => guest.table.sendChat(text, session))
    await page.exposeFunction('resume', () => guest.table.reconnect())
    await page.evaluate(async () => {
      const { mountRunner } = await import('/packages/runner/view.js')
      const runner = mountRunner(document.querySelector('main'), {
        status: window.statusForGuest, sendChat: window.message, reconnect: window.resume,
      })
      window.refresh = async () => runner.update(await window.statusForGuest())
      await window.refresh()
    })

    const tile = '[data-cell="1,1"]', chat = '[data-runner="chat"]', resume = '[data-runner="reconnect"]'
    await picture('lesson/lan/8', 'Гость после хода. Метки указывают клетку Иры и общий чат.', tile, chat)
    await page.locator(chat).first().click()
    const draft = page.getByLabel('Сообщение в чат')
    await draft.fill('Ира у моста')
    await draft.press('Enter')
    await waitFor(() => host.table.status().chat.at(-1)?.text === 'Ира у моста')
    cut()
    await waitFor(() => guest.table.status().connection === 'disconnected')
    await page.evaluate(() => window.refresh())
    assert.ok(!(await page.locator('body').innerText()).includes(password))
    await picture('lesson/lan/9', 'Тест на одном компьютере. На двух устройствах адрес будет другим.', resume)
    await page.locator(resume).click()
    await page.locator(tile).first().waitFor()
    await waitFor(() => guest.table.status().view?.entities.ira.controlled)
    verifyParty()
    assert.equal(guest.table.status().chat.at(-1)?.text, 'Ира у моста')
  } finally {
    guest.close()
    cut()
    proxy?.close()
    host.close()
  }
}
