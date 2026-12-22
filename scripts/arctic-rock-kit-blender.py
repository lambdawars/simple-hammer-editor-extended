"""
Procedural arctic rock kit, first stage: makes clean separate rocks in Blender and renders a preview (nothing is exported to
the game yet). Run: blender -b --factory-startup --python scripts/arctic-rock-kit-blender.py -- <out dir>

Each rock is a sphere cut by random planes (a convex, faceted solid, so it has no caves, pits or inside-out faces), roughened
with noise, cut flat at the bottom so it sits on the ground, then decimated to a game-sized mesh. Units are Source units.
"""
import bpy, bmesh, math, os, sys, glob
import numpy as np
import mathutils
from mathutils import Vector, Matrix, noise
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from arctic_formations import FORMATIONS, formation, hull_mesh  # noqa: E402

OUT = sys.argv[sys.argv.index('--') + 1]
os.makedirs(OUT, exist_ok=True)
TEX = os.environ.get('ARCTIC', r'C:\lambda wars\assets\arctic environment') + '/textures'
sc = bpy.context.scene
for o in list(sc.objects): bpy.data.objects.remove(o)


def pick(*words):
    for f in sorted(glob.glob(TEX + '/*')):
        if all(w.lower() in os.path.basename(f).lower() for w in words): return f
    raise SystemExit('missing texture ' + str(words))


def audit(ob):
    bm = bmesh.new(); bm.from_mesh(ob.data)
    open_edges = sum(1 for e in bm.edges if len(e.link_faces) != 2)
    bm.normal_update()
    c = sum((f.calc_center_median() for f in bm.faces), Vector()) / len(bm.faces)
    inward = sum(1 for f in bm.faces if (f.calc_center_median() - c).dot(f.normal) < 0)
    n = len(bm.faces); bm.free()
    d = ob.dimensions
    return '%-10s %4d tris, open edges %d, faces pointing inward %d, size %.0f x %.0f x %.0f' % (ob.name, n, open_edges, inward, d.x, d.y, d.z)


