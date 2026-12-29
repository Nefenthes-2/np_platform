import {
  catalogue, check, entityLabel, entries, get, group, hasSpecificMembership, identifier, list, move, names,
  own, projectKey, record, sceneBoards, set, setHidden, setMembership,
} from './model.js'
import { terrainOf } from './board.js'
import { mapDialog } from './map.js'
import { boardContext, boardPatch } from './atlas.js'
import { atlasDialog } from './atlas-forms.js'
import { canonical, modeSummary, setStart } from './modes.js'
import { modeInspector, modeOptions, modesPage } from './mode-forms.js'
import { assignmentFields } from './team-forms.js'
import { zonesSection } from './zones.js'
import { panelsPage, practiceDialog, sheetInspector } from './panel-forms.js'
import { timerInspector, timersPage } from './timer-forms.js'
import { parameterInspector, parametersPage } from './parameter-forms.js'
import { generatorInspector, generatorPage } from './generator-library.js'
import { generatorAssets } from '../shared/generator-model.js'
import {
  active, badge, box, button, chooseImage, confirmEdit, dialog, el, heading, hint, input, item,
  jsonDialog, labeled, mini, pair, picture, portrait, recordRow, row, section, select, spacer, stack, title, area,
} from './ui.js'

export function projectDialog(ctx) {
  const { source } = ctx
  const name = input(source.name)
  const id = input(source.id)
  const version = input(source.version)
  const description = area(source.description ?? '', 4)
  description.className = ''
  const cover = chooseImage(ctx, source.cover)
  const rules = input(source.rules.name)
  const release = input(source.rules.version)
  dialog(ctx, 'Свойства проекта', stack(labeled('Название кампании', name),
    pair(labeled('ID проекта', id), labeled('Версия проекта', version)),
    labeled('Описание', description), heading('Обложка'), cover.node,
    pair(labeled('Название правил', rules), labeled('Версия правил', release))),
  () => {
    check(name.value.trim() && version.value.trim(), 'Укажите название и версию проекта.')
    ctx.edit('Свойства проекта', s => {
      s.name = name.value.trim()
      s.id = projectKey(id.value.trim())
      s.version = version.value.trim()
      set(s, 'description', description.value || undefined)
      cover.write(s, s, 'cover')
      set(s.rules, 'name', rules.value.trim() || undefined)
      set(s.rules, 'version', release.value.trim() || undefined)
    })
  })
}

export function sceneDialog(ctx) {
  const scene = ctx.source.campaign.scene
  const name = input(scene?.id || 'start')
  name.readOnly = !!scene?.atlas
  const legacy = canonical(scene?.mode) !== scene?.mode
  const mode = select(modeOptions(scene, legacy), scene?.mode)
  const event = input(scene?.turnStart || '', 'Без события')
  dialog(ctx, 'Стартовая сцена', stack(pair(labeled('ID сцены', name), labeled('Режим', mode)),
    scene?.atlas && hint('ID стартовой карты используется переключателем карт и правилами перехода.'),
    hint('Собственные режимы и переходы настраиваются в разделе «Кампания → Режимы».'),
    labeled('Событие начала хода', event, 'По умолчанию для пошаговых режимов. Укажите то же событие, что в триггерах типов.'),
    button('Подставить turn_start', 'spark', () => { event.value = 'turn_start' }, 'mk-subtle')),
  () => ctx.edit('Стартовая сцена', s => {
    const target = group(s.campaign, 'scene')
    if (!target.atlas) target.id = projectKey(name.value.trim())
    setStart(target, mode.value)
    if (event.value.trim() || own(target, 'turnStart'))
      target.turnStart = event.value.trim() ? identifier(event.value.trim()) : null
    target.participants ??= []
  }))
}

function packDialog(ctx, index) {
  const current = list(ctx.source.packs)[index]
  const id = input(current?.id, 'Например, equipment')
  const version = input(current?.version || '1.0.0')
  const name = input(current?.name)
  dialog(ctx, current ? 'Свойства пакета' : 'Новый пакет',
    stack(labeled('Название пакета', name), pair(labeled('ID пакета', id), labeled('Версия', version))),
    () => {
      const key = projectKey(id.value.trim())
      check(version.value.trim(), 'Укажите версию пакета.')
      check(!list(ctx.source.packs).some((p, i) => p.id === key && i !== index), 'Такой пакет уже есть.')
      ctx.edit('Пакет · ' + key, s => {
        const pack = current ? s.packs[index] : { entities: {} }
        pack.id = key
        pack.version = version.value.trim()
        set(pack, 'name', name.value.trim() || undefined)
        if (!current) (s.packs ??= []).push(pack)
      }, { layer: null })
    })
}

