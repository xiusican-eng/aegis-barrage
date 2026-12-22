---
name: game-core-build
description: "Core 3D Web game engineering: strict sim/render separation, responsive controls & game feel (juice), procedural WebAudio SFX/adaptive BGM, crisp desktop 7-state UI, zero-leak restarts, and clean static Vite builds."
---

# Game Core Build（核心玩法、手感、音效与 UI 完整工程）

本技能负责把 `docs/PRD.md` 与 LookDev 视觉原型扩展为**完整可玩、手感爽快、零崩溃、零泄漏**的正式桌面端 3D Web 游戏。

## 1. 架构与确定性铁律

- **`src/sim/` 纯净隔离**：零 `three` 导入、零 DOM 访问、零 `Math.random()`；统一用可设种子 PRNG（如 `sfc32` / `mulberry32`）和 `60Hz` 固定步长，保证可以在 Node 中每秒跑完几十局无画面模拟。
- **单一数据源**：所有血量、伤害、射速、冷却、波次、升级倍率及**基础模型 × 变体（尺寸/涂装/攻击形式/数值）复用表**统一收敛在 `src/sim/config.ts`，不得散落在渲染层或 UI 层硬编码。
- **视口真实活动边界（零隐形空气墙）**：固定视口推进类玩法中，玩家可移动边界必须由当前相机透视投影到战斗平面的真实可见范围推导（仅留 3%–5% 防裁切安全边距与紧凑 HUD 避让），严禁硬编码小于可见屏幕的隐形活动框。
- **全增益/技能行为完备与立即可见（防“选了像没生效”）**：
  - 每次选完主动/周期触发类增益（如追踪导弹、环绕僚机、自动炮台、护盾脉冲）并关闭升级弹窗后，立即将该能力的初始冷却压缩至 **`≤ 0.35s`**，让玩家第一时间肉眼确认新能力触发；
  - 索敌类能力（如追踪导弹、链式闪电、自动副炮）**必须同时把普通敌人、精英与多阶段 Boss（含可摧毁子模块）都纳入有效目标池**，严禁遗漏 Boss 导致决战期失效；
  - 特殊弹种（尤其是追踪导弹）在渲染层必须拥有**高辨识度独立外观/色相 + 持续弯曲尾迹（Ribbon 或密集尾烟粒子）**，绝不能复用普通子弹造型导致玩家肉眼分辨不出是否在追踪；
  - **Vitest 逐项实效单测铁律**：技能/增益表里的**每一项升级卡**都必须有对应的自动化单测，装配该升级后运行模拟并断言其真实生效（例如：追踪导弹必须实际生成投射物、在侧前方敌机存在时**航向角真实偏转并命中造成伤害**、且在仅剩 Boss 时也能锁定 Boss）。
- **彻底零泄漏重开**：`world.reset(seed, difficulty)` 必须清空全部实体、子弹、粒子/拖尾历史点、计时器、Boss 血条与音频强度状态，支持连续重开 10 局不残留任何上一局状态。

## 2. 打击感（Juice）与反馈层次

- **微顿帧与慢动作**：仅缩放逻辑步长累加器，粒子与相机震动仍按真实墙钟时间运行（精英击杀 45–60ms 顿帧、Boss 阶段切换 80ms 顿帧、Boss 击杀 0.6s 慢动作结束后再弹结算）。
- **带预算的 Trauma² 震屏**：普通小击杀使用限流小桶（避免满屏击杀把画面震吐），受击/盾破/Boss 大招给清脆有分量的单次冲击。
- **受击闪白上限**：共享材质 uniform/实例属性实现闪白，普通单位 `≤ 0.75`，大型/Boss `≤ 0.25`，避免持续受击变成一团白。
- **后处理外合并飘字**：DOM Overlay 绘制伤害/暴击/连击数字，按目标与邻近位置在 0.25s 内合并累加，避免同屏叠成一团。

## 3. 纯 WebAudio 合成音效与自适应配乐

- 首次用户交互解锁 `AudioContext`，支持 `M` 键静音与音量设置、暂停时主音乐低通滤波压低音量。
- **声源池 + 节流**：高频事件（开火/命中/拾取）必须按最小间隔节流，主总线接 `DynamicsCompressorNode` 防止多音叠加削波破音。
- **情绪反馈**：至少 8 类辨识度清晰的合成音效（开火、命中/暴击、爆炸、五声音阶连拾、升级、冲刺/技能、预警警报、受击/破盾）+ 3 档情绪递进的自适应电子配乐（标题/常规战斗/Boss 高潮）。

## 4. 桌面端 7 态 UI 与引导

- 状态机完整闭环：`title`（标题 + 难度选择 + 本地最高纪录）→ `playing`（紧凑不遮视野的 HUD + 前 15 秒轻量操控目标提示）→ `upgrade/modal`（显式高对比遮罩 `alpha ≥ 0.78`、`300ms` 防误触、背景 HUD 设 `inert`、关闭后 `0.5s` 保护无敌）→ `paused`（`Esc`/`P` 暂停、静音、重开、回标题）→ `ending` → `victory` / `gameover`（战绩统计、`localStorage` 最高纪录、按 `Enter` 一键重开）。
- 提供 `?seed=`（固定种子）与 `?debug=1`（仅测试时开启的只读状态探针 `window.__GAME_PROBE__`，默认普通入口不暴露作弊写接口）。

## 5. 跨平台真·单文件双击 HTML 构建标准（Windows / macOS / Linux 零命令行即玩）

- **目标**：`npm run build` 产出的 `dist/index.html` 必须是**真正可双击 `file://` 直接在 Chrome / Edge / Safari 运行的独立单文件 HTML**，无需本地 HTTP 服务器，零外链 CDN、零 CORS 报错、零白屏。
- **实现配方（开发期读独立文件，构建期全内联）**：
  1. 安装 `vite-plugin-singlefile`，并在 `vite.config.ts` 中启用 `viteSingleFile()` 与 `base: './'`；
  2. 在 `vite.config.ts` 增加一个轻量虚拟模块插件 `virtual:embedded-assets`：
     - 开发模式（`command === 'serve'`）导出空对象 `export default {}`，开发时照常直读 `public/assets/` 零开销；
     - 生产构建（`command === 'build'`）递归读取 `public/assets/` 下的 `.glb`/`.gltf`/`.hdr`/`.jpg`/`.jpeg`/`.png`/`.webp`，按相对路径（如 `assets/models/hero.glb`）打包为 `{ mime, base64 }` 映射表内联进 bundle，并设置 `build.copyPublicDir = false` 避免在 `dist/` 重复输出未引用的散落资产。
  3. 在 `src/render/asset-loader.ts` 中统一封装资产读取：
     - 先查 `embeddedAssets[relPath]`：命中时在内存中把 base64 解码为 `Uint8Array`/`ArrayBuffer`（直接喂给 `GLTFLoader.parse()`）或临时 `URL.createObjectURL(new Blob(...))`（喂给 `RGBELoader` / `TextureLoader`，加载完释放），**彻底消除运行时 `fetch()`，完美绕过浏览器 `file://` CORS 限制**；
     - 未命中（开发模式）则回退正常 URL 加载。
- **构建与 `file://` 双击硬验证**：
  - 每次里程碑结束跑通 `npx tsc --noEmit`、`npx vitest run` 与 `npm run build`；
  - 最终交付前，必须用 Playwright / 无头 Chrome 直接打开 **`file:///<绝对路径>/dist/index.html`**（不启本地服务器）验证零 `pageerror`、零 `console.error`、Canvas 正常渲染 3D 画面。
