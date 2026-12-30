// Separate tables keep the allowlist for a tooltip, a field hint or a help
// keyboard shortcut independent from the text allowed on a command.
export const placeholders = {
  'Из активного режима': 'From current mode',
  'Имя, тип или ID': 'Name, type or ID',
  'Найти…': 'Search…', 'Как в правилах': 'As in the rules', 'По умолчанию': 'Default',
  'Например, Ира': 'For example, Ira', 'Например, Техник': 'For example, Technician',
  'Например, owner': 'For example, owner', 'Например, подготовка': 'For example, training',
  'Например, self.лимит': 'For example, self.limit', 'Нет ограничения': 'No limit',
  '2 + self.подготовка': '2 + self.training', 'Начало': 'Start', 'Например, Настроить': 'For example, Adjust',
  'Имя параметра': 'Parameter name', 'Тип параметра': 'Parameter type', 'Поле ресурса': 'Resource field',
  'Цена или формула': 'Cost or formula', 'Всегда доступно': 'Always available', 'self.силы = self.лимит': 'self.energy = self.limit',
  'Без события': 'No event', 'Например, высота': 'For example, height', 'Например, Утро': 'For example, Morning',
  'Например, ВремяСуток': 'For example, TimeOfDay', 'Например, Координаты': 'For example, Coordinates',
  'Например, ценаСоСкидкой': 'For example, salePrice', 'Например, запас > 0': 'For example, stock > 0',
  'Например, цена - скидка': 'For example, price - discount', 'Число или имя': 'Number or name',
  'Например, усиление': 'For example, boost', 'Например, -1,5': 'For example, -1.5',
  'Приоритет, тип, триггер или статус': 'Priority, type, trigger or status', 'Например, Стойка': 'For example, Stance',
  'До снятия': 'Until removed', 'Например, Дозор': 'For example, Patrol', 'Например, Patrol': 'For example, Patrol',
  'Название команды': 'Team name', 'Например, Рюкзак': 'For example, Backpack', 'По желанию': 'Optional',
  'Фильтр по названию…': 'Filter by name…', 'Необязательно': 'Optional', 'Имя файла': 'File name',
  'Имя, ID или назначение': 'Name, ID or use', 'Найти пакет': 'Find pack', 'Адрес или ID': 'Address or ID',
  'ID пакета': 'Pack ID', 'Любая версия': 'Any version', 'Найти по ID': 'Search by ID',
  'Например, Лес': 'For example, Forest', 'Например, Подземелье': 'For example, Dungeon',
  'Поиск по названию, типу, ID или полю': 'Find by name, type, ID or field',
  'Когда ведущему стоит менять это значение': 'When the GM should change this value',
  'Поиск по названию, типу или пути': 'Find by name, type or path', 'Название события': 'Event name',
  'Название статуса': 'Status name', 'Например, враг': 'For example, enemy', 'Например, сила': 'For example, strength',
  'Текст без кавычек': 'Text without quotes', 'Условие NP Script или конструктор формулы': 'NP Script condition or formula builder',
  'Откройте конструктор «Формула» или введите выражение': 'Open the formula builder or enter an expression',
}

export const help = {
  'Правила, сущности, карта, кампания': 'Rules, entities, map, campaign',
  'Создать или открыть проект': 'Create or open a project',
  'Сохранить черновик': 'Save draft', 'Сохранить копию': 'Save a copy',
  'Отменить или повторить изменение': 'Undo or redo a change',
  'Экспортировать проект в .npprj. Запустите NP Runner.exe и откройте этот файл через «Библиотека» → «Своя кампания».':
    'Export as .npprj. Launch NP Runner.exe and open the file from Library → Your campaign.',
  'Открыть пробную игру в NP Maker на копии черновика. Для выхода нажмите Esc или «В черновик». Ходы пробы не сохраняются.':
    'Playtest a copy of the draft in NP Maker. Press Esc or Back to draft to leave. Test turns are discarded.',
  'Проверить проект. Нажмите на ошибку в журнале, чтобы перейти к её источнику.':
    'Validate the project. Click an error in the log to go to its source.',
  'Инструмент карты. 7 — зоны, 8 — рельеф, 9 — зрение': 'Map tools. 7 for zones, 8 for terrain, 9 for vision',
  'Правила': 'Rules', 'Вылазки': 'Excursions', 'Запуск вылазки': 'Starting an excursion', 'Проверить действие': 'Test action',
  'В «Общих правилах» находятся сетки карт, функции, списки выбора, структуры и приоритеты. У каждого типа есть свои поля, действия и статусы.':
    'Shared rules contains map grids, functions, enums, structures and priorities. Each type has its own fields, actions and statuses.',
  'Откройте «Кампания» → «Вылазки». Создайте шаблон или импортируйте .npgen. Укажите рельеф, фоны и объекты. На вкладке «Область» кисть 0 исключает сектор. Проверьте пример и нажмите «Применить».':
    'Go to Campaign → Excursions. Create a template or import an .npgen file. Choose terrain, backgrounds and objects. On the Area tab, paint with 0 to exclude a sector. Check the preview and click Apply.',
  'Экспортируйте проект (Ctrl + E) и откройте его в NP Runner. В меню «Ведущий» выберите «Вне плана · создать локацию» → «Шаблоны стола». Укажите шаблон и нажмите «Открыть вылазку».':
    'Export the project (Ctrl + E) and open it in NP Runner. From the GM menu, create an unplanned location, open the table templates, select a template and start the excursion.',
  'Кубик у действия запускает одну пробу на копии. В форме можно проверить изменения до сохранения.':
    'Click the die by an action to test it once on a copy. You can try changes in the form before saving.',
  'Числовой слой правил. Выберите поле у объекта сетки цен': 'Numeric rules layer. Choose a field on the cost grid object',
  'Колесо, + / −, 0': 'Wheel, + / −, 0', 'Пробел + мышь': 'Space + drag', 'G, Shift + стрелки': 'G, Shift + arrows',
  'Shift + мазок, Alt + щелчок': 'Shift + drag, Alt + click', 'Стрелки, Enter': 'Arrows, Enter',
  'Масштаб под указателем, приблизить или отдалить, вписать карту': 'Zoom at the pointer, zoom in or out, fit the map',
  'Сдвинуть карту с любой кистью. Также работает средняя или правая кнопка': 'Pan with any brush. Middle or right drag also works',
  'Перейти к координатам или сдвинуть фокус на десять клеток': 'Go to coordinates or move the focus ten cells',
  'Найти выбранную фигуру, свернуть или показать мини-карту': 'Find the selected piece, hide or show the minimap',
  'Прямоугольник или образец значения текущего слоя': 'Draw a rectangle or sample the current layer',
  'Выбрать клетку и применить инструмент': 'Select a cell and use the tool',
  'Закрыть диалог или вернуться к обзору': 'Close a dialog or return to View',
  'Применить форму': 'Apply the form',
}

