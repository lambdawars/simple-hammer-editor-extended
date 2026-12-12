# Simple Hamer Editor...simpler

This is a fork of [LuukKnippenberg/simple-hammer-editor](https://github.com/LuukKnippenberg/simple-hammer-editor).
See the original for the full description.

New Source Engine map editor designed for Lambda Wars. Replaces individual prop and decal placement with larger paintbrush style tools. Creating streets involves placing lines instead of 3D modeling. Minimal or no brush editing with tools for drawing walls and automatic breakable wall patterns.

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
