# NP Project · projects and saved sessions

[Русский](README.md) · **English**

NP Maker and NP Runner use this Node.js 20+ module for the same project files. A campaign starts from the author's data. A saved session resumes a specific edition of that campaign. The public [NP Script adapter](../../script.js) supplies rule validation. Storage has no third-party dependencies.

## Use from the platform root

```js
import {
  readProject, writeProject, exportProject, importProject, buildProject,
  writeSave, readSave,
} from './packages/project/index.js'
import { createSession } from './packages/engine/index.js'

const draft = await readProject('./examples/lighthouse.json')
await writeProject('./my-game', draft)
await exportProject('./my-game/edition.npprj', await readProject('./my-game'))

const game = buildProject(await importProject('./my-game/edition.npprj'))
const table = createSession(game)
await writeSave('./my-game/slot.npsave', game, table.save())
const state = await readSave('./my-game/slot.npsave', game)
const resumed = createSession(game, { state })
console.log(resumed.view('gm').turns)
```

## Public API

All exports are available from [index.js](index.js). File operations take a path string, return promises and reject on failure. Writes resolve without a return value.

| Call | Purpose |
|---|---|
| `fromScript(script)` | Convert an NP Script object to an independent project. By default all initial entities participate in a free scene without a map |
| `buildProject(source)` | Validate the combined project synchronously. Return an independent build for NP Engine |
| `readProject(path)` | Read a directory containing `project.json`, a JSON source file, `.npscript`, a legacy JSON rules file or a `.npprj` edition |
| `readJSON(text)` | Parse pasted text synchronously with the same duplicate-key and size checks as a file. Build the project separately to validate its rules |
| `decodeProject(bytes, label)` | Decode a project, package or script from bytes. The label defaults to `project.json` and is a format hint for diagnostics only. No path is opened |
| `encodeSave(build, state)` | Return the same `Buffer` that a file-based `.npsave` write would use |
| `decodeSave(bytes, build)` | Check the envelope, size, checksum and build identity, then return the state to restore in Engine |
| `writeProject(directory, source)` | Write `project.json` with all original layers. An unfinished formula or an unresolved reference can be saved as a draft |
| `exportProject(file, source)` | Validate and write a self-contained `.npprj`. Only project data and embedded assets are included |
| `importProject(file)` | Check a `.npprj` and return its source layers without writing any files. Call `writeProject` separately to install |
| `writeSave(file, build, state)` | Store the complete `session.save()` result after verifying its version and build ID |
| `readSave(file, build)` | Return a complete compatible snapshot. Let NP Engine verify session semantics before replacing the current game |

Errors have `code`, `path` and `message`. A `ProjectError` also has `detail`, optional `trace` and `position`, and a `toJSON()` method. A path such as `packs[0].entities.letter.relations.owner` identifies the source layer to edit.

## Rules, packs and campaign

```json
{
  "format": 1,
  "id": "mail",
  "name": "Harbour mail",
  "version": "1.0.0",
  "rules": {
    "types": {
      "Courier": {
        "fields": { "skill": 2, "capacity": { "calc": "self.skill + 2" } }
      }
    }
  },
  "campaign": {
    "entities": { "port:anna": { "type": "Courier" } },
    "scene": { "id": "pier", "mode": "free", "participants": ["port:anna"] }
  }
}
```

The author controls `version`. The project format, distribution envelope, save envelope and session snapshot each currently use version 1. Incompatible revisions require the corresponding reader and edition.

- `rules` contains standard NP Script declarations, including any initial entities. Only this layer defines mechanics.
- `packs` is an optional ordered array of content packs. Each has an `id` and `version`, plus optional `name` and `entities`.
- `campaign.entities` supplies final instances and overrides. A later entity replaces the complete earlier definition. Any omitted fields take their defaults from the rules. References resolve against the final collection. Duplicate keys inside a file object and repeated pack IDs are rejected.
- Stable IDs may include non-Latin characters and colons. They are never used as disk paths. `build.script.entities` holds the effective entities. `build.origins[id]` identifies the winning layer. Each `build.overrides` entry records `{id, from, to}`.
- `campaign.scene` provides an `id`, an initial `mode`, and the full roster of `participants`. Optional defaults are `hidden: []`, `turnStart: null` and `map: null`. A map names the `x` and `y` coordinate fields, lists placed `pieces` and provides `terrain` as a rectangular cost matrix or a reference `{id, field}`. Zero marks blocked cells. No two pieces may start on the same cell.
- `campaign.ui.entities[id]` may supply a label and portrait asset key. Field settings under `ui.fields[type][name]` include `label`, `visibility` (`public`, `owner`, `gm`) and a numeric scale's `maxField`. Inherited settings merge by property so a new label retains existing access restrictions.
- `ui.actions[name]` supports labels, visibility and input hints. A `cell` hint binds two numeric parameters `x` and `y`. An `entity` hint binds an entity parameter named by `param`. This also works for granted actions. NP Engine checks the actual command and the user's access.

The optional `description` holds text and `cover` names an image in `assets`. Each image contains a relative display `name`, `mime` and standard base64 `data` without a prefix. NP Project checks the encoding, file signature and canvas dimensions. The application decodes the image. PNG, JPEG, GIF and WebP files may be up to 8 MiB each, 24 MiB combined, across at most 512 entries. The maximum side is 8192 pixels and the maximum area is 16,777,216 pixels.

**An edition contains all source layers, including GM-only information.** Share it with the author or GM. Players receive the filtered view and corresponding resources through NP Runner.

## Modes and zones

The built-in modes are `Travel` for free play and `Fight` for turn order. Legacy names `free` and `turns` remain valid aliases in references. Declare a new ID under `campaign.scene.modes` for a custom mode. In [Crossing](../../examples/crossing.json), players may stop to load a sling before reaching the bridge.

