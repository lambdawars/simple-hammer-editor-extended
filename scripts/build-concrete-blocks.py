"""
Builds the editor's concrete block material from the sculpted wall: content/materials/she/walls/concreteblocks01
(LightmappedGeneric for brush walls) and models/she/concrete_wall/concreteblocks01 (VertexLitGeneric, the same
textures, for the ruined-end models).

1. scripts/concrete-blocks-bake.py (Blender) bakes the front of piece02 into a normal map and ambient occlusion.
2. Here a tile is cut from the bake: ten courses (rows 26-538 of the bake, 128 units, clear of the hole near the
   bottom) by eight blocks (from the head joint at 108), the edges blended with what lies past them so it repeats
   without a seam, and stretched to 1024 x 512 (256 x 128 units at the usual scale of 0.25).
3. The colour is a plain concrete grain (concrete/concretefloor011a) with a slight tint per block, times the baked
   ambient occlusion: the mortar joints and chips come out dark without any light.
4. The normal map is turned to Source's convention (green down) and both are written as DXT1 VTFs with their mip
   maps (scripts/vtfwrite.py).

Run from the repo: python scripts/build-concrete-blocks.py (needs Blender and the dev server for the grain texture).
"""
import glob, os, struct, subprocess, sys, tempfile, urllib.request
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from vtfwrite import TEXTUREFLAGS_NORMAL, write_vtf  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONTENT = os.path.join(ROOT, 'content', 'materials')
NAME = 'concreteblocks01'
GRAIN = 'concrete/concretefloor011a'
TOP, BOTTOM = 26, 538          # mortar lines in the bake: ten courses
LEFT, BLOCKS, BLOCK = 108, 8, 101.25   # a head joint, blocks across, pixels a block in the bake
BLEND = 16                     # pixels blended at each edge
W, H = 1024, 512


def blender():
    if os.environ.get('BLENDER'): return os.environ['BLENDER']
    found = sorted(glob.glob('C:/Program Files/Blender Foundation/Blender */blender.exe'), key=lambda p: [int(x) for x in os.path.basename(os.path.dirname(p)).split(' ')[-1].split('.')])
    if not found: sys.exit('Blender not found: set BLENDER to blender.exe')
    return found[-1]


def read_vtf_dxt(buf):
    """The top mip of a DXT1/DXT5 or BGR888 VTF as RGB."""
    w, h = struct.unpack('<HH', buf[16:20]); fmt = struct.unpack('<i', buf[52:56])[0]
    if fmt == 3: return np.frombuffer(buf[len(buf) - w * h * 3:], np.uint8).reshape(h, w, 3)[:, :, ::-1].astype(np.float32)
    block = 8 if fmt == 13 else 16
    d = np.frombuffer(buf[len(buf) - w * h // 16 * block:], np.uint8).reshape(-1, block)
    if block == 16: d = d[:, 8:]
    c0 = d[:, 0].astype(np.uint32) | d[:, 1].astype(np.uint32) << 8
    c1 = d[:, 2].astype(np.uint32) | d[:, 3].astype(np.uint32) << 8
    rgb = lambda c: np.stack([((c >> 11) & 31) * 255 / 31, ((c >> 5) & 63) * 255 / 63, (c & 31) * 255 / 31], 1)
    a, b = rgb(c0), rgb(c1)
    pal = np.stack([a, b, (2 * a + b) / 3, (a + 2 * b) / 3], 1)
    bits = d[:, 4].astype(np.uint32) | d[:, 5].astype(np.uint32) << 8 | d[:, 6].astype(np.uint32) << 16 | d[:, 7].astype(np.uint32) << 24
    px = np.stack([pal[np.arange(len(d)), (bits >> (2 * i)) & 3] for i in range(16)], 1)
    return px.reshape(h // 4, w // 4, 4, 4, 3).transpose(0, 2, 1, 3, 4).reshape(h, w, 3).astype(np.float32)


def tile(img):
    """Ten courses by eight blocks, edges blended with what lies past them, to W x H."""
    x0, x1 = LEFT, int(round(LEFT + BLOCKS * BLOCK))
    out = img[TOP:BOTTOM, x0:x1].copy()
    for k in range(BLEND):
        t = k / BLEND
        out[:, k] = img[TOP:BOTTOM, x1 + k] * (1 - t) + out[:, k] * t       # carries on from the right edge
        out[k, :] = img[BOTTOM + k, x0:x1] * (1 - t) + out[k, :] * t         # carries on from the bottom edge
    return np.asarray(Image.fromarray(np.clip(out, 0, 255).astype(np.uint8)).resize((W, H), Image.LANCZOS)).astype(np.float32)


def main():
    work = tempfile.mkdtemp(prefix='she_blocks_')
    subprocess.run([blender(), '-b', '--factory-startup', '--python', os.path.join(ROOT, 'scripts', 'concrete-blocks-bake.py'), '--', work], capture_output=True)
    nrm = np.asarray(Image.open(os.path.join(work, 'blocks_normal_full.png')).convert('RGB')).astype(np.float32)
    ao = np.asarray(Image.open(os.path.join(work, 'blocks_ao_full.png')).convert('RGB')).astype(np.float32)
    nrm_t, ao_t = tile(nrm), tile(ao)[:, :, 0] / 255
    v = nrm_t / 127.5 - 1
    v /= np.maximum(1e-6, np.linalg.norm(v, axis=2, keepdims=True))
    v[:, :, 1] *= -1                     # Blender bakes green up; Source wants green down
    normal = (v + 1) * 127.5

    port = os.environ.get('SHE_PORT', '5190')
    grain = read_vtf_dxt(urllib.request.urlopen('http://localhost:%s/api/file?path=materials/%s.vtf' % (port, GRAIN)).read())
    g = np.asarray(Image.fromarray(grain.astype(np.uint8)).resize((512, 512))).astype(np.float32)
    grain = np.tile(g, (1, 2, 1))
    # a slight tint per block: courses of 51.2 px, blocks of 128 px, every other course half a block over
    rng = np.random.default_rng(7)
    ys, xs = np.mgrid[0:H, 0:W]
    course = (ys // (H / 10)).astype(int)
    blk = ((xs - (course % 2) * 64) // 128).astype(int) % 8
    tint = rng.uniform(0.88, 1.08, (10, 8))[course, blk][:, :, None] * np.array([1.0, 0.99, 0.97])
    ao_soft = 0.35 + 0.65 * ao_t ** 1.4
    colour = grain * tint * ao_soft[:, :, None]

    for folder, shader in (('she/walls', 'LightmappedGeneric'), ('models/she/concrete_wall', 'VertexLitGeneric')):
        d = os.path.join(CONTENT, *folder.split('/'))
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, NAME + '.vmt'), 'w', newline='\n') as f:
            f.write('"%s"\n{\n\t"$basetexture" "she/walls/%s"\n\t"$bumpmap" "she/walls/%s_normal"\n\t"$surfaceprop" "concrete"\n}\n' % (shader, NAME, NAME))
    tex = os.path.join(CONTENT, 'she', 'walls')
    write_vtf(os.path.join(tex, NAME + '.vtf'), colour, 0)
    write_vtf(os.path.join(tex, NAME + '_normal.vtf'), normal, TEXTUREFLAGS_NORMAL, normal=True)
    Image.fromarray(np.clip(colour, 0, 255).astype(np.uint8)).save(os.path.join(work, 'colour.png'))
    print('written', tex, '(previews in', work + ')')


if __name__ == '__main__':
    main()
