"""Open, self-contained 3D & PBR asset acquisition and GLB inspection CLI.

Zero third-party Python dependencies (standard library only).
Supports:
  - Poly Haven Official API (CC0 3D glTF models, PBR textures, HDRIs)
  - AmbientCG Official API v2 (CC0 PBR materials: Color/NormalGL/Roughness/Metalness/AO)
  - Direct CC0/open URL download with automatic SHA256 + license manifest logging
  - Optional Tripo3D / Meshy 3D generation APIs when TRIPO_API_KEY / MESHY_API_KEY exist in env
  - Pure-Python GLB & glTF inspector (meshes, nodes, animations, bounding box extents)
"""

from __future__ import annotations

import argparse
import hashlib
import json
import mimetypes
import os
import re
import shutil
import struct
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import zipfile
from pathlib import Path
from typing import Any

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

USER_AGENT = "3d-web-game-asset-helper/1.0"


def _http_get_bytes(url: str, headers: dict[str, str] | None = None, timeout: int = 30) -> bytes:
    hdrs = {"User-Agent": USER_AGENT}
    if headers:
        hdrs.update(headers)
    req = urllib.request.Request(url, headers=hdrs)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def _http_json(
    url: str,
    method: str = "GET",
    payload: dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
    timeout: int = 30,
) -> Any:
    hdrs = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    if headers:
        hdrs.update(headers)
    data = None
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        hdrs["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=hdrs, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", errors="replace"))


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


def cmd_check_gen_apis(_: argparse.Namespace) -> int:
    status = {
        "tripo3d": bool(os.environ.get("TRIPO_API_KEY", "").strip()),
        "meshy": bool(os.environ.get("MESHY_API_KEY", "").strip()),
        "public_cc0_channels": ["polyhaven", "ambientcg", "direct_cc0_url"],
    }
    print(json.dumps(status, ensure_ascii=False, indent=2))
    return 0


def cmd_search_polyhaven(args: argparse.Namespace) -> int:
    data = _http_json(f"https://api.polyhaven.com/assets?t={urllib.parse.quote(args.type)}")
    q = (args.query or "").strip().lower()
    terms = [t for t in q.split() if t]
    matches: list[dict[str, Any]] = []
    for asset_id, info in data.items():
        hay = " ".join(
            [
                asset_id,
                str(info.get("name", "")),
                " ".join(info.get("categories") or []),
                " ".join(info.get("tags") or []),
            ]
        ).lower()
        if all(t in hay for t in terms):
            matches.append(
                {
                    "id": asset_id,
                    "name": info.get("name"),
                    "categories": info.get("categories", []),
                    "tags": info.get("tags", [])[:8],
                    "downloads": info.get("download_count", 0),
                }
            )
    matches.sort(key=lambda x: x["downloads"], reverse=True)
    print(json.dumps(matches[: args.limit], ensure_ascii=False, indent=2))
    return 0


