import { readFileSync } from 'node:fs'

// The same steps power the full manual and smaller, self-contained booklets.
export function sections(flag) {
  if (flag === '--platform') return {
    title: 'NP Platform · мастерская, карты, зоны, порталы и игра в комнате',
    chapters: [
      'platform.json', 'platform-table.json', 'platform-maker.json', 'platform-gestures.json', 'platform-inspector.json', 'platform-editors.json',
      'platform-fragments.json', 'platform-calibration.json',
      'platform-zones.json', 'platform-graph.json', 'platform-vote.json', 'platform-access.json', 'platform-paper.json',
      'platform-desk.json', 'platform-placement.json', 'platform-retry.json', 'platform-player-view.json', 'platform-handover.json', 'platform-media.json',
      'platform-presence.json', 'platform-turn-notice.json', 'platform-personal-map.json', 'platform-quick-access.json', 'platform-modifiers.json',
      'platform-workshop-edits.json',
      'platform-loot.json', 'platform-farhex.json', 'platform-watch5.json',
    ].flatMap(file =>
      JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'))),
  }
  if (flag === '--packs') return {
    title: 'Пакеты, правки ведущего и обмен в комнате',
    chapters: ['packs-maker.json', 'packs-runner.json', 'packs-web.json'].flatMap(file =>
      JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'))),
  }
  if (flag === '--studio') return {
    title: 'От черновика к игре',
    chapters: JSON.parse(readFileSync(new URL('./studio.json', import.meta.url), 'utf8')),
  }
  const chapters = JSON.parse(readFileSync(new URL('./chapters.json', import.meta.url), 'utf8'))
  if (!flag) return { title: 'Восстановление, карты, шаблоны и ходы', chapters }
  const prefix = /^--prefix=([a-z0-9-]+)$/.exec(flag)?.[1]
  if (!prefix) throw Error('Expected --platform, --studio, --packs or --prefix=<step ID prefix>')
  const selected = chapters.map(c => ({ ...c, steps: c.steps.filter(([id]) => id.startsWith(prefix)) }))
    .filter(c => c.steps.length)
  if (!selected.length) throw Error('No steps matching ' + prefix)
  const title = prefix === 'tpl-' ? 'Шаблоны вылазок' :
    prefix === 'server-' ? 'Сервер и восстановление партии' : 'Игровой стол и редактор'
  return { title, chapters: selected }
}
