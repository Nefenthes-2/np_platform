# NP Project · папка и переносимые архивы

[Русский](#памятка-автору) · [English](#author-guide) · [API](#api)

## Памятка автору

**Для правок** сохраняйте папку целиком. В `project.json` остаются правила, порядок пакетов, настройки, ID и относительные пути изображений. Байты лежат в соседней папке `assets`. Правка формулы оставляет файлы картинок прежними. Если в проекте нет изображений, папки `assets` может не быть.

**Для передачи ведущему** экспортируйте `.npprj`. Архив содержит проверенный проект, авторские слои и все объявленные материалы, в том числе у выключенных пакетов. В него не попадают файлы из соседних папок, резервные копии, автосохранения или заметки на диске. Получатель сможет прочитать исходники и увидеть материалы ведущего. Для подключения игрока используйте приглашение на стол.

**Для переноса одного дополнения** экспортируйте `.nppack`. Пакет сохраняет свои ID, настройки автора и изображения. Служебные команды сеанса и обычные дополнения используют общий способ упаковки. Состав и права для сеанса проверяет приложение.

### Как перенести старый проект

1. Откройте прежний JSON-архив `.npprj`, папку проекта или её `project.json`. Для продолжения партии сохраните также соответствующий `.npsave`.
2. Выберите **новую папку** для рабочей копии или **новое имя** для архива. Попытка сохранить поверх прежнего JSON вернёт `MIGRATION_REQUIRED`, даже если проект ещё без ресурсов.
3. Откройте новую копию и загрузите прежнее сохранение. У неизменённых исходников остаётся прежняя метка сборки. Изменение картинки или формулы может дать другую метку. Храните прежний выпуск вместе с сейвом.

### Если пропал файл

Откройте папку или `project.json`. Для отсутствующего изображения останутся имя, MIME, путь и `missing: true`. Черновик можно сохранить и закрыть. Верните исходные байты на прежнее место либо выберите замену для того же ID и сохраните. До исправления рабочей ссылки сборка укажет на ошибку. Экспорт требует все заявленные файлы.

Если байты под существующим именем изменились, проверка целостности остановит чтение. Восстановите файл из копии. Для возврата к предыдущему тексту подходит `project.json.bak` из той же папки. При сохранении программа сохраняет старые бинарные файлы для прежних ссылок и не очищает каталог автора. Чтобы собрать чистую папку, откройте нужную редакцию и сохраните её в новое место.

### Сохранения ведущего

Для продолжения игры возьмите `.npsave` и исходный `.npprj` той же сборки. Изображения базового проекта остаются в проекте. Сохранение добавляет только собственные материалы библиотеки ведущего и активной вылазки.

- Пока в `state.generatorLibrary.assets` нет изображений, запись побайтно сохраняет прежний формат JSON. Это относится и к изменениям шаблонов без своих картинок.
- С появлением хотя бы одного изображения запись автоматически использует ZIP с тем же расширением `.npsave`. В `save.json` остаётся снимок партии с путями по хешу. У `index.json` значение `kind` равно `np-save`. Две ссылки на одинаковый фон занимают один бинарный файл.
- При сбросе библиотеки фон открытой вылазки сохраняется до возвращения. После удаления последнего локального изображения следующая запись снова использует JSON.
- Прежние JSON-сохранения с картинками читаются напрямую. При перезаписи исправного файла другим содержимым прежняя версия сохраняется в `.bak`. При ошибке целостности или несовпадении сборки текущая партия остаётся на месте.
- `encodeSave(build, state)`, `decodeSave(bytes, build)`, `await writeSave(path, build, state)` и `await readSave(path, build)` выбирают формат автоматически. Порядок полей, изменения ведущего и выбранные параметры пакетов сохраняются. Оба формата используют одинаковую проверку журналов и памяти разведки.

## API

ESM, Node.js 20+. [Пакет](index.js) · [Справка](README.md) · [English reference](README.en.md)

| Вызов / Call | Результат / Result |
|---|---|
| `await readProject(path, info = {})` | Исходник. Папка, манифест, архив или NP Script. В `info.legacy` после успешного чтения записывается признак старого JSON-проекта |
| `await writeProject(folder, source)` | Рабочая папка, включая незаконченный черновик |
| `encodeProject(source)` / `decodeProject(bytes, label?)` | Синхронно между исходником и байтами архива. Чтение отдельного манифеста из байтов оставляет отсутствующие файлы для ремонта |
| `await exportProject(path, source)` / `await importProject(path)` | Запись и чтение переносимого проекта. Импорт читает в память |
| `encodePack(pack)` / `decodePack(bytes)` | Синхронный обмен пакетом в памяти |
| `await exportPack(path, pack)` / `await importPack(path)` | Запись и чтение дополнения на диске |
| `encodeSessionPack(pack)` / `decodeSessionPack(bytes)` | Контейнер сеанса. Вызывающий код отдельно проверяет содержимое и разрешения |
| `encodeLegacyProject(source)` | Воспроизведение исторических фикстур JSON. Обычная запись использует ZIP |

Пример переноса запускается из корня платформы. Выберите свободные пути для обеих копий.

```js
import { readProject, writeProject, exportProject, importProject, buildProject } from './packages/project/index.js'

const info = {}
const original = await readProject('old/harbour.npprj', info)
await writeProject('draft/harbour', original)
const edited = await readProject('draft/harbour/project.json')
await exportProject('delivery/harbour.npprj', edited)
const copy = await importProject('delivery/harbour.npprj')
console.log(info.legacy, buildProject(copy).id === buildProject(original).id)
```

### Формат хранения

- В исходнике остаётся `format: 1`. Настройки пакетов второго формата отмечены `pack_format: 2`. Отдельный маркер `$storage: 2` существует только в манифесте проекта на диске и в архиве.
- В памяти обычный ресурс имеет `name`, `mime`, `data`. В манифесте место `data` занимает `path`. При чтении возвращается прежний порядок ключей. Имя автора и ID не вычисляют путь к файлу.
- Пути имеют вид `assets/<sha256>.<ext>`. Расширения — `png`, `jpg`, `gif`, `webp`. Несколько ID в разных слоях могут указывать на один набор байтов. При замене под одним ID остальные ссылки сохраняются.
- В ZIP32 находятся один манифест (`project.json`, `pack.json` или `save.json`), изображения и `index.json`. У индекса поля `format` (2), `kind` (`np-project`, `np-pack` или `np-save`) и `files`. Для каждого файла, кроме самого индекса, записаны `size` в байтах и `sha256` исходных байтов. Индекс проверяет целостность. Происхождение файла получатель оценивает отдельно.
- Запись использует метод Store и фиксированную дату. Чтение принимает также DEFLATE с известными размерами. Поддерживается строгий профиль без шифрования, ZIP64, описателей после данных, ссылок, комментариев и дополнительных полей. Для пересборки используйте экспорт NP Project.
- До 512 объявлений материалов во всех слоях, до 8 МиБ каждое и 24 МиБ вместе с повторными ссылками. Сторона изображения до 8192 пикселей, площадь до 16 777 216. У архива и суммы распакованных записей предел 48 МиБ, у индекса 256 КиБ. При восстановлении проверяются также ограничения JSON.
- При записи сначала проверяются и добавляются необходимые файлы. Публикация манифеста идёт последней через временный файл, синхронизацию, контрольное чтение и переименование. При прерывании до замены возможны новые невостребованные файлы изображений. Старый манифест продолжает ссылаться на свои данные.

## Author guide

Keep the entire working directory for editing. `project.json` contains ordered rules, pack settings and image references. The adjacent `assets` directory holds binary files. Editing a formula leaves those files unchanged. Replacing an image at one ID preserves the other IDs, even when they previously shared a file.

Use `readProject(path, info)` to open a directory, its manifest or an archive. After success, `info.legacy` marks the old JSON format. Use `writeProject(newFolder, source)` or `exportProject(newPath, source)` to migrate. Overwriting an old JSON project raises `MIGRATION_REQUIRED`, including for empty asset libraries. Verify the new copy with the original session save before editing. Unchanged content retains its build ID and key order.

A missing file opens as a repairable draft with `name`, `mime`, `path` and `missing: true`. Restore the original bytes or replace the resource under the same ID. A changed file under its old digest fails integrity checks. Read `project.json.bak` beside the original manifest to recover the previous text. Old binaries stay available to previous revisions. Save to a fresh folder to keep just the current set.

Send a trusted GM the exported `.npprj` and the matching `.npsave` if needed. The archive carries all declared resources, including disabled packs. Invite players to the table to keep GM materials private. A single `.nppack` holds an add-on and its own resources. Session pack callers remain responsible for validating session content and permissions.

The [API table](#api) lists synchronous byte conversions and asynchronous file operations. Only `readProject` resolves external images next to a manifest. Byte-only decoding never accesses the filesystem. Use `encodeLegacyProject` for historical fixtures only.

The storage profile uses ZIP32 with `project.json`, `pack.json` or `save.json`, `index.json` and content-addressed PNG, JPEG, GIF or WebP files. The index records byte lengths and SHA-256 for each other entry. Import checks names, membership, headers, sizes, CRC, hashes and image types in memory. The writer uses Store and also accepts DEFLATE on read. Limits are 512 image references, 8 MiB each, 24 MiB combined, 8192 pixels per side, 16,777,216 pixels per image, 48 MiB for the archive and its expanded contents, and 256 KiB for the index.

### Saved sessions

Use the matching campaign and its `.npsave`. A table with no images in `state.generatorLibrary.assets` keeps the exact previous JSON encoding. Local images from the GM's library or an open excursion switch the same extension to ZIP. The archive holds `save.json`, an `np-save` index and one binary per unique image. Base project resources remain in the campaign. Closing an excursion after clearing the library can switch the next save back to JSON.

The existing `encodeSave`, `decodeSave`, `writeSave` and `readSave` functions select the format automatically. They also read earlier JSON files with inline images. An update keeps the previous file as `.bak`. All formats preserve field order, build checks and the bounded journal allowance.

## Проверки · Tests

```sh
node --preserve-symlinks --test packages/project/spec/workspace.test.js packages/project/spec/archive.test.js packages/project/spec/zip.test.js packages/project/spec/storage.test.js
node --preserve-symlinks --test packages/project/spec/save-resources.test.js test/generator-library.test.js
```

[PK-27 и PK-28](spec/workspace.test.js) · [PK-29 и перенос пакетов](spec/archive.test.js) · [PK-30 и ограничения ZIP](spec/zip.test.js) · [Резервные копии](spec/storage.test.js) · [Сохранения с ресурсами](spec/save-resources.test.js)
