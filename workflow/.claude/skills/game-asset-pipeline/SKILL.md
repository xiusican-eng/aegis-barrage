---
name: game-asset-pipeline
description: "Discover, acquire, generate, inspect, and localize CC0 3D models (GLB/GLTF), PBR textures, and HDRIs during game production via open asset catalogs or optional Tripo3D/Meshy APIs, with automated provenance manifest and geometry audit."
---

# 3D Game Asset Pipeline（外部 3D 模型与贴图获取/生成管线）

纯代码拼 `BoxGeometry` 很难做出精致的主角载具、角色、Boss 与材质细节。本技能指导你在**游戏制作过程中**（推荐派发给专职素材 Subagent 执行）自主检索、下载或生成合法的 3D 模型（`.glb`/`.gltf`）、PBR 贴图与环境贴图，本地化打包进 `public/assets/` 并做几何与尺寸校验。

> **合规铁律**：所有素材必须在本次制作流程中现场检索/生成并记录到 `public/assets/MANIFEST.json`（含来源 URL、许可证、SHA256）；只使用 **CC0 / 开源许可** 公开资源或用户环境已配置的合法生成 API；下载后全部存放在本地 `public/assets/`，**游戏运行时严禁外链任何远程 URL**。

## 1. 可用素材渠道与内置辅助脚本

使用项目自带的开源辅助脚本（`python -I .claude/skills/game-asset-pipeline/scripts/asset_helper.py`）：

| 渠道 | 适用资产类型 | 命令示例 | 许可证 |
|---|---|---|---|
| **Tripo3D P1（主力低模生成）** | 风格统一的 **Low-Poly PBR `.glb`** 主角、载具、敌机、炮塔、Boss（原生低模 `P1-20260311`，内置面数上限控制与自动几何体检） | 先跑 `check-gen-apis` 确认 `tripo3d: true`；然后调用 `tripo-generate --prompt "<low-poly 英文提示>" --face-limit 2000 --out public/assets/models/hero.glb`（若有概念参考图可用 `tripo-image-to-model`） | 用户生成 |
| **Poly Haven API（免费 CC0）** | 真实 1K **HDRI 环境光贴图**（夜空/棚拍/户外 IBL）、补充 3D 静态场景道具与 PBR 材质 | `search-polyhaven --type hdris --query night` / `download-polyhaven --id moonless_golf --type hdris --res 1k --out public/assets/hdri` | CC0 |
| **AmbientCG API v2（免费 CC0）** | 2,000+ 套真实 1K PBR 金属装甲/岩石/地面/科技面板 4 贴图套装（Color + NormalGL + Roughness + Metalness） | `search-ambientcg --query metal --limit 10` / `download-ambientcg --id Metal064 --res 1K-JPG --out public/assets/textures` | CC0 |
| **Blender 离线低模（按需，免费）** | 无匹配 CC0 且未开付费 API（或需要**可动分件炮塔/机甲/载具/Hero 硬表面低模**）时按需启用，详见 `.claude/skills/game-blender-modeling/SKILL.md` | `python -I .claude/skills/game-blender-modeling/scripts/blender_helper.py check` 后按需 `build --preview` | 项目原创 |
| **Meshy API（备选）** | 需要风格化替代或后续角色拓展时的备选生成通道（支持 `MESHY_API_KEY`） | `meshy-generate --prompt "<英文提示>" --face-limit 2500 --out public/assets/models/unit.glb` | 用户生成 |
| **公开 CC0 直链** | 开放仓库公开直链（如 Khronos glTF-Sample-Assets、开源 CC0 模型直链） | `download-url --url <cc0_direct_url> --out public/assets/models/<name>.glb --license CC0` | CC0 / MIT |

## 2. 按屏幕尺寸推演面数与画风统一配方（必读）

网页 Three.js 游戏主打**精致 Low-Poly**，**所有模型的面数与贴图规格必须先按“在实机镜头中的屏高占比 `R ≈ S / (2 * D * tan(FOV / 2))`”推演估算，严禁给实机视野里很小的主角或小兵堆砌不可见的精细结构与高分贴图**（无论走 Tripo3D `--face-limit` 还是 Blender 建模均适用）：

| 屏幕尺寸档位 | 实机屏高占比 `R`（1080p 约像素） | 典型资产示例 | 推荐面数 / `--face-limit` | 体积目标 |
|---|---|---|---:|---:|
| **S 微小单位** | `< 4%`（`< 45 px`） | 普通小兵群、轻型无人机、道具/拾取物、场景碎石 | `300` – `600`（Blender 可压至 `150–450`） | ≤ 0.3 MB |
| **M 常规俯视主体** | `4% – 10%`（`45 – 110 px`） | 俯视角主角载具、友军僚机、防御塔、常规敌机 | `700` – `1400`（强剪影 + 纯 PBR 分色，禁堆亚像素细节与定制 2K 贴图） | ≤ 0.6 MB |
| **L 中大型焦点** | `10% – 22%`（`110 – 240 px`） | 精英怪、中大型战舰、俯视小 Boss、斜 45° 大型单位 | `1400` – `2400` | ≤ 1.2 MB |
| **XL 占屏门面 / 近景主角** | `> 22%`（`> 240 px`） | 巨型占屏 Boss、核心主基地、第三人称追尾近景载具 | `2400` – `3800` | ≤ 2.0 MB |

