// test/baseline.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { promoteBaseline } from '../src/baseline.js';
import { runDiff } from '../src/diff.js';

const png = (color) => {
  const p = new PNG({ width: 10, height: 10 });
  for (let i = 0; i < 100; i++) p.data.set(color, i * 4);
  return PNG.sync.write(p);
};

async function makeRun(dir, side, pages) {
  const manifest = [];
  for (const [slug, color, extra] of pages) {
    if (extra?.error) { manifest.push({ url: `https://x.com/${slug}`, mode: 'full', viewport: '10x10', error: extra.error, timestamp: '2026-03-01T00:00:00Z' }); continue; }
    const file = path.join(dir, side, 'x.com-443', slug, 'full-10x10.png');
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, png(color));
    manifest.push({ url: `https://x.com/${slug}`, mode: 'full', viewport: '10x10', file, timestamp: '2026-01-01T00:00:00Z' });
  }
  const m = path.join(dir, side, 'manifest.json');
  await fs.writeFile(m, JSON.stringify(manifest));
  await fs.writeFile(path.join(dir, side, 'run-record.json'), JSON.stringify({ recordVersion: 1, marker: side }));
  return m;
}

const RED = [255, 0, 0, 255], BLUE = [0, 0, 255, 255], GREEN = [0, 255, 0, 255];

test('approve promotes a whole run into a baseline that the next diff matches against', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shotsweep-base-'));
  const run1 = await makeRun(dir, 'run1', [['a', RED], ['b', RED]]);
  const baseline = path.join(dir, 'baseline');

  const res = await promoteBaseline({ manifest: run1, to: baseline });
  assert.equal(res.promoted.length, 2);

  const run2 = await makeRun(dir, 'run2', [['a', RED], ['b', RED]]);
  const diff = await runDiff({ oldManifest: path.join(baseline, 'manifest.json'), newManifest: run2, out: path.join(dir, 'diff') });
  assert.equal(diff.decision.verdict, 'pass');
  assert.equal(diff.summary.unchanged, 2);

  const record = JSON.parse(await fs.readFile(path.join(baseline, 'run-record.json'), 'utf8'));
  assert.equal(record.marker, 'run1', 'a full promotion adopts the run record');
});

test('approve --from-report promotes only flagged pages and leaves the rest of the baseline alone', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shotsweep-base-'));
  const baseline = path.join(dir, 'baseline');
  await promoteBaseline({ manifest: await makeRun(dir, 'run1', [['a', RED], ['b', RED]]), to: baseline });

  const run2 = await makeRun(dir, 'run2', [['a', BLUE], ['b', GREEN]]); // both changed
  // Only page `a` is flagged in this (hand-edited) report.
  const { reportPath, results } = await runDiff({ oldManifest: path.join(baseline, 'manifest.json'), newManifest: run2, out: path.join(dir, 'diff') });
  const report = JSON.parse(await fs.readFile(reportPath, 'utf8'));
  report.results = report.results.filter((r) => r.url.endsWith('/a'));
  const trimmed = path.join(dir, 'trimmed-report.json');
  await fs.writeFile(trimmed, JSON.stringify(report));
  assert.equal(results.filter((r) => r.status === 'changed').length, 2);

  const res = await promoteBaseline({ manifest: run2, to: baseline, fromReport: trimmed });
  assert.equal(res.promoted.length, 1);
  assert.equal(res.skipped, 1);

  const after = await runDiff({ oldManifest: path.join(baseline, 'manifest.json'), newManifest: run2, out: path.join(dir, 'diff2') });
  assert.equal(after.results.find((r) => r.url.endsWith('/a')).status, 'unchanged', 'a was approved');
  assert.equal(after.results.find((r) => r.url.endsWith('/b')).status, 'changed', 'b was not approved, so it still differs');

  const record = JSON.parse(await fs.readFile(path.join(baseline, 'run-record.json'), 'utf8'));
  assert.equal(record.marker, 'run1', 'a partial promotion keeps the baseline run record');
});

test('approve never promotes a page whose latest capture failed, and writes an audit log', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shotsweep-base-'));
  const run = await makeRun(dir, 'run1', [['a', RED], ['b', RED, { error: 'Timeout' }]]);
  const baseline = path.join(dir, 'baseline');
  const res = await promoteBaseline({ manifest: run, to: baseline });
  assert.equal(res.promoted.length, 1);

  const log = JSON.parse(await fs.readFile(path.join(baseline, 'approvals.json'), 'utf8'));
  assert.equal(log.length, 1);
  assert.equal(log[0].count, 1);
  assert.match(log[0].files[0].sha256, /^[0-9a-f]{64}$/);

  await promoteBaseline({ manifest: run, to: baseline });
  assert.equal(JSON.parse(await fs.readFile(path.join(baseline, 'approvals.json'), 'utf8')).length, 2, 'approvals append');
});

test('approve --dry-run touches nothing', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shotsweep-base-'));
  const run = await makeRun(dir, 'run1', [['a', RED]]);
  const baseline = path.join(dir, 'baseline');
  const res = await promoteBaseline({ manifest: run, to: baseline, dryRun: true });
  assert.equal(res.promoted.length, 1);
  await assert.rejects(() => fs.access(baseline));
});

test('approve fails clearly on a missing screenshot or a bad report', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shotsweep-base-'));
  const run = await makeRun(dir, 'run1', [['a', RED]]);
  await fs.rm(path.join(dir, 'run1', 'x.com-443', 'a', 'full-10x10.png'));
  await assert.rejects(() => promoteBaseline({ manifest: run, to: path.join(dir, 'b') }), /missing/);

  const ok = await makeRun(dir, 'run2', [['a', RED]]);
  await fs.writeFile(path.join(dir, 'bad.json'), '{"nope":1}');
  await assert.rejects(() => promoteBaseline({ manifest: ok, to: path.join(dir, 'b2'), fromReport: path.join(dir, 'bad.json') }), /diff-report/);
});
