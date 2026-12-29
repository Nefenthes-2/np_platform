# NP 0.8.5 · Приёмка пакетов

В таблице указаны ожидаемые результаты по [разделу 10 ТЗ](PACKS-SPEC.md#L280) и ссылки на исходники проверок. Пометка **вручную** означает дополнительный шаг.

## Запуск

Запускайте команды из `np_platform` на Node.js 20 с установленными зависимостями, Git в PATH и соседним `npscript_core_engine`. Для Edge укажите в `PLAYWRIGHT_PATH` путь к модулю Playwright, в `BROWSER_PATH` — к `msedge.exe`. Без них тесты [комнат Web](../test/web-room-browser.test.js#L48) и [медиа Web](../test/web-media-browser.test.js#L21) пропускаются.

- `npm test` запускает [наборы Node](../tools/test.js#L8). Для повторной проверки одного файла используйте, например, `node --preserve-symlinks --test test/room-services.test.js`.
- `node --preserve-symlinks packages/maker/checks/browser.mjs --packs --resources` проверяет [формы Maker](../packages/maker/checks/packs.mjs#L14) и [ресурсы с матрицами](../packages/maker/checks/resources.mjs#L11).
- В PowerShell для [Maker](../desktop/smoke-packs-maker.js#L22) и [Runner](../desktop/smoke-packs-runner.js#L7) используйте один [учебный комплект](../tools/qa/guide-pack-fixture.mjs#L9). Для [сценария Web](../tools/qa/guide-pack-web.mjs#L174) заранее создайте пустую папку `frames` для кадров.

```powershell
$sample = node --preserve-symlinks tools/qa/guide-pack-fixture.mjs
npm run maker -- --smoke --smoke-packs "--smoke-open=$sample"
npm run runner -- --smoke --smoke-packs "--smoke-open=$sample"
node --preserve-symlinks tools/qa/guide-pack-web.mjs (Resolve-Path -LiteralPath ./frames).Path
```

**Границы проверки.** Для PK-24 прерывают передачу в заданной точке. Для PK-25 [дочерний сервер](../tools/qa/recovery-peer.mjs#L23) завершает процесс без штатного закрытия и финального сохранения. Физическое отключение питания и сбой накопителя эти тесты не воспроизводят.

## Что сверять

| ID | Действие и ожидаемый результат | Проверки |
| --- | --- | --- |
| PK-01 | Два пакета добавляют предметы и разные поля меча. Урон 15, вес 1, предупреждений нет. | [Сборка](../packages/project/spec/packs.test.js#L41) |
| PK-02 | Значения 10 и 10 не дают предупреждений. После замены второго на 15 появляется одно. | [Значения](../packages/project/spec/packs.test.js#L58) |
| PK-03 | Переставить два пакета с приоритетом 20. Побеждает последний. Поднять приоритет первого до 21. Побеждает первый. | [Порядок](../packages/project/spec/packs.test.js#L69) |
| PK-04 | При равных приоритетах подключить версию 1.0 после 2. Побеждает 1.0. | [Версии](../packages/project/spec/packs.test.js#L59) |
| PK-05 | Три пакета с равными приоритетами меняют одно поле по-разному. Правка кампании снимает единственное предупреждение. После правки ГМа в отчёте видна вся цепочка, побеждает Session Pack. | [Кампания](../packages/project/spec/packs.test.js#L76) · [ГМ](../test/priority-desk.test.js#L109) |
| PK-06 | Выполнить заменённое действие. Итог 6 + 7 = 13, без прежнего условия и команд. | [Действие](../packages/project/spec/packs.test.js#L89) |
| PK-07 | Цикл, отсутствующая зависимость, дубликат и неверная ссылка дают код и адрес ошибки. Прежний проект работает. | [Project](../packages/project/spec/packs.test.js#L105) · [Maker](../packages/maker/test/packs.test.js#L158) |
| PK-08 | До клика проверить TXT в `logs/conflicts`. Два гостя не видят секретов и пути. Если все конфликты скрыты, числа нет. **Вручную** открыть TXT в Desktop, тест перехватывает вызов. | [Файл](../test/priority-desk.test.js#L43) · [Роли](../test/room-services.test.js#L116) · [Web](../test/web-room-browser.test.js#L305) |
| PK-09 | Имитировать отказ записи. Проверить причину, просмотр текста без ложной ссылки и повтор после устранения ошибки. | [Сбой](../test/conflict-reports.test.js#L198) · [Повтор](../test/priority-desk.test.js#L73) |
| PK-10 | Изменить урон, провести бой и исключить новый генератор из экспорта. В пакете только параметр урона, в партии остаются бой и библиотека. | [Бой](../test/session-changes.test.js#L233) · [Экспорт](../test/room-services.test.js#L71) |
| PK-11 | Восстановить вылазку с изменённой библиотекой. Сверить оба мира, правки, шаблоны, одну копию фона и следующий бросок. | [Вылазка](../test/session-changes.test.js#L361) |
| PK-12 | После попадания отменить множитель. Щит меняется 6 → 2 → 2 → 0, прошлый урон сохраняется. | [Два броска](../test/session-changes.test.js#L268) · [Статус](../test/parameter-undo.test.js#L89) |
| PK-13 | Заменить проигравший пакет с прежними ID и версией. Сумма и ID сборки меняются, подменённый состав отклоняется. | [Сумма](../packages/project/spec/packs.test.js#L125) · [Загрузка](../test/party-state.test.js#L53) |
| PK-14 | Открыть проект и сохранение 0.7.0. Сохраняется полная замена сущности. Конвертация возможна только на копии. | [Архив](../test/old-archives.test.js#L102) · [Копия](../packages/project/spec/packs.test.js#L342) |
| PK-15 | Перенести NPC, карту, генератор и фон без исходных папок. Проверить ресурсы, отсутствие секретов и прогресса старой партии. | [Карта](../packages/project/spec/make-pack.test.js#L55) · [Образец](../test/session-changes.test.js#L848) |
| PK-16 | Поднять минимум с 2 до 3 и отменить правку до 2. После отказа и загрузки мир, журнал и правки прежние. | [Отказ](../test/parameter-undo.test.js#L413) · [Повторы](../test/session-changes.test.js#L295) |
| PK-17 | Передать ведение в Travel с ожидающим автосохранением. Хост завершает запись без нового хода и передачи файлов. | [Автосохранение](../test/host-recovery.test.js#L184) |
| PK-18 | Передать роль. Новый ГМ видит историю, повтор значения сохраняет автора. Прежнему ГМу закрыты правки и прямое чтение отчёта. | [Авторство](../test/room-services.test.js#L249) · [Доступ](../test/room-services.test.js#L152) |
| PK-19 | Оборвать TLS и отдельно войти с тем же именем. Ведение возвращается владельцу. Билет и имя не возвращают роль. | [Обрыв](../packages/runner/test/delegation.test.js#L246) · [Вход](../test/room-services.test.js#L155) |
| PK-20 | Разово выдать пакет с одной правкой. Повторная выдача, проект и сохранение без отдельных разрешений недоступны. | [Выбор](../packages/runner/test/copy-desk.test.js#L153) · [Web](../test/web-room-browser.test.js#L561) |
| PK-21 | Запросить сохранение. Сверить предупреждение владельца о секретах и Session Pack, отказ без выдачи и загрузку одобренной пары. | [Предупреждение](../test/web-room-browser.test.js#L515) · [Копии](../test/room-services.test.js#L163) |
| PK-22 | Отозвать выдачу между порциями. Повторить запрос после переподключения. Передача прекращается, у владельца виден отзыв. | [Права](../packages/runner/test/copy-desk.test.js#L251) · [Поток](../test/handover-process.test.js#L475) |
| PK-23 | Передать хост в вылазке. Сверить очередь, правки и следующий бросок. Старый стол закрыт, нужны новые приглашения и подтверждение назначений. | [Три процесса](../test/handover-process.test.js#L189) · [Web](../test/web-room-browser.test.js#L661) |
| PK-24 | Разорвать связь до фиксации, отдельно потерять квитанцию после неё. В первом случае стол продолжает игру, во втором сам не запускается. | [До](../test/handover-process.test.js#L307) · [После](../test/handover-process.test.js#L379) |
| PK-25 | Прервать процесс хоста. Клиенты теряют связь, удалённый ГМ не становится хостом. Отдельно восстановить выданную пару, последнее автосохранение и предыдущую копию при повреждении последнего. | [Разрыв](../test/host-recovery.test.js#L333) · [Восстановление](../test/host-recovery.test.js#L429) |
| PK-26 | В Desktop и Web сравнить владельца-игрока, удалённого ГМа и гостя. Сервером управляет локальный владелец. Отчёт доступен лишь текущему ГМу. Старые запросы отклоняются. | [Роли](../packages/runner/test/exchange.test.js#L102) · [Сервер](../test/web-server.test.js#L6) · [Web](../test/web-room-browser.test.js#L305) |
| PK-27 | Сохранить в Maker копию с портретами и фоном 4K. В JSON и редакторе нет Base64, байты совпадают, оригинал цел, прежний сейв открывается. | [Ресурсы](../packages/maker/test/resources.test.js#L17) · [Окно](../packages/maker/checks/resources.mjs#L72) |
| PK-28 | Изменить одну формулу. Тест сравнивает байты и время записи изображений. `git diff --no-index` между временными копиями показывает одну строку формулы. | [Git](../test/resource-portability.test.js#L56) · [Файлы](../packages/project/spec/workspace.test.js#L98) · [Maker](../test/migration.test.js#L17) |
| PK-29 | Для двух ID с одинаковыми байтами проверить один файл в архиве. Замена одного портрета сохраняет второй. Проверить открытие после удаления временной папки автора. **Вручную** можно повторить перенос на другом компьютере. | [Архив](../packages/project/spec/archive.test.js#L31) · [Перенос](../test/resource-portability.test.js#L56) |
| PK-30 | Подать ZIP с выходом за каталог, дублем пути, превышением лимита и неверной суммой. Отказ до извлечения, рабочий проект цел. | [ZIP](../packages/project/spec/zip.test.js#L44) · [Суммы](../packages/project/spec/zip.test.js#L78) · [Папка](../packages/project/spec/archive.test.js#L164) |
| PK-31 | Сменить карту и роль при тумане. Скрытый фон не декодируется, повтор открытой карты использует кэш, хеш не даёт прав. | [TLS](../packages/runner/test/pictures-tls.test.js#L68) · [Хеш](../packages/runner/test/pictures-tls.test.js#L210) · [Edge](../test/web-media-browser.test.js#L139) |
| PK-32 | Сравнить одиночную правку, разные приоритеты и ничью. Устранить ничью в Maker и Runner. В «Маяке» цена 2 → 1, выбор стола хранится отдельно. | [Шкала](../test/pack-examples.test.js#L54) · [Maker](../desktop/smoke-packs-maker.js#L80) · [Runner](../desktop/smoke-packs-runner.js#L60) |
| PK-33 | Применить и повторно открыть исходник «Северного тракта». Проверить 96 строк по 128 чисел, прокрутку и порядок значений. | [Данные](../packages/maker/test/matrix-json.test.js#L7) · [Редактор](../packages/maker/checks/resources.mjs#L228) |
| PK-34 | Проигравший `atomic` исключается вместе с предметом, статусом и портретом. Проверить причину и победителя в отчёте. | [Целый пакет](../packages/project/spec/packs.test.js#L173) · [Портрет](../packages/project/spec/pack-inputs.test.js#L67) |
| PK-35 | С `fluid` и без `conflict_policy` остаются независимые правки. Написание `conflictPolicy` и значение `Fluid` отклоняются. | [Политика](../packages/project/spec/packs.test.js#L191) |
| PK-36 | Совпадение не исключает `atomic`. Пропущенный средний пакет не вытесняет первый. Обязательная зависимость от пропущенного блокирует сборку. | [Цепочка](../packages/project/spec/packs.test.js#L210) |
| PK-37 | Перекрыть ничью третьим пакетом с большим приоритетом. В отчёте вся цепочка. Отключение третьего пакета возвращает предупреждение. | [Приоритет](../packages/project/spec/packs.test.js#L242) · [Отчёт](../test/conflict-reports.test.js#L109) |
| PK-38 | Отклонить предложение удалённого ГМа, затем одобрить новое. До согласия изменений нет. После переноса исходный проект прежний. | [Комната](../test/room-services.test.js#L216) · [Web](../test/web-room-browser.test.js#L305) |
| PK-39 | Сменить роль, сделать ход или оборвать TLS до согласия и восстановить то же место. Старый запрос недействителен. Для локального и удалённого ГМа проверить закрытый урон 4 при новом максимуме 3. После отказа байты сохранения прежние, игрокам причина скрыта. При уроне 3 повторить предпросмотр. | [Согласие](../test/priority-desk.test.js#L172) · [Обрыв](../test/priority-disconnect.test.js#L50) · [Отказ и повтор в Web](../test/web-exchange.test.js#L201) |
| PK-40 | Проверить обмен TLS при входе, шаге, переходе на доску 4K и смене роли. Байты совпадают, нет текстовых медиа и повторной загрузки. | [TLS](../packages/runner/test/pictures-tls.test.js#L312) |
| PK-41 | Проверить в браузере каталог, загрузку, предпросмотр, вылазку и импорт старых документов с изображениями. Медиа двоичные в обе стороны. После смены вкладки, сессии, прав или доски старый запрос скрытого ID отклоняется. | [Edge](../test/web-media-browser.test.js#L21) · [Старые файлы](../test/web-media-browser.test.js#L203) · [Вкладка](../test/web-media.test.js#L129) · [Обзор](../test/web-media.test.js#L177) |
| PK-42 | Выдать проект, пакет и сохранение с фоном вылазки. Сверить размеры и SHA-256, открыть копии, перенести хост и отдельно отозвать передачу между порциями. | [Архивы и отзыв](../test/handover-process.test.js#L431) · [Бинарные порции](../packages/runner/test/exchange-wire.test.js#L118) · [Web](../test/web-room-browser.test.js#L661) |
| PK-43 | Подать неполную или изменённую порцию, неверный размер и старую версию протокола. Нужен явный отказ или ограничение без зависания, повреждённых файлов и перехода на текстовые медиа. | [Файл](../test/material-files.test.js#L171) · [TLS](../packages/runner/test/pictures-wire.test.js#L131) · [HTTP](../test/web-media-codec.test.js#L63) · [Ожидание](../packages/runner/test/pictures.test.js#L135) |
