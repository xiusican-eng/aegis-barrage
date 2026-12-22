"""Deterministic low-poly S/M ships and asteroids for Aegis Barrage.
Run through blender_helper.py build; the --out filename selects the asset.
Blender +Y is nose, Z is up; exported Three.js nose is -Z.
"""
from __future__ import annotations

import math
import sys
from pathlib import Path

import bpy
import bmesh
from mathutils import Vector
import bpy_kit as kit

ROOT = Path(__file__).resolve().parents[2]
OUT = Path(kit.parse_out_arg("public/assets/models/wasp.glb"))
NAME = OUT.stem.lower()


def rgba(c):
    return (*c[:3], c[3] if len(c) > 3 else 1.0)


def material(name, color, metal=0.7, rough=0.36, glow=None, strength=0.0):
    return kit.make_pbr_material(name, rgba(color), metallic=metal, roughness=rough,
                                 emission_color=rgba(glow) if glow else None,
                                 emission_strength=strength, coat_weight=0.18 if metal > 0.5 else 0.0)


kit.reset_scene()

STEEL = material("Armor_Steel", (0.32, 0.39, 0.48, 1))
LIGHT = material("Armor_Ceramic", (0.67, 0.75, 0.82, 1), 0.55, 0.3)
DARK = material("Gunmetal", (0.055, 0.072, 0.095, 1), 0.88, 0.28)
RED = material("Enemy_Crimson", (0.37, 0.055, 0.075, 1), 0.72, 0.36)
RUST = material("Enemy_Rust", (0.46, 0.16, 0.055, 1), 0.68, 0.42)
PURPLE = material("Enemy_Violet", (0.23, 0.07, 0.34, 1), 0.68, 0.34)
CYAN = material("Friendly_Ion", (0.025, 0.52, 0.78, 1), 0.15, 0.2, (0.04, 0.75, 1, 1), 2.8)
ORANGE = material("Enemy_Reactor", (0.8, 0.16, 0.025, 1), 0.1, 0.24, (1, 0.19, 0.025, 1), 2.6)
MAGENTA = material("Enemy_Phase", (0.52, 0.025, 0.32, 1), 0.15, 0.25, (0.95, 0.035, 0.52, 1), 2.5)
GLASS = material("Canopy", (0.025, 0.12, 0.20, 1), 0.72, 0.16, (0.02, 0.25, 0.4, 1), 0.6)
ROCK = material("Asteroid_Basalt", (0.12, 0.135, 0.15, 1), 0.15, 0.88)
ROCK2 = material("Asteroid_Ferric", (0.22, 0.16, 0.12, 1), 0.25, 0.8)
EMBER = material("Asteroid_Ember", (0.38, 0.09, 0.015, 1), 0.05, 0.7, (1, 0.13, 0.01, 1), 1.3)


def mesh_object(name, verts, faces, mat):
    mesh = bpy.data.meshes.new(name + "_mesh")
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(mesh)
    bm.free()
    ob = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(ob)
    kit.assign_material(ob, mat)
    return ob


def hull(name, sections, mat):
    # sections: y, half width, half height; octagonal faceted cross-section.
    verts = []
    for y, w, h in sections:
        ring = [(-0.68*w, h), (0.68*w, h), (w, 0.42*h), (w, -0.42*h),
                (0.68*w, -h), (-0.68*w, -h), (-w, -0.42*h), (-w, 0.42*h)]
        verts.extend((x, y, z) for x, z in ring)
    faces = [tuple(reversed(range(8)))]
    for j in range(len(sections)-1):
        a, b = j*8, (j+1)*8
        for i in range(8):
            k = (i+1) % 8
            faces.append((a+i, a+k, b+k, b+i))
    faces.append(tuple((len(sections)-1)*8+i for i in range(8)))
    return mesh_object(name, verts, faces, mat)


def plate(name, points, z, thick, mat, bevel=0.0):
    n = len(points)
    verts = [(x, y, z-thick/2) for x, y in points] + [(x, y, z+thick/2) for x, y in points]
    faces = [tuple(reversed(range(n))), tuple(n+i for i in range(n))]
    faces += [(i, (i+1)%n, (i+1)%n+n, i+n) for i in range(n)]
    ob = mesh_object(name, verts, faces, mat)
    if bevel:
        kit.add_bevel(ob, bevel, 1)
    return ob


