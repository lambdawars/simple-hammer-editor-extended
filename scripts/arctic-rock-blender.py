"""
Blender half of scripts/build-arctic-rock.py (run by it: blender -b --python this -- <work dir>).

Turns a Tripo rock formation (about a million triangles, one lumpy sculpt) into a game prop the way the concrete wall
ends are made (scripts/concrete-wall-blender.py): a low-poly mesh with its own UVs, with the sculpt baked onto it.

- the sculpt is scaled to WIDTH units across, its base sunk a few units, and softened a little (a SMOOTH pass) so the
  small lumps Tripo adds everywhere read as rock, not as spheres;
- the colour is made here, not taken from Tripo: the editor's own rock textures (nano banana, copied to the work
  folder as rock_a, rock_b, frost, snow) projected on the sculpt from three sides, snow on what faces up and in the
  hollows, then baked to the UVs; ambient occlusion and a normal map (the sculpt plus a bump from the rock texture)
  are baked too;
- writes <name>.smd, <name>_phys.smd (a coarse hull to be split into convex pieces), <name>_color.png, _normal.png,
  _ao.png, a preview render and <name>.json.

Environment: TRIS (low-poly triangles), WIDTH (units), SMOOTH (smoothing passes), TEX (texture size), SNOW (0..1).
"""
import bpy, bmesh, json, math, os, sys
import numpy as np
from mathutils import Vector

W = sys.argv[sys.argv.index('--') + 1]
NAME = os.environ.get('NAME', 'arctic_rock_a')
WIDTH = float(os.environ.get('WIDTH', 768))
TRIS = int(os.environ.get('TRIS', 24000))
SMOOTH = int(os.environ.get('SMOOTH', 10))
TEX = int(os.environ.get('TEX', 2048))
SNOW = float(os.environ.get('SNOW', 0.3))
SINK = 6.0
TILE = float(os.environ.get('TILE', 300))

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.view_settings.view_transform = 'Standard'


def gpu():
    sc.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    for kind in ('OPTIX', 'CUDA', 'HIP', 'ONEAPI'):
        try:
            prefs.compute_device_type = kind
            prefs.get_devices()
            if any(d.type == kind for d in prefs.devices):
                for d in prefs.devices: d.use = True
                sc.cycles.device = 'GPU'
                return
        except Exception:
            pass


gpu()
sc.cycles.samples = 48


def select(*objs, active=None):
    for o in sc.objects: o.select_set(False)
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = active or objs[-1]


# --- the sculpt --------------------------------------------------------------------------------------------------
bpy.ops.import_scene.gltf(filepath=os.path.join(W, 'in.glb'))
hi = [o for o in sc.objects if o.type == 'MESH'][0]
select(hi)
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
me = hi.data
n = len(me.vertices)
co = np.empty(n * 3, np.float32)
me.vertices.foreach_get('co', co)
co = co.reshape(-1, 3)
lo_b, hi_b = co.min(0), co.max(0)
s = WIDTH / max(hi_b[0] - lo_b[0], hi_b[1] - lo_b[1])
co = (co - np.array([(lo_b[0] + hi_b[0]) / 2, (lo_b[1] + hi_b[1]) / 2, lo_b[2]])) * s - np.array([0, 0, SINK])
me.vertices.foreach_set('co', co.reshape(-1))
me.update()
me.materials.clear()
if SMOOTH:
    m = hi.modifiers.new('soft', 'SMOOTH')
    m.factor = 0.5
    m.iterations = SMOOTH
    bpy.ops.object.modifier_apply(modifier='soft')
bpy.ops.object.shade_smooth()
print('SCULPT', len(me.polygons), 'faces, scale', s, flush=True)


