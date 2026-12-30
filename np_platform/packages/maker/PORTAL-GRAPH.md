# Граф порталов · Portal graph

## Дверь между комнатами

1. В Maker открой **Карта → Зоны**. Выбери «Портал» и отметь клетку входа. У новой зоны с логикой портала граф откроется сам. Для существующей схемы нажми **Граф порталов** в настройках карты или в разделе зон.
2. Потяни круглый значок входа на миниатюре или разъём с цепочкой на **Новая карта**. Появятся вторая карта с тем же размером, зона входа и двусторонняя связь. Из первой комнаты переносятся участники, которые стоят на исходной карте. При первом создании атласа Maker добавляет скрытый служебный объект с записываемым строковым полем.
3. Для соединения без перетаскивания нажми на клетку первой карты, затем на клетку второй. Можно последовательно нажать и два разъёма. Надпись **Начало связи** показывает исходную карту. Чтобы выбрать конкретную дверь из нескольких на одной клетке, используй списки справа.
4. Укажи название и проверь обе стороны. Кнопка с прицелом выбирает клетку появления на миниатюре. Она должна быть проходимой, можно выбрать клетку вне зоны. Для точного ввода есть поля X и Y с отсчётом от нуля.
5. Нажми **Применить**. Граф запишется как одна правка в историю Maker. Затем сохрани проект обычным способом. **Отмена** отбрасывает изменения окна. Нарисованная перед открытием окна зона остаётся в проекте.

## Как связать карты с клавиатуры

1. Открой граф и выбери **Вход на карте** стрелками. Для первого входа можно оставить **Создать вход по центру**. Если выбор ещё не начат, перейди клавишей Tab к **Проложить связь** и нажми Enter.
2. Укажи **Карту назначения** и **Вход на другой карте**. Если другая карта всего одна, она уже выбрана. Tab переведёт фокус к кнопке **Соединить**. Нажми Enter. Для нового этажа выбери **Добавить и связать**, укажи имя, размер и участников и нажми **Создать**.
3. Фокус перейдёт в название связи. Пройди по полям клавишами Tab и Shift + Tab. Пробел меняет флажок **В обе стороны**. Под графом сверь названия обеих карт, двери, координаты появления и условие. Для правки существующего пути выбери его стрелку или открой **Проверка связей** и выбери нужный переход по имени и ID.
4. Нажми Ctrl + Enter, чтобы применить граф. Если мешает скрытый вход, открой его кнопкой в предупреждении. Если нужно изменить другую карту, используй **Назад** или выбери её заголовок.

Esc отменяет один текущий жест, режим выбора точки, подтверждение удаления, проверку или добавление карты. При ручном выборе источника первый Esc снимает выбор. В остальное время Esc закрывает граф без применения. В частности, можно сразу закрыть граф после рисования первой двери. Для выхода из текущего режима есть и видимые кнопки.

## Условная лестница

На одной стороне выбери зону лестницы. Соедини её со входом верхнего этажа. Отключи **В обе стороны**. Стрелка пойдёт от «Откуда» к «Куда». При необходимости нажми **Поменять стороны**. В условии выбери логическое поле существующей сущности и нужное значение. Допускаются вычисляемые и унаследованные поля Boolean. Значение проверяется движком в партии.

Для переноса входа перетащи его значок в пределах той же карты или нажми **Перенести вход**. Затем щёлкни по клетке либо введи X и Y первой клетки входа и нажми **Перенести**. Перемещается вся область, включая точки появления, совпадающие с её клетками. Отдельно заданные точки за пределами зоны остаются на месте. Изменение общей зоны затрагивает все связанные с ней переходы. Удаление связи сохраняет сами зоны.

Установи регион, этаж и локацию в свойствах карты. Они попадут в список карт и подписи узлов. Перетаскивай карточки и окно за заголовки. В фокусе заголовка Shift со стрелками перемещает карточку. Для обзора используй стрелки на полотне, зажатое колесо или полосы прокрутки. Колесо прокручивает граф, Shift с колесом сдвигает его по горизонтали, Ctrl с колесом меняет масштаб. Кнопки отмены и повтора возвращают выбранный путь. Значок карты рядом с каждой стороной связи показывает соответствующий узел.

