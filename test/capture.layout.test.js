// End-to-end (real Chromium, real local servers): the per-site layout written by `capture`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { runCapture } from '../src/capture.js';
import { runDiff } from '../src/diff.js';

const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), 'shotsweep-layout-e2e-'));
const readJson = async (p) => JSON.parse(await fs.readFile(p, 'utf8'));
const sha = async (p) => crypto.createHash('sha256').update(await fs.readFile(p)).digest('hex');
const base = (extra = {}) => ({ mode: 'full', viewport: ['400x300'], concurrency: 1, timeout: 15000, retries: 0, scroll: false, ...extra });

async function serve(label) {
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(`<body style="margin:0;background:#fff"><h1>${label}</h1><p>${req.url}</p></body>`);
  });
  await new Promise((resolve) => server.listen(0, resolve));
  return { server, port: server.address().port, origin: `http://localhost:${server.address().port}` };
}

test('every site folder gets its own manifest + run-record while the root keeps everything', async () => {
  const one = await serve('one');
  const two = await serve('two');
  const out = await tmp();
  const urlsFile = path.join(await tmp(), 'urls.json');
  await fs.writeFile(urlsFile, JSON.stringify([`${one.origin}/`, `${one.origin}/about`, `${two.origin}/`]));

  try {
    const result = await runCapture({ ...base({ out }), urls: urlsFile });
    const siteOne = `localhost_${one.port}`;
    const siteTwo = `localhost_${two.port}`;

    // root: complete, in the format diff/resume/approve already read
    const root = await readJson(path.join(out, 'manifest.json'));
    assert.equal(root.length, 3);
    assert.ok(root.every((e) => !e.error), JSON.stringify(root));

    // each site folder: only its own entries, with paths relative to itself
    const m1 = await readJson(path.join(out, siteOne, 'manifest.json'));
    const m2 = await readJson(path.join(out, siteTwo, 'manifest.json'));
    assert.equal(m1.length, 2);
    assert.equal(m2.length, 1);
    for (const e of m1) {
      assert.ok(!e.file.includes(siteOne), `site-relative, got ${e.file}`);
      await fs.access(path.join(out, siteOne, e.file));
    }

    // per-site run-record: scoped, hashes match the files, root record still has all three
    const r1 = await readJson(path.join(out, siteOne, 'run-record.json'));
    assert.deepEqual(r1.scope, { site: siteOne });
    assert.equal(r1.artifacts.length, 2);
    for (const a of r1.artifacts) assert.equal(a.sha256, await sha(path.join(out, siteOne, a.file)));
    assert.equal((await readJson(path.join(out, 'run-record.json'))).artifacts.length, 3);
    assert.equal(r1.browser.browserVersion, (await readJson(path.join(out, 'run-record.json'))).browser.browserVersion);

    // the return value tells callers which sites got folders
    assert.deepEqual(result.sites.map((s) => s.site).sort(), [siteOne, siteTwo].sort());
  } finally {
    one.server.close();
    two.server.close();
  }
});

test('a carried site folder can be diffed on its own, and --resume still works from the root', async () => {
  const s = await serve('same');
  const url = `${s.origin}/`;
  const site = `localhost_${s.port}`;
  try {
    const outA = await tmp();
    const outB = await tmp();
    await runCapture({ ...base({ out: outA }), url });
    await runCapture({ ...base({ out: outB }), url });

    const carriedA = path.join(await tmp(), 'A');
    const carriedB = path.join(await tmp(), 'B');
    await fs.cp(path.join(outA, site), carriedA, { recursive: true });
    await fs.cp(path.join(outB, site), carriedB, { recursive: true });
    await fs.rm(outA, { recursive: true });
    await fs.rm(outB, { recursive: true });

    const diff = await runDiff({ oldManifest: path.join(carriedA, 'manifest.json'), newManifest: path.join(carriedB, 'manifest.json'), out: path.join(await tmp(), 'diff') });
    assert.equal(diff.summary.unchanged, 1);
    assert.equal(diff.environment.comparable, true);
    assert.deepEqual(diff.environment.drift, [], 'same browser, same environment');
  } finally {
    s.server.close();
  }

  const s2 = await serve('resume');
  try {
    const out = await tmp();
    await runCapture({ ...base({ out }), url: `${s2.origin}/` });
    const again = await runCapture({ ...base({ out, resume: true }), url: `${s2.origin}/` });
    assert.equal(again.total, 0, 'resume reads the root manifest and finds nothing left to do');
    const siteManifest = await readJson(path.join(out, `localhost_${s2.port}`, 'manifest.json'));
    assert.equal(siteManifest.length, 1, 'a resumed run keeps the site manifest intact');
  } finally {
    s2.server.close();
  }
});

test('a later run updates the site manifest in step with the root (no stale or duplicate entries)', async () => {
  const s = await serve('merge');
  const out = await tmp();
  try {
    await runCapture({ ...base({ out }), url: `${s.origin}/` });
    await runCapture({ ...base({ out }), url: `${s.origin}/` });
    await runCapture({ ...base({ out }), url: `${s.origin}/second` });
    const root = await readJson(path.join(out, 'manifest.json'));
    const site = await readJson(path.join(out, `localhost_${s.port}`, 'manifest.json'));
    assert.equal(root.length, 2);
    assert.equal(site.length, 2);
    assert.deepEqual(site.map((e) => e.url).sort(), root.map((e) => e.url).sort());
  } finally {
    s.server.close();
  }
});

test('a site whose every page failed still gets its folder, manifest and record', async () => {
  const out = await tmp();
  // nothing listens on port 1, so the connection is refused immediately
  const result = await runCapture({ ...base({ out, timeout: 5000 }), url: 'http://localhost:1/' });
  assert.ok(result.manifest[0].error);

  const site = await readJson(path.join(out, 'localhost_1', 'manifest.json'));
  assert.equal(site.length, 1);
  assert.ok(site[0].error);
  const record = await readJson(path.join(out, 'localhost_1', 'run-record.json'));
  assert.equal(record.artifacts.length, 0);
  assert.equal(record.run.total, 1);
});

test('--no-record skips the run-records but still writes the per-site manifests', async () => {
  const s = await serve('norecord');
  const out = await tmp();
  try {
    await runCapture({ ...base({ out, record: false }), url: `${s.origin}/` });
    const dir = path.join(out, `localhost_${s.port}`);
    await fs.access(path.join(dir, 'manifest.json'));
    await assert.rejects(() => fs.access(path.join(dir, 'run-record.json')));
    await assert.rejects(() => fs.access(path.join(out, 'run-record.json')));
  } finally {
    s.server.close();
  }
});
