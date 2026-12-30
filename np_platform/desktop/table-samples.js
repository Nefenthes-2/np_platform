import { encodeEntity, encodePack } from '../packages/project/index.js'
import { openRules } from './open-rules.js'

// The same four portable files are used in the offline guide and in QA.
export function tableSamples() {
  const source = openRules()
  source.campaign.entities.lea = { type: 'Character', fields: { hp: 9, armor: 2, power: 3 } }
  source.campaign.ui.entities.lea = { label: 'Лея', icon: 'bow' }
  source.campaign.entities.torch = { type: 'Supplies', fields: { quantity: 3, contents: 'Сухой трут' } }
  source.campaign.ui.entities.torch = { label: 'Факелы', icon: 'fire' }
  const pack = { format: 2, id: 'shore-kit', name: 'Припас на берегу', version: '1.0',
    entities: { cache: { type: 'Supplies', fields: { quantity: 6, contents: 'Сухари' } } },
    ui: { entities: { cache: { label: 'Дорожный запас', icon: 'bag' } } } }
  const terrain = Array.from({ length: 16 }, (_, y) =>
    Array.from({ length: 24 }, (_, x) => (y < 3 && x > 14 ? 0 : x < 5 ? 2 : 1)))
  return {
    traveller: { name: 'lea.npent', bytes: encodeEntity(source, 'lea') },
    torches: { name: 'torches.npent', bytes: encodeEntity(source, 'torch') },
    shore: { name: 'shore-kit.nppack', bytes: encodePack(pack) },
    coast: { name: 'coast.json', bytes: Buffer.from(JSON.stringify(terrain)) },
  }
}