# --- the material (on the detailed copy, for baking): rock texture projected from all sides, snow on what faces up ----------
ROCK_DARK = float(os.environ.get('ROCK_DARK', 0.62))
def material(name, snow_from=1.12, light=0.01, patch=0.035):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial'); bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bsdf.inputs['Roughness'].default_value = 0.85
    tc = nt.nodes.new('ShaderNodeTexCoord')
    def img(path, scale):
        t = nt.nodes.new('ShaderNodeTexImage'); t.image = path if isinstance(path, bpy.types.Image) else bpy.data.images.load(path); t.projection = 'BOX'; t.projection_blend = 0.25
        mp = nt.nodes.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value = (scale, scale, scale)
        nt.links.new(tc.outputs['Object'], mp.inputs['Vector']); nt.links.new(mp.outputs['Vector'], t.inputs['Vector'])
        return t
    basalt = img(pick('Weathered_volcanic'), 1 / 200)
    dolerite = img(pick('Weathered_grey'), 1 / 230)
    frost = img(pick('Dark_grey'), 1 / 260)
    snow = img(pick('Antarctic'), 1 / 160)
    wob = nt.nodes.new('ShaderNodeTexNoise'); wob.inputs['Scale'].default_value = 0.012; wob.inputs['Detail'].default_value = 3
    nt.links.new(tc.outputs['Object'], wob.inputs['Vector'])
    def mix(a_, b_, fac):
        x = nt.nodes.new('ShaderNodeMix'); x.data_type = 'RGBA'
        nt.links.new(a_, x.inputs['A']); nt.links.new(b_, x.inputs['B'])
        if isinstance(fac, float): x.inputs['Factor'].default_value = fac
        else: nt.links.new(fac, x.inputs['Factor'])
        return x.outputs['Result']
    r1 = mix(basalt.outputs['Color'], dolerite.outputs['Color'], wob.outputs['Fac'])   # dolerite where the noise is high: warmer patches
    r2 = mix(r1, frost.outputs['Color'], float(os.environ.get('FROST', 0.5)))
    dark = nt.nodes.new('ShaderNodeBrightContrast'); dark.inputs['Bright'].default_value = light; dark.inputs['Contrast'].default_value = 0.09
    nt.links.new(r2, dark.inputs['Color'])
    geo = nt.nodes.new('ShaderNodeNewGeometry')
    sep = nt.nodes.new('ShaderNodeSeparateXYZ'); nt.links.new(geo.outputs['Normal'], sep.inputs['Vector'])
    nz = nt.nodes.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value = patch; nz.inputs['Detail'].default_value = 6
    nt.links.new(tc.outputs['Object'], nz.inputs['Vector'])
    add = nt.nodes.new('ShaderNodeMath'); add.operation = 'ADD'
    nt.links.new(sep.outputs['Z'], add.inputs[0]); nt.links.new(nz.outputs['Fac'], add.inputs[1])
    ramp = nt.nodes.new('ShaderNodeMapRange'); ramp.inputs['From Min'].default_value = snow_from; ramp.inputs['From Max'].default_value = snow_from + 0.07
    # snow lies in the hollows and cracks first: the rock's own light and dark breaks up the edge of each patch
    lum = nt.nodes.new('ShaderNodeRGBToBW'); nt.links.new(r2, lum.inputs['Color'])
    crack = nt.nodes.new('ShaderNodeMath'); crack.operation = 'MULTIPLY_ADD'; crack.inputs[1].default_value = -0.9; crack.inputs[2].default_value = 0.14
    nt.links.new(lum.outputs['Val'], crack.inputs[0])
    settle = nt.nodes.new('ShaderNodeMath'); settle.operation = 'ADD'
    nt.links.new(add.outputs['Value'], settle.inputs[0]); nt.links.new(crack.outputs['Value'], settle.inputs[1])
    nt.links.new(settle.outputs['Value'], ramp.inputs['Value'])
    fin = mix(dark.outputs['Color'], snow.outputs['Color'], ramp.outputs['Result'])
    nt.links.new(fin, bsdf.inputs['Base Color'])
    # fine grain for the normal map: the rock texture's own light and dark as a height
    bw = nt.nodes.new('ShaderNodeRGBToBW'); nt.links.new(r2, bw.inputs['Color'])
    bump = nt.nodes.new('ShaderNodeBump'); bump.inputs['Distance'].default_value = 2.5; bump.inputs['Strength'].default_value = 1.0
    nt.links.new(bw.outputs['Val'], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    nt.links.new(bsdf.outputs['BSDF'], out.inputs['Surface'])
    return m


def bake_maps(name, lo, hi, res):
    """UV-unwrap the game mesh and bake the detailed copy's normals and colour onto it; the game mesh then uses only those."""
    hi.hide_render = False; hi.hide_viewport = False
    for o in sc.objects: o.select_set(False)
    bpy.context.view_layer.objects.active = lo; lo.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(80), island_margin=0.004)
    bpy.ops.object.mode_set(mode='OBJECT')
    imgs = {}
    bm_ = bpy.data.materials.new(name + '_bake'); bm_.use_nodes = True
    nt = bm_.node_tree; node = nt.nodes.new('ShaderNodeTexImage'); nt.nodes.active = node
    lo.data.materials.clear(); lo.data.materials.append(bm_)
    ext = max(lo.dimensions) * 0.06
    if not sc.world: sc.world = bpy.data.worlds.new('ao')
    sc.world.light_settings.distance = max(lo.dimensions) * 0.22     # how far the shading in the cracks reaches
    rb = sc.render.bake
    rb.use_selected_to_active = True; rb.cage_extrusion = ext; rb.max_ray_distance = ext * 2.5; rb.margin = max(6, res // 256)
    for kind, typ in (('n', 'NORMAL'), ('c', 'DIFFUSE'), ('ao', 'AO')):
        im = bpy.data.images.new('%s_%s' % (name, kind), res, res)
        im.colorspace_settings.name = 'sRGB' if kind == 'c' else 'Non-Color'
        node.image = im
        for o in sc.objects: o.select_set(False)
        hi.select_set(True); lo.select_set(True); bpy.context.view_layer.objects.active = lo
        if typ == 'DIFFUSE':
            rb.use_pass_direct = False; rb.use_pass_indirect = False; rb.use_pass_color = True
        if typ == 'AO':
            # from the game mesh itself: cast from the detailed copy, the game mesh's own faces shut the light out
            hi.select_set(False); hi.hide_render = True; rb.use_selected_to_active = False
            for o in sc.objects: o.hide_render = o != lo      # (the rocks baked before stand on this same spot)
        bpy.ops.object.bake(type=typ)
        if typ == 'AO':
            for o in sc.objects: o.hide_render = False
        im.filepath_raw = os.path.join(OUT, '%s_%s.png' % (name, kind)); im.file_format = 'PNG'; im.save()
        imgs[kind] = im
    hi.hide_render = True; hi.hide_viewport = True
    # the game mesh's material: the baked colour, and the baked normal map on top
    fm = bpy.data.materials.new(name + '_game'); fm.use_nodes = True
    ft = fm.node_tree; ft.nodes.clear()
    o_ = ft.nodes.new('ShaderNodeOutputMaterial'); bs = ft.nodes.new('ShaderNodeBsdfPrincipled'); bs.inputs['Roughness'].default_value = 0.85
    tc_ = ft.nodes.new('ShaderNodeTexImage'); tc_.image = imgs['c']
    tn_ = ft.nodes.new('ShaderNodeTexImage'); tn_.image = imgs['n']
    nm_ = ft.nodes.new('ShaderNodeNormalMap')
    ft.links.new(tc_.outputs['Color'], bs.inputs['Base Color']); ft.links.new(tn_.outputs['Color'], nm_.inputs['Color'])
    ft.links.new(nm_.outputs['Normal'], bs.inputs['Normal']); ft.links.new(bs.outputs['BSDF'], o_.inputs['Surface'])
    lo.data.materials.clear(); lo.data.materials.append(fm)
    return fm


# One stone and one fall of snow for the whole kit, so that any rubble belongs to any rock. (The small ones only take finer
# patches, so that a stone is not wholly white or wholly bare.)
mat = material('rock')
small_mat = material('small', patch=0.08)
ground_mat = bpy.data.materials.new('snow'); ground_mat.use_nodes = True
gb = ground_mat.node_tree.nodes['Principled BSDF']; gb.inputs['Base Color'].default_value = (0.78, 0.82, 0.9, 1); gb.inputs['Roughness'].default_value = 0.9

# --- the kit -------------------------------------------------------------------------------------------------------
ONLY = [n for n in os.environ.get('ONLY', '').split(',') if n]      # bake just these, to try a change quickly
made, pieces, log = {}, {}, []
for name in [n for n in FORMATIONS if not ONLY or n in ONLY]:
    lo, hi, parts = formation(name)
    made[name] = (lo, hi); pieces[name] = parts
    size = max(lo.dimensions)
    hi.data.materials.clear(); hi.data.materials.append(mat if size > 90 else small_mat)
    sc.render.engine = 'CYCLES'; sc.cycles.samples = 16; sc.cycles.use_denoising = False
    bake_maps(name, lo, hi, 2048 if size > 90 else 1024 if size > 24 else 512)
    log.append(audit(lo))
    print(log[-1], flush=True)
open(os.path.join(OUT, 'audit.txt'), 'w').write('\n'.join(log))

# --- the game files: one SMD (and a collision hull) per rock; scripts/build-arctic-kit.py compiles them --------------------
EXP = os.path.join(OUT, 'export'); os.makedirs(EXP, exist_ok=True)
def write_smd(path, polys, vert):
    with open(path, 'w', newline='\n') as f:
        f.write('version 1\nnodes\n0 "root" -1\nend\nskeleton\ntime 0\n0 0 0 0 0 0 0\nend\ntriangles\n')
        for p_ in polys:
            f.write('rock\n')
            for li in p_: f.write(vert(li))      # as Blender has them (counter-clockwise): checked against Valve's own props, whose faces the editor reads as outward
        f.write('end\n')
for name, (lo, hi) in made.items():
    me = lo.data
    me.calc_loop_triangles()
    uvl = me.uv_layers.active.data
    nrm = [c.vector for c in me.corner_normals]
    tri_polys = [t.loops for t in me.loop_triangles]
    write_smd(os.path.join(EXP, name + '.smd'), tri_polys, lambda li: '0 %.3f %.3f %.3f %.4f %.4f %.4f %.5f %.5f 0\n' % (
        *me.vertices[me.loops[li].vertex_index].co, *nrm[li], uvl[li].uv.x, uvl[li].uv.y))
    if name in pieces:      # a formation collides as its own convex pieces (so an arch stays open)
        tris, keep = [], []
        for pts in pieces[name]:
            hm = hull_mesh('hull', pts); hm.calc_loop_triangles()
            keep.append(hm)
            tris += [[tuple(hm.vertices[hm.loops[li].vertex_index].co) for li in t.loops] for t in hm.loop_triangles]
        with open(os.path.join(EXP, name + '_phys.smd'), 'w', newline='\n') as f:
            f.write('version 1\nnodes\n0 "root" -1\nend\nskeleton\ntime 0\n0 0 0 0 0 0 0\nend\ntriangles\n')
            for t in tris:
                f.write('rock\n')
                for co in t: f.write('0 %.3f %.3f %.3f 0 0 1 0 0 0\n' % co)
            f.write('end\n')
        continue
    # collision: the convex hull of the rock, thinned out
    bmh = bmesh.new(); bmh.from_mesh(me)
    r_ = bmesh.ops.convex_hull(bmh, input=bmh.verts[:], use_existing_faces=False)
    gone = {g for g in r_['geom_interior'] + r_['geom_unused'] if isinstance(g, bmesh.types.BMVert)}
    bmesh.ops.delete(bmh, geom=list(gone), context='VERTS')
    hm = bpy.data.meshes.new('hull'); bmh.to_mesh(hm); bmh.free()
    ho = bpy.data.objects.new('hull', hm); sc.collection.objects.link(ho)
    for o in sc.objects: o.select_set(False)
    ho.select_set(True); bpy.context.view_layer.objects.active = ho
    dm = ho.modifiers.new('d', 'DECIMATE'); dm.ratio = min(1.0, 70 / max(1, len(hm.polygons))); dm.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier='d')
    hm.calc_loop_triangles()
    write_smd(os.path.join(EXP, name + '_phys.smd'), [t.loops for t in hm.loop_triangles],
              lambda li: '0 %.3f %.3f %.3f 0 0 1 0 0 0\n' % tuple(hm.vertices[hm.loops[li].vertex_index].co))
    bpy.data.objects.remove(ho)

