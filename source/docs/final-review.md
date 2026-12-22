# 《Aegis Barrage · 星盾弹幕》独立整游终审报告

> 审者：独立整游终审 QA（`game-final-review`）· 2026-11-27 · 依据 `docs/user-request.txt` + `docs/PRD.md` v1.0 + `docs/balance.md`
> 对象：`dist/index.html`（9,186,464 B，构建于 13:55，比全部 `src/` 文件新，与源码同步）· 分支 `feat/lookdev-vertical-slice` @ `f482f01`
> 方式：查码（两个独立只读审查 + 主审复核）、复跑 `npm test` / `npm run sim:audit`（300 局）、Windows 11 + Chrome headless 以 `file://` 直开 `dist/index.html` 真机验收（1 次综合脚本 + 1 次聚焦复现）。**未修改任何源码 / 资产 / 构建产物 / PRD**；`artifacts/sim-audit/report.json` 在复跑后已原样恢复。

## 0. 裁决：**NEEDS_REVISION**

整体印象：这是一款**底子很好、前 16 分钟 genuinely 好玩**的作品——固定前向推进 + 全视口走位严格按 PRD 落实，12 种敌机原型 / 精英 / Mk.II / 3 场小 Boss / 三阶段利维坦 / 4 类环境事件全部真实接入刷怪表，13 张卡全部有真实机制与独立单测，三档难度确为纯数值梯度且 300 局模拟七项门禁全过，`file://` 双击直开零报错零外链、61 fps。画面色相纪律（冷 = 我方、暖 = 敌方、金 = 奖励、青绿 = 导弹）清晰，导弹飘带尾迹一眼可辨。

但有一条**致命阻断**：**16:00 第三场小 Boss「双子无畏」一刷出就因模型键缺失抛出未捕获异常，渲染主循环当场死亡、画面永久冻结**。这意味着任何真实玩家都**不可能打到利维坦、不可能通关**——项目的 Vitest、300 局 `sim:audit` 都是纯模拟层，两套真机探针又只刷过 `dreadnought` / `leviathan`，所以全程漏检。另有重力井事件实际无效、14:00 重型变体永不生成、主炮开火完全无声三项功能性缺陷需一并返修。

## 1. 必改清单（阻断，按严重度排序）

### QA-01 · CRITICAL · 双子无畏刷出即崩溃，主循环冻结，无人能通关
- **维度**：prd_feature_fidelity / offline_singlefile_delivery
- **位置**：`src/render/game-renderer.ts:608-609`（`const modelName = boss.kind as ModelName; this.createShip(modelName…)`）、`:468-470`（`createShip` 对缺失模型直接 `throw`）、`:190-195`（模型表以 `Object.values(MODEL_FILES)` 建键）、`:36-42`（`MODEL_FILES.twin = 'dreadnought'`——`twin` 只是键不是值）
- **根因**：`this.models` 的键是去重后的文件名集合（`dreadnought` 只出现一次），`'twin'` 永远不在其中 → `models.get('twin')` 为 `undefined` → `throw new Error('Model not loaded: twin')`。异常发生在 rAF 回调里，`requestAnimationFrame(frame)` 不再被执行。
- **真机复现**（`tmp/final-review/offline-check-2.mjs`，`file:///…/dist/index.html?qa=1&seed=20261127`）：`__aegisQA__.spawnBoss('twin')` 后立即 `pageerror: Error: Model not loaded: twin`；随后 1 s 内 `world.time` 推进 **0.00 s**（`mode` 仍为 `playing`、HP 持续回满），画面冻结在 00:06、横幅「双子无畏 进入战场」挂着（截图 `C3-twin-forced.png`）。模拟层 `TIMELINE` 在 t = 960 s 调用同一个 `spawnBoss('twin')`，因此**所有抵达 16:00 的真实局必然冻结**。
- **为何漏检**：`tests/*.test.ts` 与 `scripts/sim-audit.ts` 不经过渲染层；`scripts/playtest-probe.mjs:321/339` 与 `scripts/validate-offline.mjs` 只刷 `dreadnought` / `leviathan`；`grep -rn "'twin'" tests scripts` 为空。
- **修复方向**：① `updateBosses` 中 `const modelName = boss.kind === 'twin' ? 'dreadnought' : boss.kind`（并按 PRD §3.2 给双子 Mk.II 涂装），或改为经 `MODEL_FILES[boss.kind]` 解析文件名；② 在 `playtest_probe.mjs` 增加 `spawnBoss('twin')` 步骤并断言 `pageerror === 0` 且 `world.time` 在 1 s 内推进 ≥ 0.9；③ 验收：真机从 `seekBoss(959.5)` 走自然时间轴刷出双子，连续 10 s 无报错、时钟持续推进。

