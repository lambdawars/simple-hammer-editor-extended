"""
Compiles the arctic rock kit made by scripts/arctic-rock-kit-blender.py into game models:
content/models/she/arctic/arctic_<rock>.mdl and content/materials/models/she/arctic/arctic_<rock>{.vmt,.vtf,_normal.vtf}.

Run from the repo: python scripts/build-arctic-kit.py   (needs Blender and studiomdl from the configured sdkBinDir)
"""
import glob, json, os, shutil, subprocess, sys, tempfile
import numpy as np
from PIL import Image
from scipy import ndimage

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from vtfwrite import BGR888, TEXTUREFLAGS_NORMAL, write_vtf  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'content')
MODEL_DIR = 'she/arctic'
# Size steps (the same table is in src/gen/rockLayout.ts). Every rock is compiled at five steps, arctic_<rock>_s0 .. _s4, and
# a step gives every rock of a kind the same overall size (its cube-root volume): NORM scales a rock to its kind's base size.
STEPS = [0.6, 1, 1.6, 2.4, 3.4]
NORM = {
    'boulder_a': 0.864, 'boulder_b': 0.957, 'boulder_c': 0.994, 'rock_a': 0.785, 'rock_b': 0.845, 'slab_a': 0.791,
    'stone_a': 0.702, 'stone_b': 0.766, 'stone_c': 1.29, 'pebble_a': 0.75, 'pebble_b': 0.969,
    'spires': 1, 'ridge': 1, 'columns': 1, 'blocks': 1, 'twin': 1, 'fang': 1, 'arch': 1,
    'craggy': 1, 'split': 1, 'flat': 1, 'outcrop': 1, 'crag': 1, 'pair': 1,
}
# the monoliths built of many pieces (scripts/arctic_formations.py)
FORMATIONS = ('spires', 'ridge', 'columns', 'blocks', 'twin', 'fang', 'arch', 'craggy', 'split', 'flat', 'outcrop', 'crag', 'pair')


def blender():
    if os.environ.get('BLENDER'): return os.environ['BLENDER']
    found = sorted(glob.glob('C:/Program Files/Blender Foundation/Blender */blender.exe'), key=lambda p: [int(x) for x in os.path.basename(os.path.dirname(p)).split(' ')[-1].split('.')])
    if not found: sys.exit('Blender not found: set BLENDER to blender.exe')
    return found[-1]


def fill_gaps(img):
    """The empty space between the UV islands takes the nearest rock's colour: left black, the small mip levels mix it
    into the rock and a little stone seen from a distance turns black."""
    empty = img.sum(axis=2) < 1
    if not empty.any(): return img
    at = ndimage.distance_transform_edt(empty, return_distances=False, return_indices=True)
    return img[at[0], at[1]]


def write_detail(path):
    """A small tiling grain laid over every rock ($detail, as Valve's cliff rocks have): sharpness close up and at the big
    sizes without bigger textures. Mid grey changes nothing; it is the rock texture's fine light and dark about that."""
    tex = os.environ.get('ARCTIC', r'C:\lambda wars\assets\arctic environment') + '/textures'
    src = next(f for f in glob.glob(tex + '/*') if 'Dark_grey' in os.path.basename(f))
    g = np.asarray(Image.open(src).convert('L').resize((512, 512), Image.LANCZOS)).astype(np.float32)
    fine = g - ndimage.gaussian_filter(g, 6, mode='wrap')      # (wrapping keeps it seamless)
    fine = np.clip(128 + fine * (30 / max(1e-6, fine.std())), 0, 255)
    write_vtf(path, np.stack([fine] * 3, axis=2), 0)


def sdk_bin():
    p = os.path.join(ROOT, 'editor.config.json')
    b = json.load(open(p)).get('sdkBinDir') if os.path.exists(p) else None
    if not b or not os.path.exists(os.path.join(b, 'studiomdl.exe')): sys.exit('studiomdl.exe not found: set sdkBinDir in editor.config.json')
    return b


