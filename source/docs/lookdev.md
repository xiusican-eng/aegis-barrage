# LookDev 验收记录

日期：2026-11-27 · 阶段：高画质渲染管线 + 最小可玩垂直切片

## 实机环境

- Playwright / Chrome / WebGL2
- GPU：`ANGLE (NVIDIA GeForce RTX 4090 D, Direct3D11)`
- 视口：1440×810；主相机：FOV 50°、65° 俯角、D=46 m
- 证据目录：`artifacts/lookdev-final/`
  - `01-title.png`：标题与动态背景
  - `02-playing-start.png`：开局，自机与护盾环始终可见
  - `03-motion-strip.png`：连续 5 帧，左右压坡、背景卷动和弹幕运动
  - `04-combat-active.png`：材料触发的三选一界面
  - `05-showcase.png`：7 个关键模型近景陈列
  - `07-health-alignment.png`：两条受伤敌机血条与实体对齐
- 报告：`artifacts/lookdev-final/report.json`

## 实机结论

1. `D/A/W/S` 屏幕位移符号全部通过，X/Y 变化均大于探针阈值；共享右手坐标，无局部镜像。
2. 5 帧序列中星云与星尘持续运动，横向视差为反向；机头朝屏幕上，尾焰沿 `+Z` 向后。
3. 无中央活动限制方框；主角、敌机、子弹、晶体均为真实 3D 几何。
4. 我方青色细弹、敌方橙/品红弹与金色奖励可区分；HUD 与血条在 Bloom 之后由 DOM 绘制。
5. `offscreenShots=0`；`consoleErrors=[]`、`pageErrors=[]`、`shaderWarnings=[]`。
6. 独立审图后修复：星尘过曝、整机闪烁、弹体白团、展示背景裁切、微型文字对比度。最终采用星尘 360/120、Bloom threshold 0.50 / strength 0.50 / radius 0.45、曝光 1.0；高密度时继续降低 Bloom。
7. 主炮与六类可玩敌机的弹体出生偏移已按 `docs/assets-plan.md` 的实际炮口挂点校准到 `src/sim/config.ts`。

## 离线验收

命令：`npm run build && npm run qa:offline`

- 产物：`dist/index.html`，约 9.09 MB；JS/CSS/22 GLB/HDRI/PBR 全部内联。
- 直接从 `file:///.../dist/index.html?debug=1` 进入战斗。
- `fetchCalls=0`、`externalRequests=[]`、`consoleErrors=[]`、`pageErrors=[]`。
- 报告：`artifacts/offline/report.json`；实机图：`artifacts/offline/01-offline-playing.png`。

## 范围边界

本阶段完成的是可玩垂直切片，不是完整 21 分钟版本：当前实装 6 类敌机行为与 4 种升级效果；22 个模型（含 Carrier、Serpent、小 Boss 与 Leviathan）均已完成资产接入准备。完整 12 敌种、13 卡、环境事件、三小 Boss 与旗舰三阶段在 Core Build 阶段实现。