### QA-02 · HIGH · 重力井环境事件实际无效（PRD §3.6 功能失效）
- **维度**：prd_feature_fidelity · **位置**：`src/sim/world.ts:403-426`
- **问题**：`updatePlayer` 先 `moveToward(vx, tx, a·dt)` 把速度拉回输入目标（150 / 180 m/s²），再 `vx += g·dt`（g ≤ 4 m/s² → 每帧 0.067 m/s），下一帧又被 `moveToward` 抹平；有效位移只剩单帧积分 ≈ **0.07 m/s**，比设计的 4 m/s² 拉拽弱约 60 倍。青紫漩涡 Shader + 吸入粒子照常显示，但玩家在 8 m 半径内几乎感受不到任何拉力——视觉与玩法脱节。
- **修复方向**：把重力作为独立分量（在 `moveToward` 之前累加且不让 `moveToward` 抹掉，或直接对位置二阶积分 `x += g·dt²`）；补 Vitest：静止玩家在井心 4 m 处 1 s 内被拉动 ≥ 2 m。

### QA-03 · MEDIUM · 14:00 起重型变体 Hornet / Raptor 永不生成（PRD §3.2 / §3.4）
- **维度**：prd_feature_fidelity · **位置**：`src/sim/world.ts:716`、`src/sim/config.ts:578-583`
- **问题**：`heavy` 变体只在环境刷怪波中当 `kind === 'wasp' || 'razor'` 时以 24% 概率套用，但 `heavyActive` 在 t ≥ 840 s 才开启，此时 act 2 / 3 的 `AMBIENT_POOLS` 为 `[helix, crab, wraith, bulwark, manta, sower, lancer]` / `[crab, helix, bulwark, serpent, carrier, manta, lancer, wraith]`——不含 wasp / razor；脚本波全部显式传 `standard / elite / mk2`。`HEAVY_KINDS`、`VARIANTS.heavy` 为死配置，整局不存在这两种敌机。
- **修复方向**：14:00 后向 act 2 / 3 环境池加入 wasp / razor（或让脚本波在 `heavyActive` 后按概率套用 heavy）；`sim:audit` 增加各 variant 出现次数门禁。

### QA-04 · MEDIUM · 主炮开火完全无声（PRD §5.5 首条；用户原话「科幻打击音效都做得爽快一点」）
- **维度**：visual_motion_and_readability · **位置**：`src/audio.ts:148`（`shot()` 已实现）、`src/main.ts`（调用列表中无 `shot`）
- **问题**：`grep -oE "audio\.[a-zA-Z]+\(" src/main.ts` 共 16 种调用，无 `audio.shot(`；主炮 6.5 轮/s 持续开火零音效，「打击感」只剩命中 tick。其余 15 类音效（命中 / 暴击 / 爆炸 / 拾取 / 升级 / 导弹 / 脉冲 / 受击 / 拦截 / 擦弹 / 警报 / Boss 入场 / 胜负 / UI）均已接线。
- **修复方向**：在主炮齐射事件处调用 `audio.shot()`（保留其内部节流），避免每发触发。