```json
{
  "Travel": { "flow": "free", "actions": ["Идти", "Зажечь"], "movement": ["Идти"], "stepStart": null, "to": ["Camp", "Fight"] },
  "Camp": { "flow": "free", "label": "Привал", "actions": ["Зарядить"], "movement": [], "to": ["Travel"] },
  "Fight": { "flow": "turns", "actions": ["Манёвр", "Бросок"], "movement": ["Манёвр"], "to": ["Travel"] }
}
```

- Every definition requires a `flow` of `free` or `turns`. A built-in mode keeps its original flow. A mode may select a subset of the scene roster through `participants`. Omitting it uses the whole roster. An empty array starts with no active participants.
- `actions` limits the names available in this mode. Omit it to allow all actions or set it to `[]` to allow none. NP Project checks the declared NP Script schema, including inherited actions and temporary grants from items and statuses.
- `movement` lists actions for routes. Each needs a `cell` input bound to two distinct numeric parameters and must appear in `actions` when that list is present. A spell can target a cell without being a move. Omit `movement` to recognize a simple pair of coordinate assignments or use `[]` to disable routes.
- `turnStart` inherits the scene event. In free play `stepStart` specifies a separate event before each step. An explicit `null` disables the event. Without that field, Travel can recognize a simple unconditional resource refill from the scene's turn-start handler. See the [Engine contract](../engine/MODES.md).
- The GM can select another mode and choose its participants. A player may only enter another mode listed in the current mode's `to` array. The default array is empty. Duplicate destinations, aliases for the same destination and transitions to the current mode are rejected.

An optional `exitWhen` on the current mode and `enterWhen` on the destination must both pass. Each references a Boolean field on an entity after all layer replacements. Computed and hidden fields are allowed. For example, suppose `goblin.отступил` becomes true when the guard's shield breaks. Set `Fight.enterWhen` to `{ "id": "goblin", "field": "отступил", "equals": false }` and `Fight.exitWhen` to `{ "id": "goblin", "field": "отступил" }`. The default for `equals` is `true`. Breaking the shield allows the party to leave combat and prevents the bridge from starting another fight.

Guests receive available transitions without the condition definitions. Automatic zone transitions check the conditions even for a GM move. The GM can explicitly switch modes at any time.

The optional `campaign.scene.zones` array associates cells on the current map with a transition. Each zone needs a target mode and one or more distinct, walkable cells. Coordinates start at zero. Zones cannot overlap.

```json
[
  { "mode": "Fight", "cells": [{ "x": 4, "y": 2 }, { "x": 4, "y": 3 }], "participants": ["ira", "lev"] }
]
```

Entering this zone uses its optional participant selection in place of the target mode's default. Routes end at the first mode change. Players follow the same `to` restrictions and receive no list of zones. Drafts can retain incomplete transitions. Building or exporting reports the specific field or array entry that needs attention.

## Compatibility and recovery

An unmodified campaign retains its mode spelling and build ID. Validation leaves absent `modes` and `zones` out of the document. Keep the matching export for each edition.

NP Engine snapshot version 1 stores the active `mode`, `roster`, turn queue, `paused` and `modeAccess`. The GM's private `motion` journal entries preserve the starting cell, path and the index of any zone that triggered a transition. Older snapshots without the two control flags resume unpaused with rule-based mode switching enabled.

The GM confirms player assignments again after loading. A pause blocks player commands until the GM resumes play. With `modeAccess: false` only the GM may switch modes. Guests can join without receiving the full project or the save.

`build.projectId` identifies the project. `build.id` identifies the exact edition using SHA-256 over serialized build inputs. Key order is preserved because equally ranked triggers execute in declaration order. Changing a formula, trigger order, assets or metadata can invalidate a save even when the author's version is unchanged. Keep a copy of the exact `.npprj` used for a campaign.

`.npprj` and `.npsave` are UTF-8 JSON envelopes with `kind`, `format: 1`, `checksum` and `value`. For `np-project`, the value is the source. For `np-save`, the value is the entire Engine snapshot with `version: 1` and `buildId`. This preserves initiative, random state, optional `entityOrder`, status timers and the journal. Send the result of `session.save()` only. Connection secrets belong to Runner. SHA-256 of `JSON.stringify(value)` helps detect corruption. Authorship is outside the format. The file limit is 48 MiB, 500,000 values and 128 levels. NP Script imposes its own rule limits.

A conflicting project ID, export version or save build stops replacement. Writes use a temporary file in the same directory, flush and verify its bytes, then rename it into place. A previous version is retained as `.bak`. Repeated invalid draft edits preserve the last working backup. Concurrent writes in one process report `BUSY`. Concurrent editing across processes is unsupported.

If the current file is damaged, call `readSave` with `slot.npsave.bak`, `readProject` with `project.json.bak` or `importProject` with `edition.npprj.bak`, then save to a new location. First saves have no previous version. Store independent copies against full storage failure.

## Verification

Run `node --test` in this directory. [Build checks](spec/build.test.js) cover layer replacement, rule order and UI references. [Storage checks](spec/storage.test.js) move a project away from its source directory and verify isolation, damaged inputs and draft recovery. [Save checks](spec/saves.test.js) cover subsequent rolls, status duration, entity order, failed replacement and backup integrity.

The [Barfight integration test](spec/barfight.test.js) transfers a campaign and a mid-turn save to a new session. It compares the next attack to uninterrupted play and checks the backup after the last knockout. See the [walkthrough in Russian](BARFIGHT.md) for the opening moves.

[Mode tests](spec/modes.test.js) load an actual save made before custom modes and exercise both desktop and web project import.

[Platform contracts](../../docs/INTERFACES.md) · [NP Engine](../engine/README.md)
