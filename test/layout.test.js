// test/layout.test.js — per-site manifests / run-records and baseline layout (no browser needed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PNG } from 'pngjs';
import { siteOf, groupBySite, toSiteRelative, writeSiteManifests, writeSiteRunRecords } from '../src/layout.js';
import { siteDirNameFor, outDirFor } from '../src/inputs.js';
import { promoteBaseline } from '../src/baseline.js';
import { runDiff } from '../src/diff.js';

const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), 'shotsweep-layout-'));
const readJson = async (p) => JSON.parse(await fs.readFile(p, 'utf8'));
const exists = (p) => fs.access(p).then(() => true, () => false);

test('siteDirNameFor matches the folder outDirFor really uses, ports included', () => {
  assert.equal(siteDirNameFor('https://example.com/a/b'), 'example.com');
  assert.equal(siteDirNameFor('http://localhost:3000/'), 'localhost_3000');
  assert.equal(path.relative('out', outDirFor('out', 'http://localhost:3000/docs')).split(path.sep)[0], 'localhost_3000');
});

test('siteOf and groupBySite ignore items whose URL cannot be parsed', () => {
  assert.equal(siteOf({ url: 'not a url' }), null);
  assert.equal(siteOf({}), null);
  const groups = groupBySite([
    { url: 'https://a.com/1' }, { url: 'https://b.com:8080/x' }, { url: 'https://a.com/2' }, { url: '???' },
  ]);
  assert.deepEqual([...groups.keys()], ['a.com', 'b.com_8080']);
  assert.equal(groups.get('a.com').length, 2);
});

test('toSiteRelative strips the out dir and site folder, however the path was recorded', () => {
  assert.equal(toSiteRelative('out/a.com/home/full.png', 'out', 'a.com'), 'home/full.png');
  assert.equal(toSiteRelative('./out/a.com/home/full.png', './out', 'a.com'), 'home/full.png');
  // recorded from another working directory
  assert.equal(toSiteRelative('/elsewhere/shots/a.com/docs/full.png', 'out', 'a.com'), 'docs/full.png');
  // recorded on Windows
  assert.equal(toSiteRelative('out\\a.com\\docs\\full.png', 'out', 'a.com'), 'docs/full.png');
  // already site-relative, or not under the site at all: untouched, and idempotent
  assert.equal(toSiteRelative('home/full.png', 'out', 'a.com'), 'home/full.png');
  assert.equal(toSiteRelative(toSiteRelative('out/a.com/home/full.png', 'out', 'a.com'), 'out', 'a.com'), 'home/full.png');
  assert.equal(toSiteRelative(undefined, 'out', 'a.com'), undefined);
});

test('writeSiteManifests writes one self-contained manifest per site, including error entries', async () => {
  const out = await tmp();
  const entries = [
    { url: 'https://a.com/1', mode: 'full', viewport: '1x1', file: `${out}/a.com/1/full.png` },
    { url: 'https://a.com/2', mode: 'full', viewport: '1x1', error: 'boom' },
    { url: 'http://localhost:3000/', mode: 'full', viewport: '1x1', file: `${out}/localhost_3000/home/full.png` },
  ];
  const written = await writeSiteManifests(out, entries);
  assert.deepEqual(written.map((w) => [w.site, w.count]), [['a.com', 2], ['localhost_3000', 1]]);

  const a = await readJson(path.join(out, 'a.com', 'manifest.json'));
  assert.equal(a.length, 2);
  assert.equal(a[0].file, '1/full.png', 'paths are relative to the site folder');
  assert.equal(a[1].error, 'boom');
  assert.equal(a[1].file, undefined);
  assert.equal((await readJson(path.join(out, 'localhost_3000', 'manifest.json')))[0].file, 'home/full.png');
  assert.equal(await exists(path.join(out, 'manifest.json')), false, 'the root manifest is the caller\'s job and is not touched here');
});

test('writeSiteRunRecords slices the record per site and still writes one for a site where every page failed', async () => {
  const out = await tmp();
  const record = {
    recordVersion: 1, tool: { version: '1' }, browser: { browserName: 'chromium' }, runtime: { node: 'v22' },
    run: { total: 3, manifestPath: '/x/manifest.json' },
    artifacts: [
      { url: 'https://a.com/1', mode: 'full', viewport: '1x1', file: `${out}/a.com/1/full.png`, sha256: 'aa' },
      { url: 'https://a.com/2', mode: 'full', viewport: '1x1', file: `${out}/a.com/2/full.png`, sha256: 'bb' },
    ],
  };
  const runManifest = [
    ...record.artifacts,
    { url: 'https://dead.example/', mode: 'full', viewport: '1x1', error: 'ERR_CONNECTION_REFUSED' },
  ];
  const written = await writeSiteRunRecords(out, record, runManifest);
  assert.deepEqual(written.map((w) => w.site).sort(), ['a.com', 'dead.example']);

  const a = await readJson(path.join(out, 'a.com', 'run-record.json'));
  assert.deepEqual(a.scope, { site: 'a.com' });
  assert.equal(a.run.total, 2);
  assert.equal(a.run.manifestPath, path.resolve(out, 'a.com', 'manifest.json'));
  assert.deepEqual(a.artifacts.map((x) => x.file), ['1/full.png', '2/full.png']);
  assert.equal(a.browser.browserName, 'chromium', 'the environment fingerprint is carried along');

  const dead = await readJson(path.join(out, 'dead.example', 'run-record.json'));
  assert.equal(dead.artifacts.length, 0);
  assert.equal(dead.run.total, 1);
});

