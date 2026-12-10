# Image prompts for Tripo: big props, cover and walls for Lambda Wars

Purpose: props made for an RTS-sized map instead of Half-Life 2 props scaled up or piled on each other. One model per piece of cover, wall or set dressing, at the size it is used. The prompts are for an image generator; the image then goes to Tripo (image to 3D). Nothing here has been run through Tripo yet, so treat the notes on what converts well as the vendor's and the research's advice, and check the first results before generating the whole set.

## What the sources say makes an image convert well

Verified from Tripo's own guides and papers (mostly vendor material; the principles agree across them, but the specific limits may have changed):

- **One object, centred, plain background.** Tripo: a clear, centred image on a plain background converts best; a solid white, grey or black background makes the edges easier to find. [Best images for image to 3D](https://www.tripo3d.ai/blog/best-images-for-image-to-3d), [Image types and formats](https://www.tripo3d.ai/tutorials/tripo-ai-best-image-types).
- **Front-facing or slightly angled view.** Tripo's help centre: this reconstructs best. [Better image-to-3D results](https://www.tripo3d.ai/help/features/how-to-get-better-image-to-3d-results-with-tripo-ai).
- **Lighting decides the texture.** Tripo calls lighting the input property most often behind disappointing texture; other sources advise even light without baked shadows or highlights. One practitioner prefers soft directional light because it shows form. So: soft, mostly even light, no hard cast shadow on the ground. [Check the input quality](https://www.tripo3d.ai/help/features/how-to-check-the-image-to-3d-input-quality), [SF3D, on baked-in shadows](https://arxiv.org/pdf/2408.00653).
- **Thin structures fail.** Wires, fences and railings often become solid, chunky blobs; very thin or perforated parts get simplified or broken. This is why the wall prompts below are thick and buttressed, and why wire fences are not asked for as open mesh. [Single image to 3D limits](https://www.tripo3d.ai/blog/explore/single-view-image-to-3d-limitations-and-fixes).
- **Shiny and transparent surfaces fail.** Glass and polished metal turn into flat diffuse patches. Ask for rusted, painted, matte materials and leave glass out.
- **Clutter fuses.** Background clutter becomes geometry, and low-contrast or overexposed images hide depth.
- **Resolution and format.** Sharp, high-resolution, not over-compressed (PNG or good JPEG; the vendor's limit is reported as under 10 MB).
- **Several views help.** Tripo's multiview takes a front view plus left, back and right (order front, left, back, right; two to four images; the front is required). Use it for pieces whose back matters (a wrecked tram). Generate the extra views from the same image, not from separate prompts, or they will not match. [Multiview node docs](https://docs.comfy.org/built-in-nodes/TripoMultiviewToModelNode).
- **Mesh settings.** Polycount and PBR are adjustable. Vendor figures conflict between pages (low-poly modes of roughly 1,000 to 20,000 faces); for a prop this size 3,000 to 15,000 faces is the vendor's PC range. [Game-ready checklist](https://www.tripo3d.ai/blog/game-ready-3d-asset-checklist).

Not verified: how well Tripo handles each piece below (no access here), and the Source side of the import (SMD or DMX export, a QC with `$scale`, a collision model, VMT and VTF materials). The engine has normal maps and phong but no metalness channel, so bake base colour and a normal map and drop the metallic map.

## Scale: design in Hammer units, not metres

A standing unit is 72 units tall in the game, and that is the one reference every source agrees on. The Valve wiki gives 16 units to a foot for architecture and about 12 for characters, so metre figures differ by who you ask; this editor uses 0.01905 m per unit. Write sizes in units and set them with `$scale` at import. The image generator cannot hold a size, only proportions, so each prompt gives a proportion and the table gives the target.

| Class | Size in units (long x deep x high) | Used for |
| --- | --- | --- |
| Low cover | 128 to 256 x 48 to 96 x 40 to 56 | A crouching squad can fire over it |
| High cover | 192 to 384 x 48 to 128 x 88 to 120 | Blocks sight for a standing unit (72) |
| Wall run | 384 to 640 x 24 to 48 x 100 to 160 | Plot edges, gates, funnels |
| Set dressing | 64 to 256 each way, 24 to 200 high | Fills a place so it is not bare |
| Landmark | 400 to 800 x 200 to 400 x 150 to 400 | One per place: wreck, tower base, gatehouse |

Cover is about the footprint of a few units, not of one. If a piece has to be built from five crates, it is one model of five crates.

## The look: "Half-Life 2" without copying it

What the sources agree City 17 is: faded Eastern European architecture (Soviet modernist and older tenements) with the Combine's angular, cold, inhuman additions latching onto it. So: worn concrete, brick and stucco, rust, improvised barricades from household junk, hand-painted resistance marks (the lambda), and the Combine as blue-white light strips, grey-blue slab metal and sharp edges. Use it as a style reference only, and never ask the generator to reproduce an existing model. [Valve wiki on City 17](https://developer.valvesoftware.com/wiki/City_17), [Antonov](https://en.wikipedia.org/wiki/Viktor_Antonov_(artist)).

## The prompt template

Fill the brackets; keep the rest unchanged so the whole set looks like one kit.

```
[SUBJECT, with its proportions: e.g. "long and low, about 5 times as long as high"], [MATERIALS and WEAR],
Eastern European post-Soviet city, Half-Life 2 City 17 style, grimy and weathered, muted desaturated colour,
single object, full object in frame and centred, three-quarter front view from slightly above,
plain light grey seamless background, soft even studio lighting, no hard cast shadow, no ground plane,
no people, no text, no logos, matte surfaces, solid opaque material, high detail, photorealistic game asset
```

Negative / avoid (for generators that take one): `text, writing, glass, transparent, reflective, chrome, wire mesh, chain-link, thin railings, background scenery, shadows on the floor, multiple objects, cropped, blurry, cartoon, lowpoly`.

## The prompts

Each box is complete: copy it as it is. Sizes are the target in Hammer units (long x deep x high), set at import; the generator only holds proportions, which is why each prompt says one.

**Negative prompt** (for generators that take one):

```text
text, writing, glass, transparent, reflective, chrome, wire mesh, chain-link, thin railings, background scenery, shadows on the floor, multiple objects, cropped, blurry, cartoon, lowpoly
```

### Cover

**1. Concrete barrier chain** (low cover, 256 x 64 x 48)

```text
three heavy concrete jersey barriers joined end to end as one long low wall, about 5 times as long as it is high, chipped edges, exposed rebar at one end, faded yellow and black hazard stripes, hand-painted white lambda symbol, Eastern European post-Soviet city, Half-Life 2 City 17 style, grimy and weathered, muted desaturated colour, single object, full object in frame and centred, three-quarter front view from slightly above, plain light grey seamless background, soft even studio lighting, no hard cast shadow, no ground plane, no people, no text, no logos, matte surfaces, solid opaque material, high detail, photorealistic game asset
```

**2. Sandbag emplacement** (low cover, 192 x 128 x 56)

```text
curved sandbag wall in a half circle, wide and low, stacked in staggered rows, torn and patched bags, dust, a few spilled sandbags at the base, two wooden stakes, Eastern European post-Soviet city, Half-Life 2 City 17 style, grimy and weathered, muted desaturated colour, single object, full object in frame and centred, three-quarter front view from slightly above, plain light grey seamless background, soft even studio lighting, no hard cast shadow, no ground plane, no people, no text, no logos, matte surfaces, solid opaque material, high detail, photorealistic game asset
```

**3. Junk barricade** (high cover, 256 x 96 x 100) · one model instead of a pile of props

```text
improvised street barricade welded from an overturned dumpster, a wardrobe, car doors, wooden pallets and sheet metal, wedged together as one solid mass, about 2.5 times as wide as it is high, rust and peeling paint, no gaps you can see through, Eastern European post-Soviet city, Half-Life 2 City 17 style, grimy and weathered, muted desaturated colour, single object, full object in frame and centred, three-quarter front view from slightly above, plain light grey seamless background, soft even studio lighting, no hard cast shadow, no ground plane, no people, no text, no logos, matte surfaces, solid opaque material, high detail, photorealistic game asset
```

**4. Wrecked tram on its side** (landmark, 512 x 140 x 120) · use multiview (front, left, back, right) from the same image: the back matters

```text
old Eastern European tram lying on its side as a long wall, about 4 times as long as it is high, burnt, windows empty and boarded, peeling red and cream paint, wheels exposed, smashed overhead pole, Eastern European post-Soviet city, Half-Life 2 City 17 style, grimy and weathered, muted desaturated colour, single object, full object in frame and centred, three-quarter front view from slightly above, plain light grey seamless background, soft even studio lighting, no hard cast shadow, no ground plane, no people, no text, no logos, matte surfaces, solid opaque material, high detail, photorealistic game asset
```

**5. Collapsed brick wall** (high cover, 320 x 128 x 96)

```text
section of a collapsed brick wall, jagged broken top, exposed rebar, a sloping apron of rubble and loose bricks in front, soot-stained, plaster peeling, about 3 times as wide as it is high, Eastern European post-Soviet city, Half-Life 2 City 17 style, grimy and weathered, muted desaturated colour, single object, full object in frame and centred, three-quarter front view from slightly above, plain light grey seamless background, soft even studio lighting, no hard cast shadow, no ground plane, no people, no text, no logos, matte surfaces, solid opaque material, high detail, photorealistic game asset
```

**6. Combine checkpoint slab** (high cover, 256 x 48 x 100) · the light strip can be a self-illuminated texture

```text
heavy angular grey-blue metal and concrete slab barrier, about 2.5 times as wide as it is high, chamfered edges, a recessed vertical blue-white light strip, rivets and hazard decals, cold industrial, clean but scuffed, Eastern European post-Soviet city, Half-Life 2 City 17 style, grimy and weathered, muted desaturated colour, single object, full object in frame and centred, three-quarter front view from slightly above, plain light grey seamless background, soft even studio lighting, no hard cast shadow, no ground plane, no people, no text, no logos, matte surfaces, solid opaque material, high detail, photorealistic game asset
```

**7. Tyre wall** (low cover, 192 x 80 x 56)

```text
stacked wall of old car tyres in a brick pattern bound with rope, about 3.5 times as wide as it is high, dirty rubber, a plank lashed across the top, muddy at the base, Eastern European post-Soviet city, Half-Life 2 City 17 style, grimy and weathered, muted desaturated colour, single object, full object in frame and centred, three-quarter front view from slightly above, plain light grey seamless background, soft even studio lighting, no hard cast shadow, no ground plane, no people, no text, no logos, matte surfaces, solid opaque material, high detail, photorealistic game asset
```

**8. Sandbagged crate fort** (high cover, 192 x 160 x 96)

```text
fortified corner made of stacked wooden supply crates reinforced with sandbags and a corrugated sheet roof, roughly as wide as it is deep, stencilled marks, rope, an open ammo box on top, Eastern European post-Soviet city, Half-Life 2 City 17 style, grimy and weathered, muted desaturated colour, single object, full object in frame and centred, three-quarter front view from slightly above, plain light grey seamless background, soft even studio lighting, no hard cast shadow, no ground plane, no people, no text, no logos, matte surfaces, solid opaque material, high detail, photorealistic game asset
```

### Walls

**9. Brick plot wall** (wall run, 480 x 36 x 120) · thick and buttressed so the generator keeps the volume

```text
long brick perimeter wall about 4 times as long as it is high, thick, with square buttress piers every few metres, a stepped broken top, patched with concrete, faded graffiti, moss at the base, one low section where it has fallen, Eastern European post-Soviet city, Half-Life 2 City 17 style, grimy and weathered, muted desaturated colour, single object, full object in frame and centred, three-quarter front view from slightly above, plain light grey seamless background, soft even studio lighting, no hard cast shadow, no ground plane, no people, no text, no logos, matte surfaces, solid opaque material, high detail, photorealistic game asset
```

**10. Concrete panel wall** (wall run, 512 x 32 x 140)

```text
thick wall built of three large grey concrete slab panels between heavy square posts, about 3.5 times as long as it is high, cracked, water-stained, a narrow gap between two panels, rusted steel brackets, Eastern European post-Soviet city, Half-Life 2 City 17 style, grimy and weathered, muted desaturated colour, single object, full object in frame and centred, three-quarter front view from slightly above, plain light grey seamless background, soft even studio lighting, no hard cast shadow, no ground plane, no people, no text, no logos, matte surfaces, solid opaque material, high detail, photorealistic game asset
```

**11. Corrugated metal fence** (wall run, 384 x 28 x 110)

```text
solid corrugated sheet-metal fence between chunky timber posts and diagonal braces, about 3.5 times as long as it is high, patched with different coloured panels, rust streaks, a small battered door cut in one panel, no open gaps, Eastern European post-Soviet city, Half-Life 2 City 17 style, grimy and weathered, muted desaturated colour, single object, full object in frame and centred, three-quarter front view from slightly above, plain light grey seamless background, soft even studio lighting, no hard cast shadow, no ground plane, no people, no text, no logos, matte surfaces, solid opaque material, high detail, photorealistic game asset
```

**12. Gate and gatehouse wall** (landmark, 640 x 120 x 150)

```text
thick stone and concrete wall about 4 times as long as it is high, a double steel gate in the middle and a small guard booth built into one side, heavy hinges, welded plates, peeling paint, sandbags against the base, Eastern European post-Soviet city, Half-Life 2 City 17 style, grimy and weathered, muted desaturated colour, single object, full object in frame and centred, three-quarter front view from slightly above, plain light grey seamless background, soft even studio lighting, no hard cast shadow, no ground plane, no people, no text, no logos, matte surfaces, solid opaque material, high detail, photorealistic game asset
```

**13. Combine barrier wall** (wall run, 384 x 40 x 120)

```text
tall angular grey-blue barrier wall about 3 times as long as it is high, segmented panels with a glowing blue-white strip along the top edge, chamfered corners, bolted base plates, cold and sterile, Eastern European post-Soviet city, Half-Life 2 City 17 style, grimy and weathered, muted desaturated colour, single object, full object in frame and centred, three-quarter front view from slightly above, plain light grey seamless background, soft even studio lighting, no hard cast shadow, no ground plane, no people, no text, no logos, matte surfaces, solid opaque material, high detail, photorealistic game asset
```

### Set dressing

**14. Rubble pile** (192 x 160 x 80)

```text
large heaped pile of broken concrete slabs, bricks, twisted rebar and plaster dust, with a half-buried wooden door, uneven, roughly as wide as it is deep, Eastern European post-Soviet city, Half-Life 2 City 17 style, grimy and weathered, muted desaturated colour, single object, full object in frame and centred, three-quarter front view from slightly above, plain light grey seamless background, soft even studio lighting, no hard cast shadow, no ground plane, no people, no text, no logos, matte surfaces, solid opaque material, high detail, photorealistic game asset
```

**15. Drum cluster** (96 x 96 x 60)

```text
six rusty oil drums on a wooden pallet, two lying on their sides, faded stencilled marks, a stained patch on the pallet, matte rusty metal, compact, Eastern European post-Soviet city, Half-Life 2 City 17 style, grimy and weathered, muted desaturated colour, single object, full object in frame and centred, three-quarter front view from slightly above, plain light grey seamless background, soft even studio lighting, no hard cast shadow, no ground plane, no people, no text, no logos, matte surfaces, solid opaque material, high detail, photorealistic game asset
```

**16. Burnt car wreck** (landmark, 200 x 90 x 70)

```text
burnt-out small Eastern European saloon car, no glass, flat tyres, peeling paint down to bare rust, one door hanging open, soot, about 2.8 times as long as it is high, Eastern European post-Soviet city, Half-Life 2 City 17 style, grimy and weathered, muted desaturated colour, single object, full object in frame and centred, three-quarter front view from slightly above, plain light grey seamless background, soft even studio lighting, no hard cast shadow, no ground plane, no people, no text, no logos, matte surfaces, solid opaque material, high detail, photorealistic game asset
```

**17. Cable and pipe junction** (64 x 64 x 160)

```text
squat concrete utility column about 2.5 times as high as it is wide, thick pipes and fat black cable bundles running in and out, a rusted junction box, bolted steel collar, Eastern European post-Soviet city, Half-Life 2 City 17 style, grimy and weathered, muted desaturated colour, single object, full object in frame and centred, three-quarter front view from slightly above, plain light grey seamless background, soft even studio lighting, no hard cast shadow, no ground plane, no people, no text, no logos, matte surfaces, solid opaque material, high detail, photorealistic game asset
```

**18. Resistance supply cache** (96 x 64 x 56)

```text
tarpaulin-covered pile of supply crates and sacks tied down with rope, a sloppy hand-painted lambda on a crate, a lantern on top, compact, Eastern European post-Soviet city, Half-Life 2 City 17 style, grimy and weathered, muted desaturated colour, single object, full object in frame and centred, three-quarter front view from slightly above, plain light grey seamless background, soft even studio lighting, no hard cast shadow, no ground plane, no people, no text, no logos, matte surfaces, solid opaque material, high detail, photorealistic game asset
```

**19. Combine scanner pylon** (64 x 64 x 200)

```text
tall angular grey-blue pylon, tapering, about 3 times as high as it is wide, a glowing blue-white light strip near the top, a small sensor array, cold clean metal, Eastern European post-Soviet city, Half-Life 2 City 17 style, grimy and weathered, muted desaturated colour, single object, full object in frame and centred, three-quarter front view from slightly above, plain light grey seamless background, soft even studio lighting, no hard cast shadow, no ground plane, no people, no text, no logos, matte surfaces, solid opaque material, high detail, photorealistic game asset
```

## Workflow, and what to check first

1. Generate the image at the highest resolution the generator allows; reject any with shadows on a floor, cropped edges, a second object or readable text.
2. Look at the proportion before spending credits: if it is not roughly the proportion in the prompt, regenerate rather than hope the model corrects it.
3. Run Tripo; if a back view matters, supply left, back and right views of the same image through multiview.
4. Choose a face budget by class: low cover 3,000 to 6,000, high cover and walls 6,000 to 12,000, landmarks 10,000 to 15,000. Bake the detail into the normal map.
5. In the model editor set the real size, put the origin on the floor in the middle of the footprint, and give it a simple collision hull rather than the render mesh.
6. Test the first one of each class in the game before generating the rest: size against a unit, sight lines over low cover, and whether the walls read at RTS camera height.

Open questions to settle with the first results: how thick a wall the generator keeps without turning it into a slab, and whether the Combine pieces carry their light strips as geometry or only as texture. Light strips as texture is fine (the engine can add self-illumination from a mask), and so is a flat wall done as a brush with a texture, in which case only the buttresses and gate need a model.
