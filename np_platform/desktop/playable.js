// A free table can be authored while the party is already connected.
// An initiative order still needs someone to take the first turn.
export function playable(scene) {
  if (scene.participants.length) return true
  return scene.mode === 'free' || scene.mode === 'Travel' || scene.modes?.[scene.mode]?.flow === 'free'
}
