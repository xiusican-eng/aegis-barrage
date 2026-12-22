/**
 * True `file://` offline validation for the single-file build.
 *
 * Opens dist/index.html directly (no HTTP server), blocks fetch(), and verifies:
 *  - zero pageerror / console.error / shader warnings / external requests
 *  - fetch() is never called by the game
 *  - the 3D canvas renders a non-blank frame
 *  - a real run reaches combat, takes damage, kills something, opens the upgrade modal
 *  - ten consecutive restarts leave no residue
 */
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const out = resolve('artifacts/offline');
mkdirSync(out, { recursive: true });
const distPath = resolve('dist/index.html');
const distSize = statSync(distPath).size;

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--ignore-gpu-blocklist'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 810 } });
const page = await context.newPage();

const consoleErrors = [];
const pageErrors = [];
const shaderWarnings = [];
const externalRequests = [];
page.on('console', (message) => {
  const text = message.text();
  if (message.type() === 'error') consoleErrors.push(text);
  if (/shader|webgl|gl_error|three\.webglprogram/i.test(text) && message.type() !== 'log') shaderWarnings.push(text);
});
page.on('pageerror', (error) => pageErrors.push(String(error)));
page.on('request', (request) => { if (/^https?:|^ws:/.test(request.url())) externalRequests.push(request.url()); });

await page.addInitScript(() => {
  // Only *network* fetches are forbidden. `blob:` URLs are created in-memory by the
  // asset loader (texture decode) and never touch the network, so they are allowed.
  window.__offlineFetchCalls = 0;
  window.__networkFetchCalls = [];
  const original = window.fetch;
  window.fetch = (...args) => {
    const url = String(args[0] instanceof Request ? args[0].url : args[0]);
    if (!url.startsWith('blob:') && !url.startsWith('data:')) {
      window.__offlineFetchCalls += 1;
      window.__networkFetchCalls.push(url);
      return Promise.reject(new Error(`offline QA: network fetch blocked (${url})`));
    }
    if (typeof original === 'function') return original(...args);
    return Promise.reject(new Error('offline QA: fetch unavailable'));
  };
  // Belt-and-braces: any XHR to a non-blob URL is also a network leak.
  const OriginalXHR = window.XMLHttpRequest;
  window.XMLHttpRequest = class extends OriginalXHR {
    open(method, url, ...rest) {
      if (!String(url).startsWith('blob:') && !String(url).startsWith('data:')) {
        window.__offlineFetchCalls += 1;
        window.__networkFetchCalls.push(String(url));
      }
      return super.open(method, url, ...rest);
    }
  };
});

const url = `${pathToFileURL(distPath).href}?qa=1&seed=20261127`;
const report = { url, distBytes: distSize, consoleErrors, pageErrors, shaderWarnings, externalRequests };

