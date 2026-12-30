import assert from 'node:assert/strict'
import test from 'node:test'
import { silentWave } from '../desktop/smoke-audio.js'
import { mediaRoom } from './web-blocks.js'

test('Web · ГМ выбирает запись по TLS, два слушателя получают только доступные двоичные блоки', async t => {
  const { owner, gm, player, delegate } = await mediaRoom(t)
  const wave = silentWave(54000)
  const input = { name: 'Пробный.wav', mime: 'audio/wav', purpose: 'music', size: wave.length }
  await player.call('upload.begin', input, { code: 400 })
  const { id } = await gm.call('upload.begin', input)
  const first = { id, offset: 0 }
  await gm.call('upload.chunk', { ...first, data: 'text' }, { code: 415 })
  const raw = wave.subarray(0, 49152)
  await gm.call('upload.chunk', first, { raw, code: 400, extra: { 'x-np-sha256': '0'.repeat(64) } })
  await gm.call('upload.chunk', first, { raw, code: 410, extra: { 'x-np-page': 'stale' } })
  await gm.call('upload.cancel', { id })
  const file = await gm.upload('music', input.name, input.mime, wave)
  await gm.call('music.set', { id: file, key: 'track', target: '', stamp: 0 })
  const mix = (await gm.poll(s => s.extras?.music?.active)).extras.music
  assert.ok(mix.playing)
  for (const seat of [owner, player]) {
    const snapshot = await seat.poll(s => s.extras?.music?.active?.id === mix.active.id)
    assert.equal(snapshot.extras.music.clips, undefined)
    assert.ok(!JSON.stringify(snapshot).includes(input.name))
    await seat.call('music.play', { playing: false, stamp: mix.stamp }, { code: 400 })
    const parts = []
    let offset = 0
    while (offset < wave.length) {
      const block = await seat.call('music.chunk', { id: mix.active.id, offset })
      assert.ok(block.data.length > 0)
      offset += block.data.length
      assert.equal(block.offset, offset)
      assert.equal(block.done, offset === wave.length)
      parts.push(block.data)
    }
    assert.equal(parts.length, 3)
    assert.deepEqual(Buffer.concat(parts), wave)
  }
  const before = gm.view.sessionId
  await delegate(gm, owner)
  await gm.call('music.play', { playing: false, stamp: mix.stamp }, { sessionId: before, code: 400 })
  const changed = await owner.poll(s => s.extras?.music?.clips)
  await owner.call('music.clear', { stamp: changed.extras.music.stamp, key: 'set' })
  await player.poll(s => !s.extras?.music?.active)
  await player.call('music.chunk', { id: mix.active.id, offset: 0 }, { code: 400 })
})
