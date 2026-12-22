"""
Builds the arctic rock formation prop (content/models/she/arctic/arctic_rock_a.mdl) the Scatter tool's "Arctic rocks"
theme places.

Source files (not in the repo): a Tripo sculpt of a rock formation and four seamless textures made with nano banana
(basalt, dolerite, frost-shattered rock, snow), by default in "C:/lambda wars/assets/arctic environment"; set ARCTIC to
use another folder. scripts/arctic-rock-blender.py makes the game mesh (the sculpt's loose stones become a thin apron),
bakes the sculpt's normal map and ambient occlusion, projects the textures for the colour, and writes the SMD files;
here the maps become VTFs (scripts/vtfwrite.py) and a VertexLitGeneric material in content/materials/models/she/arctic,
and studiomdl compiles it ($staticprop, a $concave collision model).

Run from the repo: python scripts/build-arctic-rock.py (needs Blender and studiomdl from the configured sdkBinDir).
Environment passed on to Blender: TRIS, WIDTH, SMOOTH, TEX, SNOW, TILE, KEEP, CELL (see arctic-rock-blender.py).
"""
import glob, json, os, shutil, subprocess, sys, tempfile
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from vtfwrite import TEXTUREFLAGS_NORMAL, write_vtf  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'content')
SRC = os.environ.get('ARCTIC', r'C:\lambda wars\assets\arctic environment')
MODEL_DIR = 'she/arctic'
NAME = os.environ.get('NAME', 'arctic_rock_a')
GLB = os.environ.get('GLB', os.path.join(SRC, 'models', 'snowy rock formation 3d model.glb'))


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


def pick(folder, *words):
    """The one file in the folder whose name starts with any of the words (the nano banana names are long and odd)."""
    for f in sorted(os.listdir(folder)):
        if any(f.lower().startswith(w.lower()) for w in words): return os.path.join(folder, f)
    sys.exit('no texture starting with %s in %s' % (words, folder))


def fill(img, empty, passes=24):
    """Pixels outside the UV islands take the nearest baked colour, so mips and filtering don't pull in black."""
    img, empty = img.copy(), empty.copy()
    for _ in range(passes):
        if not empty.any(): break
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            src = np.roll(img, (dy, dx), (0, 1))
            ok = np.roll(~empty, (dy, dx), (0, 1)) & empty
            img[ok] = src[ok]
            empty = empty & ~ok
    return img, empty


