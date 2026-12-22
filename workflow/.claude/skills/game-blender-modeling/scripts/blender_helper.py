"""Zero-dependency headless Blender runner, GLB inspector, and preview CLI.

Supports:
  - `check`: Cross-platform discovery of Blender binary & version (never hardcodes host paths)
  - `build`: Run a deterministic `scripts/blender/build_<name>.py` headlessly to export `.glb`,
             inspect geometry/nodes/bounds, register provenance in `public/assets/MANIFEST.json`,
             and optionally re-import the exported `.glb` to render a 2x2 multiview preview PNG.
  - `preview`: Render a 2x2 multiview preview PNG for any existing `.glb` file.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import re
import shutil
import struct
import subprocess
import sys
from pathlib import Path
from typing import Any

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

SCRIPTS_DIR = Path(__file__).resolve().parent
PREVIEW_SCRIPT = SCRIPTS_DIR / "glb_preview_render.py"

# Hard per-tier caps (slight ~15-20% tolerance above target range S:450 / M:1300 / L:2400 / XL:3800)
TIER_HARD_CAPS: dict[str, tuple[int, int]] = {
    "S": (550, 350_000),
    "M": (1500, 700_000),
    "L": (2800, 1_300_000),
    "XL": (4200, 2_200_000),
}
ABSOLUTE_MAX_TRIANGLES = 4500
ABSOLUTE_MAX_BYTES = 2_500_000


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _record_manifest(manifest_path: Path, entry: dict[str, Any]) -> None:
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    items: list[dict[str, Any]] = []
    if manifest_path.is_file():
        try:
            loaded = json.loads(manifest_path.read_text(encoding="utf-8"))
            if isinstance(loaded, list):
                items = loaded
        except Exception:
            items = []
    items = [it for it in items if it.get("path") != entry.get("path")]
    items.append(entry)
    manifest_path.write_text(json.dumps(items, ensure_ascii=False, indent=2), encoding="utf-8")


def _probe_windows_registry_blender() -> list[Path]:
    if platform.system() != "Windows":
        return []
    found: list[Path] = []
    try:
        import winreg

        roots = [
            (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"),
            (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"),
            (winreg.HKEY_CURRENT_USER, r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"),
        ]
        for hive, subkey in roots:
            try:
                with winreg.OpenKey(hive, subkey) as key:
                    i = 0
                    while True:
                        try:
                            name = winreg.EnumKey(key, i)
                            i += 1
                        except OSError:
                            break
                        try:
                            with winreg.OpenKey(key, name) as app_key:
                                disp, _ = winreg.QueryValueEx(app_key, "DisplayName")
                                if "blender" not in str(disp).lower():
                                    continue
                                loc, _ = winreg.QueryValueEx(app_key, "InstallLocation")
                                cand = Path(str(loc)) / "blender.exe"
                                if cand.is_file():
                                    found.append(cand)
                        except OSError:
                            continue
            except OSError:
                continue
    except Exception:
        return []
    return found


def find_blender_executable(explicit: str = "") -> Path | None:
    """Resolve Blender executable via explicit arg -> BLENDER_BIN -> PATH -> OS registry/globs."""
    candidates: list[Path] = []
    if explicit.strip():
        candidates.append(Path(explicit.strip()))
    env_bin = os.environ.get("BLENDER_BIN", "").strip()
    if env_bin:
        candidates.append(Path(env_bin))
    which_bin = shutil.which("blender")
    if which_bin:
        candidates.append(Path(which_bin))

    for cand in candidates:
        if cand.is_file():
            return cand

    if platform.system() == "Windows":
        for reg_cand in _probe_windows_registry_blender():
            if reg_cand.is_file():
                return reg_cand
        pf_dirs = [
            Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Blender Foundation",
            Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "Blender Foundation",
        ]
        for base in pf_dirs:
            if base.is_dir():
                matches = sorted(base.glob("**/blender.exe"), reverse=True)
                if matches:
                    return matches[0]
    elif platform.system() == "Darwin":
        mac_app = Path("/Applications/Blender.app/Contents/MacOS/Blender")
        if mac_app.is_file():
            return mac_app
    else:
        for linux_path in (Path("/usr/bin/blender"), Path("/usr/local/bin/blender"), Path("/snap/bin/blender")):
            if linux_path.is_file():
                return linux_path

    return None


def query_blender_version(blender_bin: Path, timeout: int = 20) -> str:
    proc = subprocess.run(
        [str(blender_bin), "--version"],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        check=False,
    )
    out = proc.stdout or proc.stderr or ""
    m = re.search(r"Blender\s+([0-9]+\.[0-9]+(?:\.[0-9]+)?)", out)
    return m.group(1) if m else "unknown"


def inspect_glb_file(path: Path, tier: str = "") -> dict[str, Any]:
    """Pure-Python glTF 2.0 binary GLB geometry, node hierarchy, and bounding-box audit."""
    raw = path.read_bytes()
    if len(raw) < 20 or raw[:4] != b"glTF":
        raise ValueError(f"Not a valid GLB binary: {path}")
    json_len, chunk_type = struct.unpack("<II", raw[12:20])
    if chunk_type != 0x4E4F534A:
        raise ValueError(f"Unexpected first GLB chunk type: 0x{chunk_type:08x}")
    gltf = json.loads(raw[20 : 20 + json_len].decode("utf-8"))

    accessors = gltf.get("accessors") or []
    meshes = gltf.get("meshes") or []
    nodes = gltf.get("nodes") or []
    materials = gltf.get("materials") or []
    animations = gltf.get("animations") or []

    min_v = [float("inf")] * 3
    max_v = [float("-inf")] * 3
    tri_est = 0
    for mesh in meshes:
        for prim in mesh.get("primitives") or []:
            attrs = prim.get("attributes") or {}
            pos_idx = attrs.get("POSITION")
            if isinstance(pos_idx, int) and 0 <= pos_idx < len(accessors):
                acc = accessors[pos_idx]
                lo = acc.get("min")
                hi = acc.get("max")
                if isinstance(lo, list) and len(lo) == 3 and isinstance(hi, list) and len(hi) == 3:
                    for i in range(3):
                        min_v[i] = min(min_v[i], float(lo[i]))
                        max_v[i] = max(max_v[i], float(hi[i]))
                idx_acc = prim.get("indices")
                if isinstance(idx_acc, int) and 0 <= idx_acc < len(accessors):
                    tri_est += int(accessors[idx_acc].get("count", 0)) // 3
                else:
                    tri_est += int(acc.get("count", 0)) // 3

    has_bounds = all(v != float("inf") for v in min_v)
    size = [round(max_v[i] - min_v[i], 4) for i in range(3)] if has_bounds else None
    center = [round((max_v[i] + min_v[i]) * 0.5, 4) for i in range(3)] if has_bounds else None

    anchor_nodes = [
        n.get("name")
        for n in nodes
        if isinstance(n, dict) and str(n.get("name", "")).startswith("anchor_")
    ]
    extensions_required = gltf.get("extensionsRequired") or []
    warnings: list[str] = []
    budget_violations: list[str] = []
    if "KHR_draco_mesh_compression" in extensions_required:
        warnings.append("GLB requires KHR_draco_mesh_compression; re-export with Draco disabled for offline Three.js.")
    if tri_est == 0:
        warnings.append("GLB has 0 triangles.")
        budget_violations.append("GLB has 0 triangles.")

    tier_u = (tier or "").strip().upper()
    size_bytes = path.stat().st_size
    if tier_u in TIER_HARD_CAPS:
        max_tris, max_bytes = TIER_HARD_CAPS[tier_u]
        if tri_est > max_tris:
            msg = f"OVER_BUDGET(tier={tier_u}): {tri_est} tris exceeds hard cap {max_tris}; simplify geometry/bevels."
            warnings.append(msg)
            budget_violations.append(msg)
        if size_bytes > max_bytes:
            msg = f"OVER_BUDGET(tier={tier_u}): {size_bytes} bytes exceeds hard cap {max_bytes}; remove/downsize textures."
            warnings.append(msg)
            budget_violations.append(msg)
    else:
        if tri_est > ABSOLUTE_MAX_TRIANGLES:
            msg = f"OVER_BUDGET: {tri_est} tris exceeds WebGL hard ceiling {ABSOLUTE_MAX_TRIANGLES}."
            warnings.append(msg)
            budget_violations.append(msg)
        if size_bytes > ABSOLUTE_MAX_BYTES:
            msg = f"OVER_BUDGET: {size_bytes} bytes exceeds WebGL hard ceiling {ABSOLUTE_MAX_BYTES}."
            warnings.append(msg)
            budget_violations.append(msg)

    return {
        "file": path.as_posix(),
        "size_bytes": size_bytes,
        "tier": tier_u or None,
        "meshes": len(meshes),
        "materials": len(materials),
        "triangles_est": tri_est,
        "node_count": len(nodes),
        "node_names": [n.get("name") for n in nodes if isinstance(n, dict) and n.get("name")][:40],
        "anchor_nodes": anchor_nodes,
        "animations": [a.get("name", f"anim_{i}") for i, a in enumerate(animations)],
        "extensions_required": extensions_required,
        "local_mesh_bbox_min": [round(v, 4) for v in min_v] if has_bounds else None,
        "local_mesh_bbox_max": [round(v, 4) for v in max_v] if has_bounds else None,
        "local_mesh_bbox_size": size,
        "local_mesh_center": center,
        "budget_passed": len(budget_violations) == 0,
        "budget_violations": budget_violations,
        "warnings": warnings,
    }


def _blender_env() -> dict[str, str]:
    env = os.environ.copy()
    existing = env.get("PYTHONPATH", "")
    kit_dir = str(SCRIPTS_DIR)
    env["PYTHONPATH"] = f"{kit_dir}{os.pathsep}{existing}" if existing else kit_dir
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    return env


def _run_preview(
    blender_bin: Path,
    glb_path: Path,
    preview_out: Path,
    size: int,
    engine: str,
    timeout: int,
) -> dict[str, Any]:
    preview_out.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        str(blender_bin),
        "--background",
        "--factory-startup",
        "--python-exit-code",
        "1",
        "--python",
        str(PREVIEW_SCRIPT),
        "--",
        "--glb",
        str(glb_path.resolve()),
        "--out",
        str(preview_out.resolve()),
        "--size",
        str(size),
        "--engine",
        engine,
    ]
    proc = subprocess.run(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=_blender_env(),
        timeout=timeout,
        check=False,
    )
    if proc.returncode != 0 or not preview_out.is_file():
        tail = (proc.stderr or proc.stdout or "")[-1200:]
        raise RuntimeError(f"Blender preview render failed (rc={proc.returncode}):\n{tail}")

    parsed: dict[str, Any] = {}
    for line in (proc.stdout or "").splitlines():
        if line.startswith("PREVIEW_JSON:"):
            try:
                parsed = json.loads(line[len("PREVIEW_JSON:") :])
            except Exception:
                pass
    parsed["preview_path"] = preview_out.as_posix()
    parsed["preview_bytes"] = preview_out.stat().st_size
    return parsed


def cmd_check(args: argparse.Namespace) -> int:
    exe = find_blender_executable(args.blender)
    if exe is None:
        print(json.dumps({"available": False, "blender_bin": None, "version": None}, ensure_ascii=False, indent=2))
        return 1 if args.strict else 0
    ver = query_blender_version(exe)
    parts = ver.split(".")
    major_minor = ".".join(parts[:2]) if len(parts) >= 2 else ver
    print(
        json.dumps(
            {
                "available": True,
                "blender_bin": str(exe),
                "version": ver,
                "major_minor": major_minor,
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    return 0


def cmd_build(args: argparse.Namespace) -> int:
    exe = find_blender_executable(args.blender)
    if exe is None:
        print("Blender executable not found. Run `check` or fall back to Three.js procedural geometry.", file=sys.stderr)
        return 2

    script_path = Path(args.script)
    if not script_path.is_file():
        print(f"Modeling script not found: {script_path}", file=sys.stderr)
        return 2

    out_glb = Path(args.out)
    out_glb.parent.mkdir(parents=True, exist_ok=True)
    ver = query_blender_version(exe)

    kit_inject = f"import sys; sys.path.insert(0, {json.dumps(str(SCRIPTS_DIR))})"
    cmd = [
        str(exe),
        "--background",
        "--factory-startup",
        "--python-exit-code",
        "1",
        "--python-expr",
        kit_inject,
        "--python",
        str(script_path.resolve()),
        "--",
        "--out",
        str(out_glb.resolve()),
    ]
    proc = subprocess.run(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=_blender_env(),
        timeout=args.timeout,
        check=False,
    )
    if proc.returncode != 0 or not out_glb.is_file() or out_glb.stat().st_size == 0:
        tail = ((proc.stdout or "") + "\n" + (proc.stderr or ""))[-2000:]
        print(f"Blender build failed (rc={proc.returncode}):\n{tail}", file=sys.stderr)
        return 1

    glb_stats = inspect_glb_file(out_glb, tier=getattr(args, "tier", ""))
    sha256 = _sha256_file(out_glb)
    manifest_path = Path(args.manifest)
    _record_manifest(
        manifest_path,
        {
            "path": out_glb.as_posix(),
            "source": "blender-procedural",
            "script": script_path.as_posix(),
            "blender_version": ver,
            "license": "project-original",
            "tier": glb_stats.get("tier"),
            "sha256": sha256,
            "triangles_est": glb_stats["triangles_est"],
            "size_bytes": glb_stats["size_bytes"],
        },
    )

    result: dict[str, Any] = {
        "ok": True,
        "budget_passed": bool(glb_stats["budget_passed"]),
        "blender_version": ver,
        "script": script_path.as_posix(),
        "out": out_glb.as_posix(),
        "sha256": sha256,
        "manifest": manifest_path.as_posix(),
        "glb_stats": glb_stats,
    }
    if args.preview:
        result["preview"] = _run_preview(
            exe,
            out_glb,
            Path(args.preview),
            size=args.preview_size,
            engine=args.preview_engine,
            timeout=args.timeout,
        )
    print(json.dumps(result, ensure_ascii=False, indent=2))
    if not glb_stats["budget_passed"]:
        print("[WARN] GLB polygon/size budget exceeded (non-blocking): " + "; ".join(glb_stats["budget_violations"]), file=sys.stderr)
    return 0


def cmd_preview(args: argparse.Namespace) -> int:
    exe = find_blender_executable(args.blender)
    if exe is None:
        print("Blender executable not found.", file=sys.stderr)
        return 2
    glb_path = Path(args.glb)
    if not glb_path.is_file():
        print(f"GLB file not found: {glb_path}", file=sys.stderr)
        return 2
    info = _run_preview(
        exe,
        glb_path,
        Path(args.out),
        size=args.size,
        engine=args.engine,
        timeout=args.timeout,
    )
    print(json.dumps(info, ensure_ascii=False, indent=2))
    return 0


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(description="Headless Blender low-poly GLB builder and preview CLI.")
    ap.add_argument("--blender", default="", help="Optional explicit Blender binary path")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p_chk = sub.add_parser("check", help="Check whether Blender is installed and print its version")
    p_chk.add_argument("--strict", action="store_true", help="Exit non-zero when Blender is unavailable")
    p_chk.set_defaults(func=cmd_check)

    p_bld = sub.add_parser("build", help="Run a Blender modeling script, export & audit GLB, optionally render 2x2 preview")
    p_bld.add_argument("--script", required=True, help="Path to scripts/blender/build_<name>.py")
    p_bld.add_argument("--out", required=True, help="Output .glb path (e.g. public/assets/models/hero.glb)")
    p_bld.add_argument("--tier", default="", choices=("", "S", "M", "L", "XL"), help="Screen-size budget tier (enforces hard triangle & file size cap)")
    p_bld.add_argument("--preview", default="", help="Optional 2x2 multiview preview PNG path")
    p_bld.add_argument("--preview-size", type=int, default=384, help="Tile size per quadrant (default 384 -> 770x770 sheet)")
    p_bld.add_argument("--preview-engine", default="BLENDER_EEVEE", choices=("BLENDER_EEVEE", "BLENDER_WORKBENCH"))
    p_bld.add_argument("--manifest", default="public/assets/MANIFEST.json")
    p_bld.add_argument("--timeout", type=int, default=180)
    p_bld.set_defaults(func=cmd_build)

    p_prv = sub.add_parser("preview", help="Render a 2x2 multiview preview PNG from an existing GLB")
    p_prv.add_argument("--glb", required=True)
    p_prv.add_argument("--out", required=True)
    p_prv.add_argument("--size", type=int, default=384)
    p_prv.add_argument("--engine", default="BLENDER_EEVEE", choices=("BLENDER_EEVEE", "BLENDER_WORKBENCH"))
    p_prv.add_argument("--timeout", type=int, default=120)
    p_prv.set_defaults(func=cmd_preview)

    return ap


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
