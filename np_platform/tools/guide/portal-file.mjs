// Same two exits as the vote test. This is the exact file opened for the
// annotated walkthrough, rebuilt locally from the shipped character art.
import { readFile } from 'node:fs/promises'
import { portalTable } from '../../test/portal-table.js'
import { encodeProject } from '../../packages/project/index.js'

export async function portalFile() {
  const project = portalTable()
  project.id = 'passage'
  project.name = 'Две двери'
  const { scene, ui } = project.campaign
  for (const [id, key] of [['north', 'ira'], ['south', 'lev']]) {
    const name = key + '.png'
    const picture = await readFile(new URL('../../web/portraits/' + name, import.meta.url))
    project.assets[key] = { name, mime: 'image/png', data: picture.toString('base64') }
    ui.entities[id].portrait = key
  }
  for (const layer of scene.zones) delete layer.logic.properties
  const areas = {
    start: ['wwggggg', 'gggrrrg', 'pppsssg', 'gppsssg', 'gggrrrg', 'wwwgggg'],
    arch: ['wwggggg', 'wwwgggw', 'wgggggw', 'gpppppp', 'gpgwwwg', 'gpgwwwg'],
    stairs: ['rrrrrrr', 'rsssssr', 'rspprsr', 'rspprss', 'rsssssr', 'rrrsrrr'],
  }
  const legend = {
    g: { kind: 'grass', label: 'Трава', color: '#607152' },
    p: { kind: 'road', label: 'Тропа', color: '#b1885e' },
    s: { kind: 'floor', label: 'Двор', color: '#847965' },
    r: { kind: 'rock', label: 'Стена', color: '#4d4848' },
    w: { kind: 'water', label: 'Вода', color: '#295561' },
  }
  for (const [id, rows] of Object.entries(areas)) {
    const map = id === scene.id ? scene.map : scene.atlas.boards[id].map
    map.landscape = { legend: structuredClone(legend), rows }
    map.terrain = rows.map(row => [...row].map(cell => 'rw'.includes(cell) ? 0 : 1))
  }
  return { name: 'two-doors.npprj', bytes: encodeProject(project) }
}
