# Merging simple-hammer-editor-extended into simple-hammer-editor

A guide for the maintainer of `lambdawars/simple-hammer-editor`, written to make
reviewing and merging the extended fork as painless as possible.

## TL;DR

- The fork branched from **0.4.0** (`79243e0`, "Merge branch 'dev': release 0.4.0").
- `main` in the original repo is still exactly `79243e0`, and `dev` (`473bba9`,
  "Release 0.4.0") is an ancestor of it. **The original has nothing the fork lacks.**
- So there are **no merge conflicts today**. The fork's `main` is 23 commits ahead of
  original `main` and can be merged, or even fast-forwarded, with no conflict.
- Conflicts only appear if the original gets new commits first. The files most likely
  to hurt in that case are listed below, so you can tell us before you start new work.
- Size of the change: 282 files, about +39,500 / −390 lines. Of those, roughly 215
  files are brand new. Only 63 existing files are modified.
- I have **not** run the full test suite or a build on the merged result for this
  document. Please run both before merging (commands below).

## Suggested merge procedure

```powershell
git remote add extended https://github.com/lambdawars/simple-hammer-editor-extended.git
git fetch extended
# Nothing new on your side? Then this is a pure fast-forward:
git checkout main
git merge --ff-only extended/main
# Or, to keep a merge commit / review via a PR:
git merge --no-ff extended/main
npm install
npm test
npm run build
```

If `--ff-only` refuses, the original has moved since 0.4.0. In that case use the
conflict table below.

Tip: merging via `dev` first, then releasing as 0.5.0, matches how 0.4.0 was done.

## Review order (smallest risk first)

The 23 fork commits group into themes. Reviewing in this order keeps each pass focused:

| # | Theme | Commits (oldest → newest) |
|---|---|---|
| 1 | Streets, street dressing, props, fences | `e4b9f21`, `fb21179`, `d975d81`, `dc98620` |
| 2 | README rewrites | `f74dfb7`, `d3bc860`, `7e21fb1`, `2574b1f`, `1180623`, `4a8e533`, `12bc2d0` |
| 3 | Simple 3D skybox | `bc4fe5e` |
| 4 | Layout creator, workshop, minimap, prop sets | `4d5fdcb` |
| 5 | Mission creator / Mission Studio | `e473eb4`, `51210ce`, `28b474d` |
| 6 | Camera controls and 3D fly view | `756d4f3` |
| 7 | 3D skybox polish | `b89d891`, `62d16c6`, `0708eaf`, `5550694` |
| 8 | Game view (in-game RTS camera) | `018143f`, `ac57777` |

## Where conflicts could happen

Only files the fork **modified** can conflict. Newly added files cannot. "Upstream
commits" is how many commits in the original's history touched the file, which is a
rough guide to how likely it is to change again.

| Risk | File | Fork change | Upstream commits | Note |
|---|---|---|---|---|
| High | `src/ui/inspector.ts` | +65/−6 | 53 | Most-edited UI file |
| High | `src/style.css` | +417/0 | 52 | Large block of added CSS |
| High | `src/main.ts` | +37/−3 | 34 | Startup and wiring |
| High | `src/ui/toolbar.ts` | +86/−36 | 27 | New tool buttons |
| High | `src/editor.ts` | +193/−8 | 16 | Core editor state and hooks |
| High | `README.md` | +38/−174 | 97 | Rewritten; keep the fork's text or merge by hand |
| Medium | `src/gen/roads.ts` | +158/−28 | 8 | Road work is active upstream |
| Medium | `src/gen/roadAction.ts`, `src/edit/roadTool.ts`, `src/ui/roadOptions.ts` | +87 / +22 / +24 | 3–5 | Same area |
| Medium | `src/gen/fences.ts`, `src/gen/fenceAction.ts` | +126 / +61 | 2 / 1 | Heavily edited in the fork |
| Medium | `src/render/cameraControls.ts` | +136/−20 | 7 | Reworked in the fork |
| Medium | `src/lw/mission.ts`, `missionBuild.ts`, `missionCheck.ts` | +84 / +99 / +22 | 4 each | Mission format changes |
| Medium | `server/compile.ts` | +66/−9 | 11 | Compile pipeline |
| Medium | `src/ui/sketchDialog.ts`, `src/gen/sketch.ts` | +25 / +16 | 12 / 26 | Often touched upstream |
| Medium | `src/ui/viewBar.ts`, `server/plugin.ts`, `src/ui/help.ts` | +26 / +25 / +7 | 23 / 20 / 25 | Small edits in busy files |
| Low | `src/render/materials.ts`, `worldRenderer.ts`, `entityRenderer.ts` | +26 / +21 / +12 | 8 / 15 / 8 | Mostly appended code |
| Low | `src/ui/generateMenu.ts`, `compileDialog.ts`, `poiPanel.ts`, `toolOptions.ts` | 10–19 lines | 3–28 | Localized |
| Low | One-line edits: `src/gen/handle.ts`, `src/edit/terrain.ts`, `generators.ts`, `src/ui/sidebar.ts`, `stats.ts`, `src/geom/brush.ts`, `areaPick.ts`, `src/lw/kits.ts`, `src/assets/mdl.ts`, `server/config.ts` | 1–8 lines | 1–8 | Rarely a real conflict |
| Low | `docs/*.md`, `editor.config.example.json` | mostly additions | 1–20 | Text merges are usually clean |
| Tests | `tests/fences.test.ts`, `missionBuild.test.ts`, `generateMenu.test.ts`, `server.test.ts` | small | 1–4 | Expect small hunks |
| Tests | `tests/rotation.same-output.hashes.json` | +6 | 1 | Regenerate if rotation output changes |