// ---- baselines keep the same layout -------------------------------------------------

const png = (rgba) => {
  const p = new PNG({ width: 8, height: 8 });
  for (let i = 0; i < 64; i++) p.data.set(rgba, i * 4);
  return PNG.sync.write(p);
};

/** A capture-shaped output folder: root manifest + a per-site manifest, as the real thing writes. */
async function makeRun(dir, name, color) {
  const out = path.join(dir, name);
  const file = path.join(out, 'example.com', 'home', 'full-8x8.png');
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, png(color));
  const entry = { url: 'https://example.com/', mode: 'full', viewport: '8x8', file, timestamp: '2026-01-01T00:00:00Z' };
  await fs.writeFile(path.join(out, 'manifest.json'), JSON.stringify([entry]));
  await writeSiteManifests(out, [entry]);
  const record = { recordVersion: 1, marker: name, browser: { browserName: 'chromium' }, run: {}, artifacts: [{ url: entry.url, mode: 'full', viewport: '8x8', file, sha256: 'x' }] };
  await fs.writeFile(path.join(out, 'run-record.json'), JSON.stringify(record));
  await writeSiteRunRecords(out, record, [entry]);
  return out;
}

test('approving a root manifest gives the baseline its own per-site manifest and record', async () => {
  const dir = await tmp();
  const run = await makeRun(dir, 'run1', [255, 0, 0, 255]);
  const baseline = path.join(dir, 'baseline');
  await promoteBaseline({ manifest: path.join(run, 'manifest.json'), to: baseline });

  assert.equal(await exists(path.join(baseline, 'example.com', 'home', 'full-8x8.png')), true);
  const site = await readJson(path.join(baseline, 'example.com', 'manifest.json'));
  assert.equal(site[0].file, 'home/full-8x8.png');
  assert.deepEqual((await readJson(path.join(baseline, 'example.com', 'run-record.json'))).scope, { site: 'example.com' });
  assert.equal((await readJson(path.join(baseline, 'run-record.json'))).marker, 'run1');
});

test('approving a single site folder lands it under <site>/ in the baseline, and diffs cleanly against it', async () => {
  const dir = await tmp();
  const run = await makeRun(dir, 'run1', [255, 0, 0, 255]);
  const baseline = path.join(dir, 'baseline');

  // Promote only the site folder's own manifest (what you'd do after carrying that folder elsewhere).
  const res = await promoteBaseline({ manifest: path.join(run, 'example.com', 'manifest.json'), to: baseline });
  assert.equal(res.promoted.length, 1);
  assert.equal(await exists(path.join(baseline, 'example.com', 'home', 'full-8x8.png')), true, 'not flattened into the baseline root');
  assert.equal(await exists(path.join(baseline, 'home')), false);

  const rootRecord = await readJson(path.join(baseline, 'run-record.json'));
  assert.equal(rootRecord.scope, undefined, 'the root record is not marked as site-scoped');
  assert.equal(rootRecord.browser.browserName, 'chromium');

  const same = await makeRun(dir, 'run2', [255, 0, 0, 255]);
  const diff = await runDiff({ oldManifest: path.join(baseline, 'manifest.json'), newManifest: path.join(same, 'manifest.json'), out: path.join(dir, 'diff') });
  assert.equal(diff.summary.unchanged, 1);
  assert.equal(diff.decision.verdict, 'pass');
});

test('a site folder manifest can be diffed on its own after the folder is moved somewhere else', async () => {
  const dir = await tmp();
  const a = await makeRun(dir, 'runA', [255, 0, 0, 255]);
  const b = await makeRun(dir, 'runB', [0, 0, 255, 255]);

  // carry each site folder to a brand-new location
  const carriedA = path.join(dir, 'carried-A');
  const carriedB = path.join(dir, 'carried-B');
  await fs.cp(path.join(a, 'example.com'), carriedA, { recursive: true });
  await fs.cp(path.join(b, 'example.com'), carriedB, { recursive: true });
  await fs.rm(a, { recursive: true });
  await fs.rm(b, { recursive: true });

  const r = await runDiff({ oldManifest: path.join(carriedA, 'manifest.json'), newManifest: path.join(carriedB, 'manifest.json'), out: path.join(dir, 'diff') });
  assert.equal(r.summary.changed, 1, 'the red -> blue change is found using only the carried folders');
  assert.equal(r.decision.verdict, 'fail');
  assert.equal(r.environment.comparable, true, 'the carried folder brought its run-record, so drift checking still works');
});
