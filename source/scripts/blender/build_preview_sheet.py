"""Render a labeled contact sheet of all final S/M GLBs (temporary preview only)."""
from __future__ import annotations

import math
from pathlib import Path
import sys

import bpy
from mathutils import Vector

ROOT=Path(__file__).resolve().parents[2]
OUT=Path(sys.argv[sys.argv.index("--out")+1]) if "--out" in sys.argv else ROOT/"tmp/assets_overview.png"
NAMES=["aegis","wasp","wraith","razor","pod","sower","lancer","helix","bulwark","manta","crab","drone","turret","shield_node","asteroid_01","asteroid_02","asteroid_03"]

bpy.ops.wm.read_factory_settings(use_empty=True)
scene=bpy.context.scene
for i,name in enumerate(NAMES):
    before=set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(ROOT/"public/assets/models"/(name+".glb")))
    imported=set(bpy.data.objects)-before
    col=i%5;row=i//5
    cx=col*5.0;cy=(3-row)*5.4
    for ob in imported:
        if ob.parent is None:
            ob.location.x+=cx
            ob.location.y+=cy
    bpy.ops.object.text_add(location=(cx-1.65,cy-2.05,.02))
    text=bpy.context.object
    text.name="label_"+name
    text.data.body=name
    text.data.size=.42
    text.data.extrude=0
    mat=bpy.data.materials.get("Label")
    if mat is None:
        mat=bpy.data.materials.new("Label");mat.diffuse_color=(.75,.85,1,1)
    text.data.materials.append(mat)

world=bpy.data.worlds.new("OverviewWorld")
scene.world=world
world.color=(.035,.035,.035)
bpy.ops.object.light_add(type='AREA',location=(8,3,18))
key=bpy.context.object;key.name="Key";key.data.energy=2600;key.data.shape='DISK';key.data.size=16
bpy.ops.object.light_add(type='AREA',location=(-4,8,10))
fill=bpy.context.object;fill.name="Fill";fill.data.energy=1700;fill.data.color=(.35,.65,1);fill.data.size=12
bpy.ops.object.camera_add(location=(10,-12,35))
cam=bpy.context.object
target=Vector((10,8.1,0))
cam.rotation_euler=(target-cam.location).to_track_quat('-Z','Y').to_euler()
cam.data.type='ORTHO';cam.data.ortho_scale=29.0
scene.camera=cam
scene.render.engine='BLENDER_WORKBENCH'
scene.display.shading.light='STUDIO'
scene.display.shading.studiolight_rotate_z=.45
scene.display.shading.color_type='MATERIAL'
scene.display.shading.show_shadows=True
scene.display.shading.show_cavity=True
scene.display.shading.cavity_type='BOTH'
scene.display.shading.background_type='WORLD'
scene.render.resolution_x=1600
scene.render.resolution_y=1400
scene.render.resolution_percentage=100
scene.render.image_settings.file_format='PNG'
scene.render.filepath=str(OUT)
OUT.parent.mkdir(parents=True,exist_ok=True)
bpy.ops.render.render(write_still=True)
print("OVERVIEW:"+str(OUT))
