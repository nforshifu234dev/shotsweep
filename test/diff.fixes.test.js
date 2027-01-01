// test/diff.fixes.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { runDiff, findFailedJobs, parseIgnoreRegion } from '../src/diff.js';

async function makePng(filePath, { width = 20, height = 20, fill = [255, 255, 255, 255], patch } = {}) {
  const png = new PNG({ width, height });
  for (let i = 0; i < width * height; i++) png.data.set(fill, i * 4);
  if (patch) {
    for (let y = patch.y; y < patch.y + patch.h; y++) {
      for (let x = patch.x; x < patch.x + patch.w; x++) png.data.set(patch.color, (y * width + x) * 4);
    }
  }
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, PNG.sync.write(png));
}

/** Builds old/new runs from `{ old: [...], new: [...] }` page specs and returns runDiff inputs. */
async function setup(pages) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shotsweep-fix-'));
  const build = async (side, specs) => {
    const manifest = [];
    for (const spec of specs) {
      const entry = { url: spec.url, mode: 'full', viewport: '20x20', timestamp: spec.timestamp ?? '2026-01-01T00:00:00.000Z' };
      if (spec.error) entry.error = spec.error;
      else {
        const file = path.join(dir, side, spec.name ?? 'full-20x20.png').replace(/full-20x20\.png$/, `${spec.slug ?? 'p'}/full-20x20.png`);
        await makePng(file, spec.png);
        entry.file = file;
      }
      manifest.push(entry);
    }
    const manifestPath = path.join(dir, side, 'manifest.json');
    await fs.mkdir(path.dirname(manifestPath), { recursive: true });
    await fs.writeFile(manifestPath, JSON.stringify(manifest));
    return manifestPath;
  };
  return {
    dir,
    oldManifest: await build('old', pages.old),
    newManifest: await build('new', pages.new),
    out: path.join(dir, 'diff'),
  };
}

test('a page that FAILED to capture in the new run fails the diff (was: silently passed as "removed")', async () => {
  const s = await setup({
    old: [{ url: 'https://x.com/a', slug: 'a' }, { url: 'https://x.com/b', slug: 'b' }],
    new: [{ url: 'https://x.com/a', slug: 'a' }, { url: 'https://x.com/b', error: 'Timeout 30000ms exceeded' }],
  });
  const { summary, decision, results } = await runDiff(s);
  assert.equal(summary.captureFailed, 1);
  assert.equal(summary.removed, 0, 'a failed capture is not a page that disappeared');
  assert.equal(summary.regressions, 1);
  assert.equal(decision.verdict, 'fail');
  const failed = results.find((r) => r.status === 'capture-failed');
  assert.match(failed.error, /Timeout 30000ms exceeded/);
});

test('a newer error beats an older stale success in a merged manifest', async () => {
  const s = await setup({
    old: [{ url: 'https://x.com/a', slug: 'a' }],
    new: [
      { url: 'https://x.com/a', slug: 'a', timestamp: '2026-01-01T00:00:00.000Z' },
      { url: 'https://x.com/a', error: 'net::ERR_CONNECTION_REFUSED', timestamp: '2026-02-01T00:00:00.000Z' },
    ],
  });
  const { summary, decision } = await runDiff(s);
  assert.equal(summary.captureFailed, 1);
  assert.equal(summary.unchanged, 0, 'the stale screenshot must not be compared as if it were current');
  assert.equal(decision.verdict, 'fail');
});

test('a newer success after an older error is compared normally', async () => {
  const s = await setup({
    old: [{ url: 'https://x.com/a', slug: 'a' }],
    new: [
      { url: 'https://x.com/a', error: 'flaky', timestamp: '2026-01-01T00:00:00.000Z' },
      { url: 'https://x.com/a', slug: 'a', timestamp: '2026-02-01T00:00:00.000Z' },
    ],
  });
  const { summary, decision } = await runDiff(s);
  assert.equal(summary.captureFailed, 0);
  assert.equal(summary.unchanged, 1);
  assert.equal(decision.verdict, 'pass');
});

