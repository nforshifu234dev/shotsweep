// test/mask-browser-resume.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskOptions } from '../src/mask.js';
import { parseBrowserName, launchBrowser } from '../src/browser.js';
import { findCompletedJobs } from '../src/manifest.js';
import { compareEnvironments } from '../src/provenance.js';

test('maskOptions builds locators from selectors, and is empty when nothing is masked', () => {
  const page = { locator: (sel) => ({ sel }) };
  assert.deepEqual(maskOptions(page, {}), {});
  assert.deepEqual(maskOptions(page, { mask: [] }), {});
  assert.deepEqual(maskOptions(page, { mask: ['  '] }), {});
  const out = maskOptions(page, { mask: ['.ad', '#clock'], maskColor: '#000' });
  assert.deepEqual(out.mask, [{ sel: '.ad' }, { sel: '#clock' }]);
  assert.equal(out.maskColor, '#000');
  assert.deepEqual(maskOptions(page, { mask: '.single' }).mask, [{ sel: '.single' }], 'a config-file string works too');
});

test('parseBrowserName accepts the three engines and rejects the rest', () => {
  assert.equal(parseBrowserName(), 'chromium');
  assert.equal(parseBrowserName(' Firefox '), 'firefox');
  assert.equal(parseBrowserName('webkit'), 'webkit');
  assert.throws(() => parseBrowserName('safari'), /Invalid --browser/);
  assert.throws(() => parseBrowserName('toString'), /Invalid --browser/, 'prototype keys are not engines');
});

test('launchBrowser rejects an unknown engine before touching Playwright', async () => {
  await assert.rejects(() => launchBrowser('netscape'), /Expected one of: chromium, firefox, webkit/);
});

test('drift detection names the engine and flags an engine switch', () => {
  const rec = (name, version) => ({ tool: { version: '1' }, browser: { playwrightVersion: '1', browserName: name, browserVersion: version }, runtime: { node: 'v22', platform: 'linux', arch: 'x64' } });
  const same = compareEnvironments(rec('chromium', '1'), rec('chromium', '2'));
  assert.ok(same.drift.some((l) => l.startsWith('Chromium version differs')));
  const ff = compareEnvironments(rec('firefox', '1'), rec('firefox', '2'));
  assert.ok(ff.drift.some((l) => l.startsWith('Firefox version differs')));
  const switched = compareEnvironments(rec('chromium', '1'), rec('webkit', '1'));
  assert.ok(switched.drift.some((l) => l.includes('Browser engine differs')));
});

test('findCompletedJobs covers full, sections and element jobs and respects deleted files', async () => {
  const exists = new Set(['f.png', 's1.png', 's2.png', 'e.png']);
  const fileExists = async (f) => exists.has(f);
  const t = '2026-01-01T00:00:00.000Z';
  const entries = [
    { url: 'https://x.com', mode: 'full', viewport: '1x1', file: 'f.png', timestamp: t },
    { url: 'https://x.com', mode: 'sections', viewport: '1x1', file: 's1.png', timestamp: t },
    { url: 'https://x.com', mode: 'sections', viewport: '1x1', file: 's2.png', timestamp: t },
    { url: 'https://x.com', mode: 'element', viewport: '1x1', selector: '.hero', file: 'e.png', timestamp: t },
  ];
  assert.equal((await findCompletedJobs(entries, fileExists)).size, 3);

  exists.delete('s2.png'); // one slice gone: the whole sections job must re-run
  const afterDelete = await findCompletedJobs(entries, fileExists);
  assert.equal(afterDelete.size, 2);
  assert.ok(!afterDelete.has('https://x.com::sections::1x1::'));
});

test('findCompletedJobs treats a newer failure as incomplete and a newer success as complete', async () => {
  const fileExists = async () => true;
  const job = { url: 'https://x.com', mode: 'full', viewport: '1x1' };
  const failedLater = [
    { ...job, file: 'f.png', timestamp: '2026-01-01T00:00:00Z' },
    { ...job, error: 'boom', timestamp: '2026-02-01T00:00:00Z' },
  ];
  assert.equal((await findCompletedJobs(failedLater, fileExists)).size, 0);
  const recovered = [
    { ...job, error: 'boom', timestamp: '2026-01-01T00:00:00Z' },
    { ...job, file: 'f.png', timestamp: '2026-02-01T00:00:00Z' },
  ];
  assert.equal((await findCompletedJobs(recovered, fileExists)).size, 1);
});
