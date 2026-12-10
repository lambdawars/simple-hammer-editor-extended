"""
Blender half of scripts/build-concrete-wall.py (run by it: blender -b --python this -- <work dir>).

Makes the broken wall ends from the sculpted pieces broken01-03 (230k-250k vertices each) the way game models are made:
a low-poly mesh (about 3,000 triangles) with its own UVs, and the sculpt's detail baked onto it as a normal map and
ambient occlusion. Writes <name>.smd, <name>_phys.smd (collision: one box per step of the top), <name>_normal.png,
<name>_ao.png and pieces.json (sizes, units per UV for the colour).

They join a brush wall of the editor's concrete blocks (scripts/build-concrete-blocks.py, baked from piece02), so:
- they are not squashed: one unit of the sources is 256 units, like the bake, so the courses are as tall (12.8);
- the top is cut at a mortar line close to 144 and the piece lowered so that line is at 144, where the brush wall's
  texture also starts with a mortar line;
- the end that joins the wall (-x; broken01 is mirrored so every piece crumbles at +x) is flat, 1 past its length.
"""
import bpy, bmesh, json, math, os, sys
import numpy as np

SRC = r"C:\lambda wars\models\modular walls\concrete wall 01"
WORK = sys.argv[-1]
L, H, HALF = 256.0, 144.0, 12.0
TRIS = 3000
TEX = 1024

PIECES = {'wall_256_ruineda': ('broken01', True), 'wall_256_ruinedb': ('broken02', False), 'wall_256_ruinedc': ('broken03', False)}

sc = bpy.context.scene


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


def load(src, mirror):
    global sc
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    gpu()
    sc.cycles.samples = 64
    bpy.ops.import_scene.gltf(filepath=os.path.join(SRC, src + '.glb'))
    o = [o for o in sc.objects if o.type == 'MESH'][0]
    bpy.context.view_layer.objects.active = o
    o.select_set(True)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.0005)
    for v in bm.verts: v.co = (v.co.x * (-L if mirror else L), v.co.y * L, v.co.z * L)
    if mirror: bmesh.ops.reverse_faces(bm, faces=bm.faces)
    bm.to_mesh(o.data)
    bm.free()
    o.data.materials.clear()
    o.data.materials.append(bpy.data.materials.new('hi'))
    return o


def mortar_lines(hi):
    """
    Heights of the horizontal mortar joints: the front of the sculpt baked as ambient occlusion onto a plane (4 pixels
    a unit), the dark rows of its intact half. Returns the joints and the height of a course.
    """
    bpy.ops.mesh.primitive_plane_add(size=1)
    pl = bpy.context.active_object
    top = max(v.co.z for v in hi.data.vertices)
    zmax = math.ceil(top + 8)
    for i, (x, z) in enumerate(((-L / 2, 0), (L / 2, 0), (-L / 2, zmax), (L / 2, zmax))): pl.data.vertices[i].co = (x, 0, z)
    pl.location = (0, -30, 0)
    uv = pl.data.uv_layers.active.data
    for loop in pl.data.loops:
        c = pl.data.vertices[loop.vertex_index].co
        uv[loop.index].uv = ((c.x + L / 2) / L, c.z / zmax)
    if pl.data.polygons[0].normal.y > 0: pl.data.polygons[0].flip()
    mat = bpy.data.materials.new('plane'); mat.use_nodes = True; pl.data.materials.append(mat)
    img = bpy.data.images.new('front', 1024, zmax * 4); img.colorspace_settings.name = 'Non-Color'
    t = mat.node_tree.nodes.new('ShaderNodeTexImage'); t.image = img; mat.node_tree.nodes.active = t
    for o in sc.objects: o.select_set(False)
    hi.select_set(True); pl.select_set(True); bpy.context.view_layer.objects.active = pl
    b = sc.render.bake; b.use_selected_to_active = True; b.cage_extrusion = 0; b.max_ray_distance = 60
    bpy.ops.object.bake(type='AO')
    px = np.array(img.pixels[:]).reshape(zmax * 4, 1024, 4)[:, :, 0]   # bottom row first
    bpy.data.objects.remove(pl)
    r = px[:, 80:420].mean(1)
    rows = [i for i in range(2, len(r) - 2) if r[i] == r[i - 2:i + 3].min() and r[i] < np.median(r) - 0.04]
    zs = [i / 4 for i in rows if 3 < i / 4 < top - 3]
    lines = []
    for z in zs:
        if lines and z - lines[-1][-1] < 2: lines[-1].append(z)
        else: lines.append([z])
    lines = [sum(g) / len(g) for g in lines]
    gaps = [b - a for a, b in zip(lines, lines[1:]) if 8 <= b - a <= 16]
    return lines, float(np.median(gaps)) if gaps else 12.8


def cut(o, co, no):
    """Cuts the mesh with a plane, keeps the side behind its normal and closes the cut."""
    bm = bmesh.new()
    bm.from_mesh(o.data)
    r = bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=co, plane_no=no, clear_outer=True)
    edges = [e for e in r['geom_cut'] if isinstance(e, bmesh.types.BMEdge)]
    bmesh.ops.holes_fill(bm, edges=edges)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.to_mesh(o.data)
    bm.free()


def transform(o, s, dx, dz):
    for v in o.data.vertices: v.co = (v.co.x * s + dx, v.co.y * s, v.co.z * s + dz)
    o.data.update()


