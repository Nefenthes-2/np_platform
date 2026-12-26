# NP Platform

[Русский](README.ru.md) · [Player guide](np_platform/README.md) · [Authoring](np_platform/docs/AUTHORING.md) · [Testing](np_platform/docs/TESTING.md)

Build a tabletop campaign with your own rules, then play as a host or a guest. This is the **0.2.0-player.2 preview**. The interface is currently in Russian.

![A player previews a path on the bridge](np_platform/docs/screens/player-path.png)

## Play locally

Use Node.js 20 or later. From the repository root, run

```sh
cd np_platform
npm run web
```

Open the loopback address printed in the terminal. Choose **Мост в тумане → За игрока** to practice as a player. You can also host a game in one tab and join it from another tab on the same computer.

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

Keep both top-level directories together. This checkout includes the [standalone NP Script revision](https://github.com/Nefenthes-2/npscript_core_engine/commit/d3f694dc84e96ee05384d511dda7ecc772a31d36) used by the platform.

## Verify the checkout

From the repository root, run

```sh
cd npscript_core_engine
node --test
cd ../np_platform
npm test
```

See the [player audit](np_platform/docs/PLAYER-AUDIT.md) for what was exercised and the known limitations of this preview.
