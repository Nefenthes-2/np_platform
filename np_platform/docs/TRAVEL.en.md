# Moving together in NP Runner

[Русский](TRAVEL.md) · [Player guide](../README.md) · [Campaign source](../examples/travel-five.json)

## Try Five Travellers

1. Choose **Пять путников → За игрока**. In practice one player controls all five characters. At a network table the host can divide them among five guests or give a guest several characters.
2. Select Ira (Ира) on the map or in the bottom strip. Press **Down** twice. The first request moves her from (2, 2) to (2, 3). The second takes her through Lev at (2, 4) and on to (2, 5). Three cells cost three energy, leaving 997.
3. Click Lev (Лев) and press **Right**. He moves to (3, 4). Free movement needs no End Turn command. Inspecting another player's token gives you no control over it.
4. Drag Lev to (6, 4). Check the cost, cancel with **Esc**, then repeat and click **Пройти маршрут**. Lev has 996 energy left. Drag the background to pan. Use the middle button or hold Space to pan from a token.
5. Press **J** and expand the row labelled **Путь**. The count describes requests, so a route across several cells counts once. Each player sees only authorized details. The save retains the complete journal.
6. Start a fresh session. As Ira hold **Right** through (33, 2). Movement stops at the start of combat with 969 energy. Press **T** to end Ira's turn. A held key cannot skip multiple turns. **K** opens bindings. Look for **Завершить ход**, select a replacement and press **Применить**. Existing custom bindings and explicit unbinding are preserved.

In Bridge in the Fog, the practice player controls both Ira and Lev. A zone on the bridge starts combat. Lighthouse starts in turn order. Ownership of multiple characters does not override initiative.

During a turn, use an arrow key or drag the active token to preview a move. Review the price, then press **Enter** to confirm or **Esc** to cancel. A held key cannot spend a turn automatically.

## Author controls

In NP Maker choose **Кампания → Режимы → Путешествие → Состав**. Under **Участники и действия**, enable **Фигуры преграждают путь**, apply and export a copy. Move Lev to (4, 4) then move Ira from (2, 2) to (6, 6). Crossing a visible ally costs four energy by default. With blocking enabled the detour costs five. A destination must always be free. A rule in the movement action itself may forbid passage even when blocking is off.

Travel and Fight are optional presets. Custom modes with `flow: "free"` use the same controls. For example, add this entry inside `campaign.scene.modes` of a copy of Five Travellers, alongside existing modes.

```json
{
  "Watch": { "label": "Watch", "flow": "free", "movement": ["Walk"], "blockPieces": true }
}
```

Omit `blockPieces` for ordinary free movement. Turn-based modes enforce collision rules and reject the field. Only actions marked as movement are eligible. A spell aimed at a cell is a separate command.

## What the host verifies

The host serializes requests. When two players start from one revision, it can still accept an independent movement after the first command succeeds. It retains up to 16 previous states of consecutive free moves. A mode or board change, pause, assignment, other command or restore ends the window.

The host verifies control, source of the action and original position. It compares the actual path, costs and outcomes on the original and current branches before publishing once. A visible occupied destination produces `OCCUPIED`. A changed intent or expired history requires a new decision. Fight, attacks and other actions keep strict revision checks. Players receive no hidden obstacle details.

The client may animate a checked move before confirmation on visible terrain. Only the server determines the final position, resource cost, effects and fog. A refusal restores the confirmed position. A duplicate request in the same session cannot charge twice. The original intent revision stays on the wire. The v1 journal records the actual execution base. Loading a save starts a new session.

For saves made with the previous Bridge, Northern Road or signal flare sample, select **Своя кампания** and open the matching `crossing.npprj`, `expedition.npprj` or `expedition-signal.npprj` before loading your `.npsave`. Find the original 0.4.0-authoring.2 projects in `campaigns/legacy` on Windows and `legacy` in the Web folder. User-authored rules remain unchanged.

When a visible destination can be reached within sight, the planner prefers a visible route to one through previously explored terrain. The GM may see a shorter path that a player cannot currently verify. Search is bounded and does not guarantee the cheapest route under arbitrary rules.

## Repeat the checks

Run from `np_platform` with Node.js 20+. Use Docker Engine or Docker Desktop with Linux containers and linux/amd64 support. Each run creates a private internal network and six containers. No host folders or ports are exposed. A first run may download the pinned Node images. Supply a fresh path for each report.

```sh
node --test test/travel-five.test.js test/travel-library.test.js packages/runner/test/concurrent-travel.test.js
node tools/travel/docker.mjs --host=20 --out=travel.json
node tools/travel/docker.mjs --host=22 --blocked --large --out=detour.json
node tools/travel/docker.mjs --host=24 --large --out=large.json
```

The transport is the normal Runner TLS connection. Stdio coordinates test instructions and measurements. There are 54 synchronized waves, then 48 independent moves per player. Additional phases check collisions, crossing, turn order, duplicates, save and restore. Deliberate refusals are reported separately. `dispatchMs` measures the client's request to confirmation. `checkToReplyMs` includes an intentional wait. `--large` expands the grid to 128 × 96 while retaining the same routes. `--blocked` enables detours. `--baseline=path/to/old/np_platform` uses the older runtime with adjacent `npscript_core_engine` and checks for four stale results out of five.

For browser checks install Playwright with Chromium or set `PLAYWRIGHT_PATH` and `BROWSER_PATH`. Run `npm run travel:check` for concurrent keyboard movement, prediction, rejection, selection and combat. Run `node packages/maker/checks/browser.mjs --travel` to verify the block setting through an actual project export. Local tests cannot establish latency on your VPN.

For six tabs in one profile, run `node tools/travel/browser.mjs --lobby`. The GM invites five players on the same computer, assigns a character to each, and watches eight simultaneous waves. The test verifies every acknowledgement and the final position and revision after each wave on all six pages. Rendering can combine intermediate updates.

Each tab waits for updates on one HTTP connection. When six tabs share a connection pool the server shortens the extra wait, leaving room for player commands. `Waves` measures keypress to update across the six tabs. `to request` is the wait before a request goes out. `to response` measures request start to response start. These are separate from Docker timings.