def mirrored_plate(name, points, z, thick, mat, bevel=0.0):
    return [plate(name+"_R", points, z, thick, mat, bevel),
            plate(name+"_L", [(-x, y) for x, y in reversed(points)], z, thick, mat, bevel)]


def cylinder(name, loc, radius, depth, mat, vertices=10, axis="Y"):
    rot = (math.pi/2, 0, 0) if axis == "Y" else ((0, math.pi/2, 0) if axis == "X" else (0, 0, 0))
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius, depth=depth, end_fill_type='NGON', location=loc, rotation=rot)
    ob = bpy.context.object
    ob.name = name
    kit.assign_material(ob, mat)
    kit.finalize_object(ob, apply_location=False)
    return ob


def sphere(name, loc, scale, mat, seg=12, rings=6):
    # Direct ellipsoid topology avoids operator context/selection side effects in large batches.
    # Triangle count matches Blender UV sphere: 2*seg*(rings-1).
    verts=[(loc[0],loc[1],loc[2]+scale[2])]
    for r in range(1,rings):
        phi=math.pi*r/rings
        for i in range(seg):
            theta=math.tau*i/seg
            verts.append((loc[0]+scale[0]*math.sin(phi)*math.cos(theta),
                          loc[1]+scale[1]*math.sin(phi)*math.sin(theta),
                          loc[2]+scale[2]*math.cos(phi)))
    bottom=len(verts)
    verts.append((loc[0],loc[1],loc[2]-scale[2]))
    faces=[]
    for i in range(seg):faces.append((0,1+i,1+(i+1)%seg))
    for r in range(rings-2):
        a=1+r*seg;b=a+seg
        for i in range(seg):
            j=(i+1)%seg
            faces.append((a+i,b+i,b+j,a+j))
    last=1+(rings-2)*seg
    for i in range(seg):faces.append((last+i,bottom,last+(i+1)%seg))
    return mesh_object(name,verts,faces,mat)


def torus(name, loc, major, minor, mat, seg=12, sides=4, axis="Y"):
    rot = (math.pi/2, 0, 0) if axis == "Y" else (0, 0, 0)
    bpy.ops.mesh.primitive_torus_add(major_segments=seg, minor_segments=sides, location=loc,
                                   major_radius=major, minor_radius=minor, rotation=rot)
    ob = bpy.context.object
    ob.name = name
    kit.assign_material(ob, mat)
    kit.finalize_object(ob, apply_location=False)
    return ob


def finish_static(parts, length, muzzles=(), tail_z=0.0):
    ob = kit.join_parts(parts, NAME + "_hull", shading="flat", apply_modifiers=True)
    bpy.context.view_layer.update()
    # Joined root was authored at origin; bake exact length and bounding-center origin into vertices.
    pts = [ob.matrix_world @ v.co for v in ob.data.vertices]
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    center = (lo + hi) * 0.5
    scale = length / (hi.y - lo.y)
    inv = ob.matrix_world.inverted()
    for v in ob.data.vertices:
        p = ob.matrix_world @ v.co
        v.co = inv @ ((p-center)*scale)
    ob.matrix_world.identity()
    ob.data.update()
    kit.add_anchor("anchor_nose", (0, length/2, 0))
    kit.add_anchor("anchor_tail", (0, -length/2, tail_z*scale))
    for i, p in enumerate(muzzles):
        q = (Vector(p)-center)*scale
        suffix = "L" if q.x < -0.001 else ("R" if q.x > 0.001 else str(i+1))
        kit.add_anchor("anchor_muzzle_"+suffix, q)
    kit.export_game_glb(str(OUT))