# --- the colour: rock, frost and snow projected from three sides, snow where it settles ------------------------
def hi_material():
    mat = bpy.data.materials.new('hi')
    mat.use_nodes = True
    nt = mat.node_tree
    nodes, links = nt.nodes, nt.links
    for x in list(nodes): nodes.remove(x)
    out = nodes.new('ShaderNodeOutputMaterial')
    bsdf = nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Roughness'].default_value = 0.9
    links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    tc = nodes.new('ShaderNodeTexCoord')
    geo = nodes.new('ShaderNodeNewGeometry')

    def tri(name, tile, offset=(0, 0, 0)):
        t = nodes.new('ShaderNodeTexImage')
        t.image = bpy.data.images.load(os.path.join(W, name + '.jpg'))
        t.projection = 'BOX'
        t.projection_blend = 0.35
        t.interpolation = 'Cubic'
        mp = nodes.new('ShaderNodeMapping')
        mp.inputs['Scale'].default_value = (1 / tile,) * 3
        mp.inputs['Location'].default_value = offset
        links.new(tc.outputs['Object'], mp.inputs['Vector'])
        links.new(mp.outputs['Vector'], t.inputs['Vector'])
        return t.outputs['Color']

    def noise(scale, detail=3.0, rough=0.55):
        t = nodes.new('ShaderNodeTexNoise')
        t.inputs['Scale'].default_value = scale
        t.inputs['Detail'].default_value = detail
        t.inputs['Roughness'].default_value = rough
        links.new(tc.outputs['Object'], t.inputs['Vector'])
        return t.outputs['Fac']

    def math_(op, a, b=None, clamp=False):
        m = nodes.new('ShaderNodeMath')
        m.operation = op
        m.use_clamp = clamp
        for i, v in enumerate((a, b)):
            if v is None: continue
            if isinstance(v, (int, float)): m.inputs[i].default_value = v
            else: links.new(v, m.inputs[i])
        return m.outputs['Value']

    def ramp(fac, lo, hi_):
        r = nodes.new('ShaderNodeMapRange')
        r.clamp = True
        r.inputs['From Min'].default_value, r.inputs['From Max'].default_value = lo, hi_
        links.new(fac, r.inputs['Value'])
        return r.outputs['Result']

    def mix(fac, a, b):
        m = nodes.new('ShaderNodeMix')
        m.data_type = 'RGBA'
        links.new(fac, m.inputs['Factor'])
        links.new(a, m.inputs['A'])
        links.new(b, m.inputs['B'])
        return m.outputs['Result']

    rock_a, rock_b, frost = tri('rock_a', TILE), tri('rock_b', TILE * 1.3, (0.31, 0.17, 0.5)), tri('frost', TILE * 0.8, (0.6, 0.2, 0.1))
    snow = tri('snow', TILE * 1.2, (0.4, 0.4, 0.4))
    dim = nodes.new('ShaderNodeMix')
    dim.data_type, dim.blend_type = 'RGBA', 'MULTIPLY'
    dim.inputs['Factor'].default_value = 1.0
    dim.inputs['B'].default_value = (0.62, 0.6, 0.58, 1)
    links.new(rock_b, dim.inputs['A'])
    rock = mix(ramp(noise(0.004, 2.0), 0.5, 0.68), rock_a, dim.outputs['Result'])
    rock = mix(math_('MULTIPLY', ramp(noise(0.009, 2.0), 0.5, 0.7), 0.55), rock, frost)

    # snow: on what faces up, more of it in hollows and where a noise says so; a bit on the steeper sides too
    nz = nodes.new('ShaderNodeSeparateXYZ')
    links.new(geo.outputs['Normal'], nz.inputs['Vector'])
    z = nz.outputs['Z']
    up = math_('MULTIPLY', z, 1.5)
    wobble = math_('MULTIPLY', math_('SUBTRACT', noise(0.018, 4.0, 0.6), 0.5), 0.9)
    hollow = math_('MULTIPLY', math_('SUBTRACT', geo.outputs['Pointiness'], 0.5), -1.2)
    val = math_('ADD', math_('ADD', up, wobble), hollow)
    val = math_('ADD', val, (SNOW - 0.5) * 1.2 - 0.25)
    mask = ramp(val, 0.42, 0.56)
    color = mix(mask, rock, snow)
    links.new(color, bsdf.inputs['Base Color'])

    # the rock's own grain as a bump, none on the snow
    bw = nodes.new('ShaderNodeRGBToBW')
    links.new(rock, bw.inputs['Color'])
    bump = nodes.new('ShaderNodeBump')
    bump.inputs['Distance'].default_value = 5.0
    links.new(bw.outputs['Val'], bump.inputs['Height'])
    links.new(math_('MULTIPLY', math_('SUBTRACT', 1.0, mask), 0.9), bump.inputs['Strength'])
    links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return mat


