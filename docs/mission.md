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

The screen is built so that it needs no tutorial: a line under the toolbar always says what to do next, with the button that does it (steps ① Start ② objectives ③ Extraction ④ Apply). Start is selected when the creator opens, labelled "your units begin here", and its units are in the inspector. The left panel is a palette of objective types (pick one, then click the map; a ghost of it follows the pointer); the terrain tools are put away behind **🖌 Terrain**. A first-use card offers *Build it myself*, *Surprise me* or a template. The order of the mission is drawn on the map as arrows (Start → objectives → Extraction), with branches dashed.

The mission is one graph (`MissionGraph`, the flowchart's own data) seen three ways: the sheet and strip (where), **🔀 Flow** (what happens, the full flowchart) and **👥 Units** (the player's start). An objective is a place; its beat (Clear, Escort, Hold out...) is a preset, and a place can be anything the flowchart can say:

| On a place | Becomes |
|---|---|
| **Completes when** | the stage's winning transition: any of reach, destroy, destroy faction, troops, survive, lost, capture, build |
| **Branches** | extra transitions, checked before the next place on the route, to another place, Victory or Defeat |
| **When it starts** | the stage's actions: an input at a named entity, with a value and a delay |
| **Also placed here** | any kit (units, a wave, a message, a capture point...), placed at the place when the mission is applied |

Changes made in the Flow dialog are kept as edits next to the route (`StudioState.flow`: changed fields, stages of its own, stages taken out), so rerolling or moving places does not undo them, and a stage made in the flowchart shows in the strip under **Flow**. Starting a new draft (Surprise me, a template, Blank sheet) clears them. Code: `src/gen/missionStudio.ts` (`studioMission`, `reconcileFlow`), `src/ui/missionFlex.ts`.

## Zoom, scout routes and defences

- **Zoom and pan the sheet.** The mouse wheel zooms about the pointer (the `＋ −` buttons and `⤢` fit-the-map sit top right of the sheet). Drag empty ground to pan, or hold the middle button anywhere. A ruler bottom left reads in map units and metres, and the chosen objective shows its true footprint as a dotted ring. While painting terrain with the brush or rubber, the wheel sizes the tool instead (Ctrl+wheel zooms).
- **Scout points** are a route from the objective: 1 → 2 → 3, drawn in full only for the chosen objective. Drag a point to move it, right-click to remove it, *Scatter* to reset them, or *Place on map* to click them down one by one. They move with the objective when it is dragged.
- **Units are chips, not dropdowns.** Each unit is `Name × 3 − ＋`; click the name to swap the unit. The likely units are one-click `＋` buttons, anything else is under *More…*.
- **Attack waves** (Hold out) are cards in arrival order: unit, size and the time they arrive (steps of 10 s), plus a `＋ Wave` card. *Come from* sets where the waves appear and *Defend* adds up to six points they march to, one after another; both are placed on the map and can be dragged there. Not yet checked in the game: how the waves path to a defend point, and losing when a point falls (the game has no condition for that yet).

## Less on screen, more on the map

- The map carries no instructions: the line above the sheet says what to do next. Start is one ring with a short label.
- The chosen objective shows its true-size dotted ring with a handle: drag the handle to resize it. A small bar beside it removes it (🗑) or draws a branch (⤳ Branch, then click the objective it can lead to; the condition is edited under More options → Branches).
- The inspector opens on the name, type, guards and waves. Everything rarely needed (position, your own win rule, branches, timed actions, extra units, optional objective, radio lines) is in one **More options** drawer, which opens itself only when something in it has been changed.

## One badge, one Goal card, units on the map

- An objective's type shows once in the inspector, as a badge (icon and name) with **Change**; the eight-button strip opens only then. The left palette is only for adding.
- The **Goal card** replaces the old "What happens" box and the Win/Fails line. It says in plain words, using the objective's own name, what wins (🏆), what finishes it and leads on (✓), and any loss it adds of its own (💀). "All your units are lost" holds for every objective, so it is stated once, under Mission ▾ → Settings.
- Past about 220% zoom the sheet shows the units: your squad at Start, the defenders ("GUARDS") at each objective, and each wave at its source. Blue dots are friendly, red are hostile, with the unit name and count. They are coloured dots, not unit pictures: the editor has no unit icons, only models.

