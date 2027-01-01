// test/diff.cli.test.js — exit codes of the real CLI, no browser needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';

const bin = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'shotsweep.js');

async function fixture(newPages) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shotsweep-cli-'));
  const png = Buffer.from(PNG.sync.write(new PNG({ width: 4, height: 4 })));
  const write = async (side, pages) => {
    const manifest = [];
    for (const p of pages) {
      const entry = { url: `https://x.com/${p.slug}`, mode: 'full', viewport: '4x4', timestamp: '2026-01-01T00:00:00Z' };
      if (p.error) entry.error = p.error;
      else {
        const file = path.join(dir, side, p.slug, 'full-4x4.png');
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, png);
        entry.file = file;
      }
      manifest.push(entry);
    }
    await fs.mkdir(path.join(dir, side), { recursive: true });
    await fs.writeFile(path.join(dir, side, 'manifest.json'), JSON.stringify(manifest));
  };
  await write('old', [{ slug: 'a' }, { slug: 'b' }]);
  await write('new', newPages);
  return dir;
}

const diff = (dir, ...extra) =>
  spawnSync(process.execPath, [bin, 'diff', path.join(dir, 'old/manifest.json'), path.join(dir, 'new/manifest.json'), '--out', path.join(dir, 'out'), '--json', ...extra], { encoding: 'utf8', cwd: dir });

test('CLI exits 0 when every page matches', async () => {
  const dir = await fixture([{ slug: 'a' }, { slug: 'b' }]);
  assert.equal(diff(dir).status, 0);
});

test('CLI exits 1 when a page failed to capture in the new run', async () => {
  const dir = await fixture([{ slug: 'a' }, { slug: 'b', error: 'Timeout' }]);
  const r = diff(dir);
  assert.equal(r.status, 1);
  assert.equal(JSON.parse(r.stdout).summary.captureFailed, 1);
});

test('CLI: a missing page passes by default (documented) and exits 1 with --fail-on-removed', async () => {
  const dir = await fixture([{ slug: 'a' }]);
  assert.equal(diff(dir).status, 0);
  assert.equal(diff(dir, '--fail-on-removed').status, 1);
});

test('CLI rejects a malformed --ignore region', async () => {
  const dir = await fixture([{ slug: 'a' }, { slug: 'b' }]);
  const r = diff(dir, '--ignore', 'nope');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /Invalid --ignore/);
});