def cmd_download_polyhaven(args: argparse.Namespace) -> int:
    files_info = _http_json(f"https://api.polyhaven.com/files/{urllib.parse.quote(args.id)}")
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    manifest = Path(args.manifest)
    downloaded: list[str] = []

    if args.type == "hdris":
        hdri_block = files_info.get("hdri", {}).get(args.res, {})
        fmt = "hdr" if "hdr" in hdri_block else next(iter(hdri_block.keys()), None)
        if not fmt:
            print(f"No HDRI resolution '{args.res}' found for {args.id}", file=sys.stderr)
            return 1
        url = hdri_block[fmt]["url"]
        dest = out_dir / f"{args.id}_{args.res}.{fmt}"
        dest.write_bytes(_http_get_bytes(url, timeout=60))
        _record_manifest(manifest, {
            "path": dest.as_posix(),
            "source": "polyhaven",
            "source_url": url,
            "license": "CC0",
            "sha256": _sha256_file(dest),
        })
        downloaded.append(dest.as_posix())
    elif args.type == "models":
        gltf_block = files_info.get("gltf", {}).get(args.res, {}).get("gltf", {})
        if not gltf_block or "url" not in gltf_block:
            print(f"No glTF '{args.res}' found for model {args.id}", file=sys.stderr)
            return 1
        model_dir = out_dir / args.id
        model_dir.mkdir(parents=True, exist_ok=True)
        root_url = gltf_block["url"]
        root_file = model_dir / Path(urllib.parse.urlsplit(root_url).path).name
        root_file.write_bytes(_http_get_bytes(root_url, timeout=60))
        _record_manifest(manifest, {
            "path": root_file.as_posix(),
            "source": "polyhaven",
            "source_url": root_url,
            "license": "CC0",
            "sha256": _sha256_file(root_file),
        })
        downloaded.append(root_file.as_posix())
        for rel_name, inc in (gltf_block.get("include") or {}).items():
            inc_url = inc.get("url")
            if not inc_url:
                continue
            inc_dest = model_dir / rel_name
            inc_dest.parent.mkdir(parents=True, exist_ok=True)
            inc_dest.write_bytes(_http_get_bytes(inc_url, timeout=60))
            _record_manifest(manifest, {
                "path": inc_dest.as_posix(),
                "source": "polyhaven",
                "source_url": inc_url,
                "license": "CC0",
                "sha256": _sha256_file(inc_dest),
            })
            downloaded.append(inc_dest.as_posix())
    else:  # textures
        tex_dir = out_dir / args.id
        tex_dir.mkdir(parents=True, exist_ok=True)
        for map_name in ("Diffuse", "nor_gl", "Rough", "arm", "Metal"):
            block = files_info.get(map_name, {}).get(args.res, {})
            fmt = "jpg" if "jpg" in block else ("png" if "png" in block else None)
            if not fmt:
                continue
            url = block[fmt]["url"]
            dest = tex_dir / f"{args.id}_{map_name}_{args.res}.{fmt}"
            dest.write_bytes(_http_get_bytes(url, timeout=60))
            _record_manifest(manifest, {
                "path": dest.as_posix(),
                "source": "polyhaven",
                "source_url": url,
                "license": "CC0",
                "sha256": _sha256_file(dest),
            })
            downloaded.append(dest.as_posix())

    print(json.dumps({"id": args.id, "downloaded": downloaded}, ensure_ascii=False, indent=2))
    return 0


def cmd_search_ambientcg(args: argparse.Namespace) -> int:
    params = urllib.parse.urlencode({
        "type": "Material",
        "q": args.query,
        "limit": args.limit,
        "include": "downloadData,tagData",
    })
    data = _http_json(f"https://ambientcg.com/api/v2/full_json?{params}")
    results = []
    for item in data.get("foundAssets") or []:
        dl_list = (item.get("downloadFolders") or {}).get("default", {}).get("downloadFiletypeCategories", {}).get("zip", {}).get("downloads", [])
        attrs = [d.get("attribute") for d in dl_list if d.get("attribute")]
        results.append({
            "id": item.get("assetId"),
            "tags": (item.get("tags") or [])[:8],
            "resolutions": attrs[:6],
        })
    print(json.dumps(results, ensure_ascii=False, indent=2))
    return 0


def cmd_download_ambientcg(args: argparse.Namespace) -> int:
    params = urllib.parse.urlencode({"id": args.id, "include": "downloadData"})
    data = _http_json(f"https://ambientcg.com/api/v2/full_json?{params}")
    found = data.get("foundAssets") or []
    if not found:
        print(f"AmbientCG asset not found: {args.id}", file=sys.stderr)
        return 1
    dl_list = (found[0].get("downloadFolders") or {}).get("default", {}).get("downloadFiletypeCategories", {}).get("zip", {}).get("downloads", [])
    chosen = next((d for d in dl_list if d.get("attribute") == args.res), None) or (dl_list[0] if dl_list else None)
    if not chosen or not chosen.get("fullDownloadPath"):
        print(f"No zip download found for {args.id}", file=sys.stderr)
        return 1
    url = chosen["fullDownloadPath"]
    out_dir = Path(args.out) / args.id
    out_dir.mkdir(parents=True, exist_ok=True)
    tmp_zip = out_dir / f"{args.id}.zip"
    tmp_zip.write_bytes(_http_get_bytes(url, timeout=90))
    extracted: list[str] = []
    with zipfile.ZipFile(tmp_zip, "r") as zf:
        for member in zf.namelist():
            low = member.lower()
            if any(low.endswith(ext) for ext in (".jpg", ".png")) and any(
                k in low for k in ("color", "normalgl", "roughness", "metalness", "ambientocclusion", "emission")
            ):
                target = out_dir / Path(member).name
                with zf.open(member) as src, target.open("wb") as dst:
                    shutil.copyfileobj(src, dst)
                _record_manifest(Path(args.manifest), {
                    "path": target.as_posix(),
                    "source": "ambientcg",
                    "source_url": url,
                    "license": "CC0",
                    "sha256": _sha256_file(target),
                })
                extracted.append(target.as_posix())
    tmp_zip.unlink(missing_ok=True)
    print(json.dumps({"id": args.id, "res": chosen.get("attribute"), "files": extracted}, ensure_ascii=False, indent=2))
    return 0


