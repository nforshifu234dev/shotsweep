// src/scrollframes.js
//
// `--mode scroll`: capture a scroll-driven page as a series of viewport-sized
// frames, one per scroll position, instead of one full-page image.
//
// Why a full-page screenshot fails on these sites:
//   - Scroll-linked animations (GSAP ScrollTrigger, CSS `animation-timeline`,
//     sticky/pinned stages) only play out while the page is actually scrolled.
//     A full-page capture resizes the viewport instead of scrolling, so the
//     animation never advances and `100vh` stages stretch.
//   - Smooth-scroll libraries (Lenis and friends) and `scrub: 1` tweens keep
//     gliding for a while after the scroll position changes, so a screenshot
//     taken straight after scrolling shows a half-finished frame.
//   - Some pages hijack the wheel (`overflow: hidden`, no real scroll position)
//     and can only be driven with wheel events.
//
// So this module scrolls to deterministic positions, waits until the frame has
// stopped changing (position first, then pixels), and names every frame after
// its scroll offset so a baseline diff compares the same moment each time.
import { maskOptions } from './mask.js';

/** Scroll methods selectable via `--scroll-method`. */
export const SCROLL_METHODS = ['auto', 'native', 'wheel'];

export const DEFAULT_MAX_FRAMES = 60;
export const DEFAULT_FRAME_DELAY_MS = 250;
export const DEFAULT_SETTLE_TIMEOUT_MS = 3000;

/** Pixels per synthetic wheel event — about one notch of a regular mouse wheel. */
const WHEEL_NOTCH_PX = 100;
/** How often the pixel-stability check re-screenshots a frame that is still changing. */
const SETTLE_POLL_MS = 120;
/** A page counts as scrollable only if its content is taller than the viewport by more than this. */
const SCROLLABLE_SLACK_PX = 2;

/**
 * Validates a `--scroll-method` value.
 *
 * @param {string} [value='auto'] - `auto`, `native` or `wheel`.
 * @returns {'auto'|'native'|'wheel'} The normalised value.
 * @throws {Error} If it isn't one of the three methods.
 */
export function parseScrollMethod(value = 'auto') {
  const normalised = String(value).trim().toLowerCase();
  if (!SCROLL_METHODS.includes(normalised)) {
    throw new Error(`Invalid --scroll-method "${value}". Expected one of: ${SCROLL_METHODS.join(', ')}.`);
  }
  return normalised;
}

/**
 * Resolves `--scroll-step` into pixels.
 *
 * @param {string|number|undefined} value - Pixels (`400`, `"400px"`), a percentage of the viewport height
 *   (`"50%"`), or nothing for the default of half a viewport.
 * @param {number} viewportHeight - The viewport height in pixels, used for percentages and the default.
 * @returns {number} A positive whole number of pixels.
 * @throws {Error} If the value isn't one of those forms or resolves to less than 1px.
 */
export function parseScrollStep(value, viewportHeight) {
  if (value === undefined || value === null || String(value).trim() === '') {
    return Math.max(1, Math.round(viewportHeight / 2));
  }
  const text = String(value).trim();
  const percent = /^(\d+(?:\.\d+)?)\s*%$/.exec(text);
  let step;
  if (percent) step = Math.round((Number(percent[1]) / 100) * viewportHeight);
  else if (/^\d+(?:\.\d+)?(?:px)?$/i.test(text)) step = Math.round(parseFloat(text));

  if (!Number.isFinite(step) || step < 1) {
    throw new Error(
      `Invalid --scroll-step "${value}". Expected pixels (e.g. 400) or a percentage of the viewport height (e.g. "50%").`,
    );
  }
  return step;
}

/**
 * Parses explicit `--scroll-stop` values.
 *
 * @param {(string|number)[]} values - Pixels (`1200`) or a percentage of the scrollable range (`"50%"`; `"100%"` is the very bottom).
 * @param {number|null} range - The scrollable range in pixels, or `null` when the page has no measurable scroll
 *   (wheel-driven), in which case percentages can't be resolved.
 * @returns {number[]} Sorted, de-duplicated offsets in pixels, clamped to `range` when it is known.
 * @throws {Error} If a value is malformed, or is a percentage while `range` is `null`.
 */