if not os.environ.get('PREVIEW'):
    print('DONE', flush=True)
    sys.exit(0)

# --- preview scene -----------------------------------------------------------------------------------------------------
def place(name, x, y, yaw=0.0, sink=4.0, tilt=0.0):
    lo = made[name][0]
    o = lo.copy(); o.data = lo.data; sc.collection.objects.link(o)
    o.location = (x, y, -sink); o.rotation_euler = (math.radians(tilt), 0, math.radians(yaw))
    return o

bpy.ops.mesh.primitive_plane_add(size=6000); g = bpy.context.active_object; g.data.materials.append(ground_mat)
for lo, hi in made.values(): lo.location = (0, 0, -1000)   # parked out of sight (copies are what we render)

world = bpy.data.worlds.new('w'); sc.world = world; world.use_nodes = True
wb = world.node_tree.nodes['Background']; wb.inputs['Color'].default_value = (0.62, 0.7, 0.82, 1); wb.inputs['Strength'].default_value = 0.9
sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN')); sc.collection.objects.link(sun)
sun.data.energy = 3.2; sun.rotation_euler = (math.radians(52), math.radians(8), math.radians(-35))
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
cam.data.lens = 40; cam.data.clip_start = 5; cam.data.clip_end = 20000
sc.render.engine = 'CYCLES'; sc.cycles.samples = 40; sc.cycles.use_denoising = True
sc.render.resolution_x, sc.render.resolution_y = 1400, 900
sc.render.resolution_percentage = int(os.environ.get('PCT', 100))

