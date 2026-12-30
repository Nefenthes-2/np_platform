// Notes stay on the reader's device. Files exported by the 0.4 manuals use
// their own step IDs and three different names for a successful check.
function notebook(index, version) {
  const format = 'np-guide-collection/1'
  const key = 'np.guide.collection.v1'
  const labels = { ok: 'Работает', bug: 'Есть проблема', later: 'Позже' }
  const scores = new Map(Object.entries({
    ok: 'ok', pass: 'ok', fail: 'bug', bug: 'bug', later: 'later', skip: 'later', block: 'later', '': '',
  }))
  const entries = new Map()
  let persistent = true

  function decode(file) {
    if (!file || ![format, 'np-manual/1', 'np.qa.42b.guide.v1', 'np.qa.42b.list.v1'].includes(file.format) ||
        !file.entries || typeof file.entries !== 'object' || Array.isArray(file.entries))
      throw Error('Выберите JSON с заметками руководства NP.')
    const imported = new Map()
    for (const [raw, item] of Object.entries(file.entries)) {
      const id = file.format === format ? raw : file.format === 'np.qa.42b.list.v1' ? 'button/' + raw :
        raw.includes('/') ? 'lesson/' + raw : 'check/' + raw
      if (!index.has(id)) continue
      const status = scores.get(item?.status ?? item?.state ?? '')
      const text = item?.text ?? item?.note ?? ''
      if (!item || status === undefined || typeof text !== 'string' || text.length > 10000)
        throw Error('Проверьте отметки и длину записей в файле.')
      if (text.trim() || status) imported.set(id, { status, text })
    }
    return imported
  }
  try {
    const saved = localStorage.getItem(key)
    if (saved) for (const [id, value] of decode(JSON.parse(saved))) entries.set(id, value)
  } catch { persistent = false }

  function serialize() {
    return JSON.stringify({ format, version, entries: Object.fromEntries(entries) }, null, 2)
  }
  function refresh() {
    $('#quick-save').hidden = !entries.size
    $('#quick-save').textContent = 'Скачать заметки · ' + entries.size
    $('#total').hidden = !entries.size
    $('#total').textContent = entries.size
    $('#notes').setAttribute('aria-label', 'Заметки · ' + entries.size)
    $('#storage').textContent = persistent
      ? 'Отметки сохраняются в этом браузере. Для переноса используйте «Заметки».'
      : 'Браузер ограничил хранение. Скачайте заметки перед закрытием.'
  }
  function save() {
    try { localStorage.setItem(key, serialize()) } catch { persistent = false }
    refresh()
  }
  function panel(id) {
    const holder = el('div', 'feedback-body')
    const votes = el('div', 'row votes wrap-row')
    const details = el('details')
    const input = el('textarea')
    const current = entries.get(id) || { status: '', text: '' }
    input.id = 'memo'
    input.value = current.text
    input.maxLength = 10000
    input.setAttribute('aria-label', 'Заметка к шагу')
    input.placeholder = 'Что получилось? Не записывайте пароли или приглашения.'
    details.id = 'details'
    details.open = !!current.text
    details.append(el('summary', '', 'Заметка к шагу'), input)
    function update() {
      if (current.status || current.text.trim()) entries.set(id, current)
      else entries.delete(id)
      save()
    }
    function select() {
      for (const b of votes.children) b.setAttribute('aria-pressed', b.dataset.score === current.status)
    }
    for (const [score, label] of Object.entries(labels)) {
      const button = control(label, () => {
        current.status = current.status === score ? '' : score
        if (current.status === 'bug') details.open = true
        select()
        update()
      })
      button.dataset.score = score
      votes.append(button)
    }
    input.oninput = () => { current.text = input.value; update() }
    select()
    holder.append(votes, details)
    return holder
  }
  function download(ext) {
    const data = ext === 'json' ? serialize() : [
      '# NP · Заметки к руководствам · ' + version,
      ...[...entries].map(([id, row]) => {
        const { item } = index.get(id)
        const clean = text => String(text).replace(/[<>]/g, c => c === '<' ? '&lt;' : '&gt;')
        return ['## ' + clean(item.title) + ' · #' + id, labels[row.status] || 'Заметка',
          'Ожидалось', clean(item.expect), clean(row.text)].join('\n\n')
      }),
    ].join('\n\n')
    const blob = new Blob([data], { type: ext === 'json' ? 'application/json' : 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = el('a')
    a.download = 'NP-guides-' + version + '-notes.' + ext
    a.href = url
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 30000)
  }
  // A native confirm blocks palette changes and cannot use the guide colours.
  const replace = $('#replace-notes')
  replace.onkeydown = event => event.stopPropagation()
  for (const button of replace.querySelectorAll('button')) button.onclick = () => replace.close(button.value)
  window.addEventListener('hashchange', () => { if (replace.open) replace.close('cancel') })
  async function confirmReplacement(count) {
    $('#matches').textContent = count
    replace.returnValue = 'cancel'
    replace.showModal()
    await new Promise(resolve => replace.addEventListener('close', resolve, { once: true }))
    return replace.returnValue === 'replace'
  }

  function render(area) {
    area.append(el('h1', '', 'Мои заметки'), el('p', 'muted',
      'Сохраните JSON, чтобы перенести отметки в другой браузер. Для чтения и обсуждения скачайте Markdown.'))
    const tools = el('div', 'row wrap-row')
    const md = control('Скачать заметки · ' + entries.size, () => download('md'), 'primary')
    md.id = 'export'
    const json = control('Сохранить JSON', () => download('json'))
    md.disabled = json.disabled = !entries.size
    const input = el('input')
    input.type = 'file'
    input.hidden = true
    input.accept = '.json'
    input.id = 'import'
    const result = el('p', 'note')
    result.setAttribute('role', 'status')
    input.onchange = async () => {
      const file = input.files[0]
      if (!file || input.disabled) return
      input.disabled = true
      try {
        if (file.size > 64 * 1024 * 1024) throw Error('Файл больше 64 МиБ.')
        const next = decode(JSON.parse(await file.text()))
        if (!next.size) throw Error('В файле нет заметок к шагам этого сборника.')
        const replaced = [...next.keys()].filter(id => entries.has(id)).length
        if (!input.isConnected) return
        if (replaced && !(await confirmReplacement(replaced))) return
        if (!input.isConnected) return
        for (const [id, value] of next) entries.set(id, value)
        save()
        area.replaceChildren(homeLink())
        render(area)
        area.querySelector('[role=status]').textContent = 'Прочитано записей · ' + next.size
      } catch (e) { result.textContent = e instanceof SyntaxError ? 'Нужен корректный JSON.' : e.message }
      finally { input.value = ''; input.disabled = false }
    }
    tools.append(md, json, control('Загрузить JSON', () => input.click()), input)
    area.append(tools, result)
    if (!entries.size) area.append(el('p', 'empty', 'Выберите «Работает», «Есть проблема» или «Позже» под шагом. Можно просто оставить заметку.'))
    const list = el('div', 'search-list')
    for (const [id, { status, text }] of entries) {
      const ref = index.get(id)
      const link = anchor(id, '', 'lesson')
      const body = el('span')
      body.append(el('small', '', labels[status] || 'Заметка'), el('b', '', ref.item.title), el('p', '', text))
      link.append(body, icon('right'))
      list.append(link)
    }
    area.append(list)
  }
  $('#quick-save').onclick = () => download('md')
  refresh()
  return { entries, panel, render }
}