If you do hit conflicts, `git diff 79243e0...extended/main -- <file>` shows exactly what
the fork changed relative to 0.4.0, which is usually enough to resolve by hand.

## What the fork adds

All of this is new code with no equivalent in the original, so it should not collide
with anything.

| Area | What it is | Main files |
|---|---|---|
| Streets and lots | Street network, curves, textures and wear, sculpting, terrain, lots with walls and houses, parcels | `src/gen/street*.ts`, `src/gen/lot*.ts`, `src/edit/streetTool.ts`, `src/ui/streetPanel.ts`, `src/ui/lotPanel.ts` |
| Layout creator and workshop | Layout generator, workshop, neighbourhood map | `src/layout/`, `src/workshop/`, `src/ui/layoutDialog.ts` |
| Minimap | Minimap generator with server side | `src/minimap/`, `server/minimap.ts`, `src/ui/minimapDialog.ts` |
| 3D skybox | Layered card horizon, landmarks, Show toggle | `src/gen/skybox3d.ts`, `src/ui/skyboxDialog.ts` |
| Props and dressing | Scatter, composed prop sets, cover, seating, dressing, break and cut brushes | `src/gen/propScatter.ts`, `propSets.ts`, `dressing.ts`, `brush*.ts`, `src/edit/props.ts` |
| Ground | Ground mesh, map, detail, build, displacement overlay | `src/gen/ground*.ts`, `src/render/dispOverlay.ts` |
| Capture areas | Capture store, areas, tool, panel | `src/gen/captureAreas.ts`, `src/edit/captureTool.ts`, `src/ui/capturePanel.ts` |
| Mission Studio | Graph, zones, entry, objectives, places, points, set pieces, time, bounds, guide, layout, 3D fly view | `src/gen/mission*.ts`, `src/ui/missionStudio.ts`, `src/render/missionStudioOverlay.ts` |
| Scenes | Scene runner, templates, dialogue, preview | `src/lw/sceneRunner.ts`, `sceneTemplates.ts`, `dialogue.ts`, `src/ui/scenePanel.ts` |
| Game view | In-game RTS camera angle, lens, controls | `src/render/gameView.ts`, `src/ui/gameControls.ts`, `src/ui/playNow.ts` |
| Misc | Replay build, battlefield dialog, material picker | `replay.html`, `vite.replay.config.ts`, `src/replay/`, `src/ui/battlefieldDialog.ts`, `materialPicker.ts` |
| Content | 18 concrete-wall models and 9 wall materials plus 5 blend/wall materials | `content/models/she/concrete_wall`, `content/materials/` |
| Tests | About 40 new test files | `tests/` |
| Docs | New pages for generators, mission and cinematics, plus README rewrite | `docs/`, `README.md` |

## Things to decide before merging

1. **README**: the fork rewrote it to describe the extra features. Decide whether to
   keep that wording, trim it, or fold it into the original's structure.
2. **`Claude/` folder**: the fork contains 12 files under `Claude/`. Decide whether they
   belong in the main repo or should be dropped.
3. **Scripts**: about 14 new files under `scripts/`. Check none depend on a local setup.
4. **Large assets**: the concrete-wall model and material files add binary weight.
   Check you are happy with that for the main repo.
5. **Versioning**: consider releasing the merged result as the next minor version
   (for example 0.5.0), as `dev` was used for 0.4.0.

## Checks to run on the merged result

```powershell
npm install
npm test
npm run build
```

Then open the editor and try one feature from each major area (a street, a lot, the
minimap, the skybox, Mission Studio and the Game view) to confirm the merged UI wiring
in `main.ts`, `editor.ts`, `toolbar.ts` and `inspector.ts` works.
