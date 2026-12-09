# Blender Python script: realistic medium-detail head based on supplied portrait
# Tested design target: Blender 3.x / 4.x
# Usage: Blender > Scripting > Open > Run Script
# Creates a front-facing grayscale male head study. Front = -Y, up = Z.
# This is a procedural sculptable base, not a photogrammetric reconstruction.

import bpy
import math
from mathutils import Vector

# -------------------- clean scene --------------------
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)
for datablocks in (bpy.data.meshes, bpy.data.curves, bpy.data.materials):
    pass

def mat(name, color, roughness=0.72, metallic=0.0):
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*color, 1)
    m.use_nodes = True
    bs = m.node_tree.nodes.get("Principled BSDF")
    bs.inputs["Base Color"].default_value = (*color, 1)
    bs.inputs["Roughness"].default_value = roughness
    bs.inputs["Metallic"].default_value = metallic
    return m

skin = mat("Skin | neutral grayscale clay", (0.43, 0.42, 0.40), 0.82)
skin_light = mat("Skin highlights", (0.52, 0.51, 0.49), 0.78)
hair_mat = mat("Hair | charcoal grey", (0.105, 0.105, 0.10), 0.9)
eye_white = mat("Eyes | warm ivory", (0.72, 0.71, 0.68), 0.38)
iris_mat = mat("Iris | dark grey", (0.16, 0.16, 0.15), 0.42)
pupil_mat = mat("Pupil", (0.025, 0.025, 0.024), 0.25)
shadow_mat = mat("Deep facial details", (0.075, 0.072, 0.068), 0.9)
lip_mat = mat("Lips | muted grey", (0.32, 0.30, 0.29), 0.82)

def smooth(obj):
    if obj.type == 'MESH':
        for p in obj.data.polygons:
            p.use_smooth = True
    return obj

def uv_sphere(name, loc, scale, material, segments=40, rings=24):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=segments, ring_count=rings, location=loc)
    o = bpy.context.object
    o.name = name
    o.scale = scale
    if material: o.data.materials.append(material)
    smooth(o)
    return o

def curve_obj(name, points, bevel, material, cyclic=False, resolution=12):
    c = bpy.data.curves.new(name, 'CURVE')
    c.dimensions = '3D'
    c.resolution_u = resolution
    c.bevel_depth = bevel
    c.bevel_resolution = 4
    spl = c.splines.new('BEZIER')
    spl.bezier_points.add(len(points)-1)
    for bp, co in zip(spl.bezier_points, points):
        bp.co = co
        bp.handle_left_type = 'AUTO'
        bp.handle_right_type = 'AUTO'
    spl.use_cyclic_u = cyclic
    o = bpy.data.objects.new(name, c)
    bpy.context.collection.objects.link(o)
    o.data.materials.append(material)
    return o

# -------------------- head volume --------------------
rings = [
    (0.05, 0.10, 0.16, 0.13),
    (0.14, 0.36, 0.38, 0.20),
    (0.30, 0.53, 0.49, 0.18),
    (0.52, 0.64, 0.54, 0.13),
    (0.78, 0.70, 0.58, 0.10),
    (1.05, 0.73, 0.60, 0.08),
    (1.34, 0.74, 0.61, 0.08),
    (1.62, 0.75, 0.62, 0.10),
    (1.90, 0.73, 0.61, 0.12),
    (2.16, 0.67, 0.57, 0.13),
    (2.37, 0.52, 0.47, 0.13),
    (2.52, 0.25, 0.27, 0.13),
    (2.56, 0.015, 0.02, 0.13),
]
N = 96
verts, faces = [], []
for z, rx, ry, cy in rings:
    for j in range(N):
        a = 2*math.pi*j/N
        x = rx * math.cos(a)
        y = cy + ry * math.sin(a)
        if y < cy:
            y = cy + (y-cy)*0.88
        verts.append((x, y, z))
for i in range(len(rings)-1):
    for j in range(N):
        a = i*N+j
        b = i*N+(j+1)%N
        faces.append((a, b, b+N, a+N))
