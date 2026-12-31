# NP Runner · Карта и личные заметки

## Только карта

На столе с картой нажмите **F8** вне поля ввода или выберите **Только карта** под полем. Панели и плавающие окна освободят место. Сигнал другого игрока, общая пауза, очередь хода и запросы, требующие ответа, останутся видны.

Нажмите **Вернуть панели**, **F8** или **Esc**. Если поверх карты открыто окно, сначала закройте его. Возвращаются выбранный персонаж, расположение окон и прежний вид карты. Если вы сами сдвинули или приблизили карту, сохранится новый вид. Для замены клавиши откройте **Настроить клавиши → Только карта**. Раскладка других участников не меняется.

## Мои заметки

1. Щёлкните правой кнопкой видимую клетку и выберите **Добавить заметку**. С клавиатуры откройте **Мои заметки** под картой, введите X и Y с координатных шкал и нажмите **Открыть клетку**.
2. Запишите ориентир, например «Забрать письмо у ворот». Нажмите **Сохранить** или **Ctrl+Enter**. У края клетки появится золотистая закладка. Она не мешает выбирать клетку и фигуру.
3. Откройте **Мои заметки** и найдите запись по словам или координатам. Стрелки перемещают выбор, **Enter** открывает запись, **Tab** ведёт от списка к координатам. Общий поиск **Ctrl+K** тоже находит доступные записи.
4. Для правки можно открыть **Моя заметка** через меню клетки. **Esc** отменяет правку. Удаление требует подтверждения. **Слои карты → Мои заметки** скрывает закладки, сохраняя записи в поиске.
5. Если клетка ушла за туман, её закладка и запись в поиске исчезнут до возвращения обзора. Это относится и к ранее разведанным клеткам. При смене карты, роли или потере обзора окно правки закрывается. Сохраните нужный текст до перехода.

На одной клетке доступна одна запись, на доске до 1024 записей. Длина текста до 2000 единиц UTF-16. Данные разделены по локальному профилю и роли, идентификатору проекта и доске. Они хранятся на устройстве в хранилище приложения или сайта в браузере. Ведущий и другие устройства их не получают. В проект и файл партии они не записываются. Очистка данных сайта удалит записи. Если одним профилем на устройстве пользуются несколько человек, им доступны его заметки.

Если хранилище недоступно, повреждено, заполнено или у старого стола нет постоянного идентификатора проекта, Runner предупредит о временном режиме. Изменения доступны только в текущем окне. При конфликте правок из разных вкладок откройте заметку заново.

## Map only

At a table with a map, press **F8** outside text fields or choose **Map only** below the board. Panels and floating windows move out of sight. Pings, breaks, turn cues and prompts that require a decision remain visible.

Choose **Restore panels**, press **F8** or press **Esc**. Close any open dialog first. Your selection, window layout and previous view return. If you pan or zoom while the panels are hidden, the new view stays. To change the shortcut, open **Key bindings → Map only**. Other players keep their own layout.

## My notes

1. Right-click a visible cell and choose **Add a note**. With the keyboard, open **My notes** below the board, enter X and Y from the map scales and choose **Open cell**.
2. Enter a reminder such as “Collect the letter at the gate”. Choose **Save** or press **Ctrl+Enter**. A gold bookmark appears at the cell edge. You can still select the cell or its piece.
3. Use **My notes** to search by text or coordinates. Use the arrow keys to select a result, **Enter** to open it and **Tab** to move from the results to the coordinates. **Ctrl+K** also finds available notes.
4. To edit, choose **My note** from the cell menu. **Esc** cancels the edit. Deletion requires confirmation. **Map layers → My notes** hides the markers while keeping the notes searchable.
5. When a cell leaves your sight, its marker and search entry disappear until you see it again. This applies to explored cells too. Save your draft before changing boards or roles. The editor closes on these changes or loss of sight.

Each cell holds one note. A board can hold up to 1024 notes of up to 2000 UTF-16 code units each. Notes are local to the app or browser site on this device, grouped by profile, role, project ID and board. They stay out of messages, projects and saved games. Clearing site data removes them. People sharing the same local profile can read its notes.

If storage is unavailable, corrupt or full, or an older table lacks a persistent project ID, Runner warns that changes will last only in this window. Reopen a note if another tab changed it during editing.

## Проверка / Verification

```sh
node --preserve-symlinks --test packages/runner/test/personal-map.test.js
node --preserve-symlinks packages/runner/qa/personal-map.mjs
```

The second command uses Playwright and a headless browser. Set `PLAYWRIGHT_PATH` and `BROWSER_PATH` when needed. Set `NP_SCREENSHOTS` to an existing test directory for optional screenshots. The check uses isolated Web tables, two guests and the desktop renderer with its protocol and game controller.