### QA-05 · MEDIUM · 无畏级 / 双子无畏被毁炮塔模型不消失（穿帮）
- **维度**：visual_motion_and_readability · **位置**：`src/render/game-renderer.ts:620-632`、`:649`
- **问题**：`bossPartNodes` 只在 `boss.kind === 'hive_lord'` 与 `'leviathan'` 两个分支登记，dreadnought / twin 的 `turret_L / turret_R` 节点从未登记，`part.alive === false` 时找不到节点可隐藏。玩家按设计「先拆炮塔」后炮塔仍完整显示并继续朝玩家开火姿态，只有底部血条文字变化。
- **修复方向**：对所有带 `parts` 的 Boss 统一按 `BOSS_PART_ANCHORS[part.key]` 登记节点，摧毁时隐藏 + 爆炸 VFX。

### QA-06 · LOW · 远层星云视差两轴反向（PRD §2 背景运动）
- **维度**：visual_motion_and_readability · **位置**：`src/render/background.ts:27`
- **问题**：采样坐标 `vec2(vWorld.x - uPlayerX*0.035, vWorld.z + uTime*3.2)`：固定噪声特征满足 `z = c − 3.2t`，随时间向 −Z（屏幕**上方**）漂移，与中 / 近星层（`:77` `p.z + uTime*uSpeed` → +Z 下落）方向相反；横向 `x = c + 0.035·playerX` 与玩家**同向**而非反向。速度 3.2 m/s、k = 0.035 亦偏离 PRD 的 2 m/s、0.02。
- **修复方向**：改为 `vec2(vWorld.x + uPlayerX*0.02, vWorld.z - uTime*2.0)`；5 帧动态条中标注远层流向核对。

### QA-07 · LOW · 导弹对 Boss 的实效单测为弱通过（PRD §6.2 要求「命中旗舰核心」断言）
- **维度**：upgrade_ability_verification · **位置**：`tests/upgrades.test.ts:200-214`
- **问题**：测试在第 208 行把 Boss 全部 `parts` 置 `alive = false`，只测舰体；`damageDealt > before` 可被主炮命中舰体独立满足，唯一导弹专属断言是 `missilesFired > 0`。未证明导弹命中炮塔节点或核心。（功能本身存在：主审真机实测主炮未对准 Boss 时其血量下降 0.9% ≈ 2 枚 × 45 伤；索敌池代码 `world.ts:1120-1139` 覆盖 `enemies` + `bosses[].parts` + 舰体且无阶段过滤。）
- **修复方向**：测试中清空 `playerBullets` / 把主炮 `fireTimer` 置大，只统计导弹来源伤害，分别断言命中存活炮塔节点与 P3 核心。

## 2. 七维逐项实测证据

### 2.1 PRD 忠实度与操控 / 视口一致性 — **FAIL**（QA-01/02/03）
| 核对项 | 结论 | 证据 |
|---|---|---|
| 固定前向推进、机头朝上、无 360° 掉头 | ✅ | `world.ts:457` 弹道恒 −Z；渲染只写 `rotation.z/x`（`game-renderer.ts:503-504`），玩家 `rotation.y` 从不改写 |
| WASD / 方向键屏幕轴对齐 | ✅ 真机 | D → x 50→68.2%，A → 37.2%，W → y 78→49%，S → 96.9%（`offline-report.json` `partB.direction`） |
| 活动边界贴合视锥、无中央方框 | ✅ 真机 | `view.ts:85-97` 视锥 ∩ Y=0 二分求解；实测可达 X ∈ [7.8%, 97.5%]、Y ∈ [7.7%, 96.9%]，底部略超 PRD 95%（`view.ts:43-44` 高度项缺 COS/SIN 因子，LOW） |
| 12 原型 + 精英 + Mk.II 全部入刷怪表 | ✅ | `ENEMY_DEFS` 12 种均可由 `TIMELINE` / `AMBIENT_POOLS` 刷出；精英 t ≥ 200 s 每 60–90 s；Mk.II t ≥ 620 s |
| 重型变体 Hornet / Raptor | ❌ | QA-03 |
| 3 小 Boss + 三阶段利维坦 | ⚠️ | 模拟层全部接入（dreadnought 300 s / hive_lord 660 s / twin 960 s / leviathan 1200 s，转场 2.5 s、15% 狂暴）；**twin 真机必崩**（QA-01） |
| 4 类环境事件 | ⚠️ | 小行星带 / 陨石雨 / 跃迁门 / 弹幕墙（13:00、17:30）接入；**重力井无效**（QA-02）；PRD 15:00 弹幕墙缺失 |
| 相机 FOV 50° / 65° / D=46 → (0, 41.7, 19.4) | ✅ | `game-renderer.ts:407-412` 与 `view.ts:11-12` 一致，sim / render 共享世界坐标，无镜像补丁 |