export function parseScrollStops(values, range) {
  const offsets = new Set();
  for (const raw of values ?? []) {
    const text = String(raw).trim();
    const percent = /^(\d+(?:\.\d+)?)\s*%$/.exec(text);
    let y;
    if (percent) {
      if (Number(percent[1]) > 100) {
        throw new Error(`Invalid --scroll-stop "${raw}": a percentage can't be more than 100%.`);
      }
      if (range === null) {
        throw new Error(
          `--scroll-stop "${raw}" is a percentage, but this page has no measurable scroll range. ` +
            'Use pixel values (e.g. 1200) with --scroll-method wheel.',
        );
      }
      y = Math.round((Number(percent[1]) / 100) * range);
    } else if (/^\d+(?:\.\d+)?(?:px)?$/i.test(text)) {
      y = Math.round(parseFloat(text));
    } else {
      throw new Error(
        `Invalid --scroll-stop "${raw}". Expected pixels (e.g. 1200) or a percentage of the scrollable range (e.g. "50%").`,
      );
    }
    offsets.add(range === null ? y : Math.min(y, range));
  }
  return [...offsets].sort((a, b) => a - b);
}

/**
 * Validates and defaults every `--mode scroll` option in one place, so a typo
 * fails before a browser is launched.
 *
 * @param {object} opts - Capture options (`scrollMethod`, `scrollStep`, `scrollStop`, `maxFrames`, `frameDelay`, `settleTimeout`).
 * @param {{ width: number, height: number }[]} viewports - The viewports about to be captured (percent steps are checked against each).
 * @returns {{ method: string, step: string|number|undefined, stops: (string|number)[], maxFrames: number, frameDelay: number, settleTimeout: number }}
 * @throws {Error} On any invalid value.
 */
export function normalizeScrollOptions(opts, viewports = [{ width: 1440, height: 900 }]) {
  const toList = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
  const integer = (name, value, fallback, min) => {
    if (value === undefined || value === null) return fallback;
    if (!(Number.isInteger(Number(value)) && Number(value) >= min)) {
      throw new Error(`Invalid ${name} "${value}". Expected ${min === 0 ? '0 or a positive integer' : 'a positive integer'}.`);
    }
    return Number(value);
  };

  const method = parseScrollMethod(opts.scrollMethod);
  for (const viewport of viewports) parseScrollStep(opts.scrollStep, viewport.height);
  const stops = toList(opts.scrollStop);
  parseScrollStops(stops, 100); // shape check only; the real range is known per page

  return {
    method,
    step: opts.scrollStep,
    stops,
    maxFrames: integer('--max-frames', opts.maxFrames, DEFAULT_MAX_FRAMES, 1),
    frameDelay: integer('--frame-delay', opts.frameDelay, DEFAULT_FRAME_DELAY_MS, 0),
    settleTimeout: integer('--settle-timeout', opts.settleTimeout, DEFAULT_SETTLE_TIMEOUT_MS, 0),
  };
}

/** Zero-padded offset used in frame file names, so they sort in scroll order. */
const pad = (n) => String(n).padStart(6, '0');

/**
 * Plans which scroll offsets to capture.
 *
 * Native pages (a known range): `0, step, 2*step, …` up to the bottom, then one
 * frame at the very bottom labelled `end` — always the same name, so the final
 * state of an animation is compared even when the page's height changes.
 * Wheel-driven pages (range `null`): `0, step, …` up to `maxFrames`; the caller
 * stops early once the content stops changing.
 *
 * @param {object} params
 * @param {number|null} params.range - Scrollable range in px, or `null` if unknown.
 * @param {number} params.step - Frame spacing in px.
 * @param {number[]} params.stops - Explicit offsets (replace the even grid when non-empty).
 * @param {number} params.maxFrames - Upper bound on the number of frames.
 * @returns {{ frames: { y: number, label: string }[], truncated: boolean, wanted: number }}
 *   The frames to capture (file label is `y000450` or `end`), whether `maxFrames` cut the list short, and how many were wanted.
 */
