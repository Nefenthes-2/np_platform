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
| `blankProject(input?, options?)` | Create a validated, independent empty table from a complete project, an NP Script object with `types`, or no input |
| `blankTypeName(rules)` | Choose a name for a type without fields or behavior. Also available from [blank-type.js](blank-type.js) without Node dependencies |
| `fromScript(script)` | Convert an NP Script object to an independent project. By default all initial entities participate in a free scene without a map |
| `buildProject(source)` | Validate the combined project synchronously. Return an independent build for NP Engine |
| `readProject(path)` | Read a directory containing `project.json`, a JSON source file, `.npscript`, a legacy JSON rules file or a `.npprj` edition |
| `readJSON(text)` | Parse pasted text synchronously with the same duplicate-key and size checks as a file. Build the project separately to validate its rules |
| `decodeProject(bytes, label)` | Decode a project, package or script from bytes. The label defaults to `project.json` and is a format hint for diagnostics only. No path is opened |
| `encodeProject(source)` | Validate the build and return the same `Buffer` as a file-based `.npprj` export |
| `encodeSave(build, state)` | Return the same `Buffer` that a file-based `.npsave` write would use |
| `decodeSave(bytes, build)` | Check the envelope, size, checksum and build identity, then return the state to restore in Engine |
| `writeProject(directory, source)` | Write `project.json` with all original layers. An unfinished formula or an unresolved reference can be saved as a draft |
| `exportProject(file, source)` | Validate and write a self-contained `.npprj`. Only project data and embedded assets are included |
| `importProject(file)` | Check a `.npprj` and return its source layers without writing any files. Call `writeProject` separately to install |
| `writeSave(file, build, state)` | Store the complete `session.save()` result after verifying its version and build ID |
| `readSave(file, build)` | Return a complete compatible snapshot. Let NP Engine verify session semantics before replacing the current game |
| `encodeEntity(source, id)` | Return a .npent `Buffer` from the effective layer |
| `decodeEntity(bytes)` | Verify a file and return the template for preview |
| `readEntity(file)` | Read a .npent file from disk and return the same template |
| `exportEntity(file, source, id)` | Write a template with conflict protection and backup |
| `importEntity(source, template, options)` | Return a new validated source. Pass an unused `id` in `options` plus optional `links` and `fields` dictionaries |

Errors have `code`, `path` and `message`. A `ProjectError` also has `detail`, optional `trace` and `position`, and a `toJSON()` method. A path such as `packs[0].entities.letter.relations.owner` identifies the source layer to edit.

## Empty tables and campaign templates

Call `blankProject()` for a free session without a map, turn queue, participants or hidden helper objects. The initial rules contain only the empty type `NPBlank`. If an author already uses that name for a type with fields or behavior, `blankTypeName(rules)` tries `NPBlank_1`, `NPBlank_2` and so on. It can reuse a neutral type.

Pass existing rules as the first argument to start a new campaign. This example gives the host a guide template and leaves all 96 cells free.

```js
import { blankProject, buildProject } from './packages/project/index.js'

const source = blankProject({
  types: { Guide: { fields: { x: 1, y: 1 } } },
  entities: { guide: { type: 'Guide' } },
}, { id: 'shore', name: 'Coast', map: true, grid: 'hex', width: 12, height: 8 })
const build = buildProject(source)
console.log(build.scene.participants, build.scene.map.pieces) // [] []
console.log(build.templates[0].id) // guide
```

The same input and options give a stable ID. Supply different `id` values for separate campaigns. The default `name` is “Новая кампания”. Supply `map: true`, `width` or `height` for a flat map with a cost of 1 in every cell. The default size is 24 × 16, up to 490,000 cells within the overall project limits. Explicit `map: false` takes precedence over dimensions. Choose `grid: 'square'` or `'hex'`. By default the grid is hexagonal for hex-only rules and square otherwise. Actions targeting cells can retain their input hints without a map until the first participant joins.

For a complete source, the function takes the effective rules after layer resolution, including `pack_format: 2`. Functions, actions, formulas, field presentation and inherited overrides survive. Disabled and skipped packs contribute nothing. The result is self-contained with an empty pack list. The original boards, zones, timers, practice roster and participant assignments stay in the old campaign.

Custom templates and the initial entities with their portraits go into `campaign.templates`. This optional ordered array holds `{ id, label, entity, ui? }` entries. Each entry needs a unique catalog ID, a nonempty label and an `entity` with a concrete `type`. Optional entity members are `fields`, `relations`, `constants` and `statuses`. The presentation keys in `ui` match `campaign.ui.entities[id]`. A live object and a template may share an ID. If both go into the new catalog, the existing template keeps its ID and the new copy gets an unused suffix.

Project checks field types, portraits and known link targets. A required relation in a template may stay unbound or suggest a previous external ID. Choose an existing compatible target when creating the live object. Only actual links follow a renamed copy. If a formula compares an ID to a literal string, keep that ID on creation or adjust the rule manually.

The project folder, `.npprj` archive and host build include the catalog. Entries in `build.templates` can contain hidden information. Send players only their views of the table. The full project carries private data. Existing projects without `templates` retain their build IDs.

## Entity library (.npent)

