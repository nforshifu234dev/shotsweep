// src/layout.js
//
// Output layout: every site folder is self-contained, and the root keeps the lot.
//
//   out/
//     manifest.json         <- ALL entries (what `diff`, `--resume` and `approve` read)
//     run-record.json       <- the run's full provenance
//     example.com/
//       manifest.json       <- only this site's entries, with paths relative to this folder
//       run-record.json     <- this site's slice of the run's provenance
//       home/full-1440x900.png
//     localhost_3000/
//       ...
//
// A site folder can be copied or moved on its own and still carry the data
// describing it: `shotsweep diff old/example.com/manifest.json new/example.com/manifest.json`
// works, and `shotsweep approve` accepts it.
import path from 'node:path';
import { siteDirNameFor } from './inputs.js';
import { toPosix, writeManifestAtomic } from './manifest.js';
import { writeRunRecord } from './provenance.js';

/**
 * The site folder name an entry (or run-record artifact) belongs to.
 *
 * @param {{ url?: string }} item - Anything with a `url`.
 * @returns {string|null} The folder name, or `null` if the URL can't be parsed.
 */
export function siteOf(item) {
  try {
    return siteDirNameFor(item.url);
  } catch {
    return null;
  }
}

/**
 * Groups manifest entries (or artifacts) by site folder. Items whose URL can't
 * be parsed belong to no site and are left out (they stay in the root manifest).
 *
 * @template {{ url?: string }} T
 * @param {T[]} items
 * @returns {Map<string, T[]>} Site folder name -> its items, in input order.
 */
export function groupBySite(items) {
  const groups = new Map();
  for (const item of items) {
    const site = siteOf(item);
    if (!site) continue;
    if (!groups.has(site)) groups.set(site, []);
    groups.get(site).push(item);
  }
  return groups;
}

/**
 * Rewrites a screenshot path so it is relative to its site folder
 * (`out/example.com/home/full.png` -> `home/full.png`), which is what makes a
 * site folder portable.
 *
 * Tries, in order: the path relative to `outDir` (when it really lives there),
 * then the last `<site>/` segment in the path (which also copes with a path
 * recorded from a different working directory). A path that is already
 * site-relative, or that doesn't contain the site folder at all, is returned
 * unchanged, so calling this twice is harmless.
 *
 * @param {string} file - The recorded screenshot path.
 * @param {string} outDir - The run's output directory.
 * @param {string} site - The site folder name.
 * @returns {string} A forward-slash path, relative to the site folder when possible.
 */
export function toSiteRelative(file, outDir, site) {
  if (!file) return file;

  const fromOut = path.relative(path.resolve(outDir), path.resolve(String(file))).split(path.sep);
  if (fromOut.length > 1 && fromOut[0] === site) {
    return fromOut.slice(1).join('/');
  }

  const segments = String(file).replace(/\\/g, '/').split('/');
  const at = segments.lastIndexOf(site);
  if (at !== -1 && at < segments.length - 1) {
    return segments.slice(at + 1).join('/');
  }
  return toPosix(String(file)).replace(/\\/g, '/');
}

/**
 * Writes `<outDir>/<site>/manifest.json` for every site present in `entries`.
 * Call it with the full merged manifest so each site file always equals the
 * matching slice of the root manifest.
 *
 * @param {string} outDir - The run's output directory.
 * @param {object[]} entries - The merged manifest entries (errors included).
 * @returns {Promise<{ site: string, dir: string, manifestPath: string, count: number }[]>} One row per site written.
 */
export async function writeSiteManifests(outDir, entries) {
  const written = [];
  for (const [site, group] of groupBySite(entries)) {
    const dir = path.join(outDir, site);
    const manifestPath = path.join(dir, 'manifest.json');
    await writeManifestAtomic(
      manifestPath,
      group.map((entry) => (entry.file ? { ...entry, file: toSiteRelative(entry.file, outDir, site) } : entry)),
    );
    written.push({ site, dir, manifestPath, count: group.length });
  }
  return written;
}

/**
 * Writes `<outDir>/<site>/run-record.json` for every site the run touched.
 *
 * Each one is the run's record with the same tool/browser/OS fingerprint (so
 * `diff`'s environment-drift check works on a lone site folder), but with
 * `artifacts` limited to that site (paths relative to the site folder), `run.total`
 * and `run.manifestPath` describing that site, and a `scope: { site }` marker.
 *
 * @param {string} outDir - The run's output directory.
 * @param {object} record - The root run-record from `buildRunRecord`.
 * @param {object[]} [runManifest] - This run's own manifest entries, errors included, used to find the
 *   sites the run touched (so a site whose every page failed still gets a record). Defaults to the record's artifacts.
 * @returns {Promise<{ site: string, recordPath: string }[]>} One row per site written.
 */
export async function writeSiteRunRecords(outDir, record, runManifest) {
  const artifactsBySite = groupBySite(record.artifacts ?? []);
  const touched = groupBySite(runManifest ?? record.artifacts ?? []);

  const written = [];
  for (const [site, entries] of touched) {
    const dir = path.join(outDir, site);
    const jobs = new Set(entries.map((e) => [e.url, e.mode, e.viewport, e.selector ?? ''].join('::')));
    const siteRecord = {
      ...record,
      scope: { site },
      run: { ...record.run, total: jobs.size, manifestPath: path.resolve(dir, 'manifest.json') },
      artifacts: (artifactsBySite.get(site) ?? []).map((a) => ({ ...a, file: toSiteRelative(a.file, outDir, site) })),
    };
    written.push({ site, recordPath: await writeRunRecord(dir, siteRecord) });
  }
  return written;
}