def aim(at, pos):
    cam.location = pos
    cam.rotation_euler = (Vector(pos) - Vector(at)).to_track_quat('Z', 'Y').to_euler()   # the camera looks down its own -Z

def render(fname):
    bpy.context.view_layer.update()
    print('CAM', tuple(round(c) for c in cam.matrix_world.translation), 'dir', tuple(round(c, 2) for c in (cam.matrix_world.to_quaternion() @ Vector((0, 0, -1)))), flush=True)
    for o in sc.objects:
        if o.type == 'MESH' and '.0' in o.name:
            bb = [o.matrix_world @ Vector(c) for c in o.bound_box]
            print('OBJ', o.name, 'x', round(min(b.x for b in bb)), round(max(b.x for b in bb)), 'y', round(min(b.y for b in bb)), round(max(b.y for b in bb)), 'z', round(min(b.z for b in bb)), round(max(b.z for b in bb)), 'mats', len(o.data.materials), flush=True)
    sc.render.filepath = os.path.join(OUT, fname)
    bpy.ops.render.render(write_still=True)

# 1: the whole kit in a row, each rock by itself
row = ['boulder_a', 'boulder_b', 'boulder_c', 'rock_a', 'rock_b', 'slab_a', 'stone_a', 'stone_b', 'stone_c', 'pebble_a', 'pebble_b']
x = -520
placed = []
for n in row:
    d = made[n][0].dimensions
    placed.append(place(n, x + d.x / 2, 0, yaw=20, sink=2)); x += d.x + 40
