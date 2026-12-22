"""
The arctic monoliths with their own silhouettes (spires, slab ridge, basalt columns, stacked blocks, twin peaks, fang,
arch), after the reference pictures. Each is built from convex, flat-faced pieces of rock, fused into one skin; the pieces
themselves are the collision, so an arch stays open. Units are Source units, sizes are those of size step 1.

Imported by arctic-rock-kit-blender.py.
"""
import bpy, bmesh, math
import numpy as np
from mathutils import Vector, Matrix, noise


def piece(rng, at, size, lean=(0, 0, 0), top=1.0, sides=4, jitter=0.09, slant=0.0):
    """A convex piece of rock standing on `at`: `sides`-sided (4: a chamfered block), narrowing to `top` of its width,
    its corners knocked about by `jitter`, its top face tipped by `slant` (share of the height)."""
    w, d, h = size
    if sides == 4:
        ring = [(-1, -.78), (-.78, -1), (.78, -1), (1, -.78), (1, .78), (.78, 1), (-.78, 1), (-1, .78)]
    else:
        ring = [(math.cos(i / sides * math.tau), math.sin(i / sides * math.tau)) for i in range(sides)]
    tip = rng.uniform(-math.pi, math.pi)
    pts = []
    j = jitter * min(w, d)
    for level in (0.0, 0.55, 1.0):
        k = 1 + (top - 1) * level
        # (a middle ring a little proud or shy of the straight line gives the faces their breaks)
        if level == 0.55: k *= rng.uniform(0.92, 1.1)
        for x, y in ring:
            z = level * h
            if level == 1.0: z += slant * h * (x * math.cos(tip) + y * math.sin(tip)) * 0.5
            p = Vector((x * w / 2 * k, y * d / 2 * k, z))
            p += Vector((rng.uniform(-j, j), rng.uniform(-j, j), rng.uniform(-j, j) if level else 0))
            pts.append(p)
    rot = Matrix.Rotation(math.radians(lean[2]), 3, 'Z') @ Matrix.Rotation(math.radians(lean[1]), 3, 'Y') @ Matrix.Rotation(math.radians(lean[0]), 3, 'X')
    return [rot @ p + Vector(at) for p in pts]


def spires(rng):
    out = [piece(rng, (x, y, -20), (w, d, h), (rx, ry, rz), top=0.22, sides=5, jitter=0.1, slant=0.3) for x, y, w, d, h, rx, ry, rz in (
        (4, 0, 160, 132, 350, 0, 8, 10), (-52, 14, 134, 120, 280, -3, -5, 40), (56, -14, 118, 104, 245, 5, 14, -20),
        (-12, -46, 108, 92, 185, 9, -3, 5), (-96, -12, 90, 82, 140, 0, -14, 60), (46, 44, 100, 80, 190, -10, 8, 30))]
    out += [piece(rng, (x, y, -10), (s, s * .8, s * .7), (rng.uniform(-14, 14), rng.uniform(-14, 14), rng.uniform(0, 90))) for x, y, s in ((74, 46, 80), (-46, -74, 60), (116, 0, 56))]
    return out


def ridge(rng):
    out = []
    for i, h in enumerate((110, 180, 235, 265, 240, 185, 120)):
        out.append(piece(rng, (-130 + i * 44 - 30, rng.uniform(-22, 22), -34), (34, 165 - abs(i - 3) * 18, h), (rng.uniform(-3, 3), 27 + rng.uniform(-3, 3), rng.uniform(-7, 7)), top=0.7, jitter=0.16, slant=0.3))
    out += [piece(rng, (x, y, -8), (s, s * .7, s * .55), (rng.uniform(-12, 12), 20, rng.uniform(0, 90))) for x, y, s in ((-70, -84, 70), (30, -92, 52), (-120, 40, 56))]
    return out