### 2.2 全增益 / 技能实效与视觉可读性 — **FAIL（低）**（QA-07）
- `npm test`：**29 / 29 通过**（`upgrades.test.ts` 22 + `world.test.ts` 7，1.0 s）。
- 13 张卡（12 张 PRD 卡 + 第 13 张 `reclaim` 回收协议；PRD §4.3 标题写 13 张但表格只有 12 行）全部在 `world.ts` 有真实机制、在 Vitest 有独立断言：速射 ×1.14ⁿ、分支 +2 路 70%、暴击 +9% ×2.0、穿甲 +1 ×1.08、高能 ×1.16、导弹 2.2 s / 45 / 240°·s / 溅射 2.5 m 50%、僚机 2.6 m / 0.8 s / 6 伤 / 拦截即毁 6 s 重生、装甲 +20 ×0.94ⁿ、修复 35%（<70% 入池）、矢量 ×1.12 +0.05 s、牵引 +2.5 m、脉冲 8 s / 6+3 m / 清弹 / 30 伤、回收 +3 s ×0.4 漂移。
- 首触发：导弹 / 脉冲 `timer = min(timer, 0.2)`（`world.ts:546, 571`）、僚机即时入列（`:549-552`）——均 ≤ 0.35 s ✅。
- 导弹真机：`missiles: 2` 后在飞峰值 2 枚，`C2-missiles.png` 可见青绿纺锤 + 绿色弯曲飘带尾迹，与主炮青白细纺锤色相 / 形状双区分 ✅；Boss 血量在主炮未命中时下降 0.9%（2 枚 × 45）✅。
- 三选一弹窗：纯双击路径 **0:05 真实弹出**（`A3-combat.png`：矢量 / 速射 / 脉冲，`.modal-layer` 背景 `rgba(3,7,16,0.86)` ≥ 0.78 ✅，HUD `inert` ✅，`1/2/3` 或鼠标选卡 ✅）。
- 弱点：QA-07；另 `main.ts:160` 键盘 300 ms 防误触比较的 `upgradeOpenedAt` 从未被赋值（守卫恒通过，LOW）。

### 2.3 防白开水数值与三档纯数值难度 — **PASS**（见 §2.3.1 复跑数据）
- 难度纯度：`world.ts` 全部 19 处 `DIFFICULTY[…]` 读取均为数值乘子；`TIMELINE` / `AMBIENT_POOLS` / `AMBIENT_CADENCE` / 各上限无难度分支 → 三档同屏刷怪 / 波次 / 弹幕**完全一致** ✅。
- 实际难度参数（`config.ts:87-118`）与 PRD §4.5 不同、与 `balance.md` 亦有出入（见 §4），但梯度方向正确、门禁全过。

#### 2.3.1 复跑 `npm run sim:audit -- --games 20 --minutes 24`（三档 × 20 idle + 20 active = 300 局）
复跑结果 `tmp/final-review/report.after.json` 与已提交的 `artifacts/sim-audit/report.json` **逐字节一致**（固定种子可复现），`failures: []`，七项门禁全部通过：

| 难度 | idle 中位存活 | idle 胜率 | active 胜率（目标） | 构筑胜率 风暴/铁壁/导弹/混合 | 中位升级 | 敌方开火率 | 屏外射击 | 峰值 敌/弹 | 失败局中位死亡 |
|---|---:|---:|---:|---|---:|---:|---:|---|---:|
| 简单 CRUISE | 24.6 s（最长 43.8） | 0% | **81.3%**（75–95 ✅） | 95 / 65 / 85 / 80% | 53 | 0.829 | 0 | 25 / 275 | 4.3 min |
| 标准 STANDARD | 21.6 s（最长 40.9） | 0% | **63.7%**（40–65 ✅） | 85 / 45 / 65 / 60% | 54 | 0.855 | 0 | 26 / 284.5 | 7.2 min |
| 困难 INFERNO | 16.4 s（最长 25.1） | 0% | **18.8%**（10–30 ✅） | 60 / 0 / 10 / 5% | 17 | 0.956 | 0 | 22 / 278.5 | 4.5 min |