export function packJSON(ctx, i) {
  const pack = list(ctx.source.packs)[i]
  jsonDialog(ctx, pack ? 'Содержимое пакета' : 'Подключить пакет', pack || { id: '', version: '1.0.0', entities: {} },
    value => {
      check(record(value) && record(value.entities) && value.version && projectKey(value.id),
        'Пакету нужны id, version и entities.')
      check(names(value).every(key => ['id', 'name', 'version', 'entities'].includes(key)),
        'В пакет входят только id, name, version и entities.')
      check(!list(ctx.source.packs).some((p, index) => p.id === value.id && index !== i), 'Такой пакет уже есть.')
      ctx.edit('Подключён пакет · ' + value.id, s => {
        if (pack) s.packs[i] = value
        else (s.packs ??= []).push(value)
      }, { layer: null })
    }, 'Выберите JSON-файл пакета или вставьте его содержимое. Механики остаются в правилах.', true)
}

function movement(ctx, listName, index) {
  const packs = listName === 'packs'
  const values = packs ? ctx.source.packs : ctx.source.campaign.scene.participants
  return [-1, 1].map(offset => {
    const control = mini(offset === -1 ? 'Выше' : 'Ниже', offset === -1 ? 'up' : 'down', () =>
      ctx.edit(packs ? 'Порядок пакетов' : 'Порядок участников',
        s => move(packs ? s.packs : s.campaign.scene.participants, index, offset), { layer: null }))
    control.disabled = !values[index + offset]
    return control
  })
}

function packages(ctx) {
  const { source } = ctx
  const packs = list(source.packs)
  const layers = packs.map((pack, i) =>
    recordRow((i + 1) + '. ' + (pack.name || pack.id), pack.id + ' · ' + pack.version + ' · Сущности · ' +
      names(pack.entities).length, 'cube', () => packDialog(ctx, i),
    movement(ctx, 'packs', i), mini('Содержимое пакета', 'code', () => packJSON(ctx, i)),
    mini('Отключить пакет', 'trash', () => confirmEdit(ctx, 'Отключить пакет?', 'Проверьте связи с объектами пакета «' +
      pack.id + '». Число сущностей — ' + names(pack.entities).length + '.', 'Отключить',
    () => ctx.edit('Отключён пакет · ' + pack.id, s => s.packs.splice(i, 1), { layer: null })))))
  const overrides = [...catalogue(source)].filter(([, info]) => info.below)
  return stack(heading('Правила и пакеты'),
    section('Правила', recordRow(source.rules.name || 'NP Script', source.rules.version || 'Без версии', 'book',
      () => ctx.go({ page: 'rules' })), row(button('Выбрать .npscript', 'open', ctx.rulesJSON),
      button('Свойства', 'settings', () => projectDialog(ctx)))),
    section('Пакеты по порядку', hint('После правил применяются пакеты сверху вниз, затем кампания. Совпадающий ID заменяет всю сущность.'),
      layers, row(button('Новый пакет', 'plus', () => packDialog(ctx)),
        button('Подключить JSON', 'open', () => packJSON(ctx)))),
    section('Замены сущностей', overrides.length ? overrides.map(([id, info]) => {
      const parts = []
      for (let it = info; it; it = it.below) parts.unshift(it.layer.title)
      return recordRow(entityLabel(source, id), parts.join(' → '), 'copy',
        () => ctx.go({ page: 'entities', id, layer: null }))
    }) : hint('У каждой сущности один источник.')))
}