def columns(rng):
    out, r = [], 26.0
    for iy in range(-4, 5):
        for ix in range(-6, 6):
            x = ix * r * 1.74 + (iy % 2) * r * 0.87
            y = iy * r * 1.51
            if (x / 135) ** 2 + (y / 105) ** 2 > 1: continue
            # a stair: tall at the back and to one side, stepping down to the front
            t = max(0.0, min(1.0, 0.55 - x / 330 + y / 260))
            h = 45 + 230 * t ** 1.3 + rng.uniform(-22, 22)
            out.append(piece(rng, (x, y, -10), (r * 1.98, r * 1.98, h), (rng.uniform(-1.2, 1.2), rng.uniform(-1.2, 1.2), 0), sides=6, jitter=0.035, slant=0.05))
    return out


def blocks(rng):
    out, z = [], -10.0
    for i, (w, d, h) in enumerate(((180, 150, 60), (160, 130, 56), (138, 120, 58), (120, 112, 52), (132, 100, 46), (150, 116, 58))):
        cut = rng.uniform(-0.18, 0.18) * w
        x, y = rng.uniform(-14, 14) + (26 if i == 5 else 0), rng.uniform(-10, 10)
        for side, width in ((-1, w / 2 + cut), (1, w / 2 - cut)):
            cx = x + side * (w / 2 - width / 2)
            out.append(piece(rng, (cx, y + rng.uniform(-9, 9), z + rng.uniform(-3, 3)), (width - 5, d * rng.uniform(.86, 1.05), h), (rng.uniform(-2.5, 2.5), rng.uniform(-2.5, 2.5), rng.uniform(-9, 9)), jitter=0.07))
        z += h - 4
    out += [piece(rng, (x, y, -8), (s, s * .85, s * .6), (rng.uniform(-8, 8), rng.uniform(-8, 8), rng.uniform(0, 90))) for x, y, s in ((-118, -30, 74), (104, 36, 66), (-60, 88, 58), (86, -76, 50))]
    return out


def twin(rng):
    return [piece(rng, (-84, 0, -16), (140, 165, 265), (0, -5, 12), top=0.66, sides=6, jitter=0.11, slant=0.22),
            piece(rng, (86, 8, -16), (128, 145, 220), (0, 8, -18), top=0.6, sides=6, jitter=0.11, slant=0.3),
            piece(rng, (2, 0, -16), (130, 120, 118), (0, 0, 4), top=0.8, jitter=0.12, slant=0.15),
            piece(rng, (-38, -72, -14), (90, 64, 150), (9, 0, 25), top=0.55, sides=5, jitter=0.12, slant=0.3),
            piece(rng, (112, -52, -12), (76, 70, 90), (7, 14, 40), top=0.6, jitter=0.12, slant=0.3)]


def fang(rng):
    return [piece(rng, (0, 0, -20), (150, 125, 225), (0, 5, 8), top=0.74, sides=6, jitter=0.1, slant=0.3),
            piece(rng, (10, 0, 158), (126, 108, 184), (0, 7, -14), top=0.62, sides=6, jitter=0.11, slant=0.35),
            # the ledge that juts out near the top
            piece(rng, (48, -4, 200), (116, 80, 62), (0, -14, -6), top=0.6, jitter=0.1, slant=0.2),
            piece(rng, (-68, -30, -14), (84, 76, 150), (6, -12, 30), top=0.55, sides=5, jitter=0.12, slant=0.35),
            piece(rng, (70, -44, -8), (92, 70, 56), (0, 6, -28), jitter=0.1)]


def arch(rng):
    return [piece(rng, (-122, 0, -20), (96, 112, 205), (0, 3, 6), top=0.8, sides=6, jitter=0.1),
            piece(rng, (122, 4, -20), (84, 100, 200), (0, -4, -8), top=0.82, sides=6, jitter=0.1),
            piece(rng, (-52, 0, 172), (190, 108, 64), (0, -9, 0), top=0.86, jitter=0.1, slant=0.2),
            piece(rng, (74, 2, 180), (170, 100, 56), (0, 10, 4), top=0.84, jitter=0.1, slant=0.2),
            piece(rng, (6, 0, 198), (150, 118, 48), (2, 1, -4), top=0.7, jitter=0.12, slant=0.2),
            piece(rng, (-150, -34, -12), (70, 62, 84), (4, -12, 30), top=0.6, jitter=0.12, slant=0.3),
            piece(rng, (152, 38, -10), (66, 58, 60), (0, 10, 50), top=0.7, jitter=0.12, slant=0.3)]


