import { expeditionBuild } from './expedition.js'

// Один мир, одинаковые координаты героев. Разные фигуры на клетке (68,48)
// и индивидуальная память разведки дают заметить смешение двух карт.
export function atlasBuild() {
  const b = expeditionBuild()
  b.id = 'fixture.atlas'
  const { types, entities } = b.script
  types.План = { fields: { комната: { type:'String' } } }
  types.Техник.relations = { план:'План' }
  entities.компас = { type:'План', fields:{комната:b.scene.id} }
  entities.табличка = { type:'Щит', fields:{x:68, y:48} }
  for (const id of ['ира','лев']) entities[id].relations = { план:'компас' }
  types.Техник.actions.Дверь = {
    do: ["self.план.комната = self.план.комната == 'маяк' ? 'архив' : 'маяк'"],
  }
  b.ui.fields.План = { комната: { label:'Комната', visibility:'gm' } }
  b.ui.entities.табличка = { label:'Номер полки', portrait:'sign' }
  b.ui.actions.Дверь = { label:'Перейти через дверь' }
  b.assets.sign = { mime:'image/png', data:'c2hlbGY=' }
  b.scene.modes.Travel.actions.push('Дверь')
  b.scene.atlas = {
    id:'компас', field:'комната', home:b.scene.id,
    boards: {
      архив: {
        label: 'Читальный зал',
        map: {
          x:'x', y:'y', pieces:['ира','лев','табличка'], fog:{ radius:4 },
          terrain: Array.from({length:56}, () => Array(78).fill(1)),
          landscape: { rows: Array(56).fill('V'.repeat(78)), legend:{ V:{kind:'floor', label:'Старый паркет'} } },
        },
      },
    },
  }
  return b
}
