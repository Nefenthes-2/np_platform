# Границы и интерфейсы NP

[Принципы](PRINCIPLES.md) · [С чего начать](../README.ru.md) · [Проверки](TESTING.md)

В репозитории платформы точки входа доступны по относительным путям. [Адаптер NP Script](../script.js) в рабочей копии ссылается на соседнюю папку с языком. При сборке для Windows те же исходные модули попадают внутрь приложения и адаптер переключается на них.

## От документа к результату

Из корня `np_platform` запустите `node --input-type=module` со следующим кодом на стандартном вводе либо сохраните код в `demo.mjs` рядом с `package.json` и вызовите `node demo.mjs`.

```js
import { readProject, buildProject } from './packages/project/index.js'
import { createSession } from './packages/engine/index.js'

const source = await readProject('./examples/lighthouse.json')
const build = buildProject(source)
const game = createSession(build, { seed: 175 })
const before = game.view('gm')
const move = {
  sessionId: before.sessionId,
  revision: before.revision,
  requestId: 1,
  kind: 'action',
  actor: 'ira',
  action: 'Шаг',
  args: { x: 1, y: 1 },
}
console.log(game.check('gm', move).costs)
const after = game.dispatch('gm', move)
if (!after.ok) throw Error(after.message)
console.log(after.view.entities.ira.fields.силы) // 2
console.log(game.dispatch('gm', move).duplicate) // true
```

Текстовый пример поставляется без двоичных данных в JSON. [Библиотека](../desktop/examples.js) добавляет изображения при открытии примера через приложение. Полная сборка с портретами имеет другую метку. В папке `campaigns` переносимой версии лежат уже оформленные проекты.

## Исходный документ

`source` хранится в одном `project.json`. Полный пример есть в [lighthouse.json](../examples/lighthouse.json). Для минимальной игры без карты достаточно такого документа.

```json
{
  "format": 1,
  "id": "counter",
  "name": "Запас",
  "version": "1.0.0",
  "rules": {
    "types": {
      "Герой": {
        "fields": {
          "силы": { "default": 3, "min": 0 },
          "бонус": { "calc": "self.силы * 2" }
        },
        "actions": {
          "Усилие": {
            "cost": { "силы": 1 },
            "do": ["log('Бонус', self.бонус)"]
          }
        }
      }
    }
  },
  "campaign": {
    "entities": { "hero": { "type": "Герой" } },
    "scene": { "id": "start", "mode": "free", "participants": ["hero"] },
    "ui": { "entities": { "hero": { "label": "Мира" } } }
  }
}
```

| Часть | Содержание |
|---|---|
| `format`, `id`, `name`, `version` | Номер формата 1, устойчивый ID, название и авторская версия. Опционально `description` и `cover` |
| `rules` | Объявления NP Script. Основной раздел `types`, при необходимости `functions`, `priorities`, `structs`, `enums` и начальные `entities` |
| `packs` | Массив слоёв в порядке применения. У каждого пакета `id` и `version`, возможны `name` и `entities` |
| `campaign.entities` | Сущности текущей кампании. Более поздний слой заменяет определение с тем же ID целиком |
| `campaign.scene` | Стартовая сцена и необязательная карта |
| `campaign.ui` | Данные представления для полей, сущностей и действий. Унаследованные подписи полей читаются по типу |
| `assets` | Словарь изображений по ID. В записи `name`, `mime` и `data` с содержимым в base64 без префикса |

Сцена требует `id`, начального режима `mode` и массива `participants`. Используйте `Travel`, `Fight` или имя из `modes`. Старые `free` и `turns` сохраняют совместимость. [Контракт режимов](../packages/engine/MODES.md) описывает переходы, зоны, состав, очередь, условия и маршруты. Для запуска через приложение нужен хотя бы один участник. Пустой список допустим во время создания. По умолчанию `hidden` пуст, `turnStart` и `map` равны `null`. Если началу хода соответствует событие, его имя совпадает с объявлением в триггере.

Для сетки `map.x` и `map.y` содержат разные имена полей с целочисленными координатами, `pieces` — список ID фигур. `terrain` хранит либо прямоугольную числовую матрицу, либо ссылку `{"id":"station","field":"настил"}`. Ноль закрывает клетку. Попытка поставить две фигуры в одну клетку отклоняется. `participants` и `pieces` независимы. Щит маяка занимает клетку, но ход ему не требуется.

Описания `ui.entities[id]` содержат подпись `label` и при необходимости ключ `portrait`. Для полей `ui.fields[type][field]` задают `label`, `visibility`, `maxField`. Видимость принимает значения `public`, `owner`, `gm`. Поле с неизвестной подписью можно отображать по исходному имени. Для действия с именем, содержащим точку, используется полный ключ, например `ui.actions["Attack.Bite"]`.

```json
{
  "Шаг": { "label": "Шаг", "input": { "kind": "cell", "x": "x", "y": "y" } },
  "Настроить": { "label": "Настроить", "input": { "kind": "entity", "param": "target" } }
}
```

У действия можно также задать `visibility`. Названия аргументов в `input` должны существовать в параметрах правила. Для остальных параметров Runner строит поля ввода.

### Новые необязательные поля в 0.3.0-expedition.1

