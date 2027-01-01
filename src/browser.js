// src/browser.js
import { chromium, firefox, webkit } from 'playwright';

/** Browser engines ShotSweep can drive via `--browser`. */
export const BROWSERS = { chromium, firefox, webkit };

/**
 * Validates a `--browser` value.
 *
 * @param {string} [name='chromium'] - Engine name.
 * @returns {'chromium'|'firefox'|'webkit'} The normalised name.
 * @throws {Error} If the name isn't one of chromium, firefox or webkit.
 */
export function parseBrowserName(name = 'chromium') {
  const normalised = String(name).trim().toLowerCase();
  if (!Object.hasOwn(BROWSERS, normalised)) {
    throw new Error(`Invalid --browser "${name}". Expected one of: ${Object.keys(BROWSERS).join(', ')}.`);
  }
  return normalised;
}

/**
 * Launches a headless browser, turning Playwright's "Executable doesn't
 * exist" failure (the browser download was skipped or failed) into an
 * actionable message instead of a multi-line Playwright banner.
 *
 * Only Chromium is downloaded by `npm install`; Firefox and WebKit need
 * `npx playwright install firefox` / `webkit` once.
 *
 * @param {string} [name='chromium'] - `chromium`, `firefox` or `webkit`.
 * @returns {Promise<import('playwright').Browser>} The launched browser.
 * @throws {Error} For an unknown engine, with install instructions if the browser is missing; otherwise the original launch error.
 */
export async function launchBrowser(name = 'chromium') {
  const engine = parseBrowserName(name);
  try {
    return await BROWSERS[engine].launch();
  } catch (err) {
    if (/Executable doesn't exist|playwright install/i.test(err?.message ?? '')) {
      const label = engine[0].toUpperCase() + engine.slice(1);
      throw new Error(
        `${label} isn't installed for Playwright. Run:  npx playwright install ${engine}`,
        { cause: err },
      );
    }
    throw err;
  }
}
