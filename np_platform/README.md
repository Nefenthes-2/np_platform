# NP · tabletop games with your own rules

[Build and try an action in NP Maker](docs/VISUAL-RULES.en.md) · [Target a group](docs/GROUP-ACTIONS.en.md) · [Change a running campaign](docs/EDITIONS.en.md)

[Русский](README.ru.md) · [Design principles, in Russian](docs/PRINCIPLES.md) · [Authoring guide](docs/AUTHORING.md) · [Verification](docs/TESTING.md)

**NP Platform 0.9.7 for Windows x64** starts in **NP Platform.exe**. The menu opens Maker, Runner, your settings and the [illustrated guides](docs/GUIDES.md). Standalone Maker and Runner are also available. Runner Web runs in a browser.

**[Table shortcuts in 0.9.7](docs/TABLE-SHORTCUTS.md)** (Russian). **Alt+click** signals a cell, **Ctrl+K** finds visible objects, actions and private notes, and **F8** toggles the map view. The **i** panel explains connection and control, lets players mark themselves away or enable turn reminders, and lets the GM pause the table. Star an action to pin it for the current character.

Use **F2** to rename a character, number a group of copies and enter `+5` or `*2` in editable fields in Maker and the GM workshop. A GM can adjust the next check once when the author enables it in the rules.

**Map edges.** When a grid covers only part of its image, Maker and the GM view in Runner show the rest dimmed. Players and spectators see only the play area. The border has no cells or actions.

**Grid alignment.** In Maker, open Grid → [Align grid](packages/maker/CALIBRATION.md). Mark two intersections five cells apart along both axes. Inspect the far edge, pieces and zones before applying. [Map layers](packages/maker/CAMERA.md) lets you adjust the grid opacity and hide coordinate labels independently.

