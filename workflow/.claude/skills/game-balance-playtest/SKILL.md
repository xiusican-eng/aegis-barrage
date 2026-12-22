---
name: game-balance-playtest
description: "Automated anti-blandness & playability verification: idle-must-lose hard gate, enemy fire pressure audit, 3-difficulty headless batch simulation, and real-GPU Playwright E2E + 5-frame motion-strip capture."
---

# Game Balance & Playtest（防“白开水”数值验证与真机体验体检）

本技能用**客观数据和真实 GPU 浏览器动态采样**把“无聊、挂机也能赢、敌人不开火、画面不动/倒走、操作反向”在交付前全部揪出来并修掉。

## 1. 四项不可妥协的“防白开水”硬门禁（Headless Sim）

编写 `scripts/sim-audit.ts`（在 Node 中直接运行 `src/sim/`，使用 `npm run sim:audit` 执行），覆盖三档难度（各 ≥ 20 局固定种子）与两种纯输入策略（`idle` 完全不操作、`active` 合理走位躲弹拾取选卡）：

1. **铁律 1 — 挂机必死（Anti-Idle-Win Gate）**：
   - 在**任意难度（含简单/标准/困难）**下，**`idle` 策略胜率必须严格 = `0%`**，且中位存活时间 **< 60 秒**（标准/困难 < 40 秒）！
   - 若 `idle` 竟然能赢或硬撑过关，**严禁找借口合理化！** 必须立刻查明根因并修复（典型根因：杀怪直给全额经验、免费满编盾墙+回血、敌弹太稀/伤害太低、护盾回血过快）。
2. **铁律 2 — 敌方真实压迫（Enemy Pressure Gate）**：
   - 统计每局进入屏幕的远程/攻击型敌人中，**在死亡前至少成功开火 1 次的比例必须 ≥ `40%`**（首波以后不应出现“敌人刚过线 0.1 秒就被秒杀、一枪未开”）。
   - 敌人完整进入可见区域后，首次攻击冷却应短于 `0.5s`（蓄力预警类除外），且严禁在屏幕外放冷枪（`offscreenShots === 0`）。
3. **铁律 3 — 纯数值难度梯度单调 & 零崩溃死锁**：
   - 全部模拟局 `crashes === 0`、`nanErrors === 0`、`timeouts === 0`（每局必分胜负）；
   - `active` 策略下三档难度胜率清晰递减且差距明确（如简单 `75%–95%` > 标准 `40%–65%` > 困难 `10%–30%`），且**各难度同屏刷怪数量/波次节奏与画面热闹度保持一致**，仅通过血量、敌人攻击扣血量、双方护甲等纯数值拉开差距（从源头杜绝简单模式变空旷、困难模式怪多送经验倒挂）。
4. **铁律 4 — Boss 与节奏闭环**：
   - Boss 战斗时长落在 PRD 合理区间（通常 `45–110s`），多阶段机制（如拆模块/破盾/躲大招）在真实战斗中均可触达并生效。
5. **铁律 5 — 全增益/技能行为覆盖与视口边界校验**：
   - Vitest 必须逐项验证升级池中**每一个增益/技能的真实机械效果**（如追踪导弹真实生成、真实转向追踪普通敌与 Boss 并造成伤害；分支/射速/暴击/减伤/僚机/回血均有定量断言），严禁出现“配表存在但运行期未触发、只打小怪不打 Boss、或视觉上不可见”的失效增益；
   - 固定视口玩法中，实测连续按住左/右/上/下移动键到达边界时，主角投影点能流畅贴近可视屏幕边缘（如 `X ∈ [3%, 97%]`、`Y ∈ [8%, 95%]`），不存在缩在屏幕中间的隐形空气墙。

## 2. 真机 GPU Playwright 流程与动态序列体检

运行内置通用浏览器探针（`node .claude/skills/game-balance-playtest/scripts/playtest_probe.mjs`）：

```bash
node .claude/skills/game-balance-playtest/scripts/playtest_probe.mjs \
  --url http://127.0.0.1:4173/?qa=1 \
  --out artifacts/playtest \
  --start-selector "[data-testid=start-button]"
```

探针会自动完成并保存证据：
1. **零报错与零 Shader 警告校验**：捕获 `pageerror`、`console.error` 以及 WebGL/Shader 警告；
2. **屏幕投影方向校验**：实际按 `D/A/W/S` 键，验证 `window.__GAME_PROBE__.getState().playerScreen`（真实 3D 节点投影 CSS 像素）严格按“右增 X、左减 X、上减 Y、下增 Y”响应；
3. **静图 + 5 帧动态序列拼接条（`motion-strip.png`）**：在持续按住移动键与战斗过程中，每隔 180ms 连拍 5 帧拼成一张横向对比图，供你和独立视觉评审 Subagent 一眼判断：
   - 背景星空/环境是否在稳定流动？
   - 玩家横移时星空是否反向微动（而不是粘在飞机上同步移）？
   - 尾焰、子弹、僚机弹簧跟随、爆炸粒子是否生动连贯？
   - 血条、炮台与激光起点是否严格对齐？

## 3. 调优收敛纪律

- 每轮调参都记录“改前数据 → 改动原因 → 改后数据”写入 `docs/balance.md`；
- 最多收敛 **3 轮** 调参，避免陷入无限刷种子微调。