def build(name, src, mirror):
    hi = load(src, mirror)
    lines, course = mortar_lines(hi)
    # Scale so a course is as tall as the tile's (12.8, blocks keep their shape), keep the 256 at the crumbled end.
    s = 12.8 / course
    top = max(v.co.z for v in hi.data.vertices) * s
    lines = [z * s for z in lines]
    # the mortar line nearest 148 goes to 144, the top of the wall (the brush wall's texture starts there)
    zcut = min([z for z in lines if 140 <= z <= top - 2] or [H + 4], key=lambda z: abs(z - 148))
    transform(hi, s, L / 2 - L * s / 2, H - zcut)
    cut(hi, (0, 0, H), (0, 0, 1))
    cut(hi, (-L / 2, 0, 0), (-1, 0, 0))
    shift = H - zcut
    # the low-poly copy
    lo = hi.copy(); lo.data = hi.data.copy(); sc.collection.objects.link(lo)
    for o in sc.objects: o.select_set(False)
    bpy.context.view_layer.objects.active = lo; lo.select_set(True)
    m = lo.modifiers.new('d', 'DECIMATE'); m.ratio = min(1, TRIS / len(lo.data.polygons)); m.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier='d')
    for v in lo.data.vertices:
        if v.co.x < -L / 2 + 4: v.co.x = -L / 2 - 1
    lo.data.update()
    bpy.ops.object.shade_auto_smooth(angle=math.radians(40))
    for mod in list(lo.modifiers): bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.004, area_weight=0.0, scale_to_bounds=True)
    bpy.ops.object.mode_set(mode='OBJECT')
    lo.data.materials.clear()
    mat = bpy.data.materials.new(name); mat.use_nodes = True; lo.data.materials.append(mat)
    nodes = mat.node_tree.nodes

    def bake(kind, suffix):
        img = bpy.data.images.new(name + suffix, TEX, TEX)
        img.colorspace_settings.name = 'Non-Color'
        for n in [n for n in nodes if n.type == 'TEX_IMAGE']: nodes.remove(n)
        t = nodes.new('ShaderNodeTexImage'); t.image = img; nodes.active = t
        for o in sc.objects: o.select_set(False)
        hi.select_set(True); lo.select_set(True); bpy.context.view_layer.objects.active = lo
        b = sc.render.bake
        b.use_selected_to_active = True; b.cage_extrusion = 3; b.max_ray_distance = 8; b.margin = 8
        if kind == 'NORMAL': b.normal_space = 'TANGENT'
        bpy.ops.object.bake(type=kind)
        img.filepath_raw = os.path.join(WORK, name + suffix + '.png'); img.file_format = 'PNG'; img.save()

    bake('NORMAL', '_normal')
    bake('AO', '_ao')
    me = lo.data
    uvl = me.uv_layers.active.data
    normals = [n.vector for n in me.corner_normals]
    area3 = sum(p.area for p in me.polygons)
    area2 = 0.0
    for p in me.polygons:
        pts = [uvl[li].uv for li in p.loop_indices]
        area2 += abs(sum(pts[i].x * pts[(i + 1) % len(pts)].y - pts[(i + 1) % len(pts)].x * pts[i].y for i in range(len(pts)))) / 2
    with open(os.path.join(WORK, name + '.smd'), 'w', newline='\n') as f:
        f.write('version 1\nnodes\n0 "root" -1\nend\nskeleton\ntime 0\n0 0 0 0 0 0 0\nend\ntriangles\n')
        for p in me.polygons:
            f.write(name + '\n')
            for li in p.loop_indices:
                c = me.vertices[me.loops[li].vertex_index].co; n = normals[li]; uv = uvl[li].uv
                f.write('0 %.3f %.3f %.3f %.4f %.4f %.4f %.5f %.5f 0\n' % (c.x, c.y, c.z, n.x, n.y, n.z, uv.x, uv.y))
        f.write('end\n')
    # collision: the top edge in 16 columns, inside the slab, as boxes
    verts = [v.co for v in me.vertices]
    w = L / 16
    hs = []
    for i in range(16):
        zs = [c.z for c in verts if -L / 2 + i * w <= c.x < -L / 2 + (i + 1) * w + 1e-3 and abs(c.y) < HALF * 1.3]
        hs.append(max(8.0, round(max(zs) / 8) * 8) if zs else 8.0)
    boxes, i = [], 0
    while i < 16:
        j = i
        while j + 1 < 16 and hs[j + 1] == hs[i]: j += 1
        boxes.append((-L / 2 + i * w, -L / 2 + (j + 1) * w, hs[i])); i = j + 1
    with open(os.path.join(WORK, name + '_phys.smd'), 'w', newline='\n') as f:
        f.write('version 1\nnodes\n0 "root" -1\nend\nskeleton\ntime 0\n0 0 0 0 0 0 0\nend\ntriangles\n')
        for xa, xb, h in boxes:
            c = [(x, y, z) for x in (xa, xb) for y in (-HALF, HALF) for z in (0, h)]
            for q in ((0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)):
                for t in ((q[0], q[1], q[2]), (q[0], q[2], q[3])):
                    f.write(name + '\n')
                    for k in t: f.write('0 %.3f %.3f %.3f 0 0 1 0 0 0\n' % c[k])
        f.write('end\n')
    xs, ys, zs = [c.x for c in verts], [c.y for c in verts], [c.z for c in verts]
    return {'triangles': len(me.polygons), 'course': course, 'scale': s, 'cut': zcut, 'shift': shift, 'units_per_uv': math.sqrt(area3 / max(1e-9, area2)),
            'bounds': [[min(xs), min(ys), min(zs)], [max(xs), max(ys), max(zs)]], 'collision': boxes}


info = {}
for name, (src, mirror) in PIECES.items():
    info[name] = build(name, src, mirror)
    print('BUILT', name, info[name]['triangles'], 'course', info[name]['course'], 'scale', info[name]['scale'], 'cut', info[name]['cut'], flush=True)
json.dump(info, open(os.path.join(WORK, 'pieces.json'), 'w'), indent=1)