This example moves a courier between two campaigns. The mentor has ID `guide` in the destination. Only the new copy receives the adjusted skill.

```js
import {
  fromScript, encodeEntity, decodeEntity, importEntity
} from './packages/project/index.js'

const types = { Courier: { fields: { skill: 1 }, relations: { mentor: 'Courier?' } } }
const library = fromScript({
  name: 'East',
  types,
  entities: {
    veteran: { type: 'Courier' },
    recruit: { type: 'Courier', fields: { skill: 3 }, relations: { mentor: 'veteran' } }
  }
})
library.campaign.ui.entities = { recruit: { label: 'Vika', icon: 'compass' } }
const west = fromScript({ name: 'West', types, entities: { guide: { type: 'Courier' } } })
const template = decodeEntity(encodeEntity(library, 'recruit'))
const next = importEntity(west, template, {
  id: 'vika', links: { veteran: 'guide' }, fields: { skill: 4 }
})
console.log(next.campaign.entities.vika)
```

- **Preview.** A template includes `id`, `type`, the authored `fields` and `relations`, the corresponding `fieldTypes` and `relationTypes`, and an array of `links`. Optional presentation data includes `label`, `icon` and one `portrait` with `id`, `name`, `mime` and `data`. Each external target appears once as `{id, type, fields}` where `fields` lists the relations using that target.
- **Matching.** The destination rules need a concrete type with the same name. The original target ID is kept if compatible. To change it, pass `links` keyed by old ID with the new ID as its value. Self references automatically follow the new ID. Text and dictionary keys remain unchanged. Supply `fields` to replace initial values or fill newly required inputs.
- **Result.** The function validates the entire project and returns a new copy with an entry in `campaign.entities`. IDs used in any layer are protected. Identical portraits are reused. Different images with matching keys get separate keys. The map, placement and roster stay unchanged. Transfer the terrain holder with the whole project.
- **Access.** Review the raw fields before sharing. They may include GM notes. Templates omit statuses, calculated constants, commands, access settings and campaign metadata such as `ownerField`, `greeting` and `signed`. Set ownership and visibility in the new campaign before sharing it.
- **File.** A format 1 envelope with `kind: "np-entity"` holds `{projectId, template}`. Replacing a file requires the same project, entity ID and type. Call `readEntity` with the `.npent.bak` path to open the previous version. [Library and remapping tests](spec/entity.test.js).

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

- `rules` contains NP Script declarations, including any initial entities, and the optional project setting `grid`. Only this layer defines mechanics.
- `packs` is an optional ordered array of content packs. Each has an `id` and `version`, plus optional `name` and `entities`.
- `campaign.entities` supplies final instances and overrides. A later entity replaces the complete earlier definition. Any omitted fields take their defaults from the rules. References resolve against the final collection. Duplicate keys inside a file object and repeated pack IDs are rejected.
- Stable IDs may include non-Latin characters and colons. They are never used as disk paths. `build.script.entities` holds the effective entities. `build.origins[id]` identifies the winning layer. Each `build.overrides` entry records `{id, from, to}`.
- `campaign.scene` provides an `id`, an initial `mode`, and the full roster of `participants`. Optional defaults are `hidden: []`, `turnStart: null` and `map: null`. A map names the `x` and `y` coordinate fields, lists placed `pieces` and provides `terrain` as a rectangular cost matrix or a reference `{id, field}`. Zero marks blocked cells. Each piece present on the map must start on its own walkable cell.
- `campaign.ui.entities[id]` may supply a label and portrait asset key. Field settings under `ui.fields[type][name]` include `label`, `visibility` (`public`, `owner`, `gm`) and a numeric scale's `maxField`. Inherited settings merge by property so a new label retains existing access restrictions.
- `ui.actions[name]` supports labels, visibility and input hints. A `cell` hint binds two numeric parameters `x` and `y`. An `entity` hint binds an entity parameter named by `param`. This also works for granted actions. NP Engine checks the actual command and the user's access.
- Cell actions can include an optional `area` in `campaign.ui.actions[name].input`. For example, `{"kind":"cell","x":"x","y":"y","area":{"shape":"square","radius":1}}` highlights a 3×3 square around the selected cell. Choose `square`, `diamond` or `circle` and an integer radius from 1 to 32 measured between cell centres. The hint is hidden for movement and reveals no hidden targets. The rules determine initiative, costs and actual targets.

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
- In free play (`flow: "free"`), routes may pass through visible pieces by default. Set `"blockPieces": true` in `campaign.scene.modes.Travel` or any custom free mode to make pieces block the route. Only `true` and `false` are valid. Omitting the key has the same effect as `false` and keeps it out of the build. In turn-based play (`flow: "turns"`), pieces always block the route and the flag is rejected even when set to `false`.
- With free passage enabled, visible members of the party (`roster`) may stop together, including two heroes controlled by the same player. Select a cell already occupied by a visible party member. The arriving piece goes on top. If two players chose the same empty cell, the later request receives `OCCUPIED` and the player can choose again. A route may cross a visible piece outside the party, but cannot end there. Hidden pieces cannot be joined. Normal costs, events and NP Script restrictions apply to each step.
- When combat starts, the bottom piece stays put. The first eight arrivals above it need space in the eight adjacent cells. If walls leave too little room, a route can still pass through the group to a free destination. For additional party members the engine searches the nearest reachable cells in successive rings without moving anyone through walls. See the [five travellers example in Russian](../../docs/TRAVEL-FIVE.md).
- `turnStart` inherits the scene event. In free play `stepStart` specifies a separate event before each step. An explicit `null` disables the event. Without that field, Travel can recognize a simple unconditional resource refill from the scene's turn-start handler. See the [Engine contract](../engine/MODES.md).
- In a mode with `flow: "free"`, set `"stepEnd": "after_step"` to emit `after_step` on the moving piece after each successful step has been paid for and before checking entry into a zone. A trigger such as `self.energy = self.limit` can restore energy even on the last cell of a route. Omit `stepEnd` or use `null` to skip the event. Omit the key entirely in turn-based modes.
- The GM can select another mode and choose its participants. Players can manually select destinations listed in the current mode's `to` array. The default array is empty. Duplicate destinations, aliases for the same destination and transitions to the current mode are rejected.

