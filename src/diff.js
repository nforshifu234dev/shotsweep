import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import { loadRunRecordFor, compareEnvironments, sha256File } from './provenance.js';

/**
 * Named `--threshold` presets, expressed as the fraction of differing pixels
 * a page can have before `shotsweep diff` marks it `'changed'`. These exist
 * so someone using `diff` doesn't have to reason about a raw 0–1 ratio to get
 * a sensible starting point.
 *
 * @type {Record<string, number>}
 */
export const THRESHOLD_PRESETS = {
  /** 0.01% of pixels — flags nearly any visual difference, including anti-aliasing noise. Good for pixel-perfect design systems or icon/logo pages. */
  strict: 0.0001,
  /** 0.1% of pixels — the CLI's default. A reasonable starting point for most sites. */
  default: 0.001,
  /** 1% of pixels — tolerates minor rendering noise (font hinting, anti-aliasing) that can differ slightly between machines/CI runners. */
  loose: 0.01,
};

/**
 * Normalizes a `--threshold` value — however it was written — into the plain
 * 0–1 fraction {@link runDiff} expects. Accepts:
 * - A raw fraction between 0 and 1, e.g. `0.001` (already what `runDiff` wants).
 * - A percentage string, e.g. `"0.1%"` (parsed to `0.001`) — often more
 *   intuitive than a bare ratio, since "0.1% of pixels differ" reads directly.
 * - A named preset — `'strict'`, `'default'`, or `'loose'` (see {@link THRESHOLD_PRESETS})
 *   for when you just want a sensible value without doing the math.
 *
 * Used both as the Commander parser for `--threshold` and to normalize a
 * threshold value that came from a config file instead of the CLI (config
 * values skip Commander's parser, so they need the same normalization
 * applied explicitly).
 *
 * @param {number|string} value - The raw threshold value from the CLI flag or a config file.
 * @returns {number} The threshold as a fraction between 0 and 1.
 * @throws {Error} If `value` doesn't match any of the accepted forms, or is outside 0–1.
 */
export function normalizeThreshold(value) {
  if (typeof value === 'number' && !Number.isNaN(value) && value >= 0 && value <= 1) {
    return value;
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();

    if (trimmed in THRESHOLD_PRESETS) {
      return THRESHOLD_PRESETS[trimmed];
    }

    const percentMatch = /^(\d+(\.\d+)?)\s*%$/.exec(trimmed);
    if (percentMatch) {
      const asFraction = Number(percentMatch[1]) / 100;
      if (asFraction >= 0 && asFraction <= 1) {
        return asFraction;
      }
    }

    const asNumber = Number(trimmed);
    if (!Number.isNaN(asNumber) && asNumber >= 0 && asNumber <= 1) {
      return asNumber;
    }
  }

  throw new Error(
    `Invalid --threshold "${value}". Use a fraction between 0 and 1 (e.g. 0.001 = 0.1% of pixels), ` +
      `a percentage like "0.1%", or one of: ${Object.keys(THRESHOLD_PRESETS).join(', ')}.`
  );
}

/**
 * Builds the identity key used to match a manifest entry from one run to its
 * counterpart in another run, based on URL, viewport, and screenshot file name.
 *
 * @param {object} entry - A manifest entry.
 * @param {string} entry.url - The URL the entry was captured from.
 * @param {string} entry.viewport - The `WxH` viewport string for the entry.
 * @param {string} [entry.file] - Path to the screenshot file.
 * @returns {string} A composite key identifying this URL/viewport/file combination.
 */
export function keyFor(entry) {
  // Canonicalise the URL so `https://x.com` and `https://x.com/` (which are
  // the same page, but were recorded differently depending on how the URL was
  // typed) still match across runs. Split on both slash styles because a
  // manifest written on Windows can be diffed on Linux CI and vice versa.
  let url = entry.url;
  try {
    url = new URL(entry.url).href;
  } catch {
    // keep the raw string if it isn't a valid URL
  }
  const fileName = String(entry.file || '').split(/[\\/]/).pop();
  return `${url}::${entry.viewport}::${fileName}`;
}

/**
 * Reads and parses a `manifest.json` file from a previous capture run.
 *
 * @param {string} manifestPath - Path to the manifest JSON file.
 * @returns {Promise<object[]>} The parsed manifest entries, or `[]` if the file didn't contain an array.
 */