# --- the everyday rocks: what most of a landscape is made of ------------------------------------------------------

def craggy(rng):
    return [piece(rng, (0, 0, -34), (250, 205, 185), (3, -5, 15), top=0.66, sides=7, jitter=0.13, slant=0.35),
            piece(rng, (-66, -44, -20), (130, 110, 118), (8, -12, 40), top=0.55, sides=6, jitter=0.15, slant=0.4),
            piece(rng, (82, 30, -20), (120, 120, 134), (-6, 12, -25), top=0.6, sides=6, jitter=0.15, slant=0.4)]


def split(rng):
    # two halves of one boulder, parted by a narrow cleft
    return [piece(rng, (-55, 0, -28), (132, 190, 188), (0, -7, 4), top=0.62, sides=6, jitter=0.09, slant=0.25),
            piece(rng, (56, 4, -28), (122, 176, 170), (0, 9, -3), top=0.6, sides=6, jitter=0.09, slant=0.25),
            piece(rng, (6, -92, -10), (78, 60, 52), (6, 10, 30), jitter=0.14, slant=0.3)]


def flat(rng):
    return [piece(rng, (0, 0, -30), (270, 220, 118), (2, -3, 8), top=0.86, sides=7, jitter=0.1, slant=0.1),
            piece(rng, (34, 14, 58), (196, 164, 62), (-2, 3, -18), top=0.82, sides=6, jitter=0.11, slant=0.12),
            piece(rng, (-128, -52, -14), (90, 80, 70), (6, -8, 35), top=0.7, jitter=0.14, slant=0.3)]


def outcrop(rng):
    # low layers of bedrock showing through the ground, each set back on the one below
    out = []
    for x, y, z, w, d, h, rz in ((0, 0, -34, 380, 200, 78, 3), (-46, 18, 32, 250, 150, 46, -6), (-70, 30, 70, 156, 112, 38, 8),
                                 (130, -40, -18, 150, 110, 56, 24), (-168, -46, -16, 110, 96, 50, -30)):
        out.append(piece(rng, (x, y, z), (w, d, h), (rng.uniform(-3, 3), 7 + rng.uniform(-3, 3), rz), top=0.84, sides=7, jitter=0.1, slant=0.12))
    return out


def crag(rng):
    out = [piece(rng, (0, 0, -30), (300, 250, 120), (0, 0, 10), top=0.6, sides=7, jitter=0.12, slant=0.3)]
    for x, y, w, h, rx, ry in ((-10, 8, 160, 205, 0, 9), (58, -14, 136, 152, 6, 15), (-70, 4, 128, 132, -4, -12), (12, -60, 116, 108, 14, 3), (-28, 66, 120, 116, -13, -6)):
        out.append(piece(rng, (x, y, -16), (w, w * 0.82, h), (rx, ry, rng.uniform(-40, 40)), top=0.5, sides=6, jitter=0.15, slant=0.45))
    return out


def pair(rng):
    return [piece(rng, (-48, 8, -46), (186, 170, 218), (4, -8, 20), top=0.56, sides=8, jitter=0.11, slant=0.2),
            piece(rng, (68, -14, -36), (146, 138, 150), (-5, 11, -15), top=0.56, sides=8, jitter=0.11, slant=0.2),
            piece(rng, (26, -90, -20), (88, 74, 70), (8, -6, 45), top=0.62, sides=7, jitter=0.13, slant=0.25)]


# --- the single rocks and the rubble: the same broken stone, small ---------------------------------------------------

