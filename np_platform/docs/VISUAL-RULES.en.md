# Changing the Guard in NP Maker

[Русский](VISUAL-RULES.md) · [First map, RU](AUTHORING.md) · [Upgrade a campaign](EDITIONS.en.md)

Ira has a badge. Its owner gets extra defence and an action called Stance. In this lesson you will give Ira a way to pass the badge to Lev for one point of energy. If Ira has already received Stance, Lev will receive it too. The UI is in Russian. The labels below match the application.

**Try the finished campaign.** In NP Runner select **Своя кампания** and open `guard-shift.npprj`. The Windows build has it in `campaigns`. The web build has it next to `NP-Runner-Web.cmd`. Select Ira, use **Стойка**, then **Передать**, and choose Lev. Confirm each command. Start a fresh session and try passing the badge immediately.

| When Ira passes the badge | Ira's defence | Ira's energy | Lev's defence | Badge charges |
| --- | ---: | ---: | ---: | ---: |
| Immediately | 4 | 3 | 7 | 2 |
| After Stance | 4 | 3 | 10 | 1 |

End Ira's turn. Lev now has the actions supplied by the badge. In the second row, the GM's short log shows Lev going from 4 to 10. The full log shows 4 → 7 → 10.

## Try a rule before saving it

1. On the desktop home screen choose **Учебный проект** to load a copy of the [starting project](../examples/guard.json). The badge has no owner yet.
2. Select **Проверить действие** on the right, choose Ira under **Владелец для пробы**, then click **Выполнить**. Her base defence of 4 plus the badge's 3 gives 7. Stance adds 2 for two of her own turns. You should see defence 7 → 9 and charges 2 → 1.
3. Switch to Lev and try again. Both charges are available again. Close the dialog. The badge in the project is still unassigned.
4. Choose **Правила → Герой → Стойка**. Change the defence modifier from 2 to 3, apply it and repeat the trial. The result should now be 10. Update the tooltip on **Знак → Страж.Стойка** as well. Authors write tooltips separately from the rule.

![A temporary owner and the result of the first test](screens/authoring-trial.png)

The die button next to an action starts a single trial. You can also try changes from an open action form. For example, set the cost to three charges. You should see `COST` because the badge has only two. Cancel the change.

## Build the energy limit

Each time a hero receives Stance, their energy limit should increase by 2 from a starting value of 10.

1. Choose **Правила → Герой → Формула**. Use `резерв` as the name and «Резерв» as the label. Open **Редактор формулы**.
2. Choose addition. Put 10 on the left. Choose multiplication on the right. Use the actor's activation count «Применений» (`self.активации`) and the number 2 as its operands.
3. The preview should show `10 + self.активации * 2`. Apply the expression, then the field. The initial result should be 10 for each hero.
4. Use **Поле** to create a number named `силы` with label «Силы». Set the initial value to 4, minimum to 0 and the maximum formula to `self.резерв`. Use `резерв` under **Максимум шкалы** to display the same limit on the sheet.

![Building an expression by selecting branches](screens/authoring-expression.png)

The first activation raises the limit to 12. It does not refill energy. You can select one branch of an expression and use **Заменить** to replace it or **Вложить в операцию** to wrap it in another operation.

## Give both heroes an action

Create an action on `Герой` named `Прикрыть`. Under **Выбор в партии**, select an entity of type `Герой` with parameter `target`.

| Control | Setting |
| --- | --- |
| Собрать условие | Less than, with `target.защита` on the left and `self.резерв` on the right |
| Добавить · Стоимость | Field `силы`, cost 1 |
| Изменить шаги | Choose **Наложить статус → Добавить**, select `target` and **Стойка**, add the command and apply the list |

Before applying the action choose **Проверить действие**. Select Ira as actor and Lev as target. Ira's energy drops from 4 to 3, Lev's defence rises from 4 to 7, and his energy limit rises from 10 to 12. Close the trial and save the action.

## Let the badge owner pass it on

Open project properties and give the project its own ID `guard-shift` and name «Смена караула». Under **Сущности → Знак стража → владелец** assign Ira.

Under **Правила → Знак**, select **Выдать** to define a granted action named `Передать`. Use a target of type `Герой`, condition `self != target` and cost 1 from `силы`. Here `self` is the acting hero, `source` is the badge and `target` is the recipient.

Add two steps under **Изменить шаги**, in this order.

1. **Если / иначе**. Check `self.активации > 0`. In the **Тогда** branch, apply Stance to `target`. In **Иначе**, log «Караул принят». Apply both branches and add the condition.
2. **Передать связь**. Change `source.владелец` to the field `target`. Add this command after the condition and apply the list.

![The conditional step before the transfer](screens/authoring-branches.png)

Try targeting Ira herself. The `WHEN` refusal means the condition failed. Try Lev and check the log. A single trial starts over every time. For a sequence of actions use **F5** for a test session. Press **F7** to validate, **Ctrl+S** to save the working folder and **Ctrl+E** to export a portable `.npprj`.

Compare your project with the [completed example](../examples/guard-shift.json). The activation count records whether the hero has **ever** received Stance, including from `Прикрыть`. Losing the badge keeps that count. To model a different rule you can reset the count on a chosen event.

## Shared rules and data

- **Общие правила** groups functions, enums, structures and priorities. Project functions see only the arguments you define. Give a discount function both the price and the discount. A list of choices can restrict an order to two states.
- **Структура** groups several fields. An address can contain a city and an optional room. Read the city using a dotted path. Write the entire address. In an optional member, **Не задано** omits the key, **Пусто** supplies `null` and **Значение** can include zero.
- Lists preserve duplicates and order. Sets reject duplicates. A dictionary maps a unique text key to a value. Entity references use dedicated pickers.
- Named priorities can be used in a type's turn order, a trigger, a status or a modifier. Lower values run earlier within their own ordering. Inspect the references before deleting a priority. Test mode initiative in Runner.
- Status definitions include duration, stacking, reapplication, modifiers and commands on application, tick and expiry. A child type can override a status and return to the inherited definition.

In the [delivery fixture](../packages/maker/checks/structured-fixture.mjs), a workshop has its own address. Supply a different city for a trial shipment. Closing the trial leaves the workshop's original address intact. Use the same approach for coordinates, recipes or orders.

![Two addresses side by side](screens/authoring-delivery.png)

## Boundaries

A trial builds a fresh NP Script world from the draft. It shows costs, net changes, statuses, rolls and log messages, with up to 64 entries per group and counts of further entries. Use **Повторяемые броски** to reproduce a roll with the same input and seed. Turn order, player permissions, fog, zones and scene events only apply in Runner. A character who gains energy on turn start can fail the cost check in a single trial.

Visual editing preserves unmodified commands and unsupported nodes in their original representation. [Try a group action](GROUP-ACTIONS.en.md) to use the visual forms for `let` and `for_each`. Source mode is available for other blocks without a form. Within a list of steps **Alt+↑/↓** reorders, **Ctrl+Z/Y** undoes or redoes and **Esc** cancels the current dialog. The outer form commits the project change.

The structured value editor opens up to 64 fields and rows in total, with nesting up to four levels deep. Use source mode for larger data and nested collections, or the numeric map brush for terrain. Field suggestions follow up to two single references and list up to 1,024 choices. Guard optional references before reading through them.

The lesson uses ordinary relations, granted actions and statuses. The same mechanism can represent a licence, a role or equipment without changes to the engine.