An optional `exitWhen` on the current mode and `enterWhen` on the destination must both pass. Each references a Boolean field on an entity after all layer replacements. Computed and hidden fields are allowed. For example, suppose `goblin.отступил` becomes true when the guard's shield breaks. Set `Fight.enterWhen` to `{ "id": "goblin", "field": "отступил", "equals": false }` and `Fight.exitWhen` to `{ "id": "goblin", "field": "отступил" }`. The default for `equals` is `true`. Breaking the shield allows the party to leave combat and prevents the bridge from starting another fight.

Guests receive available transitions without the condition definitions. Automatic zone transitions check the conditions even for a GM move. The GM can explicitly switch modes at any time.

The optional `campaign.scene.zones` array associates cells on the current map with a transition. Each mode zone needs a target mode and one or more distinct, walkable cells. Coordinates start at zero. Two mode zones cannot overlap.

```json
[
  { "mode": "Fight", "cells": [{ "x": 4, "y": 2 }, { "x": 4, "y": 3 }], "participants": ["ira", "lev"] }
]
```

Entering this zone uses its optional participant selection in place of the target mode's default. Routes end at the first mode change. Players follow the same `to` restrictions and receive no list of zones. Drafts can retain incomplete transitions. Building or exporting reports the specific field or array entry that needs attention.

### Layers and portals

The same `zones` array on each board accepts layers with a local `id`, a `label`, distinct `cells` and at least one of `visual` or `logic`. Layers can overlap other layers and mode zones. Each property uses its last explicit value. Cost alone cannot open a wall.

```json
{
  "id": "stairs", "label": "Attic stairs", "cells": [{ "x": 2, "y": 1 }],
  "visual": { "color": "#598250", "opacity": 0.35, "texture": "moss" },
  "logic": { "portal": true, "cost": 2, "events": { "enter": "Arrived" }, "properties": { "slippery": true } }
}
```

Visuals require a `#RRGGBB` color and opacity from 0 to 1. A texture references an image in `assets` and travels with the map in a pack. Logic supports `passable`, a positive integer `cost`, visibility `auto`, `show` or `hide`, events `enter`, `leave`, `stay`, `turn` and string, numeric or Boolean properties. Physical restrictions and events still apply when `hidden: true`.

Each entry in `scene.portals` joins two layers with `logic.portal: true` on different boards. Its `id` is unique across the scene. The atlas needs a writable String selector. Each `spawn` can be any walkable cell on that board, even outside the layer. Set `twoWay: false` for one-way travel. An optional `when` checks a Boolean field, expecting `true` by default.

```json
{
  "id": "up", "label": "Upstairs", "twoWay": true,
  "from": { "board": "pier", "zone": "stairs", "spawn": { "x": 0, "y": 1 } },
  "to": { "board": "warehouse", "zone": "stairs", "spawn": { "x": 1, "y": 1 } },
  "when": { "id": "post", "field": "open" }
}
```

Hiding either door closes both directions. If every tile in a door is blocked or concealed through `visibility`, entry there is unavailable. The graph shows structural reachability from the home map. Conditions can change during play. The optional `scene.boardLayout[board]` stores graph coordinates `x`, `y` and optional `region`, `floor`, `location` labels. The portal network and layout stay in the project. Older builds retain their IDs when these fields are absent.

## Conditional pieces and transitions after an action

The hero `hero` stands at (0, 0) and the guard `reserve` waits at (1, 0). The author defines a `Call` action that changes the guard’s state. If the guard’s `ready` field becomes true, the guard appears on the map and combat starts. This example shows the entire `campaign.scene`.

```json
{
  "id": "gate", "mode": "Travel", "participants": ["hero"],
  "map": {
    "x": "x", "y": "y", "terrain": [[1, 1]], "pieces": ["hero", "reserve"],
    "presence": { "reserve": "ready" }
  },
  "modes": {
    "Travel": {
      "flow": "free", "actions": ["Call"],
      "after": [
        { "action": "Call", "to": "Fight", "when": { "id": "reserve", "field": "ready" } }
      ]
    }
  }
}
```

