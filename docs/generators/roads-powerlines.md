# Roads and powerlines

Both are drawn as a line of points: pick **Road** (key 7) or **Powerline** (key 9), or choose them in the Generate
menu, then click points. They snap to the grid (road points also snap onto existing roads to join them). Enter or a
double click builds, Backspace removes the last point, Escape steps back.

## Roads

Code: `src/gen/roads.ts`, `src/gen/streetMaterials.ts`.

| Style | Surface | Kerbs and pavements | Default width |
|---|---|---|---|
| Asphalt road | the game's asphalt with a dashed centre line | 8-unit kerbs, paving slabs | 256 + 2 × 96 |
| Cobbled street | cobble | yes | 192 + 2 × 64 |
| Tram street | cobble with two tracks of steel rails | yes | 320 + 2 × 96 |
| Dirt track | dirt, almost flush with the ground | none | 160 |

- **Corners** are rounded with a set radius, so every piece stays a small convex brush; slopes follow the points'
  heights. Long straights are cut into 512-unit pieces. Roads are `func_detail` and store their points and settings
  in `she_road`.
- **Crossings**: all roads are rebuilt together. The earlier road's surface wins where carriageways overlap, and
  kerbs and pavements give way to other roads, which opens T-junctions and crossings. Rails stay on top.
- **Rounded kerbs**: where two straight streets with kerbs cross or meet, the corner squares are cut out of kerbs
  and pavements and filled with a fillet of carriageway, a curved kerb and a quarter disc of pavement.
- **Editing**: selecting a road (or any of its brushes) shows the Road panel: style, width, pavement, corner radius
  and the street materials. Changes rebuild all roads. **Blend into ground** paints a worn dirt verge along both
  outer edges (or the whole width under a dirt track) on displacement terrain.
- **Fit to ground** (in the box while drawing and tuning a road) cuts and fills the terrain to the road and its branches,
  and does it again after every change: the ground first goes back to how it was, so a narrower or moved road leaves no
  old cut behind. Switched off, the ground comes back. Road and ground are one undo step. It stays on for the next road.

### Curved streets, grass banks and level ground

Code: `smoothLine` in `src/gen/roads.ts`, `src/gen/streetGround.ts`.

- **Curve** (on by default for new roads): the points are anchors of a smooth curve that passes through every one
  (a centripetal spline: no loops or overshoot, the ends keep their first direction), built as short chords, fewer on
  straights, more in bends. A few clicks make an S-bend. Off: straight stretches with rounded corners, as before
  (the corner radius only applies then). The pin note turns amber when a bend is tighter than the street's own
  half width, because the inside edge would fold.
- **Grass bank** (default 64, needs a pavement): a wedge of the terrain's grass from just under the top of the
  pavement down to the ground over that width, on both sides, so the pavement runs into the lawn with no step and
  no dark side. It gives way to crossing streets like the pavements do. The bank's material is `materials.verge`,
  else the terrain's blend material (a brush shows its first texture).
