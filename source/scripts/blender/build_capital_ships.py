"""Independent L-tier Carrier and segmented Serpent capital ships."""
from __future__ import annotations

import math
from pathlib import Path
import sys

import bpy
import bpy_kit as kit

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_enemies_batch as g

OUT = Path(kit.parse_out_arg("public/assets/models/carrier.glb"))
NAME = OUT.stem.lower()


def carrier():
    p, m = g.basic_ship("Carrier", 5.2, 4.4, g.STEEL, g.ORANGE, "manta")
    # Catamaran launch hulls, four luminous hive bays and armored bridge.
    for s in (-1, 1):
        p.append(g.hull("Carrier_catamaran", [(2.35,.12,.12),(1.25,.42,.32),(-1.40,.48,.34),(-2.60,.20,.15)], g.RED))
        ob=p[-1]
        for v in ob.data.vertices:v.co.x += s*1.35
        p.append(g.torus("Carrier_engine",(s*1.35,-2.52,0),.20,.055,g.ORANGE,16,4))
        for j in range(2):
            y=.45-j*1.05
            p.append(g.cylinder("Carrier_hive_bay",(s*1.35,y,.28),.31,.16,g.DARK,12,"Z"))
            p.append(g.torus("Carrier_hive_rim",(s*1.35,y,.38),.25,.045,g.MAGENTA,16,4,"Z"))
        p.append(g.plate("Carrier_armor_blade",[(s*.55,1.50),(s*1.85,.90),(s*1.90,-1.55),(s*.72,-1.90)],.34,.16,g.LIGHT,.025))
        p.append(g.cylinder("Carrier_flak",(s*.64,1.35,.30),.12,.80,g.DARK,10))
    p.append(g.sphere("Carrier_bridge",(0,-.25,.65),(.55,.85,.34),g.GLASS,12,6))
    p.append(g.torus("Carrier_core",(0,.65,.52),.38,.07,g.ORANGE,16,4,"Z"))
    g.finish_static(p,5.2,[(-.64,1.78,.30),(.64,1.78,.30)])


def serpent():
    p=[]
    # Five overlapping armored vertebral hulls; silhouette is long and unmistakably segmented.
    sections=[(3.75,2.65,.48,.30),(2.45,1.25,.67,.40),(.95,-.35,.72,.42),(-.65,-1.95,.61,.36),(-2.20,-3.75,.38,.24)]
    for i,(front,back,w,h) in enumerate(sections):
        mid=(front+back)/2
        x=math.sin(i*.9)*.15
        p.append(g.hull(f"Serpent_segment_{i+1}",[(front,.06,h*.35),(mid,w,h),(back,w*.72,h*.72)],g.PURPLE if i%2==0 else g.STEEL))
        ob=p[-1]
        for v in ob.data.vertices:v.co.x+=x
        p.append(g.torus(f"Serpent_vertebra_{i+1}",(x,back+.12,0),w*.72,.065,g.MAGENTA if i<2 else g.ORANGE,16,4))
        for s in (-1,1):
            p.append(g.plate("Serpent_side_armor",[(x+s*w*.35,front-.12),(x+s*w*1.20,mid),(x+s*w*.75,back+.10),(x+s*w*.30,back+.35)],.02,.14,g.RUST,.018))
    p.append(g.sphere("Serpent_head_eye",(0,2.55,.38),(.28,.50,.20),g.ORANGE,12,6))
    p.append(g.cylinder("Serpent_lance",(0,3.25,.05),.095,1.0,g.DARK,10))
    p.append(g.cylinder("Serpent_lance_charge",(0,3.73,.05),.065,.12,g.ORANGE,8))
    for s in (-1,1):
        p.append(g.cylinder("Serpent_tail_gun",(s*.26,-3.30,.10),.09,.72,g.DARK,8))
        p.append(g.torus("Serpent_tail_muzzle",(s*.26,-3.68,.10),.075,.025,g.MAGENTA,12,4))
        for j in range(3):
            p.append(g.plate("Serpent_dorsal_fin",[(s*.12,1.3-j*1.3),(s*.42,.95-j*1.3),(s*.26,.48-j*1.3)],.48-j*.04,.09,g.STEEL))
    g.finish_static(p,7.5,[(0,3.77,.05),(-.26,-3.70,.10),(.26,-3.70,.10)])


def main():
    if NAME=="carrier":carrier()
    elif NAME=="serpent":serpent()
    else:raise ValueError("Output must be carrier.glb or serpent.glb")


if __name__=="__main__":main()
