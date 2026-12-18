# 3D skybox

**File › 3D skybox…** (`src/gen/skybox3d.ts`): scenery past the edge of the map, made and edited at full size, shrunk
when the map is compiled. **Create map** in the [layout creator](layout.md) can also add one (**3D skybox** under
*Map*); the Mission creator's **Map** section has the same choice.

## The map's edge

The skybox starts at the map's **outer edge**. Without a [play area](play-area.md) that is the box round everything in the
map. When the map has one (**File › Play area…**), the skybox follows its true outline: ground fills the notches of an
L-shaped or ragged map and the city rows follow the outline instead of four straight sides. Press **Make skybox** again
after changing the play area.

## Using the window

- **All sides** sets North, East, South and West together; the four buttons below it can then change a side on its own.
- Each side takes *None*, *Forest*, *City* or *Coast*.
- **Make skybox** lays the scenery from your choice; **Another arrangement** keeps the choice and lays it differently.
- **Remove** takes away what was generated. What was added by hand stays.
- The scenery appears at full size past the map's edge in the editor and is shrunk when the map is compiled.
- **Show › 3D skybox** (or **Hide in view / Show in view** in the window) toggles the skybox scenery in the editor without
  changing the map.
- If the map is made bigger, press **Make skybox** again so that the line moves with it.

Only what was generated is replaced, so what you added by hand stays.

## What is generated

The skybox is laid out in **circular rings** centred on the map, reaching about 24,000 units past its edge. Cards are
short straight panels facing the middle, and ground, buildings and landmarks follow the same rings, so the horizon
stays lined up when one style of country turns into another (instead of meeting at mismatched square corners):

- **Forest**: rolling wooded hills, overlapping layers of bright green forest-tree-line cards and two rings of far
  mountain cards.
- **City**: a paved floor with straight rows of buildings parallel to each map edge, like a city grid. Two rows of low
  brush blocks stand nearest the map, then rows of the game's own skybox buildings (project blocks, destroyed blocks,
  depots, slabs, industrial clusters, refineries), each row using larger and taller models the farther out it stands, so
  the skyline climbs away from the map. Ruined skyline cards and distant mountain cards stand behind, with a radio mast.
- **Coast**: water to the horizon, low green islands, a far rock-and-pine cliff shoreline with nearer broken headlands,
  and far snow-capped mountain cards.

Mountain, forest, cliff and ruin **cards** are ordinary thin brush panels using the game's backdrop textures
(`nature/mountainrange_far_02a–d`, `pg_tex/pg_forest/pg_bg_forest`, `nature/trees_skybox01`, `effects/building_card01`),
cropped to each panel's shape. They shrink with the scenery, so they give a much larger apparent horizon in game.
Backdrop cards have their lighting painted in and are shown unlit in the editor, so the sides turned away from the sun
don't turn nearly black. The city landmarks use the game's skybox models with `modelscale 16`, so you see their in-game
size while editing.

The scenery's ground starts at the height of the map's own ground along its edge (sampled from the map's terrain, not a
fixed 0), so the two meet without a step, and eases to the typical edge height farther out. Water lies just below that level.

The generated scenery is ordinary map content: every tool works on it, and **Show › 3D skybox** hides it in the view
only.

## Editing it

It is ordinary map content, so every tool works on it. The rule is the **line**, the edge the map had when the skybox
was made: a brush or model whose middle is past it is scenery.

- Brushes and displacements of any material shrink exactly.
- Only models made for skyboxes (`*_skybox.mdl` and the low distant building models `long_building`,
`short_building`, `row_industrial_cluster`, `project_building…`) are kept. Full-size map buildings such as the
`row_res_*_fullscale` models are not skybox models and are not used in the generated city; models cannot be scaled down
in game, so placing full-size models past the edge would make them impossibly large. Other props past the line are
left out at compile, and the compile log says how many.
- Lights and other entities past the line are left where they are.
- If you make the map bigger, press **Make skybox** again so that the line moves with it.

## What the compile does

The saved `.vmf` keeps the full size. The compiled copy gets the scenery at 1/16 in a sealed `toolsskybox` room under
the map, with a `sky_camera` (scale 16) taking its fog from the map's `env_fog_controller`. The map's own sky shell
shows it. Opened in Hammer, the saved file shows the scenery at full size. Card panels become brushes too; the saved
file and the compiled copy both keep them.

The skybox is excluded from framing, minimaps and pre-flight bounds: only the playable map is framed when a map is
opened. **Show › 3D skybox** turns the scenery off in the editor; it is still saved and compiled.