export async function readManifest(manifestPath) {
  const raw = (await fs.readFile(manifestPath, 'utf8')).replace(/^\uFEFF/, '');
  let data;
  try {
    data = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Could not parse ${manifestPath}: ${err.message}`);
  }
  if (!Array.isArray(data)) {
    throw new Error(`${manifestPath} doesn't look like a ShotSweep manifest (expected a JSON array).`);
  }
  return data;
}

/**
 * Finds a manifest entry's screenshot on disk.
 *
 * `file` is recorded relative to the directory the capture was *run from*,
 * and (before this was normalised) with that machine's path separators — so
 * a manifest moved to another folder, another machine, or from Windows to
 * Linux CI won't resolve as-is. Tries, in order: the path as recorded
 * (separators normalised), the path relative to the manifest's folder, and
 * progressively shorter tails of the path under the manifest's folder (which
 * handles `file: "screenshots/example.com/home/full.png"` sitting beside a
 * `screenshots/manifest.json`).
 *
 * @param {string} manifestPath - Path to the manifest the entry came from.
 * @param {string} file - The entry's recorded `file` value.
 * @returns {Promise<string>} The first candidate that exists, or the normalised original if none do.
 */
export async function resolveManifestFile(manifestPath, file) {
  const normalized = String(file).replace(/\\/g, '/');
  const manifestDir = path.dirname(path.resolve(manifestPath));
  const segments = normalized.split('/').filter((seg) => seg && seg !== '.');

  const candidates = [normalized, path.resolve(manifestDir, normalized)];
  for (let i = 1; i < segments.length; i++) {
    candidates.push(path.join(manifestDir, ...segments.slice(i)));
  }

  for (const candidate of candidates) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      // try the next candidate
    }
  }
  return normalized;
}

/**
 * Reads a PNG file from disk and decodes it into a pixel buffer.
 *
 * @param {string} filePath - Path to the PNG file.
 * @returns {Promise<import('pngjs').PNG>} The decoded PNG image.
 */
async function loadPng(filePath) {
  const buffer = await fs.readFile(filePath);
  return PNG.sync.read(buffer);
}

/**
 * Canonical identity of a capture *job* (URL + mode + viewport + selector),
 * independent of which screenshot file(s) it produced. Used to decide whether
 * a job's most recent attempt failed.
 *
 * @param {object} entry - A manifest entry.
 * @returns {string}
 */
function jobIdentity(entry) {
  let url = entry.url;
  try {
    url = new URL(entry.url).href;
  } catch {
    // keep the raw string
  }
  return [url, entry.mode ?? 'full', entry.viewport, entry.selector ?? ''].join('::');
}

/**
 * Finds jobs whose *latest* attempt in a manifest was an error.
 *
 * A merged manifest can hold both a stale success from an earlier run and a
 * fresh error from the latest one (the success is deliberately kept so
 * `--resume` history isn't lost). Diffing that stale screenshot as if it were
 * current would hide a failed capture, so the newest timestamp decides.
 *
 * @param {object[]} entries - All entries from one manifest, errors included.
 * @returns {Map<string, string>} Job identity -> the error message of the latest failed attempt.
 */
export function findFailedJobs(entries) {
  const latest = new Map();
  for (const entry of entries) {
    const id = jobIdentity(entry);
    const time = Date.parse(entry.timestamp ?? '') || 0;
    const ok = !entry.error && !!entry.file;
    const prev = latest.get(id);
    // On equal timestamps an error wins: fail closed.
    if (!prev || time > prev.time || (time === prev.time && !ok)) {
      latest.set(id, { time, ok, error: entry.error });
    }
  }
  const failed = new Map();
  for (const [id, info] of latest) if (!info.ok) failed.set(id, info.error ?? 'capture failed');
  return failed;
}

/**
 * Parses an ignore-region spec into `{ x, y, width, height, url? }`.
 * Accepts the CLI string form `"x,y,width,height"` or an object (config files).
 *
 * @param {string|object} spec
 * @returns {{ x: number, y: number, width: number, height: number, url?: string }}
 * @throws {Error} If the spec is malformed.
 */