aim((0, 0, 70), (0, -1150, 360)); sc.camera.data.lens = 34
render('kit_row.png')
for o in placed: bpy.data.objects.remove(o)

# 2: a formation: a boulder with smaller rocks and stones around it, each one its own object
rng = np.random.default_rng(5)
place('boulder_a', 0, 0, yaw=30, sink=6)
place('boulder_b', 250, 120, yaw=200, sink=6, tilt=3)
ring = ['rock_a', 'stone_a', 'rock_b', 'stone_b', 'stone_c', 'slab_a', 'stone_a', 'stone_c', 'stone_b', 'rock_b', 'stone_a', 'stone_c', 'stone_b']
for i, n in enumerate(ring):
    a = i / len(ring) * math.tau + rng.uniform(-0.2, 0.2)
    r = rng.uniform(190, 270)
    place(n, math.cos(a) * r + 60, math.sin(a) * r * 0.9, yaw=rng.uniform(0, 360), sink=rng.uniform(3, 10), tilt=rng.uniform(-6, 6))
for i in range(9):
    n = ['stone_c', 'stone_b', 'stone_a'][i % 3]
    a = rng.uniform(0, math.tau); r = rng.uniform(250, 360)
    place(n, math.cos(a) * r + 60, math.sin(a) * r, yaw=rng.uniform(0, 360), sink=rng.uniform(4, 9))
aim((60, 20, 80), (700, -900, 520)); sc.camera.data.lens = 36
render('formation_3q.png')
aim((60, 20, 60), (40, -150, 1500)); sc.camera.data.lens = 36
render('formation_top.png')
aim((60, 20, 90), (-100, -1000, 120))
render('formation_low.png')
print('DONE', flush=True)
