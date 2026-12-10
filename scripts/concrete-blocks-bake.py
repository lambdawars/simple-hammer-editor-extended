"""
Blender half of scripts/build-concrete-blocks.py: bakes the front face of the sculpted wall piece02 (one unit long,
scaled to 256) onto a plane: a tangent-space normal map and ambient occlusion, 4 pixels a unit (the usual texture
scale of 0.25), the whole face from the ground to the top (1024 x 720). blender -b --python this -- <out dir>
"""
import bpy, os, sys

OUT = sys.argv[-1]
SRC = r"C:\lambda wars\models\modular walls\concrete wall 01\piece02.glb"
W, H = 1024, 720            # 256 x 180 units
FRONT = -12.0               # about where the face of the wall is (y)

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.engine = 'CYCLES'
prefs = bpy.context.preferences.addons['cycles'].preferences
for kind in ('OPTIX', 'CUDA', 'HIP', 'ONEAPI'):
    try:
        prefs.compute_device_type = kind
        prefs.get_devices()
        if any(d.type == kind for d in prefs.devices):
            for d in prefs.devices: d.use = True
            sc.cycles.device = 'GPU'
            break
    except Exception:
        pass
sc.cycles.samples = 64

bpy.ops.import_scene.gltf(filepath=SRC)
hi = [o for o in sc.objects if o.type == 'MESH'][0]
bpy.context.view_layer.objects.active = hi
hi.select_set(True)
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
hi.scale = (256, 256, 256)
bpy.ops.object.transform_apply(scale=True)
hi.data.materials.clear()
hi.data.materials.append(bpy.data.materials.new('hi'))

# the plane in front of the wall, facing -y, UVs over the face
bpy.ops.mesh.primitive_plane_add(size=1)
lo = bpy.context.active_object
lo.data.vertices[0].co = (-128, 0, 0); lo.data.vertices[1].co = (128, 0, 0)
lo.data.vertices[2].co = (-128, 0, 180); lo.data.vertices[3].co = (128, 0, 180)
lo.location = (0, FRONT, 0)
uv = lo.data.uv_layers.active.data
for loop in lo.data.loops:
    c = lo.data.vertices[loop.vertex_index].co
    uv[loop.index].uv = ((c.x + 128) / 256, c.z / 180)
# face it towards -y
lo.data.polygons[0].flip() if lo.data.polygons[0].normal.y > 0 else None
lo.data.update()
mat = bpy.data.materials.new('lo')
mat.use_nodes = True
lo.data.materials.append(mat)
nodes = mat.node_tree.nodes


def bake(kind, name, colorspace):
    img = bpy.data.images.new(name, W, H, float_buffer=False)
    img.colorspace_settings.name = colorspace
    for n in [n for n in nodes if n.type == 'TEX_IMAGE']: nodes.remove(n)
    t = nodes.new('ShaderNodeTexImage'); t.image = img
    nodes.active = t
    for o in sc.objects: o.select_set(False)
    hi.select_set(True); lo.select_set(True)
    bpy.context.view_layer.objects.active = lo
    b = sc.render.bake
    b.use_selected_to_active = True
    b.cage_extrusion = 8
    b.max_ray_distance = 24
    b.margin = 4
    if kind == 'NORMAL': b.normal_space = 'TANGENT'
    bpy.ops.object.bake(type=kind)
    img.filepath_raw = os.path.join(OUT, name + '.png')
    img.file_format = 'PNG'
    img.save()
    print('BAKED', name, flush=True)


bake('NORMAL', 'blocks_normal_full', 'Non-Color')
bake('AO', 'blocks_ao_full', 'Non-Color')
