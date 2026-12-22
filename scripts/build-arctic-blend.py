"""
The test ground blend: snow and dry grass breaking up over rock (content/materials/she/blend/arctic_breakup.vmt).
Each painted layer carries a mask in its base texture's alpha: the MultiBlend shader shows a layer where the paint
weight reaches that alpha, so with no softness map the edge breaks into ragged patches.

    python scripts/build-arctic-blend.py <folder of the arctic textures> <Lambda Wars' nature/forest_grass_01.vtf>
"""
import glob, io, os, struct, sys
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(__file__))
from vtfwrite import DXT1, DXT5, TEXTUREFLAGS_EIGHTBITALPHA, write_vtf  # noqa: E402

OUT = os.path.join(os.path.dirname(__file__), '..', 'content', 'materials', 'she', 'blend')
SIZE = 1024


def source(folder, words):
    f = sorted(glob.glob(os.path.join(folder, words + '*.jpg')))
    if not f: sys.exit('no texture ' + words)
    return np.asarray(Image.open(f[0]).convert('RGB').resize((SIZE, SIZE), Image.LANCZOS), np.float32)


def top_mip(path):
    d = open(path, 'rb').read()
    w, h = struct.unpack('<HH', d[16:20])
    n = w * h // 2      # DXT1: the largest mip is last
    dds = (b'DDS ' + struct.pack('<7I44x', 124, 0x81007, h, w, n, 0, 0) + struct.pack('<2I4s5I', 32, 4, b'DXT1', 0, 0, 0, 0, 0)
           + struct.pack('<5I', 0x1000, 0, 0, 0, 0))
    return np.asarray(Image.open(io.BytesIO(dds + d[-n:])).convert('RGB').resize((SIZE, SIZE), Image.LANCZOS), np.float32)


def noise(seed, cells):
    """Smooth noise that tiles, with features about SIZE / cells across."""
    r = np.random.default_rng(seed).standard_normal((SIZE, SIZE))
    f = np.hypot(*np.meshgrid(np.fft.fftfreq(SIZE) * SIZE, np.fft.fftfreq(SIZE) * SIZE))
    n = np.fft.ifft2(np.fft.fft2(r) * np.exp(-(f / cells) ** 2)).real
    return n / n.std()


def mask(rgb, seed, grain):
    """Patches, their rims, and the texture's own light and dark; spread evenly, so paint weight = share covered."""
    lum = rgb.mean(2)
    v = noise(seed, 5) + 0.7 * noise(seed + 1, 18) + 0.35 * noise(seed + 2, 60) - grain * (lum - lum.mean()) / lum.std()
    order = v.ravel().argsort().argsort().reshape(v.shape) / (v.size - 1)
    return 8 + order * 239


if len(sys.argv) != 3: sys.exit(__doc__)
folder, grass_vtf = sys.argv[1:]
os.makedirs(OUT, exist_ok=True)
rock = source(folder, 'Dark_grey_rock_face')
snow = source(folder, 'Antarctic_snow_surface')
grass = top_mip(grass_vtf)
# dry tundra grass: most of the green taken out, a little warmer and lighter
grey = grass.mean(2, keepdims=True)
grass = np.clip((grey + (grass - grey) * 0.35) * np.array([1.22, 1.08, 0.82], np.float32), 0, 255)
write_vtf(os.path.join(OUT, 'arctic_rock.vtf'), rock, 0, fmt=DXT1)
for name, rgb, seed, grain in (('arctic_snow_mask', snow, 11, 0.15), ('arctic_grass_mask', grass, 23, 0.8)):
    write_vtf(os.path.join(OUT, name + '.vtf'), np.dstack([rgb, mask(rgb, seed, grain)]), TEXTUREFLAGS_EIGHTBITALPHA, fmt=DXT5)

# slots 1-3 take their share in order, slot 4 (the bare rock) gets what is left (src/edit/multiblend.ts)
slots = [('she/blend/arctic_snow_mask', None, 's'), ('she/blend/arctic_grass_mask', None, 'g'),
         ('she/blend/arctic_rock', None, 'r'), ('she/blend/arctic_rock', 'nature/forest_grass_10a_spec', 'r')]
prop = {'s': 'snow', 'g': 'grass', 'r': 'rock'}
lines = ['"MultiBlend"', '{', '\t"%keywords" "wars"']
for i, (tex, spec, kind) in enumerate(slots):
    n = '' if i == 0 else str(i + 1)
    lines += ['', '\t"$basetexture%s" "%s"' % (n, tex)] + (['\t"$spectexture%s" "%s"' % (n, spec)] if spec else [])
    lines += ['\t"$surfaceprop%s" "%s"' % (n, prop[kind]), '\t"$scale%s" "1.00"' % n, '\t"$rotation%s" "0.0"' % n]
lines += ['', '\t"%tooltexture" "she/blend/arctic_rock"', '\t"$fow" "_rt_fog_of_war"', '}', '']
open(os.path.join(OUT, 'arctic_breakup.vmt'), 'w', newline='\n').write('\n'.join(lines))
print('wrote arctic_breakup')