- 挂机必死 ✅：三档 idle 胜率 0%，中位存活 24.6 / 21.6 / 16.4 s（门槛 < 60 / < 40 / < 40 s）。
- 难度单调 ✅：81.3% > 63.7% > 18.8%，三档同屏敌数 / 弹幕峰值一致（22–26 敌 / 275–285 弹，无难度分支）。
- 敌方开火率 ✅：0.829 / 0.855 / 0.956（门槛 ≥ 0.40），`offscreenShots = 0`。
- Boss 时长（标准）✅：无畏级 33.2 s（168/182 击杀，5 撤离）、蜂巢领主 31.2 s（114/146，29 撤离）、双子无畏 30.6 s（125/133，6 撤离）、利维坦 77.6 s（131/131，0 撤离）——全部在 20–90 / 55–180 s 窗口内，零死锁零崩溃（**模拟层**；真机双子必崩见 QA-01）。
- 全卡覆盖 ✅：13 张卡出现 131–230 次，全部 > 0。
- 升级频率：标准局中位 54 次，高于 PRD 40–50（progress.md 已记为已知取舍）。
- 备注：报告 `medianDps` 字段简单 / 标准为 3091、困难 562，与 PRD DPS 模型（≈ 880–1,500）和利维坦 77.6 s TTK 推算的 ≈ 1,750 DPS 不自洽，疑为统计口径问题，建议核对；`balance.md §3` 表格（88.7 / 62.5 / 18.8%，TTK 38.4 / 36.6 / 31.6 / 81.2 s）已过时。

### 2.4 3D 资产与面数预算 — **PASS**
- `public/assets/`：22 个原创 Blender GLB + Poly Haven 1K CC0 HDRI + AmbientCG `Metal049A` 4 张 1K CC0 JPG，共 **6.04 MB ≤ 12 MB**；`MANIFEST.json` 27 条均含 `source / source_url / license / sha256`，`source_url` 仅作溯源，运行时零引用。
- 面数（直接解析 GLB 二进制统计）：**合计 24,666 三角面**，最高 `leviathan.glb` 3,748 ≤ 4,000 红线；S 档 196–316、M 档 704–1,288、L 档 1,780–2,324，全部落在 PRD §5.3 区间；无 Draco。
- `dist/index.html` 内联全部资产（`data:model/gltf-binary`、`data:application/octet-stream`、HDR data URI），HTML 内残留的 `"assets/models/*.glb` 字串仅为虚拟模块映射键；`dist/assets/` 为 Vite 原样复制的 `public/`，未被引用，可删可留。

### 2.5 实机画面、运动感与弹幕可读性 — **FAIL**（QA-04/05/06）
- 真机 1600×900：标题页（三档难度 / 本机纪录 / 音量 / 操控提示 / 资产陈列入口）、战斗 HUD（左上 HP、右上材料进度、左下分数 / 擦弹 / 击杀、强化图标行、顶部时钟 + 幕段、右下 THREAT）、暂停面板（`TACTICAL HOLD`，时间冻结，`C1-pause.png`）、三选一、结算（`09-victory.png`）布局清爽无重叠裁切 ✅。
- 色相纪律 ✅：我方白芯青光、敌弹橙菱（瞄准）/ 品红球（环）/ 紫球（等离子）/ 红光束、材料金色细长菱晶、导弹青绿 + 绿飘带（`B5-restart-clean.png`、`C2-missiles.png`）。同屏 12–26 敌 / 250+ 弹仍可辨。
- 5 帧动态条（`artifacts/playtest/03-motion-strip.png`、`07-boss-motion-strip.png`）：弹幕沿 +Z 下压、僚机 / 尾焰挂点对齐、Boss 横移与弹幕墙下压可见 ✅；远层星云反向（QA-06）在静帧不可辨，由源码确认。
- 偏差：主炮无声（QA-04）、被毁炮塔不消失（QA-05）、弹幕墙用 `BoxGeometry(0.46³)` 立方体而非 PRD 橙色菱弹（`game-renderer.ts:158`）、Boss 血条在底部（`style.css:63-64`，PRD 为顶部）、利维坦 P3 长枪为紫色四面体（PRD 红色）、敌机 / Boss 尾焰**粒子**从机头侧发出（`:562`、`:654`）。