export const hints = {
  'Команды различаются. Для командного доступа выбрано «Только ГМу». Проверьте настройки перед применением.':
    'The teams differ. Team access has been set to GM only. Review the settings before applying.',
  'Новые экземпляры будут скрыты от игроков. Это можно изменить в разделе «Карточка и доступ» шаблона.':
    'New instances will be hidden from players. To change this, open Card and access in the template.',
  'Чтобы показать сущность, откройте «Карточка и доступ» и снимите флажок «Скрыть от игроков».':
    'To reveal the entity, open Card and access and clear Hide from players.',
  'В обзоре перетащите фигуру левой кнопкой мыши. Чтобы сдвинуть карту, тяните за пустое место. Esc отменяет перенос или мазок.':
    'In Overview, drag a piece with the left mouse button. Drag an empty area to pan. Esc cancels the move or stroke.',
  'В режиме «Фигура» выберите объект справа или внизу и укажите свободную клетку. Для рисования удерживайте левую кнопку мыши.':
    'In Piece mode, choose an object on the right or below and click an empty cell. Hold the left mouse button to paint.',
  'После импорта вещь могут увидеть все игроки.': 'All players may see this item after import.',
  'После импорта доступ к вещи может измениться.': 'Who can see the item may change after import.',
  'Связь сохранится как поле. В карточке импортированной вещи заново укажите владельца до начала партии.':
    'The relation stays as a field. Set the owner again on the imported item card before playing.',
  'В другом проекте игроки могут получить доступ к этим вещам и их действиям.':
    'Players in another project may gain access to these items and their actions.',
  'Выберите вещи вместе с владельцами или после импорта проверьте привязку владельца и доступ к инвентарю.':
    'Select the items with their owners or check owner links and inventory access after import.',
  'Владельцы вне выбора. Проверьте доступ к их инвентарю перед экспортом.':
    'Some owners are outside the selection. Check inventory access before exporting.',
  'Клетка закрыта. Нарисуйте проход или выберите другое место.': 'This tile is blocked. Paint a path or choose another tile.',
  'Клетка занята · {name}. Выберите свободное место.': 'Tile occupied by {name}. Choose an empty tile.',
  'Из нижнего слоя · {access}. {hint}': 'Inherited · {access}. {hint}',
  'Видят все, кому доступна сущность. Скрытие и туман сохраняются.': 'Visible to everyone who can see this entity. Fog and hiding still apply.',
  'Достаточно управления этой фигурой или одной фигурой её команды. Без команды доступ есть у владельца.': 'Control this piece or any member of its team to see it. Only the owner and GM have access if it has no team.',
  'Видят ведущий и игрок, которому подтверждено управление персонажем.': 'Visible to the GM and the player confirmed as controlling this character.',
  'Видит только действующий ведущий, даже если игрок управляет персонажем.': 'Only the current GM can see it, even when a player controls the character.',
  'Вещи доступны всем, кто видит владельца. Ограничения самих вещей сохраняются.': 'Anyone who can see the owner can see these items. Each item’s own restrictions still apply.',
  'Вещи доступны владельцу и его команде, если им видны и владелец, и сами вещи.': 'The owner and their team can see the items if they have access to both the owner and the items.',
  'По умолчанию вещи видят ведущий и игрок, управляющий владельцем.': 'By default, the GM and the player controlling the owner can see the items.',
  'Содержимое инвентаря доступно только ведущему.': 'Only the GM can see the inventory.',
  'Явная команда действует и вне боя, отдельно от команд режима. Оставьте поле пустым для автоматического выбора.': 'An explicit team also applies outside combat, independently of teams in the current mode. Leave blank for automatic selection.',
  'До 2000 символов. Описание видят те, кому доступна карточка.': 'Up to 2,000 characters. Anyone with access to this card can see the description.',
  'Очистите текст, чтобы вернуть значение пакета.': 'Clear the text to restore the value from the pack.',
  'Без доступа к карточке на видимой клетке остаётся безымянная фигура. Полное скрытие убирает и её.': 'Players without access see an unnamed piece on a visible tile. Hiding it completely also removes the piece.',
  'Название команды должно содержать от 1 до 80 символов без пробелов по краям. Для автоматической команды очистите поле.': 'Enter a team name of 1 to 80 characters without spaces at the start or end. Clear the field to use the automatic team.',
  'Описание не должно превышать 2000 символов.': 'Use at most 2,000 characters in the description.',
  'Доступ общий для всех действий с этим именем. Управление и право хода проверяются отдельно.': 'Access applies to all actions with this name. Control and turn order are checked separately.',
  'Настройте карточку и инвентарь кнопкой с шестерёнкой. Кнопка справа скрывает или возвращает всю фигуру.': 'Use the gear to set card and inventory access. The button on the right hides or reveals the entire piece.',
  'Проверьте доступ к инвентарю в карточке владельца. Вещь учитывает его команду и свои ограничения.': 'Check inventory access on the owner’s card. The owner’s team and the item’s own restrictions apply.',
  'Настройки получат новые экземпляры. Уже созданные сущности сохранят свои значения.': 'New instances will use these settings. Existing entities keep their current values.',
  'Имя команды и описание заготовки сохраняются. Из двух заданных уровней выбран более закрытый. Проверьте доступ перед применением.': 'The blank keeps its team name and description. The stricter access level is selected. Review access before applying.',
  'Доступ задаётся для основного образца. Связанные сущности сохранят настройки своих шаблонов.': 'This setting applies to the main sample. Linked entities retain their own template settings.',
  'Поле видно команде, владельцу и ГМу при доступе к карточке.': 'Team members, the owner and the GM can see this field if they can access the card.',
  'Строка листа учитывает доступ к карточке, инвентарю, полям и действиям.': 'Card, inventory, field and action access apply to this row.',
  'Меняется доступ к полю у всех сущностей этого типа. Панель параметров остаётся у ведущего.': 'Changes access to this field for every entity of this type. The parameter panel remains exclusive to the GM.',
  'Быстрый доступ к этим полям появится только у ведущего. В форме можно отдельно изменить видимость поля на листах.': 'Only the GM has quick access to these fields. You can set field visibility on character sheets separately.',
  'Видимость поля действует для всех сущностей этого типа. Доступ к карточке также обязателен.': 'Field visibility applies to every entity of this type. Card access is also required.',
  'Укажите свободную клетку. Esc вернёт инструмент обзора.': 'Pick an empty cell. Press Esc to return to View.',
  'Укажите клетку резерва. Esc вернёт инструмент обзора.': 'Choose a reserve cell. Press Esc to return to View.',
  'Стираются только клетки этой зоны. При стирании последней исчезнет сама зона.':
    'Only cells in this zone will be erased. Removing its last cell deletes the zone.',
  'Проведите кистью по проходимым клеткам. Первый мазок создаёт зону. Стрелки и Enter работают с клавиатуры.':
    'Paint passable cells. The first stroke creates a zone. You can also use the arrow keys and Enter.',
  'Соберите выражение кнопкой ниже или введите NP Script.': 'Use the button below to build an expression or enter NP Script.',
  'По умолчанию используется подпись поля.': 'Uses the field label by default.',
  'Для слоя правил выберите источником цен поле сущности в разделе «Сетка».':
    'To use a rules layer, choose an entity field for the cost source in Grid.',
  'Не найден объект, у которого хранятся цены карты.': 'Could not find the object with the map costs.',
  'Выберите поле правил. Поля цен всех карт исключены.': 'Choose a rules field. Map cost fields are excluded.',
  'Меньшее число раньше. Одно имя можно использовать в порядке хода, триггерах и статусах.':
    'Lower numbers come first. Use one name for turn order, triggers and statuses.',
  'Игрок не может сменить режим вручную.': 'The player cannot switch modes manually.',
  'Встроенный ID': 'Built-in ID', 'Ссылки обновятся при переименовании.': 'Renaming updates references.',
  'Пустой состав. Ни у кого не будет хода.': 'The roster is empty. Nobody will get a turn.',
  'Маршруты отключены.': 'Routes are disabled.',
  'Соберите вкладки для снаряжения, заданий или диалогов.': 'Build tabs for gear, quests or conversations.',
  'Вкладки отключены для этого типа.': 'Tabs are disabled for this type.',
  'Форма клеток · Квадраты. Изменить можно в «Правила → Общие правила → Сетки карт».':
    'Square cells. Change the shape in Rules → Shared rules → Map grids.',
  'Форма клеток · Шестиугольники. Изменить можно в «Правила → Общие правила → Сетки карт».':
    'Hexagonal cells. Change the shape in Rules → Shared rules → Map grids.',
  'Несохранённые изменения в NP Maker будут потеряны.': 'Unsaved changes in NP Maker will be lost.',
  'В редакторе есть несохранённые изменения.': 'You have unsaved edits.',
  'Это прежний формат NP. Исходный файл останется на месте. Выберите другую папку. Изображения будут храниться рядом с project.json в папке assets.':
    'This project uses an earlier NP format. The original file will stay in place. Choose another folder. Images will be stored in an assets folder beside project.json.',
  'Это прежний формат NP. Исходный файл останется на месте. Выберите новое имя. Проект и его изображения будут в одном архиве .npprj.':
    'This project uses an earlier NP format. The original file will stay in place. Choose a new name. The .npprj archive will contain the project and its images.',
  'В выбранной папке уже есть проект. При сохранении его содержимое изменится.':
    'The selected folder already contains a project. Saving will change its contents.',
  'В партии есть несохранённые действия.': 'This game has unsaved actions.',
  'Комната ведущего закроется. Игроки отключатся.': 'Closing the room will disconnect all players.',
  'За это время стол изменился. Проверьте, можно ли завершить работу.':
    'The game has changed. Check whether it is safe to quit.',
  'При замене проекта несохранённые изменения будут потеряны.': 'Replacing the project will discard unsaved changes.',
  'Открыт проект': 'Opened project', 'Создан проект': 'Created project', 'Повторено': 'Redone', 'Отменено': 'Undone',
  'Черновик сохранён': 'Draft saved', 'Экспорт для NP Runner': 'Export for NP Runner', 'Изменены правила': 'Rules updated',
  'Изменён исходник': 'Source updated', 'Создана сущность': 'Entity created', 'Настроена карта': 'Map configured',
  'Открыта пробная игра на копии черновика в NP Maker': 'Started a playtest on a copy of the draft in NP Maker',
  'Идёт проверка…': 'Checking…', 'Ошибок нет.': 'No errors.', 'Проверка пройдена': 'Validation passed',
  'Нажмите на ошибку в журнале справа.': 'Select an error in the log on the right.',
  'Исправьте ошибки в журнале. Черновик можно сохранить.': 'Fix the errors in the log. You can still save the draft.',
  'Можно отменить изменение или сохранить черновик.': 'You can undo the change or save the draft.',
  'Начните с чистого набора правил. При первом сохранении выберите папку проекта.':
    'Start with an empty ruleset. Choose a project folder the first time you save.',
  'Редактируйте правила или выберите файл .npscript. Если в нём нет настройки сеток, сохранится текущая настройка проекта. Проверьте связи с остальными слоями.':
    'Edit the rules or choose an .npscript file. If it has no grid setting, the project keeps its current setting. Check references to the other layers.',
  'Файлы хранятся отдельно. Добавляйте и заменяйте их в разделе «Кампания → Изображения». Сохраняйте порядок свойств, ID и пути ресурсов.':
    'Files are stored separately. Add or replace them in Campaign → Images. Preserve property order, IDs and asset paths.',
  'Удерживайте левую кнопку мыши для рисования. Выберите фигуру справа или внизу, затем укажите свободную клетку.':
    'Hold the left mouse button to paint. Select a piece on the right or below, then choose a free cell.',
  'Выберите Иру владельцем для пробы и нажмите «Выполнить». В исходном проекте защита вырастет с 7 до 9. В «Герой» → «Стойка» измените прибавку с 2 на 3. Повторите пробу. Должно получиться 10.':
    'Choose Ира as the test owner and click Run. Defense rises from 7 to 9. In Герой → Стойка, change the bonus from 2 to 3. Test again. You should get 10.',
  'Нет совпадений': 'No matches', 'Нет совпадений.': 'No matches.', 'Укажите название.': 'Enter a name.',
  'Укажите название и версию проекта.': 'Enter the project name and version.',
  'Такой тип уже существует.': 'This type already exists.', 'Это имя уже занято.': 'This name is taken.',
  'Тип объединяет общие поля, связи и действия. Затем на его основе можно добавить персонажей или предметы.':
    'A type defines common fields, relations and actions. Use it to create characters or items.',
  'Начните с типа героя. Для размещения на сетке оставьте включёнными координаты.':
    'Start with a character type. Keep coordinates enabled to place it on the grid.',
  'Участники и фигуры появятся здесь.': 'Participants and pieces will appear here.',
  'Создайте экземпляр, чтобы проверить значения полей и формул.': 'Create an instance to check field values and formulas.',
  'Унаследованные поля правятся у родителя. Глаз у поля настраивает его видимость для выбранного типа.':
    'Edit inherited fields on the parent. Use the eye icon to set field visibility for this type.',
  'Добавьте начальное значение, формулу или связь.': 'Add an initial value, formula or relation.',
  'Приоритеты и полное описание': 'Priorities and full definition',
  'Меньшее число раньше. Пустое поле оставляет порядок по умолчанию.': 'Lower numbers go first. Leave blank for the default order.',
  'Полный лист сохранит поле.': 'The field stays on the full sheet.',
  'Значения появятся после создания сущности.': 'Values appear after you create an entity.',
  'Введите формулу.': 'Enter a formula.', 'По одной команде на строку.': 'One command per line.',
  'Пустое условие допускает действие без проверки when.': 'Leave blank to allow the action without a when check.',
  'На карте и в списке можно отметить несколько целей. Допустимое число задайте в условии действия.':
    'Select multiple targets on the map or in the list. Set the allowed number in the action condition.',
  'Общая для всех выдаваемых действий типа. self — владелец, source — предмет.':
    'Shared by all actions this type grants. self is the owner and source is the item.',
  'Сначала добавьте одиночную связь с владельцем.': 'Add a single owner relation first.',
  'Недостающие параметры цели или клетки добавятся автоматически.': 'Missing target or cell parameters are added automatically.',
  'Для действия без быстрой кнопки добавьте строку в «Кампания → Листы героев». Права определяют правила.':
    'For actions without a shortcut, add a row in Campaign → Character sheets. Rules control access.',
  'Фигура шагает через общую сторону клетки. У квадрата четыре направления, у шестиугольника шесть. Стены и занятые клетки недоступны.':
    'Move across a shared edge in four directions on squares or six on hexagons. Walls and occupied cells are blocked.',
  'Шаг учитывает форму клеток существующих карт. После смены формы проверьте условие действия.':
    'The step uses the current grid shapes. Check the action condition after changing them.',
  'При выборе ресурса редактор привяжет тип и его экземпляры к сетке. Для сетки в сцене создаст отдельный тип и сущность с ценами.':
    'Choosing a resource binds the type and its instances to the grid. For a scene grid, Maker creates a separate type and entity for costs.',
  'Полное описание типа, включая статусы, триггеры и наследование. Остальные типы сохранятся.':
    'Full type definition including statuses, triggers and inheritance. Other types stay unchanged.',
  'Сущности и наследники сохранят ссылки на тип. Проверьте их перед экспортом.': 'Entities and subtypes keep their type references. Check them before export.',
  'Ссылки из формул и сущностей останутся в черновике. Проверьте их перед экспортом.': 'References in formulas and entities stay in the draft. Check them before export.',
  "Вынесите общий расчёт или условие в функцию и вызывайте её из разных формул.":
    "Put a shared calculation or condition in a function and call it from different formulas.",
  "Аргументы передаются по порядку. В формуле доступны параметры функции и их поля.":
    "Arguments are passed in order. The formula can use function parameters and their fields.",
  "Состав или порядок изменился. Проверьте прежние вызовы — аргументы передаются по позиции.":
    "The parameter list or order changed. Check existing calls because arguments are positional.",
  "Список ограничит выбор, например «День» или «Ночь». Структура объединит несколько полей в одно значение.":
    "An enum limits choices, for example to Day or Night. A structure groups fields into a single value.",
  "Меньшее число раньше. Допустимы отрицательные числа и дроби.":
    "Lower numbers go first. Negative numbers and fractions are allowed.",
  "Начните с буквы или подчёркивания. Дальше можно использовать и цифры.":
    "Start with a letter or underscore. Following characters may include digits.",
  "Каждое поле хранит один вариант. Например, в формуле можно написать ВремяСуток.Утро.":
    "Each field stores one option. For example, a formula can use TimeOfDay.Morning.",
  "Вложенные поля читаются через точку. Структуру записывают целиком. Ссылки на сущности задавайте в связях.":
    "Use dots to read nested fields. Write the entire structure at once. Use relations to reference entities.",
  "Временные изменения полей и команды при наложении, каждом тике и снятии.":
    "Temporary field changes and commands on application, on each tick and on removal.",
  "Сначала действует меньший приоритет. При равенстве важен порядок строк. В формуле stacks — число уровней.":
    "Lower priorities go first. Ties follow row order. Use stacks in formulas for the stack count.",
  "Добавьте числовое поле или формулу. Константы для модификаторов недоступны.":
    "Add a numeric field or formula. Modifiers cannot use constants.",
  "Нет совместимых сущностей. Связь можно назначить позднее.":
    "No compatible entities. You can set the relation later.",
  "Пропущенные значения можно заполнить в черновике.": "You can fill in missing values in the draft.",
  "Портрет имеет приоритет над значком.": "A portrait takes precedence over an icon.",
  "Вещь видят ГМ и игрок, управляющий владельцем. Если вещь или владелец скрыты, её видит только ГМ.":
    "Only the GM and the player controlling the owner see this item. If either the item or owner is hidden, only the GM can see it.",
  "Смена владельца запишет связь в слой кампании. Действия передачи задают правила.":
    "Changing the owner writes the relation to the campaign layer. The rules define transfer actions.",
  "Меняется только связь с владельцем. Проверьте списки и другие ссылки на этот предмет.":
    "Only the owner relation changes. Check lists and other references to the item.",
  "Игрок получит реплику, только если видит это поле. Аудиофайлы хранятся отдельно.":
    "Players receive a line only if they can see this field. Audio files are stored separately.",
  "Исключение из состава также уберёт персонажа из команд, списков режимов, зон и тренировки.":
    "Removing this character also removes them from teams, mode rosters, zones and practice.",
  "Показана итоговая карточка. Кампания сохранит только ваши правки. Снятие местной правки вернёт значение пакета.":
    "This is the effective card. The campaign only stores your changes. Remove an override to restore its pack value.",
  "Обязательное поле. Без значения запуск будет недоступен.":
    "Required field. Set a value before starting the game.",
  "Прямых ссылок нет.": "No direct references.",
  "Здесь будут видны вычисляемые значения и отличия от типа.":
    "Computed values and differences from the type will appear here.",
  "Создайте экземпляр одного из типов.": "Create an instance of a type.",
  "Сначала создайте тип без признака «Абстрактный».": "First create a non-abstract type.",
  "В типе пока нет полей.": "This type has no fields yet.",
  "Сохранится только правка выбранного слоя. Справа показан итог всех включённых пакетов и кампании.":
    "Only edits to this layer are saved. The right pane shows the combined result of all enabled packs and the campaign.",
  "До успешной проверки видны только исходные значения.":
    "Only source values are shown until validation succeeds.",
  "От 1 до 64 клеток.": "From 1 to 64 cells.",
  "Это поле видит только ведущий.": "Only the GM can see this field.",
  "Проверьте совместимость типа.": "Check type compatibility.",
  "Откройте поле, чтобы изменить значение для этой копии.": "Open a field to edit this copy’s value.",
  "Копия появится в кампании вне карты и состава. Проверьте доступ и владельца в её карточке.":
    "The copy will be off the map and outside the roster. Check access and ownership on its card.",
  "Сущность с сеткой цен переносится вместе с проектом.": "An entity with a cost grid moves with the project.",
  "Один запуск на копии черновика. Очередь ходов, права игроков, туман и события сцены не учитываются.":
    "Runs once on a copy of the draft, ignoring turn order, player permissions, fog and scene events.",
  "Одинаковое число воспроизводит броски при тех же условиях.":
    "The same seed repeats rolls under the same conditions.",
  "Нажмите «Выполнить», чтобы увидеть изменения, затраты и броски.": "Click Run to see changes, costs and rolls.",
  "Предмет свободен. Назначение действует только в этой пробе.":
    "This item has no owner. The assignment only applies to this test.",
  "Значения не изменились.": "No values changed.",
  "Проверка правил…": "Checking rules…",
  "Выберите действие и нажмите «Выполнить».": "Choose an action and click Run.",
  "Сейчас ход другого персонажа.": "It is another character’s turn.",
  "Чтобы проверить действие, добавьте участника в черновике.":
    "Add a participant to the draft to test an action.",
  "Нет доступных действий в этом режиме.": "No actions available in this mode.",
  "Нажмите «Дальше» или выберите место слева.": "Click Next or choose a slot on the left.",
  "Выберите значение или операцию справа.": "Choose a value or operation on the right.",
  "Синтаксис проверен": "Syntax checked",
  "Порядок сверху вниз. Нажмите на команду, чтобы открыть её.":
    "Commands run from top to bottom. Click one to open it.",
  "Команд пока нет. Выберите действие и нажмите «Добавить».":
    "No commands yet. Choose an operation and click Add.",
  "Сначала выберите изменяемое поле.": "Choose a field to change first.",
  "Выберите, что изменит команда.": "Choose what this command changes.",
  "Значения в начале партии": "Initial values",
  "Существующие карты сохранят форму. Для каждой карты выберите её отдельно в разделе «Карта → Сетка». Новые карты по умолчанию квадратные.":
    "Existing maps keep their shape. Set each one in Map → Grid. New maps default to squares.",
  "Единая форма для всех карт.": "All maps use the same shape.",
  "У шестиугольников шесть соседей. Нечётные ряды сдвинуты вправо на половину клетки.":
    "Hexagons have six neighbors. Odd rows are shifted half a cell to the right.",
  "Координаты, цены, зоны и фигуры сохранятся. Проверьте формулы расстояния и движения в ваших действиях.":
    "Coordinates, costs, zones and pieces are preserved. Check your actions’ distance and movement formulas.",
  "Сохранятся координаты и цены. Проверьте действия, зависящие от формы клеток.":
    "Coordinates and costs are preserved. Review actions that depend on the cell shape.",
  "Подложка растягивается на всю карту. При тумане её видит только ведущий. Игроки видят сетку и доступные клетки без подложки.":
    "The background stretches over the entire map. With fog enabled, only the GM sees it. Players see the grid and visible cells without the background.",
  "Координаты начинаются с нуля. Цена 0 означает стену.": "Coordinates start at zero. A cost of 0 marks a wall.",
  "Изменение размера сохраняет верхний левый угол. Фигуры за границами отмечаются как ошибки.":
    "Resizing preserves the upper left corner. Pieces outside the map are flagged as errors.",
  "Для изменения размера или цен выберите «В сцене» либо записываемое поле.":
    "To resize or edit costs, choose In scene or a writable field.",
  "При переносе цены запишутся в выбранное поле кампании.":
    "Costs will be copied into the selected campaign field.",
  "Отдельная сетка сцены не будет менять поле, используемое формулами.":
    "A separate scene grid keeps the field used by formulas intact.",
  "Выберите размер, нарисуйте проходы и стены, затем расставьте фигуры.":
    "Choose a size, draw paths and walls, then place pieces.",
  "Игра может идти без карты. Выбор клетки в действии требует сетку.":
    "You can play without a map. Actions that target a cell require a grid.",
  "Нет прямоугольной матрицы цен. Проверьте источник или создайте сетку в сцене.":
    "No rectangular cost grid. Check the source or create a grid in the scene.",
  "Для появления по условию добавьте типу поле Boolean.":
    "For conditional spawning, add a Boolean field to the type.",
  "Для всех фигур используется общий радиус.": "All pieces use the shared radius.",
  "Целое число от 1 до 64.": "An integer from 1 to 64.",
  "Числовое поле, в том числе формула.": "A numeric field or formula.",
  "Память следует за фигурой и хранит местность. Положения скрывшихся за туманом фигур в памяти нет.":
    "Memory follows the piece and stores terrain. It does not retain the positions of pieces hidden by fog.",
  "Игрок видит объединённый обзор своих назначенных и подтверждённых фигур. Ведущий и автор видят карту целиком.":
    "Players see the combined vision of their confirmed pieces. The GM and author see the whole map.",
  "Кисть «Зрение» меняет препятствия для взгляда. Само препятствие видно.":
    "Use the Vision brush to change sight blockers. The blocker itself remains visible.",
  "Показана прямая видимость одной фигуры. Права и память игрока проверяются в партии.":
    "This shows one piece’s line of sight. Player permissions and memory are checked during play.",
  "Левая кнопка рисует. Пробел с мышью сдвигает карту. Esc отменяет мазок.":
    "Left click to paint. Space + drag to pan. Esc cancels the stroke.",
  "Alt + щелчок берёт образец. Shift + мазок рисует прямоугольник.":
    "Alt + click to sample. Shift + drag to draw a rectangle.",
  "Штриховка отмечает клетки, за которыми ничего не видно. Препятствие само видно. Цена остаётся прежней.":
    "Hatching marks cells that block sight. The blocker remains visible. Movement cost stays unchanged.",
  "Первый мазок добавит палитру. До этого проект не изменится.":
    "The first stroke adds the palette. Until then, the project stays unchanged.",
  "Назначение чисел определяют формулы NP Script.": "NP Script formulas determine what the numbers mean.",
  "Числа читает авторская формула. Сама кисть не меняет цены и не создаёт события.":
    "Your formula reads these numbers. The brush does not change costs or trigger events.",
  "Для условия нужна фигура вне состава участников с полем Boolean.":
    "Choose a non-participant piece with a Boolean field.",
  "Фигура занимает клетку с начала партии.": "The piece occupies the cell from the start.",
  "Условие действует только на этой карте. Координаты общие для всех карт фигуры.":
    "This condition applies only on this map. The piece shares coordinates across maps.",
  "Пока поле равно «Нет», игроки не видят фигуру. Автор видит метку «Р». При значении «Да» нужна свободная проходимая клетка. Иначе действие отменится.":
    "When the field is No, players cannot see the piece. The author sees a reserve marker. Setting it to Yes requires a free, passable cell or the action is canceled.",
  "Поле меняют правила. Начальное значение обычного поля настраивается у сущности.":
    "Rules change this field. Set an ordinary field’s starting value on the entity.",
  "По цене клетки взгляд перекрывают только клетки с нулевой ценой. Для отдельной клетки есть кисть «Зрение».":
    "In cost-based mode only cells with zero cost block vision. Use the Vision brush to override individual cells.",
  "Нанесите новое покрытие на нужные клетки кистью «Рельеф».": "Paint the new material with the Terrain brush.",
  "В партии поле меняет действие NP Script или ведущий. Укажите ID карты, без её названия.":
    "The GM or an NP Script action changes this field during play. Enter the map ID only.",
  "Цены копируются в отдельную сетку вместе с оформлением и туманом. Правила движения остаются общими.":
    "Costs, appearance and fog are copied to a separate grid. Movement rules stay shared.",
  "Все клетки проходимы, цена 1. Затем можно настроить оформление, туман и цены.":
    "All cells are passable at cost 1. You can then change terrain, fog and costs.",
  "У общей фигуры одни координаты на всех картах. Сменить их при переходе можно в действии NP Script.":
    "A shared piece uses the same coordinates on all maps. Change them in a transition action in NP Script.",
  "Карта сменится у всей группы. Новые координаты получит только действующая фигура. Проверьте свободное место и списки разрешённых действий в режимах.":
    "The map changes for the whole party. Only the acting piece moves. Check for free space and permitted actions in each mode.",
  "Собственные режимы и переходы настраиваются в разделе «Кампания → Режимы».":
    "Set up custom modes and transitions in Campaign → Modes.",
  "По умолчанию для пошаговых режимов. Укажите то же событие, что в триггерах типов.":
    "This is the default for turn-based modes. Use the same event as in type triggers.",
  'Личный предмет не может быть участником. Снимите привязку в его карточке.':
    'A personal item cannot be a participant. Remove the owner link on its card.',
  "Выберите команду в каждом режиме, где участвует вся сцена.":
    "Choose a team in every mode that uses the entire scene.",
  "По умолчанию первым ходит участник с меньшим приоритетом типа. В режиме можно задать команды и инициативу по полю.":
    "By default, the participant with the lowest type priority goes first. You can set teams and use a field for initiative in each mode.",
  "Добавьте управляемых персонажей из списка ниже.": "Add playable characters from the list below.",
  "Скрытые сущности видны только ГМу. Для отдельных полей задайте видимость в правилах или карточке сущности.":
    "Only the GM can see hidden entities. Set the visibility of individual fields in the rules or on the entity card.",
  "Если скрыть объект с сеткой, игроки потеряют доступ к соответствующей карте. Для сокрытия цен задайте видимость поля «Только ГМу».":
    "Hiding an object that holds a grid prevents players from seeing that map. To hide costs, set the field visibility to GM only.",
  "Черновик можно сохранить с ошибками. Пробная партия и экспорт используют отдельную проверенную копию.":
    "You can save a draft with errors. A test game and an export each use a separate validated copy.",
  "Без команд при равных приоритетах порядок задаёт список. Новых участников добавляйте в кампании.":
    "Without teams, the list order breaks ties. Add new participants in Campaign.",
  "Поле видно всем. Изменить доступ можно в правилах.": "Everyone can see the field. Change access in the rules.",
  "Выберите действие режима без перемещения.": "Choose a mode action that does not move a piece.",
  "Для действия по клетке переход сработает, только если это не шаг. Маршрут переход не запускает.":
    "A cell action can trigger a transition only if it is not a step. Routes do not trigger transitions.",
  "Для условия добавьте сущность с логическим полем.": "Add an entity with a Boolean field to use a condition.",
  "Значение проверяется уже после действия. Переход не даёт игроку права вручную сменить режим.":
    "The condition is checked after the action. This transition does not let the player switch modes manually.",
  "Выберите доступное действие. Список задаётся в разделе «Состав».":
    "Select an available action from the Roster section.",
  "В разделе «Состав» включите хотя бы одно действие без перемещения.":
    "Enable at least one action without movement under Roster.",
  "Срабатывает первая подходящая строка сверху вниз. Нужны условия выхода и входа. Если они закрыты, перехода не будет.":
    "The first matching row wins. Both the exit and entry conditions must allow the transition.",
  "Ручное разрешение не требуется. Маршруты и шаги, пауза ведущего и запрет смены режима для игрока исключают автопереход.":
    "Manual permission is optional. Routes, steps, GM pause and player mode restrictions all prevent automatic transitions.",
  "Подтвердите замену повреждённого списка в разделе «После действия».":
    "Confirm replacement of the damaged list under After action.",
  "Событие вызывается для участника в начале его хода.":
    "This event runs for the participant when their turn starts.",
  "После каждого успешного шага, до входа в зону. Например, можно восстановить силы в триггере персонажа.":
    "Runs after each successful step, before entering a zone. For example, a character trigger can restore stamina.",
  "Для маршрута используйте отдельное событие шага. Включайте только необходимые эффекты.":
    "Use a separate step event for routes. Enable only the effects you need.",
  "Для свободного режима отключите инициативу, выбрав приоритет типа.":
    "For free play, choose type priority to turn off initiative.",
  "Первой ходит команда с лучшей инициативой. Внутри неё действует та же сортировка. При равенстве сохраняется заданный порядок.":
    "The team with the best initiative goes first. The same ordering applies within each team. The set order breaks ties.",
  "В очереди показаны участники режима. При входе через зону состав может измениться.":
    "The turn order lists the participants in this mode. Entering through a zone may change the roster.",
  "Для инициативы нужно общее поле Number у всех выбранных участников.":
    "Initiative requires a shared Number field on all selected participants.",
  "По умолчанию действует приоритет типа. Можно выбрать общее числовое поле.":
    "Type priority is the default. You can choose a shared numeric field.",
  "Порядок фиксируется при входе в режим. При равенстве действует порядок состава.":
    "Turn order is fixed on entering this mode. The roster order breaks ties.",
  "Нет доступных действий. Сменить режим можно по разрешённому переходу.":
    "No actions available. You can switch modes via an allowed transition.",
  "Отмечайте только действия перемещения с выбором клетки.": "Select only movement actions that target a cell.",
  "Без флажка можно пройти сквозь видимую фигуру или остановиться вместе с другим участником, если рядом хватит места для боя. С флажком фигуры блокируют путь. Правила действия сохраняются.":
    "When unchecked, you can pass through visible pieces or stop with another participant if there is room for combat nearby. Check to block movement through pieces. Action rules still apply.",
  "Разрешение действует и при входе на клетки зоны. Обратный переход настройте в целевом режиме.":
    "Permission also applies when entering zone cells. Set the return transition in the destination mode.",
  "Если оставить пустым, используем название.": "Leave blank to use the name.",
  "При переходе игрока и входе в зону действуют условия выхода из старого режима и входа в новый. Ведущий может сменить режим вручную.":
    "Player transitions and zone entry use exit and entry conditions. The GM can switch modes manually.",
  "Для условий перехода добавьте сущность с логическим полем. Подходит и вычисляемое значение.":
    "To set transition conditions, add an entity with a Boolean field. A calculated value also works.",
  "Встроенный режим сохранится. Его особые настройки, в том числе разрешения игрокам, будут сброшены.":
    "The built-in mode stays. Its custom settings, including player permissions, will be reset.",
  "Выберите режим в списке или добавьте недостающее описание.":
    "Select a mode from the list or add the missing description.",
  "Введите имя из букв, цифр и знака _. Первым символом должна быть буква или _.":
    "Use letters, numbers and underscores. Start with a letter or underscore.",
  "Это последний герой тренировки. Сначала измените её состав в «Кампания → Участники».":
    "This is the last practice character. Change the roster in Campaign → Participants first.",
  "Проверьте участников. Выбирать можно только из состава сцены.":
    "Check the participants. Only members of the scene roster can be selected.",
  "Имена free и turns зарезервированы. Выберите другой ID режима.":
    "The names free and turns are reserved. Choose another mode ID.",
  "У встроенного режима нельзя изменить порядок действий.": "You cannot change turn flow in a built-in mode.",
  "Нельзя переименовать ID встроенного режима.": "You cannot rename a built-in mode ID.",
  "Чтобы стереть клетки, сначала выберите зону.": "Select a zone before erasing cells.",
  "В старом формате каждый пакет заменяет сущность целиком в порядке подключения. Исходная сборка и её сохранения продолжат работать отдельно.":
    "In the old format, each pack replaces the entire entity in load order. The original build and saves will still work separately.",
  "В новом формате свойства объединяются. Побеждает пакет с большим приоритетом, при равенстве — последний подключённый. Кампания применяется последней.":
    "In the new format, properties merge. Higher priority wins. The last pack loaded breaks ties. The campaign applies last.",
  "Для импорта .nppack и изменения списка сначала проверьте переход. Вы сами выберете новую папку.":
    "Review the conversion before importing a .nppack or changing the list. You will choose a new folder.",
  "Сохраните копию в новой папке. Оригинал останется доступен. Для новой сборки понадобятся новые сохранения партии.":
    "Save a copy in a new folder. The original will stay available. The new build needs its own saves.",
  "Подключите .nppack, соберите пакет из своего проекта или начните с пустого заголовка.":
    "Import a .nppack, make a pack from your project or start with an empty header.",
  "Проект можно запускать без дополнительных пакетов.": "You can play the project without additional packs.",
  "При равном приоритете применится более поздний пакет.": "The last pack loaded wins ties.",
  "Формат 2. Сущности находятся в entities, политика задана в conflict_policy. Исправляйте изображения через «Кампания → Изображения».":
    "Format 2. Entities use the entities section and the policy uses conflict_policy. Edit images in Campaign → Images.",
  "Для выбора поля сначала исправьте ошибки сборки.": "Fix the build errors before selecting a field.",
  "Из черновика исчезнет пакет и его местный приоритет. Отдельный файл .nppack останется на диске.":
    "The pack and its local priority will be removed from the draft. The separate .nppack file stays on disk.",
  "При равенстве побеждает последний подключённый. Кампания применяется поверх пакетов.":
    "The last pack loaded wins ties. The campaign overrides packs.",
  "Пакет отключён. Его содержимое остаётся в проекте.": "The pack is disabled. Its contents stay in the project.",
  "Отдельный файл содержит авторские данные и может раскрыть секреты ведущего.":
    "This file contains author data and may reveal GM secrets.",
  "Для применения исправьте ошибки проверки.": "Fix validation errors before applying.",
  "Кампания применяется после всех пакетов. Для выбора одного свойства перейдите на вкладку «Источники».":
    "The campaign applies after all packs. Open Sources to pick a single property.",
  "Укажите ID и при необходимости точную версию.": "Enter an ID and optionally an exact version.",
  "Подписи и нужные изображения добавятся автоматически. Выберите также связанные типы и объекты, если их нет в другой игре.":
    "Labels and required images are included automatically. Also select related types and objects if the other game does not have them.",
  "Сначала выберите данные в одной из групп.": "Select data in one of the groups first.",
  "Если хотя бы одна правка проиграет другому пакету, весь пакет будет пропущен.":
    "If any edit loses to another pack, this entire pack will be skipped.",
  "Независимые правки останутся, даже если другое значение победит в одном из свойств.":
    "Independent edits stay even if another value wins for a property.",
  "Нет доступных полей. Проверьте проект или откройте JSON пакета.":
    "No fields available. Check the project or open the pack JSON.",
  "Внутренний отчёт для автора. Может содержать скрытые правила и данные кампании.":
    "Private author report. May include hidden rules and campaign data.",
  "Пустой пакет. Добавьте правку поля или откройте JSON.": "Empty pack. Add a field edit or open JSON.",
  "Ничего не найдено. Измените фильтр или запрос.": "Nothing found. Change your search or filter.",
  "Значения в игре совпадают. Смена состава, порядка или настроек может изменить ID сборки.":
    "The in-game values match. Changing the packs, their order or settings may change the build ID.",
  "Пересечений пока нет. После подключения пакетов здесь появятся источники свойств.":
    "No overlaps yet. Property sources appear here when you load packs.",
  "Приоритеты совпали. Измените порядок, приоритет или значение в кампании.":
    "Priorities are equal. Change the pack order, priority or campaign value.",
  "Измените приоритет или порядок пакетов. Единый объект заменяется целиком.":
    "Change the priority or pack order. The entire object is replaced.",
  "Каталог пуст. Подключите пакет с картами или создайте его из доски проекта.":
    "The catalog is empty. Load a pack with maps or make one from a project board.",
  "Подключение пакета не переключает стартовую доску. Выберите, где использовать карту.":
    "Loading a pack does not change the starting board. Choose where to use the map.",
  "Привязка подставляет карту при сборке. Она обновится вместе с пакетом. Снятие привязки вернёт исходную доску.":
    "Linking uses the map at build time. It follows pack updates. Unlink to restore the original board.",
  "Для правки кистями скопируйте карту в сцену. Если у карты нет зон, останутся зоны доски. Данные сущностей общие для всего мира.":
    "Copy the map to the scene to use brushes. If the map has no zones, the board keeps its zones. Entities are shared across the world.",
  "Правила дают исходные значения. Пакеты применяются по возрастанию приоритета. При равенстве побеждает последний подключённый. Поправки кампании применяются после пакетов.":
    "Rules supply initial values. Packs apply in ascending priority. The last pack loaded wins ties. Campaign edits apply after packs.",
  "Для расчёта порядка устраните ошибки заголовков.": "Fix header errors to calculate the order.",
  "Выберите файл для предварительного просмотра.": "Select a file to preview.",
  "Выберите файл или одно из изображений проекта.": "Choose a file or a project image.",
  "Выберите строку, чтобы увидеть изображение, путь и места использования.":
    "Select a row to see the image, its path and where it is used.",
  "У нескольких ID может быть общий файл. Заменив один ID, вы сохраните остальные.":
    "Several IDs can share a file. Replacing one ID preserves the others.",
  'Нет совпадений. Измените фильтр или строку поиска.': 'No results. Try another filter or search.',
  "Здесь появятся изображения обложки, персонажей, карт и вылазок.":
    "Cover, character, map and excursion images appear here.",
  "Для свободного режима отключите команды в разделе «Состав».": "For free play, disable teams in Roster.",
  "Проверьте разделы NP Script. Вставьте только правила.": "Check the NP Script sections. Paste only the rules.",
  "Проект изменился. Откройте настройки заново.": "The project changed. Reopen settings.",
  "Открыта копия с объединением по свойствам": "Opened a copy with property merging.",
  "ID стартовой карты используется переключателем карт и правилами перехода.":
    "Map selection and transition rules use the starting map ID.",
  "У типа появится действие NP Script для выбранной клетки. При необходимости добавится скрытая связь с переключателем у всех экземпляров типа.":
    "The type gets an NP Script action for the selected cell. If needed, a hidden selector link is added to all instances of the type.",
  "У каждой сущности один источник.": "Each entity has one source.",
  "Вне состава никого нет.": "No other entities.",
  "Мазок отменён": "Stroke cancelled",
  "Удалится всё определение. Проверим, можно ли собрать проект без него.":
    "The entire definition will be removed. Maker will check whether the project still builds.",
  "Этот фрагмент можно перемещать целиком. Для правки откройте исходник правила.":
    "Move this fragment as a whole. Open the rule source to edit it.",
  "Читаю команды…": "Reading commands…",
  "Все названия доступны в поле ввода.": "All names are available in the input field.",
  "Части попадут в одну запись журнала через пробел.": "The parts make a single space-separated log entry.",
  "После удаления будет действовать оставшееся определение из другого слоя.":
    "After removal, the definition in the other layer takes effect.",
  "Фигура, подпись и участие в сцене будут сняты. Входящие связи нужно переназначить вручную.":
    "The piece, label and scene membership will be removed. Reassign incoming references manually.",
  "Доступных полей и параметров нет. Выберите значение или операцию.":
    "No fields or parameters available. Choose a value or operation.",
  "Совпадений нет. Измените запрос.": "No results. Try a different query.",
  "Пусто · отсутствие значения или ссылки.": "Empty · no value or reference.",
  "Этого пути нет в списке. Текущая ссылка сохранится.":
    "This path is not on the list. The current reference will be kept.",
  "Этот фрагмент сохранится целиком. Его можно вложить в операцию или заменить.":
    "The entire fragment will be kept. Nest it in an operation or replace it.",
  "Сохранить выбранную часть внутри новой операции.": "Keep the selected part inside a new operation.",
  "Вызовы останутся в формулах. Замените их перед запуском кампании.":
    "Calls will stay in formulas. Replace them before starting the campaign.",
  "Проверьте раздел functions в исходнике правил.": "Check the functions section in the rules source.",
  "В исходнике нужен список шаблонов.": "The source must contain a list of templates.",
  "Шаблон вылазки экспортирован.": "Excursion template exported.",
  "Возьмите готовый пример или начните с пустой площадки. Все настройки можно менять.":
    "Pick an example or start with an empty area. You can change all settings.",
  "В библиотеке 24 шаблона. Чтобы добавить новый, освободите место.":
    "The library holds 24 templates. Free a slot to add another one.",
  "Файл .npgen содержит заметки ведущего. Передавайте его только авторам и ведущим.":
    "The .npgen file contains GM notes. Share it only with authors and GMs.",
  "Примените первый шаблон, чтобы он стал доступен ведущему в новой партии.":
    "Apply your first template to make it available to the GM in a new game.",
  "Ведущий выбирает шаблон, героев и код карты. Повторите код с теми же настройками для той же вылазки.":
    "The GM chooses a template, characters and a map seed. Repeat the seed with the same settings to recreate the excursion.",
  "Сохраните проект и запустите пробную партию. Ведущий может менять свою библиотеку за столом. Уже открытая карта и проект при этом сохраняются.":
    "Save the project and run a test game. The GM can edit the table library without affecting the open map or project.",
  "Вес задаёт частоту, минимум гарантирует количество. В «Области» закрасьте секторы, где объекту можно появиться. Нулевое значение исключает сектор.":
    "Weight sets the frequency. Minimum guarantees a quantity. Paint allowed sectors under Area. Zero excludes a sector.",
  "Исправьте подпись из проекта или оставьте поле пустым, чтобы её убрать.":
    "Fix the project label or leave the field blank to remove it.",
  "Цены останутся прежними. Проверьте прозрачность нового покрытия.":
    "Costs stay the same. Check the opacity of the new terrain.",
  "При восстановлении карта сохранит известные покрытия. Неизвестные коды и новые клетки получат базовое покрытие.":
    "The map keeps known terrain types. Unknown codes and new cells get the base terrain.",
  "Не удалось прочитать подложку. Проверьте изображение в настройках сетки.":
    "Could not read the background. Check the image in grid settings.",
  "Выберите фигуру на этой карте.": "Select a piece on this map.",
  "Настройки режима будут удалены.": "The mode settings will be deleted.",
  "Оранжевый — новые преграды, тёмный — прежние. Зоны отмечены бирюзовым, фигуры — белым.":
    "Orange marks new obstacles. Dark cells are existing obstacles. Zones are turquoise and pieces are white.",
  "У выбранных клеток цена станет нулевой. Покрытия и заданная вручную прозрачность сохранятся. Один шаг отмены вернёт все цены.":
    "Selected cells will cost zero. Terrain and manual opacity settings stay the same. A single undo restores all costs.",
  "Для изменения состава нужен NP Maker с поддержкой .nppack.":
    "You need a version of NP Maker with .nppack support to change the pack list.",
  "Пакеты ещё не подключены.": "No packs loaded.",
  "Проверьте запись и ID в исходнике проекта или уберите запись из списка.":
    "Check the entry and ID in the project source or remove the entry from the list.",
  "Нет обязательных зависимостей.": "No required dependencies.",
  "Проверьте название или ID пакета.": "Check the pack name or ID.",
  "Проверка пакетов недоступна в этой версии приложения.": "This version does not support pack validation.",
  "Для копирования нажмите Ctrl + C.": "Press Ctrl + C to copy.",
  "Игрок увидит вкладку, когда ему доступна хотя бы одна строка.":
    "Players see the tab if they have access to at least one row.",
  "Условие и действия относятся к герою. Если действию нужна одна цель, предмет из строки можно подставить автоматически.":
    "The condition and actions apply to the character. For actions with one target you can use the item in the row automatically.",
  "Добавьте строку с текстом, полями или действиями. Пустая вкладка в партии не появится.":
    "Add a row with text, fields or actions. Empty tabs are hidden in play.",
  "Проверьте описание вкладок.": "Check the tab definitions.",
  "Выберите вкладку, чтобы увидеть пример на данных сущности.": "Select a tab to preview it with entity data.",
  "Размер карточки настраивается у полей. Подсказки и быстрые кнопки находятся в свойствах действия.":
    "Adjust the card size in field settings. Find hints and quick buttons in action properties.",
  "Нет сущностей с этим листом.": "No entities use this sheet.",
  "Данные автора. Права игрока и доступность действий проверяются в пробной партии.":
    "Author view. Test player access and action availability in a playtest.",
  "Показаны первые 24 строки.": "Showing the first 24 rows.",
  "Пока нет строк. Проверьте условия и содержимое связей.":
    "No rows yet. Check the conditions and linked content.",
  "Совпадений нет. Измените запрос или очистите поиск.": "No matches. Change your query or clear the search.",
  "В списке только свободные поля. Координаты фигур меняются на карте.":
    "Only available fields are listed. Change piece coordinates on the map.",
  "Само поле и его значение сохранятся.": "The field and its value will be kept.",
  "Быстрый доступ к этим полям появится только у ведущего. Права на обычные листы не изменятся.":
    "Only the GM has quick access to these fields. Normal sheet permissions stay the same.",
  "Добавьте сущность с изменяемым числом, строкой или логическим полем.":
    "Add an entity with an editable number, string or Boolean field.",
  "Список заполнен. Чтобы добавить поле, удалите один из параметров.":
    "The list is full. Remove a parameter before adding another field.",
  "Все доступные поля уже выбраны.": "All available fields have been selected.",
  "Выберите поле, чтобы увидеть его начальное значение и подсказку.":
    "Select a field to see its initial value and hint.",
  "В правилах нет ссылок на это имя.": "The rules do not reference this name.",
  "Нет подходящих целей.": "No suitable targets.",
  "Выбор файла недоступен в этой оболочке.": "File selection is unavailable here.",
  "Нет назначений.": "No uses.",
  "Для изменения отдельных целей откройте «Изменить шаги» → «Для каждого».":
    "To edit individual targets, open Edit steps → For each.",
  "Сначала создайте изменяемые поля или выберите тип цели.":
    "Create editable fields or choose a target type first.",
  "Переведите сюда участника из списка или из другой команды.":
    "Move a participant here from the list or another team.",
  "Выберите команду для каждого участника режима и его зон.":
    "Select a team for each participant in the mode and its zones.",
  "Команды определяют очередь ходов. Связи персонажей и правила победы вы задаёте отдельно.":
    "Teams determine turn order. Define character relationships and victory rules separately.",
  "Нет подходящей цели. Создайте её перед импортом.": "No suitable target. Create one before importing.",
  "Отсчёт идёт от начала мира. При интервале 3 событие наступит в моменты 3, 6, 9. Пропущенные в других режимах события не повторяются.":
    "Time starts at world creation. An interval of 3 triggers events at 3, 6, 9. Events missed in other modes do not repeat.",
  "Таймер вызывает событие у выбранной сущности. При совпадении времени события идут по порядку списка.":
    "The timer triggers an event on the selected entity. Simultaneous events run in list order.",
  "Для таймера нужна сущность, у типа которой есть триггер события.":
    "A timer needs an entity whose type has an event trigger.",
  "Сейчас таймеров нет. Игровое время меняет ведущий.": "No timers yet. The GM advances game time.",
  "Пример от нуля без смены режима.": "Example starting at zero without switching modes.",
  "В этом режиме событий нет.": "No events in this mode.",
  "Пауза останавливает таймеры. За одну команду ведущего допускается до 128 срабатываний.":
    "Pausing stops timers. Each GM command allows up to 128 triggers.",
  "Нет совпадений среди показанных записей.": "No matches in the displayed entries.",
  "В каждом списке свой порядок записей.": "Each list has its own order.",
  "Сначала первая цель, затем следующая. Чтобы перенести цель в конец, снимите отметку и выберите её снова.":
    "Targets are added in selection order. To move a target to the end, deselect and select it again.",
  "Когда игрок входит в зону, режим меняется по разрешениям исходного режима.":
    "On entering a zone, the player switches modes if the source mode allows it.",
  "В зоне нет доступных клеток. Исправьте карту или удалите зону.":
    "No accessible cells in the zone. Fix the map or delete the zone.",
  "Игроки смогут перейти из начального режима и вручную, и по этой зоне. Обратный переход не изменится.":
    "Players will be able to leave the starting mode manually or via this zone. The return transition stays the same.",
  "При смене имени связи сохранятся.": "Renaming preserves references.",
  "Добавится в кампанию без полей и участия в сцене.":
    "Adds an entity without fields or scene membership to the campaign.",
  "Проект изменился. Откройте форму ещё раз.": "The project changed. Reopen this form.",
  "Нет подходящих сущностей. Сначала создайте цель связи.": "No suitable entities. Create a link target first.",
  "Сначала завершите проверку проекта и исправьте ошибки.":
    "Finish checking the project and fix any errors first.",
  "Сохранятся начальные значения, связи и оформление из итоговой сборки. Дальнейшие правки сущности не изменят шаблон.":
    "Keep initial values, links and appearance from the final build. Later changes to the entity will not change this template.",
  "Шаблон появится в этом проекте в разделе «Типы и шаблоны».":
    "Find this template under Types and templates in this project.",
  "Имена уже созданных сущностей не изменятся.": "Names of existing entities will stay the same.",
  "Удалится только запись в библиотеке. Сущности и изображения проекта сохранятся.":
    "Only the library entry will be deleted. Project entities and images will stay.",
  "Тип недоступен. Проверьте правила и подключённые пакеты.":
    "Type unavailable. Check the rules and loaded packs.",
  "У типа нет полей.": "This type has no fields.",
  "Проверьте имя или очистите поиск.": "Check the name or clear the search.",
  "Выберите сущность проекта и нажмите «Сохранить как шаблон».":
    "Choose a project entity and select Save as template.",
  "В разделе «Правила» создайте тип без признака «Абстрактный».": "Create a non-abstract type under Rules.",
  "Создайте экземпляр по типу. Он появится в этом списке.": "Create an instance from a type to see it here.",
  "Выберите тип, готовую сущность или свой шаблон. На следующем шаге можно изменить значения и связи.":
    "Select a type, existing entity or template. You can change values and links in the next step.",
  "Список образцов станет доступен после успешной проверки проекта. Шаблоны можно переименовать и удалить.":
    "Samples are available after successful validation. You can rename and delete templates.",
  "Владелец предмета должен входить в состав участников.": "The item owner must be a participant.",
  "ID и участие в сцене сохранятся. Изменения можно отменить.":
    "Keep the ID and scene membership. You can undo the changes.",
  "Новая сущность появится в кампании вне карты и состава. Доступ настраивается в карточке.":
    "The new entity starts in the campaign outside the map and roster. Edit access on its card.",
  "Заполните обязательное значение.": "Enter the required value.",
  "Черновик останется без изменений.": "Your draft will stay unchanged.",
  "Достигнут предел в 32 дополнительные карты.": "You have reached the limit of 32 additional maps.",
  "Бросок доступен только внутри команд действия. Кубики бросаются в партии.":
    "Rolls are available only in action commands. Dice are rolled during play.",
  "Все 62 кода заняты. Уберите одно из покрытий.": "All 62 codes are in use. Remove a terrain type.",
  "Выберите логическое поле в условии перехода.": "Choose a Boolean field for the transition condition.",
  "Сохранится только выбранное поле. Проверьте итог в источниках — значение из кампании имеет приоритет.":
    "Only the selected field will be saved. Check Sources for the result. The campaign takes precedence.",
  "Снова будет действовать значение из правил или пакета. Проверьте разницу перед применением.":
    "The rules or pack value will apply again. Review the difference before applying.",
  "Такой ID уже есть. Для замены откройте его в списке.":
    "This ID exists. Select it from the list to replace it.",
}