hmat = hi_material()
hi.data.materials.append(hmat)

# --- the game mesh -----------------------------------------------------------------------------------------------
# Tripo scatters the foot of the formation with hundreds of loose stones. The model is rocks only (it stands on the map's
# own ground: no apron, no terrain), so the stones stay real geometry down to KEEP units across, and the dust smaller
# than that is left out.
KEEP = float(os.environ.get('KEEP', 14))
bm = bmesh.new()
bm.from_mesh(hi.data)
bm.verts.ensure_lookup_table()
seen = bytearray(len(bm.verts))
small = bytearray(len(bm.verts))
pieces = []
for v0 in bm.verts:
    if seen[v0.index]: continue
    seen[v0.index] = 1
    stack, comp = [v0], []
    while stack:
        a = stack.pop()
        comp.append(a)
        for e in a.link_edges:
            b = e.other_vert(a)
            if not seen[b.index]:
                seen[b.index] = 1
                stack.append(b)
    pts = np.array([v.co[:] for v in comp])
    ext = float((pts.max(0) - pts.min(0)).max())
    pieces.append(ext)
    if ext < KEEP:
        for v in comp: small[v.index] = 1
print('PIECES', len(pieces), 'loose pieces;', sum(1 for e in pieces if e >= KEEP), 'kept', flush=True)
BIG = float(os.environ.get('BIG', 45))
bigv = bytearray(len(bm.verts))
big_pts = []
mid_pts = []
# (per piece, the verts were not kept: classify again by the size of the piece each vert belongs to)
seen = bytearray(len(bm.verts))
for v0 in bm.verts:
    if seen[v0.index] or small[v0.index]: continue
    seen[v0.index] = 1
    stack, comp = [v0], []
    while stack:
        a_ = stack.pop()
        comp.append(a_)
        for e in a_.link_edges:
            b_ = e.other_vert(a_)
            if not seen[b_.index]:
                seen[b_.index] = 1
                stack.append(b_)
    pts = np.array([v.co[:] for v in comp])
    if float((pts.max(0) - pts.min(0)).max()) >= BIG:
        for v in comp: bigv[v.index] = 1
        big_pts.append(pts)
    else:
        mid_pts.append(pts)
mid_bm = bm.copy()
mid_bm.verts.ensure_lookup_table(); mid_bm.faces.ensure_lookup_table()
bmesh.ops.delete(mid_bm, geom=[f for f in mid_bm.faces if small[f.verts[0].index] or bigv[f.verts[0].index]], context='FACES')
bmesh.ops.delete(bm, geom=[f for f in bm.faces if small[f.verts[0].index] or not bigv[f.verts[0].index]], context='FACES')
# The big rocks are hundreds of fractured chunks with cracks between them, and not closed surfaces. Each chunk's convex
# hull is a closed solid; a voxel remesh of all the hulls together fuses them into one watertight shell (the bake
# brings the chunks' detail back from the sculpt).
VOXEL = float(os.environ.get('VOXEL', 4.0))
rng = np.random.default_rng(7)
def hulls_of(point_sets):
    out = bmesh.new()
    for pts in point_sets:
        if len(pts) > 1500:
            pts = pts[rng.choice(len(pts), 1500, replace=False)]
        tmp = bmesh.new()
        vs_ = [tmp.verts.new(tuple(p)) for p in pts]
        r_ = bmesh.ops.convex_hull(tmp, input=vs_, use_existing_faces=False)
        gone_ = {g for g in r_['geom_interior'] + r_['geom_unused'] if isinstance(g, bmesh.types.BMVert)}
        bmesh.ops.delete(tmp, geom=list(gone_), context='VERTS')
        mesh_ = bpy.data.meshes.new('h')
        tmp.to_mesh(mesh_)
        tmp.free()
        out.from_mesh(mesh_)
        bpy.data.meshes.remove(mesh_)
    return out
