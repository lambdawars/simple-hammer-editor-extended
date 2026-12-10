# Generating whole maps

Two ways to make a complete, compilable map, both in the top bar's **File** menu: **Sketch…** draws the map from above in layers and
can be redrawn and regenerated, **Generate map…** paints or rolls a coarse layout. Both add the terrain,
buildings, roads, props, markers, lighting, sky shell and map boundary, so the result passes every compile check
without fixes. Code: `src/gen/sketch.ts`, `src/gen/layout.ts`, `src/ui/sketchDialog.ts`, `src/ui/generatorDialog.ts`.

![The Sketch dialog, Features layer](../screenshots/readme-sketch.png)

## Sketch

A 2D painter on a grid of 128-unit cells with brush, rectangle and fill tools, brush sizes, mirror or rotational
symmetry and undo. Left drag paints, right drag erases. The sketch is saved next to the map as
`maps/<name>.sketch.json` and reopens with it.

| Layer | Paints |
|---|---|
| Height | Levels 0 to 4 (level height configurable, default 128). Level changes become cliffs; **Ramp** cells turn a step into a walkable slope. |
| Surface | Grass, dirt, road, cobble, rubble, blended into the terrain. Where lawn or dirt meets paving, a low stone edging runs along the boundary with leaves and dirt over it (`surfaceEdges.ts`). |
| Features | Buildings (on their cell's level), trees, walls, debris, cars. |
| Detail | Building quality per block: High, Medium or Filler (see [buildings.md](buildings.md#quality-and-the-t-junction-budget)). |
| Markers | Mission start, multiplayer start, capture point, scrap, unit groups and waves, placed with the [mission kits](../mission.md#kits). Overrun wave spawns (facing the centre) and the Overrun manager are placed as the New map Overrun template places them. |
| POIs | Points of interest at a rotation (see [points-of-interest.md](points-of-interest.md#in-generated-maps)). |
| Shapes | Free shapes over the cells (below). |

**⚙ Generate 3D map** builds power-4 displacement terrain (32-unit vertices: cliffs stay sharp, ramps become smooth
surfaces between the levels round them). Sketch maps add playerclip over raised levels, because the game's spawn
camera traces down to playerclip.

### Map options

The Map section sets the theme (city or rural), size, level height, floors, architecture, interiors and building
detail, and:

| Option | Effect |
|---|---|
| Block size | the size of building blocks the building areas are cut into |
| Yards | *Sheds*, or *green*: the open lots behind buildings become lawns with trees, benches, a bin and a playground or parking spot (`yards.ts`) |
| Open courtyards | the share of ring sides left open onto the street |
| Streets | *Classic*, or *Sofia*: wider pavements on streets of 512 and up, cars parked along the kerbs, bollards at the corners |
| Street look | a street material set and a row per part (see [roads-powerlines.md](roads-powerlines.md#street-materials)) |
| Building detail | *High everywhere*, or *auto*: High near markers and POIs, Medium further out, Filler elsewhere |
| Surroundings | what fills the band outside the playable area, for the map and per side (below) |

**Lay out street grid** replaces the building areas with blocks of 11 cells between 4-cell streets, an 8-cell
boulevard every third street and parks in about 15% of the blocks, and sets the Sofia options with auto detail.

### Shapes

The Shapes layer draws over the cells (`sketchShapes.ts`):

- **Street**: click points (half cells), Enter or a double click finishes. Width, pavement and a bend radius, so a
  street can be diagonal or curved. Built by the road code with the map's street look.
- **Railway**: tracks and a bend radius; a ballast bed with rails that runs on out of the map.
- **Area**: click an outline (kept convex), or **Round area**: drag a rectangle for the ellipse inside it, in grass,
  dirt, paving or rubble. Areas get the stone edging and leaves along their outline.
- Right-click removes a shape, Escape drops the one being drawn.

Buildings follow the shapes: the streets and areas over a block are stored on it, and its lots are trimmed along
them, so buildings get slanted fronts along a diagonal street and faceted fronts round a round square. Walls along a
cut are street walls (doors, shop fronts, cables). Props and trees on cells under a shape are left out.

![In game: a round square with its lawn, made with the Shapes layer](../screenshots/shapes-game-square.jpg)

## Battlefield layout

The Sketch dialog's **Battlefield** section replaces the sketch with an organic capture-point layout instead of a street grid (`src/gen/battlefield.ts`): two spawns, twelve flags chosen so both teams see the same distance profile, irregular convex capture areas (rotated rectangles, some with a cut corner), curved roads (spanning tree plus loop-closing edges) and one building kit per area. The result is an ordinary sketch, so everything else (terrain, buildings, markers, surroundings) is built by the normal generator and can be painted over afterwards.

- **Central pit**: the middle becomes a lower level with causeways where roads cross it.
- Uses the sketch **Seed**. Use 96 or 128 cells for the scale of the shipped maps.
- Headless: `node --experimental-transform-types scripts/battlefield-test.mjs village 1 128 [pit]`.

### Staged workflow (toolbar: ◎ Battlefield)

A separate dialog plans the layout in stages, with a plan view that updates as you change things; it doesn't alter the Sketch or Generate dialogs.

1. **Capture points** (built): map size in metres with the two HQs drawn to scale and a scale bar (one unit is 19.05 mm, so even the largest map is about 312 m across); twelve flags and two spawns. Drag flags and spawns, right-click a flag to lock it, reroll the rest, compare six variants as thumbnails, and watch the balance readout. Flags are tinted by the nearer spawn, gold where both are about equally far. **Continue** builds areas, roads and a building kit per flag, and opens the result in the Sketch dialog.
2. **Territories** (built): Continue keeps every flag where it is and builds a territory round each, like a Counter-Strike area rather than a circle: rectangles, cut corners, trapezoids, pentagons, octagons, each different. Every side is drawn by what marks it: wall, a row of buildings, low rubble, or open. Gates (open sides) sit where roads come in. Click a side to cycle it, click a territory to reshape or resize it, and set how enclosed the territories are overall. Walls, buildings and rubble become sketch features, and roads leave gaps in them.
3. Between the territories: features that break up empty ground. Planned.
4. Theme last. Planned.

### Singleplayer mode (Battlefield → 🎯 Singleplayer)

The same staged workflow for a mission instead of a skirmish (`src/gen/missionLayout.ts`, `src/ui/missionLayoutDialog.ts`); the annihilation planner is unchanged, and the two dialogs switch with the **🎯 Singleplayer** and **⚔ Annihilation** buttons in their headers.

1. **Route**: a chain of areas from one edge of the map to the other. Each has a job: *Start* (the player's squad), *Capture* (a guarded flag), *Compound* (walled, gates where the route enters, guards to clear), *Defence* (hold for a set time against waves), *Extraction* (reaching it wins), plus optional *Side areas* with scrap and a few guards. Drag an area to place it by hand (it stays put on a reroll); click one to change its job.
2. **Areas**: the territory planner gives each area its shape and sides (click a side to cycle it). Compounds are closed in, defences stay open, and each defence gets two purple **enemy lanes** with a spawn point outside the area.
3. **Mission**: enemy type (Combine, zombies, mixed), defence length and wave size, and a one-line-per-area preview of the mission.

**Continue to sketch** builds the sketch (terrain, roads, walls, gates) with mission markers: `sp_start` and its squad, `capture_point`s, `combine`/`zombies` guard groups named `a<n>_guards`, `combine_wave` markers named `a<n>_wave_<1|2>` (disabled, ordered towards their area through the wave kit's Goal offset X and Y), and scrap. It also attaches a **draft mission flowchart** to the sketch: one stage per job (capture: *Capture*; compound: *Destroy* its guards; defence: *Reach*, then *Survive* with the lane waves enabled; extraction: *Reach* then victory), defeat when the player's units are all dead, and the first stage as the briefing. Generating the map loads it into Mission flow, where everything can be edited; regenerating the same sketch keeps a flowchart you have edited. The map is renamed `sp_untitled.vmf` when it has no `sp_` name, so it compiles as a mission; then use Mission panel → Apply standard relations.

**Four ways in.** The dialog opens on a start screen (⌂ Start in the header goes back to it):
- **A ready route**: pick a recipe (assault, rescue, hold out...) and edit from there (the flow above).
- **An idea of the mission** (`src/gen/missionObjectives.ts`): write the objectives in the order the player meets them (take a flag, clear a compound, destroy, hold, rescue, reach, optional side job). Objectives next to each other with the same group number can be done in any order (all, any one, or a number). The places on the plan follow the list live.
- **A sketch**: needs a sketch in the editor. The plan is drawn over the sketch and **Continue to sketch** adds the mission markers and draft flowchart to that sketch without touching its terrain; applying again replaces the earlier tool markers (`Sketch.missionFrom`).
- **A finished map** (`src/gen/missionEntry.ts`): needs a map open. The built area becomes the frame (`frameFromExtent`), you place points over a picture of it, and **Apply to the map** adds the start, guards, flags and scrap at the ground height and a draft flowchart in world coordinates (`translateMission`); nothing else in the map is regenerated. Build and play then skips map generation.

On a sketch or map the Areas tab is off (the layout is not the tool's) and the setting only names places.

**Editing one area** (Areas stage, click an area to select it): *Shape*: drag its white corners, Shift+click a side or press **+ Corner** to add one, right-click a corner to remove it (it stays convex, with its middle inside). A hand-shaped area keeps its outline when others are reshaped or rerolled; **Back to generated** undoes it. Other areas may still shift to make room. *Job*: change the role without going back to the Route stage. *Goal*: the objective text and the message shown when its stage starts, and per role the hold time and wave size (defence), guards and capture time (capture), or guards (compound, side area). Anything left empty uses the generated text or the map-wide value.

**Detailed goals** (Areas stage, below an area's Goal; each part is a collapsible section, code in `src/ui/missionAreaPanel.ts`):

- *Objectives*: a list per area, each a type (capture the flag, clear the guards, reach, survive, destroy or protect a target) with its own text; several can be required together or any one of them. A **protect** objective fails the area if its target dies. In a side area they are optional bonus goals.
- *Events*: enable or disable a wave or guard group, send an input to anything named in the map (a door: Open), show a message, unlock an upgrade or play a scene from the Cinema panel (see [cinematics.md](../cinematics.md#scenes)), either as the area starts (after a delay) or when it is done. Inputs and messages become the stage's actions and messages.
- *Enemies* (guard groups with their own unit types and counts) and, for a defence, *Waves* (unit type, extra size of later lanes, seconds between lanes).
- *Targets*: units you place so objectives can point at them (a prisoner, a gun). They show as diamonds on the plan and can be dragged.
- *Limits and failure*: a time limit and what a failure does: lose, press on to the next area after a message, or call friendly reinforcements and start the area again. Losing every unit always ends the mission.
- *Upgrade / Reward*: which upgrade an area unlocks (default: the next in order), or a side area's reward when its bonus goals are done (an unlock and a message). A side area with objectives becomes a bonus branch in the flowchart that the player can skip by moving on.
- **Open this stage in Mission flow** (after the map is generated) jumps to the area's stage. The Mission stage adds a briefing and closing message, a **Stages and checks** outline (click a line to edit its area) and the flowchart checker run on a stand-in for the map.

**The route view** (Route stage) shows each point at its real size: a dashed *footprint* (the shape the area would get, with building bands, walls and rubble on its sides), a filled *objective zone* circle, 10 m wide streets between the points with their distances in metres and the time the squad needs to walk them (a basic rebel's 224 units a second, 4.3 m/s, with 15% added for bends; a medic is a little slower and a heavy much slower, so a mixed squad walks at its slowest unit), the route's total in the panel, the goal icons under each name and the squad of six at the start. Click anywhere in a footprint to select it and drag to move it; drag the square on the selected circle to resize its zone (the capture radius and the box the squad must reach; *Default* undoes it). **Show scale** adds a box with a person, a car, a 15 × 10 m building and a 10 m street at the plan's scale.

**Start from** (top of the Route stage, `RECIPES` in `src/gen/missionPoints.ts`) lays out a whole route to change: *Blank* (a start, a checkpoint and the exit), *Assault*, *Rescue*, *Raid*, *Hold out* and *Escort*. Every point is an ordinary template point, so it can be moved, removed or given other goals; the points keep their roles and goals through **Suggest a layout**, which only moves them.

**Map bounds** (Route stage, `src/gen/missionBounds.ts`): the playable width and height, from the presets (Small 64, Medium 96, Large 128, Huge 160 cells) or typed in metres, in steps of 16 cells (32 to 160), so the map need not be square. The plan shades what is outside and draws a dashed edge; points, enemy lanes and area shapes stay inside. **Fit to route** sizes the map to hold the route with a 60 m margin and centres the route in it. Underneath, the layout is built on the square that holds the map and then cut down round the middle, so everything keeps its place in the world. The biggest maps build slowly; a bounded map of 160 × 96 cells with a built-up style makes thousands of brushes, so check that it compiles.

**Routes that are not a chain** (`src/gen/missionGraph.ts`): every route area has an optional `needs` list (earlier route areas) and, with several, a `join` rule. With no list an area waits for the one before it, so existing routes are unchanged. In the Route stage the area card has **Opens after** chips: tick two areas that follow the same one to make a fork, and an area that follows both is the merge, with **All of them** (do every branch, in any order) or **Any one** (the player picks a way). The plan numbers steps with letters for the ways of a fork (1, 2A, 2B, 3), draws an arrow on each link and says the structure in words; Length shows the longest way and the fastest. In the draft flowchart a choice becomes a stage that goes to whichever branch is entered first (the others are skipped) and joins again; an all-of part becomes one hub stage that asks for every branch and is done when all of them are, so a hold (which needs its own stage) or a chain inside it is done after the others, and the checks say so. A way out that never merges back is reported and built as a chain. Side areas still hang off the route as bonus stages. The flowchart engine runs one stage at a time, which is why parallel work is a hub with an all-of condition rather than separate stages. Three recipes use this: **Two ways in** (flag or compound, either way to the same defence), **Three targets** (flag, compound and target in any order, then a hold) and **Open district** (a flag, then three jobs in any order, then a hold and the exit). A recipe carries its links (`Recipe.links`), and `fanBranches` spreads the ways of every fork out across the line between the area they leave and the one they join, both when a recipe is laid out and when **Suggest a layout** moves the unplaced areas, so a fork looks like a fork; areas placed by hand stay where they are. Suggesting a layout keeps the links, and changing the number of route areas clears them. **The link tool** (Route stage, Add points, Link areas): **↔ Opens after** drags from one area to another; the later one (by number) opens after the earlier. An area that still follows the one before it is moved to follow the dragged one (that makes a fork), one that already has its own list gets it added (that makes a merge). **🛣 Extra road** drags a road between any two areas (a side area too) that changes nothing about the order, for a flank or a loop (`MissionOptions.extraLinks`); it is drawn dashed on the plan, built as a street, and the between-the-areas filler keeps clear of it. Walking time is already a straight line between areas, so an extra road does not change the estimate. Right-click a link or a road to remove it (an area has to keep at least one link to follow). Both follow areas that are inserted or removed, and a recipe or a change in the number of route areas starts without extra roads. A new check says when one way of a choice is far easier than the other, since most players will always take it. **At least N of M**: an area that follows three or more ways can take **Some of them** (`MissionArea.count`, "At least 2 of 3"). In the flowchart that is the same hub as all-of with the new optional `count` on the `all` condition (the counter stops at N; the flowchart panel has an "At least" field, the description reads "at least 2 of: …", the simulator and the checker know it); the estimate walks the N costliest ways for the longest figure and the N cheapest for the fastest. **Weaker finale**: a side area can be told that finishing it switches off the last lane of waves of the last hold (a `disable` event on `a<n>_wave_<lane>`, set with the **When it is done** chips in the side area card, `setWeakensFinale`); a side area's "when finished" events now fire as its reward stage starts (they were ignored before). Recipes: **Two of three** (any two of a flag, a compound and a target), **Gate and key** (a compound that guards the gate and a relay that opens it, both needed before the hold) and **Optional help** (an assault whose side area, when cleared, gives the last defence one lane of waves less). The gate and key recipe is a fork with a merge, so the "gate" is a required step rather than a locked door: the map has no door to lock.

**Setting, places and the blockout** (`missionPlaces.ts`, `missionBlockout.ts`, `missionGuide.ts`, `missionSetPieces.ts`): the plan starts abstract and gains space as it is designed. A **Setting** (village, town, city, industrial, countryside, ruins; `MissionOptions.setting`) names every place (`MissionArea.name`, a pool per role), gives it a kind of **place** (`MissionArea.place`: a farmhouse, a warehouse, a square, a tower...) and sets what is between the areas, the architecture, the ground and the floors; a name or place set by hand is kept when the setting changes. Places with a building put a **landmark** in the area's plot, clear of the objective zone, painted into the generated sketch (heights are still the map-wide floors, so a tower is a narrow lot, not a taller one). **Plan / 🏘 Blockout** over the canvas switches the same plan to a model (oblique view: buildings, walls, ring buildings, rubble and trees stand up, in the setting's colours, with place names and icons), editable as before, and **▶ Walk the route** walks the squad along it at ten times speed with the camera following. **Next** at the top of the sidebar says the one most useful thing to do (fix a problem, pick a setting, give a place a goal, choose what is between, lengthen, then "looks ready") with a six-step progress line and a button when there is something to press; **Proof** in the Ready block plays the flowchart through by itself (taking the way that goes on), checks every stage can be reached and that nothing leads nowhere, and **Build and play** asks before building when the check finds something. It proves the flow and the layout, not a unit walking the built map. **Set pieces** (checkpoint, prison yard, sniper nest, supply depot, last stand, farm raid) drop a ready place with its goals, place, size, shape, sides and briefing in one click, and **⭐ Keep as a set piece** saves any area of yours in this browser. Recipes now start without overlapping areas (`separateAreas` nudges them apart).

**Zone presets and the calmer sidebar** (`src/gen/missionZones.ts`): select an area and three rows of chips shape it in one click. **Size** (Small about 28 m across, Medium 48 m, Large 76 m) scales the current outline and keeps its shape; **Shape** (Square, Wide, Tall, Round, Cut corner, Wedge, or Reshape for another generated one) replaces the outline with a ready convex one at the current size; **Sides** (Open, Walled, Rubble, Buildings) sets what the sides are made of, keeping the sides where a road comes in open as gates (Open opens them all). The presets are stored as hand-drawn outlines (`TerritorySettings.polys`), so corners can still be dragged afterwards and **Auto** goes back to the generated shape. They are shown in both the Route and the Areas stage. The Route stage sidebar was shortened: Map bounds, Route and View are cards that start folded (with a one-line summary), the long hints became short lines or tooltips, the Checks and Next sections are one "Ready?" block, and the separate Mission type row was removed because it only changed the role mix of **Suggest a layout** and the Escort civilian; a recipe now sets that (the option itself is unchanged).

**Between the areas** (Areas stage, `src/gen/missionBetween.ts`): what fills the space outside the areas. The generator builds the areas themselves; this adds buildings as lots of 3 to 6 cells with a gap round each (*Neighbourhood* and *Dense city* instead lay aligned blocks on a street grid, 7×6 cells with 3-cell streets and 8×8 with 2-cell streets, the streets painted as road and kept free of trees), rubble, single trees and woods, and sets the ground between. Styles: *Open ground*, *Scattered*, *Neighbourhood*, *Dense city*, *Ruins*, *Woodland* (or *Nothing*, bare ground as before). Sliders set the building share and the trees; floors, building style (the sketch's architectures) and ground (grass, dirt, paving) can be changed too, and floors and style apply to the whole map. Lots and trees stay clear of the areas, the roads and enemy lanes, and three cells in from the edge, and the plan previews them in grey and green with the same seed the map uses. **Detail** sets how detailed the between buildings are: *Plain* (the default, painted as the sketch's filler quality, whatever the distance to the action), *Medium* or *Full*. This matters for the engine: a neighbourhood of fully detailed buildings on a 96 × 160 cell map came to 14,700 brushes and vbsp refused it (`MAX_MAP_BRUSHSIDES`), while the same map with plain buildings is 4,300, as many as the garden district, which compiles. The section shows an estimate (**Build size**, about 0.55 brushes a plain building cell, 1.7 medium, 4 full) and warns above about 6,000. The filler is also capped at 2,000 building cells (`BETWEEN_CELL_CAP`): on a 96 × 160 cell map 3,270 cells failed in vrad after ten minutes, 1,786 compiled in 385 s, and the capped Neighbourhood (2,217 building cells with the areas', 3,474 brushes) compiled in 488 s, against 219 s with nothing between the areas. Maps bigger than 128 × 128 cells get no filler buildings at all: 160 × 128 compiled in 270 s with nothing between the areas, but vrad crashed (exit 3, while lighting static props) with the dense city at 2,183 building cells and again at 1,159. The map area is also limited to 160 × 128 cells, because 160 × 144 and up passes the engine's displacement limit (vbsp `MAX_MAP_DISPINFO`). Compiled and working at 96 × 160 with the Rescue recipe: Dense city 417 s, Ruins 353 s, Woodland 488 s. The Build size note says when the cap applies, and the build panel says why a compile failed in plain words when it can.

**Checks** (Route stage, `src/gen/missionChecks.ts`) lists in plain words: a point outside the map or an area sticking out past the edge (with **Fit map**), areas overlapping, a point with no goals, points less than 22 m apart, a start and exit close together, a mission under 2.5 minutes, and a narrow map. Clicking a line selects the point.

**Add points** (Route stage, `src/gen/missionPoints.ts`): pick a type (*Capture*, *Compound*, *Hold*, *Rescue*, *Destroy*, *Checkpoint* or *Side area*), then click the map to place it. The type sets the role and the starting goals; a faint preview shows the route as it would run through the point. A point goes into the leg of the route it adds the least walking to (or the leg you click on), and a side area goes at the end; the start stays first and the exit last. Right-click a point, or press Delete, to remove it (the start and the exit stay; a route keeps three points at least, ten at most, and three side areas). Esc stops the tool, Ctrl+Z undoes. Points you place count as placed by hand, so **Suggest a layout** (the old *Reroll route*) keeps them and redraws only the rest. Area numbers in names (`a4_wave_1`) and the territory settings follow an insertion or a removal, so goals, events and hand-drawn shapes stay with their areas.

**Length** (Route stage) shows the estimated mission time as a bar of walking and goals, with the total. Walking uses the squad's speed over the legs; a hold or survive goal and a capture are exact, while clearing guards (5 s each) and destroying a target (10 s) are guesses; briefings and scenes aren't counted (`src/gen/missionTime.ts`). Set *Aim for N minutes* and **Fit holds** stretches or shortens the hold goals to match (adding a Hold to a middle point if there is none), and reports what is still missing when the holds hit their limits (30 s to 30 min). Walking is the smaller part: crossing a Large map edge to edge takes about 73 s, so a long mission comes from holds, waves and fights, not from the route.

**▶ Build and play** (Mission stage, next to *Continue to sketch*) goes from the layout to the game in one click: it builds the 3D map, compiles it as *Compile & test* does (fast quality, with the navmesh) and launches the game, in a small panel that shows the three steps and the tool messages that matter (`src/ui/playNow.ts`). The map is installed under its own name, `sp_untitled` unless you named it, replacing an earlier build of that name. The compile can't be cancelled from the panel. Use *Compile & test* for the pre-flight checks and the options.

**Goals** for the selected point are chips with an icon and a text, each removable, and one-click buttons to add more: *Capture* (a flag in the zone, made even in a compound), *Clear* (guards; an area with none gets four), *Reach*, *Hold* (the defence time), *Protect* (a friendly unit as a target) and *Destroy* (an enemy target). They start from the role's default and add to it, so one point can have several. The Areas stage's *Objectives* section edits the same list in more detail.

**Mission type** (Route stage) changes the jobs and what the draft asks of the player: *Assault* (flags, compounds, one defence), *Escort* (a named civilian `vip` walks with the squad; every stage leads to defeat if they die), *Timed push* (each leg gets a time limit from its distance, ending in defeat; a draft to tune), *Raid* (compounds only) and *Hold out* (one flag, then defences).

**Upgrades** (Mission stage, on by default): the first stage locks shotgun, frag grenades, AR2 and steady position for the player, and each later stage unlocks the next one with a message, as ability gates in the flowchart. They are ordinary gates, so edit or delete them in Mission flow. Not tried in game yet.

Headless: `node --experimental-transform-types scripts/mission-layout-test.mjs <seed> <cells>`.

## Surroundings

Maps don't end in a void at their edge. **Surroundings** (`surroundings.ts`) fill a 2048-wide band outside the
boundary, one style for the map and another per side if wanted:

- **City**: streets that reach the edge run on out, and the blocks between them get two rows of plain filler
  buildings, 4 to 7 floors along the edge and 7 to 11 behind (the skyline).
- **Hills**: terrain rising up to 1100 away from the edge with rolling bumps, grass with dirt patches higher up,
  pines and leafy trees.
- **Combine wall**: the wall clusters City16 is closed with, overlapped outside the edge, the filler skyline behind.
- **None**: a 512-unit apron.

The buildings are one `func_brush` and the walls and trees are props, so none of it uses vbsp's t-junction budget.
An NPC clip round the playable area keeps units in where streets run on out, the sky shell moves out with the band,
and everything beyond the playable area uses lightmap scale 64 to keep the BSP's light data small.

![In game: the Combine wall closing the view past the north edge](../screenshots/surround-game-north.png)
![In game: grass hills past the east edge](../screenshots/surround-game-east.png)

## Generate map

Paint a coarse layout on a grid of 256-unit cells (ground, road, high ground, buildings, enterable houses, trees,
player base, control point, scrap) with rotational or mirror symmetry, or roll a random two-player layout. Then:

- displacement terrain over the whole map: high-ground cells become smoothed plateaus, roads and bases are blended
  into the ground texture (grass and dirt for rural, concrete for city);
- buildings on building cells, village houses (countryside) or slum shacks (city) on house cells, trees in forest
  cells, bushes and rocks or cars, lamps and barriers along the roads;
- player starts with their RTS camera spawns, control points with capture areas, scrap markers, sun and fog;
- a number of mirrored points of interest, and scenery outside the playable area.

Random rural layouts get a few hamlets of village houses.