To [copy part of a board](packages/maker/FRAGMENTS.md), Shift-drag a box from empty space in the selection tool, choose layers and press Ctrl+C, then Ctrl+V. Press Enter to confirm the location. You can copy a hero’s inventory and current field values independently. The [offline guide](docs/GUIDES.md#новые-уроки-0961) includes a printable sample map.

**Selection and controls.** Select a piece and then an empty cell in Maker. The [inspector](packages/maker/INSPECTOR.md) follows the selection immediately. Ctrl-click to edit a common field across pieces. [Pan with the mouse wheel held down](packages/maker/CAMERA.md) even with a brush active. In Runner, use Players to check a guest’s view. Enable repeated placement in the creation panel and press Esc to finish. The [new illustrated lessons](docs/GUIDES.md#новые-уроки-0960) are available offline.

Search for **0.9.51** in the campaign library to play [Одна находка на двоих](docs/LOOT.md), [Сад солёного ветра](docs/FARHEX.md) or [Соляной дозор](docs/WATCH5.md). Their illustrated lessons start at `#lt51-open`, `#fh51-start` and `#w551-open` in the offline guide.

In Maker and Runner, hold the mouse wheel to pan. In Maker, right-click a cell to place a piece, or drag a template from the catalogue. Double-click a piece to edit its fields. Detach and resize the panels around your map. In Runner, select movement and double-click a destination to take the checked route. The speaker opens a small volume control by the button.

Paint [overlapping zones](packages/engine/ZONES.md) with separate appearance and behaviour. Use the [portal graph](packages/maker/PORTAL-GRAPH.md) to link two boards, change direction or set a condition. At the entrance, players can vote on a destination. The GM chooses whether to move the party. Right-click either entrance to close the route by hiding it.

Right-click a free cell as GM to add a token from your ruleset, create an empty one or place a note. You can also [drop a character file](docs/IMPORT-FILES.md) on the map, then assign control in **Players**. The [tool palette](packages/runner/WORLD-PALETTE.md) lets you paint walls, reveal cells and pin favorite templates. Open the music button to [set tracks for all modes](packages/runner/SOUND.md). Each player controls their own volume.

In Maker, drag a piece with the left mouse button. In Runner, hover over a piece to see its description and the stats you can read. The GM can [change access](docs/CARD-ACCESS.md) under **Workshop → Objects → Card and access**. **Esc** clears a selection first, then exits fullscreen.

**Start an improvised game.** Choose **Runner → New game → Local game → Blank campaign**. Choose a ruleset or leave the table empty. In the [Workshop](docs/WORKSHOP.md), turn `empty_0` into a fighter, create a reusable template and preview a change to the damage formula. To continue on another machine, take both the starting `.npprj` and the matching `.npsave`.

**Move between tools.** Click **Maker** or **Runner** at the top left to return to the menu with your table and draft still open. Switch the recent list between games and projects. Use the language button at the bottom right and **Classic view** at the top right. **F11** toggles fullscreen. In a game, open the [Sketchbook](packages/runner/PAPER.md) for a shared, personal or group drawing. Drawings last for the current room.

**Try expansion packs.** Open `packs/lighthouse-packs.npprj` in a packaged app. In [the lighthouse exercise](docs/PACK-EXAMPLES.md), two packs set the cost of the same action. Increase the lens priority from 10 to 20 to change the cost from 2 to 1 without replaying previous turns. See **Пакеты и обмен** in `guides/index.html` for screenshots.

- [Maker](packages/maker/PACKS.md) lets authors choose pack order and priority. The header field `conflict_policy` defaults to `fluid`, which keeps independent edits. Choose `atomic` to skip the entire pack if another pack wins a conflict. Only different values tied for the effective top priority trigger a warning. A [full report](docs/samples/lighthouse-conflicts.txt) records the source of each change.
- [Runner](packages/runner/RUNNER-PACKS.md) lets the GM try a priority change and [reuse selected edits](docs/SESSION-CHANGES.md) in another campaign. The room owner approves a guest GM’s proposal, grants [copies](packages/runner/COPIES.md) separately and can [transfer the host](docs/HOST-TRANSFER.md) to a willing participant. Rejoin using the new invitation.
- [Project files](packages/project/ARCHIVES.md) store media separately from source text, with one binary per unique image. Use **Export** for a self-contained archive. Convert older projects on a copy and retain the original with its saves. Install the same Runner version on both ends for [binary media](packages/runner/PICTURES.md).

[Pack format and examples](docs/PACKS.md) · [Requirements](docs/PACKS-SPEC.md) · [43 acceptance cases](docs/PACKS-CHECK.md)

**[Playtest a draft](packages/maker/PREVIEW.md)** · In Maker press **F5** for an offline copy and **Esc** to return. Export a `.npprj` with **Ctrl+E**. Open it in Runner with **Your campaign**.

**[GM tools](packages/runner/WORLD-PALETTE.md)** · Open the bridge example as GM. Use the left palette to change terrain and movement cost, stamp copies or edit groups on and off the board. A cost of zero blocks a tile. See [saving world edits](docs/WORLD-SAVE.md).

**[GM handoff](packages/runner/LEADERSHIP.md)** · Pick a trusted participant in the room. The new GM can see secrets. The owner retains file and hosting controls.

**[Personal settings](packages/runner/PREFERENCES.md)** · The gear opens token shape, theme, brightness, audio and language preferences. The `languages` folder has JSON translation samples.

**[Detour templates](docs/TEMPLATES.md)** · Choose **Своя кампания** and open `templates/two-detours.npprj`, then **Ведущий → Вне плана → Шаблоны стола**. Try the orbital archive or the courtyard market. Hosts can adjust layouts, backgrounds, spawn weights and a 5 × 5 placement brush during play. Authors can prepare templates in Maker under **Кампания → Вылазки**. An exported `.npgen` includes the GM notes and images.

**[Maps and detours](docs/FRONTIER.md)** · Choose **Ворота прилива → За игрока** to cross a square bridge and fight on a 4096 × 2365 hex courtyard. To improvise, choose **За ведущего → Ведущий → Вне плана**. Travel stamina is controlled by [campaign rules](docs/DEMO-TRAVEL.md).

**[Tabletop](docs/TABLETOP.md)** · In Two Patrols, hand over to a teammate or end the team's turn. Portraits start on the left and quick actions below the map. Drag a grip or select **Окна** to rearrange panels. Use the pencil for freehand arrows and lines in your player color. **Aa** changes cell labels for your profile. Authors can add a short label to a terrain in Maker.

[Try the opposing turn](docs/OUTPOST.md) · In **Заслон → За игрока**, end Ira’s turn, then Lev’s. The opposing team takes four seconds to respond. Review the result on the board or in the **Журнал** tab. Right-click a piece to check actions and confirm below the map.

[Five players on one board](docs/TRAVEL.en.md) · Floating chat and journal, action descriptions, shared tiles, combat formation and Docker checks.

**[NP Runner for a local browser](docs/WEB.md)** lets the GM and players use separate tabs on one computer. With Node.js 20+, open [NP-Runner-Web.cmd](NP-Runner-Web.cmd) on Windows or run `npm run web` and follow the single-use owner link. Use **Сервер** for autosaves, background mode and shutdown. Choose **Восстановить последнюю партию** in the same installation to recover a game after a crash. Invite players through the room. NP Maker stays in the desktop app. Run `npm run web:pack` to build a standalone folder for Node.

[Player acceptance and open issues (RU)](docs/PLAYER-AUDIT.md) · [Editing modes (RU)](packages/maker/MODES.md) · [Runtime contract (RU)](packages/engine/MODES.md)

[Library](docs/screens/expedition-library.png) · [Map editor](docs/screens/expedition-maker.png) · [Formula editor](docs/screens/maker-formula.png) · [Barfight](docs/screens/barfight.png)

![The Northern Road from the player seat](docs/screens/expedition-start.png)

## Explore a large board

Choose **Северный тракт → За игрока** in the library. You start at an outpost in a 128 × 96 valley. Open **Застава** and talk to the keeper with **Поговорить**. Accept the job and buy a pass for a peaceful crossing. Skip the pass to fight at the bridge.

Drag the background to pan, zoom at the cursor with the wheel, press **Home** to find your character and **M** for the overview. **Arrow keys** move the selected character in free play. In combat review the target and cost, then press **Enter** to confirm or **Esc** to cancel. **T** ends a turn. **K** configures the current profile. A host can place a figure with **P** or pause the table to act out of turn. Players can control only assigned characters.

[Demo routes](docs/EXPEDITION.md) · [Authoring decisions](docs/EXPEDITION-DESIGN.md) · [Fog](packages/engine/VISIBILITY.md) · [Linked boards](packages/engine/BOARDS.md)

## Try the player seat

Select **“Мост в тумане” → “За игрока”**. A private local host assigns both travelers to your player. Practice is temporary. For saves or a multiplayer session, use “За ведущего” (host).

1. Click the mode name above the board. Choose “Привал” (Camp), charge Ira’s sling and return to “Путешествие” (Travel).
2. Drag Ira to (4, 2) or click that tile, then confirm the route. The bridge starts “Бой” (Fight).
3. Select “Бросок камня” and target the goblin twice. If you skipped camp, end Ira’s turn, move Lev to (3, 3) and throw the third stone.
4. Once the shield breaks, return to Travel. Take Ira to (8, 2), choose “Зажечь фонарь” and target the lantern.

For actions that accept a set of visible characters, select several names in the side panel. With a single set and no other map target you can also use the board or the portraits. Select again to remove a character. The host checks the group. [See the player view](docs/screens/guest-group.png).

**Home** focuses your character, **Esc** cancels targeting, **D** opens dice and **Ctrl+Enter** opens chat. Everyone sees the result of `/roll 2d6+3`. Social rolls leave the turn and the campaign's random sequence intact. A host on this version can whisper via `/w "Player name" text`. Keep the space after `/w`. This version rejects a missing space. Older hosts could broadcast the command as text.

## Host a game

For a live change, try **Северный тракт → За ведущего → Ведущий → Правила партии → Пример с ракетницей**. Compare the versions and save the current project and progress before confirming. Launch a flare from Ira's backpack. Use **Ведущий → Параметры партии** to set the next flare's duration. Remove the active light from the full character sheet. See the [walkthrough and recovery guide](docs/EDITIONS.en.md).

Extract the entire Windows package. In Platform choose **Runner → New game → Local game**. In the standalone version run **NP Runner.exe**. Keep the libraries and `resources` folder beside the executable. The portable package includes its runtime.

1. Select “Маяк перед туманом” (Lighthouse) and click “За ведущего” (Host). Ira carries a key and has four energy points.
2. Select “Шаг” (Step), click (1, 1), review the cost and confirm the step. The wet tile costs two points. Step again to (2, 1), hand the key to Lev and end Ira's turn.
3. As Lev, use “Настроить” (Tune) on the panel twice. Save after the first use. When you resume, Lev should still have two points, enough to finish the job. The second use lights the beacon.
4. **F1** opens help in either workspace. **Esc** cancels an action. Hover over a portrait for a quick character summary.

| Example | What it exercises |
|---|---|
| [Одна находка на двоих](docs/LOOT.md) | Pick up, hand over or drop two lenses, then guide a ferry home |
| [Сад солёного ветра](docs/FARHEX.md) | Cross a fogged 128 × 96 hex map, take an optional detour and plant a garden |
| [Соляной дозор](docs/WATCH5.md) | Choose two level 1 heroes, make a skill check, fight in melee and rest under 2014 fifth-edition rules |
| [Пять путников](examples/travel-five.json) | Share a travel cell and split up at the start of combat |
| [Два дозора](examples/relay.json) | Race for flags across two teams |
| [The Tidegate](docs/FRONTIER.md) | Switch boards and geometry at the start of battle, then return to the bridge |
| [Northern Road](docs/EXPEDITION.md) | Fog, exploration, gear, trade, a branching quest and separate player controls |
| [Arena](docs/ARENA.md) | Fight a rules-driven opponent, inspect a hit or switch to two players |
| [The Post Yard](docs/PARCEL.md) | Build a courier, switch maps, unlock a safe and return |
| [Holding the Post](docs/OUTPOST.md) | Pick several targets, defend, call for help and retreat |
| [Bridge in the Fog](examples/crossing.json) | Switch modes, follow a route, enter combat and resume exploration on the same board |
| [Lighthouse](examples/lighthouse.json) | An item grants actions to its owner. Save and resume in the middle of a turn |
| [Barfight](packages/project/BARFIGHT.md) | Diagonal movement, attacks, critical hits and reproducible rolls after loading |
| [Shared workshop](examples/workshop.npscript) | A change of ownership in a free-form scene with no board or turn order |

The Windows folder `campaigns` contains the fourteen library projects and three additional `.npprj` files. Use the matching project in `campaigns/legacy/0.6.0` with old 0.6.0 saves. Use `campaigns/legacy` for Northern Road, its signal flare update, and the bridge from 0.4.0-authoring.2. [Changing the Guard](docs/VISUAL-RULES.en.md) is the worked example for the visual editor. [Guard badge](docs/MODULES.md) demonstrates a transferable class. [Signal flare](docs/EDITIONS.en.md) is a compatible update for Northern Road. A standalone `.npscript` file imports as rules with a free-form scene. Use the complete campaign for the configured board, portraits and turn order.

## Create and share

Select **Maker** in the main menu or open **NP Maker.exe**. Choose “Открыть копию” to work on a copy or “Создать проект” for a blank project. There are tabs for rules, entities, maps and campaign assembly. Use “Проба” to start a separate local playtest. Its moves leave the initial layout intact.

| File | Operation | Use |
|---|---|---|
| `project.json` + `assets/` | Save in Maker | Source draft in a chosen folder, including incomplete formulas |
| `.npprj` | Export in Maker | A checked, portable starting project with its assets |
| `.nppack` | Export a pack from Maker or selected GM edits from Runner | Reusable changes and assets for a compatible project |
| `.npsave` | Save in Runner | Current turn, world, GM edits, pack choices and random generator state |
| `.npent` | Export a template in Maker | Copy a character, relink references and place it in a compatible project |
| `.npaudio` | GM music controls | Tracks and voices for a campaign. The GM loads one set for the room |
| `.bak` | Created on replacement | The previous version. Select the corresponding file type when opening |

To resume, open the **same campaign build** and select “Загрузить” (Load) in Runner. Keep the original export with the save. Changing rules, scenes, assets or meaningful key order can change the build identifier. The source project and host save contain private data.

Players can send a private message to the host with `/gm text`. Everyone should use the same build.

## Host and join

Open “Комната” (Room) in Runner, choose the specific IP address of the host's LAN or VPN interface, set a password and confirm. The default TCP port is 47821. Players choose “Войти в комнату” (Join room) in the library and enter their name, the host IP, port and password. The host assigns characters. Players do not need a copy of the campaign.

Use 127.0.0.1 for two instances on the same machine. After an interruption, keep both applications running and reconnect to the same room. Restarting the host requires opening a new room and confirming assignments again. The application does not configure a VPN or change firewall settings.

## Run from source

Place `np_platform` next to the matching `npscript_core_engine` working tree. The historical public tag 0.1.0 predates the editor API. Use Node.js 20 or newer. The lockfile pins Electron 41.7.1.

```powershell
Set-Location np_platform
npm ci
npm test
npm run smoke
npm start
```

Run `npm --prefix ../npscript_core_engine test` for the separate language suite. The desktop smoke check uses hidden windows, temporary profiles, a fresh process for loading progress, and a player on 127.0.0.1. The console prints the output folders.

Start either component directly with `npm run maker` or `npm run runner`. Run `npm run pack` on Windows x64 to create three application folders under `dist`. To package one app use `npm run pack:platform`, `npm run pack:maker` or `npm run pack:runner`. [Prepare `out/guides`](docs/GUIDES.md) before packaging to include the optional historical collection. Use `npm run studio:check` for browser checks of brush gestures, delegation, private artwork and settings.

Use `npm run runner:check` to check the guest UI in Electron. The web suites `npm run web:check`, `npm run player:check`, `npm run expedition:check` and `npm run edition:check` require [Playwright](docs/WEB.md).

Use `npm run bench` for a local comparison of recompilation, branching from existing rules, producing the host view and committing a command.

### Local distributions

On Windows x64, run `npm run dist` for Platform, Maker, Runner, Runner Web, five ZIPs and SHA-256 checksums. A successful build keeps the last **three complete sets** in `dist`, in completion order across versions. A failed build leaves the previous sets in place. `npm run dist:plan` previews cleanup. The builder skips unregistered or modified files. [Storage and separate builds](docs/TESTING.md#dist).

For separate packaging, run [`.\tools\archive.ps1`](tools/archive.ps1) in PowerShell to create separate Windows ZIPs, a ZIP containing both source trees, and SHA-256 checksums. For a subsequent build pass its exact folder names with `-PlatformBuild`, `-MakerBuild` and `-Build` (Runner). Add `-WebBuild NP-Runner-Web-0.9.7` to include the web distribution from `npm run web:pack`. The script checks every ZIP entry before recording the set.

## Components

- [NP Script](../npscript_core_engine/README.md) supplies the language, compiler and reactive runtime. See [operators](../npscript_core_engine/docs/operators.md), [functions](../npscript_core_engine/docs/functions.md), [effects](../npscript_core_engine/docs/effects.md) and [editor integration](../npscript_core_engine/docs/editor.md).
- [NP Project](packages/project/README.en.md) assembles layers, checks data and stores projects and saves.
- [NP Engine](packages/engine/README.md) owns the authoritative session, commands, turns and player-specific views.
- [NP Maker](packages/maker/README.md) provides the four authoring workflows and edit history.
- [NP Runner](packages/runner/README.md) handles the table, lobby and transport.
- [Interfaces and code sample](docs/INTERFACES.md) · [Artwork and prompts](examples/art/README.md).

This version was tested on one computer with separate clients in Docker. Clean-machine installation and two-computer LAN and VPN acceptance remain open. No public license for the project code or artwork has been selected. Electron and Chromium notices are included in the distribution. P2P and the Nuclear Possad game are outside this release.