faces.append(tuple(range(N-1, -1, -1)))
faces.append(tuple((len(rings)-1)*N+j for j in range(N)))
mesh = bpy.data.meshes.new("Head sculpt base mesh")
mesh.from_pydata(verts, [], faces)
mesh.materials.append(skin)
head = bpy.data.objects.new("HEAD | primary sculptable volume", mesh)
bpy.context.collection.objects.link(head)
smooth(head)
sub = head.modifiers.new("Surface refinement", 'SUBSURF')
sub.levels = 2
sub.render_levels = 2

neck = uv_sphere("Neck base", (0, 0.17, -0.13), (0.38, 0.36, 0.42), skin)
neck.scale.z = 0.78

# -------------------- ears --------------------
for s, side in [(-1, "L"), (1, "R")]:
    uv_sphere("Ear " + side, (s*0.735, 0.015, 1.28), (0.205, 0.17, 0.34), skin)
    uv_sphere("Ear lobe " + side, (s*0.75, -0.015, 1.04), (0.13, 0.14, 0.15), skin_light)
    uv_sphere("Ear concha " + side, (s*0.79, -0.137, 1.31), (0.075, 0.025, 0.15), shadow_mat, 28, 16)
    curve_obj("Ear inner fold " + side,
              [(s*0.79,-0.165,1.17),(s*0.84,-0.17,1.29),(s*0.80,-0.16,1.42)],
              0.022, skin_light)

# -------------------- eyes and eyelids --------------------
for s, side in [(-1, "L"), (1, "R")]:
    x = s*0.315
    uv_sphere("Eye socket " + side, (x, -0.475, 1.48), (0.245, 0.105, 0.145), shadow_mat)
    uv_sphere("Eyeball " + side, (x, -0.535, 1.48), (0.178, 0.092, 0.086), eye_white)
    uv_sphere("Iris " + side, (x, -0.617, 1.48), (0.055, 0.018, 0.058), iris_mat, 32, 20)
    uv_sphere("Pupil " + side, (x, -0.632, 1.48), (0.024, 0.010, 0.030), pupil_mat, 24, 16)
    uv_sphere("Eye glint " + side, (x-0.012, -0.644, 1.505), (0.010, 0.006, 0.010), eye_white, 16, 12)
    curve_obj("Upper eyelid " + side,
        [(x-0.19,-0.575,1.48),(x-0.10,-0.615,1.545),(x,-0.625,1.56),
         (x+0.10,-0.615,1.545),(x+0.19,-0.575,1.48)], 0.025, skin_light)
    curve_obj("Lower eyelid " + side,
        [(x-0.18,-0.57,1.475),(x-0.09,-0.607,1.425),(x,-0.615,1.415),
         (x+0.10,-0.607,1.425),(x+0.18,-0.57,1.475)], 0.018, skin)
    curve_obj("Eyebrow " + side,
        [(x-0.205,-0.535,1.635),(x-0.10,-0.59,1.685),(x+0.02,-0.60,1.69),
         (x+0.15,-0.555,1.655),(x+0.205,-0.52,1.63)], 0.045, hair_mat)

# -------------------- nose --------------------
uv_sphere("Nose bridge", (0, -0.555, 1.20), (0.115, 0.17, 0.34), skin_light)
uv_sphere("Nose tip", (0, -0.705, 0.99), (0.145, 0.15, 0.115), skin)
for s, side in [(-1, "L"), (1, "R")]:
    uv_sphere("Nasal ala " + side, (s*0.125, -0.66, 0.96), (0.095, 0.105, 0.075), skin)
    uv_sphere("Nostril " + side, (s*0.092, -0.748, 0.925), (0.040, 0.018, 0.022), shadow_mat, 24, 12)
uv_sphere("Columella", (0, -0.72, 0.91), (0.045, 0.055, 0.065), skin_light, 24, 16)