export function parseIgnoreRegion(spec) {
  let region;
  if (typeof spec === 'string') {
    const parts = spec.split(',').map((p) => Number(p.trim()));
    if (parts.length !== 4) {
      throw new Error(`Invalid --ignore "${spec}". Expected "x,y,width,height" in pixels, e.g. "0,0,1440,80".`);
    }
    region = { x: parts[0], y: parts[1], width: parts[2], height: parts[3] };
  } else if (spec && typeof spec === 'object') {
    region = { x: Number(spec.x), y: Number(spec.y), width: Number(spec.width), height: Number(spec.height) };
    if (spec.url !== undefined) region.url = String(spec.url);
  } else {
    throw new Error(`Invalid ignore region: ${JSON.stringify(spec)}.`);
  }
  const { x, y, width, height } = region;
  if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || width <= 0 || height <= 0) {
    throw new Error(`Invalid ignore region ${JSON.stringify(spec)}: x/y must be >= 0 and width/height > 0.`);
  }
  return region;
}

/**
 * Paints the given regions solid black in an RGBA buffer so they compare equal.
 * Operates in place, so callers pass a copy.
 *
 * @param {Buffer} data - RGBA pixel data.
 * @param {number} width - Image width.
 * @param {number} height - Image height.
 * @param {{ x: number, y: number, width: number, height: number }[]} regions
 * @returns {number} Number of pixels masked.
 */
function maskRegions(data, width, height, regions) {
  let masked = 0;
  for (const r of regions) {
    const x0 = Math.max(0, Math.floor(r.x));
    const y0 = Math.max(0, Math.floor(r.y));
    const x1 = Math.min(width, Math.ceil(r.x + r.width));
    const y1 = Math.min(height, Math.ceil(r.y + r.height));
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const i = (y * width + x) * 4;
        data[i] = 0; data[i + 1] = 0; data[i + 2] = 0; data[i + 3] = 255;
        masked++;
      }
    }
  }
  return masked;
}

/**
 * Crops an RGBA buffer to `height` rows (keeps the top of the image).
 *
 * @param {Buffer} data
 * @param {number} width
 * @param {number} height
 * @returns {Buffer}
 */
function cropRows(data, width, height) {
  return Buffer.from(data.subarray(0, width * height * 4));
}

/**
 * Compares two capture runs by their manifests and reports which pages
 * changed, were added, were removed, were resized, or stayed the same.
 *
 * Entries are matched by URL, viewport, and screenshot file name (see
 * {@link keyFor}). Matched pairs of the same dimensions are pixel-diffed with
 * `pixelmatch`; if the fraction of differing pixels exceeds `threshold`, the
 * page is marked `'changed'` and `old.png`/`new.png`/`diff.png` are written
 * to a per-pair folder under `out`. A JSON report is always written to
 * `<out>/diff-report.json`.
 *
 * @param {object} params
 * @param {string} params.oldManifest - Path to the earlier run's `manifest.json`.
 * @param {string} params.newManifest - Path to the newer run's `manifest.json`.
 * @param {string} params.out - Directory to write diff images and the report to.
 * @param {number} [params.threshold=0.001] - Fraction of differing pixels (0–1) above which a page counts as `'changed'`.
 * @param {number} [params.pixelThreshold=0.1] - pixelmatch's per-pixel colour sensitivity (0–1); lower is stricter.
 * @param {number} [params.heightTolerance=0] - Pixels of page-height difference tolerated (same width only). Within the tolerance the shared top region is compared instead of reporting `'size-changed'`.
 * @param {(string|object)[]} [params.ignore=[]] - Regions excluded from comparison: `"x,y,w,h"` strings or `{ x, y, width, height, url? }` objects (`url` limits a region to URLs containing that text).
 * @param {boolean} [params.failOnRemoved=false] - Count pages that exist only in the old run as regressions (by default they are reported but pass).
 * @param {boolean} [params.failOnAdded=false] - Count pages that only exist in the new run as regressions.
 * @returns {Promise<{ summary: { changed: number, unchanged: number, added: number, removed: number, sizeChanged: number, errors: number, captureFailed: number, regressions: number }, results: object[], reportPath: string, environment: { comparable: boolean, drift: string[] }, decision: { verdict: 'pass'|'fail', regressions: number, environmentDriftDetected: boolean } }>}
 *   A summary of change counts by status, the full per-page result list, the path the JSON report was written to,
 *   the environment-drift comparison between the two runs' provenance records (see {@link compareEnvironments}
 *   — `comparable: false` if either run has no `run-record.json`), and a top-level pass/fail decision.
 */
