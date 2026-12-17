# Layout creator

**File › Layout creator…** (`src/layout/`, `src/ui/layoutDialog.ts`): for finding the shape of a map before building it.
A sketch on a resistance map: draw areas, pick what fills them, adjust. It opens with the last sketch or a filled
sheet, with a hologram beside it. All settings sit in a column beside the sheet.

The buttons above the sheet choose how it is drawn (the choice is kept; the layout does not change):

- **Poster**: hatched ground and woods, pale open ground with a heavy outline, black buildings, pictures of what stands
  at each point, names in red.
- **Survey**: grey paper with contour lines that rise from water and into woods, thin roads, red lambdas, a key.
- **Field map**: worn paper, with buildings drawn as plans with their doors.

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
- **Buildings** are few, large, a single storey and all to be entered, drawn from above (with their doors on the field map). A capture point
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
*Detailed*, which uses the editor's own house generator. The plans come from the [building workshop](workshop.md), and the
field map draws the same ones.

Sun, fog, sky box and map boundary are added. **3D skybox** under *Map* chooses scenery round the map (*None, Forest,
City, Coast*): it is built at full size and shrunk when compiled (see [3D skybox](skybox.md)). Compile it to run it.
Editing the map does not change the layout, and building again makes a new map.

## The hologram

Beside the sheet, drawn after the table projection in Half-Life: Alyx (`src/minimap/tableHologram.ts`). It opens looking
down the table from the south, so that north is away as on the sheet. Drag to turn, wheel to zoom; **Reset view** or a
double click goes back. The minimap window offers the same look as **Table projection**.
