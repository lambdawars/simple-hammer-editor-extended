# Scatter props

Selection panel › **Scatter props** lays a few composed sets of props on brushes, the way the Lambda Wars maps dress
their walls and yards: a row of crates with one stacked on it, two drums and a third lying, beds side by side, a table
with its chairs. There is clear ground between the sets. It shows for selected brushes, for faces picked in face mode (Shift+2), and for a selected
brush fence or wall. Pick a preset, set the amount, press **Scatter on N faces**. Once there are props, dragging
**Amount** lays them again as the slider moves (more amount only adds props: the ones already there stay), and the
whole drag is one undo step. **🎲 Reroll** lays the same preset out again with another seed. Applying again replaces what
an earlier scatter put on those faces; **Remove props** takes them away. Each is one undo step.

Code: `src/gen/propScatter.ts` (presets and placement, pure), `src/gen/propSets.ts` (the sets), `src/edit/props.ts` (faces, obstacles,
entities, undo), `src/ui/propPanel.ts`. Tests: `tests/propScatter.test.ts`.

## What each surface takes

| Surface | How it is told | What goes there |
|---|---|---|
| **Floor** | faces up (within about 18°), at least 64 units each way | sets that stand in the open |
| **Foot of a wall** | upright face at least 32 tall, ground found straight down from just outside it | sets stood against it |
| **Fence** | a wall at most 24 thick and 160 tall | the same, fewer of them; things lean on one side of it only; nothing mounted |
| **On a wall** | an upright face at least 96 tall | a light, sign, camera or monitor here and there |

Faces covered by another brush, faces of tool materials and floors too small are skipped, as in dressing.

## How a set is laid

A set is a small arrangement put together by hand (`SETS` in `propSets.ts`): which models, where each stands against the
others, what is stacked on what. Each place picks small variations (how many crates, which drum, the mirror image, a few
degrees off square). A theme lists the sets it uses and their weights.

- **Places:** one every 256 units along a wall, one per 256 × 256 of ground, on a grid, so the layout depends only on
  the seed and where the faces are, never on side ids: a rebuilt fence gets the same props again. **Dressing** sets the
  share of places that get a set (0.4 of them at 1×, all from 2.5×; the brush lays more, 0.5 at 1× and all from 2×), in a fixed order, so more amount keeps what was
  there.
- **Variety:** neighbouring places start from different sets; where one does not fit, the next is tried, and along a wall the place moves up to 128 units before it
  is given up.
- **Whole or not at all:** a set stands only if every piece it needs has room. Optional pieces drop out.
- **Clear ground:** sets keep 40 units from one another.
- **Keeping clear:** props keep out of every brush in the map except their own wall (tool brushes do not count) and out
  of props already in the map (by their measured bounds). Along a slanted wall the prop is tested as it is turned,
  not by the box round it. A prop must lie inside the face: its ends over the wall, its
  corners inside a floor. Along a wall a set is shifted so that it does not run past an end.
- **Windows and ledges:** nothing is stood against the wall above a window or a door, and on the ground every piece
  needs level ground under its whole footprint, so window sills and wall tops stay bare.
- **Cars:** Roadblock, Barricades & debris and Back alley also park cars along walls.
- **Limits:** at most 400 props a run (the panel says how many were left out); the map's entity limit is yours to watch.

Props are `prop_static` where the model allows it and `prop_dynamic` otherwise, solid (VPhysics). They carry
`she_props` (preset and seed) and `she_propface` (the side they were laid for), editor-only keys the compile strips.

## Cover and dressing

Props come in two layers, each with its own slider. **Cover** lays *compositions*: arrangements of larger pieces, 150–500
units across, that read from an RTS camera and work as cover. **Dressing** is the sets above. Cover goes down first and the sets keep off it.

| Composition | What it is | Cover |
|---|---|---|
| Barricade line | barriers of one kind end to end, a lane through a long one, markers at the ends | low |
| Hedgerow | the same with hedges (Yard & farm) | low |
| Firing position | a straight front with a wing turned back from one or both ends, crates stacked in the corner | low |
| Container yard | 2–3 containers side by side with a lane, or in an L; one stacked and turned | high |
| Wreck | a vehicle with a short line of barriers drawn up alongside it | high |
| Rubble pile | a heap of rocks or scrap with what has slid off it to one side | low |
| Crate stack | a pyramid of crates (3, 2, 1) | low |
| Machinery | a generator or tank with pipes beside it and drums in a row at one end | high |
| Ruined wall | a straight wall broken through, rubble at the gap | high |
| Checkpoint | barriers either side of a lane, cones at the way in, a vehicle parked behind | high |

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
- **Built, not strewn:** pieces that make a wall touch, lines are straight, corners square, and no loose debris is
  scattered round a group. Away from walls the groups keep to the same two directions.
- Fences keep dressing only (they have no open ground).

## Modes: scatter, stamp, line

The Scatter props tool has three ways of working (the buttons at the top of its options):

- **◌ Scatter:** the circle brush above, for filling an area. With the circle **on a wall** it dresses that wall only:
  things along its foot and fittings up on it, within the circle's width, and nothing out on the ground (no cover).
  Painting there again replaces what stands against that stretch. Pointing at the top of a wall means its near face.
  On the ground the brush does not reach past a wall: nothing is laid on the far side of one.
- **✚ Stamp:** click to place one group. Drag from the spot to turn it (5° steps, 15° with Shift), or press `,` and `.` to turn
  it 15°; `M` mirrors it. Its content depends only on the layout number, so turning or moving it shows the same group
  (Reroll or Space for another). A stamp near a wall starts out running along it. It is all-or-nothing: if a required
  piece has no room the ring turns orange and the options say why.
- **╱ Line:** drag a stroke, or click a start and then an end (the second click lays it). Shift keeps it straight (15° steps),
  Esc cancels, `M` puts the pieces on the other side. Linear groups (barricade line, hedgerow, ruined wall, checkpoint,
  container row) are laid out for the length of the stroke: as many pieces as it takes, following bends, a lane through
  the line now and then, cones or drums at its ends. A stretch that is blocked leaves a gap; the rest
  is laid. Lines are limited to 4000 units.

**Shape** (Any / Linear / Round) and **Group** (one by name) filter which compositions Scatter and Stamp may lay; a line is
always linear. Stamps and lines add to what is there (they do not replace); the preview is what they lay, and each is one
undo step.

## Presets

| Preset | Sets |
|---|---|
| 🗑 Back alley | dumpster and bins, crate stacks, boxes, leaned pallets, drums, a dumped couch; lights and signs |
| 🚧 Barricades & debris | barrier lines, tyre piles, drums, crates, sheet metal and tyres, rubble; warning signs |
| ⛔ Roadblock | barrier lines, straight or bent, with cones; warning signs |
| 🏭 Industrial yard | drums on a pallet, pallet and crate stacks, pipes, a generator, shelving; floodlights |
| ⬡ Combine outpost | stacked Combine crates, low barricades; cameras, lights, monitors |
| 🛏 Sleeping quarters | beds side by side, mattresses, footlockers, a couch and low table |
| 🍲 Mess & kitchen | a table with chairs and bottles, a cooking corner, a couch |
| 🔧 Workshop & stores | workbench, radio desk, shelving, footlockers, tyres, a generator |
| 🌾 Yard & farm | haybales, a trough, a cart with logs, planters, shrubs |
| 🪵 Along a fence | shrub clumps, leaned pallets, drums, crates, boxes |

The indoor themes (quarters, mess, workshop) have no cover.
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

