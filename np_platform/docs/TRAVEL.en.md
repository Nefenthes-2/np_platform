# Moving together in NP Runner

[Русский](TRAVEL.md) · [Player guide](../README.md) · [Campaign source](../examples/travel-five.json)

## Try Five Travellers

1. Choose **Пять путников → За игрока**. In practice one player controls all five characters. At a network table the host can divide them among five guests or give a guest several characters.
2. Select Ira (Ира) on the map or in the party panel. Press **Down** twice. Ira moves to (2, 3), then joins Lev on (2, 4). Two steps are recorded. Energy returns to 1000 after each step. The **2** on the token indicates a group.
3. Click the group, choose Lev (Лев) and press **Right**. He moves to (3, 4). Free movement needs no End Turn command. Inspecting another player's token gives you no control over it.
4. Drag Lev to (6, 4). Check the cost, cancel with **Esc**, then repeat and click **Пройти маршрут**. His counter reads four steps and his energy is 1000. Drag the background to pan. Use the middle button or hold Space to pan from a token.
5. Press **J** and expand the row labelled **Путь**. The count describes requests, so a route across several cells counts once. Each player sees only authorized details. The save retains the complete journal.
6. Start a fresh session. As Ira hold **Right** through (33, 2). Movement stops at the start of combat with 31 steps and 1000 energy. A combat step costs one energy, recovered on the next turn. Press **T** to end Ira's turn. A held key cannot skip multiple turns. **K** opens bindings. Look for **Завершить ход**, select a replacement and press **Применить**. Existing custom bindings and explicit unbinding are preserved.

In Bridge in the Fog, the practice player controls both Ira and Lev. A zone on the bridge starts combat. Lighthouse starts in turn order. Ownership of multiple characters does not override initiative.

During a turn, use an arrow key or drag the active token to preview a move. Review the price, then press **Enter** to confirm or **Esc** to cancel. A held key cannot spend a turn automatically.

## From a shared tile to combat

1. Start a fresh practice session. Drag Ira onto Lev. Check **Вместе** and the two energy cost, then click **Пройти маршрут**. Alternatively, press **W** and choose the tile.
2. Select Nina (Нина) in the party strip and press **Up** twice. Click the group to inspect the three visible characters. Only the assigned player can control a character during normal play.
3. Select **Путешествие → Бой** and confirm. Lev holds (2, 4). Ira takes (2, 3) and Nina takes (3, 4). Both retain 1000 energy. The host resolves formation before initiative and the first turn.

The first arrival stays. The next eight use adjacent legal tiles. Further arrivals take the nearest reachable free positions. Where walls leave too little room for the first ring, the arrow key can take a verified straight route past the group. Every step costs its usual price. A hidden obstruction or a rule refusal cancels the move.

## Arrange the table

The four tabs on the right show one full-height panel at a time. Use the arrow next to the close button in **Чат** or **Журнал** to detach the panel. Use it again to dock it. A draft or pending selection survives a tab switch.

Right-click a visible piece or press **Shift+F10** on a focused cell. Choose a piece first if several share a tile. Confirm below the board after checking the price and targets. Actions requiring more parameters remain available in **Действия**. A GM can use **Shift** and right-click to place a mark on a piece.

Open **Чат** with **Ctrl+Enter** and **Журнал** from the toolbar. Drag either title bar and resize from the bottom right corner. Double-click the title bar to reset it. With the title focused, arrow keys move the window and **Shift + arrows** resize it. The short and full logs remember their positions separately. **J** toggles the detailed journal. Choose **Путь** to expand a run of movement commands.

In **Заслон**, end Ira's turn, then hover over Lev's **Таран**. Right-click or use the information button to keep the description open. Dragging its title also pins it. Close it with **Esc** or the close button.

## Author controls

In NP Maker choose **Кампания → Режимы → Путешествие → Состав**. Under **Участники и действия**, enable **Фигуры преграждают путь**, apply and export a copy. Move Lev to (4, 4) then move Ira from (2, 2) to (6, 6). Crossing a visible ally costs four energy by default. With blocking enabled the detour costs five. With blocking off you can also stop on a visible participant if the group has space to deploy. Other map objects cannot share the destination. A rule in the movement action itself may forbid passage even when blocking is off.

Travel and Fight are optional presets. Custom modes with `flow: "free"` use the same controls. For example, add this entry inside `campaign.scene.modes` of a copy of Five Travellers, alongside existing modes.

