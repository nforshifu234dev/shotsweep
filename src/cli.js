import { readFileSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Command, InvalidArgumentError } from 'commander';
import chalk from 'chalk';
import ora from 'ora';
import { runCapture } from './capture.js';
import { recordLoginSession } from './auth.js';
import { loadConfig, mergeOptions, findUnknownConfigKeys, toArray } from './config.js';
import { launchBrowser, parseBrowserName } from './browser.js';
import { buildAiDescription } from './describe.js';
import { parseScrollMethod, parseScrollStep, parseScrollStops } from './scrollframes.js';
import { runDiff, normalizeThreshold, parseIgnoreRegion, THRESHOLD_PRESETS } from './diff.js';
import { promoteBaseline } from './baseline.js';
import { createDebugLogger } from './debug.js';
import { zipOutput } from './zip.js';

/**
 * Reads `name`/`description`/`version` from the package's own `package.json`
 * (resolved relative to this file, so it works regardless of the caller's
 * cwd or how the CLI was installed) so they don't have to be hand-typed and
 * kept in sync separately. Falls back to hardcoded defaults if the file
 * can't be found or parsed, so a packaging/bundling quirk can't crash the CLI.
 *
 * @returns {{ name: string, description: string, version: string }}
 */
function loadPackageMeta() {
  const fallback = {
    name: 'shotsweep',
    description:
      'Screenshot a URL, an array, a CSV, or a whole sitemap — full page or sectioned.',
    version: '0.0.0',
  };

  try {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    const pkg = JSON.parse(readFileSync(path.join(dir, '../package.json'), 'utf8'));

    return {
      // The CLI's invoked name should match its `bin` entry (e.g. "shotsweep"),
      // not the npm package name (e.g. "@nfsfu234/shotsweep").
      name: pkg.bin ? Object.keys(pkg.bin)[0] : fallback.name,
      description: pkg.description || fallback.description,
      version: pkg.version || fallback.version,
    };
  } catch {
    return fallback;
  }
}

const pkgMeta = loadPackageMeta();

/**
 * Commander option callback used for repeatable CLI flags (e.g. `--viewport`,
 * `--header`, `--cookie`). Appends the newly parsed value onto the array of
 * previously collected values.
 *
 * @param {string} value - The raw value passed for this occurrence of the flag.
 * @param {string[]} previous - The values collected from earlier occurrences of the flag.
 * @returns {string[]} A new array containing `previous` with `value` appended.
 */
function collect(value, previous) {
  return previous.concat([value]);
}

/**
 * Builds the human-readable status line describing how the list of target
 * URLs was resolved (sitemap, CSV, file, paths, or a generic fallback), used
 * to update the spinner once URL resolution completes.
 *
 * @param {object} options - The merged capture options for the current run.
 * @param {string} [options.sitemap] - Sitemap URL, if URLs were resolved from a sitemap.
 * @param {string} [options.csv] - CSV file path, if URLs were resolved from a CSV.
 * @param {string} [options.urls] - URLs file path, if URLs were resolved from a file.
 * @param {string} [options.paths] - Paths file path, if URLs were resolved from relative paths.
 * @param {number} count - The number of URLs that were resolved.
 * @returns {string} A colorized, human-readable summary message (e.g. "Resolved 12 URLs from sitemap").
 */
function getResolutionMessage(options, count) {
  const noun = count === 1 ? 'URL' : 'URLs';

  if (options.sitemap) {
    return `Resolved ${chalk.green(count)} ${noun} from ${chalk.cyan('sitemap')}`;
  }

  if (options.csv) {
    return `Resolved ${chalk.green(count)} ${noun} from ${chalk.cyan('CSV')}`;
  }

  if (options.urls) {
    return `Resolved ${chalk.green(count)} ${noun} from ${chalk.cyan('file')}`;
  }

  if (options.paths) {
    return `Resolved ${chalk.green(count)} ${noun} from ${chalk.cyan('paths')}`;
  }

  return `Resolved ${chalk.green(count)} ${noun}`;
}

/**
 * Formats a duration in milliseconds into a short, human-readable string,
 * choosing the most appropriate unit (milliseconds, seconds, or minutes and
 * seconds) depending on magnitude.
 *
 * @param {number} ms - The duration to format, in milliseconds.
 * @returns {string} The formatted duration, e.g. "850ms", "3.2s", "2m", or "2m 5s".
 */
function formatDuration(ms) {
  if (ms < 1000) {
    return `${Math.round(ms)}ms`;
  }

  const seconds = ms / 1000;

  if (seconds < 60) {
    return `${seconds.toFixed(1)}s`;
  }

  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = Math.round(seconds % 60);

  if (remainingSeconds === 0) {
    return `${minutes}m`;
  }

  return `${minutes}m ${remainingSeconds}s`;
}

