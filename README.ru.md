# NP Platform

[English](README.md) · [Как играть](np_platform/README.ru.md) · [Руководство автора](np_platform/docs/AUTHORING.md) · [Проверки](np_platform/docs/TESTING.md)

Здесь можно описать правила настольной игры, собрать кампанию и провести партию за ведущего или игрока. Это предварительная версия **0.3.0-expedition.1**.

![Вид со стороны игрока на заставе](np_platform/docs/screens/expedition-start.png)

## Запуск в браузере

Понадобится Node.js 20 или новее. Из корня репозитория выполните

```sh
cd np_platform
npm run web
```

Откройте локальный адрес из терминала. Сначала попробуйте **«Северный тракт» → «За игрока»**. Стол загрузит двух следопытов, карту 128 × 96 и туман войны. Карта двигается мышью. Стрелки делают шаг, Home возвращает к герою, K открывает привязки. [Прохождение](np_platform/docs/EXPEDITION.md) занимает несколько минут. В тренировке прогресс сохраняется до выхода. Для записи на диск запускайте игру за ведущего.

## Редактор и игра по сети

В каталоге `np_platform` выполните `npm ci`, затем `npm start`. В настольном приложении NP Maker открывает редакторы, а NP Runner позволяет создать стол или подключиться к нему в локальной сети или через существующую VPN.

## Устройство проекта

| Система | Назначение |
| --- | --- |
| [NP Script](npscript_core_engine/README.ru.md) | Язык правил, компилятор и реактивные вычисления |
| [NP Engine](np_platform/packages/engine/README.md) | Проверка команд, ходы, движение и доступные игрокам сведения |
| [NP Project](np_platform/packages/project/README.md) | Авторские проекты, переносимые кампании и сохранения |
| [NP Maker](np_platform/packages/maker/) | Редакторы правил, сущностей и карт |
| [NP Runner](np_platform/packages/runner/) | Игровой стол, подключение и управление персонажами |

Оставьте оба каталога рядом. Ядро языка совпадает с [опубликованной ревизией NP Script](https://github.com/Nefenthes-2/npscript_core_engine/commit/d3f694dc84e96ee05384d511dda7ecc772a31d36). Добавлены проверка большой карты, расширенные тесты кубиков и [пример курьера](npscript_core_engine/docs/courier.md).

## Проверка исходников

Из корня репозитория выполните

```sh
cd npscript_core_engine
node --test
cd ../np_platform
npm test
```

[Архитектура и ограничения](np_platform/docs/EXPEDITION-DESIGN.md) · [Результаты проверок](np_platform/docs/TESTING.md)
