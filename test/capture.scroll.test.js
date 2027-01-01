// End-to-end tests (real Chromium, real local servers) for `--mode scroll`, on pages that
// behave like scroll-animation sites: lerped/scrubbed motion, wheel hijacking, looping animation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { runCapture } from '../src/capture.js';
import { runDiff } from '../src/diff.js';

const execFileAsync = promisify(execFile);
const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), 'shotsweep-scroll-'));
const base = (extra = {}) => ({
  mode: 'scroll', viewport: ['400x300'], concurrency: 1, timeout: 20000, retries: 0, ...extra,
});

async function serve(render) {
  const state = {};
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(render(state));
  });
  await new Promise((resolve) => server.listen(0, resolve));
  return { server, state, url: `http://localhost:${server.address().port}/` };
}

/** True when the pixel at (x, y) of a PNG is (close to) pure red. */
async function isRed(file, x, y) {
  const png = PNG.sync.read(await fs.readFile(file));
  const i = (y * png.width + x) * 4;
  return png.data[i] > 200 && png.data[i + 1] < 60 && png.data[i + 2] < 60;
}

const frameFile = (manifest, label) => manifest.find((e) => path.basename(e.file).startsWith(`scroll-${label}-`))?.file;

// A sticky stage whose box glides toward the scroll progress (like a lerped/scrubbed animation), so a
// screenshot taken straight after scrolling shows it half way. 3700px of scroll at a 400x300 viewport.
// Past 50% progress it turns blue when state.alt is set, to simulate a regression in the second half.
const lerpedPage = (state) => `<!doctype html><html><body style="margin:0;height:4000px;background:#fff">
<div style="position:sticky;top:0;height:100vh;overflow:hidden">
  <div id="box" style="position:absolute;top:100px;left:0;width:100px;height:100px;background:#f00"></div>
</div>
<script>
const box = document.getElementById('box');
const ALT = ${state.alt ? 'true' : 'false'};
let target = 0, cur = 0;
addEventListener('scroll', () => { target = scrollY / (document.documentElement.scrollHeight - innerHeight); });
(function tick() {
  if (Math.abs(target - cur) < 0.0005) cur = target; else cur += (target - cur) * 0.1;
  box.style.transform = 'translateX(' + (cur * 300) + 'px)';
  box.style.background = ALT && cur > 0.5 ? '#00f' : '#f00';
  requestAnimationFrame(tick);
})();
</script></body></html>`;

// No native scroll at all: the page eats the wheel and moves a box itself, up to 1000 "units".
const wheelPage = () => `<!doctype html><html style="overflow:hidden;height:100%"><body style="margin:0;height:100%;overflow:hidden;background:#fff">
<div id="box" style="position:absolute;top:100px;left:0;width:100px;height:100px;background:#f00"></div>
<script>
const MAX = 1000; let target = 0, cur = 0;
addEventListener('wheel', (e) => { e.preventDefault(); target = Math.max(0, Math.min(MAX, target + e.deltaY)); }, { passive: false });
(function tick() {
  if (Math.abs(target - cur) < 0.5) cur = target; else cur += (target - cur) * 0.1;
  document.getElementById('box').style.transform = 'translateX(' + (cur / MAX * 300) + 'px)';
  requestAnimationFrame(tick);
})();
</script></body></html>`;

// Scrollable (3000px), but the animation only listens to the wheel, so scrolling the page does nothing visible.
const wheelOnScrollablePage = () => `<!doctype html><html><body style="margin:0;height:3000px;background:#fff">
<div style="position:fixed;top:0;left:0;width:100%;height:100%">
  <div id="box" style="position:absolute;top:100px;left:0;width:100px;height:100px;background:#f00"></div>
</div>
<script>
const MAX = 2700; let target = 0, cur = 0;
addEventListener('wheel', (e) => { e.preventDefault(); target = Math.max(0, Math.min(MAX, target + e.deltaY)); }, { passive: false });
(function tick() {
  if (Math.abs(target - cur) < 0.5) cur = target; else cur += (target - cur) * 0.1;
  document.getElementById('box').style.transform = 'translateX(' + (cur / MAX * 300) + 'px)';
  requestAnimationFrame(tick);
})();
</script></body></html>`;