- **Level ground** (on while drawing; the **Level ground** button on a placed road): displacement terrain under the
  street, its kerbs, pavements and banks is levelled to the height of the centre line, across the street (the
  brushes lie parallel to the ground along the road, not across it), then grades back to the old ground over 256
  units. Where the street runs it makes a flat bench, so the bank meets the ground exactly. It is done once per road
  when drawn (and when width, pavement, bank or curve change in the Tune step); the grade creeps a little each time
  it is repeated, and a road moved afterwards leaves its old bench behind (undo, or the Ground tool's smooth).

### Metro set and streets in the terrain

Code: `src/gen/streetMaterials.ts` (the set), `src/gen/streetTerrain.ts`, `shapeTerrainStreets` in `src/gen/roadAction.ts`.

**What the metro map uses.** `hlw_metro_d.vmf` lays its streets as one cross-section, 688 units wide: a 176 pavement of
`concrete/concretefloor039a` (a displacement, level with the grass terrain `blends/ghetto_grass01`), a 16-wide kerb wall
of `concrete/concretewall072a`, then the road 16 units lower: a 128 edge strip (`concretefloor033b`, `033c` on the
other side), a 256 centre (`033a`, or the worn `033k` with its lane line) and the same again mirrored. The road is
`func_detail` brushes, the pavements and the grass are terrain.

**Street set: Metro** (Street set menu in the Road tool and the Road panel; also in the Map sketch): width 512,
pavement 176, kerb 16 × 16 (`materials.kerbW`, `kerbH`, so any set can have a bigger kerb), edge strip 128
(`gutterWidth`), the textures above. Picking a set fills the materials and, where the set has them, the width and
pavement.

**Surface: Terrain** (Road tool and Road panel): instead of brushes the street is painted into the displacement ground.
Per terrain vertex the heights are set across the street (road bed, then the pavement a kerb height higher, then the
lawn level with it, grading back over 256 units) and a MultiBlend material (`she/blend/street_metro` or
`street_city`: road, edge strip, pavement, lawn) is painted by distance from the centre line. Heights and weights
change over one vertex spacing around each boundary, so the edge the shader draws follows the real boundary and does
not step from vertex to vertex. The kerb is the one brush, standing where the road bed meets the pavement.

- Needs terrain under the street (Ground tool: turn the floor into terrain). Without it only the kerbs are built, and
  you get a note.
- The patches the street touches get the street's blend material; their earlier paint is dropped.
- Like the ground levelling above it is done when the street is drawn or edited; moving a street later leaves the old
  bench and paint behind (undo, or paint and smooth with the Ground tool).
- The edge is as sharp as the vertex spacing allows (64 units on a 512 patch at power 3; use smaller or higher-power
  patches for crisper edges). Lane lines are not painted; lay them as overlays with the dressing tool.

**Showing displacements**: **Show ▾ → Displacements** outlines every displacement patch in cyan with its vertex grid
faintly, so terrain and brushes can be told apart (above 500 patches only the outlines are drawn). The selection panel
counts brushes and displacements separately.

### Streets and ground as displacements (conforming ground)

Code: `src/gen/groundMesh.ts` (the geometry), `src/gen/groundBuild.ts` (displacement brushes), `src/examples/neighbourhood.ts`
(the test network), `tests/groundMesh.test.ts`, `tests/neighbourhoodMap.test.ts`. Test map: `maps/neighbourhood_ground_test.vmf`
(the streets of a suburban neighbourhood; `BUILD_MAP=1 npx vitest run tests/neighbourhoodMap.test.ts` writes it, `BUILD_MAP=metro` with
the metro textures).

Painting a street into terrain cannot be sharper than the terrain's vertices, so here the whole ground is built from
displacement quads that share their edges, each with its own full-resolution material:

- **Streets** are edges of a graph. Across each one: the carriageway, the kerb (a ramp 8 units up to the pavement, in the
  kerb material), the pavement, then a lot band reaching back from the pavement (default 560 units, shrunk in blocks too
  narrow for it). Along each one the bands are cut at chords (up to 640 units, within 8 of the curve).
- **Junctions**: where streets meet, the bands of neighbouring streets end on the same mitre lines (where their matching
  offset lines cross), and the road between the streets' ends is a polygon cut from its centre into one quad per corner.
  With a kerb-return radius (`cornerRadius`, or a node's third number) the corner is an arc: the road polygon takes the flare, and the
  kerb and pavement bands curve round it in segments; the lots fan out from the back corner. A dead end is closed by a half
  circle of road, kerb and pavement.
- **Blocks** are the faces of the graph. The back line of a block's lot band encloses a polygon that is cut into convex
  pieces and each piece into quads (`quadrangulate`), meeting the lots along collinear edges at one height.
- Nothing overlaps and no edge is left open: the tests check every quad is convex, no centroid lies inside another patch, and
  every patch edge (T-junctions where a long edge meets short ones count) is covered by others apart from the outside of the
  perimeter street. The neighbourhood is about 1,850 patches (the engine allows about 2,048 displacements).
- **Sides**: each side of a street has its own kerb and pavement width (`profile.left`, `profile.right`); a side with no
  pavement keeps a 10-unit strip in the lot's grass so that no band tapers to a triangle. A carriageway has a crown (2 units
  higher in the middle, flat at its ends) made of the displacement's own heights.
- **Curves**: a street's chords follow its curve within `tolerance` (2 units asked for); `buildGroundBudget` loosens that step by
  step until the patches fit `PATCH_BUDGET` (1,900 of the engine's roughly 2,048), and says what it took. Pushing displacement
  vertices sideways to bend long chords is not done: it would save patches but needs checking in the compiler.
- Heights: the road lies 8 units below the pavement, lots and blocks at the pavement's level; all patches are power 3 (81
  vertices). The ground is flat: it does not follow terrain, and a street graph must be closed (the test map has a perimeter
  street) so every block is a face.
- **Roads, pavements and verges**: every road is the one game asphalt (`concrete/concretefloor033a`), projected on the world so it runs on across
  patches and curves. A side's pavement is one displacement band from the road's edge, in a game concrete floor (`GroundMaterials.pavement`,
  default `concretefloor036a`, 1024 px; the kerb is the first few units of the band, a ramp, so it needs no patches of its own); a side with
  `pave: 0` is the same band in the lot's grass. Beside the pavement each lot has a **verge** (`GroundNetwork.verge`, 48 units): a narrow
  displacement of its own in the ground blend, so the ground tool's paint changes over a few units there (a lot's big patches blend over their
  whole vertex spacing). The Ground tool's Paint and Erase leave patches whose material is not a blend (streets, pavements) alone.
