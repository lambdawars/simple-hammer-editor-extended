# simple-hammer-editor

Mapping for **Lambda Wars** (Source Engine) with far less Hammer work: draw what you want, and the editor builds the
geometry and places the detail. It runs in the browser and saves ordinary `.vmf` files, so Hammer can still open them.

This is a fork of [LuukKnippenberg/simple-hammer-editor](https://github.com/LuukKnippenberg/simple-hammer-editor).
See the original for the full description of the base editor. This page covers where the fork is heading.

## How it changes mapping

| Instead of | You | Status |
|---|---|---|
| Rebuilding a plan brush by brush | Draw the layout and generate the map | Working |
| Tracing a plan or map image by hand | Turn the image into a map automatically | **Planned** |
| Modelling every street | Click out streets and drag them into shape: curves, kerbs, pavements, junctions, driveways | Working |
| Splitting and walling land by hand | Resize, merge, split and wall the lots along the streets | Working |
| Placing props and decals one at a time | Brush groups of props and decals over surfaces | Working |
| Rotating props and fixing floating ones by eye | Brush to settle them on the ground, or nudge them for variety | Working, new |
| Building fences from brushes and models | Draw a line | Working |
| Carving damaged walls | Break a wall the way its material breaks | Working |
| Wiring missions entity by entity | Plan objectives and flow visually | **In development** |

The goal is little or no brush editing. It's still there when you need it.

The street, lot and prop settling tools are new: tested in the editor, not yet in a compiled map.

## Getting started

You need Windows, [Lambda Wars](https://store.steampowered.com/app/270370/), [Node.js](https://nodejs.org/) 22 or newer
and, for compiling, the free **Alien Swarm - SDK**.

```bash
git clone https://github.com/minkyan/simple-hammer-editor.git
cd simple-hammer-editor
npm ci
npm run dev        # then open http://localhost:5190
```

The start screen checks your setup. Press **?** in the editor for keys. Main tools: **Y** streets, **7** props,
**V** capture areas, **G** generators (fences, roads, buildings).

## More

- [Documentation](docs/README.md)
- [Streets and lots](docs/generators/roads-powerlines.md) · [props](docs/generators/props.md) ·
  [fences](docs/generators/fences.md) · [breaking walls](docs/generators/breaking.md) · [missions](docs/mission.md)

## License

The code is [MIT](LICENSE), original work © Luuk Knippenberg. The license does not cover Lambda Wars, Half-Life 2 or
Alien Swarm content. The [original README](https://github.com/LuukKnippenberg/simple-hammer-editor#license) lists the
game-derived files the repository includes.