def basic_ship(name, length, width, armor, accent, style="delta", detail=1.0):
    L = length
    parts = []
    # Every style has a different outer planform rather than a recolored common box.
    if style == "delta":
        secs = [(L*.50,.03*L,.025*L),(L*.26,.15*L,.09*L),(-L*.18,.21*L,.12*L),(-L*.50,.12*L,.065*L)]
        wing = [(L*.04,L*.22),(L*.40,L*.02),(L*.30,-L*.28),(L*.11,-L*.43),(L*.06,-L*.12)]
    elif style == "razor":
        secs = [(L*.50,.018*L,.018*L),(L*.12,.105*L,.065*L),(-L*.30,.16*L,.09*L),(-L*.50,.09*L,.05*L)]
        wing = [(L*.03,L*.15),(L*.30,L*.28),(L*.43,L*.05),(L*.17,-L*.25),(L*.07,-L*.18)]
    elif style == "wraith":
        secs = [(L*.50,.025*L,.03*L),(L*.16,.10*L,.07*L),(-L*.36,.14*L,.075*L),(-L*.50,.055*L,.035*L)]
        wing = [(L*.04,L*.30),(L*.28,L*.38),(L*.49,L*.12),(L*.43,-L*.10),(L*.25,L*.02),(L*.10,-L*.26)]
    elif style == "manta":
        secs = [(L*.50,.06*L,.04*L),(L*.18,.15*L,.095*L),(-L*.30,.19*L,.10*L),(-L*.50,.07*L,.04*L)]
        wing = [(L*.035,L*.30),(L*.25,L*.25),(L*.49,-L*.04),(L*.40,-L*.30),(L*.20,-L*.15),(L*.08,-L*.38)]
    elif style == "lancer":
        secs = [(L*.50,.025*L,.025*L),(L*.02,.105*L,.07*L),(-L*.28,.17*L,.11*L),(-L*.50,.10*L,.06*L)]
        wing = [(L*.06,-L*.02),(L*.34,-L*.12),(L*.39,-L*.35),(L*.15,-L*.43),(L*.07,-L*.23)]
    elif style == "crab":
        secs = [(L*.50,.08*L,.06*L),(L*.25,.24*L,.14*L),(-L*.24,.25*L,.15*L),(-L*.50,.14*L,.08*L)]
        wing = [(L*.20,L*.25),(L*.46,L*.18),(L*.50,-L*.06),(L*.32,-L*.14),(L*.18,-L*.06)]
    else:
        secs = [(L*.5,.04*L,.03*L),(L*.2,.16*L,.10*L),(-L*.25,.20*L,.11*L),(-L*.5,.10*L,.06*L)]
        wing = [(L*.05,L*.15),(L*.38,-L*.05),(L*.32,-L*.30),(L*.10,-L*.40),(L*.05,-L*.12)]
    parts.append(hull(name+"_keel", secs, armor))
    parts += mirrored_plate(name+"_mainwing", wing, 0, L*.035, armor, L*.008)
    # Layered upper armor and canopy are large readable forms, not micro-panels.
    parts.append(hull(name+"_dorsal", [(L*.23,.07*L,.075*L),(L*.02,.115*L,.14*L),(-L*.28,.09*L,.10*L)], DARK))
    parts.append(sphere(name+"_canopy", (0,L*.10,L*.105), (L*.065,L*.16,L*.055), GLASS if armor==LIGHT else accent, 12, 6))
    parts += mirrored_plate(name+"_tailplane", [(L*.045,-L*.27),(L*.23,-L*.34),(L*.20,-L*.48),(L*.055,-L*.43)], L*.025, L*.022, DARK)
    for s in (-1,1):
        x = s*L*.105
        parts.append(cylinder(name+"_engine", (x,-L*.405,0), L*.060, L*.20, DARK, 10))
        parts.append(torus(name+"_engine_glow", (x,-L*.50,0), L*.043, L*.012, accent, 12, 4))
        parts.append(cylinder(name+"_gun", (s*L*.21,L*.08,-L*.005), L*.025, L*.42, DARK, 8))
        parts.append(cylinder(name+"_muzzle_glow", (s*L*.21,L*.295,-L*.005), L*.018, L*.025, accent, 8))
        parts.append(plate(name+"_armor_chevron", [(s*L*.025,L*.28),(s*L*.13,L*.14),(s*L*.11,-L*.08),(s*L*.035,-L*.02)], L*.115, L*.018, LIGHT if armor!=LIGHT else STEEL))
        parts.append(plate(name+"_ion_slot", [(s*L*.09,-L*.19),(s*L*.15,-L*.22),(s*L*.14,-L*.34),(s*L*.10,-L*.31)], L*.095, L*.012, accent))
    # Tall paired tail fins strengthen side/three-quarter readability.
    parts += mirrored_plate(name+"_fin", [(L*.06,-L*.24),(L*.12,-L*.32),(L*.10,-L*.47),(L*.045,-L*.39)], L*.12, L*.018, armor)
    muzzles = [(-L*.21,L*.315,0),(L*.21,L*.315,0)]
    return parts, muzzles


