# Имена и числа в NP Maker и NP Runner

## Изменить число

В инспекторе Maker выберите поле героя. Для групповой правки удерживайте Ctrl и выбирайте фигуры, затем откройте общее числовое поле. В Runner у ведущего есть лист объекта, параметры партии и «Список объектов» в палитре. В списке отметьте нужные строки, выберите изменение поля и посмотрите расчёт.

| Ввод | При исходных 6 и 9 |
| --- | --- |
| `+5` | 11 и 14 |
| `-7` | −1 и 2 |
| `*2` | 12 и 18 |
| `/3` | 2 и 3 |
| `3` | 3 у обоих |
| `=-7` | −7 у обоих |

Результат зависит от правил игры. Перед применением просмотрите значения у каждого объекта. Если хотя бы один результат нарушает ограничение, группа останется без изменений. Делить на ноль нельзя. В пустом поле сначала задайте число. В дробях работают точка и запятая.

## Назвать несколько персонажей

Возьмите образец в библиотеке сущностей Maker или в разделе «Создать» Мастерской. Укажите количество вне карты. Для нумерации укажите основу имени и первый номер, затем нажмите «Нумеровать». Занятые имена пропускаются. Если на столе уже есть «Страж», следующий будет «Страж 2».

«Другие имена» предлагает варианты из словаря. Каждый результат можно изменить до создания. В словаре указывайте по одному имени в строке. «Сохранить список» запоминает словарь локально для текущего языка и профиля. При отмене создания словарь остаётся в этом профиле. В проект или партию попадают выбранные имена.

## Переименовать

Дважды щёлкните по подписи или нажмите F2 на доступной строке. Введите имя, нажмите Enter для сохранения или Esc для отмены. Меняется только подпись. Связи, права и положение сохраняются.

В Maker правка входит в историю черновика. Ctrl+Z отменяет её. Переименование шаблона сохраняет имена уже созданных экземпляров. В Runner правка доступна ведущему через Мастерскую и меняет только текущую партию. Для копии кисти можно сохранить свой шаблон. Если ведущий сменился во время ввода, откройте доступный объект заново.

## English quick reference

- Select a numeric field in the Maker inspector or the GM's object list. Each relative edit uses each selected object's original value. `-7` subtracts seven. `=-7` sets a negative number. Check the preview. If one result exceeds a limit the group stays unchanged.
- Choose a sample and a quantity off the map. Number the names or pick alternatives from the dictionary. Edit individual suggestions before creating the group. Saving a dictionary stores it in the local profile for the current language. Only the chosen names go into the project or session.
- Double-click an editable label or focus its row and press F2. Enter saves and Esc cancels. IDs, links and access stay intact. In Maker use Ctrl+Z to undo. A GM's rename changes the current game only. A brush copy can be saved as a template.
