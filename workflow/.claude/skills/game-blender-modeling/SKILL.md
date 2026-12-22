---
name: game-blender-modeling
description: "Optional on-demand headless Blender Python (bpy) low-poly 3D modeling skill for Three.js Web games. Use selectively when hero vehicles, articulated turrets/mechs, or instanced unit prototypes need crisp hard-surface silhouettes, clean hierarchies, and GLB export without paid 3D APIs."
---

# Headless Blender Low-Poly Modeling（按需离线 `.glb` 建模技能）

本技能是 **`game-asset-pipeline` 的可选扩展**，用于在**免费离线环境**下，通过无头 Blender Python（`bpy` / `bmesh`）生成精致的 **Low-Poly 硬表面 / 风格化 `.glb` 模型**，并导出为 Three.js 原生 `GLTFLoader` 即插即用的静态资产。

> **核心原则**：**按需启用，绝非必用。** 先跑 `check` 确认本机已装 Blender；若未安装，或当前资产不需要 Blender，立即跳过并回退到 CC0 / Three.js 程序化方案。

## 1. 决策树：什么时候用 Blender，什么时候不用？

### ✅ 适合启用 Blender（满足任一条，且无合适免费 CC0 模型）
1. **Hero 视觉焦点**：主角载具、核心防御塔、主基地、巨型 Boss、标志性建筑——需要纯 Three.js 很难做精致的**倒角（Bevel）、布尔凹槽（Boolean）、对称机翼（Mirror）、斜切装甲轮廓**与干净 UV。
2. **可动分件机械**：炮塔底座 + 旋转炮头 + 后坐炮管、机甲躯干/双臂/腿部。Blender 可精确保留**父子层级、局部 Pivot 与 `anchor_*` 空节点挂点**（比一体式 AI 网格更适合程序化动画）。
3. **同屏高频复用原型**：小兵、轻型敌机、常见障碍——在 Blender 中做好多部件造型并合批导出为轻量化 `.glb`，进 Three.js 直接 `InstancedMesh` 渲染，兼顾剪影细节与 DrawCall。

### ❌ 明确不用 Blender（避免杀鸡用牛刀）
1. **高频动态 VFX 与简单几何**：子弹、激光、尾焰、冲击波、护盾球、爆炸碎片、简单平铺地面/方块墙——直接用 Three.js 代码 + 自发光/Shader。
2. **已有合拍的免费 CC0 模型**：例如写实石头、木箱、桶等，直接用 `game-asset-pipeline` 拉取 Poly Haven。
3. **纯极简抽象几何品类**：如弹珠、纯几何跑酷等本身不需要复杂造型的题材。
4. **复杂写实生物 / 雕塑（且环境已配置 `TRIPO_API_KEY`）**：有机高细节生物优先交给生成式 3D API；但**需要可动炮塔/分件的硬表面机械**仍可优先用 Blender。

## 2. 空间、层级与轻量化契约（Three.js 零错位）

Blender 坐标 `(X, Y, Z)` 经 `export_yup=True` 导出到 glTF / Three.js 后严格映射为 **`(X, Z, -Y)`**。所有建模脚本必须遵守：

| 约定项 | Blender 建模规则 | 导出到 Three.js 后的效果 |
|---|---|---|
| **前向轴** | **正前方 / 机头 / 炮口统一朝向 Blender `+Y`** | 导出后严格朝向 **Three.js `-Z`**（与 `game-asset-pipeline` 统一，运行时零旋转补丁） |
| **垂直轴与贴地** | 向上为 **`+Z`**；地面单位/建筑底部紧贴 **`Z = 0`**，飞行器质心在 **`Z = 0`** | 导出后 `+Y` 向上，落地精准不浮空、不穿地 |
| **可动子部件** | 用 `kit.parent_keep_transform(head, base)` 建父子层级，并用 `kit.finalize_object(obj, apply_location=False)` **保留局部 Pivot** | `gltf.scene.getObjectByName("turret_head").rotation.y` 直接绕正确轴心旋转 |
| **逻辑挂点** | 用 `kit.add_anchor("anchor_muzzle_L", (x, y, z), parent=head)` 添加 Empty 节点 | 运行时 `getObjectByName("anchor_muzzle_L")` 精确获取炮口/尾焰世界坐标 |
| **离线兼容性** | **严禁开启 Draco 压缩**（`kit.export_game_glb()` 默认关闭） | 离线 `GLTFLoader` 零额外 `.wasm` 解码器直接加载 |