/**
 * Commander parser factory for integer options.
 *
 * @param {string} flag - The flag name, for the error message (e.g. `--limit`).
 * @param {number} min - The smallest accepted value.
 * @returns {(value: string) => number} A parser that throws on anything that isn't an integer >= `min`.
 */
function integerParser(flag, min) {
  return (value) => {
    const parsed = Number(value);
    if (!Number.isInteger(parsed) || parsed < min) {
      throw new InvalidArgumentError(
        `Invalid ${flag} value "${value}". Expected ${min === 0 ? '0 or a positive integer' : 'a positive integer'}.`,
      );
    }
    return parsed;
  };
}

/**
 * Makes the repeatable options (`--viewport`, `--header`, `--cookie`, `--mask`)
 * uniformly arrays, whether they came from repeated CLI flags or from a
 * config file that wrote a single string (`"viewport": "1440x900"`).
 *
 * @param {object} merged - The merged capture options.
 * @returns {object} The same options with those keys normalised to arrays.
 */
function normalizeRepeatable(merged) {
  return {
    ...merged,
    viewport: toArray(merged.viewport),
    header: toArray(merged.header),
    cookie: toArray(merged.cookie),
    mask: toArray(merged.mask),
    scrollStop: toArray(merged.scrollStop),
  };
}

/**
 * Prints one line per failed capture — with the first line of its error —
 * and any warnings, so a failed run explains itself without `--debug`.
 *
 * @param {object[]} manifest - This run's manifest entries.
 * @returns {void}
 */
function printProblems(manifest) {
  const firstLine = (text) => String(text).split('\n')[0];

  for (const entry of manifest.filter((e) => e.error)) {
    console.log(chalk.red(`  ✗ ${entry.url} (${entry.viewport}): ${firstLine(entry.error)}`));
  }
  for (const { url, viewport, warning } of uniqueWarnings(manifest)) {
    console.log(chalk.yellow(`  ⚠ ${url} (${viewport}): ${warning}`));
  }
}

/**
 * The distinct warnings in a manifest. A job that writes many files (sections,
 * scroll frames) attaches the same job-level warning to every one of them;
 * showing or counting it once per file would repeat it dozens of times.
 *
 * @param {object[]} manifest - This run's manifest entries.
 * @returns {{ url: string, viewport: string, warning: string }[]} One row per distinct (page, viewport, warning).
 */
function uniqueWarnings(manifest) {
  const seen = new Map();
  for (const entry of manifest) {
    for (const warning of entry.warnings ?? []) {
      const key = `${entry.url}\u0000${entry.viewport}\u0000${warning}`;
      if (!seen.has(key)) seen.set(key, { url: entry.url, viewport: entry.viewport, warning });
    }
  }
  return [...seen.values()];
}

/**
 * Builds a human-readable visual regression summary from a diff result.
 *
 * The summary is intentionally plain text so it can be:
 * - printed directly to the terminal,
 * - written to a `.txt` file for CI artifacts,
 * - consumed easily by humans or AI tooling.
 *
 * @param {object} summary - Visual regression counts returned by `runDiff`.
 * @param {number} summary.regressions - Number of failing visual regressions.
 * @param {number} summary.changed - Number of pages with pixel-level changes.
 * @param {number} summary.sizeChanged - Number of pages whose dimensions changed.
 * @param {number} summary.unchanged - Number of pages with no visual changes.
 * @param {number} summary.added - Number of newly added pages.
 * @param {number} summary.removed - Number of removed pages.
 * @param {number} [summary.errors] - Number of pages that couldn't be compared (missing or unreadable screenshots).
 * @returns {string} A formatted, human-readable visual regression summary.
 */
function buildDiffSummary(summary) {
  const regressionLabel =
    `${summary.regressions} regression${summary.regressions === 1 ? '' : 's'}`;

  return [
    'Visual regression summary',
    '=========================',
    '',
    regressionLabel,
    '',
    `  Changed   : ${summary.changed}`,
    `  Resized   : ${summary.sizeChanged}`,
    `  Unchanged : ${summary.unchanged}`,
    `  Added     : ${summary.added}`,
    `  Removed   : ${summary.removed}`,
    ...(summary.captureFailed ? [`  Capture failed : ${summary.captureFailed} (the new run could not capture the page)`] : []),
    ...(summary.errors ? [`  Errors    : ${summary.errors} (could not be compared)`] : []),
  ].join('\n');
}

