// test/scrollframes.test.js — pure planning/parsing for --mode scroll (no browser).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseScrollMethod, parseScrollStep, parseScrollStops, planScrollFrames, normalizeScrollOptions,
  DEFAULT_MAX_FRAMES, DEFAULT_FRAME_DELAY_MS, DEFAULT_SETTLE_TIMEOUT_MS,
} from '../src/scrollframes.js';

test('parseScrollStep: default is half a viewport; pixels and percentages both work; junk is rejected', () => {
  assert.equal(parseScrollStep(undefined, 900), 450);
  assert.equal(parseScrollStep('', 900), 450);
  assert.equal(parseScrollStep(400, 900), 400);
  assert.equal(parseScrollStep('400px', 900), 400);
  assert.equal(parseScrollStep('25%', 800), 200);
  assert.equal(parseScrollStep('100%', 900), 900);
  for (const bad of ['0', '0%', 'abc', '-5', '12em', '%']) {
    assert.throws(() => parseScrollStep(bad, 900), /Invalid --scroll-step/, bad);
  }
});

test('parseScrollMethod accepts the three methods only', () => {
  assert.equal(parseScrollMethod(), 'auto');
  assert.equal(parseScrollMethod(' Wheel '), 'wheel');
  assert.equal(parseScrollMethod('native'), 'native');
  assert.throws(() => parseScrollMethod('touch'), /Expected one of: auto, native, wheel/);
});

test('parseScrollStops sorts, de-duplicates, clamps to the range, and resolves percentages', () => {
  assert.deepEqual(parseScrollStops(['1200', 0, '50%', '1200px'], 3000), [0, 1200, 1500]);
  assert.deepEqual(parseScrollStops(['100%', 9999], 3000), [3000]);
  assert.deepEqual(parseScrollStops([], 3000), []);
  assert.deepEqual(parseScrollStops(['500'], null), [500], 'pixels are fine without a measurable range');
  assert.throws(() => parseScrollStops(['50%'], null), /no measurable scroll range/);
  assert.throws(() => parseScrollStops(['150%'], 3000), /more than 100%/);
  assert.throws(() => parseScrollStops(['soon'], 3000), /Invalid --scroll-stop/);
});

test('planScrollFrames: an even grid plus a stable "end" frame at the very bottom', () => {
  const plan = planScrollFrames({ range: 3700, step: 1000, stops: [], maxFrames: 60 });
  assert.deepEqual(plan.frames.map((f) => f.label), ['y000000', 'y001000', 'y002000', 'y003000', 'end']);
  assert.equal(plan.frames.at(-1).y, 3700);
  assert.equal(plan.truncated, false);
});

test('planScrollFrames: a range that is an exact multiple of the step has no duplicate bottom frame', () => {
  const plan = planScrollFrames({ range: 3000, step: 1000, stops: [], maxFrames: 60 });
  assert.deepEqual(plan.frames.map((f) => f.label), ['y000000', 'y001000', 'y002000', 'end']);
  assert.deepEqual(plan.frames.map((f) => f.y), [0, 1000, 2000, 3000]);
});

test('planScrollFrames: explicit stops replace the grid, and anything at the bottom is labelled "end"', () => {
  const plan = planScrollFrames({ range: 3700, step: 100, stops: [0, 1850, 3700], maxFrames: 60 });
  assert.deepEqual(plan.frames.map((f) => f.label), ['y000000', 'y001850', 'end']);
  const nearBottom = planScrollFrames({ range: 3700, step: 100, stops: [3699, 3700], maxFrames: 60 });
  assert.deepEqual(nearBottom.frames.map((f) => f.label), ['end'], 'two stops within 2px of the bottom are one frame');
});

test('planScrollFrames: maxFrames truncates and reports how many were wanted', () => {
  const plan = planScrollFrames({ range: 10000, step: 100, stops: [], maxFrames: 5 });
  assert.equal(plan.frames.length, 5);
  assert.equal(plan.truncated, true);
  assert.equal(plan.wanted, 101);
});

test('planScrollFrames: a wheel-driven page (unknown range) plans maxFrames evenly spaced frames and no "end"', () => {
  const plan = planScrollFrames({ range: null, step: 250, stops: [], maxFrames: 4 });
  assert.deepEqual(plan.frames.map((f) => f.label), ['y000000', 'y000250', 'y000500', 'y000750']);
  assert.ok(plan.frames.every((f) => f.label !== 'end'));
});

test('frame labels sort in scroll order', () => {
  const labels = planScrollFrames({ range: null, step: 450, stops: [], maxFrames: 12 }).frames.map((f) => f.label);
  assert.deepEqual([...labels].sort(), labels);
});

test('normalizeScrollOptions applies defaults and rejects bad values before any browser starts', () => {
  const ok = normalizeScrollOptions({}, [{ width: 1440, height: 900 }]);
  assert.deepEqual(
    [ok.method, ok.maxFrames, ok.frameDelay, ok.settleTimeout, ok.stops],
    ['auto', DEFAULT_MAX_FRAMES, DEFAULT_FRAME_DELAY_MS, DEFAULT_SETTLE_TIMEOUT_MS, []],
  );
  const custom = normalizeScrollOptions({ scrollStop: '1200', maxFrames: '10', frameDelay: 0, settleTimeout: 0, scrollMethod: 'wheel' });
  assert.deepEqual([custom.stops, custom.maxFrames, custom.frameDelay, custom.settleTimeout, custom.method], [['1200'], 10, 0, 0, 'wheel']);

  assert.throws(() => normalizeScrollOptions({ scrollStep: 'nope' }), /--scroll-step/);
  assert.throws(() => normalizeScrollOptions({ scrollStop: ['x'] }), /--scroll-stop/);
  assert.throws(() => normalizeScrollOptions({ scrollMethod: 'touch' }), /--scroll-method/);
  assert.throws(() => normalizeScrollOptions({ maxFrames: 0 }), /--max-frames/);
  assert.throws(() => normalizeScrollOptions({ frameDelay: -1 }), /--frame-delay/);
  assert.throws(() => normalizeScrollOptions({ settleTimeout: 1.5 }), /--settle-timeout/);
});