hull_bm = hulls_of(big_pts)
mid_bm.free()
mid_bm = hulls_of(mid_pts)
bm.free()
body = bpy.data.meshes.new('body')
hull_bm.to_mesh(body)
hull_bm.free()
midm = bpy.data.meshes.new('mid')
mid_bm.to_mesh(midm)
mid_bm.free()
lo = bpy.data.objects.new('lo', body)
sc.collection.objects.link(lo)
mid = bpy.data.objects.new('mid', midm)
sc.collection.objects.link(mid)

# the big rocks: one decimation; the stones around them: each on its own, so a small stone stays a small clean stone
MID_TRIS = int(TRIS * float(os.environ.get('SKIRT_SHARE', 0.55)))
select(lo)
# close the caves and gaps between the lobes (their inner walls are not in the sculpt, so they could only ever bake black):
# push the shell out, fuse it, and pull it back in
CLOSE = float(os.environ.get('CLOSE', 32))
def remesh_(size):
    r_ = lo.modifiers.new('r', 'REMESH')
    r_.mode = 'VOXEL'
    r_.voxel_size = size
    bpy.ops.object.modifier_apply(modifier='r')
def offset_(by):
    d_ = lo.modifiers.new('o', 'DISPLACE')
    d_.direction = 'NORMAL'
    d_.mid_level = 0.0
    d_.strength = by
    bpy.ops.object.modifier_apply(modifier='o')
remesh_(8)
offset_(CLOSE)
remesh_(8)
offset_(-CLOSE)
# fill every opening you could look into (a pit in the top, a cave in a side): seen from each of five directions, close the
# nearest surface (dilate then erode, so only dips narrower than twice the radius fill and the outline stays) and add the
# raised part as solid columns between the old surface and the closed one
import mathutils
PIT = float(os.environ.get('PIT', 170))
SIDE = float(os.environ.get('SIDE', 100))
CELL = 6.0
vs_ = [v.co.copy() for v in lo.data.vertices]
ps_ = [tuple(p.vertices) for p in lo.data.polygons]
bvhs = {}
def turned(v, a):
    c_, s_ = math.cos(a), math.sin(a)
    return mathutils.Vector((v.x * c_ - v.y * s_, v.x * s_ + v.y * c_, v.z))
cb = bmesh.new()
vc = {}
def cv(pos):
    k_ = tuple(round(c_, 2) for c_ in pos)
    if k_ not in vc: vc[k_] = cb.verts.new(pos)
    return vc[k_]