## Проверка за столом

Открой экспортированную кампанию в Runner. Войди общей фигурой в портал, попроси игрока проголосовать и отклони переход как ведущий. Вопрос закроется. Выйди из зоны и войди снова. Голосование начнётся заново. После решения ведущего проверь клетку прибытия. Скачай сохранение, открой ту же кампанию и загрузи файл партии. Для одностороннего пути вход со стороны назначения не должен предлагать обратный переход.

## Проверка и доступ

- **Проверка связей** показывает отсутствующие карты и зоны, недопустимые точки появления и карты без пути от старта. Битую ссылку можно назначить заново или удалить. При удалении карты можно убрать её оставшуюся запись раскладки.
- Скрытая дверь закрывает переход с обеих сторон. В предупреждении указаны карта и зона. Если все клетки входа закрыты стеной или скрыты слоем видимости, проверь соответствующие слои на карте. Эти ограничения могут действовать только в одном направлении.
- Граф проверяет структуру. В игре ещё нужны общая доступная фигура на обеих досках, выполненное условие и решение ведущего. Переходы по командам NP Script в граф не входят. Для старого вычисляемого переключателя выбери записываемый String в настройках атласа, если хочешь добавить ручные переходы.
- Связь может использовать существующий вход привязанной карты пакета. Для изменения самой зоны сначала скопируй привязанную карту в сцену через «Пакеты».
- Граф, его группы, условия, скрытые зоны и селектор принадлежат автору и ведущему. Игрокам доступно только разрешённое представление текущей карты. Раскладка хранится в `scene.boardLayout`, связи в `scene.portals`, входы в `zones` каждой доски. Для проекта без переходов новые поля необязательны.

## English

Open **Portal graph** in the map settings or paint a new portal layer. Drag the door marker or chain handle to a tile on another thumbnail, or to **New map**. You can also click two tiles or two handles in sequence. A first link creates a hidden writable atlas selector automatically. **Add map** offers a separate size and party choice.

With the keyboard, choose **Entrance on map**, then **Start link** if needed. Tab to **Destination map** and **Destination entrance**, choose each with the arrows and press Enter on **Connect**. To create another floor, use **Add and link**. Tab and Shift + Tab stay inside the graph. The footer shows the selected route and condition. Use Ctrl + Enter to apply.

A passage starts as two-way. Uncheck **Two-way** for one-way travel, swap the ends if needed and choose an optional Boolean condition. Use the crosshair to pick any walkable arrival tile or enter zero-based X and Y. Dragging a door inside the same thumbnail moves its zone and all arrivals inside that zone. Detached arrival tiles keep their positions. Deleting a link keeps both doors.

Use **Move entrance** to enter coordinates for the first tile of the door. Confirm with **Move here**. Use map properties to assign a region, floor and location. Drag the title to move a card or the window. With a card title focused, Shift + arrows move the card. With the canvas focused, use the arrows to pan. Middle drag, scrollbars and the wheel also pan. Shift + wheel scrolls horizontally. Ctrl + wheel zooms. **Check links** reports broken references and maps unreachable from the starting map. Hiding either entrance closes both directions. A blocked or concealed entry tile can prevent travel in one direction. The graph assumes conditions may become true. Scripts, actor availability and the GM's decision remain runtime concerns.

Links can target existing zones on a bound map. Copy a bound map into the scene before editing a zone supplied by a pack. Applying the graph creates one Maker history entry. Escape first dismisses a gesture, placement, confirmation, subpanel or manually selected origin. Otherwise it closes the window without applying changes. The original painted layer stays intact. Save the project normally after applying.

In Runner, enter the new passage, have a guest vote and decline as GM. Leave and re-enter for a fresh vote. Accept, save and restore with the same project. Check the arrival tile and direction. The browser check `node --preserve-symlinks packages/maker/checks/portal-graph.mjs` uses temporary Maker and Runner sessions, including a guest in a local room.