### 按游戏内屏幕尺寸推演预算（核心防浪费铁律）

**先算屏幕占比，再定面数与贴图——游戏实机镜头下看不见的精细结构（微倒角、铆钉、座舱内构、2K 涂装文字）纯属浪费算力、包体与开发轮次。**

开工写 `build_*.py` 前，先根据 `docs/PRD.md` 的实机镜头参数（相机距离 `D`、垂直视野角 `FOV`）和单位米制尺寸 `S`，估算该模型在 1080p 画面中的屏高占比 `R` 与约略像素高度，并写入 `docs/assets-plan.md`：

- 估算公式：`R ≈ S / (2 * D * tan(FOV / 2))`；1080p 屏幕约占像素 `px ≈ R * 1080`。
- 若镜头为俯角 `θ`（如 45°–70° 俯视角），对扁平/水平展开的载具，直接以相机视线方向可见最大投影跨度作为 `S`。

按 `R` 严格分四档控制面数、结构粒度与贴图：

| 档位 | 游戏内屏高占比 `R`（1080p 约像素） | 典型示例 | 三角面预算 | 单 `.glb` 体积 | 结构粒度与材质/贴图策略 |
|---|---|---|---:|---:|---|
| **S 微小单位** | `< 4%`（`< 45 px`） | 小兵群、弹体、拾取物、背景碎石 | **`150 – 450`** | ≤ 0.25 MB | 仅做 3–5 块大剪影体块；**零贴图**，纯 PBR 分色 + 强自发光点缀；可单脚本批量导出多个原型 |
| **M 常规俯视主体** | `4% – 10%`（`45 – 110 px`） | 俯视角射击主角战机、塔防炮塔、常规敌机/机甲 | **`600 – 1,300`** | ≤ 0.5 MB | **强剪影 + 3–5 组核心特征件**（主翼/炮管/座舱罩轮廓/喷口），**严禁堆亚像素微结构**（如舱内座椅/HUD、微铆钉、细碎倒角）；用多套分区 PBR 材质（高光/粗糙度/清漆/自发光）+ 最多共享 1 套现成 CC0 金属贴图，**严禁为 M 档手写自定义 2K 绘纹脚本** |
| **L 中大型焦点** | `10% – 22%`（`110 – 240 px`） | 精英怪、中大型舰船、俯视小 Boss、斜 45° 大型主机 | **`1,400 – 2,400`** | ≤ 1.0 MB | 清晰分层装甲 + 主要轮廓倒角；可复用 1 套 1K CC0 PBR 贴图或轻量 512–1K 涂装图，不抠特写微划痕 |
| **XL 占屏门面 / 近景主角** | `> 22%`（`> 240 px`） | 巨型占屏 Boss、第三人称追尾赛车/机甲、第一人称近景主体 | **`2,400 – 3,800`** | ≤ 1.8 MB | 允许精细硬表面分层、透光座舱内构与 1 套专属 1K PBR 贴图（严控贴图分辨率 ≤ 1K，避免撑爆单文件 HTML 包体） |

