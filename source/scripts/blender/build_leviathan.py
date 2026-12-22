"""XL Leviathan flagship with four independently pivoted turrets and phase core."""
from __future__ import annotations

from pathlib import Path
import sys

import bpy
import bpy_kit as kit

sys.path.insert(0,str(Path(__file__).resolve().parent))
import build_bosses as b

g=b.g
OUT=Path(kit.parse_out_arg("public/assets/models/leviathan.glb"))


def main():
    if OUT.stem.lower()!="leviathan":raise ValueError("Output must be leviathan.glb")
    texroot=g.ROOT/"public/assets/textures/Metal049A"
    textures={
        "color":str(texroot/"Metal049A_1K-JPG_Color.jpg"),
        "normal":str(texroot/"Metal049A_1K-JPG_NormalGL.jpg"),
        "roughness":str(texroot/"Metal049A_1K-JPG_Roughness.jpg"),
        "metallic":str(texroot/"Metal049A_1K-JPG_Metalness.jpg"),
    }
    flagship=kit.make_pbr_material("Leviathan_Exclusive_1K",(0.24,.29,.36,1),metallic=.82,roughness=.35,coat_weight=.15,textures=textures)
    p=[g.hull("Leviathan_keel",[(10,.10,.10),(7.4,1.15,.75),(3.0,2.10,1.10),(-3.8,1.90,.95),(-10,.72,.42)],flagship)]
    p+=g.mirrored_plate("Leviathan_primary_wing",[(.80,7.40),(4.40,5.80),(7.0,2.30),(6.50,-4.50),(3.60,-8.20),(1.15,-5.50)],0,.48,flagship,.08)
    p+=g.mirrored_plate("Leviathan_armor_crown",[(.45,7.60),(2.25,5.30),(2.80,-3.50),(1.25,-7.70),(.55,-4.20)],1.02,.32,g.DARK,.055)
    p+=g.mirrored_plate("Leviathan_outer_armor",[(3.30,4.90),(5.75,2.35),(5.50,-3.75),(3.55,-5.90),(2.85,-2.10)],.48,.28,g.RUST,.045)
    p+=g.mirrored_plate("Leviathan_tail_blade",[(.65,-5.70),(4.30,-6.80),(5.20,-9.55),(1.20,-8.60)],.40,.28,g.STEEL,.04)
    p.append(g.sphere("Leviathan_command",(0,3.25,1.15),(.95,1.80,.55),g.GLASS,12,6))
    for s in (-1,1):
        # Prism spiral bays, two on each wing, remain large readable gameplay structures.
        for j in range(2):
            x=s*(4.15+j*.85);y=1.25-j*3.60
            p.append(g.sphere("Leviathan_prism_pod",(x,y,.72),(.50,.95,.45),g.PURPLE,10,5))
            p.append(g.torus("Leviathan_prism_cage",(x,y,.78),.55,.075,g.MAGENTA,12,4,"Z"))
        for j in range(2):
            x=s*(.72+j*.62)
            p.append(g.cylinder("Leviathan_engine",(x,-8.65,-.10),.36,2.15,g.DARK,10))
            p.append(g.torus("Leviathan_engine_glow",(x,-9.78,-.10),.27,.065,g.ORANGE,10,4))
        p.append(g.cylinder("Leviathan_main_cannon",(s*.72,7.85,.42),.20,3.60,g.DARK,12))
        p.append(g.torus("Leviathan_main_muzzle",(s*.72,9.68,.42),.17,.045,g.ORANGE,12,4))
        p.append(g.plate("Leviathan_spinal_fin",[(s*.35,-3.60),(s*1.05,-5.20),(s*.82,-8.75),(s*.30,-7.20)],1.30,.24,g.RUST,.04))
        for j in range(3):
            p.append(g.plate("Leviathan_armor_rib",[(s*.85,5.4-j*2.5),(s*2.05,4.9-j*2.5),(s*2.25,4.3-j*2.5),(s*.90,4.45-j*2.5)],1.24,.14,g.LIGHT))
    heads=[]
    for label,pivot,scale in [
        ("turret_FL",(-3.15,4.15,.85),1.35),("turret_FR",(3.15,4.15,.85),1.35),
        ("turret_AL",(-4.35,-3.45,.72),1.45),("turret_AR",(4.35,-3.45,.72),1.45)]:
        p.append(g.cylinder("Leviathan_turret_socket",pivot,.72,.34,g.DARK,12,"Z"))
        heads.append((label,b.articulated_turret(label,(0,0),scale),pivot,scale*.87))
    core_parts=[g.sphere("Leviathan_P3_core",(0,0,0),(.82,1.20,.68),g.ORANGE,12,6),
                g.torus("Leviathan_P3_core_ring",(0,0,.12),1.05,.12,g.MAGENTA,16,4,"Z")]
    core=kit.join_parts(core_parts,"core_P3",shading="flat",apply_modifiers=True)
    b.finish_boss(p,20.0,heads=heads,nodes=[("core_P3",core,(0,-.65,1.35))],
                  main_muzzles=[(-.72,9.75,.42),(.72,9.75,.42)])


if __name__=="__main__":main()