**画风统一提示词模板（同一游戏内必须共享同一前缀与材质词）**：
- 英文 Prompt 结构：`stylized low-poly game asset, crisp faceted silhouette, clean flat-shaded PBR metal armor, <主题与配色>, single isolated object, no base, no pedestal, no floating debris, symmetrical, front-facing`
- 负向约束（`--negative-prompt`）：`pedestal, ground plane, base stand, blurry, realistic photo, text, watermark, multiple objects`
- **禁止**在同款游戏里把“写实高模”和“卡通低模”混在一起；子弹、激光、尾焰、冲击波、护盾等高频发光元素仍用程序化几何 + HDR 自发光材质实现，不调 3D 生成 API。

## 3. 专职素材 Subagent 标准工作流（强烈推荐拆给子代理）

主 Agent 给出 `docs/PRD.md` 的资产清单后，素材 Subagent 执行以下 5 步：

1. **先查可用渠道**：跑 `check-gen-apis`：
   - 若 `tripo3d: true`：用 `tripo-generate`（默认 `P1-20260311` + 按上表锁 `--face-limit`）依次生成核心 Low-Poly `.glb`（通常 4–7 个核心模型即可支撑完整游戏，避免无节制生成）；若某资产属于需要**独立旋转炮塔/关节分件**的硬表面机械，也可按需改用 Blender 导出分件 `.glb`。同时用 `search-polyhaven` / `search-ambientcg` 拉取 1 张 1K HDRI 与 1–2 套 1K PBR 地面/金属贴图。
   - 若未配置生成 Key：先用 Poly Haven / AmbientCG 拉取真实 HDRI 与 PBR 贴图（及合拍的写实静态 CC0 模型）；对缺少 CC0 模型的 **Hero 主角/载具/防御塔/Boss、可动分件机械或高复用低模原型**，按需阅读并调用 `.claude/skills/game-blender-modeling/SKILL.md` 无头生成 `.glb`（若本机无 Blender 或资产本身极简，则跳过并用多部件程序化几何 + 真实 PBR 贴图兜底，禁止裸 `BoxGeometry` 凑数）。
2. **本地化整理**：把选中的 `.glb`/`.gltf`、`.hdr` 和 1K PBR 贴图整理到 `public/assets/models/`、`public/assets/textures/`、`public/assets/hdri/`，删除未用冗余文件（单游戏素材总大小建议 ≤ 12 MB）。
3. **几何体检（必须跑！）**：`tripo-generate` 会自动输出 `glb_stats`；对其余来源的 `.glb`/`.gltf` 运行：
   ```bash
   python -I .claude/skills/game-asset-pipeline/scripts/asset_helper.py inspect-glb --file public/assets/models/<name>.glb
   ```
   记录每个模型的原始尺寸 `[width, height, depth]`、中心偏移、面数、材质数和动画列表，写入 `docs/assets-plan.md`！
4. **记录统一归一化参数**：
   - 在 `src/render/asset-loader.ts` 中封装统一的 `loadNormalizedModel(url, targetSize, yawOffsetRad)`：
     - 自动把加载的 `gltf.scene` 按包围盒底部/质心归零，缩放到 PRD 约定的世界米制尺寸；
     - 统一旋转使其**局部机头/正前方严格朝向 `-Z`**（或场景统一前向轴），并挂接 `anchor_nose`、`anchor_tail`、`anchor_muzzles` 挂点，确保后续尾焰、子弹、朝向 100% 吻合；
     - 对加载的 PBR 材质统一校准 `envMapIntensity`、补强阵营自发光点缀色（如给 CC0 通用飞船叠加青色己方能量条或红色敌方发光核，立刻实现阵营一眼区分！）。
5. **程序化高质量兜底**：若某些特定变体（如巨型多阶段 Boss 模块或特效几何）在公开库中没有合适匹配且未配置付费 3D 生成 Key，则在 `docs/assets-plan.md` 明确标注，采用“下载的精细组件组合 + 真实 AmbientCG PBR 贴图 + 多层发光结构”精细构建，绝不用裸 `BoxGeometry` 凑数。

## 4. 交付检查

- `public/assets/MANIFEST.json` 存在且记录了每个外部文件的 `path`、`source_url`、`license`、`sha256`；
- `docs/assets-plan.md` 写明每个游戏实体的资产路径、原始包围盒、归一化缩放因子、前向修正角与挂点坐标；
- 所有素材均可经本地 Vite 静态路径 `./assets/...` 零报错加载（无 404、无跨域外链）。