### 成本、批量原型与返工止损护栏
- **预算冲突裁决与非阻断校验**：若 `docs/PRD.md` 对某模型写的面数超过上表对应屏幕尺寸档位上限（或任何单模型 > 4,000 面），**一律以本 Skill 上表上限为准自觉降面，绝不照搬 PRD 的超标面数**。调用 `blender_helper.py build` 时传入 **`--tier S|M|L|XL`** 做自动面数/体积告警：若返回 `budget_passed: false`，在唯一一次 v1→v2 返修中顺手减面即可（检查只告警不中断流程，严禁为扣最后几十个面反复返工）。
- **批量轻量原型策略（低成本做出 10+ 种丰富敌人）**：
  - **L/XL 档焦点大件**（巨型 Boss、第三人称近景主角）：单资产独立脚本精做 **1–3 个**；
  - **S/M 档高频单位/敌群原型**（如俯视角射击的 8–14 种基础敌机、炮塔、道具）：**强烈推荐写 1 个批量脚本**（如 `scripts/blender/build_enemies_batch.py`）用参数化几何族分别导出 `enemy_01.glb` … `enemy_12.glb`（每个 `200–700` 面、强剪影差异、纯 PBR 分色 + 预留涂装/发光槽位），再将所有原型横向排成一排渲染 **1 张合集预览图**统一看图验真——可在极少轮次内交付 10+ 独立基础模型，运行期再通过**改尺寸缩放 + 换涂装色/自发光 + 换攻击弹型**低成本衍生出 25–35+ 变体！
- **单模型最多 1 轮返修（`v1 → v2` 即停）**：看四视图预览确认大剪影、比例、朝向（`+Y` 绿条）、贴地与挂点无硬伤后立刻收工；**严禁做 `v3`/`v4` 像素级微调或死抠特写噪点**（批量小单位只需合并做 1 次总览图确认）。
- **合并编辑，严禁碎步 `Edit`**：修改建模脚本时，将同一文件的多处改动合并为 **1–2 次批量编辑或整文件 `Write`**，禁止拆成十几次单行小 `Edit` 反复重传长上下文。
- **脚本归档位置**：建模源码一律用 `Write`/`Edit` 保存在 **`scripts/blender/build_<name>.py`**（位于 `src/` 之外，不进游戏前端包，且保留 100% 可重放源码）。

## 3. Blender 4.x / 5.x 避坑速查（写 `bpy` 前必看）

1. **优先 `import bpy_kit as kit`**（`blender_helper.py` 会自动注入 `PYTHONPATH`），复用已验证的材质、倒角、镜像、布尔、挂点与导出函数，不要反复手写易漂移的样板代码。
2. **禁止使用已移除的旧 API**：
   - 严禁 `export_colors=True`（Blender 5.x 已移除，使用 `kit.export_game_glb()`）；
   - 严禁 `mesh.use_auto_smooth = True`（已移除，使用 `kit.set_shading(obj, "flat" | "smooth" | "auto")`）；
   - 严禁 `BLENDER_EEVEE_NEXT`（Blender 5.x 渲染引擎名已回归 **`BLENDER_EEVEE`** / **`BLENDER_WORKBENCH`**）；
   - `Principled BSDF` 接口名为 `"Base Color"`、`"Metallic"`、`"Roughness"`、`"Emission Color"`、`"Emission Strength"`、`"Coat Weight"`（不要写 `"Emission"` / `"Clearcoat"` / `"Specular"`）；
   - `bpy.ops.object.transform_apply()` 默认 `location=True`，对可动子部件必须显式传 **`location=False`**，否则 Pivot 会全部掉回原点 `(0,0,0)`。
3. **造型工艺要求**：
   - **剪影优先、按档位分配细节**：把面数优先花在游戏实机镜头下最抢眼的外轮廓与大转折面上；仅对 **M 档及以上的主要外轮廓棱线** 加轻量 `kit.add_bevel(obj, width=0.02–0.05, segments=1)`，严禁对小零件或 S 档微小单位批量加倒角/高分段圆柱；
   - 机翼/装甲对称件用 `kit.add_mirror()`；仅在 L/XL 档或实机镜头可见的大口径进气口/炮口凹槽按需用 `kit.apply_boolean()`，避免无意义布尔碎面，同时禁止用未塑形的裸方块堆砌。

## 4. 标准工作流（以跑代审，4 步闭环）