export function planScrollFrames({ range, step, stops, maxFrames }) {
  const known = range !== null;
  const scrollable = known && range > SCROLLABLE_SLACK_PX;
  const isEnd = (y) => scrollable && y >= range - SCROLLABLE_SLACK_PX;
  const label = (y) => (isEnd(y) ? 'end' : `y${pad(y)}`);

  let offsets;
  if (stops.length) {
    offsets = [...stops];
  } else if (!known) {
    offsets = Array.from({ length: maxFrames }, (_, i) => i * step);
  } else {
    offsets = [];
    for (let y = 0; y < range - SCROLLABLE_SLACK_PX; y += step) offsets.push(y);
    if (scrollable) offsets.push(range);
    else offsets = [0];
  }

  const seen = new Set();
  const frames = [];
  for (const y of offsets) {
    const name = label(y);
    if (seen.has(name)) continue;
    seen.add(name);
    frames.push({ y: isEnd(y) ? range : y, label: name });
  }

  const wanted = frames.length;
  const truncated = frames.length > maxFrames;
  return { frames: truncated ? frames.slice(0, maxFrames) : frames, truncated, wanted };
}

/**
 * Finds what scrolls on this page: the document, or — when the document
 * itself doesn't scroll — the largest inner scroll container. The chosen inner
 * element is remembered on `window` (not in the DOM) for later calls.
 *
 * @param {import('playwright').Page} page
 * @returns {Promise<{ kind: 'document'|'element'|'none', range: number }>} `none` means nothing scrolls natively
 *   (a short page, or one that handles the wheel itself).
 */
async function findScroller(page) {
  return page.evaluate((slack) => {
    const doc = document.scrollingElement || document.documentElement;
    const docRange = Math.max(0, doc.scrollHeight - doc.clientHeight);
    window.__shotsweepScroller = null;
    if (docRange > slack) return { kind: 'document', range: Math.round(docRange) };

    let best = null;
    let bestRange = slack;
    for (const el of document.querySelectorAll('body *')) {
      const range = el.scrollHeight - el.clientHeight;
      if (range <= bestRange) continue;
      const overflowY = getComputedStyle(el).overflowY;
      if (overflowY === 'auto' || overflowY === 'scroll') {
        best = el;
        bestRange = range;
      }
    }
    if (best) {
      window.__shotsweepScroller = best;
      return { kind: 'element', range: Math.round(bestRange) };
    }
    return { kind: 'none', range: 0 };
  }, SCROLLABLE_SLACK_PX);
}

/** Current native scroll offset of the target, or `null` when nothing scrolls natively. */
function readScroll(page, target) {
  if (target.kind === 'none') return Promise.resolve(null);
  return page.evaluate((kind) => {
    const el = kind === 'element' ? window.__shotsweepScroller : document.scrollingElement || document.documentElement;
    return Math.round(el.scrollTop);
  }, target.kind);
}

/** Jumps the native scroller to `y` instantly. */
function nativeScrollTo(page, target, y) {
  return page.evaluate(
    ({ kind, y }) => {
      const el = kind === 'element' ? window.__shotsweepScroller : document.scrollingElement || document.documentElement;
      el.scrollTo({ top: y, behavior: 'instant' });
    },
    { kind: target.kind, y },
  );
}

/** Scrolls by `dy` pixels using real wheel events, in notch-sized chunks, with the pointer over the page centre. */
async function wheelBy(page, viewport, dy) {
  await page.mouse.move(Math.round(viewport.width / 2), Math.round(viewport.height / 2));
  let remaining = dy;
  while (Math.abs(remaining) > 0.5) {
    const chunk = Math.sign(remaining) * Math.min(WHEEL_NOTCH_PX, Math.abs(remaining));
    await page.mouse.wheel(0, chunk);
    remaining -= chunk;
    await page.waitForTimeout(16);
  }
}

/**
 * Waits for the page to finish reacting to a scroll, then returns the frame.
 *
 * 1. `frameDelay` — a flat minimum, for pages that start reacting a tick late.
 * 2. The scroll position stops moving (smooth-scroll libraries glide).
 * 3. The pixels stop changing: screenshot, wait, screenshot again until two
 *    consecutive screenshots are byte-identical. This is what catches
 *    scrubbed tweens and lerped transforms that no event announces.
 *
 * @param {import('playwright').Page} page
 * @param {() => Promise<Buffer>} shoot - Takes a viewport screenshot.
 * @param {{ kind: string }} target - The scroller (see {@link findScroller}).
 * @param {{ frameDelay: number, settleTimeout: number }} timing
 * @returns {Promise<{ buffer: Buffer, settled: boolean }>} The last screenshot, and whether it was stable
 *   (`false` means it was still changing when `settleTimeout` ran out, e.g. a looping animation).
 */