def build_hero():
    p,m = basic_ship(NAME,3.0,2.25,LIGHT,CYAN,"delta")
    # Twin forward prongs and extra wing armor make the player silhouette unmistakable.
    for s in (-1,1):
        p.append(hull("Aegis_prong", [(1.48,.035,.035),(1.12,.065,.055),(.30,.055,.045)], LIGHT))
        ob=p[-1]
        for v in ob.data.vertices: v.co.x += s*.42
        p.append(plate("Aegis_wing_armor", [(s*.32,.52),(s*.91,.05),(s*.73,-.40),(s*.39,-.20)], .105,.055,STEEL,.018))
    finish_static(p,3.0,m)


def build_wasp():
    p=[]
    p.append(hull("Wasp_dart",[(.8,.025,.025),(.30,.18,.13),(-.42,.20,.11),(-.8,.09,.06)],RED))
    p += mirrored_plate("Wasp_sting_wing",[(.08,.42),(.62,-.05),(.48,-.52),(.13,-.28)],0,.055,RUST)
    p.append(sphere("Wasp_eye",(0,.28,.12),(.11,.18,.07),ORANGE,8,4))
    for s in (-1,1):
        p.append(cylinder("Wasp_thruster",(s*.13,-.57,0),.07,.34,DARK,8))
        p.append(torus("Wasp_thruster_glow",(s*.13,-.75,0),.05,.015,ORANGE,8,4))
    finish_static(p,1.6,[(0,.69,.02)])


def build_standard(name):
    specs={
        "wraith":(2.2,PURPLE,MAGENTA,"wraith"),
        "razor":(2.8,RED,ORANGE,"razor"),
        "lancer":(3.2,STEEL,ORANGE,"lancer"),
        "manta":(3.4,PURPLE,MAGENTA,"manta"),
        "crab":(3.0,RUST,ORANGE,"crab"),
    }
    L,a,g,style=specs[name]
    p,m=basic_ship(name,L,L*.82,a,g,style)
    if name=="lancer":
        p.append(cylinder("Lancer_rail",(0,1.05,.02),.075,1.05,DARK,10))
        p.append(cylinder("Lancer_charge",(0,1.58,.02),.045,.10,ORANGE,8))
        m=[(0,1.63,.02)]
    elif name=="crab":
        for s in (-1,1):
            for j in (-1,0,1):
                p.append(plate("Crab_leg",[(s*.48,j*.48+.26),(s*1.15,j*.48+.14),(s*1.30,j*.48-.18),(s*.60,j*.48-.26)],-.10,.13,RUST,.018))
            p.append(cylinder("Crab_heavy_gun",(s*.90,.48,.12),.14,.85,DARK,8))
            p.append(torus("Crab_heavy_muzzle",(s*.90,.92,.12),.10,.03,ORANGE,10,4))
        m=[(-.90,.98,.12),(.90,.98,.12)]
    elif name=="wraith":
        for s in (-1,1):
            p.append(hull("Wraith_blade",[(.80,.025,.03),(.20,.07,.06),(-.60,.035,.03)],PURPLE))
            ob=p[-1]
            for v in ob.data.vertices:v.co.x+=s*.67
    finish_static(p,L,m)


