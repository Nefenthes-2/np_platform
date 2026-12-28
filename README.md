# NP Platform

[Русский](README.ru.md) · [Player guide](np_platform/README.md) · [Authoring](np_platform/docs/AUTHORING.md) · [Testing](np_platform/docs/TESTING.md)

**[Local server · 0.7.0-preview.3](np_platform/docs/WEB.md)** · Open `NP-Runner-Web.cmd` on Windows. Use **Сервер** for background mode, autosaves and shutdown. **Восстановить последнюю партию** restores a snapshot together with the original build. The local Windows and Web packages include a guide with 210 screenshots and 481 arrows.

**[Detour templates · 0.7.0-preview.2](np_platform/docs/TEMPLATES.md)** · Choose **Своя кампания** and open `templates/two-detours.npprj`, then **Ведущий → Вне плана → Шаблоны стола**. Try the orbital archive or the courtyard market. Hosts can adjust layouts, backgrounds, spawn weights and a 5 × 5 placement brush during play. [Maps and grids](np_platform/docs/FRONTIER.md) · [Travel recovery](np_platform/docs/DEMO-TRAVEL.md).

The [0.6.0 source](https://github.com/Nefenthes-2/np_platform/tree/v0.6.0) is tagged. The binary downloads below are from release 0.5.0.

**NP Platform 0.5.0** lets you build a tabletop campaign with your own rules, then play as a host or a guest. The interface is currently in Russian.

[Windows x64 · Maker and Runner](https://github.com/Nefenthes-2/np_platform/releases/download/v0.5.0/NP-0.5.0-win-x64.zip) · [Web Runner · Node.js 20+](https://github.com/Nefenthes-2/np_platform/releases/download/v0.5.0/NP-Runner-Web-0.5.0.zip) · [Release notes and checksums](https://github.com/Nefenthes-2/np_platform/releases/tag/v0.5.0)

For a quick start, extract the full Windows archive, launch `NP.exe` and choose **Пять путников → За игрока**. Click a hero and use the arrow keys to walk. Click another hero to take control. Drag a token to review a route before confirming it.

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

From `np_platform`, run `npm ci` and `npm start` for the desktop application. Use NP Maker to edit a campaign and NP Runner to host or join a table. The desktop host supports a LAN or an existing VPN.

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
