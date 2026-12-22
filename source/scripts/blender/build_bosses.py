"""L-tier articulated Dreadnought and Hive Lord boss ships."""
from __future__ import annotations

import math
from pathlib import Path
import sys

import bpy
import bpy_kit as kit

sys.path.insert(0,str(Path(__file__).resolve().parent))
import build_enemies_batch as g

OUT=Path(kit.parse_out_arg("public/assets/models/dreadnought.glb"))
NAME=OUT.stem.lower()


def articulated_turret(name,pivot,scale=1.0):
    parts=[g.hull(name+"_housing",[(.60*scale,.05*scale,.05*scale),(.15*scale,.32*scale,.24*scale),(-.42*scale,.30*scale,.20*scale),(-.58*scale,.16*scale,.12*scale)],g.RUST),
           g.cylinder(name+"_barrel",(0,.44*scale,.06*scale),.085*scale,.82*scale,g.DARK,10),
           g.torus(name+"_muzzle",(0,.87*scale,.06*scale),.075*scale,.022*scale,g.ORANGE,12,4)]
    for s in (-1,1):
        parts.append(g.plate(name+"_cheek",[(s*.10*scale,.18*scale),(s*.37*scale,.02*scale),(s*.29*scale,-.40*scale),(s*.10*scale,-.29*scale)],.15*scale,.09*scale,g.STEEL,.012*scale))
    ob=kit.join_parts(parts,name,shading="flat",apply_modifiers=True)
    return ob


def parent_local(ob,parent,loc):
    ob.parent=parent
    ob.matrix_parent_inverse.identity()
    ob.location=loc


def child_anchor(name,parent,world_loc):
    return kit.add_anchor(name,world_loc,parent=parent)


def finish_boss(base_parts,length,heads=(),nodes=(),main_muzzles=()):
    base=kit.join_parts(base_parts,NAME+"_hull",shading="flat",apply_modifiers=True)
    base.location=(0,0,0)
    for name,ob,pivot,muzzle in heads:
        parent_local(ob,base,pivot)
        child_anchor("anchor_muzzle_"+name,ob,(pivot[0],pivot[1]+muzzle,pivot[2]))
    for name,ob,pivot in nodes:
        parent_local(ob,base,pivot)
    kit.add_anchor("anchor_nose",(0,length/2,0))
    kit.add_anchor("anchor_tail",(0,-length/2,0))
    for i,p in enumerate(main_muzzles):
        suffix="L" if p[0]<0 else ("R" if p[0]>0 else str(i+1))
        kit.add_anchor("anchor_muzzle_"+suffix,p)
    kit.export_game_glb(str(OUT))


def dreadnought():
    L=7.0
    p=[g.hull("Dreadnought_keel",[(3.5,.07,.07),(2.35,.72,.48),(.60,1.12,.68),(-2.20,1.02,.58),(-3.5,.48,.28)],g.RED)]
    p+=g.mirrored_plate("Dreadnought_mainwing",[(.45,2.05),(2.65,1.10),(3.25,-.25),(2.72,-2.20),(1.05,-2.75),(.60,-.75)],0,.28,g.STEEL,.045)
    p+=g.mirrored_plate("Dreadnought_armor",[(.32,2.45),(1.08,1.60),(1.38,-1.55),(.50,-2.55)],.63,.22,g.RUST,.035)
    p+=g.mirrored_plate("Dreadnought_tailwing",[(.40,-1.90),(2.15,-2.50),(2.35,-3.35),(.48,-2.95)],.20,.18,g.DARK,.025)
    p.append(g.sphere("Dreadnought_bridge",(0,.45,.72),(.60,1.0,.34),g.GLASS,12,6))
    p.append(g.torus("Dreadnought_reactor",(0,-.70,.68),.48,.10,g.ORANGE,16,4,"Z"))
    for s in (-1,1):
        for j in range(2):
            x=s*(.52+j*.42)
            p.append(g.cylinder("Dreadnought_engine",(x,-2.85,-.05),.24,.90,g.DARK,12))
            p.append(g.torus("Dreadnought_engine_glow",(x,-3.34,-.05),.18,.05,g.ORANGE,16,4))
        p.append(g.cylinder("Dreadnought_spinalgun",(s*.48,2.35,.22),.13,1.65,g.DARK,10))
        p.append(g.plate("Dreadnought_fin",[(s*.25,-1.65),(s*.75,-2.20),(s*.65,-3.20),(s*.22,-2.75)],.78,.16,g.RED,.025))
    heads=[]
    for s,label in ((-1,"turret_L"),(1,"turret_R")):
        pivot=(s*1.85,.15,.46)
        p.append(g.cylinder("Dreadnought_turret_socket",pivot,.52,.25,g.DARK,12,"Z"))
        heads.append((label,articulated_turret(label,(0,0),1.20),pivot,1.04))
    finish_boss(p,L,heads,main_muzzles=[(-.48,3.20,.22),(.48,3.20,.22)])


