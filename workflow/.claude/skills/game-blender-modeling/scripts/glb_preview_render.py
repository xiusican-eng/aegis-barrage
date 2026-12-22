"""Headless Blender re-import 2x2 multiview preview renderer for GLB assets.

Re-imports the exported `.glb` into a fresh empty Blender scene (verifying the
actual deliverable rather than the pre-export scene) and renders a 2x2 contact
sheet with zero third-party Python dependencies (pure `bpy.data.images` + numpy):
  - Top-Left:     Hero 3/4 view (front-right-above, facing Blender +Y / Three.js -Z)
  - Top-Right:    Front view (looking directly at model front +Y)
  - Bottom-Left:  Right side view (profile, height & ground alignment check)
  - Bottom-Right: Top view (symmetry & silhouette check)

Adds a subtle reference ground disc at Z = 0 and a tiny green forward bar along +Y
so ground contact and forward orientation are immediately verifiable by eye.

Usage:
  blender --background --factory-startup --python-exit-code 1 \
    --python glb_preview_render.py -- --glb model.glb --out preview.png
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
import tempfile
from pathlib import Path

import bpy
from mathutils import Vector

try:
    import numpy as np
except Exception:  # pragma: no cover
    np = None


def _parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    ap = argparse.ArgumentParser(description="Render 2x2 multiview preview from a GLB.")
    ap.add_argument("--glb", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--size", type=int, default=384, help="Tile size per quadrant in px")
    ap.add_argument("--engine", default="BLENDER_EEVEE", choices=("BLENDER_EEVEE", "BLENDER_WORKBENCH"))
    return ap.parse_args(argv)


def _mesh_world_bounds() -> tuple[Vector, Vector, int]:
    bpy.context.view_layer.update()
    pts: list[Vector] = []
    mesh_count = 0
    for ob in bpy.context.scene.objects:
        if ob.type != "MESH" or not ob.data or len(ob.data.vertices) == 0:
            continue
        mesh_count += 1
        for corner in ob.bound_box:
            pts.append(ob.matrix_world @ Vector(corner))
    if not pts:
        raise RuntimeError("Imported GLB contains no mesh geometry to render.")
    bmin = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    bmax = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    return bmin, bmax, mesh_count


def _make_simple_mat(name: str, rgba: tuple[float, float, float, float], roughness: float = 0.85, emission: float = 0.0):
    mat = bpy.data.materials.new(name=name)
    tree = getattr(mat, "node_tree", None)
    if tree is None:
        mat.use_nodes = True
        tree = mat.node_tree
    bsdf = next((n for n in tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf:
        bsdf.inputs["Base Color"].default_value = rgba
        bsdf.inputs["Roughness"].default_value = roughness
        if emission > 0.0 and bsdf.inputs.get("Emission Color") is not None:
            bsdf.inputs["Emission Color"].default_value = rgba
            bsdf.inputs["Emission Strength"].default_value = emission
    return mat


def _add_reference_stage(bmin: Vector, bmax: Vector, radius: float) -> None:
    """Add a subtle ground pad at Z=0 and a forward +Y indicator strip."""
    pad_radius = max(radius * 1.45, 0.75)
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=48,
        radius=pad_radius,
        depth=max(0.01, radius * 0.012),
        location=(0.0, 0.0, -max(0.005, radius * 0.006)),
    )
    pad = bpy.context.active_object
    pad.name = "_preview_ground_z0"
    pad.data.materials.append(_make_simple_mat("_preview_ground_mat", (0.16, 0.18, 0.21, 1.0), roughness=0.92))

    # Thin green indicator bar pointing along +Y (which maps to Three.js -Z forward)
    bar_len = max(radius * 0.65, 0.35)
    bar_w = max(radius * 0.045, 0.03)
    bar_h = max(radius * 0.012, 0.01)
    y_start = max(bmax.y, 0.0) + bar_w * 1.2
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0.0, y_start + bar_len * 0.5, bar_h * 0.5))
    bar = bpy.context.active_object
    bar.name = "_preview_forward_plusY"
    bar.scale = (bar_w, bar_len, bar_h)
    bar.data.materials.append(
        _make_simple_mat("_preview_fwd_mat", (0.18, 0.88, 0.42, 1.0), roughness=0.4, emission=1.2)
    )


def _setup_lighting_and_world(scene: bpy.types.Scene) -> None:
    world = bpy.data.worlds.new("_PreviewWorld")
    scene.world = world
    tree = getattr(world, "node_tree", None)
    if tree is None:
        world.use_nodes = True
        tree = world.node_tree
    bg = next((n for n in tree.nodes if n.type == "BACKGROUND"), None)
    if bg:
        bg.inputs["Color"].default_value = (0.11, 0.13, 0.17, 1.0)
        bg.inputs["Strength"].default_value = 0.75

    def add_sun(name: str, energy: float, rot_deg: tuple[float, float, float], color=(1.0, 1.0, 1.0)):
        ldata = bpy.data.lights.new(name=name, type="SUN")
        ldata.energy = energy
        ldata.color = color
        lobj = bpy.data.objects.new(name=name, object_data=ldata)
        scene.collection.objects.link(lobj)
        lobj.rotation_euler = tuple(math.radians(a) for a in rot_deg)

    add_sun("_PreviewKey", 3.2, (50.0, 15.0, -35.0), (1.0, 0.97, 0.93))
    add_sun("_PreviewFill", 1.3, (65.0, -20.0, 125.0), (0.82, 0.90, 1.0))
    add_sun("_PreviewRim", 1.4, (35.0, 0.0, 165.0), (0.90, 0.96, 1.0))


def _aim_camera(cam_obj: bpy.types.Object, location: Vector, target: Vector, up_axis: str = "Y") -> None:
    cam_obj.location = location
    direction = target - location
    cam_obj.rotation_euler = direction.to_track_quat("-Z", up_axis).to_euler()


def _stitch_2x2(tile_paths: list[str], out_path: str, tile_size: int) -> None:
    border = 2
    full_w = tile_size * 2 + border
    full_h = tile_size * 2 + border

    imgs = [bpy.data.images.load(p, check_existing=False) for p in tile_paths]
    try:
        if np is not None:
            canvas = np.zeros((full_h, full_w, 4), dtype=np.float32)
            canvas[:, :, 0] = 0.07
            canvas[:, :, 1] = 0.08
            canvas[:, :, 2] = 0.10
            canvas[:, :, 3] = 1.0

            # Blender image origin is bottom-left:
            # Top-Left (row 1), Top-Right (row 1), Bottom-Left (row 0), Bottom-Right (row 0)
            placements = [
                (tile_size + border, 0),
                (tile_size + border, tile_size + border),
                (0, 0),
                (0, tile_size + border),
            ]
            for img, (y0, x0) in zip(imgs, placements):
                arr = np.array(img.pixels[:], dtype=np.float32).reshape((tile_size, tile_size, 4))
                canvas[y0 : y0 + tile_size, x0 : x0 + tile_size, :] = arr
            flat = canvas.ravel().tolist()
        else:  # pragma: no cover
            flat = [0.07, 0.08, 0.10, 1.0] * (full_w * full_h)
            placements = [
                (tile_size + border, 0),
                (tile_size + border, tile_size + border),
                (0, 0),
                (0, tile_size + border),
            ]
            for img, (y0, x0) in zip(imgs, placements):
                pix = list(img.pixels)
                for row in range(tile_size):
                    src_i = row * tile_size * 4
                    dst_i = ((y0 + row) * full_w + x0) * 4
                    flat[dst_i : dst_i + tile_size * 4] = pix[src_i : src_i + tile_size * 4]

        out_img = bpy.data.images.new("_PreviewSheet", width=full_w, height=full_h, alpha=True)
        out_img.pixels.foreach_set(flat)
        out_img.filepath_raw = os.path.abspath(out_path)
        out_img.file_format = "PNG"
        out_img.save()
        bpy.data.images.remove(out_img)
    finally:
        for img in imgs:
            bpy.data.images.remove(img)


def main() -> int:
    args = _parse_args()
    glb_path = os.path.abspath(args.glb)
    out_path = os.path.abspath(args.out)
    Path(out_path).parent.mkdir(parents=True, exist_ok=True)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=glb_path)

    bmin, bmax, mesh_count = _mesh_world_bounds()
    size = bmax - bmin
    center = (bmin + bmax) * 0.5
    radius = max(size.length * 0.5, 0.25)

    _add_reference_stage(bmin, bmax, radius)

    scene = bpy.context.scene
    scene.render.engine = args.engine
    scene.render.resolution_x = args.size
    scene.render.resolution_y = args.size
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    if args.engine == "BLENDER_EEVEE" and hasattr(scene, "eevee"):
        if hasattr(scene.eevee, "taa_render_samples"):
            scene.eevee.taa_render_samples = 16
    _setup_lighting_and_world(scene)

    cam_data = bpy.data.cameras.new("_PreviewCam")
    cam_data.lens = 45.0
    cam_data.clip_start = max(0.01, radius * 0.01)
    cam_data.clip_end = max(200.0, radius * 40.0)
    cam_obj = bpy.data.objects.new("_PreviewCam", cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    dist = radius * 3.1
    views = [
        # 1. Hero 3/4 (front-right-above, facing model +Y front)
        ("hero", center + Vector((dist * 0.68, dist * 0.72, dist * 0.48)), "Y"),
        # 2. Front (directly facing +Y front)
        ("front", center + Vector((0.0, dist * 1.05, size.z * 0.08)), "Y"),
        # 3. Right side (+X looking toward -X; +Y front points to the right of frame)
        ("side", center + Vector((dist * 1.05, 0.0, size.z * 0.05)), "Y"),
        # 4. Top (+Z looking down; small -Y offset keeps +Y forward oriented upward in frame)
        ("top", center + Vector((0.0, -0.001 * dist, dist * 1.12)), "Y"),
    ]

    with tempfile.TemporaryDirectory(prefix="glb_preview_") as td:
        tile_paths: list[str] = []
        for tag, loc, up_axis in views:
            _aim_camera(cam_obj, loc, center, up_axis=up_axis)
            tile = os.path.join(td, f"{tag}.png")
            scene.render.filepath = tile
            bpy.ops.render.render(write_still=True)
            tile_paths.append(tile)
        _stitch_2x2(tile_paths, out_path, args.size)

    summary = {
        "glb": glb_path,
        "preview": out_path,
        "engine": args.engine,
        "mesh_objects": mesh_count,
        "reimported_bbox_min": [round(bmin.x, 4), round(bmin.y, 4), round(bmin.z, 4)],
        "reimported_bbox_max": [round(bmax.x, 4), round(bmax.y, 4), round(bmax.z, 4)],
        "reimported_bbox_size": [round(size.x, 4), round(size.y, 4), round(size.z, 4)],
        "layout": ["TL:Hero3/4", "TR:Front(+Y)", "BL:Side(+X)", "BR:Top(+Z)"],
        "forward_hint": "Green bar on ground points to Blender +Y (Three.js -Z forward).",
    }
    print("PREVIEW_JSON:" + json.dumps(summary, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
