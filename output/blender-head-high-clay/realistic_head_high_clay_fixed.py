# -*- coding: utf-8 -*-
"""High-detail realistic clay head sculpt generator for Blender 3.x/4.x.

Inspired by the supplied frontal portrait. Front faces -Y, Z is up.
Run from Blender > Scripting > Open > Run Script.
Creates a clay head with facial anatomy, ears, eyes, lids, lips, wrinkles,
short swept hair, and a camera/light setup. No add-ons required.
"""
import bpy, math
from mathutils import Vector

# ---------------- SETTINGS ----------------
VOXEL = 0.016          # reduce for finer remesh; increase if computer is slow
CLAY_RGBA = (0.72, 0.70, 0.66, 1.0)

# ---------------- RESET ----------------
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)

# ---------------- MATERIAL ----------------
clay = bpy.data.materials.new("Ivory Clay | sculpting study")
clay.diffuse_color = CLAY_RGBA
clay.use_nodes = True
bsdf = clay.node_tree.nodes.get("Principled BSDF")
bsdf.inputs['Base Color'].default_value = CLAY_RGBA
bsdf.inputs['Roughness'].default_value = 0.82
if 'Specular IOR Level' in bsdf.inputs:
    bsdf.inputs['Specular IOR Level'].default_value = 0.2

# ---------------- HELPERS ----------------
def sphere(name, loc, scale, seg=64, rings=48, mat=clay):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=seg, ring_count=rings, location=loc)
    o = bpy.context.object; o.name = name; o.scale = scale
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    for p in o.data.polygons: p.use_smooth = True
    if mat: o.data.materials.append(mat)
    return o

def tube(name, pts, radius=0.012, mat=clay, resolution=12):
    cu = bpy.data.curves.new(name + "_Curve", 'CURVE'); cu.dimensions = '3D'
    cu.resolution_u = 16; cu.bevel_depth = radius; cu.bevel_resolution = 4
    sp = cu.splines.new('BEZIER'); sp.bezier_points.add(len(pts)-1)
    for bp, co in zip(sp.bezier_points, pts):
        bp.co = co; bp.handle_left_type = 'AUTO'; bp.handle_right_type = 'AUTO'
    ob = bpy.data.objects.new(name, cu); bpy.context.collection.objects.link(ob)
    if mat: cu.materials.append(mat)
    return ob

def merge_remesh(objects, name, voxel=VOXEL, smooth_iter=4):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects: o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.join(); ob = bpy.context.object; ob.name = name
    rm = ob.modifiers.new("Voxel union", 'REMESH'); rm.mode = 'VOXEL'; rm.voxel_size = voxel
    rm.use_smooth_shade = True
    bpy.context.view_layer.objects.active = ob; bpy.ops.object.modifier_apply(modifier=rm.name)
    sm = ob.modifiers.new("Sculpt polish", 'SMOOTH'); sm.factor = 1.0; sm.iterations = smooth_iter
    bpy.ops.object.modifier_apply(modifier=sm.name)
    for p in ob.data.polygons: p.use_smooth = True
    return ob

# ---------------- PRIMARY ANATOMY ----------------
# Face is oriented toward -Y. Facial masses are fused into one sculptable skin mesh.
parts = [
    sphere("Cranium", (0, 0.02, 0.48), (0.91, 0.79, 1.22), 96, 72),
    sphere("Lower jaw", (0, -0.06, -0.27), (0.75, 0.68, 0.75), 80, 64),
    sphere("Chin", (0, -0.39, -0.69), (0.42, 0.34, 0.24), 64, 48),
    sphere("Nose bridge", (0, -0.69, 0.10), (0.145, 0.22, 0.46), 64, 48),
    sphere("Nose tip", (0, -0.88, -0.22), (0.19, 0.17, 0.14), 64, 48),
]
for s in (-1, 1):
    parts += [
        sphere("Cheek mass", (s*0.47, -0.46, -0.13), (0.34, 0.29, 0.34), 64, 48),
        sphere("Brow ridge", (s*0.30, -0.60, 0.52), (0.34, 0.19, 0.145), 64, 48),
        sphere("Nasal wing", (s*0.15, -0.79, -0.27), (0.12, 0.13, 0.10), 48, 36),
        sphere("Ear base", (s*0.89, -0.005, 0.02), (0.21, 0.18, 0.34), 64, 48),
    ]