def fill_from(ax, sg, rad, turn=0.0):
    # (the surface is turned about the vertical first, so a diagonal view is an axis view of the turned copy)
    vs_t = [turned(v, turn) for v in vs_]
    bvh = mathutils.bvhtree.BVHTree.FromPolygons(vs_t, ps_)
    a_ax, b_ax = [k for k in (0, 1, 2) if k != ax]
    co = [[v[k] for v in vs_t] for k in range(3)]
    hmin = min(sg * c for c in co[ax])
    ga, gb = min(co[a_ax]) - rad * 0.3, min(co[b_ax]) - rad * 0.3
    na = int((max(co[a_ax]) + rad * 0.3 - ga) / CELL) + 1
    nb = int((max(co[b_ax]) + rad * 0.3 - gb) / CELL) + 1
    h0 = np.zeros((na, nb), dtype=np.float32)
    start = sg * (max(sg * c for c in co[ax]) + 50)
    d_ = [0.0, 0.0, 0.0]; d_[ax] = -float(sg)
    for ia in range(na):
        for ib in range(nb):
            o_ = [0.0, 0.0, 0.0]; o_[a_ax] = ga + ia * CELL; o_[b_ax] = gb + ib * CELL; o_[ax] = start
            hit = bvh.ray_cast(mathutils.Vector(o_), mathutils.Vector(d_))
            if hit[0] is not None: h0[ia, ib] = max(0.0, sg * hit[0][ax] - hmin)
    R_ = int(rad / CELL)
    offs = [(x_, y_) for x_ in range(-R_, R_ + 1) for y_ in range(-R_, R_ + 1) if x_ * x_ + y_ * y_ <= R_ * R_]
    def shifted(arr, x_, y_):
        out = np.zeros_like(arr)
        xs0, xs1 = max(0, x_), min(na, na + x_)
        ys0, ys1 = max(0, y_), min(nb, nb + y_)
        out[xs0:xs1, ys0:ys1] = arr[xs0 - x_:xs1 - x_, ys0 - y_:ys1 - y_]
        return out
    dil = h0.copy()
    for x_, y_ in offs: dil = np.maximum(dil, shifted(h0, x_, y_))
    ero = dil.copy()
    for x_, y_ in offs: ero = np.minimum(ero, shifted(dil, x_, y_))
    closed = np.maximum(ero, h0) - 3.0
    raised = (closed - h0 > 6.0) & (h0 > 0)
    # (a cell the rock never covers is not an opening in it)
    n_ = 0
    def P(ia, ib, hh):
        pos = [0.0, 0.0, 0.0]; pos[a_ax] = ga + ia * CELL; pos[b_ax] = gb + ib * CELL; pos[ax] = sg * (hh + hmin)
        return cv(tuple(turned(mathutils.Vector(pos), -turn)))
    for ia in range(na - 1):
        for ib in range(nb - 1):
            if not raised[ia, ib]: continue
            n_ += 1
            hi_, lo_ = float(closed[ia, ib]), float(h0[ia, ib]) - 4.0
            cs = [(ia, ib), (ia + 1, ib), (ia + 1, ib + 1), (ia, ib + 1)]
            cb.faces.new([P(*c_, hi_) for c_ in cs])
            cb.faces.new([P(*c_, lo_) for c_ in reversed(cs)])
            for (da, db, e0, e1) in ((0, -1, cs[0], cs[1]), (1, 0, cs[1], cs[2]), (0, 1, cs[2], cs[3]), (-1, 0, cs[3], cs[0])):
                na_, nb_ = ia + da, ib + db
                if 0 <= na_ < na - 1 and 0 <= nb_ < nb - 1 and raised[na_, nb_]: continue
                cb.faces.new([P(*e0, lo_), P(*e1, lo_), P(*e1, hi_), P(*e0, hi_)])
    print('FILL axis', ax, 'sign', sg, n_, 'cells', flush=True)