const loopingPage = () => `<!doctype html><html><head><style>
@keyframes pulse { from { background: #f00 } to { background: #00f } }
#box { position:fixed; top:100px; left:0; width:100px; height:100px; animation: pulse 1s linear infinite alternate; }
</style></head><body style="margin:0;height:1000px;background:#fff"><div id="box"></div></body></html>`;

test('frames are named by scroll offset, with a stable "end" frame, and the manifest records where each one was taken', async () => {
  const { server, url } = await serve(lerpedPage);
  try {
    const out = await tmp();
    const { manifest } = await runCapture({ ...base({ out, scrollStep: 1000 }), url });
    assert.deepEqual(
      manifest.map((e) => path.basename(e.file)),
      ['scroll-y000000-400x300.png', 'scroll-y001000-400x300.png', 'scroll-y002000-400x300.png', 'scroll-y003000-400x300.png', 'scroll-end-400x300.png'],
    );
    assert.ok(manifest.every((e) => e.mode === 'scroll' && e.scrollMethod === 'native' && !e.error), JSON.stringify(manifest[0]));
    assert.deepEqual(manifest.map((e) => e.scrollY), [0, 1000, 2000, 3000, 3700]);
    assert.ok(manifest.every((e) => e.settled === undefined), 'a stable frame carries no "settled" flag');
  } finally {
    server.close();
  }
});

test('each frame is captured after the animation has caught up with the scroll position (the whole point)', async () => {
  const { server, url } = await serve(lerpedPage);
  try {
    // Explicit stops: top, exactly half way, bottom. The box should be at x = 0, 150, 300.
    const settled = await runCapture({ ...base({ out: await tmp(), scrollStop: ['0', '50%', '100%'] }), url });
    const [top, mid, end] = ['y000000', 'y001850', 'end'].map((l) => frameFile(settled.manifest, l));
    assert.ok(top && mid && end, JSON.stringify(settled.manifest.map((e) => e.file)));
    assert.equal(await isRed(top, 50, 150), true, 'top: box at the left');
    assert.equal(await isRed(mid, 200, 150), true, 'middle: box half way across');
    assert.equal(await isRed(mid, 50, 150), false);
    assert.equal(await isRed(end, 390, 150), true, 'bottom: box has reached the right edge');

    // Same page with the waiting switched off: the screenshot lands mid-glide, which is what a naive capture gets.
    const naive = await runCapture({ ...base({ out: await tmp(), scrollStop: ['0', '100%'], frameDelay: 0, settleTimeout: 0 }), url });
    assert.equal(await isRed(frameFile(naive.manifest, 'end'), 390, 150), false, 'without settling, the end frame is half-finished');
  } finally {
    server.close();
  }
});

test('two captures of the same animated page are pixel-identical, so a baseline diff is stable', async () => {
  const { server, url, state } = await serve(lerpedPage);
  try {
    const a = await runCapture({ ...base({ out: await tmp(), scrollStep: 1000 }), url });
    const b = await runCapture({ ...base({ out: await tmp(), scrollStep: 1000 }), url });
    const same = await runDiff({
      oldManifest: path.join(a.manifestPath), newManifest: path.join(b.manifestPath), out: await tmp(),
    });
    assert.equal(same.summary.unchanged, 5);
    assert.equal(same.decision.verdict, 'pass');

    // Now a regression that only shows in the second half of the scroll.
    state.alt = true;
    const c = await runCapture({ ...base({ out: await tmp(), scrollStep: 1000 }), url });
    const diff = await runDiff({ oldManifest: a.manifestPath, newManifest: c.manifestPath, out: await tmp() });
    const status = Object.fromEntries(diff.results.map((r) => [path.basename(r.key.split('::').pop(), '.png'), r.status]));
    assert.equal(status['scroll-y000000-400x300'], 'unchanged');
    assert.equal(status['scroll-y001000-400x300'], 'unchanged', '27% through: still red');
    assert.equal(status['scroll-y002000-400x300'], 'changed', '54% through: turned blue');
    assert.equal(status['scroll-end-400x300'], 'changed');
    assert.equal(diff.decision.verdict, 'fail');
  } finally {
    server.close();
  }
});

