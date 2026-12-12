# Scatter props

Selection panel › **Scatter props** lays groups of props on brushes by rule, so a wall, a fence and the ground each get
the props that belong there. It shows for selected brushes, for faces picked in face mode (Shift+2), and for a selected
brush fence or wall. Pick a preset, set the amount, press **Scatter on N faces**. Once there are props, dragging
**Amount** lays them again as the slider moves (more amount only adds props: the ones already there stay), and the
whole drag is one undo step. **🎲 Reroll** lays the same preset out again with another seed. Applying again replaces what
an earlier scatter put on those faces; **Remove props** takes them away. Each is one undo step.

Code: `src/gen/propScatter.ts` (presets, classification and placement, pure), `src/edit/props.ts` (faces, obstacles,
entities, undo), `src/ui/propPanel.ts`. Tests: `tests/propScatter.test.ts`.

## What each surface takes

| Surface | How it is told | What goes there |
|---|---|---|
| **Floor** | faces up (within about 18°), at least 64 units each way | piles of litter, single bins and drums, rows, stacks |
| **Foot of a wall** | upright face at least 32 tall, ground found straight down from just outside it | stacks of crates, bins, rows of drums or boxes, barriers, a ladder or pallet leaned on it |
| **Fence** | a wall at most 24 thick and 160 tall | the same, 40% fewer; things lean on one side of it only; nothing mounted |
| **On a wall** | an upright face at least 96 tall | lights, signs, cameras and monitors at a height range the preset sets |

Faces covered by another brush, faces of tool materials and floors too small are skipped, as in dressing.

## How a group is laid

A preset is a list of rules: where (floor, foot of wall, on wall), how (single, stack, row, pile, lean), which models
with weights, and how often. The groups a face asks for are laid out for the largest amount, each with a priority; the
amount lets a share of them in, in priority order, and each prop is placed only where nothing else is. So a bigger
amount keeps everything a smaller one placed, and the layout depends only on the seed and where the faces are, never on
side ids: a rebuilt fence gets the same props again.

- **Against a wall:** the prop faces away from it with its back a few units clear, turned a little off square.
  Each model's facing is `MODEL_NOTES` (most face +x); the gap is measured from the model's real corners, so a
  prop turned on a diagonal wall still stands clear of it.
- **Stacks** put a second crate on the first, a little off centre; if the lower one cannot be placed neither is the upper.
- **Leaning** stands a flat model (pallet, ladder, sheet of metal) on its edge a few degrees off upright with its top
  on the wall.
- **Mounted** props go at a height within the rule's range, their back flat on the wall.
- **Keeping clear:** props keep out of every brush in the map except their own wall (tool brushes do not count), out of
  props already in the map (by their measured bounds) and out of each other (boxes shrunk by 1.5 units). A prop must lie
  inside the face: its ends over the wall, its corners inside a floor.
- **Limits:** at most 400 props a run (the panel says how many were left out); the map's entity limit is yours to watch.

Props are `prop_static` where the model allows it and `prop_dynamic` otherwise, solid (VPhysics). They carry
`she_props` (preset and seed) and `she_propface` (the side they were laid for), editor-only keys the compile strips.

## Cover and dressing

Props come in two layers, each with its own slider. **Cover** lays *compositions*: arrangements of larger pieces, 150–500
units across, that read from an RTS camera and work as cover. **Dressing** is the small props (wall details, clutter, and
the debris that gathers round cover). Cover goes down first and the dressing works round it.

| Composition | What it is | Cover |
|---|---|---|
| Barricade line | 3–5 barriers staggered along a line, a lane through it, cones or drums at the ends | low |
| Hedgerow | the same with hedges (Yard & farm) | low |
| Low nest | 5–7 low pieces on an arc, open on one side, a crate and drum inside | low |
| Container yard | 2–3 containers side by side with a lane, or in an L; one stacked and turned | high |
| Wreck | a vehicle (sometimes on its side) with barriers dragged round it and debris | high |
| Rubble pile | a heap of rocks or scrap with chunks fallen round it | low |
| Crate stack | a pyramid of crates (3, 2, 1) | low |
| Machinery | a generator or tank with pipes beside it and drums at its feet | high |
| Ruined wall | a broken line of wall pieces at different angles, rubble at the foot | high |
| Checkpoint | two vehicles slewed across the road, barriers behind them | high |

A composition is laid out from the real length and depth of the models it is given, so any model of the right role makes
a coherent group; a theme says which models play which role (`cover.roles` in `propScatter.ts`) and which compositions it
uses (`cover.comps`). Code: `src/gen/propCover.ts`.

