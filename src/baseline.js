// src/baseline.js
import fs from 'node:fs/promises';
import path from 'node:path';
import { keyFor, readManifest, resolveManifestFile, findFailedJobs } from './diff.js';
import { mergeManifests, readExistingManifest, toPosix, writeManifestAtomic } from './manifest.js';
import { loadRunRecordFor, writeRunRecord, sha256File } from './provenance.js';
import { siteOf, writeSiteManifests, writeSiteRunRecords } from './layout.js';

/** Diff statuses that mean "this page differs from the baseline" and so can be approved. */
const APPROVABLE_STATUSES = new Set(['changed', 'size-changed', 'added']);

/**
 * Where a screenshot should live inside the baseline folder: its path
 * relative to the source run's folder, so the layout (and file names the
 * differ matches on) are preserved. Falls back to the last three path
 * segments when the file isn't under the manifest's folder.
 *
 * @param {string} manifestDir - Folder containing the source manifest.
 * @param {string} resolvedFile - Resolved absolute-or-relative path to the screenshot.
 * @returns {string} A safe, forward-slash relative path (never contains `..`).
 */
function relativeDestination(manifestDir, resolvedFile) {
  const rel = path.relative(manifestDir, path.resolve(resolvedFile));
  const usable = rel && !rel.startsWith('..') && !path.isAbsolute(rel);
  const parts = (usable ? rel : resolvedFile).split(/[\\/]/).filter((p) => p && p !== '.' && p !== '..');
  return (usable ? parts : parts.slice(-3)).join('/');
}

/**
 * Promotes a capture run to be the new baseline — the "approve these visual
 * changes" step of a visual-regression workflow.
 *
 * Copies the run's screenshots into `to`, merges its entries into
 * `to/manifest.json` (replacing the baseline's entry for the same job) and into
 * each site folder's own `manifest.json`, and appends an audit record (when, from where, which files, SHA-256 hashes) to
 * `to/approvals.json`. Pages whose latest capture failed are never promoted.
 *
 * With `fromReport`, only pages that diff flagged as changed, resized, or
 * added are promoted — so unrelated pages keep their existing baseline.
 *
 * @param {object} params
 * @param {string} params.manifest - Path to the run's `manifest.json` to promote.
 * @param {string} params.to - Baseline folder to write into (created if needed).
 * @param {string} [params.fromReport] - Path to a `diff-report.json`; limits promotion to the pages it flagged.
 * @param {boolean} [params.dryRun=false] - Report what would be promoted without touching anything.
 * @returns {Promise<{ promoted: object[], skipped: number, manifestPath: string, dryRun: boolean }>}
 * @throws {Error} If the manifest or report can't be read.
 */
export async function promoteBaseline({ manifest, to, fromReport, dryRun = false }) {
  const all = await readManifest(manifest);
  const failed = findFailedJobs(all);
  const manifestDir = path.dirname(path.resolve(manifest));

  let entries = await Promise.all(
    all.filter((e) => !e.error && e.file).map(async (e) => ({
      ...e, file: await resolveManifestFile(manifest, e.file),
    })),
  );

  const failedIds = new Set(failed.keys());
  entries = entries.filter((e) => {
    let url = e.url;
    try { url = new URL(e.url).href; } catch { /* keep raw */ }
    return !failedIds.has([url, e.mode ?? 'full', e.viewport, e.selector ?? ''].join('::'));
  });

  if (fromReport) {
    let report;
    try {
      report = JSON.parse((await fs.readFile(fromReport, 'utf8')).replace(/^\uFEFF/, ''));
    } catch (err) {
      throw new Error(`Could not read diff report ${fromReport}: ${err.message}`);
    }
    if (!Array.isArray(report?.results)) {
      throw new Error(`${fromReport} doesn't look like a ShotSweep diff-report.json.`);
    }
    const approved = new Set(report.results.filter((r) => APPROVABLE_STATUSES.has(r.status)).map((r) => r.key));
    entries = entries.filter((e) => approved.has(keyFor(e)));
  }

  const missing = [];
  for (const e of entries) {
    try { await fs.access(e.file); } catch { missing.push(e.file); }
  }
  if (missing.length) {
    throw new Error(`Cannot approve: ${missing.length} screenshot file(s) are missing, e.g. ${missing[0]}`);
  }

  const planned = entries.map((e) => {
    let rel = relativeDestination(manifestDir, e.file);
    // A per-site manifest records paths relative to its own folder; the
    // baseline keeps the same <site>/<page>/<file> layout as a capture run.
    const site = siteOf(e);
    if (site && rel.split('/')[0] !== site) rel = `${site}/${rel}`;
    return { entry: e, destination: path.join(to, rel) };
  });
  const promoted = planned.map(({ entry, destination }) => ({ ...entry, file: toPosix(destination) }));
  const manifestPath = path.join(to, 'manifest.json');
  const skipped = all.filter((e) => !e.error && e.file).length - entries.length;

  if (dryRun) return { promoted, skipped, manifestPath, dryRun: true };

  for (const { entry, destination } of planned) {
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.copyFile(entry.file, destination);
  }

  const existing = await readExistingManifest(manifestPath);
  const merged = mergeManifests(existing, promoted);
  await writeManifestAtomic(manifestPath, merged);
  await writeSiteManifests(to, merged);

  // Promoting the whole run makes its environment the baseline's environment;
  // a partial promotion leaves the baseline's own record alone.
  if (!fromReport) {
    const record = await loadRunRecordFor(manifest);
    if (record?.scope?.site) {
      // The source was a single site folder, so its record only describes
      // that site: keep it there, and give the baseline root a record only
      // if it has none yet (the environment fingerprint is the same).
      await writeSiteRunRecords(to, record);
      const rootRecord = path.join(to, 'run-record.json');
      const hasRoot = await fs.access(rootRecord).then(() => true, () => false);
      if (!hasRoot) {
        const { scope, ...rootLevel } = record; // eslint-disable-line no-unused-vars
        await writeRunRecord(to, rootLevel);
      }
    } else if (record) {
      await writeRunRecord(to, record);
      await writeSiteRunRecords(to, record);
    }
  }

  const logPath = path.join(to, 'approvals.json');
  let log = [];
  try {
    const parsed = JSON.parse(await fs.readFile(logPath, 'utf8'));
    if (Array.isArray(parsed)) log = parsed;
  } catch { /* first approval */ }
  log.push({
    approvedAt: new Date().toISOString(),
    source: path.resolve(manifest),
    fromReport: fromReport ? path.resolve(fromReport) : null,
    count: promoted.length,
    files: await Promise.all(promoted.map(async (e) => ({
      url: e.url, viewport: e.viewport, file: e.file, sha256: await sha256File(e.file),
    }))),
  });
  await writeManifestAtomic(logPath, log);

  return { promoted, skipped, manifestPath, dryRun: false };
}
