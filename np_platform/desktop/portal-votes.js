// A ballot belongs to a connected seat and a particular entrance, never to
// a character name, the world revision or a saved game. Only Engine can open
// the passage. These votes are advisory and cannot move anyone on their own.
const denied = () => { throw Error('Это голосование уже недоступно.') }

export function portalVotes({ session, people, notify }) {
  const ballots = new Map()
  let key, roster
  function clear() {
    ballots.clear()
    key = roster = undefined
  }
  function disconnect(id) {
    ballots.delete(id)
    roster = undefined
  }

  function voters(view) {
    const { sessionId, revision, portal } = view
    const question = JSON.stringify([sessionId, portal.revision])
    if (question !== key) {
      clear()
      key = question
    }
    const ids = people().filter(row => !row.gm).map(row => row.id)
    // Access to an entrance can change while the party is voting. Recheck
    // projections once per new roster / world state, not once per reply.
    const stamp = JSON.stringify([revision, ids])
    if (roster?.stamp !== stamp) {
      const seats = new Map()
      for (const id of ids) {
        const personal = session().view(id)
        if (personal.sessionId === sessionId && personal.portal?.revision === portal.revision)
          seats.set(id, new Set(personal.portal.choices.map(row => row.id)))
      }
      for (const [id, choice] of ballots) {
        if (!seats.has(id) || (choice !== null && !seats.get(id).has(choice))) ballots.delete(id)
      }
      roster = { stamp, seats }
    }
    return roster.seats
  }

  function summary(seat, view) {
    if (!view.portal) {
      if (seat.gm) clear()
      return
    }
    const seats = voters(view)
    if (!seat.gm && !seats.has(seat.id)) return
    const tally = new Map()
    for (const choice of ballots.values()) tally.set(choice, (tally.get(choice) ?? 0) + 1)
    return {
      revision: view.portal.revision,
      choices: view.portal.choices.map(({ id }) => ({ id, votes: tally.get(id) ?? 0 })),
      against: tally.get(null) ?? 0,
      ...(seat.gm ? { eligible: seats.size } : ballots.has(seat.id) ? { own: ballots.get(seat.id) } : {}),
    }
  }

  function vote(seat, data) {
    if (seat.gm || !data || Object.keys(data).some(k => k !== 'revision' && k !== 'choice') ||
      !people().some(row => row.id === seat.id && !row.gm)) denied()
    const view = session().view(seat.id)
    if (!view.portal || seat.sessionId !== view.sessionId || data.revision !== view.portal.revision) denied()
    const choices = voters(view).get(seat.id)
    if (!choices || (data.choice !== null && !choices.has(data.choice))) denied()
    if (ballots.get(seat.id) !== data.choice) {
      ballots.set(seat.id, data.choice)
      notify()
    }
    return { ok: true }
  }
  return { clear, disconnect, summary, vote }
}
