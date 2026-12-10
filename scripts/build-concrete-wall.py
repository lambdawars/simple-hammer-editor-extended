"""
Builds the broken wall ends (content/models/she/concrete_wall/wall_256_ruined{a,b,c}.mdl) that the fence generator's
"Block wall, ruined ends" puts at the open ends of a brush wall of the editor's concrete blocks.

scripts/concrete-wall-blender.py turns the sculpted pieces broken01-03 (in "C:/lambda wars/models/modular walls/concrete
wall 01") into low-poly meshes with their own UVs and bakes the sculpt onto them (normal map, ambient occlusion). Here
each gets its colour (the same plain concrete grain as the blocks, concrete/concretefloor011a, times its ambient
occlusion), its textures (DXT1, scripts/vtfwrite.py) and a VertexLitGeneric material in
content/materials/models/she/concrete_wall, and studiomdl compiles it ($staticprop, a $concave collision model of boxes).

Run from the repo: python scripts/build-concrete-wall.py (after scripts/build-concrete-blocks.py; needs Blender,
studiomdl from the configured sdkBinDir and the dev server for the grain texture).
"""
import glob, json, os, shutil, struct, subprocess, sys, tempfile, urllib.request
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from vtfwrite import TEXTUREFLAGS_NORMAL, write_vtf  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'content')
MODEL_DIR = 'she/concrete_wall'
GRAIN = 'concrete/concretefloor011a'


def blender():
    if os.environ.get('BLENDER'): return os.environ['BLENDER']
    found = sorted(glob.glob('C:/Program Files/Blender Foundation/Blender */blender.exe'), key=lambda p: [int(x) for x in os.path.basename(os.path.dirname(p)).split(' ')[-1].split('.')])
    if not found: sys.exit('Blender not found: set BLENDER to blender.exe')
    return found[-1]


def sdk_bin():
    p = os.path.join(ROOT, 'editor.config.json')
    if os.path.exists(p):
        b = json.load(open(p)).get('sdkBinDir')
        if b: return b
    return 'C:/Program Files (x86)/Steam/steamapps/common/Alien Swarm Reactive Drop/bin'


def grain_texture():
    """The grain's top mip (DXT1 or DXT5) as RGB, 512 px for 128 units."""
    port = os.environ.get('SHE_PORT', '5190')
    buf = urllib.request.urlopen('http://localhost:%s/api/file?path=materials/%s.vtf' % (port, GRAIN)).read()
    w, h = struct.unpack('<HH', buf[16:20]); fmt = struct.unpack('<i', buf[52:56])[0]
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
    img = px.reshape(h // 4, w // 4, 4, 4, 3).transpose(0, 2, 1, 3, 4).reshape(h, w, 3).astype(np.uint8)
    return Image.fromarray(img).resize((512, 512))


def main():
    work = tempfile.mkdtemp(prefix='she_wall_')
    r = subprocess.run([blender(), '-b', '--factory-startup', '--python', os.path.join(ROOT, 'scripts', 'concrete-wall-blender.py'), '--', work],
                       capture_output=True, text=True)
    if not os.path.exists(os.path.join(work, 'pieces.json')):
        print(r.stdout[-3000:], r.stderr[-3000:]); sys.exit('Blender failed')
    info = json.load(open(os.path.join(work, 'pieces.json')))
    grain = grain_texture()
    mat_dir = os.path.join(OUT, 'materials', 'models', *MODEL_DIR.split('/'))
    os.makedirs(mat_dir, exist_ok=True)
    for name, p in info.items():
        ao = np.asarray(Image.open(os.path.join(work, name + '_ao.png')).convert('L')).astype(np.float32) / 255
        nrm = np.asarray(Image.open(os.path.join(work, name + '_normal.png')).convert('RGB')).astype(np.float32)
        size = ao.shape[0]
        # the grain at its own scale: 128 units a tile, the UVs cover units_per_uv units
        tile = max(8, int(round(128 / p['units_per_uv'] * size)))
        g = np.asarray(grain.resize((tile, tile))).astype(np.float32)
        reps = size // tile + 2
        colour = np.tile(g, (reps, reps, 1))[:size, :size] * (0.35 + 0.65 * ao ** 1.4)[:, :, None]
        v = nrm / 127.5 - 1
        v[:, :, 1] *= -1                      # Blender bakes green up; Source wants green down
        normal = (v + 1) * 127.5
        write_vtf(os.path.join(mat_dir, name + '.vtf'), colour, 0)
        write_vtf(os.path.join(mat_dir, name + '_normal.vtf'), normal, TEXTUREFLAGS_NORMAL, normal=True)
        with open(os.path.join(mat_dir, name + '.vmt'), 'w', newline='\n') as f:
            f.write('"VertexLitGeneric"\n{\n\t"$basetexture" "models/%s/%s"\n\t"$bumpmap" "models/%s/%s_normal"\n\t"$surfaceprop" "concrete"\n}\n'
                    % (MODEL_DIR, name, MODEL_DIR, name))
    game = os.path.join(work, 'game')
    os.makedirs(game)
    with open(os.path.join(game, 'gameinfo.txt'), 'w') as f:
        f.write('"GameInfo"\n{\n game "she"\n FileSystem\n {\n  SteamAppId 563560\n  SearchPaths\n  {\n   Game |gameinfo_path|.\n  }\n }\n}\n')
    for name in info:
        with open(os.path.join(work, name + '.qc'), 'w') as f:
            f.write('$modelname "%s/%s.mdl"\n$staticprop\n$body body "%s.smd"\n$surfaceprop "concrete"\n$cdmaterials "models/%s"\n'
                    '$sequence idle "%s.smd"\n$collisionmodel "%s_phys.smd"\n{\n $concave\n $maxconvexpieces 40\n}\n'
                    % (MODEL_DIR, name, name, MODEL_DIR, name, name))
        r = subprocess.run([os.path.join(sdk_bin(), 'studiomdl.exe'), '-game', game, '-nop4', '-nox360', os.path.join(work, name + '.qc')],
                           cwd=work, capture_output=True, text=True)
        if r.returncode != 0 or 'ERROR' in r.stdout:
            print(r.stdout[-3000:]); sys.exit('studiomdl failed on ' + name)
    src = os.path.join(game, 'models', MODEL_DIR)
    dst = os.path.join(OUT, 'models', MODEL_DIR)
    os.makedirs(dst, exist_ok=True)
    for f in os.listdir(src): shutil.copy(os.path.join(src, f), os.path.join(dst, f))
    shutil.copy(os.path.join(work, 'pieces.json'), os.path.join(ROOT, 'scripts', 'concrete-wall-pieces.json'))
    # studiomdl turns a model 90 degrees about z: x along the wall becomes y
    for name, p in info.items():
        (x0, y0, z0), (x1, y1, z1) = p['bounds']
        print('%-18s %5d triangles  course %.1f, scaled %.2f  as placed: x %.0f..%.0f  y %.0f..%.0f  z %.0f..%.0f'
              % (name, p['triangles'], p['course'], p['scale'], -y1, -y0, x0, x1, z0, z1))
    shutil.rmtree(work, ignore_errors=True)


if __name__ == '__main__':
    main()