test('a page missing from the new run is reported but passes by default, and fails with failOnRemoved', async () => {
  const s = await setup({
    old: [{ url: 'https://x.com/a', slug: 'a' }, { url: 'https://x.com/gone', slug: 'g' }],
    new: [{ url: 'https://x.com/a', slug: 'a' }],
  });
  const byDefault = await runDiff(s);
  assert.equal(byDefault.summary.removed, 1);
  assert.equal(byDefault.decision.verdict, 'pass', 'documented default: removed pages are reported, not failed');

  const strict = await runDiff({ ...s, out: path.join(s.dir, 'diff2'), failOnRemoved: true });
  assert.equal(strict.summary.removed, 1);
  assert.equal(strict.decision.verdict, 'fail');
});

test('added pages pass by default and fail with failOnAdded', async () => {
  const s = await setup({
    old: [{ url: 'https://x.com/a', slug: 'a' }],
    new: [{ url: 'https://x.com/a', slug: 'a' }, { url: 'https://x.com/new', slug: 'n' }],
  });
  assert.equal((await runDiff(s)).decision.verdict, 'pass');
  assert.equal((await runDiff({ ...s, out: path.join(s.dir, 'd2'), failOnAdded: true })).decision.verdict, 'fail');
});

test('heightTolerance compares the shared top region instead of reporting a resize', async () => {
  const s = await setup({
    old: [{ url: 'https://x.com/a', slug: 'a', png: { height: 100 } }],
    new: [{ url: 'https://x.com/a', slug: 'a', png: { height: 104 } }],
  });
  assert.equal((await runDiff(s)).results[0].status, 'size-changed', 'default behaviour is unchanged');

  const tolerant = await runDiff({ ...s, out: path.join(s.dir, 'd2'), heightTolerance: 5 });
  assert.equal(tolerant.results[0].status, 'unchanged');
  assert.equal(tolerant.results[0].heightDelta, 4);

  const tooBig = await runDiff({ ...s, out: path.join(s.dir, 'd3'), heightTolerance: 3 });
  assert.equal(tooBig.results[0].status, 'size-changed');
});

test('heightTolerance still reports real content differences in the shared region, and never tolerates width changes', async () => {
  const s = await setup({
    old: [{ url: 'https://x.com/a', slug: 'a', png: { height: 100 } }],
    new: [{ url: 'https://x.com/a', slug: 'a', png: { height: 102, patch: { x: 0, y: 0, w: 20, h: 20, color: [0, 0, 0, 255] } } }],
  });
  const r = await runDiff({ ...s, heightTolerance: 10 });
  assert.equal(r.results[0].status, 'changed');

  const w = await setup({
    old: [{ url: 'https://x.com/a', slug: 'a', png: { width: 20 } }],
    new: [{ url: 'https://x.com/a', slug: 'a', png: { width: 21 } }],
  });
  assert.equal((await runDiff({ ...w, heightTolerance: 50 })).results[0].status, 'size-changed');
});

test('ignore regions exclude volatile areas (string and object forms, with url scoping)', async () => {
  const patch = { x: 2, y: 2, w: 6, h: 6, color: [0, 0, 255, 255] };
  const s = await setup({
    old: [{ url: 'https://x.com/a', slug: 'a' }],
    new: [{ url: 'https://x.com/a', slug: 'a', png: { patch } }],
  });
  assert.equal((await runDiff(s)).results[0].status, 'changed');

  const viaString = await runDiff({ ...s, out: path.join(s.dir, 'd2'), ignore: ['0,0,10,10'] });
  assert.equal(viaString.results[0].status, 'unchanged');

  const viaObject = await runDiff({ ...s, out: path.join(s.dir, 'd3'), ignore: [{ x: 0, y: 0, width: 10, height: 10, url: '/a' }] });
  assert.equal(viaObject.results[0].status, 'unchanged');

  const wrongUrl = await runDiff({ ...s, out: path.join(s.dir, 'd4'), ignore: [{ x: 0, y: 0, width: 10, height: 10, url: '/other' }] });
  assert.equal(wrongUrl.results[0].status, 'changed', 'a region scoped to another URL must not apply');

  const partial = await runDiff({ ...s, out: path.join(s.dir, 'd5'), ignore: ['0,0,4,4'] });
  assert.equal(partial.results[0].status, 'changed', 'a region that does not cover the change must not hide it');
});

