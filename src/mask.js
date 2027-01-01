// src/mask.js
import { toArray } from './config.js';

/**
 * Builds Playwright screenshot options that paint over volatile content
 * (ads, timestamps, carousels, cookie banners) so it can't cause false diffs.
 * Elements matching each selector are covered with a solid box at capture time.
 *
 * @param {import('playwright').Page} page - The page being captured.
 * @param {{ mask?: string|string[], maskColor?: string }} [options]
 * @returns {{ mask?: import('playwright').Locator[], maskColor?: string }} Spread into a `screenshot()` call; `{}` when nothing is masked.
 */
export function maskOptions(page, options = {}) {
  const selectors = toArray(options.mask).map(String).filter((sel) => sel.trim() !== '');
  if (!selectors.length) return {};
  return {
    mask: selectors.map((sel) => page.locator(sel)),
    ...(options.maskColor ? { maskColor: options.maskColor } : {}),
  };
}
