"""
The arctic ground blend, content/materials/she/blend/arctic_tundra.vmt: a four-layer MultiBlend for the ground the arctic
rocks stand in, made from the photos in the arctic textures folder. In each painted layer the texture's alpha is its blend mask: how much paint a pixel needs before it shows
(low shows first), so one surface breaks into another in ragged patches that follow its stones and cracks.

  layer 1  frosty gravel                        ($basetexture)
  layer 2  dark rock                            ($basetexture2)
  layer 3  gravel with snow between its stones  ($basetexture3)
  base     snow                                 ($basetexture4)

Run from the repo: python scripts/build-arctic-ground.py
"""
import glob, os, sys
import numpy as np
from PIL import Image
from scipy import ndimage

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from vtfwrite import BGR888, DXT5, TEXTUREFLAGS_EIGHTBITALPHA, TEXTUREFLAGS_NORMAL, write_vtf  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'content', 'materials', 'she', 'blend')
TEX = os.environ.get('ARCTIC', r'C:\lambda wars\assets\arctic environment') + '/textures'
N = 1024        # one tile is 512 units on the ground at the usual scale of 0.5: two pixels a unit


def noise(cells, octaves=4, seed=0):
    """Tiling fractal noise in 0..1, `cells` features across the tile."""
    r = np.random.default_rng(seed)
    out, amp, total = np.zeros((N, N), np.float32), 1.0, 0.0
    for o in range(octaves):
        c = cells * 2 ** o
        g = r.random((c, c)).astype(np.float32)
        g = np.pad(g, ((1, 2), (1, 2)), mode='wrap')
        big = np.asarray(Image.fromarray(g).resize(((c + 3) * N // c, (c + 3) * N // c), Image.BICUBIC))
        out += big[N // c: N // c + N, N // c: N // c + N] * amp
        total += amp
        amp *= 0.5
    out /= total
    return np.clip((out - out.mean()) / (out.std() * 4) + 0.5, 0, 1)


def photo(words, gain=1.0, times=1):
    """One of the arctic textures, made to tile: each edge fades into the picture from half a tile away. `times` 2
    fits it twice each way into the tile, so its stones come out half the size."""
    path = next(f for f in sorted(glob.glob(TEX + '/*')) if words in os.path.basename(f))
    side = N // times
    a = np.asarray(Image.open(path).convert('RGB').resize((side, side), Image.LANCZOS)).astype(np.float32)
    ramp = np.clip((1 - np.abs(np.linspace(-1, 1, side))) / 0.3, 0, 1)
    w = np.minimum.outer(ramp, ramp)[:, :, None]
    a = a * w + np.roll(a, (side // 2, side // 2), (0, 1)) * (1 - w)
    return np.clip(np.tile(a, (times, times, 1)) * gain, 0, 255)


def rank(a):
    """Spreads a picture's values evenly over 0..1, so a mask opens at a steady rate as more is painted."""
    r = np.empty(a.size, np.float32)
    r[np.argsort(a, axis=None, kind='stable')] = np.linspace(0, 1, a.size)
    return r.reshape(a.shape)


def light(col, soften=3):
    return ndimage.gaussian_filter(col.mean(axis=2), soften, mode='wrap')


def breakup(relief, seed, share=0.55, cells=5):
    """A blend mask: patchy, ragged noise, bent by the picture's own relief so that edges follow stones and cracks."""
    return 0.1 + 0.8 * rank((1 - share) * rank(noise(cells, 6, seed)) + share * rank(relief))


def relief(col):
    """The picture read as a height: its light parts stand out, its dark cracks sink. Fine grain and whole stones both
    count; anything broader than a stone is lighting in the photo, not shape, and is left out."""
    g = col.mean(axis=2) / 255
    blur = lambda s: ndimage.gaussian_filter(g, s, mode='wrap')
    return (blur(1) - blur(5)) * 0.6 + (blur(4) - blur(24))


def save(name, col, mask, depth, shade):
    """`depth` is how strongly the normal map tilts the light; `shade` how far the cracks are darkened in the colour."""
    h = relief(col)
    # green down, as Source wants it
    dy, dx = ((np.roll(h, -1, a) - np.roll(h, 1, a)) / 2 for a in (0, 1))
    n = np.dstack([-dx * depth, -dy * depth, np.ones_like(h)])
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    half = np.asarray(Image.fromarray(((n + 1) * 127.5).astype(np.uint8)).resize((N // 2, N // 2), Image.LANCZOS))
    write_vtf(os.path.join(OUT, name + '_normal.vtf'), half.astype(np.float32), TEXTUREFLAGS_NORMAL, normal=True, fmt=BGR888)
    hollow = np.clip((ndimage.gaussian_filter(h, 6, mode='wrap') - h) * 6, 0, 1)
    col = np.clip(col * (1 - shade * hollow[:, :, None]), 0, 255)
    write_vtf(os.path.join(OUT, name + '.vtf'), np.dstack([col, np.clip(mask, 0, 1) * 255]), TEXTUREFLAGS_EIGHTBITALPHA, fmt=DXT5)


def main():
    os.makedirs(OUT, exist_ok=True)
    snow = photo('Antarctic_snow_surface')
    gravel = photo('frost_crystals', 1.0, 2)
    rock = photo('Weathered_volcanic_basalt_rock_s', 1.15, 2)
    # the step between gravel and snow: the same gravel, with snow lying in the gaps between its stones
    low = rank(0.5 * rank(-light(gravel, 3)) + 0.5 * rank(noise(12, 4, 7)))
    lies = np.clip((low - 0.5) / 0.08, 0, 1)[:, :, None]           # snow on the lower half, with a crisp edge
    dusted = gravel * (1 - lies) + snow * 0.94 * lies
    save('arctic_tundra_gravel', gravel, breakup(-light(gravel, 2), 31, 0.6), 16, 0.3)
    save('arctic_tundra_rock', rock, breakup(-light(rock, 3), 51, 0.5), 18, 0.25)
    save('arctic_tundra_dusted', dusted, breakup(-light(dusted, 2), 61, 0.5), 10, 0.15)
    save('arctic_tundra_snow', snow, np.ones((N, N)), 7, 0.12)
    # how sharply one layer gives way to the next: the same everywhere, fairly crisp
    write_vtf(os.path.join(OUT, 'arctic_tundra_edge.vtf'), np.dstack([np.zeros((4, 4, 3)), np.full((4, 4), 0.11 * 255)]), TEXTUREFLAGS_EIGHTBITALPHA, fmt=DXT5)
    out = '"MultiBlend"\n{\n\t"%keywords" "wars"\n'
    # (the last one is the base: snow is what shows wherever nothing is painted)
    for i, (tex, surface) in enumerate((('gravel', 'gravel'), ('rock', 'rock'), ('dusted', 'snow'), ('snow', 'snow'))):
        n = str(i + 1) if i else ''
        out += '\n\t"$bumpmap%s" "she/blend/arctic_tundra_%s_normal"' % (n, tex)
        out += ('\n\t"$basetexture%s" "she/blend/arctic_tundra_%s"\n\t"$spectexture%s" "she/blend/arctic_tundra_edge"\n'
                '\t"$surfaceprop%s" "%s"\n\t"$scale%s" "1.00"\n\t"$rotation%s" "0.0"\n') % (n, tex, n, n, surface, n, n)
    out += '\n\t"%tooltexture" "she/blend/arctic_tundra_snow"\n\t"$fow" "_rt_fog_of_war"\n}\n'
    with open(os.path.join(OUT, 'arctic_tundra.vmt'), 'w', newline='\n') as f: f.write(out)


if __name__ == '__main__':
    main()