- **Presence.** Each entry in `map.presence` pairs a piece ID on that map with one of its `Boolean` fields. Computed fields are supported. IDs must belong to that board’s `pieces` and fall outside `scene.participants`. Each linked board can use its own condition.
- **Reserves.** While the field is false, players cannot see the piece or references to it. The GM can edit the object without a map position. Starting coordinates must be integers within the grid. A reserve can share a cell with other pieces. When it appears, the cell must be walkable and free. Otherwise the command rolls back, including its costs.
- **Order.** Each `modes[id].after` list allows up to 64 rows. Following a single action, the first row with a matching action name and a satisfied `when` wins. The optional condition uses the same syntax as `enterWhen`. If `exitWhen` or `enterWhen` blocks the transition, the mode stays unchanged and later rows are skipped. A command can trigger at most one transition. If the mode changes, the private journal in the save records the matching row index.
- **Action.** Use a declared action and include it in `actions` if present. Steps and routes never trigger `after`. Explicit `movement` names are rejected at build time. Other cell actions are supported.
- **Destination.** The row’s `to` must name another known mode. The aliases `free` and `turns` are valid. The destination can be absent from the manual `to` list. Automatic transitions are disabled for the GM while paused and for a player when `modeAccess` is false. A `.npprj` carries both `presence` and `after`. Individual `.npent` templates omit these scene settings. [Presence and transition checks](spec/encounter.test.js).

## Timers and initiative

In this `campaign.scene` fragment the port handles `bell` and Vika handles `rest`. Both couriers have a numeric `speed` field.

```json
{
  "id": "pier", "mode": "Travel", "participants": ["vika", "nik"],
  "timers": [
    { "id": "port", "event": "bell", "every": 5 },
    { "id": "vika", "event": "rest", "every": 2, "modes": ["Travel"] }
  ],
  "modes": {
    "Fight": { "flow": "turns", "initiative": { "field": "speed" } }
  }
}
```

Advancing from 0 to 5 in Travel lets Vika rest at 2 and 4, then the bell rings at 5. If the party fights from 5 to 11, the bell still rings at 10. Rest events at 6, 8 and 10 are skipped. The next rest after returning to Travel occurs at 12.

- A scene supports up to 64 timers. `id` selects an entity. `event` matches the event name of one of its `triggers`, including inherited triggers. Set `every` to a positive safe integer in world time units.
- Omit `modes` to run a timer in every mode. An explicit list needs at least one known mode and no duplicates. For example, `Travel` and `free` denote the same mode. Periods start at world time zero. Pausing stops the clock when timers are present. A command may fire at most 128 events. Use shorter time advances if necessary.
- In a turn-based mode `initiative.field` names a `Number` field on every participant, including anyone selected by a zone. Computed fields are valid. Higher values act first by default. Set `descending: false` for lower values first. Ties follow participant order.
- Changes to a score during combat leave the current order intact. Loading a save preserves order and time. Entering the mode again recalculates initiative. Omitting these settings keeps the original turn rules. [Tests for timers, initiative and saved progress](spec/time.test.js).

## Teams in turn-based modes

Set `teams` in `campaign.scene.modes.Fight` or any other mode with `flow: "turns"` to group consecutive character turns. Here Ira and Lev act for North, followed by Nina for South. Boris joins South if a zone or the GM includes him. All four IDs must belong to `scene.participants`.

```json
{
  "flow": "turns",
  "participants": ["p1", "p2", "p3"],
  "teams": [
    { "label": "North", "members": ["p1", "p2"] },
    { "label": "South", "members": ["p3", "p4"] }
  ]
}
```

- Define 2 to 64 teams. Trimmed labels must be unique and 1 to 80 characters long. Each team needs at least one member. Each ID may occur only once in the entire table.
- Assign every mode participant (by default the whole scene) and everyone selected by an override in a zone targeting this mode on any board. Other scene participants can belong to a team as reserves or stay unassigned.
- Without `initiative`, team and member order follow the table. With initiative, each team's best active score determines team order. The same sort applies within teams. Ties follow table order. Inactive characters and teams with no active members are skipped. A single team can remain active.
- `endTurn` passes to the next character. `endTeam` completes all remaining turns of the current team in one revision. The GM or a player controlling the current character and every remaining teammate may do this.

Omitting `teams` preserves previous turn rules and build IDs. [Team validation and archive tests](spec/teams.test.js).

## Grid and background

Select the grids allowed by the project in `rules.grid`. Each board can specify its grid in `campaign.scene.map.grid` or `campaign.scene.atlas.boards[id].map.grid`.

| `rules.grid` | Allowed `map.grid` values | Default when `map.grid` is omitted |
|---|---|---|
| Omitted or `square` | `square` | Squares |
| `hex` | `hex` | Hexagons |
| `both` | `square` or `hex` | Squares |

For a hex pier and a square warehouse, set `"grid": "both"` in the rules and `"grid": "hex"` on the pier. The warehouse can use the default. Hexagons are pointy-top with odd rows shifted right by half a cell width. Row zero has no offset. Coordinates remain integer column and row indices.

NP Project copies an explicit `rules.grid` to `build.grid`. This project setting stays outside `build.script` and standalone `.npscript` files. The engine resolves defaults without writing them into the source maps. Existing projects keep their build IDs.