- **Lots above the street**: `GroundNetwork.lotRise` (12 on the test map) lifts the lots, verges and blocks above the pavement, smoothly: the ground at any point
  is the pavement's height plus the rise times a smoothstep of its distance from the pavement's edge over `riseWidth` (240), so it leaves the
  sidewalk level, climbs gradually and is flat beyond. Every patch takes its heights from that one function of position, so neighbours agree.
  The test map is about 1.8 times the size it was (the picture's layout at 18 units to a pixel, centred on the origin so it stays inside the
  engine's world), with 320-wide carriageways, 96 pavements, 400 kerb returns and 840 lots.
- **Sidewalks as overlays** are an option (`profile.sidewalk`, a width per side; `pave` 0): a strip of `info_overlay`s over the lot's ground
  along the kerb, in the game's own concrete (`content/materials/she/road/sidewalk*.vmt` are three-line wrappers making `concretefloor036a`,
  `028a`, `031a` usable as overlays). Overlays are limited to 512 a map and the strips use about 300 of them on the test map, and their ends
  are serrated where they meet face edges on curves, so the default is the bands. Road paint (centre lines, stop bars, crosswalks, seams) is
  planned by `planMarkings` but only made with `paint: true`, and needs game textures chosen for it.
  Each street has a `condition` (`new`, `worn`, `poor`) and may have `repaves`; it is written in a `she_ground` note on an `info_target` per
  street (name, condition, repaves and the ids of its brushes) for the detailing tool.
- Not in the editor's Road tool yet: the network is data (nodes, edges with the points they pass through, profiles). Houses on
  the lots (`lotAction.ts`) still work from the brush streets' frontage.

### Lots and houses

Code: `src/gen/streetLots.ts`, `src/gen/lotAction.ts`, `src/ui/lotPanel.ts`.

Every street has a **frontage** on each side: the line where its pavement ends, which follows the street round every
bend. The Road panel's **Lots** section cuts lots along it by width and depth and shows them over the map (green
outlines, a tick where the front faces). On a bend the lots are wedges: wider at the back on the outside, narrower on
the inside. A lot is left out when it would run into a street (its own or another), into another lot, or when the
inside of a tight bend squeezes it below 70 % of its size.

