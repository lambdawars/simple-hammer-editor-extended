# Minimap and 3D overview

**File › Minimap & 3D overview…** (`src/minimap/`, `src/ui/minimapDialog.ts`).

The **Map** list takes the open map or any compiled `.bsp` of the game, for maps whose `.vmf` is not at hand: brushes,
displacements, capture areas, the map boundary, trees and large props are read from it (the Photo style needs the open
map; compressed `.bsp` files are not read).

## Minimap

The open map is drawn straight down, fitted to its `func_map_boundary` (the whole map without one), as a 1024×1024
image with no screenshots or aligning.

- **Two versions:** *In-match* goes into the game; *Lobby and briefing* is a picture you save as a PNG. Each keeps its
  own settings.
- **Style:** *Combine terminal*, *Kleiner's lab monitor*, *Resistance field map*, *Hologram table*, *Civil Protection
  scanner* (all drawn in code, `src/minimap/looks.ts`), *Tactical* (flat muted surfaces) or *Photo* (the editor's
  textured view).
- **Layers:** the style's frame, a title, zone names, trees, props, terrain lines and water, each on or off; the capture
  zone colour; your own title and zone names, remembered per map in this browser.
- With a frame or title on, the image has a wider margin (the `.res` scale follows).
- **Outside the bounds:** darkened with a soft edge, a thin line only, or left as it is.
- **Capture zones:** drawn from the map's `trigger_capture_area` brushes and their control points.
- **Write into the game** puts `materials/overviews/<map>.vtf` and `.vmt` in the game folder and sets `material`,
  `pos_x`, `pos_y`, `scale`, `rotate` and `zoom` in `maps/<map>.res`, keeping the other keys there.
- A minimap the editor did not make (also one in a packed file) is only replaced after **Replace the existing
  minimap**; loose files it replaces are kept beside them as `.bak`.
- **Update on compile** writes it again on every Compile & test.

## 3D overview

Roads, water, buildings, trees and capture areas as a hologram: drag to turn, wheel to zoom, teal or amber, with a
height slider. **Save picture** writes a 1920×1080 PNG.

- **Export data (JSON)**, for a user interface to draw itself: `bounds`, `ground`, `roads` and `water` (polygons),
  `buildings` (`outline`, `base`, `top`, heights above the ground level), `trees`, `zones` (`name`, `outline`, `flag`).
  Coordinates are world units.
- **Export model source (SMD, QC)** for a table-top hologram, 96 units across, using the game's
  `models/effects/vol_light001` material. Compiling it with studiomdl has not been tried.

## Limits

Surfaces are told apart by material name, so unusual materials read as plain ground. Props other than trees and
vehicles are not drawn. The game may draw its own lines on the minimap, which an image cannot change.