function cast(ctx) {
  const { source } = ctx
  const all = catalogue(source)
  const scene = source.campaign.scene
  function membership(id, include) {
    if (include && get(source.campaign.ui?.entities, id)?.ownerField)
      return ctx.message('Личный предмет не может быть участником. Снимите привязку в его карточке.', true)
    const choices = include ? assignmentFields(ctx, id) : null
    const change = () => ctx.edit('Состав · ' + id, s => {
      if (include) choices.include(s, id)
      else setMembership(group(s.campaign, 'scene'), id, false)
    })
    if (choices?.needed) return dialog(ctx, 'Включить в состав · ' + entityLabel(source, id),
      stack(choices.hasTeams && hint('Выберите команду в каждом режиме, где участвует вся сцена.'), choices.node), change,
      { ok: 'Включить' })
    if (!include && hasSpecificMembership(scene, id)) {
      return confirmEdit(ctx, 'Исключить из состава?', entityLabel(source, id) +
        ' также покинет команды и особые составы режимов, зон и тренировки.', 'Исключить', change)
    }
    try { change() } catch (e) { ctx.message(e.message, true) }
  }
  const participant = list(scene?.participants)
  const queue = participant.map((id, i) =>
    recordRow((i + 1) + '. ' + entityLabel(source, id), all.get(id)?.entity?.type || 'Сущность не найдена',
      portrait(source, id), () => ctx.go({ page: 'entities', id, layer: null }),
      movement(ctx, 'participants', i), mini('Исключить из состава', 'minus', () => membership(id, false))))
  const rest = [...all].filter(([id]) => !participant.includes(id)).map(([id, { entity }]) =>
    recordRow(entityLabel(source, id), entity?.type, portrait(source, id), () => membership(id, true),
      mini('Включить в состав', 'plus', () => membership(id, true))))
  return stack(heading('Участники', button('Создать', 'plus', () => ctx.newEntity())),
    hint('По умолчанию первым ходит участник с меньшим приоритетом типа. В режиме можно задать команды и инициативу по полю.'),
    recordRow('Состав тренировки', scene?.practice === undefined ? 'Все доступные участники' :
      list(scene.practice).map(id => entityLabel(source, id)).join(', ') || 'Нужен хотя бы один герой',
    'play', () => practiceDialog(ctx)),
    section('В составе', queue.length ? queue : hint('Добавьте управляемых персонажей из списка ниже.')),
    section('Остальные сущности', rest.length ? rest : hint('Вне состава никого нет.')))
}

function privacy(ctx) {
  const { source } = ctx
  const hidden = list(source.campaign.scene?.hidden)
  const keys = new Set([...catalogue(source).keys(), ...hidden])
  return stack(heading('Доступ к сущностям'), hint('Скрытые сущности видны только ГМу. Для отдельных полей задайте видимость в правилах или карточке сущности.'),
    sceneBoards(source.campaign.scene).some(([, b]) => b?.map?.terrain?.id) &&
      hint('Если скрыть объект с сеткой, игроки потеряют доступ к соответствующей карте. Для сокрытия цен задайте видимость поля «Только ГМу».'),
    [...keys].map(id => {
      const secret = hidden.includes(id)
      const owner = get(source.campaign.ui?.entities, id)?.ownerField
      const change = () => {
        const apply = () => ctx.edit('Видимость · ' + id, s => setHidden(group(s.campaign, 'scene'), id, !secret))
        if (!secret && list(source.campaign.scene?.practice).includes(id))
          return confirmEdit(ctx, 'Скрыть героя?', 'Герой также покинет состав тренировки.', 'Скрыть', apply)
        apply()
      }
      return recordRow(entityLabel(source, id), id, portrait(source, id),
        () => ctx.go({ page: 'entities', id, layer: null }),
        active(button(secret ? 'Только ГМ' : owner ? 'Владельцу' : 'Всем', secret || owner ? 'lock' : 'eye', change), secret))
    }))
}

function assets(ctx) {
  const { source } = ctx
  const templates = list(source.campaign.generators).map(t => ({ name: t?.name, images: generatorAssets(t) }))
  return stack(heading('Изображения'), hint('Прикрепляйте изображения к карточкам, обложке, карте или шаблонам вылазок. Удалять можно свободные файлы.'),
    entries(source.assets).map(([key, asset]) => {
      const refs = entries(source.campaign.ui?.entities).filter(([, meta]) => meta.portrait === key).map(([id]) => id)
      if (source.cover === key) refs.push('Обложка')
      for (const t of templates) if (t.images.has(key)) refs.push('Вылазка · ' + t.name)
      for (const [id, board] of sceneBoards(source.campaign.scene)) {
        if (board?.map?.background === key) refs.push('Подложка · ' + (board.label || id || board.id))
      }
      return recordRow(asset.name, refs.length ? refs.join(', ') : 'Не используется', picture(asset),
        () => dialog(ctx, asset.name, stack(picture(asset), hint(key + ' · ' + asset.mime))), !refs.length &&
        mini('Удалить изображение', 'trash', () => confirmEdit(ctx, 'Удалить изображение?', asset.name, 'Удалить',
          () => ctx.edit('Удалено изображение', s => { delete s.assets[key] }))))
    }))
}