def cmd_download_url(args: argparse.Namespace) -> int:
    dest = Path(args.out)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(_http_get_bytes(args.url, timeout=90))
    _record_manifest(Path(args.manifest), {
        "path": dest.as_posix(),
        "source": args.source or "public_url",
        "source_url": args.url,
        "license": args.license,
        "sha256": _sha256_file(dest),
    })
    print(json.dumps({"path": dest.as_posix(), "bytes": dest.stat().st_size, "sha256": _sha256_file(dest)}, ensure_ascii=False, indent=2))
    return 0


def _http_multipart_upload(url: str, field_name: str, file_path: Path, headers: dict[str, str] | None = None, timeout: int = 60) -> Any:
    boundary = f"----AssetHelperBoundary{uuid.uuid4().hex}"
    mime_type = mimetypes.guess_type(file_path.name)[0] or "application/octet-stream"
    file_bytes = file_path.read_bytes()
    body = b"".join([
        f"--{boundary}\r\n".encode("utf-8"),
        f'Content-Disposition: form-data; name="{field_name}"; filename="{file_path.name}"\r\n'.encode("utf-8"),
        f"Content-Type: {mime_type}\r\n\r\n".encode("utf-8"),
        file_bytes,
        f"\r\n--{boundary}--\r\n".encode("utf-8"),
    ])
    hdrs = {
        "User-Agent": USER_AGENT,
        "Accept": "application/json",
        "Content-Type": f"multipart/form-data; boundary={boundary}",
    }
    if headers:
        hdrs.update(headers)
    req = urllib.request.Request(url, data=body, headers=hdrs, method="POST")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8", errors="replace"))


def _tripo_base_url(api_version: str) -> str:
    override = os.environ.get("TRIPO_API_BASE", "").strip().rstrip("/")
    if override:
        return override
    if api_version == "v2":
        return "https://api.tripo3d.ai/v2/openapi"
    return "https://openapi.tripo3d.ai/v3"


def _tripo_poll_and_download(
    *,
    base_url: str,
    api_version: str,
    task_id: str,
    headers: dict[str, str],
    out_path: Path,
    timeout_s: int,
) -> tuple[str | None, str | None]:
    poll_url = f"{base_url}/task/{task_id}" if api_version == "v2" else f"{base_url}/tasks/{task_id}"
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        polled = _http_json(poll_url, headers=headers)
        data = polled.get("data") or {}
        st = str(data.get("status") or "").lower()
        if st == "success":
            out_obj = data.get("output") or {}
            model_url = (
                out_obj.get("model_url")
                or out_obj.get("pbr_model")
                or out_obj.get("model")
                or out_obj.get("base_model")
            )
            if not model_url:
                return None, f"Tripo3D task succeeded without model URL: {out_obj}"
            out_path.parent.mkdir(parents=True, exist_ok=True)
            out_path.write_bytes(_http_get_bytes(model_url, timeout=120))
            return model_url, None
        if st in ("failed", "cancelled", "banned", "expired", "unknown"):
            return None, f"Tripo3D task ended with status={st}: {data}"
        time.sleep(4)
    return None, f"Tripo3D task {task_id} timed out after {timeout_s}s"