### 2.6 跨平台单文件 `file://` 离线交付 — **PASS**（QA-01 为运行时逻辑崩溃，与交付链无关）
- 纯双击路径（**无查询参数**）：`file:///workspace/.../dist/index.html` 加载 → 0 `console.error` / 0 `console.warning` / 0 `pageerror` / 0 失败请求 / 0 外部请求 / 0 网络 `fetch`（注入拦截器计数）；WebGL 画布正常渲染；点击「开始出击」进入真实战斗（0:04 已 12 hostiles、34 shots）；`window.__GAME_PROBE__` 在无参数时为 `undefined`（调试探针未泄漏）；61 fps。
- 单文件自洽：请求列表仅 `index.html` 自身，无任何 `assets/` 子请求。
- 注：QA-01 的异常在 `?qa=1` 与正式时间轴下均会发生，正式双击局到 16:00 必现 `pageerror` + 冻结。

### 2.7 架构隔离与重开洁净度 — **PASS**
- `src/sim/` 零 `three` / DOM / `Math.random` / `performance` / `Date.now`（grep 仅 2 处英文注释命中）；xorshift32 可设种子 PRNG；60 Hz 固定步长；`prng.ts:23` 使用 `URLSearchParams`（Web 全局，Node 可用，边界项）。
- `world.reset`（`world.ts:252-302`）清空 14 个实体数组、events、`offeredUpgrades`、`upgrades`、`stats`、boss 状态、全部计时器 / 游标 / 乘子并重建 rng；`main.ts:106-107` 重开时清零 hitstop / slowmo；渲染层粒子为环形池。
- 真机连续 3 次 `start()`：enemies / enemyBullets / missiles / drops / allies / bosses 全为 0，HP 100，time ≈ 0.08 s，`B5-restart-clean.png` 无残留血条 / 飘字 / Boss 条（DOM 中 8 个匹配节点为隐藏池化节点）。
- 小瑕疵（不阻断）：导弹 Mesh / 飘带池按增长分配、`resetCombat` 不 `dispose`（每次重开少量 GPU 泄漏）；`?debug=1` 下 `__aegisQA__` 暴露 `start/grant/spawnBoss/seekBoss` 等**可变**钩子（PRD §6.1 写「只读」）。

## 3. 非阻断建议
1. **Boss 血条位置**：PRD §6.1「Boss 期顶部血条」，实现在底部 84%–91% 高度、31%–69% 宽度，正压在玩家默认走位区上沿；建议移到顶部（Boss 入场线上方）或把底板不透明度降到 ≤ 50%，避免 Boss 战遮挡下落弹幕。
2. **快速重开残留结算**：`main.ts:388-391` 死亡后 700 ms 的 `setTimeout` 读取模块级 `world`；若玩家在该窗口内按 Enter（`:149-152` 在 `gameover` 当帧即生效），定时器会对新局调用 `ui.showEnding(world)`，把「战机损毁」结算盖到刚开的局上。建议 `startGame` 中 `clearTimeout` 或闭包捕获 world 并校验 `mode`。
3. **视听润色**：弹幕墙改橙色菱弹；利维坦击杀 0.6 s 慢动作当前不可达（`bossDefeated` 与 `mode='victory'` 同帧，dt 归零；小 Boss 反而吃到慢动作），建议胜利转场延后 0.6 s 播放；结算补「最高连击」（PRD §6.1，当前无 combo 统计）；导弹发射基准角 `-π/2`（`world.ts:1102`）导致每批一律先向左飞再转向，建议朝目标所在侧发射；导弹飘带锥度反向（最旧点最亮、弹头处为零）。
4. **文档与数值同步**：`docs/balance.md` 的「最终实测」表与 Boss HP（利维坦 52k/36k/28k、双子 23k、蜂巢核心 14k）和 `config.ts`（62k/42k/32k、42k×2、20k）及 `report.json` 不一致；三档难度参数（困难 bossHp 1.14 / 弹伤 5.9 / 护甲 3%、标准承伤 1.0）与 balance.md（1.18 / 6.5 / 6% / 0.95）不符；时间轴偏移（Twin 16:00、利维坦 20:00、Mk.II 10:20、跃迁门仅 34 s、重力井 18 s、缺 15:00 弹幕墙）需回写 PRD 或修正。蜂巢领主「10 s 过载」因 `world.ts:1935-1938` 每次命中重置 `overcharge` 实为永久 +25%（利于玩家，建议注明）。

