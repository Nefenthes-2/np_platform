# NP Platform

[Русский](README.ru.md) · [Player guide](np_platform/README.md) · [Authoring](np_platform/docs/AUTHORING.md) · [Testing](np_platform/docs/TESTING.md)

## Design philosophy

We call our approach **dirty rule agnosticism**. NP grew out of tabletop RPGs. Our goal is for authors to build and play many kinds of tabletop games with Maker and NP Script, without changing the platform’s JavaScript for each game.

Chess is a useful test. A piece can have a character sheet, and the table can still have a GM. What matters is that players can take turns, castle and capture en passant, and that the rules distinguish checkmate from stalemate. We care about how faithfully the game plays. A custom interface for every game is optional.

## Getting started

**NP Platform 0.9.7** opens with a main menu. Start **Maker** to write a campaign, or choose **Runner → New game** to play locally, host a room or join a group. The **Maker** or **Runner** button at the top left takes you back without closing your draft or game. **F11** switches fullscreen on and off. Standalone Maker, Runner and Runner Web are still available.

**[Table shortcuts in 0.9.7](np_platform/docs/TABLE-SHORTCUTS.md)** (Russian). **Alt+click** signals a cell, **Ctrl+K** finds visible objects, actions and private notes, and **F8** toggles the map view. The **i** panel explains connection and control, lets players mark themselves away or enable turn reminders, and lets the GM pause the table. Star an action to pin it for the current character.

Use **F2** to rename a character, number a group of copies and enter `+5` or `*2` in editable fields in Maker and the GM workshop. A GM can adjust the next check once when the author enables it in the rules.

**Map edges.** When a grid covers only part of its image, Maker and the GM view in Runner show the rest dimmed. Players and spectators see only the play area. The border has no cells or actions.

**Grid alignment.** In Maker, open Grid → [Align grid](np_platform/packages/maker/CALIBRATION.md). Mark two intersections five cells apart along both axes. Inspect the far edge, pieces and zones before applying. [Map layers](np_platform/packages/maker/CAMERA.md) lets you adjust the grid opacity and hide coordinate labels independently.