def chunk(size, sides=5, extra=1):
    """A broken block of about `size`, with `extra` lesser breaks fused to its sides."""
    def build(rng):
        w, d, h = size
        # a squat block with a slanted, narrower top: flat lids read as dice, sharp ones as crystals
        out = [piece(rng, (0, 0, -h * 0.18), (w * 1.05, d * 0.86, h * 1.05), (rng.uniform(-10, 10), rng.uniform(-12, 12), rng.uniform(0, 90)),
                     top=rng.uniform(0.5, 0.68), sides=sides + 1, jitter=0.2, slant=0.6)]
        for _ in range(extra):
            a = rng.uniform(0, math.tau)
            out.append(piece(rng, (math.cos(a) * w * 0.26, math.sin(a) * d * 0.26, -h * 0.15), (w * 0.56, d * 0.56, h * rng.uniform(0.6, 0.9)),
                             (rng.uniform(-12, 12), rng.uniform(-12, 12), rng.uniform(0, 90)), top=0.55, sides=5, jitter=0.18, slant=0.55))
        return out
    return build


def broad(rng):
    return [piece(rng, (0, 0, -34), (250, 215, 215), (0, 4, -12), top=0.56, sides=6, jitter=0.12, slant=0.4),
            piece(rng, (-60, 40, -22), (120, 116, 160), (-7, -9, 30), top=0.55, sides=5, jitter=0.14, slant=0.4)]


def pillar(rng):
    return [piece(rng, (0, 0, -24), (172, 150, 270), (2, 4, 6), top=0.6, sides=6, jitter=0.11, slant=0.4),
            piece(rng, (38, -30, -20), (104, 90, 190), (6, 12, -30), top=0.45, sides=5, jitter=0.13, slant=0.45),
            piece(rng, (-52, 34, -16), (92, 84, 120), (-9, -12, 40), top=0.55, sides=5, jitter=0.14, slant=0.4)]


def round_boulder(rng):
    return [piece(rng, (0, 0, -44), (316, 262, 212), (3, -3, 20), top=0.6, sides=8, jitter=0.11, slant=0.3),
            piece(rng, (-92, -50, -24), (130, 122, 118), (9, -10, 45), top=0.55, sides=5, jitter=0.15, slant=0.4),
            piece(rng, (102, 56, -24), (126, 110, 130), (-8, 12, -20), top=0.55, sides=5, jitter=0.15, slant=0.4)]


def slab(rng):
    return [piece(rng, (0, 0, -12), (184, 118, 46), (4, -6, 12), top=0.86, sides=6, jitter=0.11, slant=0.2),
            piece(rng, (-30, 10, 16), (118, 92, 28), (-3, 8, -22), top=0.8, sides=5, jitter=0.13, slant=0.3)]


# name: (builder, seed, game triangles)
FORMATIONS = {
    'spires': (spires, 7, 2400), 'ridge': (ridge, 12, 2600), 'columns': (columns, 3, 4200), 'blocks': (blocks, 5, 2800),
    'twin': (twin, 9, 2200), 'fang': (fang, 14, 2000), 'arch': (arch, 21, 2600),
    'craggy': (craggy, 31, 2000), 'split': (split, 32, 2000), 'flat': (flat, 33, 1800), 'outcrop': (outcrop, 34, 2400),
    'crag': (crag, 35, 2600), 'pair': (pair, 36, 2000),
    'boulder_a': (round_boulder, 11, 3000), 'boulder_b': (broad, 23, 2600), 'boulder_c': (pillar, 101, 2800), 'slab_a': (slab, 85, 1400),
    'rock_a': (chunk((128, 104, 82), 6, 2), 37, 1600), 'rock_b': (chunk((104, 118, 68), 5, 2), 41, 1500),
    'stone_a': (chunk((56, 46, 34), 7, 0), 52, 800), 'stone_b': (chunk((44, 50, 28), 6, 0), 66, 700), 'stone_c': (chunk((30, 26, 20), 6, 0), 78, 550),
    'pebble_a': (chunk((18, 15, 11), 6, 0), 91, 320), 'pebble_b': (chunk((14, 12, 9), 6, 0), 93, 260),
}


EVERYDAY = ('craggy', 'split', 'flat', 'outcrop', 'crag', 'pair', 'boulder_a', 'boulder_b', 'boulder_c', 'rock_a', 'rock_b', 'slab_a')