- **Build on lots** puts a house on every free lot (one undo step): **Detached houses** (an enterable one-floor house
  with its yard, 640 × 768) or **Townhouses** (a 3–4 floor building filling a 384 × 512 lot). Each is a normal block
  of buildings, turned to follow the street, with the street in front of it as a cut so the front wall faces the
  pavement. Lots that already hold a block are skipped, so it can be run again after adding road.
- **Face street** (building panel): moves a block onto the frontage nearest it (within 1200 units), long side along
  the street, and turns it to face it. Works on any block, including ones placed earlier.
- Sides, width, depth and the end margin (kept clear at the ends of a street, which also leaves room at junctions)
  are set in the panel. Lots are not stored: they are worked out from the street whenever the panel is shown.

### Street materials

Every part of a street can be chosen, per road in the Road panel or for the whole map in the Sketch's *Street look*:

| Part | Choices |
|---|---|
| Carriageway | asphalt (with the centre line), worn asphalt, setts, cobbles, concrete |
| Pavement | concrete, square slabs, large slabs, small tiles, bricks, cobbles |
| Kerb | concrete, stone, granite |
| Gutter | none, or a strip of setts, cobbles or concrete along each kerb |
| Round kerbs | a radius for the kerbs at street corners |

Ready-made sets: *City 17*, *Old town* (setts, square slabs, stone kerbs, cobbled gutters, round corners),
*Boulevard* (worn asphalt, large slabs, granite, setts gutters) and *Cobbled lane*.

A pavement's texture runs along the road and starts at the kerb, with whole tiles across its width, so slabs line
up and their borders run along both edges; a rounded corner's quarter disc carries on from its street. The setts
gutter shows only the setts strip of its texture.

### Roads in generated maps

Road cells in the Sketch and Generate map become roads through the same code: asphalt with kerbs and pavements in
the city, dirt tracks in the countryside, longest roads first so they run through junctions. Pavements stop 6 units
short of the building line, because pavements overlapping the buildings' base course push large maps past vbsp's
t-junction limit; drawing a pavement into a base course by hand can still do that. Bollards and parked cars are
only placed where the ground is pavement (`roadGround` knows the corner pieces).

## Powerlines

Code: `src/gen/powerlines.ts`. Poles stand at even spacing per leg and at every bend (turned to bisect it), on the
ground under each point. A sagging rope runs per wire from pole to pole (`move_rope` → `keyframe_rope` chains) and
is drawn in the viewport.

| Poles | Model | Wires |
|---|---|---|
| Wooden, two wires | `props_forest/utilitypole01b` | 2 |
| Wooden, three wires | `props_forest/utilitypole01d` (prop_dynamic) | 3 |
| Wide crossarm | `props_forest/utilitypole03a` (prop_dynamic) | 4 |
| City pole, side arm | `props_c17/utilitypole02b` | 2 |

- The pole models have no attachment points; the wire positions were measured from their geometry.
- **House feeds** (on by default): from each pole a wire runs to the nearest wall within 480 units, found by
  raycasting the map, and ends on the outer insulator of a wall bracket (`wallMount`) turned out from that wall.
- **Spacing** and **sag** are in the tool options. Selecting any pole or rope shows the Powerline panel (pole type,
  spacing, sag, feeds, delete); changes rebuild the whole line. The first pole stores the route.
- `utilitypole01a`, `01d` and `03a` were moved in the game's files without being recompiled, so vbsp can't load
  their vertex data as static props. The model loader reads their compiled-in name, and the compile dialog's static
  prop check converts them to `prop_dynamic`.

### Driveways and dropped kerbs

`GroundNetwork.driveways` (`{ lotWidth, width, wing, every }`) puts one driveway to a lot along each street side, alternating between the two sides. The pavement band and the verge are each cut into a stretch before, the drive and a stretch after. Across the drive the kerb drops to road level, flaring in and out over `wing` units, and the drive uses the concrete driveway material. Every cut keeps the shared edges collinear, so the ground stays closed.

