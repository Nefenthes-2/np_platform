import test from 'node:test'
import assert from 'node:assert/strict'
import { packSound, unpackSound } from '../desktop/sound-set.js'
import { silentWave } from '../desktop/smoke-audio.js'

const track = (id, length) => ({ key:'track', id, label:'Тишина.wav', file:new Blob([silentWave(length)],{type:'audio/wav'}) })

test('Набор звука для партии переносит общий фон, исключение режима и голос поблизости', async () => {
  const clips = [track('',100),track('Duel',200),{...track('npc',300),key:'voice'}]
  const set = packSound('Пристань', clips)
  const restored = await unpackSound(set, 'Пристань')
  assert.deepEqual(restored.map(c=>[c.key,c.id]), [['track',''],['track','Duel'],['voice','npc']])
  for (const [i,c] of restored.entries()) {
    assert.equal(c.file.type, 'audio/wav')
    assert.equal(c.label,clips[i].label)
    assert.deepEqual(await c.file.arrayBuffer(),await clips[i].file.arrayBuffer())
  }
  assert.deepEqual(await packSound('Пристань',restored).arrayBuffer(), await set.arrayBuffer())
})

test('Одинаковые имена NPC не дают смешать две кампании. Оборванная выгрузка отклоняется целиком', async () => {
  const set = packSound('Пристань',[track('',10),track('Fight',100)])
  await assert.rejects(unpackSound(set, 'Другой стол'), /другой кампании/)
  await assert.rejects(unpackSound(set.slice(0,-1), 'Пристань'), /повреждён/)
  await assert.rejects(unpackSound(new Blob([silentWave(120)]), 'Пристань'), /формат/)
})
