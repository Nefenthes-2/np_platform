# Граф карт · Map graph

## Дверь между комнатами

1. В Maker открой **Карта → Зоны**. Выбери «Портал» и отметь клетку входа. У новой зоны с логикой портала граф откроется сам. Для существующей схемы нажми **Граф порталов** в настройках карты или в разделе зон.
2. Потяни круглый значок входа на миниатюре или разъём с цепочкой на **Новая карта**. Появятся вторая карта с тем же размером, зона входа и двусторонняя связь. Из первой комнаты переносятся участники, которые стоят на исходной карте. При первом создании атласа Maker добавляет скрытый служебный объект с записываемым строковым полем.
3. Если удобнее без перетаскивания, выбери вход и нажми **Проложить связь**, затем укажи клетку доски или нажми **Новая карта**. В режиме выбора можно снять выбор входа. Чтобы добавить отдельную доску другого размера, нажми **Добавить карту** на верхней панели.
4. Укажи название и проверь обе стороны. Кнопка с прицелом выбирает клетку появления на миниатюре. Она должна быть проходимой, можно выбрать клетку вне зоны. Для точного ввода есть поля X и Y с отсчётом от нуля.
5. Нажми **Применить**. Граф запишется как одна правка в историю Maker. Затем сохрани проект обычным способом. **Отмена** или Esc отбрасывают изменения окна. Нарисованная перед открытием окна зона остаётся в проекте.

## Условная лестница

На одной стороне выбери зону лестницы. Соедини её со входом верхнего этажа. Отключи **В обе стороны**. Стрелка пойдёт от «Откуда» к «Куда». При необходимости нажми **Поменять стороны**. В условии выбери логическое поле существующей сущности и нужное значение. Допускаются вычисляемые и унаследованные поля Boolean. Значение проверяется движком в партии.

Для переноса входа перетащи его значок в пределах той же карты или нажми **Перенести вход** и укажи новое положение. Перемещается вся область, включая точки появления, совпадающие с её клетками. Отдельно заданные точки за пределами зоны остаются на месте. Изменение общей зоны затрагивает все связанные с ней переходы. Удаление связи сохраняет сами зоны.

Установи регион, этаж и локацию в свойствах карты. Они попадут в список карт и подписи узлов. Перетаскивай карточки и окно за заголовки. Колесо с Ctrl меняет масштаб, средняя кнопка сдвигает рабочую область. Стрелки отмены и повтора работают внутри окна.

## Проверка и доступ

- **Проверка связей** показывает отсутствующие карты и зоны, недопустимые точки появления и карты без пути от старта. Битую ссылку можно назначить заново или удалить. При удалении карты можно убрать её оставшуюся запись раскладки.
- Скрытая дверь закрывает переход с обеих сторон. В предупреждении указаны карта и зона. Если все клетки входа закрыты стеной или скрыты слоем видимости, проверь соответствующие слои на карте. Эти ограничения могут действовать только в одном направлении.
- Граф проверяет структуру. В игре ещё нужны общая доступная фигура на обеих досках, выполненное условие и решение ведущего. Переходы по командам NP Script в граф не входят. Для старого вычисляемого переключателя выбери записываемый String в настройках атласа, если хочешь добавить ручные переходы.
- Связь может использовать существующий вход привязанной карты пакета. Для изменения самой зоны сначала скопируй привязанную карту в сцену через «Пакеты».
- Граф, его группы, условия, скрытые зоны и селектор принадлежат автору и ведущему. Игрокам доступно только разрешённое представление текущей карты. Раскладка хранится в `scene.boardLayout`, связи в `scene.portals`, входы в `zones` каждой доски. Для проекта без переходов новые поля необязательны.

## English

Open **Map graph** in the map settings or paint a new portal layer. Drag the door marker or chain handle to a tile on another thumbnail, or to **New map**. For a click-only workflow, select an entrance, start a link, then click the destination. A first link creates a hidden writable atlas selector automatically. **Add map** offers a separate size and party choice.

A passage starts as two-way. Uncheck **Two-way** for one-way travel, swap the ends if needed and choose an optional Boolean condition. Use the crosshair to pick any walkable arrival tile or enter zero-based X and Y. Dragging a door inside the same thumbnail moves its zone and all arrivals inside that zone. Detached arrival tiles keep their positions. Deleting a link keeps both doors.

Use map properties to assign a region, floor and location. Drag the title to move a card or the window. Ctrl + wheel zooms. The middle mouse button pans. **Check links** reports broken references and maps unreachable from the starting map. Hiding either entrance closes both directions. A blocked or concealed entry tile can prevent travel in one direction. The graph assumes conditions may become true. Scripts, actor availability and the host's decision remain runtime concerns.

Links can target existing zones on a bound map. Copy a bound map into the scene before editing a zone supplied by a pack. Applying the graph creates one Maker history entry. Escape discards the window draft and leaves the original painted layer intact. Save the project normally after applying.