def build_pod():
    p=[hull("Pod_core",[(1.3,.18,.18),(.72,.68,.48),(-.55,.72,.50),(-1.3,.22,.20)],PURPLE)]
    p.append(sphere("Pod_eye",(0,.35,.43),(.32,.40,.20),MAGENTA,12,6))
    for i in range(8):
        a=i*math.tau/8
        x,y=math.cos(a)*.77,math.sin(a)*.77
        ob=plate("Pod_radial_armor",[(.40,-.16),(.98,-.12),(1.10,.10),(.43,.20)],.04,.14,PURPLE,.015)
        # local plate radially oriented around Z
        for v in ob.data.vertices:
            xx,yy=v.co.x,v.co.y
            v.co.x=xx*math.cos(a)-yy*math.sin(a)
            v.co.y=xx*math.sin(a)+yy*math.cos(a)
        p.append(ob)
        p.append(cylinder("Pod_ring_gun",(x*1.12,y*1.12,0),.075,.38,DARK,8,"X" if abs(x)>.7 else "Y"))
    p.append(torus("Pod_equator",(0,0,0),.82,.075,MAGENTA,16,4,"Z"))
    finish_static(p,2.6,[(0,1.20,.1)])


def build_sower():
    p,m=basic_ship(NAME,2.8,2.0,RUST,ORANGE,"delta")
    p.append(sphere("Sower_mine_belly",(0,-.40,-.28),(.55,.65,.34),DARK,12,6))
    for s in (-1,1):
        for j in range(3):
            p.append(cylinder("Sower_mine_tube",(s*.43,-.18-j*.30,-.20),.12,.24,RUST,8))
        p.append(torus("Sower_launcher",(s*.43,-1.13,-.2),.11,.025,ORANGE,8,4))
    finish_static(p,2.8,m)


def build_helix():
    p=[hull("Helix_spine",[(1.4,.04,.04),(.60,.20,.15),(-.85,.22,.14),(-1.4,.08,.06)],STEEL)]
    p.append(sphere("Helix_core",(0,.05,.20),(.24,.36,.18),MAGENTA,12,6))
    for s in (-1,1):
        p.append(hull("Helix_nacelle",[(1.10,.08,.08),(.45,.20,.18),(-.80,.20,.18),(-1.35,.10,.08)],PURPLE))
        ob=p[-1]
        for v in ob.data.vertices:v.co.x+=s*.66
        p.append(torus("Helix_rotor",(s*.66,.25,.02),.46,.065,STEEL,16,4,"Z"))
        for j in range(3):
            a=j*math.tau/3
            points=[(.10,-.05),(.48,-.02),(.58,.09),(.15,.10)]
            ob=plate("Helix_rotor_blade",points,.06,.06,MAGENTA)
            for v in ob.data.vertices:
                x,y=v.co.x,v.co.y
                v.co.x=s*.66+x*math.cos(a)-y*math.sin(a)
                v.co.y=.25+x*math.sin(a)+y*math.cos(a)
            p.append(ob)
        p.append(torus("Helix_engine",(s*.66,-1.34,0),.09,.025,ORANGE,10,4))
    finish_static(p,2.8,[(-.66,1.03,0),(.66,1.03,0)])


def build_bulwark():
    p=[hull("Bulwark_keel",[(1.5,.05,.05),(.75,.50,.30),(-.70,.58,.32),(-1.5,.25,.16)],STEEL)]
    p.append(plate("Bulwark_upper_shield",[(-.46,.72),(.46,.72),(.66,-.35),(.32,-1.12),(-.32,-1.12),(-.66,-.35)],.30,.16,LIGHT,.025))
    p.append(sphere("Bulwark_core",(0,.25,.46),(.27,.38,.18),ORANGE,12,6))
    m=[]
    for s in (-1,1):
        p.append(hull("Bulwark_shield_pylon",[(1.05,.10,.10),(.40,.27,.25),(-.92,.28,.24),(-1.34,.14,.12)],RED))
        ob=p[-1]
        for v in ob.data.vertices:v.co.x+=s*1.18
        p.append(torus("Bulwark_pylon_ring",(s*1.18,.10,.0),.31,.065,ORANGE,12,4,"Z"))
        p.append(cylinder("Bulwark_launcher",(s*1.18,.75,.12),.10,.70,DARK,8))
        p.append(plate("Bulwark_fin",[(s*.65,-.60),(s*1.50,-.76),(s*1.40,-1.30),(s*.62,-1.05)],0,.12,STEEL,.018))
        m.append((s*1.18,1.12,.12))
    finish_static(p,3.0,m)


