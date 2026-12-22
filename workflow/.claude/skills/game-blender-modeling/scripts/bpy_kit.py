"""Lightweight Blender 4.x/5.x modeling & GLB export helper kit for Web games.

Imported inside headless Blender scripts (`scripts/blender/build_<name>.py`).
Eliminates common Blender 5.x API drift errors and enforces Three.js glTF 2.0
conventions:
  - Right-handed Blender (X, Y, Z) -> glTF/Three.js (X, Z, -Y) with export_yup=True
  - Build models facing Blender +Y so they face Three.js -Z with zero runtime yaw hack
  - Rest ground-bound assets on Blender Z = 0
  - Preserve articulated child pivots by applying rotation/scale only (location=False)
  - Disable Draco compression so offline Three.js GLTFLoader works with zero extra wasm
"""

from __future__ import annotations

import math
import os
import sys
from pathlib import Path
from typing import Iterable, Sequence

import bpy
from mathutils import Vector


def reset_scene() -> None:
    """Start from a completely empty Blender scene."""
    bpy.ops.wm.read_factory_settings(use_empty=True)


def parse_out_arg(default_out: str = "model.glb") -> str:
    """Parse `-- --out <path>` passed after Blender's `--` separator."""
    argv = sys.argv
    if "--" in argv:
        extra = argv[argv.index("--") + 1 :]
        for idx, tok in enumerate(extra):
            if tok in ("--out", "-o") and idx + 1 < len(extra):
                return extra[idx + 1]
    return default_out


def _ensure_node_tree(mat: bpy.types.Material) -> bpy.types.NodeTree:
    tree = getattr(mat, "node_tree", None)
    if tree is None:
        mat.use_nodes = True
        tree = mat.node_tree
    return tree


def _set_input(bsdf: bpy.types.Node, names: Sequence[str], value) -> bool:
    for name in names:
        sock = bsdf.inputs.get(name)
        if sock is not None:
            sock.default_value = value
            return True
    return False


def _load_image_node(
    tree: bpy.types.NodeTree,
    filepath: str,
    colorspace: str = "sRGB",
) -> bpy.types.Node:
    img = bpy.data.images.load(os.path.abspath(filepath), check_existing=True)
    try:
        img.colorspace_settings.name = colorspace
    except Exception:
        pass
    try:
        img.pack()
    except Exception:
        pass
    tex = tree.nodes.new("ShaderNodeTexImage")
    tex.image = img
    return tex