test('--max-frames truncates with a warning, and a re-run at a different step leaves no stale frames behind', async () => {
  const { server, url } = await serve(lerpedPage);
  try {
    const cut = await runCapture({ ...base({ out: await tmp(), scrollStep: 1000, maxFrames: 3 }), url });
    assert.equal(cut.manifest.length, 3);
    assert.match(cut.manifest[0].warnings[0], /bottom of the page is missing/);

    const out = await tmp();
    const first = await runCapture({ ...base({ out, scrollStep: 1000 }), url });
    assert.equal(first.manifest.length, 5);
    const second = await runCapture({ ...base({ out, scrollStep: 2000 }), url });
    assert.equal(second.manifest.length, 3);
    const dir = path.dirname(second.manifest[0].file);
    const onDisk = (await fs.readdir(dir)).filter((n) => n.startsWith('scroll-')).sort();
    assert.deepEqual(onDisk, ['scroll-end-400x300.png', 'scroll-y000000-400x300.png', 'scroll-y002000-400x300.png']);
    const root = JSON.parse(await fs.readFile(path.join(out, 'manifest.json'), 'utf8'));
    assert.equal(root.length, 3, 'the manifest is replaced per job, not piled up');
  } finally {
    server.close();
  }
});

test('a page that hijacks the wheel (nothing scrolls natively) is driven with wheel events, automatically', async () => {
  const { server, url } = await serve(wheelPage);
  try {
    const out = await tmp();
    const { manifest } = await runCapture({ ...base({ out, scrollStep: 250 }), url });
    // 0, 250, 500, 750, 1000 — then the box can't go further, two identical frames confirm the end and are dropped.
    assert.deepEqual(manifest.map((e) => path.basename(e.file)), [0, 250, 500, 750, 1000].map((y) => `scroll-y${String(y).padStart(6, '0')}-400x300.png`));
    assert.ok(manifest.every((e) => e.scrollMethod === 'wheel'));
    assert.equal(await isRed(manifest[0].file, 50, 150), true);
    assert.equal(await isRed(manifest[2].file, 200, 150), true, 'half way through the wheel travel');
    assert.equal(await isRed(manifest[4].file, 390, 150), true, 'at the end of the wheel travel');
    const dir = path.dirname(manifest[0].file);
    assert.equal((await fs.readdir(dir)).filter((n) => n.startsWith('scroll-')).length, 5, 'the duplicate end frames were not written');
  } finally {
    server.close();
  }
});

test('a natively scrollable page that only reacts to the wheel: native frames are identical and say so; --scroll-method wheel fixes it', async () => {
  const { server, url } = await serve(wheelOnScrollablePage);
  try {
    const native = await runCapture({ ...base({ out: await tmp(), scrollStep: 1000 }), url });
    assert.equal(native.manifest.length, 4);
    assert.match(native.manifest[0].warnings.join('\n'), /try --scroll-method wheel/);

    const wheel = await runCapture({ ...base({ out: await tmp(), scrollStep: 1000, scrollMethod: 'wheel' }), url });
    assert.equal(wheel.manifest.length, 4);
    assert.equal(wheel.manifest.some((e) => e.warnings?.length), false);
    assert.equal(await isRed(frameFile(wheel.manifest, 'y000000'), 50, 150), true);
    assert.equal(await isRed(frameFile(wheel.manifest, 'end'), 390, 150), true, 'the wheel really drove the box to the end');
    assert.equal(await isRed(frameFile(wheel.manifest, 'y001000'), 50, 150), false, 'and the frames differ from the first');
  } finally {
    server.close();
  }
});

test('a looping animation is flagged as unsettled, and --freeze-animations steadies it', async () => {
  const { server, url } = await serve(loopingPage);
  try {
    const loop = await runCapture({ ...base({ out: await tmp(), scrollStep: 1000, settleTimeout: 700 }), url });
    assert.ok(loop.manifest.every((e) => e.settled === false), 'frames are marked unsettled');
    assert.match(loop.manifest[0].warnings[0], /never stopped changing/);
    assert.match(loop.manifest[0].warnings[0], /--freeze-animations/);

    const frozen = await runCapture({ ...base({ out: await tmp(), scrollStep: 1000, settleTimeout: 700, freezeAnimations: true }), url });
    assert.equal(frozen.manifest.some((e) => e.settled === false), false);
    assert.equal(frozen.manifest.some((e) => e.warnings?.length), false);
  } finally {
    server.close();
  }
});