def build_drone():
    p=[hull("Drone_body",[(.5,.02,.02),(.15,.12,.09),(-.35,.13,.08),(-.5,.05,.03)],LIGHT)]
    p+=mirrored_plate("Drone_wing",[(.04,.20),(.36,-.08),(.26,-.35),(.06,-.23)],0,.035,STEEL)
    p.append(sphere("Drone_eye",(0,.13,.09),(.07,.12,.05),CYAN,8,4))
    p.append(torus("Drone_engine",(0,-.48,0),.05,.015,CYAN,8,4))
    finish_static(p,1.0,[(0,.44,0)])


def build_turret():
    p=[cylinder("Turret_base",(0,0,-.18),.48,.28,STEEL,12,"Z"),
       hull("Turret_head",[(.55,.06,.06),(.20,.30,.24),(-.40,.28,.20),(-.60,.15,.12)],LIGHT),
       cylinder("Turret_barrel",(0,.45,.05),.075,.75,DARK,8),
       torus("Turret_muzzle",(0,.84,.05),.065,.018,CYAN,8,4)]
    for s in (-1,1):
        p.append(plate("Turret_cheek",[(s*.12,.20),(s*.35,.05),(s*.30,-.38),(s*.12,-.27)],.15,.08,STEEL,.012))
    finish_static(p,1.4,[(0,.88,.05)],tail_z=0)


def build_shield():
    p=[sphere("Shield_core",(0,0,0),(.30,.52,.30),CYAN,8,4),
       torus("Shield_equator",(0,0,0),.48,.055,STEEL,12,4,"Z")]
    for i in range(3):
        a=i*math.tau/3
        ob=plate("Shield_prong",[(.22,-.14),(.70,-.10),(.82,.08),(.28,.18)],0,.10,LIGHT,.012)
        for v in ob.data.vertices:
            x,y=v.co.x,v.co.y
            v.co.x=x*math.cos(a)-y*math.sin(a)
            v.co.y=x*math.sin(a)+y*math.cos(a)
        p.append(ob)
    finish_static(p,1.7,[(0,.75,0)])


def build_asteroid(index, length):
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=4,radius=1)
    ob=bpy.context.object
    ob.name=NAME+"_rock"
    for v in ob.data.vertices:
        x,y,z=v.co
        wave=1+0.16*math.sin(x*5.3+index)+0.10*math.cos(y*7.1-z*3.7+index*2)
        v.co=(x*wave*(.82+.08*index),y*wave*(1.12-.07*index),z*wave*(.78+.09*index))
    kit.assign_material(ob,ROCK)
    ob.data.materials.append(ROCK2)
    ob.data.materials.append(EMBER)
    kit.select_only(ob)
    dec=ob.modifiers.new("Asteroid_budget","DECIMATE")
    dec.ratio=.53
    bpy.ops.object.modifier_apply(modifier=dec.name)
    for poly in ob.data.polygons:
        c=poly.center
        poly.material_index=2 if (c.y>.50 and (poly.index+index*3)%11==0) else (1 if (poly.index+index)%5==0 else 0)
    finish_static([ob],length,[])


BUILDERS={
    "aegis":build_hero,"wasp":build_wasp,
    "wraith":lambda:build_standard("wraith"),"razor":lambda:build_standard("razor"),
    "lancer":lambda:build_standard("lancer"),"manta":lambda:build_standard("manta"),
    "crab":lambda:build_standard("crab"),"pod":build_pod,"sower":build_sower,
    "helix":build_helix,"bulwark":build_bulwark,"drone":build_drone,
    "turret":build_turret,"shield_node":build_shield,
    "asteroid_01":lambda:build_asteroid(1,2.2),"asteroid_02":lambda:build_asteroid(2,2.7),
    "asteroid_03":lambda:build_asteroid(3,3.2),
}


def main():
    if NAME not in BUILDERS:
        raise ValueError(f"Unknown asset {NAME}; choose {sorted(BUILDERS)}")
    BUILDERS[NAME]()


if __name__=="__main__":
    main()