```json
{
  "Watch": { "label": "Watch", "flow": "free", "movement": ["Walk"], "blockPieces": true }
}
```

Omit `blockPieces` for ordinary free movement. Turn-based modes enforce collision rules and reject the field. Only actions marked as movement are eligible. A spell aimed at a cell is a separate command.

## What the host verifies

The host serializes requests. When two players start from one revision, it can still accept an independent movement after the first command succeeds. It retains up to 16 previous states of consecutive free moves. A mode or board change, pause, assignment, other command or restore ends the window.

The host verifies control, source of the action and original position. It compares the actual path, costs and outcomes on the original and current branches before publishing once. When two travellers choose the same empty tile, the second request receives `OCCUPIED`. A changed intent or expired history requires a new decision. Fight, attacks and other actions keep strict revision checks. Players receive no hidden obstacle details.

The client may animate a checked move before confirmation on visible terrain. Only the server determines the final position, resource cost, effects and fog. A refusal restores the confirmed position. A duplicate request in the same session cannot charge twice. The original intent revision stays on the wire. The v1 journal records the actual execution base. Loading a save starts a new session.

For a 0.6.0 save, open the matching project under `campaigns/legacy/0.6.0/` (Windows) or `legacy/0.6.0/` (Web) first. The original Five Travelers keeps its energy costs. See [the compatibility notes](FRONTIER.md#saves).

For saves made with the previous Bridge, Northern Road or signal flare sample, select **Своя кампания** and open the matching `crossing.npprj`, `expedition.npprj` or `expedition-signal.npprj` before loading your `.npsave`. Find the original 0.4.0-authoring.2 projects in `campaigns/legacy` on Windows and `legacy` in the Web folder. User-authored rules remain unchanged.

Use the same project to reopen saves from 0.5.0. Group order survives saving and loading. Use clients with shared tile support for new sessions.

When a visible destination can be reached within sight, the planner prefers a visible route to one through previously explored terrain. The GM may see a shorter path that a player cannot currently verify. Search is bounded and does not guarantee the cheapest route under arbitrary rules.

## Repeat the checks

Run from `np_platform` with Node.js 20+. Use Docker Engine or Docker Desktop with Linux containers and linux/amd64 support. Each run creates a private internal network and six containers. No host folders or ports are exposed. A first run may download the pinned Node images. Supply a fresh path for each report.

```sh
node --test test/travel-five.test.js test/stack-save.test.js test/travel-library.test.js packages/runner/test/concurrent-travel.test.js
node tools/windows-check.mjs
node tools/travel/browser.mjs --practice --grouping
node tools/travel/docker.mjs --host=20 --out=travel.json
node tools/travel/docker.mjs --host=22 --blocked --large --out=detour.json
node tools/travel/docker.mjs --host=24 --large --out=large.json
```

The transport is the normal Runner TLS connection. Stdio coordinates test instructions and measurements. There are 54 synchronized waves, then 48 independent moves per player. Additional phases check collisions, crossing, a five-person group and its combat formation when unblocked, turn order, duplicates, save and restore. Deliberate refusals are reported separately. `dispatchMs` measures the client's request to confirmation. `checkToReplyMs` includes an intentional wait. `--large` expands the grid to 128 × 96 while retaining the same routes. `--blocked` enables detours. `--baseline=path/to/old/np_platform` uses the older runtime with adjacent `npscript_core_engine` and checks for four stale results out of five.

For browser checks install Playwright with Chromium or set `PLAYWRIGHT_PATH` and `BROWSER_PATH`. Run `npm run travel:check` for concurrent keyboard movement, prediction, rejection, selection and combat. Run `node packages/maker/checks/browser.mjs --travel` to verify the block setting through an actual project export. Local tests cannot establish latency on your VPN.

For six tabs in one profile, run `node tools/travel/browser.mjs --lobby`. The GM invites five players on the same computer, assigns a character to each, and watches eight simultaneous waves. The test verifies every acknowledgement and the final position and revision after each wave on all six pages. Rendering can combine intermediate updates.

Each tab waits for updates on one HTTP connection. When six tabs share a connection pool the server shortens the extra wait, leaving room for player commands. `Waves` measures keypress to update across the six tabs. `to request` is the wait before a request goes out. `to response` measures request start to response start. These are separate from Docker timings.