/**
 * Builds and runs the ShotSweep CLI program.
 *
 * Registers four subcommands (`capture`, `login`, `diff` and `approve`):
 * - `capture`: resolves a set of target URLs (from a single URL, a file, a
 *   CSV, a sitemap, or a base URL + relative paths) and screenshots each one,
 *   optionally across multiple viewports, with support for auth (bearer
 *   token, headers, cookies, or a saved login session), retries, concurrency,
 *   zipping the output, and printing an AI-ready description of the run.
 * - `login`: drives a login form in a real browser once and saves the
 *   resulting storage state to disk so it can be reused via `capture --session`.
 * - `diff`: compares the manifests from two previous `capture` runs and
 *   reports/produces images for pages that changed, were added, or were
 *   removed. Like `capture`, it reads `shotsweep.config.json` /
 *   `.shotsweeprc.json` and merges it with any CLI flags passed to `diff`.
 *
 * @param {string[]} argv - The process argument vector to parse (typically `process.argv`).
 * @returns {void}
 */
export function run(argv) {
  const program = new Command();

  program
    .name(pkgMeta.name)
    .description(pkgMeta.description)
    .version(pkgMeta.version);

  program
    .command('capture')
    .description('Take screenshots of one or more pages')
    .option('--url <url>', 'single URL to capture')
    .option('--urls <file>', 'JSON array or newline-delimited file of URLs')
    .option('--csv <file>', 'CSV file containing a column of URLs')
    .option(
      '--csv-column <name>',
      'column name in the CSV holding the URL (auto-detected if omitted)',
    )
    .option('--sitemap <url>', 'sitemap.xml URL to fetch and parse')
    .option(
      '--base <url>',
      'base URL to prepend to --paths (for localhost / staging runs)',
    )
    .option(
      '--paths <file>',
      'JSON array or newline-delimited file of relative paths, used with --base',
    )
    .option('--mode <mode>', 'full, sections, element, or scroll (a series of frames at successive scroll positions, for scroll-driven animation)', 'full')
    .option(
      '--selector <css>',
      'CSS selector of the single element to capture (required with --mode element, e.g. for capturing just a page\'s Hero)',
    )
    .option(
      '--scroll-step <px|%>',
      'with --mode scroll: distance between frames, in pixels or as a percentage of the viewport height (default 50%)',
      (value) => {
        try {
          parseScrollStep(value, 900);
        } catch (err) {
          throw new InvalidArgumentError(err.message);
        }
        return value;
      },
    )
    .option(
      '--scroll-stop <px|%>',
      'with --mode scroll: repeatable explicit stop (pixels, or N% of the scrollable range; 100% is the very bottom) instead of an even step',
      (value, previous) => {
        try {
          parseScrollStops([value], 100);
        } catch (err) {
          throw new InvalidArgumentError(err.message);
        }
        return previous.concat([value]);
      },
      [],
    )
    .option(
      '--scroll-method <auto|native|wheel>',
      'with --mode scroll: scroll via the real scroll position (native) or mouse-wheel events (wheel) for pages that hijack the wheel; auto uses wheel only when nothing scrolls natively',
      (value) => {
        try {
          return parseScrollMethod(value);
        } catch (err) {
          throw new InvalidArgumentError(err.message);
        }
      },
      'auto',
    )
    .option('--max-frames <n>', 'with --mode scroll: upper bound on frames per page and viewport (default 60)', integerParser('--max-frames', 1))
    .option('--frame-delay <ms>', 'with --mode scroll: minimum wait after each scroll before checking the frame has settled (default 250)', integerParser('--frame-delay', 0))
    .option('--settle-timeout <ms>', 'with --mode scroll: how long to wait for each frame to stop changing before keeping it anyway (default 3000; 0 disables the check)', integerParser('--settle-timeout', 0))
    .option(
      '--viewport <WxH>',
      'repeatable, e.g. --viewport 1440x900',
      collect,
      [],
    )
    .option('--wait <ms|selector>', 'wait a fixed ms or for a CSS selector before capturing')
    .option(
      '--wait-until <domcontentloaded|load|networkidle>',
      'when to consider a page "loaded" before capturing',
      (value) => {
        const valid = ['domcontentloaded', 'load', 'networkidle'];
        if (!valid.includes(value)) {
          throw new InvalidArgumentError(`Invalid --wait-until "${value}". Expected one of: ${valid.join(', ')}.`);
        }
        return value;
      },
      'load',
    )
    .option(
      '--no-scroll',
      'skip the top-to-bottom scroll that triggers scroll-reveal animations and lazy-loaded images (on by default for full and sections modes)',
    )
    .option(
      '--image-wait <ms>',
      'after scrolling, how long to wait for images that are still loading (default 10000); unfinished images are reported as a warning',
      integerParser('--image-wait', 0),
    )
    .option(
      '--strict-load',
      'fail a page if --wait-until times out, instead of capturing it anyway (with a warning) when its document is already usable',
      false,
    )
    .option(
      '--freeze-animations',
      'fast-forward finite CSS animations and cancel infinite ones while capturing, for steadier screenshots and diffs',
      false,
    )
    .option(
      '--user-agent <string>',
      'present this User-Agent instead of headless Chromium\'s (some hosts block "HeadlessChrome")',
    )
    .option(
      '--ignore-https-errors',
      'accept invalid or self-signed TLS certificates (e.g. staging servers)',
      false,
    )
    .option(
      '--headers-all-origins',
      'send --bearer/--header values to every origin the page contacts, not just the captured site (default: captured site only, so tokens never reach third parties)',
      false,
    )
    .option(
      '--replace-origin <url>',
      "rewrite every resolved URL's origin to this",
    )
    .option('--limit <n>', 'only capture the first N resolved URLs', integerParser('--limit', 1))
    .option('--offset <n>', 'skip the first N resolved URLs before capturing', integerParser('--offset', 0), 0)
    .option(
      '--browser <name>',
      'browser engine: chromium (default), firefox or webkit — firefox/webkit need `npx playwright install <name>` first',
      (value) => {
        try {
          return parseBrowserName(value);
        } catch (err) {
          throw new InvalidArgumentError(err.message);
        }
      },
      'chromium',
    )
    .option(
      '--mask <css>',
      'repeatable: paint over elements matching this selector (ads, timestamps, carousels) so volatile content cannot cause false diffs',
      collect,
      [],
    )
    .option('--mask-color <css>', 'colour of --mask boxes (default: Playwright\'s pink #FF00FF)')
    .option('--dark', 'emulate prefers-color-scheme: dark', false)
    .option('--out <dir>', 'output directory', './screenshots')
    .option('--session <file>', 'reuse a saved storageState session')
    .option('--bearer <token>', 'sets Authorization: Bearer <token> on every request')
    .option(
      '--header <"Key: Value">',
      'repeatable, arbitrary request header',
      collect,
      [],
    )
    .option(
      '--cookie <"name=value; Domain=...">',
      'repeatable cookie to inject',
      collect,
      [],
    )
    .option(
      '--concurrency <n>',
      'pages captured in parallel',
      /**
       * Commander parser for `--concurrency`. Validates that the value is a
       * positive integer.
       *
       * @param {string} value - The raw flag value.
       * @returns {number} The parsed, validated concurrency count.
       * @throws {Error} If `value` is not a positive integer.
       */
      (value) => {
        const parsed = Number.parseInt(value, 10);

        if (!Number.isInteger(parsed) || parsed < 1) {
          throw new InvalidArgumentError(`Invalid --concurrency value "${value}". Expected a positive integer.`);
        }

        return parsed;
      },
      1,
    )
    .option(
      '--timeout <ms>',
      'timeout for each page load',
      /**
       * Commander parser for `--timeout`. Validates that the value is a
       * positive integer number of milliseconds.
       *
       * @param {string} value - The raw flag value.
       * @returns {number} The parsed, validated timeout in milliseconds.
       * @throws {Error} If `value` is not a positive integer.
       */
      (value) => {
        const parsed = Number.parseInt(value, 10);

        if (!Number.isInteger(parsed) || parsed < 1) {
          throw new InvalidArgumentError(`Invalid --timeout value "${value}". Expected a positive integer.`);
        }

        return parsed;
      },
      30000,
    )
    .option(
      '--retries <n>',
      'retry a failed page load this many times',
      /**
       * Commander parser for `--retries`. Validates that the value is zero or
       * a positive integer.
       *
       * @param {string} value - The raw flag value.
       * @returns {number} The parsed, validated retry count.
       * @throws {Error} If `value` is not zero or a positive integer.
       */
      (value) => {
        const parsed = Number.parseInt(value, 10);

        if (!Number.isInteger(parsed) || parsed < 0) {
          throw new InvalidArgumentError(`Invalid --retries value "${value}". Expected 0 or a positive integer.`);
        }

        return parsed;
      },
      0,
    )
    .option('--resume', 'skip URL/viewport pairs already captured successfully in --out (based on its existing manifest.json)', false)
    .option('--verbose', 'print one line per completed job as it finishes, instead of only the live spinner', false)
    .option(
      '--zip',
      'also bundle the output directory into a .zip after capture',
      false,
    )
    .option(
      '--no-record',
      'skip writing run-record.json (tool/browser/OS versions, resolved config, artifact hashes) — written by default',
    )
    .option(
      '--dry-run',
      'resolve and print target URLs without capturing anything',
      false,
    )
    .option(
      '--json',
      'print the final result as one JSON line instead of colored output',
      false,
    )
    .option(
      '--debug',
      'show detailed diagnostic output while running',
      false,
    )
    .option('--quiet', 'suppress the live progress line', false)
    .option(
      '--describe',
      'print an AI-ready summary of the captured screenshots',
      false,
    )
    /**
     * Action handler for `shotsweep capture`.
     *
     * Loads and merges config/CLI options, then either performs a dry run
     * (resolving and printing target URLs without capturing) or runs a full
     * capture, printing progress via a spinner (unless `--quiet`/`--json`)
     * and a final summary of successes, failures, timing, manifest location,
     * and optional zip/description output. Sets a non-zero exit code on any
     * capture failures or a thrown error.
     *
     * @param {object} opts - Parsed Commander options for the `capture` command.
     * @param {import('commander').Command} command - The Commander command instance.
     * @returns {Promise<void>}
     */
    .action(async (opts, command) => {
      // Parsed as early as possible so even config errors can honour --json.
      const wantsJson = Boolean(opts.json);
      const reportFailure = (err, spinner, debugEnabled) => {
        if (wantsJson) {
          console.log(JSON.stringify({ error: err.message }));
        } else {
          if (spinner) spinner.fail(chalk.red(err.message));
          else console.error(chalk.red(err.message));
          if (debugEnabled) console.error(err.stack);
        }
        process.exitCode = 1;
      };

      let merged;
      try {
        const config = await loadConfig();
        for (const key of findUnknownConfigKeys(config, command, ['diff'])) {
          // stderr, so `--json` consumers reading stdout aren't disturbed
          console.error(chalk.yellow(`⚠ Unknown key "${key}" in shotsweep.config.json — ignored.`));
        }
        merged = normalizeRepeatable(mergeOptions(config, opts, command));
      } catch (err) {
        reportFailure(err, null, opts.debug);
        return;
      }
      const debug = createDebugLogger(merged.debug);

      if (merged.dryRun) {
        try {
          const { targets } = await runCapture({
            ...merged,
            debug,
          });

          if (merged.json) {
            console.log(JSON.stringify({ dryRun: true, targets }));
          } else {
            console.log(
              chalk.cyan(
                `Would capture ${targets.length} URL${
                  targets.length === 1 ? '' : 's'
                }:`,
              ),
            );

            targets.forEach((url) => {
              console.log(chalk.dim(`  ${url}`));
            });
          }
        } catch (err) {
          reportFailure(err, null, merged.debug);
        }

        return;
      }

      const spinner = merged.quiet || merged.json ? null : ora('Resolving URLs...').start();
      try {
        const result = await runCapture({
          ...merged,
          debug,

          onResolved: (targets) => {
            if (!spinner) return;

            spinner.succeed(getResolutionMessage(merged, targets.length));
            spinner.start('Capturing screenshots...');
          },

          onProgress: spinner
            ? ({ completed, total, url, ok }) => {
                const status = ok
                  ? chalk.green('✓')
                  : chalk.red('✗');

                spinner.text =
                  `${status} ${chalk.dim(url)} ` +
                  `${chalk.cyan(`${completed}/${total}`)}`;
              }
            : undefined,
        });

        const { manifest, manifestPath, zipPath, recordPath, durationMs, total, sites = [] } = result;
        const successful = manifest.filter((entry) => !entry.error).length;
        const failed = manifest.filter((entry) => entry.error).length;
        const warningCount = uniqueWarnings(manifest).length;
        const avgMs = total ? Math.round(durationMs / total) : 0;

        const duration = formatDuration(durationMs);
        const average = total
          ? formatDuration(durationMs / total)
          : '0ms';

        if (merged.json) {
          console.log(JSON.stringify({
            ok: successful,
            failed,
            warnings: warningCount,
            total,
            durationMs,
            avgMs,
            manifestPath,
            zipPath,
            recordPath,
            sites: sites.map((s) => s.site),
            failures: manifest
              .filter((entry) => entry.error)
              .map(({ url, viewport, error }) => ({ url, viewport, error })),
          }));
        } else {
          const summaryLine =
            `Captured ${chalk.green(successful)} screenshot${successful === 1 ? '' : 's'}` +
            (failed ? `, ${chalk.red(failed + ' failed')}` : '') +
            (warningCount ? `, ${chalk.yellow(warningCount + ' warning' + (warningCount === 1 ? '' : 's'))}` : '') +
            ` → ${chalk.cyan(merged.out)}`;
          // When nothing succeeded, show the summary as a failure, not a green tick.
          if (successful === 0) spinner?.fail(summaryLine);
          else spinner?.succeed(summaryLine);
          if (!spinner) console.log(summaryLine);

          printProblems(manifest);
          console.log(chalk.dim(`Done in ${duration} (avg ${average}/page)`));
          console.log(chalk.dim(`Manifest: ${manifestPath}`));
          if (zipPath) console.log(chalk.dim(`Zip: ${zipPath}`));
          if (recordPath) console.log(chalk.dim(`Run record: ${recordPath}`));
          if (sites.length) {
            console.log(chalk.dim(`Site folders: ${sites.map((s) => s.site).join(', ')} (each has its own manifest.json${recordPath ? ' and run-record.json' : ''})`));
          }
          if (merged.describe) {
            console.log('\n' + chalk.dim('--- AI description ---'));
            console.log(buildAiDescription(manifest, merged));
          }
        }
        if (failed) process.exitCode = 1;
      } catch (err) {
        reportFailure(err, spinner, merged.debug);
      }
    });

  program
    .command('login')
    .description('Drive a login form once and save the session for reuse with `capture --session`')
    .requiredOption('--login-url <url>', 'page containing the login form')
    .requiredOption('--email-selector <css>', 'CSS selector for the email/username field')
    .requiredOption('--password-selector <css>', 'CSS selector for the password field')
    .requiredOption('--submit-selector <css>', 'CSS selector for the submit button')
    .option('--email <value>', 'email/username (or set SHOTSWEEP_EMAIL)')
    .option('--password <value>', 'password (or set SHOTSWEEP_PASSWORD)')
    .option('--session-out <file>', 'where to save the session', './auth.json')
    .option('--success-selector <css>', 'element that only exists once logged in; the session is saved only if it appears')
    .option('--success-timeout <ms>', 'how long to wait for --success-selector (default 10000)', integerParser('--success-timeout', 1))
    .option(
      '--browser <name>',
      'browser engine: chromium (default), firefox or webkit',
      (value) => {
        try {
          return parseBrowserName(value);
        } catch (err) {
          throw new InvalidArgumentError(err.message);
        }
      },
      'chromium',
    )
    /**
     * Action handler for `shotsweep login`.
     *
     * Launches a headless Chromium browser, drives the specified login form
     * (filling in email/password and submitting), and saves the resulting
     * storage state (cookies, local storage, etc.) to disk so it can later be
     * passed to `capture --session`. Always closes the browser afterward and
     * sets a non-zero exit code on failure.
     *
     * @param {object} opts - Parsed Commander options for the `login` command.
     * @param {string} opts.loginUrl - URL of the page containing the login form.
     * @param {string} opts.emailSelector - CSS selector for the email/username field.
     * @param {string} opts.passwordSelector - CSS selector for the password field.
     * @param {string} opts.submitSelector - CSS selector for the submit button.
     * @param {string} [opts.email] - Email/username to fill in.
     * @param {string} [opts.password] - Password to fill in.
     * @param {string} opts.sessionOut - File path to write the saved session to.
     * @returns {Promise<void>}
     */
    .action(async (opts) => {
      if (opts.password) {
        console.error(chalk.yellow(
          '⚠ --password is visible to other users via the process list and your shell history. ' +
          'Prefer the SHOTSWEEP_PASSWORD environment variable.',
        ));
      }
      const spinner = ora('Logging in...').start();
      let browser;
      try {
        browser = await launchBrowser(opts.browser);
        const savedTo = await recordLoginSession(browser, {
          loginUrl: opts.loginUrl,
          emailSelector: opts.emailSelector,
          passwordSelector: opts.passwordSelector,
          submitSelector: opts.submitSelector,
          email: opts.email,
          password: opts.password,
          sessionOut: opts.sessionOut,
          successSelector: opts.successSelector,
          successTimeout: opts.successTimeout,
          onWarning: (message) => {
            spinner.stop();
            console.error(chalk.yellow(`⚠ ${message}`));
            spinner.start();
          },
        });
        spinner.succeed(`Session saved to ${chalk.cyan(savedTo)}`);
      } catch (err) {
        spinner.fail(chalk.red(err.message));
        process.exitCode = 1;
      } finally {
        await browser?.close();
      }
    });

  program
    .command('diff')
    .description('Compare two capture runs (by manifest.json) and highlight visual changes')
    .argument('<old-manifest>', "path to the earlier run's manifest.json")
    .argument('<new-manifest>', "path to the newer run's manifest.json")
    .option('--out <dir>', 'where to write diff images and the report', './diff')
    .option(
      '--threshold <ratio|percent|preset>',
      'how different a page can be before it counts as "changed" — e.g. 0.001 (a 0-1 fraction), "0.1%" (a percentage), or a preset: strict/default/loose',
      (value) => {
        try {
          return normalizeThreshold(value);
        } catch (err) {
          throw new InvalidArgumentError(err.message);
        }
      },
      THRESHOLD_PRESETS.default,
    )
    .option(
      '--pixel-threshold <0-1>',
      'per-pixel colour sensitivity passed to pixelmatch (default 0.1; lower = stricter)',
      (value) => {
        const n = Number(value);
        if (!(n >= 0 && n <= 1)) throw new InvalidArgumentError(`Invalid --pixel-threshold "${value}". Expected a number between 0 and 1.`);
        return n;
      },
      0.1,
    )
    .option(
      '--height-tolerance <px>',
      'tolerate a page-height difference of up to N pixels (same width) by comparing the shared top region, instead of reporting a resize',
      integerParser('--height-tolerance', 0),
      0,
    )
    .option(
      '--ignore <x,y,w,h>',
      'repeatable: exclude a pixel region from comparison (e.g. a timestamp), as "x,y,width,height"',
      (value, previous) => {
        try {
          parseIgnoreRegion(value);
        } catch (err) {
          throw new InvalidArgumentError(err.message);
        }
        return previous.concat([value]);
      },
      [],
    )
    .option('--fail-on-removed', 'fail when pages present in the old run are missing from the new one (default: reported, not failed)', false)
    .option('--fail-on-added', 'fail when the new run contains pages that were not in the old one', false)
    .option('--zip', 'also bundle the diff output into a .zip when done', false)
    .option('--json', 'print the summary as JSON instead of colored output', false)
    .option(
      '--summary',
      'print a human-readable visual regression summary',
      false,
    )
    .option(
      '--text <file>',
      'write the human-readable visual regression summary to a text file',
    )
    .addHelpText(
      'after',
      `
Understanding --threshold:
  --threshold controls how different a page can be before it counts as
  "changed" — as a fraction of its total pixels. Write it however's clearest:

    0.001        raw ratio: a number between 0 and 1 (0.001 = 1 in 1,000 pixels)
    "0.1%"       the same thing, written as a percentage
    strict       preset — 0.01%, flags almost any difference (anti-aliasing included)
    default      preset — 0.1%, a reasonable starting point (this is also the default)
    loose        preset — 1%, tolerates minor rendering noise across machines/CI

Dynamic content and false positives:
  Mask volatile elements at capture time with  capture --mask ".ad, .timestamp",
  or exclude pixel regions at diff time with  --ignore 0,0,1440,80  (repeatable).
  Use --height-tolerance 40 to compare the shared top of pages whose height
  drifts by a few pixels. A page whose capture failed in the new run always
  fails the run. Pages missing from the new run are reported but pass, unless
  you pass --fail-on-removed (and --fail-on-added for pages only in the new run).

Examples:
  $ shotsweep diff old/manifest.json new/manifest.json --threshold loose
  $ shotsweep diff old/manifest.json new/manifest.json --threshold "0.05%"
`,
    )
    /**
     * Action handler for `shotsweep diff`.
     *
     * Loads any `shotsweep.config.json` / `.shotsweeprc.json` and merges it
     * with the CLI flags for this command. Top-level config keys apply here
     * too (shared with `capture`), but a `"diff": { ... }` sub-object in the
     * same config file overrides them for this command specifically — and an
     * explicitly-passed CLI flag always wins over both. See
     * {@link mergeOptions} for the precedence details. Then compares the
     * manifests from two previous capture runs, matching
     * screenshots by URL and viewport and pixel-diffing each pair, writing a
     * report (and optionally a zip archive) to the output directory. Prints
     * either a colored summary or a JSON line, and sets a non-zero exit code
     * if any pages changed, were removed, or were resized, or if an error occurred.
     *
     * @param {string} oldManifest - Path to the earlier run's `manifest.json`.
     * @param {string} newManifest - Path to the newer run's `manifest.json`.
     * @param {object} opts - Parsed Commander options for the `diff` command.
     * @param {string} opts.out - Directory to write diff images and the report to.
     * @param {number|string} opts.threshold - Fraction of differing pixels before a page counts as
     *   changed — accepted as a raw 0-1 fraction, a percentage string, or a named preset; normalized
     *   via {@link normalizeThreshold} before use (config-sourced values skip Commander's own parser,
     *   so this normalization has to happen here regardless of where the value came from).
     * @param {boolean} opts.zip - Whether to bundle the diff output into a `.zip`.
     * @param {boolean} opts.json - Whether to print the summary as JSON instead of colored output.
     * @param {import('commander').Command} command - The Commander command instance.
     * @returns {Promise<void>}
     */
    .action(async (oldManifest, newManifest, opts, command) => {
      const spinner = opts.json ? null : ora('Comparing runs...').start();
      let merged = opts;
      try {
        const config = await loadConfig();
        merged = mergeOptions(config, opts, command, 'diff');

        // Config-sourced threshold values (a percent string, a preset name, a
        // plain number typed in JSON) never pass through Commander's own
        // `--threshold` parser, so normalize here regardless of source.
        merged.threshold = normalizeThreshold(merged.threshold);

        const { summary, reportPath, environment, decision } = await runDiff({
          oldManifest, newManifest, out: merged.out, threshold: merged.threshold,
          pixelThreshold: merged.pixelThreshold,
          heightTolerance: merged.heightTolerance,
          ignore: toArray(merged.ignore),
          failOnRemoved: !!merged.failOnRemoved,
          failOnAdded: !!merged.failOnAdded,
        });

        const driftWarning =
          environment.comparable && environment.drift.length
            ? `⚠ Environment drift detected between baseline and current run — this diff's verdict may reflect environment changes, not just page changes:\n` +
              environment.drift.map((line) => `    - ${line}`).join('\n')
            : null;

        const summaryText = buildDiffSummary(summary);

        if (merged.text) {
          await fs.mkdir(path.dirname(merged.text), { recursive: true });
          await fs.writeFile(merged.text, `${summaryText}\n`, 'utf8');
        }

        let zipPath = null;
        if (merged.zip) zipPath = await zipOutput(merged.out);

        if (merged.json) {
          console.log(JSON.stringify({ summary, reportPath, zipPath, environment, decision }));
        } else if (merged.summary) {
          spinner?.stop();

          console.log(`\n${summaryText}`);
          if (driftWarning) console.log(`\n${chalk.yellow(driftWarning)}`);

          console.log(chalk.dim(`\nReport: ${reportPath}`));
        } else {
          spinner?.succeed(
            `${chalk.yellow(summary.changed + ' changed')}, ` +
            `${chalk.dim(summary.unchanged + ' unchanged')}, ` +
            `${chalk.green(summary.added + ' added')}, ` +
            `${chalk.red(summary.removed + ' removed')}` +
            (summary.sizeChanged ? `, ${chalk.magenta(summary.sizeChanged + ' resized')}` : '') +
            (summary.captureFailed ? `, ${chalk.red(summary.captureFailed + ' capture-failed')}` : '') +
            (summary.errors ? `, ${chalk.red(summary.errors + ' could not be compared')}` : '')
          );
          console.log(chalk.dim(`Report: ${reportPath}`));
          if (zipPath) console.log(chalk.dim(`Zip: ${zipPath}`));
          if (driftWarning) console.log(chalk.yellow(driftWarning));
        }

        if (summary.regressions > 0) {
          process.exitCode = 1;
        }

      } catch (err) {
        if (merged.json) console.log(JSON.stringify({ error: err.message }));
        else if (spinner) spinner.fail(chalk.red(err.message));
        else console.error(chalk.red(err.message));
        process.exitCode = 1;
      }
    });

  program
    .command('approve')
    .description('Promote a capture run to be the new baseline (after reviewing `diff` output)')
    .argument('<manifest>', "path to the run's manifest.json to promote")
    .requiredOption('--to <dir>', 'baseline folder to write into (created if needed)')
    .option('--from-report <file>', 'only promote the pages this diff-report.json flagged as changed, resized or added')
    .option('--dry-run', 'show what would be promoted without copying anything', false)
    .option('--json', 'print the result as JSON', false)
    /**
     * Action handler for `shotsweep approve`.
     *
     * Copies the run's screenshots into the baseline folder, merges them into
     * its `manifest.json`, and appends an audit entry to `approvals.json`.
     *
     * @param {string} manifest - Path to the run's `manifest.json`.
     * @param {object} opts - Parsed Commander options.
     * @returns {Promise<void>}
     */
    .action(async (manifest, opts) => {
      try {
        const result = await promoteBaseline({
          manifest, to: opts.to, fromReport: opts.fromReport, dryRun: opts.dryRun,
        });
        if (opts.json) {
          console.log(JSON.stringify({
            dryRun: result.dryRun, promoted: result.promoted.length,
            skipped: result.skipped, manifestPath: result.manifestPath,
          }));
        } else {
          const verb = result.dryRun ? 'Would promote' : 'Promoted';
          console.log(`${verb} ${chalk.green(result.promoted.length)} screenshot(s) to ${chalk.cyan(opts.to)}` +
            (result.skipped ? chalk.dim(` (${result.skipped} left as they were)`) : ''));
          if (!result.dryRun) console.log(chalk.dim(`Baseline manifest: ${result.manifestPath}`));
        }
        if (!result.promoted.length) process.exitCode = 1;
      } catch (err) {
        if (opts.json) console.log(JSON.stringify({ error: err.message }));
        else console.error(chalk.red(err.message));
        process.exitCode = 1;
      }
    });

  program.parse(argv);
}