async function settleFrame(page, shoot, target, { frameDelay, settleTimeout }) {
  if (frameDelay > 0) await page.waitForTimeout(frameDelay);

  if (target.kind !== 'none') {
    let last = await readScroll(page, target);
    const until = Date.now() + Math.min(Math.max(settleTimeout, 500), 2000);
    while (Date.now() < until) {
      await page.waitForTimeout(60);
      const now = await readScroll(page, target);
      if (now === last) break;
      last = now;
    }
  }

  let previous = await shoot();
  if (settleTimeout === 0) return { buffer: previous, settled: true }; // stability check switched off

  const deadline = Date.now() + settleTimeout;
  while (Date.now() < deadline) {
    await page.waitForTimeout(SETTLE_POLL_MS);
    const current = await shoot();
    if (current.equals(previous)) return { buffer: current, settled: true };
    previous = current;
  }
  return { buffer: previous, settled: false };
}

/**
 * Captures a page as a series of viewport-sized frames at successive scroll
 * positions (see the file header for why).
 *
 * Files are named `scroll-y000450-1440x900.png` (offset in px) and
 * `scroll-end-1440x900.png` for the very bottom, so `shotsweep diff` matches
 * frames by scroll position rather than by index. Frames left over from an
 * earlier run at this viewport are removed first.
 *
 * With the `wheel` method (chosen automatically when nothing scrolls natively),
 * the page's range is unknown, so capture stops once the content stops
 * changing — after two consecutive frames identical to the one before them —
 * or at `maxFrames`.
 *
 * @param {import('playwright').Page} page - A page that has already navigated and finished any `--wait`.
 * @param {{ width: number, height: number }} viewport - The viewport in use.
 * @param {string} outDirPath - The page's output folder.
 * @param {typeof import('node:path')} path - Node's `path` (injected, matching the other capture modes).
 * @param {typeof import('node:fs/promises')} fs - Node's `fs/promises` (injected).
 * @param {(...args: unknown[]) => void} [debug] - Debug logger.
 * @param {object} [options]
 * @param {string} [options.method='auto'] - `auto` | `native` | `wheel`.
 * @param {string|number} [options.step] - Frame spacing (px or `%` of viewport height; default half a viewport).
 * @param {(string|number)[]} [options.stops] - Explicit offsets instead of an even grid.
 * @param {number} [options.maxFrames=60] - Upper bound on frames.
 * @param {number} [options.frameDelay=250] - Minimum wait after each scroll, in ms.
 * @param {number} [options.settleTimeout=3000] - How long to wait for a frame to stop changing, in ms (0 disables the check).
 * @param {string} [options.animations='allow'] - Playwright's screenshot `animations` setting.
 * @param {number} [options.timeout] - Screenshot timeout in ms.
 * @param {string|string[]} [options.mask] - Selector(s) painted over in every frame.
 * @param {string} [options.maskColor] - Mask colour.
 * @returns {Promise<{ frames: { file: string, scrollY: number|null, label: string, settled: boolean }[], warnings: string[], method: string, range: number|null }>}
 *   The frames written (in scroll order), warnings worth showing the user, the method actually used, and the measured scroll range (`null` for wheel-driven pages).
 */