fill_from(2, 1, PIT)
for ax_, sg_ in ((0, 1), (0, -1), (1, 1), (1, -1)): fill_from(ax_, sg_, SIDE)
for ax_, sg_ in ((0, 1), (0, -1), (1, 1), (1, -1)): fill_from(ax_, sg_, SIDE, math.radians(45))
bmesh.ops.recalc_face_normals(cb, faces=cb.faces[:])
capm = bpy.data.meshes.new('cap')
cb.to_mesh(capm); cb.free()
capo = bpy.data.objects.new('cap', capm)
sc.collection.objects.link(capo)
select(lo, capo, active=lo)
bpy.ops.object.join()
remesh_(VOXEL)
# the filled columns are stepped: smooth the shape (the bake brings the sculpt's detail back)
sm_ = lo.modifiers.new('s', 'SMOOTH'); sm_.factor = 0.9; sm_.iterations = 14
bpy.ops.object.modifier_apply(modifier='s')
m = lo.modifiers.new('t', 'TRIANGULATE')
bpy.ops.object.modifier_apply(modifier='t')
print('BIG ROCKS', len(lo.data.polygons), 'triangles after the remesh', flush=True)
m = lo.modifiers.new('d', 'DECIMATE')
m.ratio = min(1.0, (TRIS - MID_TRIS) / max(1, len(lo.data.polygons)))
m.use_collapse_triangulate = True
bpy.ops.object.modifier_apply(modifier='d')
# the stones around the feet stay separate: each one a closed, rounded solid of its own (no cracks between them to see through,
# no skirt), sized from the sculpt's loose pieces
select(mid)
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.mesh.separate(type='LOOSE')
bpy.ops.object.mode_set(mode='OBJECT')
stones = [o for o in sc.objects if o.name.startswith('mid')]
sizes = [max(o.dimensions) for o in stones]
tot = sum(x * x for x in sizes) or 1
for o, sz in zip(stones, sizes):
    select(o)
    r_ = o.modifiers.new('r', 'REMESH'); r_.mode = 'VOXEL'; r_.voxel_size = max(1.2, sz / 12)
    bpy.ops.object.modifier_apply(modifier='r')
    want = max(30, int(MID_TRIS * sz * sz / tot))
    t_ = o.modifiers.new('t', 'TRIANGULATE'); bpy.ops.object.modifier_apply(modifier='t')
    if len(o.data.polygons) > want:
        d_ = o.modifiers.new('d', 'DECIMATE'); d_.ratio = want / len(o.data.polygons); d_.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier='d')
select(*stones, lo, active=lo)
bpy.ops.object.join()
print('GAME MESH', len(lo.data.polygons), 'triangles from', len(stones), 'stones and the big rocks', flush=True)
# the remesh, the decimation and Tripo's loose stones leave some triangles facing inward, and the game culls those:
# turn every connected piece so it faces outward
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.mesh.normals_make_consistent(inside=False)
bpy.ops.object.mode_set(mode='OBJECT')
bpy.ops.object.shade_smooth_by_angle(angle=math.radians(55))
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.004, area_weight=0.0, scale_to_bounds=True)
bpy.ops.uv.select_all(action='SELECT')
try:
    bpy.ops.uv.pack_islands(rotate=True, margin=0.0025)
except Exception as ex:
    print('pack failed', ex)
bpy.ops.object.mode_set(mode='OBJECT')
lo.data.materials.clear()
lmat = bpy.data.materials.new(NAME)
lmat.use_nodes = True
lo.data.materials.append(lmat)
lnodes = lmat.node_tree.nodes


def bake(kind, suffix, colorspace='Non-Color'):
    img = bpy.data.images.new(NAME + suffix, TEX, TEX, float_buffer=False)
    img.colorspace_settings.name = colorspace
    for t in [t for t in lnodes if t.type == 'TEX_IMAGE']: lnodes.remove(t)
    t = lnodes.new('ShaderNodeTexImage')
    t.image = img
    lnodes.active = t
    select(hi, lo, active=lo)
    b = sc.render.bake
    b.use_selected_to_active = True
    b.cage_extrusion = 10
    b.max_ray_distance = 40
    b.margin = 10
    b.use_pass_direct = False
    b.use_pass_indirect = False
    b.use_pass_color = True
    if kind == 'NORMAL': b.normal_space = 'TANGENT'
    bpy.ops.object.bake(type=kind)
    img.filepath_raw = os.path.join(W, NAME + suffix + '.png')
    img.file_format = 'PNG'
    img.save()
    return img


nrm = bake('NORMAL', '_normal')
print('baked normal', flush=True)
col = bake('DIFFUSE', '_color', 'sRGB')
print('baked colour', flush=True)
sc.cycles.samples = 64
ao = bake('AO', '_ao')
print('baked ao', flush=True)

# --- files for studiomdl -------------------------------------------------------------------------------------------
me = lo.data
uvl = me.uv_layers.active.data
normals = [c.vector for c in me.corner_normals]


