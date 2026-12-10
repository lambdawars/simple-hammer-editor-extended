# Dressing surfaces

Selection panel › **Dress surfaces** lays decals and overlays on brush faces by rule, to break up walls and floors
that repeat. It shows for selected brushes, for faces picked in face mode (Shift+2), and for a selected brush fence or
wall. Pick a preset, set the amount, press **Dress N faces**. Once there is dressing, dragging **Amount** lays it
again as the slider moves (more amount only adds marks: the ones already there stay), and the whole drag is one undo
step. **🎲 Reroll** lays the same preset out again with
another seed. Applying again replaces what an earlier Apply put on those faces; **Remove dressing** takes it off. Each
is one undo step.

Code: `src/gen/dressing.ts` (presets and placement, pure), `src/edit/dress.ts` (faces, entities, undo),
`src/ui/dressPanel.ts`. Tests: `tests/dressing.test.ts`.

## Presets

| Preset | Walls | Floors |
|---|---|---|
| 🌧 Weathered | runoff hanging from the top, grime along the base, a few stains | stains |
| 💥 War-torn | scorch and burn marks, cracks near the ends and here and there, light runoff and grime | rubble, the odd crater |
| 🛡 Combine-occupied | propaganda posters and warning signs at eye level, light weathering | a few stains |
| λ Resistance | graffiti, lambda sprays, posters and notices at eye level, runoff and grime | litter |
| 🌿 Abandoned | ivy hanging from the top and climbing from the base, heavy runoff and grime | leaves, litter |
| 🛣 Street | grime along the base | road dirt, stains, litter, the odd drain |

Every material is a decal or overlay from the game's content (checked against the asset index). Base grime is
`overlays/stain_01` turned upside down and stretched thin; runoff is the dripping `decalstain` and `stains_05a`
decals.

## How it places

A preset is a list of layers. Each says where on a face, how many, how big and which group may not overlap:

- **Walls** are faces within about 20° of upright; **floors** face up (slopes up to about 45°). Ceilings, steep
  slopes, faces smaller than 40 units and floors narrower than 96 (the top of a wall) get nothing, nor faces of tool
  materials or faces covered by another brush (a short ray back at the face's middle has to hit it).
- **Where:** *base* sits on the ground line (found straight down from just outside the face, so a wall buried 16
  units starts where the ground is), *top* hangs from the top edge, *eye* is 48–104 above the ground (on a low wall
  the art shrinks to fit inside it), *any* is anywhere, *ends* near the face's two ends, *floor* anywhere on a floor.
- **How many:** per 256 units of a wall's width or per 256 × 256 of floor, times the amount; fractions are rounded
  at random per face. Along a wall they spread over even slots, jittered.
- **Size:** a width range; the height follows the texture's aspect unless the layer sets it. Never wider or taller
  than the face.
- **Textures cut off at their border** (`DRESS_CUTS`, measured from the textures' alpha: a border is cut when more
  than a third of it is covered) have that edge on the face's edge: moss along the bottom of a stain stands on the
  ground line, runoff cut off at the top hangs from the top, a streak cut along its side meets the end of the wall on
  that side (mirroring swaps the side, a half turn swaps top and bottom), a texture cut at both top and bottom spans
  the wall's height. They are never turned beyond the layer's own turn, and floors don't use them (a straight edge
  would show). Layers marked `free` ignore cuts: posters, signs and drains end where the paper or object does.
- **Slots:** a wall's slots are laid out for the most the amount goes to (2×) and switched on in an order of their
  own, so a higher amount only adds placements.
- **No overlap** within a group on a face (with a gap round each), tried again a few times, else dropped.
- Everything comes from a hash of the seed, where the face is (`faceKey`) and the slot, so the same seed always gives
  the same layout, a face elsewhere doesn't change it, and a rebuilt brush in the same place gets the same marks.

## Overlays and decals

On world brushes and func_detail every placement is an `info_overlay` at its own size and turn, on the face and the
coplanar faces next to it (so it runs over the joints of a segmented wall). vbsp puts overlays nowhere else, so on
other brush entities they are `infodecal`s at their texture's size. The map holds 512 overlays (`MAX_OVERLAYS`): the
panel shows how many there are, and when a dressing would pass the limit the preset's later layers give way first.

What the dressing makes carries `she_dress` = `<preset>:<seed>`, which compiles strip.

## Fences keep their dressing

On a selected brush fence or wall the section stores the dressing in the fence's spec (`dress`: preset, seed,
amount; the 12th field of `she_fence`). Every rebuild of the fence (moving a point, a doorway, the height, undo and
redo) takes the old dressing off with the old brushes and lays it again on the new ones, in the same undo step
(`applyFence` in `src/gen/fenceAction.ts`). **Remove dressing** clears it from the spec; Duplicate copies it.

The rebuilt brushes are not drawn yet when that happens, so the fence judges its faces itself: a face is hidden when
another of its brushes covers it (`coveredAmong`: the joints between wall segments), and the ground is the fence's own
ground under the face. Two things keep a rebuild's layout the same:

- Each face's randomness comes from where it is and which way it faces (`faceKey`, rounded to 4 units), not its side
  id, which is new after every rebuild. A wall that didn't move keeps its marks; a moved stretch gets new ones.
- Sizes come from a table of the materials' aspects (`DRESS_ASPECT`, read from their VTFs), not from what the editor
  happens to have loaded.