def main():
    # REUSE=<a folder kept by KEEP_WORK> remakes textures and models from its bakes, without running Blender again
    work = os.environ.get('REUSE') or tempfile.mkdtemp(prefix='she_arctic_kit_')
    r = None
    if not os.environ.get('REUSE'):
        r = subprocess.run([blender(), '-b', '--factory-startup', '--python', os.path.join(ROOT, 'scripts', 'arctic-rock-kit-blender.py'), '--', work],
                           capture_output=True, text=True, env=dict(os.environ))
    exp = os.path.join(work, 'export')
    names = sorted(f[:-4] for f in os.listdir(exp) if f.endswith('.smd') and not f.endswith('_phys.smd')) if os.path.isdir(exp) else []
    if not names:
        print(r.stdout[-3000:], r.stderr[-3000:]); sys.exit('Blender failed')
    mat_dir = os.path.join(OUT, 'materials', 'models', *MODEL_DIR.split('/'))
    os.makedirs(mat_dir, exist_ok=True)
    game = os.path.join(work, 'game')
    os.makedirs(game, exist_ok=True)
    with open(os.path.join(game, 'gameinfo.txt'), 'w') as f:
        f.write('"GameInfo"\n{\n game "she"\n FileSystem\n {\n  SteamAppId 563560\n  SearchPaths\n  {\n   Game |gameinfo_path|.\n  }\n }\n}\n')
    write_detail(os.path.join(mat_dir, 'arctic_detail.vtf'))
    for n in names:
        full = 'arctic_' + n
        col = np.asarray(Image.open(os.path.join(work, n + '_c.png')).convert('RGB')).astype(np.float32)
        nrm = np.asarray(Image.open(os.path.join(work, n + '_n.png')).convert('RGB')).astype(np.float32)
        used = col.sum(axis=2) >= 1                            # the rock's own pixels, not the space between them
        col, nrm = fill_gaps(col), fill_gaps(nrm)
        # the shade in cracks and between blocks, baked into the colour (a prop's material has no layer of its own for it),
        # keeping the rock as light overall as it was
        ao = np.asarray(Image.open(os.path.join(work, n + '_ao.png')).convert('L')).astype(np.float32) / 255
        before = col[used].mean()
        col = col * (1 - 0.6 * (1 - ao[:, :, None]))
        col = np.clip(col * (before / max(1.0, col[used].mean())), 0, 255)
        col = fill_gaps(np.where(used[:, :, None], col, 0))     # (the space between: from the shaded colour)
        # baked at twice the size it ships at (1024 for the big rocks, as Valve's own coast and cliff rocks have)
        half = col.shape[0] // 2
        col = np.asarray(Image.fromarray(col.astype(np.uint8)).resize((half, half), Image.LANCZOS)).astype(np.float32)
        # the normal map is kept uncompressed (block compression shows as squares in the lighting), at a lower size
        side = max(256, col.shape[0] // 2)
        nrm = np.asarray(Image.fromarray(nrm.astype(np.uint8)).resize((side, side), Image.LANCZOS)).astype(np.float32)
        v = nrm / 127.5 - 1
        v /= np.maximum(1e-6, np.linalg.norm(v, axis=2, keepdims=True))
        v[v[:, :, 2] < 0.5] = (0, 0, 1)      # a bake ray that struck the wrong surface draws a black speck: leave those flat
        v[:, :, 1] *= -1                                         # Blender bakes green up; Source wants green down
        write_vtf(os.path.join(mat_dir, full + '.vtf'), col, 0)
        write_vtf(os.path.join(mat_dir, full + '_normal.vtf'), (v + 1) * 127.5, TEXTUREFLAGS_NORMAL, normal=True, fmt=BGR888)
        with open(os.path.join(mat_dir, full + '.vmt'), 'w', newline='\n') as f:
            f.write('"VertexLitGeneric"\n{\n\t"$basetexture" "models/%s/%s"\n\t"$bumpmap" "models/%s/%s_normal"\n\t"$surfaceprop" "rock"\n'
                    '\t"$detail" "models/%s/arctic_detail"\n\t"$detailscale" "%d"\n\t"$detailblendfactor" "0.8"\n\t"$detailblendmode" "0"\n}\n'
                    % (MODEL_DIR, full, MODEL_DIR, full, MODEL_DIR,
                       10 if n.startswith(('boulder', 'slab')) or n in FORMATIONS else 5 if n.startswith('rock') else 2))
        shutil.copy(os.path.join(exp, n + '.smd'), os.path.join(work, full + '.smd'))
        shutil.copy(os.path.join(exp, n + '_phys.smd'), os.path.join(work, full + '_phys.smd'))
        # the SMD's material is "rock": the compiled model looks up a material named after the model instead
        for fn in (full + '.smd',):
            t = open(os.path.join(work, fn)).read().replace('\nrock\n', '\n%s\n' % full)
            open(os.path.join(work, fn), 'w', newline='\n').write(t)
        for k_ in [None] + list(range(len(STEPS))):
            sc_ = None if k_ is None else NORM[n] * STEPS[k_]
            mdl = full if k_ is None else '%s_s%d' % (full, k_)
            with open(os.path.join(work, mdl + '.qc'), 'w') as f:
                f.write('$modelname "%s/%s.mdl"\n$staticprop\n%s$body body "%s.smd"\n$surfaceprop "rock"\n$cdmaterials "models/%s"\n'
                        '$sequence idle "%s.smd"\n$collisionmodel "%s_phys.smd"\n{\n $concave\n $maxconvexpieces %d\n}\n'
                        % (MODEL_DIR, mdl, '' if sc_ is None else '$scale %.3f\n' % sc_, full, MODEL_DIR, full, full, 40 if n in FORMATIONS else 4))
            r = subprocess.run([os.path.join(sdk_bin(), 'studiomdl.exe'), '-game', game, '-nop4', '-nox360', os.path.join(work, mdl + '.qc')],
                               cwd=work, capture_output=True, text=True)
            if r.returncode != 0 or 'ERROR' in r.stdout:
                print(r.stdout[-3000:]); sys.exit('studiomdl failed on ' + mdl)
            print('compiled', mdl)
    src = os.path.join(game, 'models', MODEL_DIR)
    dst = os.path.join(OUT, 'models', MODEL_DIR)
    os.makedirs(dst, exist_ok=True)
    for f in os.listdir(dst):
        if '_x' in f: os.remove(os.path.join(dst, f))
    for f in os.listdir(src): shutil.copy(os.path.join(src, f), os.path.join(dst, f))
    if os.environ.get('KEEP_WORK'): shutil.copytree(work, os.environ['KEEP_WORK'], dirs_exist_ok=True)
    if not os.environ.get('REUSE'): shutil.rmtree(work, ignore_errors=True)


if __name__ == '__main__':
    main()
