import bpy, math
D="/tmp/claude-0/s/514517691525/scratchpad/"
bpy.ops.wm.read_factory_settings(use_empty=True)
img=bpy.data.images.load(D+"face_height.png")
W,H=img.size; ar=H/W
# แผ่นนูนต่ำ แบ่งละเอียด
bpy.ops.mesh.primitive_plane_add(size=1); p=bpy.context.object
p.scale=(1,ar,1); bpy.ops.object.transform_apply(scale=True)
bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.subdivide(number_cuts=250); bpy.ops.object.mode_set(mode='OBJECT')
bpy.ops.object.shade_smooth()
tex=bpy.data.textures.new("h",'IMAGE'); tex.image=img; tex.extension='EXTEND'
m=p.modifiers.new("disp",'DISPLACE'); m.texture=tex; m.texture_coords='UV'; m.strength=0.09; m.mid_level=0.5
mat=bpy.data.materials.new("stucco"); mat.use_nodes=True
b=mat.node_tree.nodes["Principled BSDF"]; b.inputs["Base Color"].default_value=(0.88,0.85,0.79,1); b.inputs["Roughness"].default_value=0.85
p.data.materials.append(mat)
p.rotation_euler=(math.radians(90),0,0)
bpy.ops.object.light_add(type='AREA',location=(-1.2,-1.2,1.1)); l=bpy.context.object; l.data.energy=40; l.data.size=0.4
l.rotation_euler=(math.radians(60),0,math.radians(-30))
bpy.ops.object.light_add(type='AREA',location=(1,-1.5,0.2)); l=bpy.context.object; l.data.energy=8; l.data.size=1.5
l.rotation_euler=(math.radians(80),0,math.radians(35))
bpy.ops.object.camera_add(location=(0.25,-2.4,0.05),rotation=(math.radians(88),0,math.radians(6)))
sc=bpy.context.scene; sc.camera=bpy.context.object; sc.camera.data.lens=62
sc.render.engine='CYCLES'; sc.cycles.samples=64; sc.render.resolution_x=1080; sc.render.resolution_y=1300
sc.world=bpy.data.worlds.new("w"); sc.world.use_nodes=True; sc.world.node_tree.nodes["Background"].inputs[0].default_value=(0.12,0.11,0.1,1)
sc.render.filepath=D+"face.png"; bpy.ops.render.render(write_still=True)
bpy.ops.wm.save_as_mainfile(filepath=D+"face.blend")