head = merge_remesh(parts, "HEAD | primary sculptable volume")

# ---------------- EARS: CONCHA / HELIX DETAILS ----------------
for s in (-1, 1):
    # Ear bowl and raised antihelix, in front of the ear base.
    sphere("Ear concha", (s*0.94, -0.163, 0.02), (0.105, 0.035, 0.19), 48, 32)
    tube("Ear antihelix", [(s*0.91,-0.205,0.18),(s*0.99,-0.213,0.09),(s*0.97,-0.218,-0.03),(s*0.91,-0.205,-0.12)], 0.022)
    tube("Ear inner fold", [(s*0.98,-0.213,0.07),(s*1.025,-0.218,0.00),(s*0.99,-0.21,-0.06)], 0.014)
    sphere("Tragus", (s*0.84,-0.19,-0.08), (0.055,0.045,0.075), 40, 28)

# ---------------- EYES / LIDS / BROWS ----------------
for s in (-1, 1):
    cx = s * 0.30
    # Eye globe and subtle iris/pupil relief (same clay material for sculpt study).
    sphere("Eyeball", (cx,-0.685,0.315), (0.205,0.105,0.125), 64, 48)
    sphere("Iris relief", (cx,-0.782,0.315), (0.066,0.022,0.067), 48, 32)
    sphere("Pupil relief", (cx,-0.801,0.315), (0.027,0.012,0.033), 40, 28)
    # Upper and lower eyelid contours.
    tube("Upper eyelid", [(cx-0.205,-0.72,0.31),(cx-0.12,-0.785,0.385),(cx,-0.795,0.405),(cx+0.12,-0.785,0.385),(cx+0.205,-0.72,0.31)], 0.022)
    tube("Lower eyelid", [(cx-0.20,-0.72,0.30),(cx-0.11,-0.78,0.245),(cx,-0.79,0.235),(cx+0.12,-0.78,0.25),(cx+0.20,-0.72,0.30)], 0.016)
    tube("Upper lid crease", [(cx-0.18,-0.69,0.43),(cx-0.08,-0.73,0.47),(cx+0.06,-0.73,0.47),(cx+0.18,-0.68,0.43)], 0.012)
    # Eyebrow: mature, slightly heavy brow.
    tube("Eyebrow ridge detail", [(cx-0.22,-0.72,0.55),(cx-0.11,-0.76,0.60),(cx+0.02,-0.77,0.61),(cx+0.17,-0.72,0.57)], 0.026)
    for i in range(9):
        x = cx - 0.18 + i*0.043
        z = 0.575 + 0.035*math.sin((i/8)*math.pi)
        tube("Brow hair %02d"%i, [(x,-0.785,z),(x+0.025,-0.79,z+0.025)], 0.0035)

# ---------------- NOSE / NOSTRILS / PHILTRUM ----------------
for s in (-1,1):
    sphere("Nostril shadow form", (s*0.105,-0.895,-0.315), (0.047,0.025,0.027), 40, 24)
tube("Philtrum left", [(-0.045,-0.80,-0.34),(-0.04,-0.81,-0.40),(-0.075,-0.80,-0.44)], 0.009)
tube("Philtrum right", [(0.045,-0.80,-0.34),(0.04,-0.81,-0.40),(0.075,-0.80,-0.44)], 0.009)

# ---------------- MOUTH / LIPS ----------------
sphere("Upper lip", (0,-0.755,-0.49), (0.245,0.095,0.075), 64, 40)
sphere("Lower lip", (0,-0.755,-0.575), (0.235,0.092,0.075), 64, 40)
tube("Mouth line", [(-0.235,-0.842,-0.525),(-0.12,-0.851,-0.535),(0,-0.855,-0.54),(0.12,-0.851,-0.535),(0.235,-0.842,-0.525)], 0.009)
tube("Cupid bow", [(-0.12,-0.83,-0.475),(-0.055,-0.845,-0.455),(0,-0.847,-0.47),(0.055,-0.845,-0.455),(0.12,-0.83,-0.475)], 0.010)