test('--mask is applied to every scroll frame', async () => {
  const { server, url } = await serve(lerpedPage);
  try {
    const { manifest } = await runCapture({
      ...base({ out: await tmp(), scrollStop: ['0'], mask: ['#box'], maskColor: '#000000' }), url,
    });
    assert.equal(await isRed(manifest[0].file, 50, 150), false);
    const png = PNG.sync.read(await fs.readFile(manifest[0].file));
    const i = (150 * png.width + 50) * 4;
    assert.deepEqual([png.data[i], png.data[i + 1], png.data[i + 2]], [0, 0, 0]);
  } finally {
    server.close();
  }
});

test('--resume skips a completed scroll job and re-runs it when a frame is gone', async () => {
  const { server, url } = await serve(lerpedPage);
  try {
    const out = await tmp();
    const first = await runCapture({ ...base({ out, scrollStep: 2000 }), url });
    assert.equal((await runCapture({ ...base({ out, scrollStep: 2000, resume: true }), url })).total, 0);
    await fs.rm(first.manifest[1].file);
    assert.equal((await runCapture({ ...base({ out, scrollStep: 2000, resume: true }), url })).total, 1);
  } finally {
    server.close();
  }
});

test('bad scroll options fail before any browser is launched', async () => {
  const out = await tmp();
  await assert.rejects(() => runCapture({ ...base({ out, scrollStep: 'fast' }), url: 'http://localhost:1/' }), /--scroll-step/);
  await assert.rejects(() => runCapture({ ...base({ out, scrollMethod: 'touch' }), url: 'http://localhost:1/' }), /--scroll-method/);
  await assert.rejects(() => runCapture({ ...base({ out, maxFrames: 0 }), url: 'http://localhost:1/' }), /--max-frames/);
});

test('the CLI runs --mode scroll end to end and reports the site folders', async () => {
  const { server, url } = await serve(lerpedPage);
  try {
    const out = await tmp();
    const bin = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'shotsweep.js');
    // Async on purpose: this process also hosts the test server, so it must not block while the CLI loads the page.
    const cwd = await tmp();
    const run = await execFileAsync(process.execPath, [
      bin, 'capture', '--url', url, '--mode', 'scroll', '--viewport', '400x300',
      '--scroll-stop', '0', '--scroll-stop', '100%', '--out', out, '--json',
    ], { cwd, env: process.env }).catch((err) => err);
    assert.equal(run.code ?? 0, 0, `${run.stderr ?? ''}${run.stdout ?? ''}`);
    const result = JSON.parse(run.stdout.trim().split('\n').pop());
    assert.equal(result.ok, 2);
    assert.equal(result.failed, 0);
    assert.equal(result.sites.length, 1);
    const root = JSON.parse(await fs.readFile(path.join(out, 'manifest.json'), 'utf8'));
    assert.deepEqual(root.map((e) => path.basename(e.file)), ['scroll-y000000-400x300.png', 'scroll-end-400x300.png']);
  } finally {
    server.close();
  }
});

test('the CLI prints a job-level warning once, not once per frame', async () => {
  const { server, url } = await serve(loopingPage);
  try {
    const out = await tmp();
    const bin = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'shotsweep.js');
    const run = await execFileAsync(process.execPath, [
      bin, 'capture', '--url', url, '--mode', 'scroll', '--viewport', '400x300',
      '--scroll-step', '300', '--settle-timeout', '400', '--out', out, '--quiet',
    ], { cwd: await tmp(), env: process.env });
    const lines = run.stdout.split('\n').filter((l) => l.includes('never stopped changing'));
    assert.equal(lines.length, 1, run.stdout);
    assert.match(run.stdout, /1 warning\b/);
    assert.match(run.stdout, /Site folders: localhost_\d+ \(each has its own manifest\.json and run-record\.json\)/);
  } finally {
    server.close();
  }
});