def _inspect_model_data(path: Path) -> dict[str, Any]:
    raw = path.read_bytes()
    if path.suffix.lower() == ".gltf":
        doc = json.loads(raw.decode("utf-8"))
        version: Any = str((doc.get("asset") or {}).get("version") or "2.0")
    else:
        if len(raw) < 20 or raw[:4] != b"glTF":
            raise ValueError(f"Not a valid GLB binary: {path}")
        _, version, _ = struct.unpack_from("<4sII", raw, 0)
        chunk_len, chunk_type = struct.unpack_from("<II", raw, 12)
        if chunk_type != 0x4E4F534A:
            raise ValueError("First GLB chunk is not JSON")
        doc = json.loads(raw[20 : 20 + chunk_len].decode("utf-8"))
    accessors = doc.get("accessors") or []
    meshes = doc.get("meshes") or []
    bmin = [float("inf")] * 3
    bmax = [float("-inf")] * 3
    total_verts = 0
    total_tris = 0
    for mesh in meshes:
        for prim in mesh.get("primitives") or []:
            pos_idx = (prim.get("attributes") or {}).get("POSITION")
            idx_acc = prim.get("indices")
            if idx_acc is not None and idx_acc < len(accessors):
                total_tris += int(accessors[idx_acc].get("count") or 0) // 3
            if pos_idx is None or pos_idx >= len(accessors):
                continue
            acc = accessors[pos_idx]
            vcount = int(acc.get("count") or 0)
            total_verts += vcount
            if idx_acc is None:
                total_tris += vcount // 3
            amin = acc.get("min")
            amax = acc.get("max")
            if isinstance(amin, list) and len(amin) == 3 and isinstance(amax, list) and len(amax) == 3:
                for k in range(3):
                    bmin[k] = min(bmin[k], float(amin[k]))
                    bmax[k] = max(bmax[k], float(amax[k]))
    has_bounds = all(v != float("inf") for v in bmin)
    extents = [round(bmax[k] - bmin[k], 4) for k in range(3)] if has_bounds else None
    return {
        "file": path.as_posix(),
        "bytes": len(raw),
        "gltf_version": version,
        "meshes": len(meshes),
        "vertices": total_verts,
        "triangles_est": total_tris,
        "materials": len(doc.get("materials") or []),
        "textures": len(doc.get("textures") or []),
        "animations": [a.get("name", f"anim_{i}") for i, a in enumerate(doc.get("animations") or [])],
        "nodes": [n.get("name", f"node_{i}") for i, n in enumerate(doc.get("nodes") or [])][:20],
        "local_bbox_min": [round(v, 4) for v in bmin] if has_bounds else None,
        "local_bbox_max": [round(v, 4) for v in bmax] if has_bounds else None,
        "local_extents_xyz": extents,
    }


def cmd_tripo_generate(args: argparse.Namespace) -> int:
    api_key = os.environ.get("TRIPO_API_KEY", "").strip()
    if not api_key:
        print("TRIPO_API_KEY is not set in environment; fall back to CC0 catalogs or procedural assembly.", file=sys.stderr)
        return 2
    headers = {"Authorization": f"Bearer {api_key}"}
    base_url = _tripo_base_url(args.api_version)
    use_pbr = not args.no_pbr
    use_tex = not args.no_texture

    if args.api_version == "v2":
        endpoint = f"{base_url}/task"
        payload: dict[str, Any] = {
            "type": "text_to_model",
            "prompt": args.prompt,
            "model_version": args.model,
            "texture": use_tex,
            "pbr": use_pbr and use_tex,
        }
        if args.face_limit > 0:
            payload["face_limit"] = args.face_limit
        if args.smart_low_poly:
            payload["smart_low_poly"] = True
    else:
        endpoint = f"{base_url}/generation/text-to-model"
        payload = {
            "prompt": args.prompt,
            "model": args.model,
            "texture": use_tex,
            "pbr": use_pbr and use_tex,
        }
        if args.face_limit > 0:
            payload["face_limit"] = args.face_limit
        if args.negative_prompt:
            payload["negative_prompt"] = args.negative_prompt

    created = _http_json(endpoint, method="POST", payload=payload, headers=headers)
    task_id = (created.get("data") or {}).get("task_id")
    if not task_id:
        print(f"Tripo3D task creation failed: {created}", file=sys.stderr)
        return 1

    dest = Path(args.out)
    model_url, err = _tripo_poll_and_download(
        base_url=base_url,
        api_version=args.api_version,
        task_id=task_id,
        headers=headers,
        out_path=dest,
        timeout_s=args.timeout,
    )
    if err or not model_url:
        print(err or "Tripo3D download failed", file=sys.stderr)
        return 1

    glb_stats = None
    try:
        glb_stats = _inspect_model_data(dest)
    except Exception:
        glb_stats = None

    _record_manifest(Path(args.manifest), {
        "path": dest.as_posix(),
        "source": "tripo3d",
        "api_version": args.api_version,
        "model": args.model,
        "face_limit": args.face_limit,
        "pbr": use_pbr and use_tex,
        "task_id": task_id,
        "prompt": args.prompt,
        "license": "generated-during-run",
        "sha256": _sha256_file(dest),
    })
    print(json.dumps({
        "path": dest.as_posix(),
        "task_id": task_id,
        "model": args.model,
        "face_limit": args.face_limit,
        "bytes": dest.stat().st_size,
        "glb_stats": glb_stats,
    }, ensure_ascii=False, indent=2))
    return 0