# -------------------- mouth and philtrum --------------------
uv_sphere("Upper lip", (0, -0.565, 0.655), (0.205, 0.075, 0.050), lip_mat)
uv_sphere("Lower lip", (0, -0.568, 0.595), (0.19, 0.078, 0.052), skin_light)
curve_obj("Mouth seam",
          [(-0.205,-0.632,0.635),(-0.10,-0.646,0.631),(0,-0.649,0.625),
           (0.10,-0.646,0.631),(0.205,-0.632,0.635)], 0.010, shadow_mat)
for s, side in [(-1, "L"), (1, "R")]:
    curve_obj("Philtrum ridge " + side,
        [(s*0.035,-0.57,0.86),(s*0.045,-0.59,0.79),(s*0.075,-0.585,0.72)],
        0.012, skin_light)
for s, side in [(-1, "L"), (1, "R")]:
    curve_obj("Nasolabial fold " + side,
        [(s*0.18,-0.52,0.92),(s*0.25,-0.535,0.81),(s*0.27,-0.51,0.70)],
        0.012, skin_light)

# -------------------- forehead / hair cap --------------------
hair = uv_sphere("Hair cap | short close-cropped", (0, 0.12, 2.03), (0.735, 0.595, 0.57), hair_mat, 64, 40)
for s, side in [(-1, "L"), (1, "R")]:
    uv_sphere("Sideburn " + side, (s*0.665, -0.005, 1.72), (0.085, 0.16, 0.27), hair_mat)
    curve_obj("Hair sweep " + side,
        [(s*0.08,-0.40,2.42),(s*0.24,-0.39,2.48),(s*0.43,-0.30,2.43),
         (s*0.56,-0.19,2.32)], 0.018, skin_light)
for i in range(7):
    x = -0.48 + i*0.16
    curve_obj("Hair texture %02d" % i,
        [(x, -0.25, 2.37),(x*0.92, -0.05, 2.52),(x*0.78, 0.18, 2.48)],
        0.009, skin_light)

# -------------------- presentation --------------------
bpy.ops.object.camera_add(location=(0, -6.8, 1.25))
cam = bpy.context.object
cam.name = "Camera | portrait front"
cam.data.type = 'ORTHO'
cam.data.ortho_scale = 3.15
cam.rotation_euler = (math.radians(90), 0, 0)
bpy.context.scene.camera = cam

def area_light(name, loc, energy, size):
    bpy.ops.object.light_add(type='AREA', location=loc)
    l = bpy.context.object
    l.name = name
    l.data.energy = energy
    l.data.shape = 'DISK'
    l.data.size = size
    direction = Vector((0, 0, 1.15)) - l.location
    l.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    return l

area_light("Key softbox", (-3.5, -4.0, 4.2), 480, 4.0)
area_light("Fill softbox", (3.0, -3.0, 2.0), 260, 3.0)
area_light("Rim light", (0.0, 2.0, 3.4), 520, 2.5)

scene = bpy.context.scene
scene.render.engine = 'BLENDER_EEVEE_NEXT' if hasattr(bpy.types, "EEVEE_NEXT") else 'BLENDER_EEVEE'
scene.render.resolution_x = 900
scene.render.resolution_y = 1100
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'PNG'
scene.render.film_transparent = False
scene.world.color = (0.12, 0.12, 0.12)
scene.view_settings.view_transform = 'Standard'
scene.view_settings.look = 'Medium High Contrast'
scene.view_settings.exposure = 0
scene.view_settings.gamma = 1

world = scene.world
world.use_nodes = True
world.node_tree.nodes["Background"].inputs[0].default_value = (0.055, 0.055, 0.055, 1)
world.node_tree.nodes["Background"].inputs[1].default_value = 0.7

bpy.ops.object.select_all(action='DESELECT')
head.select_set(True)
bpy.context.view_layer.objects.active = head

for area in bpy.context.screen.areas:
    if area.type == 'VIEW_3D':
        area.spaces.active.region_3d.view_distance = 4.2
        area.spaces.active.region_3d.view_location = (0, 0, 1.25)
        area.spaces.active.region_3d.view_perspective = 'ORTHO'

print("Head study created. Select HEAD | primary sculptable volume and refine in Sculpt Mode.")