To place a floor plan under the grid, add an image to `assets` under the key `plan` and set `"background": "plan"` on that board. The `.npprj` includes the image. A 4096×2160 image fits the canvas limits. Keep it within 8 MiB per file and 24 MiB for all assets combined. The `terrain` grid determines movement costs and blocked cells.

With fog enabled, only the GM sees the background. Players also see it on boards without fog. Keep secret floor plans in separate images. Reusing the same image as a public portrait or a background on an open board would reveal the plan.

## Excursion templates

Authors can start with a forest, ruins, a cave or an empty field. The GM can edit the table library during play. For example, leave a clearing empty for a meeting or add a rare cache and buildings along the edges. Editing a template leaves the current excursion intact.

Store up to 24 templates in `campaign.generators`. This example is one entry in that list. It works without images or external entity references.

```json
{
  "name": "Old square",
  "layout": "open", "grid": "auto", "size": "small",
  "density": 0, "fog": true, "radius": 5,
  "palette": [
    { "label": "Paving", "kind": "ruins", "color": "#92724b", "cost": 1, "weight": 70 }
  ],
  "backgrounds": [],
  "siteCount": 1,
  "sites": [
    { "label": "Fountain", "weight": 60, "zone": "center", "secret": "A key lies under a slab" },
    { "label": "Well", "weight": 20, "zone": "far" }
  ],
  "entityCount": 2,
  "entities": [
    { "label": "Keeper", "weight": 10, "min": 1, "max": 1, "interaction": "talk", "icon": "eye" },
    { "label": "Token", "weight": 90, "min": 0, "max": 2, "interaction": "take", "icon": "coin" }
  ]
}
```

The keeper is required and the token fills the second slot. One site appears. When both are eligible, the fountain has three times the weight of the well. For an empty map set `siteCount` and `entityCount` to zero and supply empty arrays for `sites`, `entities`, `backgrounds` and `palette`.

| Setting | Meaning |
|---|---|
| `name`, `label` | A single line of 1–80 characters. Template names are unique after trimming and lowercasing. Site labels may repeat |
| `layout`, `size` | Choose `river`, `rooms`, `tunnels` or `open` and one of `small`, `medium` or `large` |
| `grid` | `auto` follows the current map. Explicit `square` or `hex` must fit `rules.grid`. The project default allows squares |
| `density`, `fog`, `radius` | Obstacle density 0–100, a fog flag and a sight radius of 1–32. Supply a radius even when fog is off |
| `palette` | Up to 16 tiles with a label, weight, map legend `kind`, `color` in `#RRGGBB` format and `cost` from 0 to 9. Zero blocks movement. Optional `opaque` and `badge` of up to 6 characters |
| `backgrounds` | Up to 8 rows like `{"asset":"plan","weight":60}`. The ID references `assets`. An empty list or all zero weights give no background |
| `sites`, `siteCount` | Up to 16 labelled, weighted rows with an optional GM note in `secret`. Select 0–9 sites without replacement. Each needs its own enabled row |
| `entities`, `entityCount` | Up to 16 rows and 0–24 objects. Supply a label, weight, `min` and `max` from 0 to 24, and `interaction` set to `inspect`, `take`, `talk` or `toggle`. The total must fit the summed minima and maxima of enabled rows |

Template text lengths count UTF-16 code units. For example, `🌲` takes two units. All numbers are integers. `weight` ranges from 0 to 100 and sets the relative frequency among eligible entries. Zero disables a row. A disabled object's `min` must be zero. A row’s minimum cannot exceed its maximum. Tiles, sites and objects support two extra controls.

- `zone` makes one part of the map more likely. Options are `any`, `start`, `far`, `center` and `edge`.
- `heat` is a list of 25 values from 0 to 100 for a 5×5 grid, left to right and top to bottom. Zero excludes a sector. Each enabled row needs at least one positive sector. Omit `heat` for uniform distribution.

An object may include `description` of up to 512 characters and a GM `secret` of up to 1024, the same limit as for sites. For appearance, set an optional built-in `icon`, an asset ID in `portrait` or an entity ID in `source`. The source may come from rules, a pack or the campaign. Only its public appearance can be used. Explicit portraits and icons take precedence. Labels come from the template. References are checked even in disabled rows.

`build.generators` preserves the list. Its contents and order affect the build ID. Omitting the key retains earlier IDs. An explicit `[]` stays in the document. Share the `.npprj` only with the author or GM because it includes GM notes. Players cannot access the library. Table settings are saved separately in `.npsave`.

### Validating templates

The [generators.js](generators.js) module works without Node or the DOM. `validateGenerator(template, context, path)` and `validateGenerators(list, context, path)` return their input unchanged. The `ProjectError.path` property locates an error, for example `campaign.generators[1].entities[0].portrait`. Default roots are `generator` and `campaign.generators`.

```js
import { validateGenerators } from './packages/project/generators.js'

validateGenerators(templates, {
  policy: build.grid ?? 'square',
  assets: build.assets,
  entities: build.script.entities,
})
```

Omit `context` for a standalone draft. Without `policy` all grids are allowed. Omitting a dictionary checks ID syntax only. Supplying an empty dictionary disallows references to that category. Project builds supply both dictionaries and the policy. See the [transfer and compatibility tests](spec/generators.test.js).