To [copy part of a board](np_platform/packages/maker/FRAGMENTS.md), Shift-drag a box from empty space in the selection tool, choose layers and press Ctrl+C, then Ctrl+V. Press Enter to confirm the location. You can copy a hero’s inventory and current field values independently. The [offline guide](np_platform/docs/GUIDES.md#новые-уроки-0961) includes a printable sample map.

**Selection and controls.** Select a piece and then an empty cell in Maker. The [inspector](np_platform/packages/maker/INSPECTOR.md) follows the selection immediately. Ctrl-click to edit a common field across pieces. [Pan with the mouse wheel held down](np_platform/packages/maker/CAMERA.md) even with a brush active. In Runner, use Players to check a guest’s view. Enable repeated placement in the creation panel and press Esc to finish. The [new illustrated lessons](np_platform/docs/GUIDES.md#новые-уроки-0960) are available offline.

Search for **0.9.51** in the campaign library to play [Одна находка на двоих](np_platform/docs/LOOT.md), [Сад солёного ветра](np_platform/docs/FARHEX.md) or [Соляной дозор](np_platform/docs/WATCH5.md). Their illustrated lessons start at `#lt51-open`, `#fh51-start` and `#w551-open` in the offline guide.

In Maker and Runner, hold the mouse wheel to pan. In Maker, right-click a cell to place a piece, or drag a template from the catalogue. Double-click a piece to edit its fields. Detach and resize the panels around your map. In Runner, select movement and double-click a destination to take the checked route. The speaker opens a small volume control by the button.

Paint [overlapping zones](np_platform/packages/engine/ZONES.md) with separate appearance and behaviour. Use the [portal graph](np_platform/packages/maker/PORTAL-GRAPH.md) to link two boards, change direction or set a condition. At the entrance, players can vote on a destination. The GM chooses whether to move the party. Right-click either entrance to close the route by hiding it.

Right-click a free cell to place a token. Drop a character file on the map and assign it to a player in **Players**. The GM can [import materials](np_platform/docs/IMPORT-FILES.md), [customize the palette](np_platform/packages/runner/WORLD-PALETTE.md) and [choose music for each mode](np_platform/packages/runner/SOUND.md) before play.

In Maker, drag a piece with the left mouse button. In Runner, hover over a piece to see its description and the stats you can read. The GM can [change access](np_platform/docs/CARD-ACCESS.md) under **Workshop → Objects → Card and access**. **Esc** clears a selection first, then exits fullscreen.

- In the [GM workshop](np_platform/docs/WORKSHOP.md), start with a ruleset and an empty table. Turn an `empty_0` placeholder into a character, keep a custom template for this save, and preview a new damage formula. To continue elsewhere, take the base `.npprj` and its matching `.npsave`.
- Open the [Sketchbook](np_platform/packages/runner/PAPER.md) for a shared map, private notes or a drawing for selected seats. Drawings stay in the current room.
- Use [Guides](np_platform/docs/GUIDES.md) or `guides/index.html` in the packaged app for a searchable illustrated collection. The 0.9.7 walkthrough starts at `#np9-start`. See `#t95-open` for a blank table and `#t95-import` for character files.

- Press **F5** in Maker for a [disposable playtest](np_platform/packages/maker/PREVIEW.md). Export a `.npprj`, then open it in Runner with **Your campaign**.
- The GM can [paint terrain, place copies and edit groups](np_platform/packages/runner/WORLD-PALETTE.md). The room owner can [hand the GM role to a participant](np_platform/packages/runner/LEADERSHIP.md) while retaining file controls.
- [Personal settings](np_platform/packages/runner/PREFERENCES.md) cover token shape, theme, brightness, audio and interface language. The `languages` folder contains sample JSON dictionaries.
- [Try the lighthouse exercise](np_platform/docs/PACK-EXAMPLES.md) in the **Пакеты и обмен** section of Guides. Change one priority and compare the cost of the same action before and after the change. The demo and three packs ship in `packs/`.
- [Maker](np_platform/packages/maker/PACKS.md) exports self-contained `.npprj` and `.nppack` archives. Use [Runner](np_platform/packages/runner/RUNNER-PACKS.md) to reuse GM edits, grant individual copies or [transfer a live game](np_platform/docs/HOST-TRANSFER.md). [Acceptance scenarios](np_platform/docs/PACKS-CHECK.md) cover the project and both clients.

Earlier source versions are available separately.

[0.8.5 source](https://github.com/Nefenthes-2/np_platform/tree/v0.8.5) · [0.8.0 source](https://github.com/Nefenthes-2/np_platform/tree/v0.8.0) · [0.7.0 source](https://github.com/Nefenthes-2/np_platform/tree/v0.7.0) · [0.8.5 source ZIP](https://github.com/Nefenthes-2/np_platform/archive/refs/tags/v0.8.5.zip)

To play on Windows, install Node.js 20 or later, extract the entire source ZIP and open [`np_platform/NP-Runner-Web.cmd`](np_platform/NP-Runner-Web.cmd). The browser version needs no extra packages. [Start the editor](#edit-or-play-over-a-lan).

## Try 0.7.0

- **[Tidegate](np_platform/docs/FRONTIER.md)**. Choose **Ворота прилива → За игрока**. Cross a square grid and enter a hex battle on a 4K courtyard map. In the [Travel demos](np_platform/docs/DEMO-TRAVEL.md), stamina recovers after each step. Combat keeps its turn budget.
- **[Detour templates](np_platform/docs/TEMPLATES.md)**. Host a game and choose **Ведущий → Вне плана**. Pick a preset, change the background and paint where objects can appear. Explore the temporary location and return to the original game. For a sample with two templates, run `npm run web:pack` in `np_platform` and open `templates/two-detours.npprj` from the generated build using **Своя кампания**.
- **[Local server](np_platform/docs/WEB.md)**. Use **Сервер** to configure autosaves or keep the server running in the background. After a crash, reopen Runner from the same directory and choose **Восстановить последнюю партию** to restore both the campaign build and the saved game.

## At the table

Choose **Пять путников → За игрока**. Click a hero and use the arrow keys to walk. Click another hero to take control. Drag a token to review a route before confirming it.

[Five players on one board](np_platform/docs/TRAVEL.en.md) · Concurrent movement, dragging, keyboard controls and the Docker test.

**Group actions.** [Build Volley](np_platform/docs/GROUP-ACTIONS.en.md) for one or two targets. Check the order of hits and recalculated fields, then try the action at the table.

**For authors.** In the desktop app select **Учебный проект → Проверить действие** to try a temporary owner for a badge. Change its bonus, then build a transfer action using the [visual editor walkthrough](np_platform/docs/VISUAL-RULES.en.md). Compare your result with the [completed campaign](np_platform/examples/guard-shift.json).

![The outpost viewed from a player seat](np_platform/docs/screens/expedition-start.png)

## Play locally

Use Node.js 20 or later. From the repository root, run

```sh
cd np_platform
npm run web
```

Open the local address printed in the terminal. Start with **Северный тракт → За игрока** (Northern Road, player practice). Explore a 128 × 96 map with two assigned scouts. Drag the map, use the arrows to walk, Home to focus your character and K for key bindings. Follow the [demo route](np_platform/docs/EXPEDITION.md). Practice ends when you leave. Start a host session to save progress to disk.

## Edit or play over a LAN

From `np_platform`, run `npm ci` once. Use `npm start` for the main menu. Run `npm run maker` or `npm run runner` for the standalone apps. Runner for Windows supports a LAN or an existing VPN.

## Repository layout

| Component | Responsibility |
| --- | --- |
| [NP Script](npscript_core_engine/README.md) | Rules language, compiler and reactive state |
| [NP Engine](np_platform/packages/engine/README.md) | Authoritative commands, turns, movement and player views |
| [NP Project](np_platform/packages/project/README.en.md) | Authoring files, portable campaigns and saves |
| [NP Maker](np_platform/packages/maker/) | Desktop editors for rules, entities and maps |
| [NP Runner](np_platform/packages/runner/) | Game table, networking and player controls |

Keep both top-level directories together. The language runtime builds on the [standalone revision](https://github.com/Nefenthes-2/npscript_core_engine/commit/d3f694dc84e96ee05384d511dda7ecc772a31d36). This version adds isolated `createTrial()` runs, a [courier example](npscript_core_engine/docs/courier.md), dice checks and a large-map test.

As the host, try [changing the rules of a running game](np_platform/docs/EDITIONS.en.md). Add a flare gun, change the duration of the next flare, then restore the previous position. The [guard badge example](np_platform/docs/MODULES.md) shows how the rules can grant and withdraw a class by changing one relationship.

## Verify the checkout

From the repository root, run

```sh
cd npscript_core_engine
node --test
cd ../np_platform
npm test
```

[Design and limits](np_platform/docs/EXPEDITION-DESIGN.md) · [Test instructions](np_platform/docs/TESTING.md)

## Earlier versions

[0.6.0 source](https://github.com/Nefenthes-2/np_platform/tree/v0.6.0) · The binary packages below are for **0.5.0**.

[Windows x64 · Maker and Runner](https://github.com/Nefenthes-2/np_platform/releases/download/v0.5.0/NP-0.5.0-win-x64.zip) · [Web Runner · Node.js 20+](https://github.com/Nefenthes-2/np_platform/releases/download/v0.5.0/NP-Runner-Web-0.5.0.zip) · [Release notes and checksums](https://github.com/Nefenthes-2/np_platform/releases/tag/v0.5.0)