def cmd_tripo_image_to_model(args: argparse.Namespace) -> int:
    api_key = os.environ.get("TRIPO_API_KEY", "").strip()
    if not api_key:
        print("TRIPO_API_KEY is not set in environment; fall back to CC0 catalogs or procedural assembly.", file=sys.stderr)
        return 2
    img_path = Path(args.image)
    if not img_path.is_file():
        print(f"Image file not found: {img_path}", file=sys.stderr)
        return 1
    headers = {"Authorization": f"Bearer {api_key}"}
    base_url = _tripo_base_url(args.api_version)
    use_pbr = not args.no_pbr
    use_tex = not args.no_texture

    if args.api_version == "v2":
        uploaded = _http_multipart_upload(f"{base_url}/upload", "file", img_path, headers=headers)
        token = (uploaded.get("data") or {}).get("image_token") or (uploaded.get("data") or {}).get("file_token")
        if not token:
            print(f"Tripo3D image upload failed: {uploaded}", file=sys.stderr)
            return 1
        endpoint = f"{base_url}/task"
        payload: dict[str, Any] = {
            "type": "image_to_model",
            "file": {"type": img_path.suffix.lstrip(".").lower() or "png", "file_token": token},
            "model_version": args.model,
            "texture": use_tex,
            "pbr": use_pbr and use_tex,
        }
        if args.face_limit > 0:
            payload["face_limit"] = args.face_limit
    else:
        uploaded = _http_multipart_upload(f"{base_url}/files", "file", img_path, headers=headers)
        token = (uploaded.get("data") or {}).get("file_token")
        if not token:
            print(f"Tripo3D image upload failed: {uploaded}", file=sys.stderr)
            return 1
        endpoint = f"{base_url}/generation/image-to-model"
        payload = {
            "input": token,
            "model": args.model,
            "texture": use_tex,
            "pbr": use_pbr and use_tex,
        }
        if args.face_limit > 0:
            payload["face_limit"] = args.face_limit

    created = _http_json(endpoint, method="POST", payload=payload, headers=headers)
    task_id = (created.get("data") or {}).get("task_id")
    if not task_id:
        print(f"Tripo3D image-to-model task creation failed: {created}", file=sys.stderr)
        return 1

    dest = Path(args.out)
    model_url, err = _tripo_poll_and_download(
        base_url=base_url,
        api_version=args.api_version,
        task_id=task_id,
        headers=headers,
        out_path=dest,
        timeout_s=args.timeout,
    )
    if err or not model_url:
        print(err or "Tripo3D download failed", file=sys.stderr)
        return 1

    glb_stats = None
    try:
        glb_stats = _inspect_model_data(dest)
    except Exception:
        glb_stats = None

    _record_manifest(Path(args.manifest), {
        "path": dest.as_posix(),
        "source": "tripo3d:image_to_model",
        "api_version": args.api_version,
        "model": args.model,
        "face_limit": args.face_limit,
        "pbr": use_pbr and use_tex,
        "task_id": task_id,
        "source_image": img_path.name,
        "license": "generated-during-run",
        "sha256": _sha256_file(dest),
    })
    print(json.dumps({
        "path": dest.as_posix(),
        "task_id": task_id,
        "model": args.model,
        "face_limit": args.face_limit,
        "bytes": dest.stat().st_size,
        "glb_stats": glb_stats,
    }, ensure_ascii=False, indent=2))
    return 0


