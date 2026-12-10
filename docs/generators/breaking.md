# Breaking brushes

Selection panel › **Break brush** (any selected brushes without displacements, or a selected brush wall) cuts a brush
into damaged pieces the way its material breaks: pick a preset, set the amount, **Break**. **🎲 Reroll** lays another
break; pieces of a break done this session are broken again from the brush they came from, so Reroll, the preset and
the amount (dragging it re-breaks as it moves, one undo step per drag) never break the pieces further.

Code: `src/gen/brushCut.ts` (cutting core, the jagged presets), `src/gen/brushBreak.ts` (materials, the masonry grid,
taking shapes out, the other presets, `breakBrush`), `src/edit/breakBrush.ts` (pieces into brushes, undo),
`src/ui/breakPanel.ts`. Tests: `tests/brushCut.test.ts`.

## By material

The panel reads the material of the brush's widest upright face and offers what suits it:

| Material | Breaks | Presets |
|---|---|---|
| Masonry: blocks, bricks (`SHE/WALLS/CONCRETEBLOCKS01`, `BRICK/BRICKWALL001A`/`045A`, `CONCRETE/CONCRETEWALL071A`/`019A`, names with brick or block) | along its mortar joints, block by block | 🧱 Stepped collapse, 🪨 Fallen blocks, ▦ Missing blocks, 💥 Breach |
| Poured concrete, plaster (`CONCRETE/CONCRETEWALL001A`, names with concrete or plaster, anything else) | in jagged chunks | 💥 Breach, 🪨 Chipped edges, ⛰ Crumbled top, 🕳 Spalling |
| Stone (`STONE/STONEWALL017A`, `050A`, names with stone, rock or cobble) | in rough chunks | 💥 Breach, 🪨 Chipped edges, ⛰ Crumbled top |
| Wood (names with wood, plank, board or fence) | along its planks | 🪵 Broken planks |

**The masonry grid** comes from the face's own texture: its v axis and shift put the mortar lines where the texture
has them, its u axis and shift the head joints (every other course set over), so the cuts land on the joints you see.
Course heights were measured from the textures' rows (`MATERIAL_PROFILES`); block lengths of the game's masonry follow
the usual proportions (bricks 3:1, blocks 2:1); the editor's own blocks are exact. A texture turned on the face falls
back to the profile's grid at the usual 0.25 scale.

| Preset | What it does |
|---|---|
| Stepped collapse | The top falls away in steps, one or two courses a step, each step a block or two long ending on a head joint; from an end or dipping in the middle; now and then a block gone from the top elsewhere; fallen blocks at the foot |
| Fallen blocks | Single blocks (sometimes with the one below) gone from the top course here and there, lying at the foot |
| Missing blocks | Whole blocks knocked out of the face, right through or only their front half, never two side by side |
| Breach (masonry) | A hole (or a gap from the top) whose sides step along the courses, its ends on head joints; blocks at its foot |
| Breach | A jagged convex hole through the wall (or a gap from the top), its faces leaning a little; rubble at its foot |
| Chipped edges | The wall split into segments; corners of their tops knocked off by one plane each |
| Crumbled top | Columns 16–44 wide with sloping tops, lower towards the break |
| Spalling | Shallow jagged pits where the face has flaked off (2–8 deep, the wall whole behind them) |
| Broken planks | 16-wide planks, some snapped off at a splintered point (two sloping planes), a few gone |

## Source-safe by construction

Hammer's Carve subtracts one brush from another and leaves slivers and points off the grid. Here a brush is only ever
cut with planes:

- every new plane is defined by three whole-unit points, so the VMF stores it exactly (the brush's own sides are
  copied as they were);
- taking a convex shape out (`subtractConvex`: a block, a course of a breach, a pit) splits the brush the classic way,
  one piece per face of the shape, lying outside that face and inside every earlier one: convex pieces that fill the
  rest exactly. Stepped shapes are taken out one convex part at a time;
- every piece is rebuilt from its planes and checked before it is used: four faces or more, at least 2 units thick
  across every face (`MIN_THICK`), at least 64 cubic units, inside the map. A block or pit that would leave a sliver is
  left in; a preset that can't avoid one leaves the brush as it was and says so;
- faces where two pieces meet are `TOOLS/TOOLSNODRAW`; a seam that shows keeps the wall's material;
- broken faces take the material and texture axes of the side facing most nearly the same way, so the texture runs
  on; small broken faces get a lightmap scale of 32.

Checked with vbsp: `maps/break_showcase.vmf` (every preset, block-wall fences among them), and a stress map of 63 walls
of random length, thickness, height and angle (every preset, 1,305 brushes) inside a sealed map, without a warning.

## Brush fences

A selected brush wall (a fence with a wall style) has the section too. The fence keeps the break in its spec
(`break`: preset, seed, amount; the 13th field of `she_fence`) and breaks its walls again after every rebuild, before
its dressing is laid. Each wall brush long and tall enough (not gate pillars or trims) gets a seed from where it is,
so a wall that didn't move breaks the same way again. **Mend** takes the break away.