When the map would pass the displacement limit the budget loop loosens the curves up to a tolerance of 12, then thins the driveways (every 2nd, 3rd, ... lot), and only then drops them. The test map uses a 1500-unit chord to leave room for about 88 driveways.

### Dressing the streets

`dressStreets(net, result, { kinds, amount, seed })` (`src/gen/streetDress.ts`) lays props along the built ground, and `buildGroundDocument` adds them as `prop_static` entities (`dress: false` leaves them out). It reads each street's side, pavement width and condition:

- **Lamp posts** on the pavement's back edge, alternating sides (every ~1500 units on a new street, 3600 on a poor one), their arm over the road.
- **Trees and bushes** in the grass verge, closer together on new streets.
- **Parked cars** at the kerb on streets wider than 440 units, in 340-unit slots, never across a driveway or near a junction; they face the way traffic on their side goes.
- **Bins and benches** on the pavement (more bins on poor streets).

Everything is placed by distance along the street and checked against the ground patch under it, so nothing lands on a driveway, a junction or the road. The same network always dresses the same way.

**Controls.** A `dress` setting (`{ amount, seed, sides, kinds }`) goes on the network and on any street, the street's winning over the network's:

```ts
dress: { seed: 4, kinds: { car: { amount: 0.5 }, tree: { amount: 2 }, bin: { models: ['props_junk/trashdumpster01a_static'] }, bench: { off: true } } }
```

`amount` scales everything (0 leaves the street bare), `kinds` scales or switches off one kind or gives the models to choose from, `sides` keeps one side of the street, and a new `seed` gives another arrangement. `dressStreets` also takes `only` (kinds) and `streets` (edge indexes) to lay part of it again. Every prop carries `she_street` (its street) and `she_dress` (its kind) keys, so a later pass can tell them from props placed by hand.

### The Streets tool

Key `Y` (rail: Streets). Click points on the ground to lay a street through them; clicking on an existing street (or a street's end) finishes the street there and joins it, splitting the street it meets. Enter or a double click builds; Backspace removes the last point, Esc cancels, Alt+click selects a street.

The map keeps one street network (on an `info_target` named `she_streets`): its streets, sizes (`streetWidths.ts`), conditions, centre lines and the lot, verge, driveway and dressing settings. The panel edits a working copy and **Build streets** replaces the ground (displacements, notes) and the props along it as one undo step; if only the dressing changed, only the props are laid again. Props placed by hand and everything else in the map stay. The panel's Dressing section is `DressConfig` (amount, sides, layout seed with a 🎲 button, each kind on/off with its own amount); a selected street has its own dressing amount.

Crossings: a street drawn across others is cut into streets that meet at each crossing (and the streets it crosses are split there), so a crossing is an ordinary four-way junction.

Editing points: with no street being drawn, the street ends and junctions are pins (and the selected street's bends, as small squares). Drag a pin to move it, and the ground is rebuilt when you let go (Esc while dragging cancels). A street end dropped within 120 units of another node joins it. Shift+click the selected street adds a bend, Alt+click a bend removes it, and a click on an end or junction starts a new street from it.

Limits: the engine's displacement limit applies, and the builder loosens curves and thins driveways to stay under it; each move rebuilds all the ground (about 2 s for a neighbourhood).

### Sharp bends

A street drawn through a sharp corner used to pinch: the curve through the point was tighter than the street is wide, so the inside kerb and pavement collapsed. Now, when a street's curve would be tighter than its width, pavements and kerb (`half + pavement + kerb + 96` units, or `bendRadius` when set), the corners of that street (turns over about 26 degrees) are rounded to that radius first, and the inside keeps its pavement. Gentle curves are left alone. If the stretches beside a corner are too short to round it, the build says so ("a bend ... is tighter than the street is wide"): move the points apart or straighten it. `bendRadius` (panel: Network, Bend radius; 0 is automatic) sets the radius for the whole network.

For a real corner, a hard turn between two streets, end one street and start another at the same point: the junction then rounds the corner with a kerb return of the network's corner radius.