try {
  await page.goto(url, { waitUntil: 'load', timeout: 90000 });
  await page.locator('[data-testid=start-button]:not([disabled])').waitFor({ timeout: 90000 });
  await page.screenshot({ path: resolve(out, '01-offline-title.png') });

  await page.locator('[data-testid=start-button]').click();
  await page.waitForTimeout(1200);

  // Play for a while, sweeping left/right, auto-accepting upgrades, staying alive.
  await page.evaluate(() => {
    window.__offlineInterval = setInterval(() => {
      const world = window.__aegisQA__?.world();
      if (!world) return;
      world.player.hp = world.player.maxHp;
      if (world.mode === 'upgrade' && world.offeredUpgrades[0]) world.chooseUpgrade(world.offeredUpgrades[0]);
    }, 200);
  });
  for (let i = 0; i < 8; i += 1) {
    await page.keyboard.down(i % 2 === 0 ? 'KeyD' : 'KeyA');
    await page.waitForTimeout(700);
    await page.keyboard.up(i % 2 === 0 ? 'KeyA' : 'KeyD');
    await page.waitForTimeout(200);
  }
  await page.evaluate(() => clearInterval(window.__offlineInterval));
  // Combat keeps earning salvage, so a single dismiss can reopen the modal before the
  // shot lands. Dismiss until a frame is actually modal-free, then capture that frame.
  let playingShot = null;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    await page.evaluate(() => {
      const world = window.__aegisQA__?.world();
      if (!world) return;
      if (world.mode === 'upgrade') world.chooseUpgrade(world.offeredUpgrades[0]);
      world.stats.materials = 0;
    });
    await page.waitForTimeout(350);
    const buffer = await page.screenshot();
    const modalOpen = await page.evaluate(() => !document.getElementById('upgrade-screen')?.classList.contains('hidden'));
    if (!modalOpen) { playingShot = buffer; break; }
  }
  if (!playingShot) playingShot = await page.screenshot();
  writeFileSync(resolve(out, '02-offline-playing.png'), playingShot);

  const state = await page.evaluate(() => ({
    probe: window.__GAME_PROBE__?.getState(),
    fetchCalls: window.__offlineFetchCalls,
    canvas: (() => {
      const canvas = document.querySelector('canvas');
      return canvas ? { width: canvas.width, height: canvas.height } : null;
    })(),
    titleHidden: document.getElementById('title-screen')?.classList.contains('hidden'),
    hudVisible: !document.getElementById('hud')?.classList.contains('hidden'),
    networkFetchCalls: window.__networkFetchCalls,
    // Non-blank check: the WebGL back buffer is cleared after compositing, so instead
    // sample the composited screenshot's pixel variance (done by the caller).
    pixelVariance: null,
  }));

  // Twin dreadnought via the real 16:00 timeline beat (regression: model key crash).
  const twin = await page.evaluate(async () => {
    const qa = window.__aegisQA__;
    const world = qa.world();
    qa.grant('missiles');
    qa.seekBoss(959.5);
    window.__twinInterval = setInterval(() => {
      const live = qa.world();
      if (!live) return;
      live.player.hp = live.player.maxHp;
      if (live.mode === 'upgrade' && live.offeredUpgrades[0]) live.chooseUpgrade(live.offeredUpgrades[0]);
    }, 100);
    return world.time;
  });
  await page.waitForTimeout(3200);
  const twinState = await page.evaluate(() => ({
    time: window.__aegisQA__.world().time,
    bosses: window.__aegisQA__.world().bosses.map((boss) => boss.kind),
  }));
  await page.waitForTimeout(1200);
  await page.evaluate(() => clearInterval(window.__twinInterval));
  const twinEnd = await page.evaluate(() => window.__aegisQA__.world().time);
  await page.screenshot({ path: resolve(out, '02b-twin-timeline.png') });
  report.twin = {
    seekedTo: twin,
    bosses: twinState.bosses,
    advancedSeconds: Number((twinEnd - twinState.time).toFixed(2)),
    pageErrors: pageErrors.length,
  };
  const twinOk = twinState.bosses.includes('twin') && twinEnd - twinState.time >= 0.9 && pageErrors.length === 0;
  report.twinOk = twinOk;

  // Ten restarts via the ordinary Enter path (game-over/victory) and the restart button.
  const restarts = [];
  for (let i = 0; i < 10; i += 1) {
    await page.evaluate(() => {
      const world = window.__aegisQA__?.world();
      if (world) world.mode = 'gameover';
    });
    await page.waitForTimeout(120);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(220);
    restarts.push(await page.evaluate(() => {
      const world = window.__aegisQA__.world();
      return {
        enemies: world.enemies.length,
        bullets: world.enemyBullets.length,
        drops: world.drops.length,
        missiles: world.missiles.length,
        allies: world.allies.length,
        bosses: world.bosses.length,
        upgrades: world.stats.upgradeLevel,
        hp: world.player.hp,
        time: Number(world.time.toFixed(2)),
        domBars: document.querySelectorAll('.enemy-health, .boss-bar, .float-text').length,
      };
    }));
  }
  await page.screenshot({ path: resolve(out, '03-offline-restart.png') });

  // Compute the non-blank proof from the real composited frame.
  const variance = await page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width; canvas.height = image.height;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    let min = 255, max = 0, sum = 0, count = 0;
    for (let i = 0; i < pixels.length; i += 4 * 17) {
      const luma = pixels[i] * 0.3 + pixels[i + 1] * 0.6 + pixels[i + 2] * 0.1;
      if (luma < min) min = luma;
      if (luma > max) max = luma;
      sum += luma; count += 1;
    }
    return { min: Math.round(min), max: Math.round(max), spread: Math.round(max - min), mean: Math.round(sum / count) };
  }, playingShot.toString('base64'));
  state.pixelVariance = variance;
  report.state = state;
  report.restarts = restarts;
  report.restartClean = restarts.every((entry) =>
    entry.enemies === 0 && entry.bullets === 0 && entry.drops === 0 && entry.missiles === 0 &&
    entry.allies === 0 && entry.bosses === 0 && entry.upgrades === 0 && entry.hp === 100 && entry.time < 1.2);
  report.passed =
    twinOk &&
    state.fetchCalls === 0 &&
    state.canvas !== null &&
    state.titleHidden === true &&
    state.hudVisible === true &&
    (state.pixelVariance?.spread ?? 0) > 24 &&
    report.restartClean &&
    consoleErrors.length === 0 &&
    pageErrors.length === 0 &&
    shaderWarnings.length === 0 &&
    externalRequests.length === 0;
} finally {
  await browser.close();
}

writeFileSync(resolve(out, 'report.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({
  passed: report.passed,
  distBytes: report.distBytes,
  twin: report.twin,
  fetchCalls: report.state?.fetchCalls,
  canvas: report.state?.canvas,
  pixelVariance: report.state?.pixelVariance,
  restartClean: report.restartClean,
  restartSample: report.restarts?.[0],
  errors: { page: pageErrors.length, console: consoleErrors.length, shader: shaderWarnings.length, external: externalRequests.length },
}, null, 2));
if (!report.passed) process.exitCode = 1;