## Map appearance and fog of war

The `landscape` and `fog` sections under `campaign.scene.map` are independent. In this example Ira starts at (0, 0). Entering the grove costs 2 and the grove blocks sight. Water blocks movement but allows sight through it.

```json
{
  "x": "x", "y": "y", "pieces": ["ira"],
  "terrain": [[1, 2, 0], [1, 1, 1]],
  "landscape": {
    "legend": {
      "g": { "label": "Meadow", "kind": "grass", "color": "#80AD4A" },
      "f": { "label": "Grove", "kind": "forest", "opaque": true, "badge": "🌲 S-01" },
      "0": { "label": "Water", "kind": "water", "opaque": false }
    },
    "rows": ["gf0", "ggg"]
  },
  "fog": { "radius": 4, "field": "sight" }
}
```

- **Layout.** Each character of `landscape.rows` refers to a case-sensitive ASCII letter or digit in `legend`. Dimensions must match the final `terrain`. A 128×96 map uses 96 strings of 128 characters each. An unknown code in row three, column five points to `campaign.scene.map.landscape.rows[2][4]`.
- **Legend.** Each entry requires a nonempty `label` of up to 120 characters and a `kind` from `grass`, `forest`, `rock`, `water`, `road`, `sand`, `marsh`, `snow`, `floor`, `wall`, `bridge` or `ruins`. An optional `color` uses `#RRGGBB`. By default, zero-cost cells block sight. Set `opaque` to override that behavior per code. The blocking cell itself stays visible. Movement costs always come from `terrain`.
- **Cell labels.** Set `map.landscape.legend[code].badge` to give every cell with that code on one board a short label. In the example the full `label` remains “Grove”. The badge `🌲 S-01` uses exactly six Unicode code points. The tree counts as one. Linked boards can each define their own badges.
- **Allowed text.** Use 1 to 6 Unicode code points. Internal spaces are fine. Leading or trailing whitespace, C0 controls, DEL, C1 controls and the separators U+2028 and U+2029 are invalid. To remove a badge, clear the field in Maker or delete the `badge` key in JSON. An empty string fails validation. Older projects without the key keep their original data and build ID.
- **Sight.** Set `fog.radius` to an integer from 1 to 64. An optional `field` names a numeric field on a piece, including a computed field. Engine clamps the piece's value to 0–64 and uses the default radius when the field is absent or a `Number?` value is `null`.
- **Exploration.** By default each piece remembers terrain along its route. Set `memory: false` to keep current sight only. Guests receive the combined sight of visible pieces assigned to them after the GM confirms control. Memory excludes the former positions of other pieces.

The `.npprj` contains the authored map and settings. The GM's `.npsave` holds exploration progress. The guest mask with spaces and `0/1/2` codes is display data. Keep the original map for editing. Omitting both sections preserves legacy build IDs. See [map and transfer tests](spec/vision.test.js).

## Linked maps

One world can have a starting map and up to 32 additional boards. The group travels together. In this `campaign.scene` example, Vika starts at (0, 0) on the pier. The warehouse keeper `keeper` stands at (1, 1) inside the warehouse. The `hub` object has a `String` field called `place` initially set to `pier`.

```json
{
  "id": "pier", "mode": "Travel", "participants": ["vika"],
  "map": {
    "x": "x", "y": "y", "pieces": ["vika"],
    "terrain": [[1, 1, 1], [1, 1, 1]], "fog": { "radius": 2 }
  },
  "atlas": {
    "id": "hub", "field": "place", "home": "pier",
    "boards": {
      "store": {
        "label": "Warehouse",
        "map": {
          "x": "x", "y": "y", "pieces": ["vika", "keeper"],
          "terrain": [[1, 1], [1, 1], [1, 1]], "fog": { "radius": 1 }
        },
        "zones": [{ "mode": "Fight", "cells": [{ "x": 1, "y": 2 }] }]
      }
    }
  }
}
```

- **Shared group.** The home map and its zones stay in `scene.map` and `scene.zones`. The `atlas.home` key must match both `scene.id` and the initial selector value. Each additional board needs a `label` of up to 120 characters, terrain and a list of pieces. Fog, landscape and zones are optional. Coordinate names must match. Each piece needs a valid and distinct starting position on every board where it is initially present.
- **Travel.** If Vika has a `hub` relation to the selector, an NP Script action can run `"self.hub.place = 'store'"` and set new coordinates for the group in the same action. Use a separate action for a doorway. Routes stay on one board. The GM can change the selector directly if positions are valid on the destination map.
- **Resume.** Saves retain the active board and exploration memory for each map. Entities, inventory, time and turns belong to the same world. Guests see the current board and only the objects available to them. Store the complete `session.save()` result. [Example with a crossing, a price change on the pier and a reload inside the warehouse](spec/atlas.test.js).

## Character tabs, personal items and practice

