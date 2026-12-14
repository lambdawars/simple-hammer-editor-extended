# Simple Hammer Editor...simpler

This is a fork of [LuukKnippenberg/simple-hammer-editor](https://github.com/LuukKnippenberg/simple-hammer-editor).
See the original for the full description.

New Source Engine map editor designed for Lambda Wars. Replaces individual prop and decal placement with larger paintbrush style tools. Creating streets involves placing lines instead of 3D modeling. Very minimal brush editing with tools for drawing walls and breakable wall patterns.

## New in this fork
- Street creation tool that uses displacements instead of brushes.
  - Lots connected to streets have parameters for walls, capture zones, buildings.
  - Parameters for filling streets with props and decals.
- Automatically break brush based walls with different patterns.
- Props and decals
  - Tools for placing large groups of props and decals.
  - Nudge tool automatically adds slight rotation variety to groups of props.
  - Sink tool automatically lowers props, so they touch the ground and are correctly rotated.
  - Props are laid as composed groups: barricade lines, firing positions, crate stacks, furnished corners.
- Layout creator: sketch areas of a map and generate it.
- Simpler 3D skybox creation and editing: edit it at full size, it is shrunk when compiling.
- Automatic minimap creation, with a 3D hologram overview.

The newer tools are tested in the editor, not yet in the game.

## In Progress
- Ability to convert top down map images to a usable layout.
- Intuitive mission designer.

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
- [Layout creator](docs/layout.md) · [building workshop](docs/workshop.md) · [3D skybox](docs/skybox.md) ·
  [minimap](docs/minimap.md)

## License

The code is [MIT](LICENSE), original work © Luuk Knippenberg. The license does not cover Lambda Wars, Half-Life 2 or
Alien Swarm content. The [original README](https://github.com/LuukKnippenberg/simple-hammer-editor#license) lists the
game-derived files the repository includes.
