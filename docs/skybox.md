# 3D skybox

**File › 3D skybox…** (`src/gen/skybox3d.ts`): scenery past the edge of the map, made and edited at full size, shrunk
when the map is compiled. **Create map** in the [layout creator](layout.md) can also add one (**3D skybox** under
*Map*); the Mission creator's **Map** section has the same choice.

## Using the window

- **All sides** sets North, East, South and West together; the four buttons below it can then change a side on its own.
- Each side takes *None*, *Forest*, *City* or *Coast*.
- **Make skybox** lays the scenery from your choice; **Another arrangement** keeps the choice and lays it differently.
- **Remove** takes away what was generated. What was added by hand stays.
- The scenery appears at full size past the map's edge in the editor and is shrunk when the map is compiled.
- If the map is made bigger, press **Make skybox** again so that the line moves with it.

Only what was generated is replaced, so what you added by hand stays.

## Editing it

It is ordinary map content, so every tool works on it. The rule is the **line**, the edge the map had when the skybox
was made: a brush or model whose middle is past it is scenery.

- Brushes and displacements of any material shrink exactly.
- Models cannot be scaled in game, so only models made for skyboxes (`*_skybox.mdl`, the far building models) are kept.
  Set their **modelscale** to 16 to see them at the size they will have. Other props past the line are left out, and the
  compile log says how many.
- Lights and other entities past the line are left where they are.
- If you make the map bigger, press **Make skybox** again so that the line moves with it.

## What the compile does

The saved `.vmf` keeps the full size. The compiled copy gets the scenery at 1/16 in a sealed `toolsskybox` room under
the map, with a `sky_camera` (scale 16) taking its fog from the map's `env_fog_controller`. The map's own sky shell
shows it. Opened in Hammer, the saved file shows the scenery at full size.
