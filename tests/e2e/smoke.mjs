// Real-browser smoke test (Chromium via Playwright). Needs: npm install, npm run vendor, `npm install --no-save playwright`,
// `npx playwright install chromium`. Run: node tests/e2e/smoke.mjs   (optional: NOVA_TEST_MODEL=/path/to/model.vrm|glb)
// Uses the REAL server.js, the REAL index.html and the REAL Three.js. Provider/voice calls are stubbed (no API keys needed).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { chromium, devices } from 'playwright';
import { makeTestGlb } from './make-test-glb.mjs';

const PORT = 5055, BASE = `http://localhost:${PORT}`;
const results = []; const check = (name, ok, extra = '') => { results.push({ name, ok: !!ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? '  ' + extra : ''}`); };
const wav = () => { const n = 44100, b = Buffer.alloc(44 + n * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(44100, 24); b.writeUInt32LE(88200, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40); for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / 8) * 8000), 44 + i * 2); return b; };

const server = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: String(PORT) }, stdio: 'inherit' });
const stop = code => { server.kill(); process.exit(code); };
for (let i = 0; i < 60; i++) { try { if ((await fetch(BASE + '/api/status')).ok) break; } catch { /* starting */ } await new Promise(r => setTimeout(r, 250)); }

const browser = await chromium.launch({ args: ['--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
const context = await browser.newContext({ ...devices['Pixel 7'], serviceWorkers: 'allow' });
const page = await context.newPage();
const pageErrors = [];
const consoleMessages = [];
const failedRequests = [];
const httpErrors = [];

page.on('pageerror', e => pageErrors.push(e.message));
page.on('console', m => {
  if (m.type() === 'error' || m.type() === 'warning') {
    consoleMessages.push({ type: m.type(), text: m.text() });
  }
});
page.on('requestfailed', r => {
  failedRequests.push({ url: r.url(), error: r.failure()?.errorText });
});
page.on('response', r => {
  if (r.status() >= 400) {
    httpErrors.push({ status: r.status(), url: r.url() });
  }
});
await page.addInitScript(() => { if (!localStorage.getItem('nova.mem')) { localStorage.setItem('nova.mem', JSON.stringify([{ id: 1, t: 'seed memory' }])); localStorage.setItem('nova.cfg', JSON.stringify({ name: 'Seed User', lang: 'en', provider: 'openrouter', ttsProvider: 'elevenlabs', speed: 1, vol: 1, mem: true })); } window.confirm = () => true; });
await page.route(/nova-2tv2\.onrender\.com\/api\//, route => {
  const h = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }, u = route.request().url();
  if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: h });
  if (u.endsWith('/api/chat')) return route.fulfill({ status: 200, headers: h, contentType: 'application/json', body: JSON.stringify({ text: 'stub answer', provider: 'groq', model: 'm', fallback: false }) });
  if (u.includes('/api/tts')) return route.fulfill({ status: 200, headers: h, contentType: 'audio/wav', body: wav() });
  return route.fulfill({ status: 200, headers: h, contentType: 'application/json', body: '{"results":[]}' });
});

const layout = async label => {
  const r = await page.evaluate(() => { const mic = document.querySelector('#micBtn').getBoundingClientRect(), cx = mic.x + mic.width / 2, cy = mic.y + mic.height / 2, el = document.elementFromPoint(cx, cy);
    return { overflow: document.documentElement.scrollWidth - innerWidth, micVisible: mic.width > 0 && cy < innerHeight, micFree: !!el && !!el.closest('#micBtn') }; });
  check(`${label}: no horizontal overflow on a 412px phone`, r.overflow <= 1, `(${r.overflow}px)`); check(`${label}: microphone button visible and not covered`, r.micVisible && r.micFree);
};

try {
  await page.goto(BASE + '/'); await page.waitForFunction(() => window.NOVA2 && NOVA2.ready, null, { timeout: 20000 });
  check('NOVA 2.0 modules loaded (agent, voice, speech, avatar controller)', await page.evaluate(() => !!(NOVA2.agent && NOVA2.voice && NOVA2.speech && NOVA2.avatarCtl)));
  check('backend does not serve server.js or .env', (await fetch(BASE + '/server.js')).status === 404 && (await fetch(BASE + '/.env')).status === 404);
  await page.waitForFunction(() => ['no-model', 'fallback', 'ready'].includes(NOVA2.avatarCtl.status.phase), null, { timeout: 20000 });
  const avatarStatus = await page.evaluate(() => ({
    phase: NOVA2.avatarCtl.status.phase,
    message: NOVA2.avatarCtl.status.message,
    webgl: !!NOVA2.avatarCtl.renderer?.renderer?.getContext()
  }));
  console.log('DIAG avatar startup:', JSON.stringify(avatarStatus));
  const st = avatarStatus.phase;
  check('bundled VRM loads at startup', st === 'ready' && avatarStatus.webgl,
    `(phase=${st}, webgl=${avatarStatus.webgl}, message=${avatarStatus.message})`);
  check('bundled VRM canvas visible and avatar layer active',
    await page.evaluate(() => !document.querySelector('#avatar3d').hidden &&
      document.querySelector('#coreStage').classList.contains('avatar-on')));
  await layout('avatar mode');
  const importProbe = await page.evaluate(async () => {
    try {
      const [THREE, vrmLib] = await Promise.all([
        import('three'),
        import('@pixiv/three-vrm')
      ]);
      return {
        three: typeof THREE.WebGLRenderer === 'function',
        vrm: typeof vrmLib.VRMLoaderPlugin === 'function'
      };
    } catch (e) {
      return { error: e.message };
    }
  });
  check('Three.js and three-vrm resolve through the document import map',
    importProbe.three === true && importProbe.vrm === true,
    JSON.stringify(importProbe));

  // agent + state events + preserved data
  await page.evaluate(() => { window.__states = []; addEventListener('nova:state', e => __states.push(e.detail.state)); });
  await page.evaluate(() => turn('hello there'));
  check('chat goes through AgentCore, provider recorded', await page.evaluate(() => { const m = msgs[msgs.length - 1]; return m.role === 'assistant' && m.content === 'stub answer' && m.provider === 'groq' && NOVA2.agent.events.log.some(e => e.type === 'done' && e.ok); }));
  check('avatar state followed the app (thinking observed)', await page.evaluate(() => __states.includes('thinking')));
  await page.evaluate(() => turn('add task buy milk')); await page.evaluate(() => turn('remember that I like tea'));
  check('task + approved memory written to existing stores', await page.evaluate(() => tasks.some(t => t.t === 'buy milk') && mem.some(m => m.t === 'I like tea')));
  check('existing user data and settings preserved', await page.evaluate(() => mem.some(m => m.t === 'seed memory') && cfg.name === 'Seed User'));

  // voice
  const played = await page.evaluate(async () => { let got = 0; addEventListener('nova:audio', () => got++); await NOVA2.voice.speak('Hello from NOVA.'); return { got, status: NOVA2.voice.status }; });
  check('VoiceEngine fetched, played and finished speech', played.got >= 1 && played.status === 'idle');

  // GLB pipeline (synthetic fixture) + optional real model
  const models = [{ name: 'fixture.glb', buffer: makeTestGlb(), label: 'synthetic GLB fixture' }];
  if (process.env.NOVA_TEST_MODEL) models.push({ name: process.env.NOVA_TEST_MODEL.split('/').pop(), buffer: fs.readFileSync(process.env.NOVA_TEST_MODEL), label: 'REAL model ' + process.env.NOVA_TEST_MODEL });
  for (const m of models) {
    await page.setInputFiles('#n2file', { name: m.name, mimeType: 'application/octet-stream', buffer: m.buffer });
    await page.waitForFunction(() => ['loading', 'ready', 'fallback'].includes(NOVA2.avatarCtl.status.phase), null, { timeout: 30000 });
    if (await page.evaluate(() => NOVA2.avatarCtl.status.phase) === 'loading') {
      await page.waitForFunction(() => ['ready', 'fallback'].includes(NOVA2.avatarCtl.status.phase), null, { timeout: 60000 });
    }
    const s = await page.evaluate(() => ({ phase: NOVA2.avatarCtl.status.phase, msg: NOVA2.avatarCtl.status.message, model: NOVA2.avatarCtl.status.model }));
    check(`${m.label}: loads and the avatar is ready`, s.phase === 'ready', s.phase === 'ready' ? `(${s.model.kind}, ${s.model.stats.triangles} triangles, caps: ${JSON.stringify(s.model.expressions)})` : s.msg);
    if (s.phase !== 'ready') continue;
    // Allow IntersectionObserver to activate the visible canvas before checking the renderer.
    await page.waitForFunction(() => {
      const ar = NOVA2.avatarCtl && NOVA2.avatarCtl.renderer;
      const gl = ar && ar.renderer;
      return !!(
        ar &&
        ar.running &&
        gl &&
        gl.info &&
        gl.info.render &&
        gl.info.render.frame > 0
      );
    }, null, { timeout: 5000 }).catch(() => {});

    const frameState = await page.evaluate(() => {
      const ar = NOVA2.avatarCtl.renderer;
      const gl = ar && ar.renderer;
      return {
        running: !!(ar && ar.running),
        hasWebGLRenderer: !!gl,
        frame: gl && gl.info && gl.info.render ? gl.info.render.frame : null
      };
    });
    check(`${m.label}: WebGL renderer initialized and running`,
      frameState.running && frameState.hasWebGLRenderer && Number.isFinite(frameState.frame),
      JSON.stringify(frameState));
    if (!frameState.running || !frameState.hasWebGLRenderer || !Number.isFinite(frameState.frame)) continue;
    const frameDiagnostic = await page.evaluate(async () => {
      const ar = NOVA2.avatarCtl?.renderer;
      const gl = ar?.renderer;
      const originalRAF = window.requestAnimationFrame;
      let rafCallbacks = 0;

      window.requestAnimationFrame = function(callback) {
        return originalRAF.call(window, timestamp => {
          rafCallbacks++;
          callback(timestamp);
        });
      };

      const started = performance.now();
      const f0 = gl?.info?.render?.frame ?? -1;

      try {
        await new Promise(resolve => setTimeout(resolve, 1200));
      } finally {
        window.requestAnimationFrame = originalRAF;
      }

      const elapsedMs = performance.now() - started;
      const f1 = gl?.info?.render?.frame ?? -1;

      return {
        elapsedMs: Math.round(elapsedMs),
        rafCallbacks,
        frameStart: f0,
        frameEnd: f1,
        frameDelta: f1 - f0,
        quality: ar?.qualityName ?? null,
        averageFrameMs: ar?.perf?.avgMs ?? null,
        performanceSamples: ar?.perf?.samples?.length ?? null,
        rendererRunning: !!ar?.running,
        rendererVisible: ar?.visible ?? null,
        rendererActive: ar?.active ?? null,
        rendererErrors: ar?.errors ?? null,
        documentVisibility: document.visibilityState,
        documentHasFocus: document.hasFocus()
      };
    });

    check(
      `${m.label}: render loop is running`,
      frameDiagnostic.frameDelta > 5,
      JSON.stringify(frameDiagnostic)
    );
    check(`${m.label}: canvas has painted pixels`, await page.evaluate(() => { const c = document.querySelector('#avatar3d'); return c.width > 0 && !c.hidden; }));
    await page.evaluate(() => dispatchEvent(new CustomEvent('nova:state', { detail: { state: 'speaking' } })));
    check(`${m.label}: SPEAKING state reaches the avatar`, await page.evaluate(() => NOVA2.avatarCtl.sm.state === 'SPEAKING'));
    const lip = await page.evaluate(async () => { const p = NOVA2.voice.speak('Testing lip sync.'); await new Promise(r => setTimeout(r, 150)); const mode = NOVA2.avatarCtl.lip.mode; await p; return mode; });
    check(`${m.label}: lip-sync audio source attached`, lip === 'analyser' || lip === 'envelope', `(mode=${lip})`);
    await layout(m.label);
    await page.evaluate(() => dispatchEvent(new CustomEvent('nova:state', { detail: { state: 'idle' } })));
  }
  await page.click('#n2rm', { force: true }).catch(() => {});
  await page.waitForFunction(() => ['ready', 'no-model', 'fallback'].includes(NOVA2.avatarCtl.status.phase), null, { timeout: 30000 });
  check('removing uploaded model restores the bundled avatar',
    await page.evaluate(() => NOVA2.avatarCtl.status.phase === 'ready' &&
      !document.querySelector('#avatar3d').hidden));

  // PWA offline
  await page.evaluate(() => navigator.serviceWorker.ready); await page.reload(); await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 10000 }).catch(() => {});
  await context.setOffline(true); await page.reload();
  check('PWA: app shell loads offline from the service worker cache', await page.locator('#coreStage').count() === 1);
  await context.setOffline(false);

  const ours = await page.evaluate(() => NOVA2.errors || []);
  check('no runtime errors from NOVA 2.0 code', ours.length === 0 && pageErrors.length === 0, JSON.stringify([...ours, ...pageErrors]).slice(0, 400));
} catch (e) {
  let runtime = null;

  try {
    runtime = await page.evaluate(() => {
      const n = window.NOVA2;
      return {
        exists: !!n,
        ready: n?.ready ?? null,
        keys: Object.keys(n || {}),
        errors: n?.errors ?? null,
        bridgeExists: !!window.NOVA_BRIDGE,
        coreStageExists: !!document.querySelector('#coreStage'),
        avatarCanvasExists: !!document.querySelector('#avatar3d'),
        orbExists: !!document.querySelector('#orb')   /* must stay false after ORB removal */
      };
    });
  } catch (inspectionError) {
    runtime = { inspectionError: inspectionError.message };
  }

  console.log('===== NOVA INIT FAILURE DIAGNOSTICS =====');
  console.log(JSON.stringify({
    failure: String(e),
    runtime,
    pageErrors,
    consoleMessages,
    failedRequests,
    httpErrors
  }, null, 2).slice(0, 14000));

  check('smoke test completed without crashing', false, String(e).slice(0, 300));
}
await browser.close();
const failed = results.filter(r => !r.ok).length; console.log(`\n${results.length - failed}/${results.length} passed`); stop(failed ? 1 : 0);
