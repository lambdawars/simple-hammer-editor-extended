# Layout creator

**File › Layout creator…** (`src/layout/`, `src/ui/layoutDialog.ts`): for finding the shape of a map before building it.
A sketch on a resistance map: draw areas, pick what fills them, adjust. It opens with the last sketch or a filled
sheet, with a hologram beside it. All settings sit in a column beside the sheet.

The buttons above the sheet choose how it is drawn (the choice is kept; the layout does not change):

- **Poster**: hatched ground and woods, pale open ground with a heavy outline, black buildings, pictures of what stands
  at each point, names in red.
- **Survey**: grey paper with contour lines that rise from water and into woods, thin roads, red lambdas, a key.

- **Draw** (D): draw round a piece of ground; it becomes an area filled with what is picked. Click an area to choose it.
- **Fillings**: *Houses, Compound, Industry, Ruins, Woods, Fields, Square, Water, Open*. Picking one refills the chosen
  area.
- **This area**: reroll (with back and forward), arrangement (*Loose, Rows, Ring*), what closes it off, enclosure,
  blend, amount, turn, keep, remove.
- **Reroll** changes the arrangement, which way it lies, where things stand and which stretches of the edge are closed.
  *Edge only* changes just the last.
- **Enclosure**: how much of the area's rim is closed, by *Fence, Wall* or *Barrier*, or by a frontage of
  *Buildings*. At zero it lies open. Two areas share one wall on their border; the one whose enclosure you set last
  has it.
- **Gates for roads**: untick to let a wall run across a road and close it off.
- **Buildings** are few, large, a single storey and all to be entered, drawn from above . A capture point
  has one to three of its own inside its circle, now and then none.
- **Blend**: at zero the border is hard. Higher, this area goes over into its neighbours from further in; where both
  sides blend they meet in between. Water keeps its shore.
- **Grow** (B) brushes the area under the brush bigger. **Erase** (E) rubs back to bare paper. **Move** (V) drags an
  area, point or road.
- **Surprise me** fills the whole sheet with areas that fit together (kept areas stay). **Blank sheet** starts from
  nothing.
- **Bases, capture points and roads place themselves** and can be switched off. A broken circle is a suggestion; once
  you drag a point it stays. Double click adds a capture point, right click removes one. Click a road for *Road, Dirt
  path* or *None* and its width; drag it to lead it elsewhere.

The sketch is kept in this browser. It has no terrain height and no symmetry or balance check.

## Create map

**Create map** builds the layout into a new, unsaved map (`hlw_layout_*.vmf`) and opens it, in place of the one open.

| In the layout | In the map | Change it with |
| --- | --- | --- |
| Open ground, fillings, roads and paths | Displacement ground, dirt blended into grass | Ground tool |
| Water | Hollows with a water brush | Select, Ground |
| Buildings | [Workshop](workshop.md) buildings: black-topped walls, an unseen ceiling, lamps and props; one `func_detail` each | Select, move, rotate |
| Ruins | Brick walls broken by the break presets, a floor and rubble (on a crowded map some stay low and whole, to keep under the compiler's brush limit) | Fence tool, Break brush |
| Walls, fences, barriers | Brush walls and chain-link | Fence tool |
| Tanks, monuments | A water tower, a cooling tank, a statue on a base | Select |
| Trees, rubble, sandbags | `prop_static` | Select |
| Bases | Player starts, camera spawns, three scrap markers each | Entities |
| Capture points | Control points with capture areas | Capture areas tool |

**Inside the buildings** (per area) picks the rooms: *Mixed* (suits each building), *Open*, *Two rooms*, *Side rooms*, or
*Detailed*, which uses the editor's own house generator. The plans come from the [building workshop](workshop.md).

Sun, fog, sky box and map boundary are added. **3D skybox** under *Map* chooses scenery round the map (*None, Forest,
City, Coast*): it is built at full size and shrunk when compiled (see [3D skybox](skybox.md)). Compile it to run it.
Editing the map does not change the layout, and building again makes a new map.

## The hologram

Beside the sheet, drawn after the table projection in Half-Life: Alyx (`src/minimap/tableHologram.ts`). It opens looking
down the table from the south, so that north is away as on the sheet. Drag to turn, wheel to zoom; **Reset view** or a
double click goes back. The minimap window offers the same look as **Table projection**.

## Out of bounds

The **Out of bounds** panel (and the *Out of bounds* fill, which the draw, grow and erase tools paint like any area) defines the
edge of the playable area. *Natural*, *Oval*, *Valley* and *Corners* make a ragged rim from noise; **Reach** and **Ragged** set how
deep and uneven; **Woods / Hills / Cliffs** sets what lies there; **Another** rolls a new one; **Remove** clears it.

- Both looks draw it hatched, with trees, hill shading or hachure ticks and a broken red limit line.
- Roads, bases and capture points keep out of it.
- **Create map** raises and plants the ground (woods low, hills rolling, cliffs steep), clips it with playerclip inside the map
  boundary, records the play area (see [play-area.md](play-area.md)) and starts the 3D skybox at the true edge.

## Ground height

The **⛰ Height** tool (H) paints the lie of the land: **Raise**, **Lower**, **Smooth** and **Level** (to the height where you press),
with the brush sized by the slider or the scroll wheel. **Rolling hills** lays gentle country over the whole sheet; **Flatten**
takes it away. Heights are kept per cell (0 to 1024 units, `src/layout/relief.ts`).

- The contour lines on the Survey sheet (and faint ones on the Poster) are drawn from these real heights, one every 64 units, every fifth heavier.
- Ground under buildings, walls, tanks, bases and capture points is kept level, because the layout stands them at ground level.
  A hill therefore has flat pads where something is built.
- **Create map** builds the hills into the terrain, plants trees at the right height, and lays playerclip floors under the hills so the
  RTS camera rides over them.
- **Surprise me** gives a new sheet an out of bounds rim (of the kind already in use, or one picked at random) and some rolling hills.

## The 3D view

The 3D view toggles between **Table** and **Hologram**. The table is a model of the sheet: the Survey paper laid over the real
hills (stretched 1.5× upwards so that they read), toy walls and fences, roofless buildings you can look into, trees, and a pole and
flag at each base and capture point, on a wooden table. Drag to turn it, scroll to zoom, ⌖ Reset view to come back.
(`src/layout/tableView.ts`)

## Ways in

Every building shows where it can be entered, in both sheets and in the 3D table: a gap cut in the wall with a red arrow pointing in
on the sheets, and on the table an open doorway with a red mat and arrow in front, inside walls and rooms as the building
workshop plans them, and windows. A ruin's gaps are marked too. These are the doors Create map builds
(`entrancesOf`, `src/layout/interiors.ts`). Areas set to *Detailed* inside use the editor's own house generator, which plans its
doors itself: those show no doors yet, and the table shows just their outer walls.

## Kind of map

The dropdown at the left of the bar picks what the map is for. There is one entry in the File menu, **Layout creator…**.

| Kind | File prefix | What Create map makes |
|---|---|---|
| Annihilation | `hlw_` | two bases and capture points between them |
| Overrun | `or_` | both starts together in the middle, no capture points, an `overrun_manager` and six wave spawns round the rim, facing the middle |
| Tug of War | `tow_` | two bases and the capture points in a line between them |
| Single player | `sp_` | switches to the mission creator (the old Mission Studio), which has the same dropdown to come back |

The mission creator is still its own window: it is the layout creator's sheet with the mission tools on top, so the two are one step apart rather than one dialog.

The map checklist treats a `tow_` map as an Annihilation map, since it needs the same bases and capture points.
