---
name: game-lookdev-3d
description: "3D look-development, camera geometry, physically sound background motion/parallax, GLB asset normalization, lighting + PMREM + ACES + calibrated Bloom, and world-space VFX/UI alignment for Three.js games."
---

# 3D LookDev, Lighting & Spatial Craft（3D 视觉定调与空间常识）

本技能解决 3D Web 游戏最常见的视觉翻车：**画面死平无光影、背景不动或跟着主角倒着滑、屏幕中间出现突兀矩形框、尾焰插进机身看不见、子弹/奖励变成平方块、炮台血条与激光起点错位**。

> **必读参考配方**：动手写渲染代码前，先查阅同目录 [references/recipes.md](references/recipes.md)，直接复用经过验证的坐标约定、滚动背景着色器、Bloom 基线、GLB 归一化加载器、尾焰/弹幕/光束与弹簧僚机模板。

## 1. 空间坐标系与镜头铁律（彻底杜绝镜像错位与纸片感）

1. **统一右手坐标系，严禁局部 `MIRROR_X = -1` 补丁**：
   - 规定标准游戏坐标系：**屏幕右 = `+X`，屏幕上/前 = `-Z`，垂直向上 = `+Y`**。
   - 相机置于 `(focusX, height, focusZ + backOffset)` 并 `lookAt(focusX, 0, focusZ)`（无需更改 `camera.up`，默认 `(0, 1, 0)`）。
   - 这样按 `D/→` 增加 `+X` 天然向右移，按 `W/↑` 减小 `-Z` 天然向上/向前移——**`sim/` 与 `render/` 共享完全相同的世界坐标，血条、炮台、子弹、激光永远不会左右镜像反掉！**
2. **默认 60°–70° 轻俯角（禁止无理由 90° 死顶视）**：
   - `camera.position.set(fx, dist * sin(65°), fz + dist * cos(65°))`：既保持俯视射击/策略的清晰视野与零 3D 眩晕，又让每个 3D 模型露出侧面受光面、厚度、座舱高光与立体阴影。
3. **严禁在屏幕中央绘制活动区域矩形框**：
   - 除非题材本身是球场/棋盘，绝不在空旷太空或海面上画一圈发光矩形框限制玩家/僚机；战斗边界靠柔和视口边缘约束，背景自由铺满全屏。
4. **背景运动与视差符号必须符合真实物理**：
   - 固定相机推进类游戏（空战/跑酷/星际突围）：星尘、星云、云层或地面必须**随时间持续沿 `+Z`（屏幕向下）高速/中速卷动**，立刻建立强劲的前进速度感；
   - 玩家横向移动时的背景视差必须是**反方向、弱系数**（如 `offsetX = -playerX * 0.06`，远层更小 `0.02`），**严禁把 `playerX` 正向 1:1 加到星空位置上导致星星粘着主角同步滑动**！

## 2. 光照、材质与 Bloom 黄金基线

1. **三点光 + PMREM 环境贴图**：
   - `HemisphereLight` 保暗部可读 + 暖色主 `DirectionalLight`（随场景覆盖战区）+ 冷/青色轮廓背光 `DirectionalLight` 分离主体与深色背景；
   - 必须通过 `PMREMGenerator` 加载本地 CC0 HDRI 或程序化穹顶环境贴图（`scene.environment`），否则金属与玻璃材质发黑像塑料。
2. **让 Bloom 真正发光，但绝不糊字**：
   - `WebGLRenderer` 开启 `ACESFilmicToneMapping` + `SRGBColorSpace`；`EffectComposer` 使用 `HalfFloatType` + `samples: 4` MSAA；
   - `UnrealBloomPass` 基线：**`threshold = 0.38–0.52`，`strength = 0.55–0.75`，`radius = 0.40–0.50`**，并加入拥挤度动态降泛光（高密度混战时平滑降 `25–35%`）；
   - **禁止把 Bloom 阈值设到 `0.95` 同时又把材质压到 `<= 1.0`**（那等于彻底关闭 Bloom！）；
   - 真正发光的部件（引擎尾焰、子弹核心、能量晶体、核心灯带、激光束）使用 `toneMapped: false` 或 HDR 自发光强度 `1.6–3.5`，普通装甲保持暗色/中等明度，形成极佳的“暗壳亮芯”商业对比。
   - **伤害飘字与世界空间血条在 `EffectComposer` 之后绘制**（DOM Overlay 或独立无 Bloom Overlay 场景），保证文字永远锐利。

## 3. 高表现视觉细节（消灭一切“简陋积木感”）

- **GLB 资产融合**：通过 `asset-loader.ts` 加载本阶段获取的 CC0/生成 `.glb` 资产，按 `docs/assets-plan.md` 归一化尺度与朝向（前向统一 `-Z`），叠加阵营色自发光边缘条/灯效，确保玩家/友军（冷色青蓝/钢白）与敌方（暖色暗红/橙/品红）在默认镜头下 0.2 秒内一眼区分。
- **清晰的尾焰与拖尾**：尾焰锚定在模型尾部 `+Z` 端、**明确向后（`+Z`）延伸 `1.2–2.8m`**（绝不能旋转反了插进机身内部！），随速度脉动并叠加少量粒子拖尾。
- **非方块弹幕与奖励**：
  - 子弹使用拉伸纺锤体/胶囊体 + 亮白内核 + HDR 发光外层（敌弹可用高亮圆球/菱弹与我方细长光束形状彻底区分）；
  - 掉落奖励晶体使用非对称细长菱形（俯视绝不能像正方形！）+ 旋转自发光内核。
- **世界空间对齐铁律**：
  - 模块/精英血条直接读取对应 3D 节点的 `obj.getWorldPosition(v)` 投影到屏幕（或挂在该节点正上方局部坐标），**严禁脱离实体手算偏移**；
  - 激光/射线类攻击必须同时传入 **`(originWorldPos, targetWorldPos)`** 两点计算中点、长度和朝向，确保光束从发射者炮口/核心真实射出！
- **动态生命力**：所有移动单位横移时带自然压坡滚转（±15°–22°）；伴随僚机/友军使用**二阶弹簧阻尼跟随 + 微小盘旋/呼吸摆动**，严禁每帧直接 `ally.x = slot.x` 僵死瞬移！

## 4. LookDev 出口自检（必须看真图 + 动态帧条）

在 `src/render/showcase.ts`（`?showcase=1`）和最小可玩场景中，使用真机 GPU Playwright 运行 `.claude/skills/game-balance-playtest/scripts/playtest_probe.mjs` 拍摄：
1. 资产陈列近景 + 默认游戏镜头全景；
2. **连续 5 帧移动动态拼接条（`motion-strip.png`）**，用 `Read` 肉眼确认：背景确实在向后滚动、星空没有跟着主角跑、屏幕中间没有任何多余方框、飞机尾焰清晰向后喷射、光影与 Bloom 层次到位、控制台与 Shader 零报错。
