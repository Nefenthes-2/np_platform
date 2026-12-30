import { assetGroups } from './asset-registry.js'
import { check, entries, group, list, own, projectKey, sceneBoards, set } from './model.js'
import { active, badge, box, button, confirmEdit, dialog, el, heading, hint, input, labeled,
  mini, picture, recordRow, row, section, select, span, spacer, stack } from './ui.js'

function references(source) {
  const links = new Map()
  function use(id, purpose) {
    if (typeof id !== 'string' || !id) return
    if (!links.has(id)) links.set(id, new Set())
    links.get(id).add(purpose)
  }
  function layer(campaign, prefix) {
    for (const [id, info] of entries(campaign?.ui?.entities)) {
      const who = info?.label && info.label !== id ? info.label + ' · ' + id : id
      use(info?.portrait, prefix + 'Портрет · ' + who)
    }
    for (const template of list(campaign?.templates))
      use(template?.ui?.portrait, prefix + 'Шаблон сущности · ' + (template?.label || template?.id || ''))
    function textures(key, board) {
      for (const zone of list(board?.zones)) {
        const name = board?.label || key || board?.id || ''
        use(zone?.visual?.texture, prefix + 'Зона · ' + (zone?.label || zone?.id || '') + ' · ' + name)
      }
    }
    for (const [key, board] of sceneBoards(campaign?.scene)) {
      use(board?.map?.background, prefix + 'Подложка · ' + (board?.label || key || board?.id))
      textures(key, board)
    }
    for (const [key, board] of entries(campaign?.maps)) {
      use(board?.map?.background ?? board?.background, prefix + 'Карта · ' + (board?.label || key))
      textures(key, board)
    }
    const hidden = new Set(list(campaign?.scene?.hidden))
    for (const template of list(campaign?.generators)) {
      const label = prefix + 'Вылазка · ' + (template?.name || template?.id || '')
      for (const background of list(template?.backgrounds)) use(background?.asset, label)
      for (const entity of list(template?.entities)) {
        use(entity?.portrait, label)
        const id = entity?.source
        if (id && !entity.icon && !entity.portrait && !hidden.has(id) && own(campaign?.ui?.entities, id)) {
          const meta = campaign.ui.entities[id]
          if (!meta?.ownerField) use(meta?.portrait, label)
        }
      }
    }
  }
  use(source.cover, 'Обложка')
  layer(source.campaign, '')
  for (const pack of list(source.packs)) layer(pack, 'Пакет ' + (pack?.name || pack?.id) + ' · ')
  return links
}

// Keep logical IDs distinct even if multiple layers use the same bytes.
// An undeclared but referenced ID can also be repaired without editing JSON.
export function resourceRows(source) {
  const links = references(source)
  const rows = [], declared = new Set(), aliases = new Map()
  function append(id, asset, index, at, owner) {
    const row = {
      id, asset, index, owner, at: at + '.' + id, key: JSON.stringify([index, id]),
      uses: [...(links.get(id) ?? [])], missing: !asset || !!asset.missing,
    }
    rows.push(row)
    declared.add(id)
    if (!row.missing) {
      if (!aliases.has(asset.path)) aliases.set(asset.path, [])
      row.aliases = aliases.get(asset.path)
      row.aliases.push(id)
    }
  }
  for (const { doc, index, at } of assetGroups(source)) {
    const owner = index < 0 ? '' : 'Пакет · ' + (doc.name || doc.id || index + 1)
    for (const [id, asset] of entries(doc.assets)) append(id, asset, index, at, owner)
  }
  for (const id of links.keys()) if (!declared.has(id)) append(id, null, -1, 'assets', '')
  return rows
}

export function resourceErrors(source) {
  return resourceRows(source).filter(r => r.missing).map(r => ({
    code: 'ASSET_MISSING', path: r.at, resource: r.key,
    message: 'Нет изображения «' + r.id + '» · ' + (r.asset?.path || 'нет записи') +
      (r.uses.length ? ' · ' + r.uses.join(', ') : ' · не используется'),
  }))
}

function sizeOf(bytes) {
  if (bytes == null) return 'Нет файла'
  if (bytes < 1024) return bytes + ' Б'
  const unit = bytes < 1024 ** 2 ? 1024 : 1024 ** 2
  return (bytes / unit).toLocaleString('ru', { maximumFractionDigits: 1 }) + (unit === 1024 ? ' КиБ' : ' МиБ')
}

function details(ctx, asset) {
  return [asset?.mime?.split('/')[1]?.toUpperCase(), sizeOf(ctx.draft.registry.byteLength(asset))].filter(Boolean).join(' · ')
}

