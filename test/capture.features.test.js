// End-to-end tests (real Chromium, real local server) for masking and for
// --resume in sections/element modes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { runCapture } from '../src/capture.js';

const tmpDir = () => fs.mkdtemp(path.join(os.tmpdir(), 'shotsweep-features-'));
const base = (extra = {}) => ({ mode: 'full', viewport: ['800x600'], concurrency: 1, timeout: 15000, retries: 0, scroll: false, ...extra });

async function serve(html) {
  const server = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(html); });
  await new Promise((resolve) => server.listen(0, resolve));
  return { server, url: `http://localhost:${server.address().port}` };
}

const PAGE = `<!doctype html><body style="margin:0;background:#fff">
  <div id="clock" style="width:200px;height:100px;background:#00f"></div>
  <div class="hero" style="width:300px;height:150px;background:#0a0"></div>
</body>`;

/** Reads the colour of a pixel from a PNG file. */
async function pixel(file, x, y) {
  const png = PNG.sync.read(await fs.readFile(file));
  const i = (y * png.width + x) * 4;
  return [png.data[i], png.data[i + 1], png.data[i + 2]];
}

test('--mask paints over the matched element in full-page captures, and only there', async () => {
  const { server, url } = await serve(PAGE);
  try {
    const plain = await runCapture({ ...base({ out: await tmpDir() }), url });
    const masked = await runCapture({ ...base({ out: await tmpDir(), mask: ['#clock'], maskColor: '#000000' }), url });

    assert.deepEqual(await pixel(plain.manifest[0].file, 50, 50), [0, 0, 255], 'sanity: unmasked clock is blue');
    assert.deepEqual(await pixel(masked.manifest[0].file, 50, 50), [0, 0, 0], 'masked clock is painted black');
    assert.deepEqual(await pixel(masked.manifest[0].file, 50, 160), [0, 170, 0], 'content outside the mask is untouched');
  } finally {
    server.close();
  }
});

test('--mask also applies in sections and element modes, and accepts a single string from a config file', async () => {
  const { server, url } = await serve(PAGE);
  try {
    const sections = await runCapture({ ...base({ out: await tmpDir(), mode: 'sections', mask: '#clock', maskColor: '#000000' }), url });
    assert.deepEqual(await pixel(sections.manifest[0].file, 50, 50), [0, 0, 0]);

    const element = await runCapture({
      ...base({ out: await tmpDir(), mode: 'element', selector: 'body', mask: ['#clock'], maskColor: '#000000' }), url,
    });
    assert.deepEqual(await pixel(element.manifest[0].file, 50, 50), [0, 0, 0]);
  } finally {
    server.close();
  }
});

test('masking makes two captures of a changing element identical', async () => {
  let n = 0;
  const server = http.createServer((req, res) => {
    n++;
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(`<body style="margin:0"><div id="clock" style="width:200px;height:100px;background:rgb(${n * 40},0,0)"></div></body>`);
  });
  await new Promise((resolve) => server.listen(0, resolve));
  const url = `http://localhost:${server.address().port}`;
  try {
    const a = await runCapture({ ...base({ out: await tmpDir(), mask: ['#clock'], maskColor: '#000' }), url });
    const b = await runCapture({ ...base({ out: await tmpDir(), mask: ['#clock'], maskColor: '#000' }), url });
    assert.deepEqual(await fs.readFile(a.manifest[0].file), await fs.readFile(b.manifest[0].file));
  } finally {
    server.close();
  }
});

test('--resume now skips completed sections and element jobs, and re-runs them if a file is gone', async () => {
  const { server, url } = await serve(`<body style="margin:0"><div class="hero" style="height:1500px;background:#0a0"></div></body>`);
  try {
    for (const extra of [{ mode: 'sections' }, { mode: 'element', selector: '.hero' }]) {
      const out = await tmpDir();
      const first = await runCapture({ ...base({ out, ...extra }), url });
      const files = first.manifest.map((e) => e.file);
      assert.ok(files.length >= 1);

      const second = await runCapture({ ...base({ out, resume: true, ...extra }), url });
      assert.equal(second.total, 0, `${extra.mode}: nothing left to do`);

      await fs.rm(files[files.length - 1]); // lose one slice
      const third = await runCapture({ ...base({ out, resume: true, ...extra }), url });
      assert.equal(third.total, 1, `${extra.mode}: a job with a missing file is re-captured`);
    }
  } finally {
    server.close();
  }
});

test('--resume does not skip a job whose most recent attempt failed', async () => {
  const { server, url } = await serve(PAGE);
  const out = await tmpDir();
  try {
    await runCapture({ ...base({ out }), url });
    // Record a newer failure for the same job, as a later failed run would.
    const manifestPath = path.join(out, 'manifest.json');
    const manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
    manifest.push({ url: manifest[0].url, mode: 'full', viewport: manifest[0].viewport, error: 'later failure', timestamp: new Date(Date.now() + 60_000).toISOString() });
    await fs.writeFile(manifestPath, JSON.stringify(manifest));

    const again = await runCapture({ ...base({ out, resume: true }), url });
    assert.equal(again.total, 1, 'the failed job runs again instead of being skipped on a stale success');
  } finally {
    server.close();
  }
});

test('--browser rejects unknown engines before doing any work', async () => {
  const out = await tmpDir();
  await assert.rejects(() => runCapture({ ...base({ out, browser: 'netscape' }), url: 'http://localhost:1' }), /Invalid --browser/);
});