export async function captureScrollFrames(page, viewport, outDirPath, path, fs, debug = () => {}, options = {}) {
  const {
    method = 'auto',
    step,
    stops = [],
    maxFrames = DEFAULT_MAX_FRAMES,
    frameDelay = DEFAULT_FRAME_DELAY_MS,
    settleTimeout = DEFAULT_SETTLE_TIMEOUT_MS,
    animations = 'allow',
    timeout,
    mask,
    maskColor,
  } = options;

  // Remove frames left over from an earlier run at this viewport; otherwise a
  // shorter page would leave old frames sitting next to the new ones.
  const stale = new RegExp(`^scroll-(?:y\\d+|end)-${viewport.width}x${viewport.height}\\.png$`);
  try {
    for (const name of await fs.readdir(outDirPath)) {
      if (stale.test(name)) await fs.rm(path.join(outDirPath, name), { force: true });
    }
  } catch {
    // folder doesn't exist yet — nothing to clean
  }

  const target = await findScroller(page);
  const virtual = target.kind === 'none';
  const used = method === 'auto' ? (virtual ? 'wheel' : 'native') : method;
  const stepPx = parseScrollStep(step, viewport.height);
  const stopOffsets = parseScrollStops(stops, virtual ? null : target.range);
  const plan = planScrollFrames({
    range: virtual ? null : target.range,
    step: stepPx,
    stops: stopOffsets,
    maxFrames,
  });

  debug(
    `Scroll capture: method=${used}, ${virtual ? 'no native scroll range' : `${target.kind} range=${target.range}px`}, ` +
      `step=${stepPx}px, ${plan.frames.length} frame(s) planned`,
  );

  const shoot = () =>
    page.screenshot({ fullPage: false, animations, timeout, ...maskOptions(page, { mask, maskColor }) });

  const warnings = [];
  const frames = [];
  const unsettled = [];
  let commanded = 0;
  let firstBuffer = null;
  let allIdentical = true;
  let previousBuffer = null;
  let pending = null; // wheel-driven pages: a frame identical to the last one, held until we know whether content continues
  let stoppedEarly = false;

  const write = async ({ y, label, buffer, settled, measured }) => {
    const file = path.join(outDirPath, `scroll-${label}-${viewport.width}x${viewport.height}.png`);
    await fs.writeFile(file, buffer);
    frames.push({ file, scrollY: measured ?? y, label, settled });
    debug(`Wrote scroll frame: ${file} (y=${measured ?? y}${settled ? '' : ', unsettled'})`);
  };

  // Start every run from the top, so wheel deltas and native offsets both begin at 0.
  if (!virtual) await nativeScrollTo(page, target, 0);

  for (const { y, label } of plan.frames) {
    if (used === 'native') {
      if (!virtual) await nativeScrollTo(page, target, y);
    } else {
      // Relative moves from where we last commanded: a page that handles the
      // wheel itself never moves scrollTop, so scrollTop can't be trusted here.
      const dy = y - commanded;
      if (Math.abs(dy) >= 1) await wheelBy(page, viewport, dy);
    }
    commanded = y;

    const { buffer, settled } = await settleFrame(page, shoot, target, { frameDelay, settleTimeout });
    const measured = virtual ? null : await readScroll(page, target);
    if (!settled) unsettled.push(label === 'end' ? 'the bottom' : `y=${y}`);

    if (firstBuffer === null) firstBuffer = buffer;
    else if (!buffer.equals(firstBuffer)) allIdentical = false;

    if (virtual && previousBuffer && buffer.equals(previousBuffer)) {
      // Possibly the end of the content. Hold this frame; a second identical
      // frame confirms it, and both are dropped.
      if (pending) {
        pending = null;
        stoppedEarly = true;
        break;
      }
      pending = { y, label, buffer, settled, measured };
      continue;
    }
    if (pending) {
      await write(pending); // content continued after all — a genuine pause between animations
      pending = null;
    }
    await write({ y, label, buffer, settled, measured });
    previousBuffer = buffer;
  }
  if (pending) await write(pending);

  if (plan.truncated) {
    warnings.push(
      `${plan.wanted} frames were wanted${virtual ? '' : ` (the page scrolls ${target.range}px at a ${stepPx}px step)`}, ` +
        `but --max-frames is ${maxFrames}, so only the first ${maxFrames} were captured` +
        `${virtual ? '' : ' and the bottom of the page is missing'}. Raise --max-frames${virtual ? '' : ' or --scroll-step'}.`,
    );
  }
  if (virtual && !stoppedEarly && frames.length >= maxFrames) {
    warnings.push(
      `Reached --max-frames (${maxFrames}) while the page was still changing; raise --max-frames to capture further.`,
    );
  }
  if (unsettled.length) {
    const shown = unsettled.slice(0, 3).join(', ') + (unsettled.length > 3 ? `, … (${unsettled.length} in all)` : '');
    warnings.push(
      `${unsettled.length} frame(s) never stopped changing within ${settleTimeout}ms (${shown}) — probably a looping animation, ` +
        'video or carousel. The last screenshot was kept. Try --freeze-animations, --mask <css> for the moving element, or a longer --settle-timeout.',
    );
  }
  if (!virtual && frames.length >= 3 && allIdentical) {
    warnings.push(
      `All ${frames.length} frames are identical although the page scrolls natively. It may be driven by wheel or touch events ` +
        'instead of the scroll position; try --scroll-method wheel.',
    );
  }
  if (virtual && frames.length <= 1) {
    warnings.push(
      "Nothing on the page scrolls, and it didn't react to the mouse wheel, so only the first frame was captured. " +
        'If it should scroll, check that the page has finished loading (--wait) and that content is not inside an iframe.',
    );
  }

  return { frames, warnings, method: used, range: virtual ? null : target.range };
}