def cmd_meshy_generate(args: argparse.Namespace) -> int:
    api_key = os.environ.get("MESHY_API_KEY", "").strip()
    if not api_key:
        print("MESHY_API_KEY is not set in environment; fall back to CC0 catalogs or procedural assembly.", file=sys.stderr)
        return 2
    headers = {"Authorization": f"Bearer {api_key}"}
    preview_payload: dict[str, Any] = {
        "mode": "preview",
        "prompt": args.prompt,
        "art_style": args.style,
        "target_polycount": args.face_limit,
    }
    created = _http_json(
        "https://api.meshy.ai/openapi/v2/text-to-3d",
        method="POST",
        payload=preview_payload,
        headers=headers,
    )
    task_id = created.get("result")
    if not task_id:
        print(f"Meshy task creation failed: {created}", file=sys.stderr)
        return 1

    def _poll_meshy(tid: str) -> str | None:
        deadline = time.time() + args.timeout
        while time.time() < deadline:
            polled = _http_json(f"https://api.meshy.ai/openapi/v2/text-to-3d/{tid}", headers=headers)
            st = polled.get("status")
            if st == "SUCCEEDED":
                return (polled.get("model_urls") or {}).get("glb")
            if st in ("FAILED", "EXPIRED"):
                print(f"Meshy task {tid} failed: {st}", file=sys.stderr)
                return None
            time.sleep(5)
        return None

    model_url = _poll_meshy(task_id)
    final_task_id = task_id
    if model_url and not args.no_pbr:
        refined = _http_json(
            "https://api.meshy.ai/openapi/v2/text-to-3d",
            method="POST",
            payload={"mode": "refine", "preview_task_id": task_id, "enable_pbr": True},
            headers=headers,
        )
        refine_id = refined.get("result")
        if refine_id:
            refined_url = _poll_meshy(refine_id)
            if refined_url:
                model_url = refined_url
                final_task_id = refine_id

    if not model_url:
        print("Meshy generation timed out or returned no GLB URL.", file=sys.stderr)
        return 1
    dest = Path(args.out)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(_http_get_bytes(model_url, timeout=120))
    _record_manifest(Path(args.manifest), {
        "path": dest.as_posix(),
        "source": "meshy",
        "task_id": final_task_id,
        "face_limit": args.face_limit,
        "pbr": not args.no_pbr,
        "prompt": args.prompt,
        "license": "generated-during-run",
        "sha256": _sha256_file(dest),
    })
    print(json.dumps({"path": dest.as_posix(), "task_id": final_task_id, "bytes": dest.stat().st_size}, ensure_ascii=False, indent=2))
    return 0