function tag(control, name) {
  control.dataset.maker = 'asset-' + name
  return control
}

function describe(entry) {
  return [entry.asset?.name, entry.id, entry.owner].filter(Boolean).join(' · ')
}

function resourceDialog(ctx, rows, entry) {
  const { source } = ctx
  const initial = entry?.missing ? null : entry?.asset
  let next = initial
  let picking = false
  let serial = 1
  const ids = new Set(rows.map(r => r.id))
  while (ids.has('image' + serial)) serial++
  const key = tag(input(entry?.id ?? 'image' + serial), 'id')
  key.readOnly = !!entry
  key.maxLength = 256
  const name = tag(input(entry?.asset?.name ?? '', 'Имя файла'), 'name')
  name.maxLength = 256
  const choice = rows.filter(r => !r.missing && r.index < 0 && r !== entry)
  const reuse = tag(select([['', 'Выберите изображение…'], ...choice.map(r => [r.id, describe(r)])], ''), 'reuse')
  const preview = box('mk-resource-sample')
  const notice = box('mk-alert')
  notice.setAttribute('role', 'alert')
  function show() {
    preview.replaceChildren(next ? picture(next, next.name, 'image') :
      hint(entry?.missing ? 'Исходный файл недоступен.' : 'Выберите файл для предварительного просмотра.'))
    if (next) preview.append(hint(next.name + ' · ' + details(ctx, next)))
  }
  function choose(asset) {
    if (!entry && (!name.value.trim() || name.value === next?.name)) name.value = asset.name
    if (!name.value.trim()) name.value = asset.name
    next = asset
    notice.textContent = ''
    show()
  }
  reuse.onchange = () => {
    const other = choice.find(r => r.id === reuse.value)
    if (other) return choose(other.asset)
    if (name.value === next?.name) name.value = entry?.asset?.name ?? ''
    next = initial
    notice.textContent = ''
    show()
  }
  const browse = tag(button('Выбрать файл', 'open', async () => {
    picking = true
    browse.disabled = reuse.disabled = true
    try {
      // The background picker preserves the bytes. Portrait mode resizes.
      const file = await ctx.api.pickImage('background')
      if (!file || !modal.open || source !== ctx.source) return
      reuse.value = ''
      choose(file)
    } catch (error) { notice.textContent = error.message }
    finally { picking = false; browse.disabled = reuse.disabled = false }
  }), 'file')
  show()
  const caption = !entry ? 'Добавить изображение' : entry.missing ? 'Восстановить изображение' : 'Заменить изображение'
  const body = stack(row(labeled('ID изображения', key), labeled('Имя изображения', name)),
    entry && hint('Назначения останутся у ID «' + entry.id + '». Другие ID сохранят свои файлы.'),
    entry?.missing && entry.asset && el('code', 'mk-resource-path', entry.asset.path),
    preview, ctx.api.pickImage && browse,
    choice.length > 0 && labeled('Взять файл из проекта', reuse),
    !ctx.api.pickImage && !choice.length && hint('Выбор файла недоступен в этой оболочке.'),
    notice)
  const modal = dialog(ctx, caption, body, () => {
    check(!picking, 'Дождитесь выбора изображения.')
    check(ctx.source === source, 'Проект изменился. Откройте изображение заново.')
    check(next, 'Выберите файл или одно из изображений проекта.')
    const id = entry ? entry.id : projectKey(key.value.trim())
    check(entry || !ids.has(id), 'Такой ID уже есть. Для замены откройте его в списке.')
    const label = name.value.trim()
    check(label && !/[\\:*?"<>|\u0000-\u001f]/.test(label) &&
      label.split('/').every(part => part && !/[. ]$/.test(part)), 'Укажите имя без системного пути.')
    const index = entry?.index ?? -1
    ctx.edit(caption + ' · ' + id, s => {
      const owner = index < 0 ? s : s.packs[index]
      set(group(owner, 'assets'), id, { ...next, name: label })
    }, { resource: JSON.stringify([index, id]), resourceQuery: '', resourceFilter: 'all' })
  }, { focus: entry && ctx.api.pickImage ? browse : key })
}

function inspector(ctx, rows, entry) {
  if (!entry) {
    const files = new Map()
    for (const { asset, missing } of rows) if (!missing)
      files.set(asset.path, ctx.draft.registry.byteLength(asset))
    return stack(heading('Ресурсы проекта'), row('Логических ID', spacer(), badge(rows.length)),
      row('Файлов', spacer(), badge(files.size)),
      row('Объём', spacer(), badge(sizeOf([...files.values()].reduce((a, b) => a + b, 0)))),
      hint('Выберите строку, чтобы увидеть изображение, путь и места использования.'),
      hint('У нескольких ID может быть общий файл. Заменив один ID, вы сохраните остальные.'))
  }
  const { asset, missing, uses } = entry
  const lineage = entry.aliases?.filter(id => id !== entry.id)
  const open = tag(button('Открыть целиком', 'image', () =>
    dialog(ctx, asset.name, box('mk-resource-full', picture(asset, asset.name, 'image')), null, { cls: 'mk-wide' })), 'open')
  return stack(heading(entry.id), entry.owner && badge(entry.owner),
    missing ? box('mk-alert', 'Изображение недоступно') : box('mk-resource-sample', picture(asset, asset.name, 'image')),
    asset && stack(el('strong', '', asset.name), hint(details(ctx, asset)),
      el('code', 'mk-resource-path', asset.path)),
    row(tag(button(missing ? 'Восстановить' : 'Заменить', 'open', () => resourceDialog(ctx, rows, entry), 'mk-primary'), 'replace'),
      !missing && open),
    lineage?.length > 0 && hint('Тот же файл · ' + lineage.join(', ')),
    section('Использование', uses.length ? uses.map(text => hint(text)) : hint('Нет назначений.')))
}

export function resourcesPage(ctx) {
  const { source, state } = ctx
  const rows = resourceRows(source)
  const selected = rows.find(r => r.key === state.resource)
  const missing = rows.filter(r => r.missing).length
  const add = tag(button('Добавить', 'plus', () => resourceDialog(ctx, rows), 'mk-primary'), 'add')
  const search = tag(input(state.resourceQuery || '', 'Имя, ID или назначение', 'search'), 'query')
  search.setAttribute('aria-label', 'Поиск изображений')
  const filter = tag(select([['all', 'Все · ' + rows.length], ['missing', 'Без файла · ' + missing],
    ['used', 'Используются'], ['unused', 'Без назначений'], ['shared', 'Общий файл']], state.resourceFilter ?? 'all'), 'filter')
  filter.setAttribute('aria-label', 'Фильтр изображений')
  const listNode = box('mk-resource-list')
  const empty = hint(rows.length ? 'Нет совпадений. Измените фильтр или строку поиска.' :
    'Здесь появятся изображения обложки, персонажей, карт и вылазок.')
  const matches = []
  for (const entry of rows) {
    const { key, id, index, asset, uses, owner, missing } = entry
    const text = uses.length ? uses.join(', ') : 'Не используется'
    const remove = !uses.length && index < 0 && tag(mini('Удалить изображение', 'trash', () =>
      confirmEdit(ctx, 'Удалить изображение?', describe(entry), 'Удалить', () => {
        check(ctx.source === source, 'Проект изменился. Откройте список заново.')
        ctx.edit('Удалено изображение · ' + id, s => { delete s.assets[id] }, { resource: null })
      })), 'delete')
    const edit = tag(mini(missing ? 'Восстановить изображение' : 'Заменить изображение',
      missing ? 'open' : 'edit', () => resourceDialog(ctx, rows, entry)), 'edit')
    const desc = span('mk-resource-desc', span('', [id, owner, details(ctx, asset)].filter(Boolean).join(' · ')),
      span('', text))
    const record = recordRow(asset?.name || id, desc, missing ? 'alert' : 'image',
      () => ctx.go({ resource: key }), edit, remove)
    record.dataset.asset = id
    record.dataset.layer = index
    record.classList.toggle('mk-resource-missing', missing)
    active(tag(record.querySelector('.mk-item'), 'select'), selected === entry)
    listNode.append(record)
    matches.push({ record, entry, text: [id, asset?.name, owner, asset?.path, asset?.mime, text].join(' ').toLowerCase() })
  }

  function update() {
    state.resourceQuery = search.value
    state.resourceFilter = filter.value
    const query = search.value.toLowerCase().trim()
    let count = 0
    for (const { record, text, entry } of matches) {
      const match = filter.value === 'all' || filter.value === 'missing' && entry.missing ||
        filter.value === 'used' && entry.uses.length || filter.value === 'unused' && !entry.uses.length ||
        filter.value === 'shared' && entry.aliases?.length > 1
      record.hidden = !match || !text.includes(query)
      if (!record.hidden) count++
    }
    empty.hidden = count > 0
  }
  search.oninput = filter.onchange = update
  update()
  return {
    main: stack(heading('Изображения', add), box('mk-resource-tools', search, filter),
      missing > 0 && box('mk-alert', 'Недоступно · ' + missing + '. Выберите «Без файла» и восстановите изображения.'),
      listNode, empty),
    side: inspector(ctx, rows, selected),
  }
}
