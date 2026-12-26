# Adjust a running game

The interface uses Russian labels. Open a library campaign as the host with **За ведущего**. Practice and player seats cannot change the campaign.

| Task | Where to go | Scope |
| --- | --- | --- |
| Give a character a prepared ability or item | Open the object's full sheet and change its owner. **Объекты** lists objects outside the map too. | The relationship grants or withdraws actions as defined by the rules. |
| End one effect early | Open the character sheet and confirm removal of the named status. | The expiration handler runs once. Other statuses keep their timers. |
| Change a setting chosen by the author | **Ведущий → Параметры партии** | Each confirmed field change goes into the current save. The starting project stays unchanged. |
| Adopt a new rule definition | Prepare it in Maker, then open **Ведущий → Правила партии** to compare and confirm. | A compatible build receives the current position. Keep a project and a save for each build. |

## Try the signal flare

1. Open **Северный тракт → За ведущего**. Move Ira one step. Select **Ведущий → Правила партии → Пример с ракетницей**. The built-in option applies to the original library example. Use **Сравнить с файлом** to compare an exported project instead. The Windows distribution includes `campaigns/expedition-signal.npprj`. The web distribution places it next to the launcher.
2. Save both **Кампания .npprj** and **Партия .npsave**, then choose **Применить правила**. Ira remains on her square. If players are connected, confirm their assignments again in **Комната**.
3. Select Ira and choose **Рюкзак → Пустить ракету**. One of two charges is spent. With no other equipment or effects, sight rises from 8 to 11 for six steps.
4. Close the backpack and set **Шагов на ракету** to 3 in **Ведущий → Параметры партии**. The current light keeps its original duration. **Разрешить запуск** controls permission to fire another flare.
5. Remove **Подсветка** on Ira's full sheet. Sight returns to 8. If launch is enabled, the next flare now lasts three steps. Alternatively, change **Владелец** on the flare gun to Lev. He gets the remaining charge and the action.
6. Save the new project and progress. In **Правила партии**, choose **Проверить возврат → Вернуть прежнюю партию** to restore the previous rules and position together.

## For authors

In Maker, choose **Кампания → Параметры → Добавить параметр**. Pick an object and a field. Give the setting a name and a short explanation, then click **Добавить**. Set its starting value under **Сущности**.

To try a transferable class, open [the guard badge](MODULES.md) from `campaigns/guard.npprj` in the Windows distribution or `guard.npprj` in the web distribution. Set **Владелец** on **Знак стража** to **Ира**, use **Стойка**, then transfer the badge to **Лев**. The old stance ends and the action moves to Lev. Changing **Бонус к защите** under **Параметры партии** immediately updates the current owner's defense.

Use the [sample](../desktop/signal-demo.js) to see how a relation grants an action, a status changes visibility and an event counts steps. The same mechanism works for class abilities. Each project defines its own types.

The optional `campaign.ui.parameters` array lists up to 64 distinct `{id, field, label?, hint?}` entries in display order. Each points to a writable Number, Boolean or String on an existing entity. Coordinates of pieces on any board, nullable types, constants, computed fields, collections and relations are excluded. The host sees current numeric bounds. The list does not change player visibility.

## Compatibility and recovery

The desktop host can compare an open Maker draft using **Сравнить с Maker**. Both editions can load a file. The preview checks the current state on a separate session before offering the switch. If someone takes a turn, compare again. The host can pause first.

The campaign ID, scene, board layout, existing entity types, field storage and saved values must remain compatible. New fields and objects can take their initial values from the new project. Existing values, turn order, dice state, exploration and notes survive the change. Computed values update. The history uses the new display labels without replaying actions. Access to old fields and actions cannot be broadened during transfer.

The room and its chat survive a supported switch. Requests for the old session no longer apply. Older clients without support for switching must leave or update first. Chat is not part of the save.

The host can swap the current position with one previous position in memory. Loading a save, closing the table or starting another game clears that slot. For permanent recovery, keep matching `.npprj` and `.npsave` files. Their suggested names begin with the same ten characters of the build ID. Open the project first, then load the save. Keep both files private to the host.

[Русский](EDITIONS.md) · [Run the platform](../README.md) · [Checks](TESTING.md)