# ---------------- WRINKLES / AGE DETAILS ----------------
# Fine curves are separate clay strokes so they can be edited or hidden.
# Forehead lines
for j, z in enumerate((0.77,0.84,0.91)):
    tube("Forehead wrinkle %d"%j, [(-0.48,-0.64,z-0.025),(-0.25,-0.735,z),(0,-0.755,z+0.008),(0.25,-0.735,z),(0.48,-0.64,z-0.025)], 0.0065)
# Glabellar vertical creases
for s in (-1,1):
    tube("Frown line", [(s*0.045,-0.77,0.47),(s*0.055,-0.78,0.55),(s*0.075,-0.75,0.64)], 0.007)
    # Crow's feet and under-eye folds
    tube("Crow foot upper", [(s*0.20,-0.72,0.32),(s*0.30,-0.70,0.35),(s*0.40,-0.66,0.39)], 0.007)
    tube("Crow foot lower", [(s*0.20,-0.72,0.29),(s*0.30,-0.70,0.25),(s*0.39,-0.66,0.22)], 0.006)
    tube("Under eye fold 1", [(s*0.12,-0.75,0.17),(s*0.25,-0.72,0.13),(s*0.39,-0.66,0.12)], 0.008)
    tube("Under eye fold 2", [(s*0.16,-0.73,0.10),(s*0.29,-0.70,0.06),(s*0.40,-0.64,0.07)], 0.006)
    # Nasolabial folds
    tube("Nasolabial fold", [(s*0.18,-0.78,-0.31),(s*0.30,-0.72,-0.40),(s*0.38,-0.67,-0.55),(s*0.34,-0.65,-0.65)], 0.010)
    # Cheek and lower-face fine creases
    tube("Cheek crease", [(s*0.40,-0.66,-0.19),(s*0.53,-0.60,-0.27),(s*0.57,-0.56,-0.36)], 0.006)
    tube("Jaw crease", [(s*0.48,-0.58,-0.61),(s*0.40,-0.59,-0.70),(s*0.25,-0.62,-0.76)], 0.006)

# ---------------- HAIR CAP ----------------
# A true upper scalp cap (not a full sphere), leaving forehead and eyes visible.
def make_hair_cap():
    verts, faces = [], []
    n_lat, n_lon = 28, 96
    theta_max = 1.82
    for i in range(n_lat + 1):
        theta = theta_max * i / n_lat
        for j in range(n_lon):
            phi = 2.0 * math.pi * j / n_lon
            x = 0.88 * math.sin(theta) * math.cos(phi)
            y = 0.055 + 0.77 * math.sin(theta) * math.sin(phi)
            z = 1.16 + 0.56 * math.cos(theta)
            verts.append((x, y, z))
    for i in range(n_lat):
        for j in range(n_lon):
            a = i*n_lon + j
            b = i*n_lon + (j+1) % n_lon
            c = (i+1)*n_lon + (j+1) % n_lon
            d = (i+1)*n_lon + j
            faces.append((a,b,c,d))
    mesh = bpy.data.meshes.new("Short hair cap mesh")
    mesh.from_pydata(verts, [], faces); mesh.materials.append(clay); mesh.update()
    ob = bpy.data.objects.new("Short hair cap", mesh); bpy.context.collection.objects.link(ob)
    for poly in mesh.polygons: poly.use_smooth = True
    solid = ob.modifiers.new("Hair cap thickness", 'SOLIDIFY'); solid.thickness = 0.035
    return ob

hair = make_hair_cap()
# Hairline follows forehead contour.
tube("Hairline", [(-0.73,-0.42,0.93),(-0.52,-0.58,1.00),(-0.27,-0.67,1.04),(0,-0.69,1.06),(0.27,-0.67,1.04),(0.52,-0.58,1.00),(0.73,-0.42,0.93)], 0.018)
# Swept hair grooves from front to crown; subtle relief strands.
for i in range(23):
    x0 = -0.62 + i*0.056
    z0 = 1.13 + 0.09*(1-abs(x0)/0.7)
    pts = [(x0,-0.56,z0),(x0*0.82,-0.42,1.38),(x0*0.55,-0.18,1.60),(x0*0.30,0.02,1.66)]
    tube("Hair strand %02d"%i, pts, 0.0045 if i%3 else 0.006)