def hull_mesh(name, pts, bevel=0.0):
    bm = bmesh.new()
    verts = [bm.verts.new(p) for p in pts]
    r = bmesh.ops.convex_hull(bm, input=verts)
    gone = list({g for g in r['geom_interior'] + r['geom_unused'] if isinstance(g, bmesh.types.BMVert)})
    bmesh.ops.delete(bm, geom=gone, context='VERTS')
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if bevel:       # worn edges: a knife edge reads as a flat card, and the snow stops dead at it
        xs = [v.co for v in bm.verts]
        width = bevel * min(max(p[i] for p in xs) - min(p[i] for p in xs) for i in range(3))
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=width, segments=2, profile=0.5, affect='EDGES', clamp_overlap=True)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free()
    return me


def formation(name):
    """Returns (low object, high object, the convex pieces)."""
    build, seed, tris = FORMATIONS[name]
    rng = np.random.default_rng(seed)
    parts = build(rng)
    bm = bmesh.new()
    for pts in parts:
        me = hull_mesh('p', pts, bevel=0.1); bm.from_mesh(me); bpy.data.meshes.remove(me)
    me = bpy.data.meshes.new(name + '_hi'); bm.to_mesh(me); bm.free()
    hi = bpy.data.objects.new(name + '_hi', me)
    bpy.context.scene.collection.objects.link(hi)
    bpy.ops.object.select_all(action='DESELECT'); hi.select_set(True); bpy.context.view_layer.objects.active = hi
    scale = max(hi.dimensions)
    k = max(0.35, min(1.0, scale / 280))     # (the floor: small rubble is broken stone too, not a smooth-faced die)

    def apply(kind, **props):
        m = hi.modifiers.new('m', kind)
        for k, v in props.items(): setattr(m, k, v)
        bpy.ops.object.modifier_apply(modifier='m')

    rough = 2.6 if name in EVERYDAY else 1.6 if name.startswith(('stone', 'pebble')) else 1.0   # crisp for the striking ones
    voxel = scale / (190 if scale > 120 else 90)
    apply('REMESH', mode='VOXEL', voxel_size=voxel)
    off = Vector((rng.uniform(-50, 50), rng.uniform(-50, 50), rng.uniform(-50, 50)))
    hi.data.update()
    # (every direction is read before any point moves: Blender works them out afresh from a half-moved surface otherwise,
    # which crumpled it, and took an hour over the kit)
    for v, out in zip(hi.data.vertices, [v.normal.copy() for v in hi.data.vertices]):     # broken, not rounded
        p = v.co / (60 * k) + off
        v.co += out * rough * k * (noise.noise(p) * 3.2 + noise.noise(p * 2.9) * 1.1)     # (finer breaks than this the game mesh cannot hold: they came out as spikes)
    # cut the bottom off flat, then skin the rock anew: the roughening folds the surface through itself here and there, and
    # a folded skin thins out into slivers whose baked normals point anywhere (black patches in the game)
    bm = bmesh.new(); bm.from_mesh(hi.data)
    bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, 0, 0), plane_no=(0, 0, 1), clear_inner=True)
    bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary])
    bm.to_mesh(hi.data); bm.free()
    apply('REMESH', mode='VOXEL', voxel_size=voxel)
    apply('SMOOTH', factor=0.6, iterations=6)
    lo = hi.copy(); lo.data = hi.data.copy(); lo.name = name
    bpy.context.scene.collection.objects.link(lo)
    bpy.ops.object.select_all(action='DESELECT'); lo.select_set(True); bpy.context.view_layer.objects.active = lo
    lo.data.calc_loop_triangles()
    dm = lo.modifiers.new('d', 'DECIMATE'); dm.ratio = min(1.0, tris / max(1, len(lo.data.loop_triangles))); dm.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier='d')
    for ob in (hi, lo):
        bpy.context.view_layer.objects.active = ob
        bpy.ops.object.select_all(action='DESELECT'); ob.select_set(True)
        bpy.ops.object.shade_smooth_by_angle(angle=math.radians(60))
    return lo, hi, parts