def hive_node(name):
    parts=[g.sphere(name+"_core",(0,0,0),(.28,.44,.28),g.MAGENTA,8,4),
           g.torus(name+"_ring",(0,0,0),.46,.065,g.STEEL,8,4,"Z")]
    for i in range(3):
        a=i*math.tau/3
        ob=g.plate(name+"_petal",[(.20,-.12),(.66,-.10),(.78,.08),(.25,.17)],0,.10,g.RUST,.012)
        for v in ob.data.vertices:
            x,y=v.co.x,v.co.y
            v.co.x=x*math.cos(a)-y*math.sin(a)
            v.co.y=x*math.sin(a)+y*math.cos(a)
        parts.append(ob)
    return kit.join_parts(parts,name,shading="flat",apply_modifiers=True)


def hive_lord():
    L=7.5
    p=[g.hull("HiveLord_keel",[(3.75,.08,.08),(2.45,.62,.48),(.65,1.10,.70),(-2.15,1.0,.62),(-3.75,.38,.24)],g.PURPLE)]
    p+=g.mirrored_plate("HiveLord_outerwing",[(.40,2.25),(2.40,1.85),(3.20,.40),(2.95,-1.75),(1.65,-2.90),(.55,-1.85)],0,.26,g.PURPLE,.045)
    p+=g.mirrored_plate("HiveLord_innerwing",[(.32,1.85),(1.45,1.10),(1.75,-1.40),(.52,-2.30)],.58,.20,g.RUST,.03)
    p.append(g.sphere("HiveLord_core",(0,.35,.66),(.72,1.15,.42),g.MAGENTA,10,5))
    p.append(g.torus("HiveLord_core_cage",(0,.35,.68),.86,.10,g.ORANGE,12,4,"Z"))
    for s in (-1,1):
        for j in range(3):
            x=s*(.50+j*.38)
            p.append(g.cylinder("HiveLord_nursery",(x,-1.30-j*.43,.25),.25,.52,g.DARK,8,"Z"))
            p.append(g.torus("HiveLord_nursery_rim",(x,-1.30-j*.43,.53),.20,.045,g.MAGENTA,8,4,"Z"))
        p.append(g.cylinder("HiveLord_engine",(s*.55,-3.10,0),.27,1.10,g.DARK,10))
        p.append(g.torus("HiveLord_engine_glow",(s*.55,-3.67,0),.20,.055,g.ORANGE,12,4))
        p.append(g.cylinder("HiveLord_horn",(s*.72,2.55,.18),.12,1.55,g.DARK,8))
    nodes=[]
    for i in range(4):
        a=math.pi/4+i*math.pi/2
        pivot=(math.cos(a)*2.25,math.sin(a)*2.15,.52)
        nodes.append((f"shield_node_{i+1:02d}",hive_node(f"shield_node_{i+1:02d}"),pivot))
    finish_boss(p,L,nodes=nodes,main_muzzles=[(-.72,3.35,.18),(.72,3.35,.18)])


def main():
    if NAME=="dreadnought":dreadnought()
    elif NAME=="hive_lord":hive_lord()
    else:raise ValueError("Output must be dreadnought.glb or hive_lord.glb")


if __name__=="__main__":main()
