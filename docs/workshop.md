# Building workshop

**File › Building workshop…** (`src/workshop/`): pick a building from nine variations and put it in the map. It is
separate from the editor's own building generators and changes none of them.

- **Shape** (*Block, L, T, Courtyard*), **Rooms** (*Open hall, Two rooms, Side rooms, Row of bays*), **Used as**
  (*Home, Store, Workshop, Barracks*), **Finish** (*Plaster, Wood, Brick, Concrete, Metal*), **Size** and **Porch**.
  What is set to *Any* differs between the nine; what is picked stays. **Nine more** deals again.
- **Place in map** puts the chosen one where the middle of the view is, its front facing south before **Turn**. Undo
  takes it away. A double click on a picture places it at once.

## How the buildings are made

After the game's own maps (village, woodland, abandoned, metro):

- Walls 16 thick and 128 high (one storey, `HEIGHT` in `src/workshop/design.ts`) with black tops, as where a roof is cut away; textured differently outside and inside, with one tile of the 512 pixel texture spanning the wall's whole height so that it never repeats up the wall (the same scale along it); corners are mitred at 45°.
- An unseen ceiling level with the wall tops, up to the walls' inner faces (`toolsblocklight`, `toolsblock_los`, `toolsclip`), so that the inside is shaded and
  nothing is shot or seen into from above.
- Lamps inside, a few large rooms with wide ways through, at least a way in at the front and at the back.
- One `func_detail` for floor, walls and ceiling, so that a building is picked and moved as one. Furnishings are
  `prop_static` and are picked on their own.

Turn on tool brushes (**Show**) to see the ceiling. The editor's view does not show the shading; compile to see it.

**Create map** in the [layout creator](layout.md) makes its buildings the same way.

Not there yet: editing walls and doors by hand, changing a placed building's settings, and saved designs.
