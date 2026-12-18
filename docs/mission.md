# Missions: kits and the mission flowchart

The **Mission** panel holds the Lambda Wars kits, the mission title and description, player relations and the
mission flowchart. Code: `src/lw/` (`kits.ts`, `mission.ts`, `missionBuild.ts`, `missionCheck.ts`, `missionSim.ts`,
`unitCatalog.ts`, `gameAbilities.ts`) and `src/ui/missionPanel.ts`, `missionFlow.ts`, `missionViewport.ts`.

## Kits

Placed with the kit tool (5). Each kit creates the entities a feature needs and wires their outputs, as one undo
step.

| Kit | Creates |
|---|---|
| Capture point | `control_point` (flag) + `trigger_capture_area` with the chosen radius, owner and capture time |
| Multiplayer start | `info_start_wars` (HQ spawn, team hint) + its `info_player_wars` camera |
| Mission player start | camera spawn, `wars_player_setup` (faction, colour) and a starting squad of mixed units |
| Unit group | N units of any unit type, for an owner, with a shared name and an optional custom unittype |
| Attack wave | `unit_maker` → `wars_give_order` sending the units to the order entity itself (move it to change the goal); starts disabled so a trigger can enable it |
| Walking queue | a line of people at a counter: every few seconds the one in front walks off and back to the entrance and the rest step up, driven by one `wars_give_order` per spot and a loop of `logic_relay`s |
| Mission message | `wars_messagebox`, shown at map start through a shared `logic_auto` or wired to a trigger |
| Objective | `wars_mission_objective`; "completing wins" wires it to the map's `wars_win_condition` |

- **Apply standard relations** makes the player hate every other unit owner (`wars_player_relation` +
  `ApplyRelation` at map start), as the shipped missions do.
- The mission title and description are stored on worldspawn; compiling an `sp_*` map writes the `.res` entry the
  game's mission list reads.
- The **gameplay overlay** draws capture-area rings coloured by owner, base rings round player starts and the
  route from each wave to its goal.
- Camera spawns account for the game forcing the spawn camera to pitch 65°, yaw 135°, so the camera looks at the
  start.

### Unit types

The unit list comes from the game: `scripts/gen-unit-catalog.py` reads the install and writes
`src/lw/unitCatalog.ts` (checked in). It parses `lambdawars.fgd` for every `unit_*` class, its model and the
unittypes it accepts, and the game's Python with `ast` (nothing is imported) for each `UnitInfo`: name, entity
class, model, display name, hull, z offset, scale, and the hover height of air units. Re-run it after the game's
unit list changes:

```bash
python scripts/gen-unit-catalog.py
```