| Где | Для чего | Подробности |
| --- | --- | --- |
| `scene.map.landscape`, `fog`, `presence` | Рельеф, источники обзора и появление заранее описанной фигуры по флагу | [Видимость](../packages/engine/VISIBILITY.md) |
| `scene.atlas` | Несколько досок в одном мире со своими картами и разведкой | [Атлас](../packages/engine/BOARDS.md) |
| `scene.practice`, `timers` | Тренировочный состав, игровой период и адресат события | [Сборка](../packages/project/README.md) |
| `scene.modes[id].initiative`, `after` | Порядок при входе и переход после конкретного действия | [Режимы](../packages/engine/MODES.md) |
| `ui.panels`, `ui.fields[type][name].compact` | Вкладки листа и видимость поля в краткой сводке | [Вкладки](../packages/maker/README.md) |
| `ui.entities[id].ownerField`, `icon`, `greeting` | Личный объект, значок и реплика при подходе | [Проект](../packages/project/README.md) |
| `ui.actions[name].input.area`, `panelOnly`, `hint`, `icon` | Подсветка геометрии, действие только во вкладке, пояснение и значок | [Стол](../packages/runner/README.md) |

Поля с координатами остаются в полном листе. Ведущий может передать отдельную заготовку сущности через `.npent`. Импорт проверяет типы внешних ссылок и сохраняет старые данные при отмене. [Подробности и границы](EXPEDITION-DESIGN.md).

## Сборка и сессия

1. [NP Project](../packages/project/index.js) читает `readProject(path)`, при необходимости преобразует `fromScript(script)` и синхронно собирает `buildProject(source)`. В сборке `id` — метка содержимого, `projectId` — ID проекта. В `script` уже объединены сущности. `origins` и `overrides` указывают источник и замены.
2. [NP Script](../../npscript_core_engine/docs/editor.md) возвращает схему через `describeProject(script)` и `world.schema()`. Схема даёт описания и пути. Текущее значение читается через `world.get(id, field)`. Действия конкретного экземпляра с источниками доступны через `world.actions(id)`.
3. [NP Engine](../packages/engine/README.md) принимает `createSession(build, options)`. Для нового мира можно передать `seed`, для продолжения `state`. Входящие запросы проверяются в контексте уже установленной на хосте личности `who`. Успех `dispatch` меняет ревизию ровно один раз. Отказ содержит код, причину и доступное участнику состояние.
4. [NP Runner](../packages/runner/README.md) принимает `service.open(session, build)`. Для удалённого участника `join` выполняется без установки проекта. Отдельно передаются видимые изображения. В `status()` доступны состояние соединения, представление, участники и чат. Во время обрыва старое представление клиента убирается.

### Команды

| Команда | Аргументы помимо `kind`, `sessionId`, `revision`, `requestId` | Кто отправляет |
|---|---|---|
| `action` | `actor`, `action`, словарь `args` | Управляющий в свой ход или ГМ. На паузе ГМ может действовать вне очереди |
| `endTurn` | `actor` | Управляющий активным участником или ГМ |
| `assign` | `actor`, `player` или `null` для отзыва | ГМ |
| `set`, `place` | `actor` и пара `field`, `value` либо `x`, `y` | ГМ |
| `hide`, `remove` | `actor` с `hidden` для смены видимости, только `actor` для исключения из очереди | ГМ |
| `apply`, `tick` | `actor` и имя `status` для наложения, только `actor` для тика | ГМ |
| `route` | `actor`, `action`, `args` | Управляющий в рамках текущего режима |
| `mode` | `mode` с необязательным `participants` у ГМ, у игрока обязательный `actor` | ГМ либо игрок при открытом правилами переходе |
| `skip`, `time` | Без аргументов либо `amount` соответственно | ГМ |
| `pause`, `modeAccess` | `paused` или `allowed` соответственно | ГМ |
| `mark` | `x`, `y`, `text`, необязательный `shared` | ГМ |
| `ruling` | `actor`, `slot`, `card`, необязательный `change` | ГМ |

Метод `session.check(who, cmd)` проверяет `action`, `cells` или `route`. Для `cells` вернутся доступные клетки, для `route` путь и цена. Подтверждать можно действие или маршрут. Для действия действует следующий контракт. Он возвращает `ok` и при успехе список `costs` из записей `{id, field, amount}`. Доставка повтора той же успешной команды с тем же номером возвращает `duplicate: true` и новый разрешённый вид. Просмотр и сетевые ответы не заменяют снимок `session.save()`.

## Файлы и окно

[Операции с документами](../desktop/documents.js) принимают адаптер системных диалогов. Вызов `saveDraft` связан с конкретной открытой папкой и версией файла. Переключение игры не меняет этот адрес. При отмене возвращается `null`. [Игровой контроллер](../desktop/game.js) проверяет совместимость снимка и оставляет текущую партию при ошибке чтения.

- Функции записи `writeProject(folder, source)`, `exportProject(file, source)` и `writeSave(file, build, state)` различают черновик, проверенный проект и прогресс.
- `readJSON(text)` проверяет вставленный исходник до превращения в объект. `readProject(path)` распознаёт папку, исходник, правила или переносимый проект. `importProject(file)` требует переносимый проект. `readSave(file, build)` сверяет метку сборки.
- [Мост Electron](../desktop/preload.cjs) предоставляет ограниченный набор вызовов. Файловые операции и соединения выполняет основной процесс. Переходы между панелями и передачу статуса выполняет [оболочка](../desktop/app.js).
- [NP Maker](../packages/maker/README.md) получает `load`, `source`, `dirty`, `markSaved` и `destroy` на контроллере. Для предпросмотра оболочка открывает новую сессию из копии. [Панель Runner](../packages/runner/view.js) принимает `update(status)`, `showJoin()` и `destroy()`.

Версии, контрольные суммы и лимиты файлов подробно описаны в [NP Project](../packages/project/README.md). Публичные методы языка и правила восстановления описаны в [API NP Script](../../npscript_core_engine/docs/api.md).