# Side swept grooves
for s in (-1,1):
    for i in range(8):
        z = 0.98 + i*0.055
        tube("Temple hair groove", [(s*0.72,-0.43,z),(s*0.80,-0.25,z+0.08),(s*0.78,0.00,z+0.16)], 0.004)

# ---------------- CLAY MICRO DETAIL ----------------
# Fine nasolabial/forehead texture strokes add a hand-sculpted clay finish.
for s in (-1,1):
    for i in range(6):
        x = s*(0.36 + i*0.025)
        tube("Fine cheek wrinkle", [(x,-0.67,0.00-i*0.035),(x+s*0.035,-0.65,-0.045-i*0.035)], 0.0035)

# ---------------- ORGANIZE COLLECTIONS ----------------
def move_to_collection(obj, coll):
    for c in list(obj.users_collection): c.objects.unlink(obj)
    coll.objects.link(obj)
sculpt_coll = bpy.data.collections.new("SCULPT DETAILS | editable clay forms")
bpy.context.scene.collection.children.link(sculpt_coll)
for obj in list(bpy.context.scene.objects):
    if obj.type in {'MESH','CURVE'}: move_to_collection(obj, sculpt_coll)

# ---------------- CAMERA / LIGHTS / GROUND ----------------
def aim(obj, target):
    obj.rotation_euler = (Vector(target)-obj.location).to_track_quat('-Z','Y').to_euler()

bpy.ops.object.camera_add(location=(0,-6.8,0.48))
cam = bpy.context.object; cam.name = "Portrait Camera | front 3-4 view"
cam.data.type = 'ORTHO'; cam.data.ortho_scale = 4.25; aim(cam,(0,-0.02,0.43))
bpy.context.scene.camera = cam

bpy.ops.object.light_add(type='AREA', location=(-3.5,-4.0,4.0))
key = bpy.context.object; key.name = "Large softbox"; key.data.energy = 520; key.data.shape='DISK'; key.data.size=4.0; aim(key,(0,0,0.3))
bpy.ops.object.light_add(type='AREA', location=(3.0,-2.0,1.4))
fill = bpy.context.object; fill.name = "Soft fill"; fill.data.energy = 230; fill.data.size=3.0; aim(fill,(0,0,0.2))
bpy.ops.object.light_add(type='AREA', location=(0,2.5,3.0))
rim = bpy.context.object; rim.name = "Hair rim light"; rim.data.energy = 380; rim.data.size=2.5; aim(rim,(0,0,0.6))

# Neutral dark studio world/background
world = bpy.context.scene.world
if world:
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs[0].default_value = (0.035,0.035,0.035,1)
    world.node_tree.nodes['Background'].inputs[1].default_value = 0.45

# Render settings
scene = bpy.context.scene
_engines = [e.identifier for e in scene.render.bl_rna.properties['engine'].enum_items]
scene.render.engine = 'BLENDER_EEVEE_NEXT' if 'BLENDER_EEVEE_NEXT' in _engines else 'BLENDER_EEVEE'
scene.render.resolution_x = 1100; scene.render.resolution_y = 1100; scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'PNG'
scene.render.film_transparent = False
scene.view_settings.view_transform = 'AgX'

# Select the main sculpt mesh on completion.
bpy.ops.object.select_all(action='DESELECT')
head = bpy.data.objects.get("HEAD | primary sculptable volume")
if head:
    head.select_set(True); bpy.context.view_layer.objects.active = head

# Set front view in the 3D viewport where possible.
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type == 'VIEW_3D':
            area.spaces.active.region_3d.view_distance = 4.8
            area.spaces.active.region_3d.view_location = (0,0,0.4)
            area.spaces.active.region_3d.view_rotation = cam.rotation_euler.to_quaternion()

print("\nREALISTIC HIGH-DETAIL CLAY HEAD CREATED. Main object: HEAD | primary sculptable volume\n")