test('ignore regions are clamped to the image and do not throw when partly outside', async () => {
  const s = await setup({ old: [{ url: 'https://x.com/a', slug: 'a' }], new: [{ url: 'https://x.com/a', slug: 'a' }] });
  const r = await runDiff({ ...s, ignore: ['10,10,500,500'] });
  assert.equal(r.results[0].status, 'unchanged');
});

test('pixelThreshold is applied (stricter sensitivity flags a subtle colour change)', async () => {
  const s = await setup({
    old: [{ url: 'https://x.com/a', slug: 'a', png: { fill: [200, 200, 200, 255] } }],
    new: [{ url: 'https://x.com/a', slug: 'a', png: { fill: [208, 208, 208, 255] } }],
  });
  assert.equal((await runDiff(s)).results[0].status, 'unchanged', 'default 0.1 tolerates a faint shift');
  assert.equal((await runDiff({ ...s, out: path.join(s.dir, 'd2'), pixelThreshold: 0 })).results[0].status, 'changed');
});

test('invalid diff options are rejected with clear messages', async () => {
  const s = await setup({ old: [{ url: 'https://x.com/a', slug: 'a' }], new: [{ url: 'https://x.com/a', slug: 'a' }] });
  await assert.rejects(() => runDiff({ ...s, pixelThreshold: 2 }), /pixelThreshold/);
  await assert.rejects(() => runDiff({ ...s, heightTolerance: -1 }), /heightTolerance/);
  await assert.rejects(() => runDiff({ ...s, ignore: ['1,2,3'] }), /x,y,width,height/);
  await assert.rejects(() => runDiff({ ...s, ignore: ['0,0,0,5'] }), /width\/height > 0/);
});

test('the report records the diff configuration actually used', async () => {
  const s = await setup({ old: [{ url: 'https://x.com/a', slug: 'a' }], new: [{ url: 'https://x.com/a', slug: 'a' }] });
  const { reportPath } = await runDiff({ ...s, heightTolerance: 7, ignore: ['0,0,5,5'], failOnRemoved: true });
  const report = JSON.parse(await fs.readFile(reportPath, 'utf8'));
  assert.equal(report.diffConfiguration.heightTolerance, 7);
  assert.equal(report.diffConfiguration.failOnRemoved, true);
  assert.deepEqual(report.diffConfiguration.ignore, [{ x: 0, y: 0, width: 5, height: 5 }]);
  assert.equal(report.summary.captureFailed, 0);
});

test('findFailedJobs and parseIgnoreRegion unit behaviour', () => {
  const failed = findFailedJobs([
    { url: 'https://x.com', mode: 'full', viewport: '1x1', file: 'a.png', timestamp: '2026-01-01T00:00:00Z' },
    { url: 'https://x.com/', mode: 'full', viewport: '1x1', error: 'boom', timestamp: '2026-01-02T00:00:00Z' },
  ]);
  assert.equal(failed.size, 1, 'URLs differing only by a trailing slash are the same job');
  assert.deepEqual(parseIgnoreRegion(' 1, 2, 3, 4 '), { x: 1, y: 2, width: 3, height: 4 });
  assert.throws(() => parseIgnoreRegion('a,b,c,d'), /Invalid ignore region/);
});