## Triggers on the objective, and exact spawns

- The top of an objective's inspector is a strip: **▶ Starts** (when the objective before it is done, as a link to it), **✓ Done** / **🏆 Win** / **💀 Lose**. There are no Where / Completes when / Branches / When it starts folds any more.
- Everything extra is a visible card (↪ Branch, ⚙ Switch something, a placed kit, 📐 Position and size, ◇ Side objective), each with its own ✕. One **＋ Add to this objective** menu adds them in plain words; nothing is added until it is chosen.
- Hold out waves say they start when the objective does and each wait their own time; a bar under the cards shows the waves along the hold. ("Start when the previous wave is cleared" is not offered: the mission engine only fires a wave on a timer.)
- On the map the chosen objective shows "⚡ starts when … is done", its own arrows stay bold and the others fade.
- Units are dots at the exact spawn point (guards at `guardSpawn`, waves at the wave source, your squad at Start), one dot per unit up to 10 per kind with a ×n badge. Names, and each wave's wait, show for the chosen objective once zoomed in; other objectives show dots from about 220% zoom.

## Enemy groups, typed counts, one legend

- **Enemies on the map** (left palette): Patrol, Combine squad, Elite team, Hunters, Strider, Zombie horde, Poison pack, Antlion swarm, Antlion guards. Pick one, click the map; the group is made of real game units and stays editable. An enemy group's inspector has the same kinds as buttons, and an objective with no defenders can start from one too. The list is `ENEMY_PRESETS` in `src/gen/missionStudio.ts`.
- Counts are typed (1–999), not stepped; a wave's wait is in seconds.
- On the map, units are dots with a ×n badge. The words (which units, when each wave comes, when the objective starts) are in one legend card at the bottom right for the chosen objective, so nothing overlaps at any zoom.

## The palette: a few big tiles, the rest on request

Objectives show Capture, Clear, Hold out and Escort as large icon tiles; Scout, Retrieve, Sabotage and Escape are under **More objectives**. Enemies show Patrol, Combine squad and Zombie horde as icon tiles; the rest (and a blank **Custom** group) are under **More enemies**. Extraction sits under its own Route heading. The "optional side objective" choice is a small checkbox under the objectives.

## Look and icons

Enemy groups use the game's own unit portraits (`materials/vgui/combine/units/…`, `vgui/antlions/…`; the zombie groups borrow the headcrab launch icons, as the game has no zombie portrait), loaded through the same VTF decoder as the material browser and printed as stencils on paper plates. The Mission creator is styled as a Resistance briefing room: concrete-and-olive panels pinned with masking tape, typewriter headings, square stamped tiles and the field sheet taped to the wall. The styling is the last block of `src/style.css`, scoped to `.mission-studio`.

The look follows the in-game paper maps (`references/map`): cream stock with a double border and masking tape, red marker headings and rings, typewriter and serif type, pinned on stained planks under a warm lamp. The last two blocks of `src/style.css` carry it; the colours are `--rs-*` variables on `.mission-studio`.

## Blackboard and survey sheets (current look)

The Mission creator is a chalkboard with survey sheets taped to it. Assets are in `public/ui/resistance/` and were cut from the generated sheets in `references/map/style` (ink and red marks keyed to transparent PNGs, tape keyed from magenta): `board.jpg` (backdrop), `paper.jpg` (sheet texture), `box*.png` (drawn outlines used as `border-image` for tiles and buttons), `red*.png` (marker rings and marks; `red03` circles the chosen tile), `w-*.png` (hand-lettered headings), `chalk*.png` (chalk boxes for the toolbar and stage strip), `tape*.png`. Text uses the system handwriting font (Ink Free, falling back to Segoe Print). Survey is the default sheet look. The CSS is the last block of `src/style.css`, scoped to `.mission-studio`.

**Update:** the backdrop is now a cork board (`cork.jpg`; `wall.jpg`, the plank wall, is kept as an alternative); the toolbar, step row and stage dock are strips of paper with the actions written on them with survey paper pinned on it, and the objective icons are hand-scribbled pen-and-crayon field marks (`i-<objective>.png`, shown by `beatMark` in `src/ui/missionStudio.ts`).
