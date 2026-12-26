# One action, several targets

[Русский](GROUP-ACTIONS.md) · [First lesson](VISUAL-RULES.en.md) · [Outpost rules](../examples/outpost.json) · [Playthrough in Russian](OUTPOST.md)

In Outpost, Ira can spend two points of stamina to hit one opponent for 5 damage or two for 3 each. Open **Заслон → Редактировать → Правила → Стрелок → Залп**. Select **Проверить действие** to try Volley. Each test starts from a fresh copy of the project.

| Targets, in selection order | Expected result |
| --- | --- |
| None | Refused. No stamina or health changes |
| Scout (Разведчик) | Ira goes from 3 stamina to 1. Scout goes from 8 health to 3 |
| Thrower (Метатель), then Scout | Ira pays once. Thrower goes from 9 to 6, then Scout from 8 to 5 |
| Scout and the reserve before it joins the fight | The whole action is refused. Scout takes no damage |

Open **Подробности → Изменения по шагам** to see the writes, including noise and threat. The numbers next to the selected targets show their order. Deselect a target and pick it again to move it to the end.

![Thrower was picked first even though Scout is listed first](screens/volley-trial.png)

## Build a second action

Keep the original Volley for comparison. In the **Стрелок** type click **Действие** and name your action, for example, `Двойной`. This lesson uses the existing fields and functions of Outpost.

1. For **Выбор в партии** select **Выбрать несколько целей**. Keep the name `цели` and choose the type **Противник**. Maker adds a set of opponents to the action. Each opponent can appear once.
2. Select **Собрать условие → Все условия**. Click **Ещё условие** until there are four checks. For the first one, pick the actor's `живойХод` field.
3. For the second, select **Не меньше** (at least). On the left choose **Наборы → Количество → цели** and enter 1 on the right. For the third, choose **Не больше** (at most) and repeat with 2.
4. For the last check choose **Наборы → Подходят все**. Select `цели` and call the item `враг`. Open **Условие для каждого → Из правил → вПрицеле**. Pass the actor and `враг`. This project function checks whether each opponent is active and in range. An empty set passes the universal check, so keep the lower bound.
5. Apply the condition. Under **Стоимость** add `силы` and the number 2. This charges once for the whole action.

![Testing a function for each selected opponent](screens/volley-condition.png)

## Compose the effects

Click **Изменить шаги**. Follow the indentation below. Each indented command belongs inside the previous block.

1. **Прибавить** (Add). Increase the actor's `шум` by 2.
2. **Локальные значения** (Local values). Create `сила`. In the formula editor choose **Условия → Если → то → иначе**. If the count of `цели` equals 1, use 5, otherwise 3.
   1. **Для каждого** (For each). Pick `цели` as the collection and `враг` as the item. The name belongs to this loop. The condition above has its own separate item.
      1. **Локальные значения**. Call the value `урон`. Use **Счёт → Минимум** with `враг.здоровье` and `сила`. This caps damage at the remaining health.
         1. **Вычесть** (Subtract). Subtract `урон` from `враг.здоровье`.
         2. **Записать в журнал** (Log). Add the text “Ира • залп →”, the field `враг.имя`, the text “• урон” and the value `урон`, in that order.

Apply each inner dialog. You can try the action before applying the outer dialog. Cancelling there leaves the project untouched. **F7** checks the project and **F5** starts a separate game with a map and turns. Export a `.npprj` to share it.

## One roll or two

In a copy, set the outer `сила` value to a `1d6` roll. With seed 1 both opponents lose 4 health because the roll happens once before the loop. Now restore the original formula for `сила`. Inside the loop replace `сила` in the minimum operation with the roll. With the same seed, the first target loses 4 and the second loses 1. Reversing the selection swaps the recipients. The bundled campaign uses fixed damage.

## At the table

Choose targets on the map, in the list or from portraits. **Сбросить** clears the selection. If a target disappears, review your selection before executing. The host withholds hidden names. Use the individual lists if there are several groups. For an optional group, **Нет значения** passes `null`. Clearing all members passes an empty set. Your rules define the difference.

The author can separately inspect writes, recalculated fields, events, warnings and suppressed repeats. Each list has its own order and displays up to 64 rows. Search appears at eight displayed entries in total. The guest journal does not receive these details. Test visibility, permissions and scene events in the full game.

When renaming a local value in the command editor, update the references inside its block. In formulas, item names are scoped to their branch. Source mode remains available for more complex types and unsupported nodes.

[Editor and export check](../packages/maker/checks/volley.mjs) · [Roll order and restored game](../test/group-order.test.js) · [Interfaces in Russian](INTERFACES.md)
