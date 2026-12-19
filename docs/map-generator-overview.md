# Map generator tool: overview for someone getting up to speed

Written for another developer (or their AI agent) picking up work on the **Layout creator**, the editor's map generator. It covers what exists, where the code is, what is verified and what is not. It describes the `simple-hammer-editor-extended` fork; upstream is `LuukKnippenberg/simple-hammer-editor`, and the fork has no merge conflicts with it (`docs/merging-extended-fork.md` has the file-by-file list).

## What it is

File → **Layout creator…** opens one dialog where a map is sketched as a square sheet of cells, then **Create map** builds a real `.vmf` from it: terrain patches, water, roads, buildings with interiors, fences, trees, bases, capture points, optional 3D skybox. Everything is regenerated from the sheet, so the sheet is the source of truth.

A dropdown at the left of the toolbar picks the **kind of map**:

| Kind | Prefix | Result |
|---|---|---|
| Annihilation | `hlw_` | two bases, capture points between |
| Overrun | `or_` | starts together in the middle, no capture points, `overrun_manager` and six wave spawns round the rim |
| Tug of War | `tow_` | two bases, capture points in a line between them (a guess at the mode: the entities are the same as Annihilation; the map checklist treats `tow_` as Annihilation) |
| Single player | `sp_` | switches to the **Mission creator** (below) |

## What was added in this round of work

1. **Out of bounds.** A rim around the playable area (shapes: natural, oval, valley, corners; dressed as woods, hills or cliffs), made by default. The playable area is the biggest non-outside piece, and it is written into the map as a `she_playarea` marker that the 3D skybox follows. Code: `src/layout/border.ts`, `beyond.ts`, `src/gen/playArea.ts`, `polygon.ts`.
2. **Height.** A Height tool (raise, lower, smooth, level, rolling hills). Contour lines on the sheets are real heights. Terrain is levelled under anything built; the hills get playerclip "camera floors" so the RTS camera rides over them. Code: `src/layout/relief.ts`, `build.ts`.
3. **Two looks only**: Poster and Survey. The old Field look was removed.
4. **3D table view** (default) next to the older hologram: the survey sheet on a wooden table (game texture), toy roofless buildings, trees, flags; the whole map framed. Code: `src/layout/tableView.ts`.
5. **Ways in**: buildings are drawn as wall plans with the doorways left open, in 2D and 3D. Code: `entrancesOf` in `src/layout/interiors.ts`, `floorPlan` in `looks.ts`.
6. **Building height**: workshop walls are 128 high (was 192) and the wall texture is stretched to one tile over the wall, with the same horizontal scale, so it no longer repeats vertically. 128 is an inference of "normal" (the hlw_abandoned map is not in the repo); it is one constant, `HEIGHT` in `src/workshop/design.ts`.
7. **Mission creator** (Single player): opens blank; any condition the flowchart knows can complete an objective; branches to other places or to Victory/Defeat; inputs fired when a place starts; any kit placed at a place; edits made in the Flow dialog are kept (`StudioState.flow`). Code: `src/gen/missionStudio.ts`, `src/ui/missionStudio.ts`, `src/ui/missionFlex.ts`. See `docs/mission.md`.

## Where things are

| Area | Files |
|---|---|
| Sheet model (cells, areas, points, roads, undo, resize) | `src/layout/model.ts` |
| Filling and growing areas | `src/layout/fill.ts` |
| Building the VMF | `src/layout/build.ts` |
| Interiors, doorways | `src/layout/interiors.ts` |
| 2D drawing (Poster, Survey) | `src/layout/view.ts`, `looks.ts`, `beyond.ts` |
| Heights | `src/layout/relief.ts` |
| 3D views | `src/layout/tableView.ts`, `src/minimap/hologram.ts` |
| The dialog | `src/ui/layoutDialog.ts` |
| Mission creator | `src/gen/missionStudio.ts`, `src/ui/missionStudio.ts`, `src/ui/missionFlex.ts` |
| Docs | `docs/layout.md`, `docs/mission.md`, `docs/play-area.md`, `docs/skybox.md`, `docs/workshop.md` |
| Tests | `tests/layout.test.ts`, `border.test.ts`, `relief.test.ts`, `playArea.test.ts`, `missionFlex.test.ts` |