## 4. PRD 偏差登记
**已在 balance.md 记录**：基础敌机 HP ×~1.3–1.9；三档难度整体偏移；`coreGuard 0.35`（PRD 0.2）；利维坦 P1 炮塔存活时舰体 ×0.75；环境补充节奏上调；升级 53 次 vs 40–50。
**已记录但代码已过时**：Bloom 0.38/0.72（progress.md）；balance.md 全部 Boss HP / 难度终值。
**未记录**：QA-01/02/03/04/05/06；Boss 血条位置；弹幕墙几何；P3 长枪颜色；远层星云参数；震屏 0.62 m（PRD ≤ 0.6）；主炮口 ±0.623（PRD ±0.7）；`startZ 12`（PRD 14）；拾取 +5 分 / 部件 +40 分 / 按幕材料加成（PRD 公式外）；跃迁门敌人从屏顶而非门体出现；Boss 撤离 leash 对三只小 Boss 生效；Bulwark 发射器按玩家相对位置分流伤害而非弹道对准；玩家压坡为一阶常速逼近而非二阶弹簧；600 粒子上限未执行（实际 900）；无 `ending` 独立状态（死亡硬冻 700 ms）；`whiteFlash` 死代码；暂停菜单无「静音」项（M 键可用）；音乐无按幕叠层。

## 5. 复现命令与工件
- `npm test` → 29 passed（1.0 s）
- `npm run sim:audit -- --games 20 --minutes 24` → 见 §2.3.1；原报告已从 `tmp/final-review/report.before.json` 恢复，复跑结果存 `tmp/final-review/report.after.json`
- `node tmp/final-review/offline-check.mjs` → `tmp/final-review/offline-report.json` + `A1–A4`、`B1–B5` 截图（纯双击路径 + QA 钩子：方向 / 边界 / 导弹 / 弹窗 / 重开）
- `node tmp/final-review/offline-check-2.mjs` → 暂停 / 幕段标签 / 导弹采样 / **twin 崩溃复现**（`C1–C4` 截图）
- 面数：直接解析 `public/assets/models/*.glb` accessors 统计

## 6. 本次审查未覆盖项（如实声明）
- 未在真机跑完整 21 分钟自然局（QA-01 使 16:00 之后的自然流程不可达；小 Boss / 利维坦以 QA 钩子强刷验证外观与 HUD，机制以源码 + 模拟审计为准）。
- 音频仅查码（16 种 SFX 存在、主炮缺失），未做听感评审；未实测 Firefox / Safari / macOS / Linux。
- 性能仅在本机 Chrome headless 1600×900 测得 61 fps（0:04–0:21 低密度段）；高密度 Boss 战帧率沿用 `balance.md §3.6` 数据未复核。
- 重开残留仅测 3 次（PRD 要求 10 次）；项目自身探针报告 10 次通过。

**返修优先级**：QA-01 → QA-04 → QA-02 → QA-05 → QA-03 → QA-06 → QA-07，随后建议 1–4。返修后需重跑 `npm test`、`npm run sim:audit`、`npm run qa:visual`、`npm run qa:offline`，并在探针中新增 `twin` 刷出 + 自然时间轴到 16:30 的无报错断言。
