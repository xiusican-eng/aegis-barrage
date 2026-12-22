/**
 * Generic real-GPU Playwright playtest & motion-strip capture probe.
 *
 * Usage:
 *   node .claude/skills/game-balance-playtest/scripts/playtest_probe.mjs \
 *     --url http://127.0.0.1:4173/?qa=1 \
 *     --out artifacts/playtest \
 *     --start-selector "[data-testid=start-button]"
 *
 * Expects optional read-only `window.__GAME_PROBE__.getState()` returning:
 *   { mode, playerScreen: { x, y }, stats?: {...}, render?: {...} }
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

function parseArgs(argv) {
  const out = {
    url: 'http://127.0.0.1:4173/',
    out: 'artifacts/playtest',
    startSelector: '[data-testid=start-button]',
    width: 1280,
    height: 720,
    settleMs: 1200,
    frames: 5,
    frameGapMs: 180,
  };
  for (let i = 2; i < argv.length; i += 1) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === '--url' && v) { out.url = v; i += 1; }
    else if (k === '--out' && v) { out.out = v; i += 1; }
    else if (k === '--start-selector' && v) { out.startSelector = v; i += 1; }
    else if (k === '--width' && v) { out.width = Number(v); i += 1; }
    else if (k === '--height' && v) { out.height = Number(v); i += 1; }
    else if (k === '--frames' && v) { out.frames = Number(v); i += 1; }
    else if (k === '--frame-gap-ms' && v) { out.frameGapMs = Number(v); i += 1; }
  }
  return out;
}

async function loadPlaywright() {
  const require = createRequire(import.meta.url);
  for (const cand of ['playwright', path.resolve(process.cwd(), 'node_modules/playwright')]) {
    try {
      return require(cand);
    } catch {
      // try next
    }
  }
  return await import('playwright');
}

async function launchBrowser(pw) {
  // Prefer system Chrome with real hardware GPU (ANGLE/D3D11 on Windows); fall back cleanly.
  const attempts = [
    { channel: 'chrome', headless: true, args: ['--ignore-gpu-blocklist'] },
    { headless: true, args: ['--ignore-gpu-blocklist'] },
    { headless: true, args: ['--enable-unsafe-swiftshader'] },
  ];
  let lastErr;
  for (const opts of attempts) {
    try {
      return await pw.chromium.launch(opts);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr;
}

async function readProbe(page) {
  return await page.evaluate(() => {
    const p = window.__GAME_PROBE__;
    if (p && typeof p.getState === 'function') return p.getState();
    const q = window.__QA_READONLY__;
    if (q && typeof q.getSnapshot === 'function') return q.getSnapshot();
    return null;
  });
}

async function composeMotionStrip(page, frameBuffers, outPath, frameGapMs = 180, thumbW = 480, thumbH = 270) {
  const dataUrls = frameBuffers.map((buf) => 'data:image/png;base64,' + buf.toString('base64'));
  const stripPage = await page.context().newPage();
  await stripPage.setViewportSize({ width: thumbW * dataUrls.length, height: thumbH + 28 });
  await stripPage.setContent(`
    <html><body style="margin:0;background:#0a0e18;color:#dbe7ff;font-family:monospace;display:flex;">
      ${dataUrls.map((u, idx) => `
        <div style="width:${thumbW}px;border-right:1px solid #2b3a55;box-sizing:border-box;">
          <div style="height:28px;line-height:28px;padding:0 8px;font-size:13px;background:#101828;">Frame ${idx + 1} (+${idx * frameGapMs}ms)</div>
          <img src="${u}" style="width:${thumbW}px;height:${thumbH}px;display:block;object-fit:cover;" />
        </div>
      `).join('')}
    </body></html>
  `);
  await stripPage.screenshot({ path: outPath });
  await stripPage.close();
}

async function main() {
  const args = parseArgs(process.argv);
  fs.mkdirSync(args.out, { recursive: true });
  const pw = await loadPlaywright();
  const browser = await launchBrowser(pw);

  const consoleErrors = [];
  const pageErrors = [];
  const shaderWarnings = [];

  try {
    const context = await browser.newContext({ viewport: { width: args.width, height: args.height } });
    const page = await context.newPage();

    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('console', (msg) => {
      const txt = msg.text();
      if (msg.type() === 'error') consoleErrors.push(txt);
      if (/shader|webgl|gl_error|three\.webglprogram/i.test(txt) && msg.type() !== 'log') {
        shaderWarnings.push(txt);
      }
    });

    await page.goto(args.url, { waitUntil: 'load', timeout: 30000 });
    await page.waitForTimeout(args.settleMs);

    const webglInfo = await page.evaluate(() => {
      const c = document.querySelector('canvas');
      if (!c) return { hasCanvas: false };
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      if (!gl) return { hasCanvas: true, hasWebGL: false };
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return {
        hasCanvas: true,
        hasWebGL: true,
        width: c.width,
        height: c.height,
        renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      };
    });

    await page.screenshot({ path: path.join(args.out, '01-title.png') });

    // Start game via ordinary UI click (prefer visible start button)
    let clicked = false;
    for (const sel of [args.startSelector, `${args.startSelector}:visible`, 'button:visible']) {
      try {
        const loc = page.locator(sel).first();
        if ((await loc.count()) > 0 && (await loc.isVisible())) {
          await loc.click({ timeout: 5000 });
          clicked = true;
          break;
        }
      } catch {
        // try next selector
      }
    }
    if (!clicked) {
      await page.keyboard.press('Enter');
    }
    await page.waitForTimeout(900);
    await page.screenshot({ path: path.join(args.out, '02-playing-start.png') });

    // Screen-space directional control verification (D -> +x, A -> -x, W -> -y, S -> +y)
    const dirResults = {};
    const probes = [
      { key: 'KeyD', axis: 'x', expectSign: +1 },
      { key: 'KeyA', axis: 'x', expectSign: -1 },
      { key: 'KeyW', axis: 'y', expectSign: -1 },
      { key: 'KeyS', axis: 'y', expectSign: +1 },
    ];
    for (const pr of probes) {
      const before = await readProbe(page);
      await page.keyboard.down(pr.key);
      await page.waitForTimeout(320);
      await page.keyboard.up(pr.key);
      await page.waitForTimeout(80);
      const after = await readProbe(page);
      if (before?.playerScreen && after?.playerScreen) {
        const delta = after.playerScreen[pr.axis] - before.playerScreen[pr.axis];
        dirResults[pr.key] = {
          before: before.playerScreen,
          after: after.playerScreen,
          delta: Number(delta.toFixed(2)),
          ok: delta * pr.expectSign > 4,
        };
      } else {
        dirResults[pr.key] = { ok: null, note: 'probe_unavailable' };
      }
    }

    // Capture continuous 5-frame motion strip while actively strafing right then left
    const motionFrames = [];
    await page.keyboard.down('KeyD');
    for (let i = 0; i < args.frames; i += 1) {
      if (i === Math.floor(args.frames / 2)) {
        await page.keyboard.up('KeyD');
        await page.keyboard.down('KeyA');
      }
      motionFrames.push(await page.screenshot());
      await page.waitForTimeout(args.frameGapMs);
    }
    await page.keyboard.up('KeyA');
    await composeMotionStrip(page, motionFrames, path.join(args.out, '03-motion-strip.png'), args.frameGapMs);

    // Let combat develop for a few seconds and capture combat still
    await page.waitForTimeout(3500);
    await page.screenshot({ path: path.join(args.out, '04-combat-active.png') });

    const finalProbe = await readProbe(page);
    const report = {
      url: args.url,
      webglInfo,
      directionChecks: dirResults,
      finalProbe,
      consoleErrors,
      pageErrors,
      shaderWarnings,
      passed:
        consoleErrors.length === 0 &&
        pageErrors.length === 0 &&
        shaderWarnings.length === 0 &&
        Object.values(dirResults).every((d) => d.ok !== false),
    };
    fs.writeFileSync(path.join(args.out, 'report.json'), JSON.stringify(report, null, 2), 'utf-8');
    console.log(JSON.stringify(report, null, 2));
    if (!report.passed) process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