def write_smd(path, polys, vert):
    with open(path, 'w', newline='\n') as f:
        f.write('version 1\nnodes\n0 "root" -1\nend\nskeleton\ntime 0\n0 0 0 0 0 0 0\nend\ntriangles\n')
        for p in polys:
            f.write(NAME + '\n')
            for li in reversed(list(p)): f.write(vert(li))  # Source's front faces wind clockwise, Blender's counter-clockwise
        f.write('end\n')


write_smd(os.path.join(W, NAME + '.smd'), [p.loop_indices for p in me.polygons], lambda li: '0 %.3f %.3f %.3f %.4f %.4f %.4f %.5f %.5f 0\n' % (
    *me.vertices[me.loops[li].vertex_index].co, *normals[li], uvl[li].uv.x, uvl[li].uv.y))

# collision: a coarse hull of the sculpt
ph = lo.copy()
ph.data = lo.data.copy()
sc.collection.objects.link(ph)
select(ph)
m = ph.modifiers.new('d', 'DECIMATE')
m.ratio = min(1.0, 260 / len(ph.data.polygons))
m.use_collapse_triangulate = True
bpy.ops.object.modifier_apply(modifier='d')
pm = ph.data
write_smd(os.path.join(W, NAME + '_phys.smd'), [p.loop_indices for p in pm.polygons],
          lambda li: '0 %.3f %.3f %.3f 0 0 1 0 0 0\n' % tuple(pm.vertices[pm.loops[li].vertex_index].co))
print('collision', len(pm.polygons), 'triangles', flush=True)

verts = np.array([tuple(v.co) for v in me.vertices])
json.dump({'triangles': len(me.polygons), 'collision_triangles': len(pm.polygons),
           'bounds': [verts.min(0).tolist(), verts.max(0).tolist()]}, open(os.path.join(W, NAME + '.json'), 'w'), indent=1)

# --- a preview render of the game mesh with its textures -----------------------------------------------------------
bpy.data.objects.remove(hi)
bpy.data.objects.remove(ph)
pv = bpy.data.materials.new('preview')
pv.use_nodes = True
pn = pv.node_tree.nodes
b = pn['Principled BSDF']
b.inputs['Roughness'].default_value = 0.85
tc_ = pn.new('ShaderNodeTexImage'); tc_.image = col
tn_ = pn.new('ShaderNodeTexImage'); tn_.image = nrm
ta_ = pn.new('ShaderNodeTexImage'); ta_.image = ao
mx = pn.new('ShaderNodeMix'); mx.data_type = 'RGBA'; mx.blend_type = 'MULTIPLY'; mx.inputs['Factor'].default_value = 0.6
nm = pn.new('ShaderNodeNormalMap')
L = pv.node_tree.links
L.new(tc_.outputs['Color'], mx.inputs['A']); L.new(ta_.outputs['Color'], mx.inputs['B']); L.new(mx.outputs['Result'], b.inputs['Base Color'])
L.new(tn_.outputs['Color'], nm.inputs['Color']); L.new(nm.outputs['Normal'], b.inputs['Normal'])
lo.data.materials.clear()
lo.data.materials.append(pv)
sc.render.resolution_x = sc.render.resolution_y = 1100
sc.cycles.samples = 48
world = bpy.data.worlds.new('w'); sc.world = world; world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.62, 0.72, 0.85, 1)
world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.9
sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
sc.collection.objects.link(sun)
sun.data.energy = 2.6
sun.rotation_euler = (math.radians(55), 0, math.radians(35))
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
sc.collection.objects.link(cam)
sc.camera = cam
cam.data.lens = 50
cam.data.clip_end = 100000
ctr = Vector((0, 0, float(verts[:, 2].max()) * 0.4))
cam.location = ctr + Vector((0.8, -1.0, 0.62)).normalized() * WIDTH * 1.9
cam.rotation_euler = (ctr - cam.location).to_track_quat('-Z', 'Y').to_euler()
sc.render.filepath = os.path.join(W, 'preview.png')
bpy.ops.render.render(write_still=True)
print('DONE', flush=True)