Facts worth knowing: the sheet is in world units, centred on 0 (`CELL = 128`, default 12288 wide); `func_map_boundary` is the playerclip shell and the RTS camera snaps to playerclip surfaces; Source texture axes are units per texel (a 512 px wall texture at 0.25 scale tiles every 128 units).

## The rest of the fork (beyond the Layout creator)

The Layout creator is the newest and most visible part, but the fork adds a lot more that works on its own, in the 3D view,
on the selection. I did not touch most of it in this round and did not test it this session; this section is from the
docs and the file headers, so check the linked pages before relying on a detail. The full file-by-file table is in
`docs/merging-extended-fork.md` ("What the fork adds").

| Area | What it does | Read first |
|---|---|---|
| **Streets and ground as displacements** | Streets that lie *in* the displacement terrain: across the street the ground is road bed, kerb, pavement and lawn, with vertices set to those heights and painted with a four-layer blend. Street ground levels the terrain under a street and grades back into the old ground; hand sculpting survives a rebuild (the generator is run again and the user's height edits are put back). Curved streets, wear, road paint, driveways and dropped kerbs, a Streets tool | `docs/generators/roads-powerlines.md` ("Streets and ground as displacements", "The Streets tool"); `src/gen/streetTerrain.ts`, `streetGround.ts`, `streetSculpt.ts`, `streetNet.ts`, `groundMesh.ts`; `src/edit/streetTool.ts`; `src/ui/streetPanel.ts` |
| **Lots and parcels** | The street network has logical lots (slots along a street and block middles) with stable ids, settings, walls and houses; they can be selected, built on and grouped into capture zones, and survive a rebuild | `docs/generators/roads-powerlines.md` ("Lots and houses", "Lots, zones and what survives a rebuild"); `src/gen/lotParcels.ts`, `lotWork.ts`, `lotAction.ts`; `src/ui/lotPanel.ts` |
| **Capture areas** | A Capture tool (key V) that draws capture zones, with a store and a panel | `src/gen/captureAreas.ts`, `captureStore.ts`; `src/edit/captureTool.ts`; `src/ui/capturePanel.ts` |
| **Scatter props** | Selection panel: lays composed prop sets (a row of crates with one stacked, drums, beds, a table with chairs) on selected brushes or faces, with clear ground between, an Amount slider, Reroll and undo | `docs/generators/props.md`; `src/gen/propScatter.ts`, `propSets.ts`, `propCover.ts`; `src/edit/props.ts`; `src/ui/propPanel.ts` |
| **Seating** | Settles props onto the ground and nudges them; works on any prop, by hand or by a tool | `src/edit/seating.ts`, `src/gen/seat.ts` |
| **Dressing (automatic decals and overlays)** | Selection panel: lays decals and overlays on brush faces by rule to break up repeating walls and floors. Presets, amount, reroll, remove, each one undo step. Works on selected brushes, faces (Shift+2) and brush fences | `docs/generators/dressing.md`; `src/gen/dressing.ts`; `src/edit/dress.ts`; `src/ui/dressPanel.ts`. Street dressing: `src/gen/streetDress.ts` |
| **Breakable brushes** | Cuts a brush into damaged pieces the way its material breaks (masonry grid, jagged presets, shapes taken out); Reroll and an amount slider that re-breaks from the original brush | `docs/generators/breaking.md`; `src/gen/brushCut.ts`, `brushBreak.ts`; `src/edit/breakBrush.ts`; `src/ui/breakPanel.ts` |
| **Displacement overlay** | A render overlay for displacement terrain | `src/render/dispOverlay.ts` |
| **Building workshop and buildings** | Pick a building from variations and put it in the map; interiors with rooms | `docs/workshop.md`, `docs/generators/buildings.md`, `interior-buildings.md`, `rooms.md`; `src/workshop/` |
| **Minimap and 3D overview** | Minimap generator (several styles, writes into the game) and a hologram view, with a server side | `docs/minimap.md`; `src/minimap/`, `server/minimap.ts` |
| **3D skybox** | Layered card horizon with landmarks, following the play area | `docs/skybox.md`, `docs/play-area.md`; `src/gen/skybox3d.ts` |
| **Battlefield and Sketch** | Plan a capture-point layout (flags and spawns first); draw the map in 2D with height levels, then generate it | `src/gen/battlefield.ts`, `src/gen/sketch.ts`; `src/ui/battlefieldDialog.ts` |
| **Scenes and cinematics** | Scene runner, templates, dialogue, preview | `docs/cinematics.md`; `src/lw/sceneRunner.ts`, `sceneTemplates.ts`, `dialogue.ts` |
| **Game view** | The in-game RTS camera angle, lens and controls in the editor | `src/render/gameView.ts`, `src/ui/gameControls.ts` |
| **Content** | 18 concrete-wall models and a set of wall and blend materials | `content/models/she/concrete_wall`, `content/materials/she/` |

### How these fit with the Layout creator

- The Layout creator's **Create map** (`buildMap` in `src/layout/build.ts`) makes the whole map in one go and loads it as a new document. It builds on several of the fork's pieces: the building workshop for houses, the fence generator, the **break-brush** code for ruined walls and rubble, the **capture-area** store for capture zones, and the skybox generator for the backdrop. It does **not** use the street network or the displacement street generator: its roads and terrain are its own patches (see `src/gen/layout.ts`, `terrainPatch`), so a Layout-creator map has no conforming streets. Putting the street generator under the layout's roads would be a natural next step; it has not been tried.
- The street, props, dressing and breakable-brush tools are **after-the-fact editing tools** that work on whatever map is open, so they can be used on a map the Layout creator built. They are independent of it.
- A map built by the Layout creator carries `she_*` marker entities (for example the play-area marker and the workshop building markers) so later tools can find what was generated. Names of the markers are in `docs/editing.md` (the `she_` table).
- The workshop wall height change (128, stretched texture) affects every building the workshop makes, including those placed outside the Layout creator.

## Running it

```powershell
npm install
npm run dev
```

The dev server is Vite (this checkout is used on port 5190: `http://localhost:5190/?start=skip`). It needs a Lambda Wars install to load textures. Edits reload the page and close the dialog. The full test suite (`npx vitest run`) takes about two minutes; run only one copy at a time, since concurrent runs cause 30 s timeouts. In the last full run three tests (`buildingExtras`, `neighbourhoodMap`, `poiMaps`) failed, and all three passed when re-run alone; I think they are timeouts but did not confirm.

## What is verified and what is not

Verified: type checks are clean; the layout, border, relief, mission tests pass; the dialog, the kind dropdown, the 3D table, the doorways and the Mission creator flow were exercised in the browser.

**Not verified: nothing has been compiled or played in the game.** In particular the playerclip camera floors over hills, the raised terrain, the 128 wall height with the stretched texture, and the Overrun/Tug of War entity sets have never been tested in the engine. Start there.

## Open questions and next steps

- What Tug of War needs in the game (entities, prefix): currently a guess.
- Whether 128 is the right wall height; compare with hlw_abandoned.
- The Mission creator is a separate window (reached from the dropdown) rather than one merged dialog; merging means rewriting about 1,900 lines of mission tooling. Its inspector is still thin for Start and Enemy groups. Next idea: build a real multi-branch mission (escort with a fail branch and timed reinforcements) and fix what is awkward.
- "Detailed" interiors show no doors.
- The old "Detect play area from map" feature (for hand-made maps) was removed along with its File-menu entry.
