# Play area

The play area (`src/gen/playArea.ts`) records the shape of the map: where units can go, and where the map proper ends.
Both are outlines of any shape, not just rectangles.

| Outline | Colour | Meaning |
|---|---|---|
| Play area | green | Where units and the camera may go (the game's `func_map_boundary` box, when the map has one) |
| Outer edge | orange | The edge of the ordinary map: the play area plus its surroundings. The [3D skybox](skybox.md) starts here |

## Making one

In the [Layout creator](layout.md#out-of-bounds): the **Out of bounds** panel makes the rim, and **Create map** writes the play area. **Show › Play area** draws both outlines over the editor view.

The outlines are saved on an `info_target` named `she_playarea`, so they are part of the map file.

## What uses it

The 3D skybox (ground, rows of buildings, water and cards follow the outline; scenery ground starts at the height of the map's
own ground along it). The boundary walls, spawns, minimap crop and checklist do not use it yet.