- Unit pickers are searchable and grouped by faction (✈ marks air units).
- **Custom unittype** replaces the `unittype` key (or a wave's `NPCType`) while the entity class stays that of the
  chosen unit, for mission-only variants.
- Air units are placed at their locomotion's height above the ground; big hulls get more spacing.
- The viewport draws units with the model and scale of their unittype.

## The mission flowchart

**Mission panel → Mission flow** opens a flowchart of the mission, saved next to the map as
`maps/<name>.mission.json`.

- **Stages** are cards: a title, the **messages** shown when the stage starts (with an optional speaker and hint
  line), the **objectives** shown while it runs, **actions** fired as it starts (an entity input with a delay),
  **ability gates**, and **transitions**. The first transition whose condition is met wins; it leads to another
  stage, to 🏆 Victory or to 💀 Defeat, and completes or fails the stage's objectives.
- Drag cards to arrange them, drag the background to pan, the wheel zooms, ⤢ Fit shows it all. Drag a
  transition's dot onto a card to send it there.

| Condition | Met when |
|---|---|
| 📍 Reach | units of an owner enter an area drawn in the viewport (**Draw in viewport**) |
| 💥 Destroy | named units or objects die (N of them, if several share the name) |
| 🛡 Lose | a named unit or object dies (lead it to Defeat for "keep it alive") |
| ☠ Destroy faction / 👥 Troops | an owner's population drops to 0, or is at least / at most N |
| ⏱ Survive | a time passes |
| ⚑ Capture | a control point is captured by a player |
| 🏗 Build | a player finishes (or starts placing) N buildings of a type |
| 🔬 Research or train | a player completes an ability N times: a research, a trained unit, a placed building, a cast ability |
| ∧ All of | every part has been met, in any order |
| 💰 Resources | listed, but not built: the game has no entity that reports a player's resources |

Counts only count while the stage runs. **Abilities** lock, unlock, hide or show while unavailable, or research
instantly, any ability or build-menu entry for a player as the stage starts. Ability and building names come from
`src/lw/gameAbilities.ts`, generated from the game's Python by `node scripts/extract-abilities.mjs`.

### Building it into the map

**Build into map** turns the flowchart into entities as one undo step, and **Compile & test** does the same on the
compiled copy, so a compiled map always has the flowchart as it stands. Built entities carry `she_mission 1` and
are named `mf_<stage>_…`; building again replaces them, so they are never edited by hand.

- `mf_start` (`logic_auto`) triggers the start stage's `mf_<stage>_enter` relay. Entering a stage shows its
  messages one after another, makes its objectives visible and enables its transitions.
- Each transition is a disabled relay `mf_<stage>_tN` fed by its condition. When it fires it disables the stage's
  other transitions, completes or fails the objectives and triggers the next stage, or `PlayerVictory` /
  `PlayerLost` on a `wars_win_condition`.

| Piece | Entities |
|---|---|
| 📍 reach | a disabled `trigger_multiple` over the area (ground −32 to +320), filtered with `filter_owner` |
| 💥 destroy, 🛡 lose | the death output (`OnUnitKilled`, `OnBreak` for props, `OnAllSpawnedDead` for a unit_maker); several entities count up a `math_counter` |
| ☠ / 👥 | `wars_population_listener` + `logic_compare` (population is food used, not unit count) |
| ⏱ survive | `wars_mission_timer`, started with the stage, paused when it ends |
| ⚑ capture | the control point's `OnCaptured_Player<n>` |
| 🏗 building | `event_building_listener` → `filter_owner` → `filter_unittype` (the build menu's unit info names, not FGD classes) |
| 🔬 ability | `wars_ability_manager`.AbilityCompleted → `logic_case` → `filter_owner` |
| N of X | a `math_counter`, reset and enabled when the stage starts (it ignores Add while disabled) |
| ∧ all of | each part feeds a relay that adds 1 to `…_all` and disables itself |
| ability gate | one `wars_ability_manager` per player: `LockAbility`, `UnlockAbility`, `HideAbilityOnUnavailabe` (the game's spelling), `ShowAbilityOnUnavailabe`, `ResearchAbility` |
| speaker, hint | the message box text becomes `<b>Speaker:</b> text<br><i>hint</i>` (the HUD sets it as HTML) |

A message starting with `#` is a localisation token the client looks up as a whole, so it can't carry a speaker or
hint.

### Checking and playing it through

- **✓ Check** (also run when the flowchart opens and after a build) lists problems and outlines their stages.
  Errors: no start stage, nothing leading to Victory, a stage with no transitions, a transition to a deleted stage,
  a reach with no area, targets or action entities that aren't in the map, unknown ability names. Warnings:
  unreachable stages, stages that can't reach Victory, no Defeat, a start stage without an objective, a destroy
  target that can't die, an input the target's class doesn't have, and messages or objectives placed by hand.
- **▶ Play through** steps through the mission the way the built map plays it: the current stage lights up, its
  messages show with Continue, objectives tick off, and the side panel lists the conditions it waits for. Click the
  one that happens to move on; the path taken is drawn and logged. It follows the flowchart only, without the game.
- **M** shows the mission objectives in the viewport; PageUp and PageDown step through them.

## Mission Studio (prototype)

The **Mission Studio** button opens the place-based mission layout creator. It is the sketch-like alternative to
the staged route planner: a mission is a set of beats on the map, with a start, an extraction and optional side beats.

- **Mission draft:** opening starts with a generated draft, or use **Surprise me**. Every draft has a title, tone,
  one-line premise, opening radio line, beat areas and generated dialogue. **Lock route** / **Lock story** keep
  parts while rerolling, and the **A / B / C** tabs hold alternative drafts to compare.
- **Layout Creator style surface:** the left side holds the **Draw with** beat palette above the brief/selected-area
  settings, the map field sheet sits in the middle, and the game/map views remain in the header. The bottom graph
  strip is gone: the sheet is the editing surface.
- **Beats:** the palette cards are **Assault, Defend, Capture, Traverse, Explore, Story, Hub** and **Set piece**,
  plus special **Start, Extract, Enemies** and **World** buttons. Each beat maps onto the existing goal/guards/radius
  logic (`assault` → clear, `defend` → hold, `capture` → capture, `explore`/`story`/`hub` → reach, `set piece` →
  destroy). Each beat has a plain-language **player loop** in the inspector.
- **Draw tools:** **Draw (D)** drags a freehand loop round a patch of ground to make a beat area; clicking a beat
  changes it to the chosen beat card. **Grow (B)** drags out from a beat to resize its area. **Erase (E)** removes
  beats by click or drag. **Move (V)** drags beats, start, extraction and enemies around the sheet. **Blank sheet**
  clears the draft; **Surprise me** generates a new one.
- **Story and dialogue:** each beat has a speaker and five editable slots: on approach, on start, on escalation,
  on success and on failure, with **Reroll lines**. The brief's tone and beat type generate a first draft of every
  line. Existing stage messages and flowchart generation use these lines when the mission is applied.
- **Survey:** the Survey panel and **Survey** view show estimated playtime, beat-by-beat timing, a combat /
  traverse / explore / story / hub mix, and warnings such as long walks, back-to-back holds, too many optional
  beats, or missing brief/dialogue.
- **Rerolling:** **Reroll route** keeps the brief and regenerates the route; **Reroll story** regenerates the
  brief and unlocked dialogue; each beat also has **Reroll beat** and **Lock this beat**. **Surprise me** respects
  the global locks. The **A / B / C** tabs hold alternative drafts to compare.
- **Optional side beats:** next to a selected beat's Route settings, toggle **Optional side objective** and choose
  its parent, or use the plus on an optional add; side beats draw dashed branches and never block the main route.
- The selected-beat panel edits name, beat (via the palette), player loop, speaker, approach/start/escalation/success/
  failure dialogue, guards, hold time, optional parent, look, lock and reroll, plus mission-wide difficulty,
  length, enemies and brief. **Apply** writes the route and generated graph; **Play** applies and launches the build.
- **World brush** (World tool): pick **Forest**, **Village**, **City grid**, **Landscape**, **Industrial**,
  **Combine**, **Ruins** or **Xen (blockout)** in the vertical brush palette, set size and seed, then click the map.
  The brush builds a local patch with the normal Sketch/generator pipeline and shows it before placement: in 2D as
  the actual brush/prop footprints and material colours, and in 3D or **Top** with the real renderer, so buildings,
  roads, trees and props use their actual brushes, models and materials. **Top** is the same real scene under the
  orthographic top-down camera, so the preview can be inspected without the schematic plan. Clicking commits the
  patch as one undo step; it does not replace the rest of the map. The placed patch is clipped to its footprint and
  its brush entities are filtered solid by solid (tool/sky helpers and surroundings are dropped), so no tree ring
  or outside props appear. Every style uses the same round footprint and the same brush size; changing the style
  does not resize the brush. After placing, the preview hides until the cursor moves again and the seed shuffles
  automatically. City grid is an orthogonal street grid with blocks, boulevards and parks; Village grows from
  roads with plots, houses, fields and farmstead/chapel/lookout POIs and always has buildings at the minimum size;
  Industrial adds yards, rail, tanks and checkpoints; Combine uses Combine checkpoints, power nodes, bunkers and a
  Combine wall; Ruins degrades a grid into rubble; Xen is a rocky blockout that needs an art pass. Landscape and Xen
  generate hills on the full map, but their local patches flatten those levels onto the existing ground, so props
  and POIs never float in mid-air. Large patches warn when the brush count gets near the vbsp limits.
- **Map size** is explicit: the `Map 96 × 96` chip shows the playable area. In 2D, drag its gold edge handles or
  type a size in Map & mission; **Fit to route** sizes it round the route. Presets are **Small** 64, **Medium** 96,
  **Large** 128 and **Huge** 160 × 128 (the engine limit). 3D shows the same boundary as a low fence with corner
  posts, clips the scene to the playable area and draws a matching ground slab and edge skirt, so the map ends at
  the boundary instead of continuing into the surroundings. Custom resizing is deliberately 2D-only; the size
  presets work in both views.
- **Space** shows a walkability grid over the playable area: green open ground, amber narrow gaps, red blocked
  walls/buildings, plus a computed path for every route leg (green, amber at a chokepoint, red dashed with
  "No walkable path" when a wall blocks it). The legend appears only while Space is on. Hovering in 2D reports
  walkable/narrow/blocked and the distance to the nearest wall.
- **2D** is the plan. **3D** hides the editor chrome and shows the real map in the main perspective viewport with a
  mission overlay: place rings, pins, the route and distance labels, the playable boundary and, with Space on, the
  same walkability mask and path. Both use the same document and selection.
  **Scale** adds a 10 m grid, a 1.8 m person, a 4.5 m car and a 15 x 10 m building next to the selected place;
  **Game camera** looks at it from the game's RTS angle; **Frame route** fits the whole route.
- **Apply** writes the markers and generated flowchart into the open sketch (or places the kits, guards, targets,
  VIPs and any chosen Look brushes directly when the map has no sketch). **Play** applies and then runs the normal
  build and launch path.

Code: `src/gen/missionStudio.ts` (model, derived graph and markers), `src/gen/missionSpace.ts` (walkability grid,
clearance and route pathfinding), `src/gen/worldStyles.ts` (world-style sketches), `src/gen/areaBrush.ts` (local
patch generation and commit), `src/render/areaBrushPreview.ts` (the real-renderer brush preview),
`src/render/missionStudioOverlay.ts` (rings, route, labels, boundary, ground fit, space mask and scale props) and
`src/ui/missionStudio.ts` (the dialog). The 3D ground fit is a preview: it clips the rendered scene to the playable
bounds and adds a base slab, but does not crop the VMF.

## Mission creator (single player)

File → **Layout creator…** → kind **Single player**. It opens blank: ground and the player's Start. **Surprise me** and the mission templates are starters, not the way in. Built maps are named `sp_mission_<n>`.

The mission is one graph (`MissionGraph`, the flowchart's own data) seen three ways: the sheet and strip (where), **🔀 Flow** (what happens, the full flowchart) and **👥 Units** (the player's start). An objective is a place; its beat (Clear, Escort, Hold out...) is a preset, and a place can be anything the flowchart can say:

| On a place | Becomes |
|---|---|
| **Completes when** | the stage's winning transition: any of reach, destroy, destroy faction, troops, survive, lost, capture, build |
| **Branches** | extra transitions, checked before the next place on the route, to another place, Victory or Defeat |
| **When it starts** | the stage's actions: an input at a named entity, with a value and a delay |
| **Also placed here** | any kit (units, a wave, a message, a capture point...), placed at the place when the mission is applied |

Changes made in the Flow dialog are kept as edits next to the route (`StudioState.flow`: changed fields, stages of its own, stages taken out), so rerolling or moving places does not undo them, and a stage made in the flowchart shows in the strip under **Flow**. Starting a new draft (Surprise me, a template, Blank sheet) clears them. Code: `src/gen/missionStudio.ts` (`studioMission`, `reconcileFlow`), `src/ui/missionFlex.ts`.