An optional built-in symbol can be selected in `campaign.ui.entities[id].icon` and `campaign.ui.actions[name].icon`. A portrait takes precedence when present. Available names include `route`, `aim`, `chest`, `star`, `compass`, `crown`, `book`, `chat`, `group`, `link`, `eye`, `map`, `time`, `dice`, `plus`, `waves`, `sword`, `shield`, `bow`, `flask`, `fire`, `flag`, `coin`, `bag`, `hammer`, `leaf`, `stairs`.

In this example Vika carries a 30 g letter. The first row of the Mail tab shows the last weight recorded by the courier. The second row repeats for each visible letter and passes it to Weigh. The rules check the action condition each time.

<details>
<summary>Open a complete project.json example</summary>

```json
{
  "format": 1, "id": "delivery", "name": "Registered mail", "version": "1.0.0",
  "rules": {
    "types": {
      "Courier": {
        "fields": { "onDuty": true, "weight": 0 },
        "relations": { "letters": "Set<Letter>" },
        "actions": {
          "Weigh": {
            "params": { "item": "Letter" },
            "when": "self.onDuty && item.owner == self",
            "do": ["self.weight = item.weight"]
          }
        }
      },
      "Letter": { "fields": { "weight": 30 }, "relations": { "owner": "Courier?" } }
    }
  },
  "campaign": {
    "entities": {
      "vika": { "type": "Courier", "relations": { "letters": ["letter"] } },
      "letter": { "type": "Letter", "relations": { "owner": "vika" } }
    },
    "scene": { "id": "pier", "mode": "Travel", "participants": ["vika"], "practice": ["vika"] },
    "ui": {
      "entities": { "letter": { "label": "Registered letter", "ownerField": "owner" } },
      "fields": { "Courier": { "weight": { "compact": false }, "letters": { "visibility": "owner" } } },
      "actions": {
        "Weigh": { "panelOnly": true, "hint": "Weight in grams", "input": { "kind": "entity", "param": "item" } }
      },
      "panels": {
        "Courier": [{
          "id": "mail", "label": "Mail", "when": "onDuty",
          "rows": [
            { "title": "Last weight", "fields": ["weight"] },
            { "each": "letters", "fields": ["weight"], "actions": ["Weigh"] }
          ]
        }]
      }
    }
  }
}
```

</details>

| Setting | Behaviour |
|---|---|
| `campaign.scene.practice` | Practice assigns just these heroes. Use a non-empty subset of `participants` with no repeats or hidden heroes. Omitting it keeps the original selection of all available heroes |
| `campaign.ui.panels[type]` | Up to 12 tabs per type. The nearest explicit definition in the inheritance chain wins. An empty array `[]` disables tabs |
| Tab | Give each tab an `id` unique within the type, a `label` of up to 120 characters and a `rows` array of up to 32 row definitions. A tab or row may specify `when`, the name of a `Boolean` field on the hero |
| Row | Provide at least one of `title`, `text`, `fields` and `actions`. The title and body are plain text with limits of 120 and 2048 characters respectively. Field and action lists preserve the supplied order |
| Row with `each` | Use a hero relation of type `List<T>` or `Set<T>`. Read fields from each related object and conditions and actions from the hero. Without `each`, fields come from the hero. A single `entity` input uses the row item. Other inputs use the usual controls |
| `ui.fields[type][field].compact` | `false` hides the field on compact cards. Normal field access still applies to the full sheet |
| `ui.fields[type][field].signed` | `true` shows a sign on numeric modifiers of type `Number` or `Number?` |
| `ui.entities[id].greeting` | `field` names a `String` or `String?` line of dialogue. Optional `range` is an integer from 1 to 64 cells, with a default of 2. Players see only permitted text. Audio files stay local |
| `ui.actions[name]` | `panelOnly: true` removes the action from quick buttons and slot shortcuts. Include the action on a tab. An optional `hint` can contain up to 2048 characters |
| `ui.entities[id].ownerField` | Name a single `T` or `T?` relation from the item to a scene participant. The item must be outside the roster and map. The terrain holder and chains of private owners cannot serve as personal items. With `null` only the GM sees the item |

Transferring a personal item removes it and its granted actions from the previous player's view. A player needs confirmed control of the visible owner in the active roster. Hidden owners and references outside the roster give no access. This also applies without fog. Tabs use only the fields and actions visible to the recipient. Anyone with a copy of the `.npprj` file can inspect the complete source, including story secrets.

[Tests for character tabs, letter transfer and restored access](spec/panels.test.js).

## Session parameters for the GM

Use `campaign.ui.parameters` in NP Maker to pick fields the GM changes frequently during play. This example for [Crossing](../../examples/crossing.json) adds the guard’s shield, the signal lamp and a note about the ford. The field names match the original rules.

```json
[
  {"id": "goblin", "field": "щит", "label": "Guard shield"},
  {"id": "panel", "field": "горит"},
  {"id": "goblin", "field": "секрет", "hint": "Describe where the ford is"}
]
```

- **Fields.** List up to 64 distinct `id` and `field` pairs in display order. Use concrete entity IDs after applying packs and campaign overrides. Inherited fields and off-map entities are supported.
- **Types.** Choose writable `Number`, `Boolean` or `String` fields. Computed fields, constants, nullable types, collections, relations and piece coordinates are excluded. The coordinate restriction covers reserves and every linked board.
- **Presentation.** An optional `label` allows up to 256 characters and a `hint` up to 2048. If omitted, the label comes from `fieldInfo`. Read the current value from `view.entities[id].fields[field]`. NP Engine adds finite numeric bounds to `view.parameters` as `min` and `max`.
- **Access.** Only the GM receives the list in NP Runner. Updating one parameter uses the regular `set` command. Existing field permissions and player visibility are preserved. Anyone with the full `.npprj` can read author hints.