function overview(ctx) {
  const { source } = ctx
  const scene = source.campaign.scene
  const tiles = terrainOf(source, ctx.inspection)
  return stack(heading(source.name, badge(source.version),
    mini('Свойства проекта', 'edit', () => projectDialog(ctx))),
  source.description && el('p', 'mk-description', source.description),
  section('Стартовая сцена', recordRow(scene?.id || 'Указать сцену',
    modeSummary(scene), 'flag', () => sceneDialog(ctx),
    button('Настроить режимы', 'compass', () => ctx.go({ tab: 'modes' }))),
  recordRow(scene?.map ? 'Карта · ' + (tiles[0]?.length || 0) + ' × ' + tiles.length : 'Без карты',
    scene?.map ? 'Фигур · ' + list(scene.map.pieces).length : 'Создать сетку', 'map', () => mapDialog(ctx),
    scene?.map && mini('К карте', 'right', () => ctx.go({ ...boardPatch(ctx.state, null), page: 'map' }))),
  scene?.map && recordRow('Карты мира', scene.atlas ? 'Карт · ' + (names(scene.atlas.boards).length + 1) +
    ' · ' + scene.atlas.id + '.' + scene.atlas.field : 'Добавить связанную карту', 'link', () => atlasDialog(ctx)),
  recordRow('Состав · ' + list(scene?.participants).length, list(scene?.participants).map(id => entityLabel(source, id)).join(', '),
    'people', () => ctx.go({ tab: 'cast' }))),
  row(button('Свойства проекта', 'settings', () => projectDialog(ctx)),
    button('Проверить', 'check', ctx.validate), button('Исходник', 'code', ctx.sourceJSON)),
  section('Передача игры', hint('Черновик можно сохранить с ошибками. Пробная партия и экспорт используют отдельную проверенную копию.'),
    row(button('Сохранить копию', 'save', () => ctx.save(true)), button('Экспорт', 'export', ctx.exportProject),
      button('Пробная партия', 'play', ctx.preview, 'mk-primary'))))
}

export function campaignPage(ctx) {
  const { source, state } = ctx
  const tabs = [
    ['overview', 'Проект', 'flag', overview], ['modes', 'Режимы', 'compass', ctx => modesPage(ctx, zonesSection(boardContext(ctx)))],
    ['timers', 'Таймеры', 'time', timersPage], ['parameters', 'Параметры', 'settings', parametersPage],
    ['generators', 'Вылазки', 'dice', generatorPage],
    ['packs', 'Правила и пакеты', 'book', packages],
    ['cast', 'Участники', 'people', cast], ['panels', 'Листы героев', 'book', panelsPage],
    ['privacy', 'Доступ', 'lock', privacy], ['assets', 'Изображения', 'image', assets],
  ]
  const current = tabs.find(tab => tab[0] === state.tab) || tabs[0]
  return {
    left: stack(heading('Кампания'), tabs.map(([key, name, glyph]) => {
      const tab = item(name, '', glyph, () => ctx.go({ tab: key }), key === current[0])
      tab.dataset.campaign = key
      return tab
    })),
    main: current[3](ctx),
    side: current[0] === 'generators' ? generatorInspector() :
      current[0] === 'timers' ? timerInspector(ctx) : current[0] === 'modes' ? modeInspector(ctx) :
      current[0] === 'parameters' ? parameterInspector(ctx) : current[0] === 'panels' ? sheetInspector(ctx) :
      stack(get(source.assets, source.cover) && box('mk-cover', picture(source.assets[source.cover])),
      heading('Сводка'), ...[
        ['Типов', names(source.rules.types).length], ['Сущностей', catalogue(source).size],
        ['Пакетов', list(source.packs).length], ['Участников', list(source.campaign.scene?.participants).length],
        ['Только для ГМа', list(source.campaign.scene?.hidden).length],
      ].map(([label, count]) => row(label, spacer(), badge(count))),
      button('Применить другие правила', 'book', ctx.rulesJSON),
      button('NP Project · JSON', 'code', ctx.sourceJSON)),
  }
}
