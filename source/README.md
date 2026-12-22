# Aegis Barrage · 星盾弹幕

桌面端 3D 太空弹幕射击。**完整可玩版本**：21–23 分钟单局时间轴、12 种基础敌机 × 4 类变体、3 场小 Boss + 三阶段旗舰「利维坦」、13 张升级卡、4 类环境事件、三档纯数值难度、纯 WebAudio 合成音效与自适应配乐。

`npm run build` 产出的 `dist/index.html` 是**单文件离线可双击**版本（Windows / macOS / Linux 直接双击即玩，无需本地服务器）。

## 运行

```bash
npm install
npm run dev          # 开发服务器
npm run build        # 产出 dist/index.html（约 9.2 MB）
```

### 操作

| 按键 | 功能 |
|---|---|
| `WASD` / 方向键 | 八向移动（屏幕轴对齐） |
| `Shift` | 精准模式 + 判定核显示 |
| — | 主炮自动开火 |
| `1 / 2 / 3` 或鼠标 | 三选一强化 |
| `Esc` / `P` | 暂停 |
| `M` | 静音 |
| `Enter` | 开始 / 结算后重开 |

### URL 参数

- `?seed=123` — 固定模拟种子（可复现整局）
- `?debug=1` / `?qa=1` — 只读探针 `window.__GAME_PROBE__`（`?qa=1` 额外暴露 `window.__aegisQA__` 测试钩子）
- `?showcase=1` — 资产陈列

## 校验

```bash
npm test                                   # 29 项 Vitest（13 张卡逐项实效 + 系统不变量）
npm run sim:audit -- --games 20 --minutes 24   # 300 局无画面平衡审计
npm run build
npm run preview                            # 另开终端
npm run qa:visual -- --url http://127.0.0.1:4173/?qa=1 --out artifacts/playtest
npm run qa:offline                         # 直接用 file:// 打开 dist/index.html
```

实测结果见 `docs/balance.md` 与 `artifacts/`：

- `artifacts/sim-audit/report.json` — 三档难度 × 20 局 idle + 20 局 active
- `artifacts/playtest/report.json` + 5 帧动态序列 — 真机 GPU 截图、屏幕轴、边界、重开残留
- `artifacts/offline/report.json` — `file://` 零 `pageerror` / 零 `console.error` / 零外链 / 零 `fetch()`

## 架构

```
src/
  sim/            纯 TypeScript 模拟层（零 three / DOM / Math.random）
    config.ts     全部数值唯一数据源：相机、敌机表、Boss 表、13 卡、时间轴、环境事件
    world.ts      GameWorld：60 Hz 固定步长、可设种子 PRNG、全部战斗逻辑
    view.ts       与 Three.js 相机完全一致的投影 / 活动边界推导
    prng.ts       sfc/xorshift 可设种子随机数
  render/         3D 渲染层
    game-renderer.ts  GLB 实例化、变体涂装、Boss 分件、弹幕/粒子/光束/水雷/重力井
    asset-loader.ts   GLB / HDRI 解析（构建期内联，运行时零 fetch）
    background.ts     三层视差星云与星尘（全部沿 +Z 卷动）
    vfx.ts            实例化弹幕、粒子场、导弹飘带
  audio.ts        纯 WebAudio：12 类音效 + 3 层自适应配乐
  ui.ts           7 态 UI、HUD、合并伤害飘字、Boss 血条
  main.ts         状态机、固定步长累加器、顿帧/慢动作、事件驱动反馈
scripts/
  sim-audit.ts    无画面批量平衡审计（idle / active × 三档 × 四构筑）
  bot.ts          审计用 active 策略机器人（前瞻弹道打分 + 构筑优先级）
  playtest-probe.mjs  真机 GPU Playwright 探针（截帧、动态条、边界、重开）
  validate-offline.mjs file:// 单文件离线校验
  blender/        22 件原创低模的可重放建模脚本
```

### 设计要点

- **单一数据源**：所有血量 / 伤害 / 射速 / 冷却 / 时间轴 / 升级倍率收敛在 `src/sim/config.ts`；渲染层与 UI 零硬编码。
- **确定性**：`src/sim/` 无 `Math.random()`，全部走可设种子 PRNG；`world.reset(seed, difficulty)` 清空全部实体与计时器，连续重开 10 局零残留（离线校验已覆盖）。
- **真实活动边界**：由相机视锥与战斗平面求交推导（`src/sim/view.ts`），玩家投影可达 X ∈ [2.2%, 97.8%]、Y ∈ [8.3%, 96.9%]，无中央方框。
- **扫掠碰撞**：主炮弹速 70 m/s、单步位移 1.17 m，故使用「线段 vs 圆」扫掠判定，避免子弹穿过小目标。
- **防白开水**：三档挂机胜率 0%、中位存活 17.5–25.6 s，active 胜率严格单调递减（75.0% / 57.5% / 11.3%），敌方开火率 84–97%，`offscreenShots = 0`。

## 资产

22 件原创 Blender 低模 + Poly Haven 1K CC0 HDRI + AmbientCG `Metal049A` 1K CC0 PBR 四贴图，共 27 文件 / 6.32 MB / 24,666 三角面。来源、许可、SHA256 见 `public/assets/MANIFEST.json`；尺寸推演、包围盒、面数、挂点见 `docs/assets-plan.md`。