def cmd_inspect_glb(args: argparse.Namespace) -> int:
    path = Path(args.file)
    if not path.is_file():
        print(f"File not found: {path}", file=sys.stderr)
        return 1
    try:
        report = _inspect_model_data(path)
    except ValueError as exc:
        print(str(exc), file=sys.stderr)
        return 1
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description="Open 3D/PBR asset search, download, generation & GLB inspector")
    sub = ap.add_subparsers(dest="cmd", required=True)

    sub.add_parser("check-gen-apis", help="Check whether TRIPO_API_KEY / MESHY_API_KEY are set")

    p = sub.add_parser("search-polyhaven")
    p.add_argument("--type", choices=["models", "textures", "hdris"], default="models")
    p.add_argument("--query", default="")
    p.add_argument("--limit", type=int, default=15)

    p = sub.add_parser("download-polyhaven")
    p.add_argument("--id", required=True)
    p.add_argument("--type", choices=["models", "textures", "hdris"], required=True)
    p.add_argument("--res", default="1k")
    p.add_argument("--out", default="public/assets/polyhaven")
    p.add_argument("--manifest", default="public/assets/MANIFEST.json")

    p = sub.add_parser("search-ambientcg")
    p.add_argument("--query", required=True)
    p.add_argument("--limit", type=int, default=12)

    p = sub.add_parser("download-ambientcg")
    p.add_argument("--id", required=True)
    p.add_argument("--res", default="1K-JPG")
    p.add_argument("--out", default="public/assets/textures")
    p.add_argument("--manifest", default="public/assets/MANIFEST.json")

    p = sub.add_parser("download-url")
    p.add_argument("--url", required=True)
    p.add_argument("--out", required=True)
    p.add_argument("--license", default="CC0")
    p.add_argument("--source", default="public_url")
    p.add_argument("--manifest", default="public/assets/MANIFEST.json")

    p = sub.add_parser("tripo-generate", help="Generate low-poly PBR GLB via Tripo3D text-to-model (default P1 low-poly)")
    p.add_argument("--prompt", required=True)
    p.add_argument("--out", required=True)
    p.add_argument("--model", default="P1-20260311", help="Tripo model (default P1-20260311 native low-poly; or P2-20260801 / v3.1-20260211)")
    p.add_argument("--face-limit", type=int, default=2000, help="Target low-poly face budget (e.g. 1000 mobs, 2000 hero, 4000 boss)")
    p.add_argument("--negative-prompt", default="", help="Optional negative prompt (v3 API)")
    p.add_argument("--no-pbr", action="store_true", help="Disable PBR maps")
    p.add_argument("--no-texture", action="store_true", help="Disable textures")
    p.add_argument("--smart-low-poly", action="store_true", help="Enable v2 smart_low_poly flag when using --api-version v2")
    p.add_argument("--api-version", choices=["v3", "v2"], default="v3")
    p.add_argument("--timeout", type=int, default=240)
    p.add_argument("--manifest", default="public/assets/MANIFEST.json")

    p = sub.add_parser("tripo-image-to-model", help="Generate low-poly PBR GLB from a local reference image via Tripo3D")
    p.add_argument("--image", required=True, help="Local PNG/JPG/WebP concept image path")
    p.add_argument("--out", required=True)
    p.add_argument("--model", default="P1-20260311")
    p.add_argument("--face-limit", type=int, default=2000)
    p.add_argument("--no-pbr", action="store_true")
    p.add_argument("--no-texture", action="store_true")
    p.add_argument("--api-version", choices=["v3", "v2"], default="v3")
    p.add_argument("--timeout", type=int, default=240)
    p.add_argument("--manifest", default="public/assets/MANIFEST.json")

    p = sub.add_parser("meshy-generate")
    p.add_argument("--prompt", required=True)
    p.add_argument("--style", default="realistic")
    p.add_argument("--face-limit", type=int, default=2500)
    p.add_argument("--no-pbr", action="store_true")
    p.add_argument("--out", required=True)
    p.add_argument("--timeout", type=int, default=240)
    p.add_argument("--manifest", default="public/assets/MANIFEST.json")

    p = sub.add_parser("inspect-glb")
    p.add_argument("--file", required=True)

    args = ap.parse_args()
    handlers = {
        "check-gen-apis": cmd_check_gen_apis,
        "search-polyhaven": cmd_search_polyhaven,
        "download-polyhaven": cmd_download_polyhaven,
        "search-ambientcg": cmd_search_ambientcg,
        "download-ambientcg": cmd_download_ambientcg,
        "download-url": cmd_download_url,
        "tripo-generate": cmd_tripo_generate,
        "tripo-image-to-model": cmd_tripo_image_to_model,
        "meshy-generate": cmd_meshy_generate,
        "inspect-glb": cmd_inspect_glb,
    }
    try:
        return handlers[args.cmd](args)
    except urllib.error.HTTPError as e:
        print(f"HTTP error {e.code}: {e.reason}", file=sys.stderr)
        return 1
    except Exception as e:
        print(f"Error: {type(e).__name__}: {e}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