export async function runDiff({
  oldManifest, newManifest, out, threshold,
  pixelThreshold = 0.1, heightTolerance = 0, ignore = [],
  failOnRemoved = false, failOnAdded = false,
}) {
  if (!(typeof pixelThreshold === 'number' && pixelThreshold >= 0 && pixelThreshold <= 1)) {
    throw new Error(`Invalid pixelThreshold "${pixelThreshold}". Expected a number between 0 and 1.`);
  }
  if (!(Number.isInteger(heightTolerance) && heightTolerance >= 0)) {
    throw new Error(`Invalid heightTolerance "${heightTolerance}". Expected 0 or a positive integer (pixels).`);
  }
  const ignoreRegions = (Array.isArray(ignore) ? ignore : [ignore]).filter((r) => r !== undefined && r !== null).map(parseIgnoreRegion);

  const loadEntries = async (manifestPath) => {
    const all = await readManifest(manifestPath);
    const entries = all.filter((e) => !e.error && e.file);
    const resolved = await Promise.all(
      entries.map(async (e) => ({ ...e, file: await resolveManifestFile(manifestPath, e.file) })),
    );
    return { entries: resolved, failed: findFailedJobs(all) };
  };
  const { entries: oldEntries } = await loadEntries(oldManifest);
  const { entries: newEntries, failed: newFailed } = await loadEntries(newManifest);

  // Provenance: pull in each side's run-record (if one was written) so the
  // report can flag when a visual diff might be explained by the runs
  // themselves not executing under the same conditions, rather than by an
  // actual change to the pages. Missing on either side just means no
  // drift check runs — it never blocks the diff itself.
  const [oldRecord, newRecord] = await Promise.all([
    loadRunRecordFor(oldManifest),
    loadRunRecordFor(newManifest),
  ]);
  const environment = compareEnvironments(oldRecord, newRecord);

  const oldByKey = new Map(oldEntries.map((e) => [keyFor(e), e]));
  const newByKey = new Map(newEntries.map((e) => [keyFor(e), e]));
  const allKeys = new Set([...oldByKey.keys(), ...newByKey.keys()]);

  const results = [];
  await fs.mkdir(out, { recursive: true });

  for (const key of allKeys) {
    const oldEntry = oldByKey.get(key);
    const newEntry = newByKey.get(key);

    // The latest attempt for this page in the new run failed: that is a
    // failed capture, not a page that quietly disappeared or one whose
    // older screenshot is still good.
    const probe = newEntry ?? oldEntry;
    const failure = newFailed.get(jobIdentity(probe));
    if (failure !== undefined) {
      newFailed.delete(jobIdentity(probe));
      results.push({
        key, url: probe.url, viewport: probe.viewport, status: 'capture-failed',
        error: `Capture failed in the new run: ${failure}`,
      });
      continue;
    }

    if (oldEntry && !newEntry) {
      results.push({ key, url: oldEntry.url, viewport: oldEntry.viewport, status: 'removed' });
      continue;
    }
    if (!oldEntry && newEntry) {
      results.push({ key, url: newEntry.url, viewport: newEntry.viewport, status: 'added' });
      continue;
    }

    let oldPng;
    let newPng;
    try {
      [oldPng, newPng] = await Promise.all([loadPng(oldEntry.file), loadPng(newEntry.file)]);
    } catch (err) {
      // A screenshot listed in a manifest that is missing or isn't a valid PNG
      // can't be compared. Report it per-page (and fail the run) instead of
      // aborting the whole diff with a stack trace.
      results.push({
        key, url: newEntry.url, viewport: newEntry.viewport, status: 'error',
        error: `Could not compare screenshots: ${err.message}`,
      });
      continue;
    }

    const sameWidth = oldPng.width === newPng.width;
    const heightDelta = Math.abs(oldPng.height - newPng.height);
    const withinTolerance = sameWidth && heightDelta > 0 && heightDelta <= heightTolerance;

    if (!sameWidth || (heightDelta > 0 && !withinTolerance)) {
      results.push({
        key, url: newEntry.url, viewport: newEntry.viewport, status: 'size-changed',
        oldDimensions: `${oldPng.width}x${oldPng.height}`,
        newDimensions: `${newPng.width}x${newPng.height}`,
      });
      continue;
    }

    // Compare the shared top region when a small height difference is tolerated.
    const width = newPng.width;
    const height = Math.min(oldPng.height, newPng.height);
    let oldData = withinTolerance ? cropRows(oldPng.data, width, height) : Buffer.from(oldPng.data);
    let newData = withinTolerance ? cropRows(newPng.data, width, height) : Buffer.from(newPng.data);

    const regions = ignoreRegions.filter((r) => r.url === undefined || String(newEntry.url).includes(r.url));
    if (regions.length) {
      maskRegions(oldData, width, height, regions);
      maskRegions(newData, width, height, regions);
    }

    const diffPng = new PNG({ width, height });
    const diffPixels = pixelmatch(oldData, newData, diffPng.data, width, height, {
      threshold: pixelThreshold,
    });
    const totalPixels = width * height;
    const diffRatio = diffPixels / totalPixels;
    const changed = diffRatio > (threshold ?? 0.001);

    let diffImage = null;
    let oldImage = null;
    let newImage = null;
    let artifactHashes = null;

    if (changed) {
      // The hash keeps long keys (many section files of one long URL differ
      // only at the very end) from being truncated into the same folder.
      const keyHash = crypto.createHash('sha256').update(key).digest('hex').slice(0, 8);
      const safeName = `${key.replace(/[^a-z0-9]+/gi, '_').slice(0, 100)}_${keyHash}`;
      const pairDir = path.join(out, safeName);
      await fs.mkdir(pairDir, { recursive: true });

      oldImage = path.join(pairDir, 'old.png');
      newImage = path.join(pairDir, 'new.png');
      diffImage = path.join(pairDir, 'diff.png');

      await Promise.all([
        fs.copyFile(oldEntry.file, oldImage),
        fs.copyFile(newEntry.file, newImage),
        fs.writeFile(diffImage, PNG.sync.write(diffPng)),
      ]);

      // Content hashes of the exact bytes written above — lets an auditor
      // confirm later that old.png/new.png/diff.png haven't been swapped
      // or altered since this run produced them.
      const [oldHash, newHash, diffHash] = await Promise.all([
        sha256File(oldImage),
        sha256File(newImage),
        sha256File(diffImage),
      ]);
      artifactHashes = { old: oldHash, new: newHash, diff: diffHash };
    }

    results.push({
      key, url: newEntry.url, viewport: newEntry.viewport,
      status: changed ? 'changed' : 'unchanged',
      diffPixels, totalPixels, diffRatio,
      ...(withinTolerance ? { heightDelta, toleratedHeightChange: `${oldPng.height} -> ${newPng.height}` } : {}),
      oldImage, newImage, diffImage, artifactHashes,
    });
  }

  for (const [id, error] of newFailed) {
    const [url, , viewport] = id.split('::');
    results.push({
      key: id, url, viewport, status: 'capture-failed',
      error: `Capture failed in the new run: ${error}`,
    });
  }

  const summary = {
    changed: results.filter((r) => r.status === 'changed').length,
    unchanged: results.filter((r) => r.status === 'unchanged').length,
    added: results.filter((r) => r.status === 'added').length,
    removed: results.filter((r) => r.status === 'removed').length,
    sizeChanged: results.filter((r) => r.status === 'size-changed').length,
    errors: results.filter((r) => r.status === 'error').length,
    captureFailed: results.filter((r) => r.status === 'capture-failed').length,
  };

  // Fail closed: a page that couldn't be compared is not a page that passed.
  // A page whose capture failed is never a page that passed. Added/removed
  // pages are reported, and only fail the run when explicitly requested
  // (that default is documented in the README's CI policy table).
  summary.regressions =
    summary.changed + summary.sizeChanged + summary.errors + summary.captureFailed +
    (failOnRemoved ? summary.removed : 0) +
    (failOnAdded ? summary.added : 0);

  const decision = {
    verdict: summary.regressions > 0 ? 'fail' : 'pass',
    regressions: summary.regressions,
    environmentDriftDetected: environment.drift.length > 0,
  };

  const reportPath = path.join(out, 'diff-report.json');
  await fs.writeFile(
    reportPath,
    JSON.stringify(
      {
        summary,
        results,
        // baseline/current provenance references — full records aren't
        // duplicated here (they're already on disk next to each
        // manifest), this just points at what was compared and flags
        // any drift between them.
        provenance: {
          oldManifest: path.resolve(oldManifest),
          newManifest: path.resolve(newManifest),
          oldRunRecordFound: !!oldRecord,
          newRunRecordFound: !!newRecord,
          environmentDrift: environment.drift,
        },
        diffConfiguration: {
          threshold: threshold ?? 0.001, pixelThreshold, heightTolerance,
          ignore: ignoreRegions, failOnRemoved, failOnAdded,
        },
        decision,
      },
      null,
      2,
    ),
  );

  return { summary, results, reportPath, environment, decision };
}