def main():
    work = tempfile.mkdtemp(prefix='she_arctic_')
    tex = os.path.join(SRC, 'textures')
    shutil.copy(GLB, os.path.join(work, 'in.glb'))
    for dst, words in (('rock_a', ('Weathered_volcanic',)), ('rock_b', ('Weathered_grey',)), ('frost', ('Dark_grey',)), ('snow', ('Antarctic',))):
        Image.open(pick(tex, *words)).convert('RGB').save(os.path.join(work, dst + '.jpg'), quality=95)
    env = dict(os.environ, NAME=NAME)
    r = subprocess.run([blender(), '-b', '--factory-startup', '--python', os.path.join(ROOT, 'scripts', 'arctic-rock-blender.py'), '--', work],
                       capture_output=True, text=True, env=env)
    if not os.path.exists(os.path.join(work, NAME + '.json')):
        print(r.stdout[-3000:], r.stderr[-3000:]); sys.exit('Blender failed')
    info = json.load(open(os.path.join(work, NAME + '.json')))

    col = np.asarray(Image.open(os.path.join(work, NAME + '_color.png')).convert('RGB')).astype(np.float32)
    nrm = np.asarray(Image.open(os.path.join(work, NAME + '_normal.png')).convert('RGB')).astype(np.float32)
    ao = np.asarray(Image.open(os.path.join(work, NAME + '_ao.png')).convert('L')).astype(np.float32) / 255
    # nothing baked, or baked from the dark inside of a gap in the sculpt (rock and snow are never this dark): take the surrounding colour
    empty = col.sum(2) < 75
    colour = np.clip(col * (0.45 + 0.55 * np.clip(ao, 0, 1) ** 1.5)[:, :, None] * float(os.environ.get("BRIGHT", 1.65)), 0, 255)
    # where nothing could be baked (the plugged openings), lay the rock texture itself, matched to the rock around it
    rk = np.asarray(Image.open(os.path.join(work, 'rock_a.jpg')).resize((512, 512))).astype(np.float32)
    h_, w_ = colour.shape[:2]
    tile = np.tile(rk, (h_ // 512 + 1, w_ // 512 + 1, 1))[:h_, :w_]
    ref = np.percentile(colour[~empty].reshape(-1, 3), 30, axis=0)
    tile = tile * (ref / np.maximum(tile.reshape(-1, 3).mean(0), 1))
    colour[empty] = tile[empty]
    colour, left = fill(colour, np.zeros_like(empty))
    colour = np.maximum(colour, 0)
    nrm, left = fill(nrm, empty)
    nrm[left] = (127.5, 127.5, 255)
    v = nrm / 127.5 - 1
    v[:, :, 1] *= -1                                         # Blender bakes green up; Source wants green down
    normal = (v + 1) * 127.5

    mat_dir = os.path.join(OUT, 'materials', 'models', *MODEL_DIR.split('/'))
    os.makedirs(mat_dir, exist_ok=True)
    write_vtf(os.path.join(mat_dir, NAME + '.vtf'), colour, 0)
    write_vtf(os.path.join(mat_dir, NAME + '_normal.vtf'), normal, TEXTUREFLAGS_NORMAL, normal=True)
    with open(os.path.join(mat_dir, NAME + '.vmt'), 'w', newline='\n') as f:
        f.write('"VertexLitGeneric"\n{\n\t"$basetexture" "models/%s/%s"\n\t"$bumpmap" "models/%s/%s_normal"\n\t"$surfaceprop" "rock"\n}\n'
                % (MODEL_DIR, NAME, MODEL_DIR, NAME))

    game = os.path.join(work, 'game')
    os.makedirs(game)
    with open(os.path.join(game, 'gameinfo.txt'), 'w') as f:
        f.write('"GameInfo"\n{\n game "she"\n FileSystem\n {\n  SteamAppId 563560\n  SearchPaths\n  {\n   Game |gameinfo_path|.\n  }\n }\n}\n')
    with open(os.path.join(work, NAME + '.qc'), 'w') as f:
        f.write('$modelname "%s/%s.mdl"\n$staticprop\n$body body "%s.smd"\n$surfaceprop "rock"\n$cdmaterials "models/%s"\n'
                '$sequence idle "%s.smd"\n$collisionmodel "%s_phys.smd"\n{\n $concave\n $maxconvexpieces 24\n}\n'
                % (MODEL_DIR, NAME, NAME, MODEL_DIR, NAME, NAME))
    r = subprocess.run([os.path.join(sdk_bin(), 'studiomdl.exe'), '-game', game, '-nop4', '-nox360', os.path.join(work, NAME + '.qc')],
                       cwd=work, capture_output=True, text=True)
    if r.returncode != 0 or 'ERROR' in r.stdout:
        print(r.stdout[-3000:]); sys.exit('studiomdl failed')
    src = os.path.join(game, 'models', MODEL_DIR)
    dst = os.path.join(OUT, 'models', MODEL_DIR)
    os.makedirs(dst, exist_ok=True)
    for f in os.listdir(src): shutil.copy(os.path.join(src, f), os.path.join(dst, f))
    keep = os.environ.get('KEEP_WORK')
    if keep:
        shutil.copytree(work, keep, dirs_exist_ok=True)
    (x0, y0, z0), (x1, y1, z1) = info['bounds']
    print('%s: %d triangles (collision %d), bounds x %.0f..%.0f y %.0f..%.0f z %.0f..%.0f' % (NAME, info['triangles'], info['collision_triangles'], x0, x1, y0, y1, z0, z1))
    shutil.rmtree(work, ignore_errors=True)


if __name__ == '__main__':
    main()