- **Where:** open ground (the brush's ground probe, or floor faces), on a world grid of about one anchor per 352 × 352 at
  the largest cover amount, so the layout is the same wherever the brush is. Ground steeper than about 25°, or whose
  height differs more than 40 units across the group, gets none.
- **Lanes:** groups keep 96 units clear of one another and a third of that round every piece from brushes, so units can
  pass; entities that mark where units start or a point is held (`info_player*`, `info_start*`, `control_point*`) keep
  192 clear of all props.
- **Facing:** a group near a wall runs along it; elsewhere it turns by a random 15° step. Each is tried turned, mirrored and
  at right angles until it fits; a required piece that cannot go down fails that try, an optional one is left out.
- **A click with Cover on always lays one group**, from a finer grid nearest the cursor, when the layout has none under
  the circle. A group is never a single piece.
- **Debris:** the dressing amount sets how many small props gather round each group.
- Fences keep dressing only (they have no open ground).

## Modes: scatter, stamp, line

The Scatter props tool has three ways of working (the buttons at the top of its options):

- **◌ Scatter:** the circle brush above, for filling an area.
- **✚ Stamp:** click to place one group. Drag from the spot to turn it (5° steps, 15° with Shift), or press `,` and `.` to turn
  it 15°; `M` mirrors it. Its content depends only on the layout number, so turning or moving it shows the same group
  (Reroll or Space for another). A stamp near a wall starts out running along it. It is all-or-nothing: if a required
  piece has no room the ring turns orange and the options say why.
- **╱ Line:** drag a stroke, or click a start and then an end (the second click lays it). Shift keeps it straight (15° steps),
  Esc cancels, `M` puts the pieces on the other side. Linear groups (barricade line, hedgerow, ruined wall, checkpoint,
  container row) are laid out for the length of the stroke: as many pieces as it takes, following bends, a lane through
  the line now and then, cones or drums at the ends, debris beside it. A stretch that is blocked leaves a gap; the rest
  is laid. Lines are limited to 4000 units.

**Shape** (Any / Linear / Round) and **Group** (one by name) filter which compositions Scatter and Stamp may lay; a line is
always linear. Stamps and lines add to what is there (they do not replace); the preview is what they lay, and each is one
undo step.

## Presets

| Preset | Foot of walls | On walls | Ground |
|---|---|---|---|
| 🗑 Back alley | crates (stacked), bins, cardboard rows, drums, a pallet or ladder leaned | outdoor lights, signs, a payphone | litter piles, bins, drums |
| 🚧 Barricades & debris | concrete barriers in rows, haybales, crates, tyre stacks, leaned metal | warning signs | cinder blocks, tyres, cones, barricades, scrap |
| 🏭 Industrial yard | drums in rows, crate stacks, pipes, propane, generators, pallets leaned | floodlights, spotlights | drums, crates, pallets, tyres |
| ⬡ Combine outpost | Combine barricades, Combine crates | cameras, lights, monitors | barricades, crates |
| 🌾 Yard & farm | haybales, troughs, planters, carts, shrubs, a ladder | none | shrubs, stumps, rocks, logs |
| 🪵 Along a fence | shrubs and weeds, a pallet or ladder leaned, drums, bins, crates | none | litter |

Every model is one the editor has measured (`MODEL_BOUNDS`); a test checks that every model in every preset is.

## Fences

A selected brush fence or wall has the same section. The fence keeps the preset, amount and seed in its spec (the 14th
field of `she_fence`, after the dressing and the break) and lays them again after every rebuild, after the break and
the dressing: props whose faces are gone are removed first. Removing the props from a fence is **Remove props**.

## The brush

The Scatter props tool (rail) paints with a circle. The layout is **fixed over the map**: for a seed and preset every
place has the same groups however the circle is moved, and the brush only decides which of them are laid. So the
preview (the real models in the spot they would stand, with boxes) is exactly what a click lays, and dragging lays more
of the same layout without doubling anything. Floors come from asking the world for the ground (any brush or
displacement within a short drop of the clicked height; slopes steeper than about 25° get nothing), walls from the
brushes under the circle. The ring turns orange and the options say so when nothing fits. Props already in the circle
are replaced, except what the same drag has laid. Space gives a new layout (and lays it again if props were there), Enter
lays at the cursor, Shift+A selects, Delete removes under the brush.

## Not yet

- Corners (props that fill the angle where two walls meet) and doorways kept clear.
- Keeping paths clear for units: props check brushes and props, not the navigation.

## Settle and Nudge

Two more modes of the Scatter props tool (7), for any prop in the map, placed by hand or scattered
(`src/gen/seat.ts`, `src/edit/seating.ts`). Drag the radius brush over props, or use the buttons on a selection.

- **Settle** seats each prop by the base of its model, not its middle. Trees, stumps, posts, lamps and signs (told by
  the model's name) stay upright and sink until the downhill edge is in the ground; other things lie along the slope. A
  prop already tipped or leaning only moves up or down. *Extra sink* pushes them further in.
- **Nudge** turns, shifts, leans and sinks each prop a little, once per stroke, keeps it out of walls and other props,
  and seats it again. *Vary skins* picks a random skin where a model has several.
- **Left alone:** props hung on a wall, and props locked with **Lock selection**. A prop stacked on another goes where
  that one goes.
- **Check all props** lists those with part of their base in the air or sunk far in; click one to go to it.

Ground means brushes and displacements: a prop is not seated onto a rock or slab that is itself a prop, unless it was
already resting on it. Upright or lying is judged from the model's name, so look over unusual models.