```bash
# 1) 检查本机是否安装 Blender（若 available=false，立即跳过本技能）
python -I .claude/skills/game-blender-modeling/scripts/blender_helper.py check

# 2) 用 Write 创建 scripts/blender/build_<name>.py，然后运行无头导出 + 几何体检 + 2x2 四视图重导入预览
python -I .claude/skills/game-blender-modeling/scripts/blender_helper.py build \
  --script scripts/blender/build_turret.py \
  --out public/assets/models/turret.glb \
  --preview tmp/preview_turret.png
```

3. **看图自审（必须执行，严格止损）**：用 `Read` 打开 `tmp/preview_<name>.png`。四视图布局为 `左上 Hero 3/4 · 右上 正面(+Y) · 左下 侧面 · 右下 顶视`，地面绿色短条指向正前方 `+Y`（Three.js `-Z`）。按该资产在实机中的屏幕尺寸审视：**大剪影有辨识度、部件无浮空/穿模、贴地齐平、面数未超对应档位预算、机头/炮口严格对准绿色前向条**。若存在明显硬伤，合并修改 `scripts/blender/build_<name>.py` 返修 **1 轮（v2）即止步**，严禁陷入 v3/v4 像素级微调。
4. **清理与交接**：`blender_helper.py build` 已自动将产物写入 `public/assets/MANIFEST.json`（`source: "blender-procedural"`）；把每个 `.glb` 的路径、尺寸、可动节点名和 `anchor_*` 写入 `docs/assets-plan.md`，收尾前删除 `tmp/preview_*.png` 临时图。

## 5. 最小可用脚本骨架（`scripts/blender/build_turret.py`）

```python
import bpy
import bpy_kit as kit

def main() -> None:
    kit.reset_scene()
    out_glb = kit.parse_out_arg("public/assets/models/turret.glb")

    mat_armor = kit.make_pbr_material("Armor", (0.20, 0.28, 0.40, 1.0), metallic=0.65, roughness=0.38)
    mat_dark = kit.make_pbr_material("GunMetal", (0.12, 0.14, 0.18, 1.0), metallic=0.85, roughness=0.30)
    mat_glow = kit.make_pbr_material("CoreGlow", (0.10, 0.85, 1.0, 1.0), metallic=0.0, roughness=0.2,
                                     emission_color=(0.10, 0.85, 1.0, 1.0), emission_strength=2.5)

    # 1. Static base resting on Z = 0
    bpy.ops.mesh.primitive_cylinder_add(vertices=8, radius=0.95, depth=0.45, location=(0, 0, 0.225))
    base = bpy.context.active_object
    base.name = "turret_base"
    kit.add_bevel(base, width=0.04, segments=1)
    kit.assign_material(base, mat_armor)
    kit.finalize_object(base, apply_location=False, shading="flat")

    # 2. Articulated rotating head (pivot preserved at Z = 0.65)
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(0, 0, 0.65))
    head = bpy.context.active_object
    head.name = "turret_head"
    head.scale = (0.78, 0.92, 0.42)
    kit.add_bevel(head, width=0.035, segments=1)
    kit.assign_material(head, mat_armor)
    kit.finalize_object(head, apply_location=False, shading="flat")
    kit.parent_keep_transform(head, base)

    # 3. Barrel facing +Y (maps to Three.js -Z forward) + muzzle anchor
    bpy.ops.mesh.primitive_cylinder_add(vertices=10, radius=0.11, depth=1.1, location=(0, 0.85, 0.68), rotation=(1.5708, 0, 0))
    barrel = bpy.context.active_object
    barrel.name = "turret_barrel"
    kit.assign_material(barrel, mat_dark)
    kit.finalize_object(barrel, apply_location=False, shading="flat")
    kit.parent_keep_transform(barrel, head)
    kit.add_anchor("anchor_muzzle", (0.0, 1.42, 0.68), parent=head)

    kit.export_game_glb(out_glb)

if __name__ == "__main__":
    main()
```
