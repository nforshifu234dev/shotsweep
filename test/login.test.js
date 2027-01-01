// test/login.test.js — drives recordLoginSession with a fake browser (no Chromium needed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { recordLoginSession } from '../src/auth.js';

function fakeBrowser({ urlAfter, passwordVisibleAfter, successAppears }) {
  const state = { url: 'https://x.com/login', submitted: false, saved: false };
  const page = {
    url: () => state.url,
    goto: async () => {},
    waitForLoadState: async () => {},
    fill: async () => {},
    click: async () => { state.submitted = true; state.url = urlAfter ?? state.url; },
    waitForSelector: async () => { if (!successAppears) throw new Error('timeout'); },
    locator: () => ({ first: () => ({ isVisible: async () => passwordVisibleAfter }) }),
  };
  const context = {
    newPage: async () => page,
    storageState: async ({ path: p }) => { state.saved = true; await fs.writeFile(p, '{}'); },
    close: async () => {},
  };
  return { browser: { newContext: async () => context }, state };
}

const base = async () => ({
  loginUrl: 'https://x.com/login', emailSelector: '#e', passwordSelector: '#p', submitSelector: '#s',
  email: 'a@b.c', password: 'pw',
  sessionOut: path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'shotsweep-login-')), 'auth.json'),
});

test('with --success-selector, a login that never reaches it fails and saves NO session', async () => {
  const { browser, state } = fakeBrowser({ successAppears: false, passwordVisibleAfter: true });
  const opts = await base();
  await assert.rejects(() => recordLoginSession(browser, { ...opts, successSelector: '.dashboard', successTimeout: 50 }), /does not appear to have succeeded/);
  assert.equal(state.saved, false);
  await assert.rejects(() => fs.access(opts.sessionOut));
});

test('with --success-selector, a successful login saves the session', async () => {
  const { browser, state } = fakeBrowser({ successAppears: true, urlAfter: 'https://x.com/home', passwordVisibleAfter: false });
  const opts = await base();
  await recordLoginSession(browser, { ...opts, successSelector: '.dashboard' });
  assert.equal(state.saved, true);
});

test('without a success selector, a login that looks failed warns but still saves', async () => {
  const { browser, state } = fakeBrowser({ passwordVisibleAfter: true });
  const warnings = [];
  await recordLoginSession(browser, { ...(await base()), onWarning: (m) => warnings.push(m) });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /--success-selector/);
  assert.equal(state.saved, true);
});

test('without a success selector, a normal redirect after login does not warn', async () => {
  const { browser } = fakeBrowser({ urlAfter: 'https://x.com/home', passwordVisibleAfter: false });
  const warnings = [];
  await recordLoginSession(browser, { ...(await base()), onWarning: (m) => warnings.push(m) });
  assert.deepEqual(warnings, []);
});
