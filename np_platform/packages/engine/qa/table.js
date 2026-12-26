import assert from 'node:assert/strict'
import { buildProject, decodeSave, encodeSave } from '../../project/index.js'
import { createSession } from '../index.js'
import { ship } from './atlas.js'

export function table(source = ship()) {
  const build = buildProject(source)
  let session = createSession(build, { seed: 414 })
  const view = (user = 'a') => session.view(user)
  const save = () => session.save()
  function request(cmd, user = 'a') {
    const { sessionId, revision } = view(user)
    return { sessionId, revision, requestId: revision + 1, ...cmd }
  }
  function send(cmd, user = 'gm') {
    const reply = session.dispatch(user, request(cmd, user))
    assert.equal(reply.ok, true, reply.message)
    return reply.view
  }
  function deny(cmd, user = 'gm') {
    const before = save()
    const reply = session.dispatch(user, request(cmd, user))
    assert.equal(reply.ok, false)
    assert.deepEqual(reply.view, view(user))
    assert.deepEqual(save(), before)
    return reply
  }
  function reopen() {
    const saved = decodeSave(encodeSave(build, save()), build)
    session = createSession(build, { state: saved })
    assert.deepEqual(save().world, saved.world)
    assert.deepEqual(save().boardExplored, saved.boardExplored)
  }
  const check = (cmd, user = 'a') => session.check(user, request(cmd, user))
  return { view, send, deny, request, save, reopen, check, build, get session() { return session } }
}