def make_pbr_material(
    name: str,
    base_color: Sequence[float] = (0.65, 0.70, 0.76, 1.0),
    metallic: float = 0.25,
    roughness: float = 0.45,
    emission_color: Sequence[float] | None = None,
    emission_strength: float = 0.0,
    coat_weight: float = 0.0,
    textures: dict[str, str] | None = None,
) -> bpy.types.Material:
    """Create a glTF-safe Principled BSDF material compatible with Blender 4.x & 5.x.

    Optional `textures` keys: `color`, `normal`, `roughness`, `metallic`.
    """
    mat = bpy.data.materials.new(name=name)
    tree = _ensure_node_tree(mat)
    bsdf = next((n for n in tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf is None:
        bsdf = tree.nodes.new("ShaderNodeBsdfPrincipled")

    rgba = tuple(base_color) if len(base_color) == 4 else (*base_color[:3], 1.0)
    _set_input(bsdf, ("Base Color",), rgba)
    _set_input(bsdf, ("Metallic",), float(metallic))
    _set_input(bsdf, ("Roughness",), float(roughness))
    if coat_weight > 0.0:
        _set_input(bsdf, ("Coat Weight", "Clearcoat"), float(coat_weight))
    if emission_color is not None and emission_strength > 0.0:
        ergba = tuple(emission_color) if len(emission_color) == 4 else (*emission_color[:3], 1.0)
        _set_input(bsdf, ("Emission Color", "Emission"), ergba)
        _set_input(bsdf, ("Emission Strength",), float(emission_strength))

    if textures:
        if textures.get("color") and os.path.isfile(textures["color"]):
            tex_col = _load_image_node(tree, textures["color"], "sRGB")
            tree.links.new(tex_col.outputs["Color"], bsdf.inputs["Base Color"])
        if textures.get("roughness") and os.path.isfile(textures["roughness"]):
            tex_r = _load_image_node(tree, textures["roughness"], "Non-Color")
            tree.links.new(tex_r.outputs["Color"], bsdf.inputs["Roughness"])
        if textures.get("metallic") and os.path.isfile(textures["metallic"]):
            tex_m = _load_image_node(tree, textures["metallic"], "Non-Color")
            tree.links.new(tex_m.outputs["Color"], bsdf.inputs["Metallic"])
        if textures.get("normal") and os.path.isfile(textures["normal"]):
            tex_n = _load_image_node(tree, textures["normal"], "Non-Color")
            nmap = tree.nodes.new("ShaderNodeNormalMap")
            tree.links.new(tex_n.outputs["Color"], nmap.inputs["Color"])
            tree.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def assign_material(obj: bpy.types.Object, mat: bpy.types.Material, clear: bool = True) -> None:
    """Assign material to a mesh object."""
    if obj.type != "MESH":
        return
    if clear:
        obj.data.materials.clear()
    obj.data.materials.append(mat)


def select_only(objs: bpy.types.Object | Iterable[bpy.types.Object]) -> bpy.types.Object | None:
    """Select only the given object(s) and set the first as active."""
    bpy.ops.object.select_all(action="DESELECT")
    items = [objs] if isinstance(objs, bpy.types.Object) else list(objs)
    first = None
    for ob in items:
        if ob is None:
            continue
        ob.select_set(True)
        if first is None:
            first = ob
    if first is not None:
        bpy.context.view_layer.objects.active = first
    return first


def set_shading(obj: bpy.types.Object, mode: str = "flat", angle_deg: float = 35.0) -> None:
    """Apply flat, smooth, or angle-based auto smooth shading (Blender 5.x safe)."""
    if obj.type != "MESH":
        return
    select_only(obj)
    mode_l = (mode or "flat").lower()
    if mode_l == "flat":
        bpy.ops.object.shade_flat()
    elif mode_l == "smooth":
        bpy.ops.object.shade_smooth()
    elif mode_l == "auto":
        if hasattr(bpy.ops.object, "shade_auto_smooth"):
            bpy.ops.object.shade_auto_smooth(angle=math.radians(angle_deg))
        else:
            bpy.ops.object.shade_smooth()


def add_bevel(
    obj: bpy.types.Object,
    width: float = 0.03,
    segments: int = 1,
    angle_deg: float = 30.0,
) -> bpy.types.Modifier:
    """Add an angle-limited Bevel modifier for crisp hard-surface low-poly edges."""
    mod = obj.modifiers.new(name="Bevel", type="BEVEL")
    mod.width = float(width)
    mod.segments = int(segments)
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(angle_deg)
    mod.harden_normals = False
    return mod


def add_mirror(
    obj: bpy.types.Object,
    axis: tuple[bool, bool, bool] = (True, False, False),
    bisect: tuple[bool, bool, bool] = (True, False, False),
    merge_threshold: float = 0.002,
) -> bpy.types.Modifier:
    """Add a Mirror modifier (defaults to X symmetry)."""
    mod = obj.modifiers.new(name="Mirror", type="MIRROR")
    mod.use_axis = axis
    mod.use_bisect_axis = bisect
    mod.use_clip = True
    mod.merge_threshold = float(merge_threshold)
    return mod


def apply_boolean(
    target_obj: bpy.types.Object,
    cutter_obj: bpy.types.Object,
    operation: str = "DIFFERENCE",
    remove_cutter: bool = True,
) -> None:
    """Apply a Boolean modifier immediately and optionally remove the cutter."""
    select_only(target_obj)
    mod = target_obj.modifiers.new(name="BoolOp", type="BOOLEAN")
    mod.operation = operation.upper()
    mod.object = cutter_obj
    bpy.ops.object.modifier_apply(modifier=mod.name)
    if remove_cutter:
        bpy.data.objects.remove(cutter_obj, do_unlink=True)


def add_anchor(
    name: str,
    location: Sequence[float] = (0.0, 0.0, 0.0),
    parent: bpy.types.Object | None = None,
) -> bpy.types.Object:
    """Create a named Empty anchor (e.g. `anchor_muzzle_L`) exported into the GLB node tree."""
    emp = bpy.data.objects.new(name, None)
    emp.empty_display_type = "PLAIN_AXES"
    emp.empty_display_size = 0.25
    bpy.context.scene.collection.objects.link(emp)
    emp.location = tuple(float(v) for v in location)
    if parent is not None:
        parent_keep_transform(emp, parent)
    return emp


def parent_keep_transform(child: bpy.types.Object, parent: bpy.types.Object) -> None:
    """Parent `child` under `parent` while preserving its world-space transform."""
    bpy.context.view_layer.update()
    world_mat = child.matrix_world.copy()
    child.parent = parent
    child.matrix_parent_inverse = parent.matrix_world.inverted()
    child.matrix_world = world_mat


def finalize_object(
    obj: bpy.types.Object,
    apply_location: bool = False,
    apply_rotation: bool = True,
    apply_scale: bool = True,
    shading: str = "flat",
) -> None:
    """Apply transforms safely (default keeps location so articulated pivots stay intact)."""
    if obj.type != "MESH":
        return
    select_only(obj)
    bpy.ops.object.transform_apply(
        location=bool(apply_location),
        rotation=bool(apply_rotation),
        scale=bool(apply_scale),
    )
    set_shading(obj, shading)


def join_parts(
    parts: Sequence[bpy.types.Object],
    name: str,
    shading: str = "flat",
    apply_modifiers: bool = True,
) -> bpy.types.Object:
    """Join static mesh parts into a single mesh to cut Three.js draw calls."""
    valid = [p for p in parts if p is not None and p.type == "MESH"]
    if not valid:
        raise ValueError("join_parts requires at least one MESH object")
    if apply_modifiers:
        for p in valid:
            select_only(p)
            for mod in list(p.modifiers):
                bpy.ops.object.modifier_apply(modifier=mod.name)
    select_only(valid)
    bpy.ops.object.join()
    merged = bpy.context.view_layer.objects.active
    merged.name = name
    set_shading(merged, shading)
    return merged


def world_bbox(objs: Iterable[bpy.types.Object] | None = None) -> tuple[Vector, Vector]:
    """Compute combined world-space bounding box of mesh objects."""
    bpy.context.view_layer.update()
    targets = [o for o in (objs or bpy.context.scene.objects) if o.type == "MESH"]
    if not targets:
        return Vector((0.0, 0.0, 0.0)), Vector((0.0, 0.0, 0.0))
    pts: list[Vector] = []
    for ob in targets:
        for corner in ob.bound_box:
            pts.append(ob.matrix_world @ Vector(corner))
    bmin = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    bmax = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    return bmin, bmax


def export_game_glb(filepath: str, selected_only: bool = False) -> str:
    """Export scene/selection to a Three.js-ready binary GLB (Y-up, modifiers applied, no Draco)."""
    out = Path(filepath).resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(out),
        export_format="GLB",
        use_selection=bool(selected_only),
        export_apply=True,
        export_yup=True,
        export_materials="EXPORT",
        export_draco_mesh_compression_enable=False,
        export_cameras=False,
        export_lights=False,
    )
    return str(out)