An empty or omitted list leaves `view.parameters` absent. Older projects keep their original keys. Editing or reordering parameters changes the build ID. [Parameter and archive tests](spec/parameters.test.js).

## Compatibility and recovery

[Live GM tools and saved games](../../docs/WORLD-SAVE.md) use the original build and a complete version 1 snapshot. Keep `world.entities` together with the private journal. NP Engine needs both to restore copied pieces, static terrain edits and the outcomes of undo commands. During an excursion, the Runner controller saves both sessions together. Loading a save preserves the edits and starts a new session with no pending undo.

An unmodified campaign retains its mode spelling and build ID. Validation leaves absent `modes` and `zones` out of the document. Keep the matching export for each edition.

Every piece present at the start still needs its own cell in the `.npprj`. A `.npsave` keeps shared positions and the bottom-to-top order of the pieces. After combat starts, a save preserves the positions the party has spread out to. Earlier saves without stacks open with their matching build.

Render groups from `view.map.stacks` only. Each `{ x, y, ids }` entry lists at least two pieces visible to that viewer, in bottom-to-top order. The property may be absent when no group is visible. A move with `input.stackable` can potentially join a group. The host checks the actual cell. NP Engine supplies both properties at runtime. Neither belongs in the project.

NP Engine snapshot version 1 stores the active `mode`, `roster`, turn queue, `paused` and `modeAccess`. The GM's private `motion` journal entries preserve the starting cell, path and the index of any zone that triggered a transition. Older snapshots without the two control flags resume unpaused with rule-based mode switching enabled.

The GM confirms player assignments again after loading. A pause blocks player commands until the GM resumes play. With `modeAccess: false` only the GM may switch modes. Guests can join without receiving the full project or the save.

`build.projectId` identifies the project. `build.id` identifies the exact edition using SHA-256 over serialized build inputs. Key order is preserved because equally ranked triggers execute in declaration order. Changing a formula, trigger order, assets or metadata can invalidate a save even when the author's version is unchanged. Keep a copy of the exact `.npprj` used for a campaign.

`.npprj`, `.npent` and `.npsave` are UTF-8 JSON envelopes with `kind`, `format: 1`, `checksum` and `value`. For `np-project`, the value is the source. For `np-entity`, it is the template and its source project ID. For `np-save`, the value is the entire Engine snapshot with `version: 1` and `buildId`. This preserves initiative, random state, optional `entityOrder`, status timers and the journal. Send the result of `session.save()` only. Connection secrets belong to Runner. SHA-256 of `JSON.stringify(value)` helps detect corruption. Authorship is outside the format. The file limit is 48 MiB, 500,000 JSON nodes with the counting rules below, and 128 levels. NP Script imposes its own rule limits.

In a saved game, each exploration run `[from, to, cost, revision]` in `value.explored[id]` or `value.boardExplored[board][id]` counts as one node. The combined cap is 262,144 runs across all scouts and boards within the same 48 MiB. A `null` cost uses the terrain of that snapshot at load time. An explicit number preserves an earlier price if the GM changed the terrain out of sight. [Tests for a flood on a 128×96 map and the size boundary](spec/exploration.test.js).

In the private GM journal, the first 262,144 cells in `paint` and `stamp` commands count as one node per `{x, y}` object containing two nonnegative integer coordinates. The home game and excursion share this allowance. Additional cells, other data and project files use ordinary counting. [Test with 168 strokes on a large map](spec/brush-save.test.js).

A conflicting project ID, export version or save build stops replacement. Writes use a temporary file in the same directory, flush and verify its bytes, then rename it into place. A previous version is retained as `.bak`. Repeated invalid draft edits preserve the last working backup. Concurrent writes in one process report `BUSY`. Concurrent editing across processes is unsupported.

If the current file is damaged, call `readSave` with `slot.npsave.bak`, `readProject` with `project.json.bak` or `importProject` with `edition.npprj.bak`, then save to a new location. First saves have no previous version. Store independent copies against full storage failure.

## Verification

Run `node --test` in this directory. [Build checks](spec/build.test.js) cover layer replacement, rule order and UI references. [Storage checks](spec/storage.test.js) move a project away from its source directory and verify isolation, damaged inputs and draft recovery. [Save checks](spec/saves.test.js) cover subsequent rolls, status duration, entity order, failed replacement and backup integrity.

The [Barfight integration test](spec/barfight.test.js) transfers a campaign and a mid-turn save to a new session. It compares the next attack to uninterrupted play and checks the backup after the last knockout. See the [walkthrough in Russian](BARFIGHT.md) for the opening moves.

[Mode tests](spec/modes.test.js) load an actual save made before custom modes and exercise both desktop and web project import.

[Platform contracts](../../docs/INTERFACES.md) · [NP Engine](../engine/README.md)
