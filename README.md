<h1 align="center">📸 NFSFU234ShotSweep</h1>

<p align="center">
  <strong>Visual regression testing from the command line.</strong>
</p>

<p align="center">
  Capture your site, compare it before and after a change, and let CI tell you when something actually looks different.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@nfsfu234/shotsweep">
    <img src="https://img.shields.io/npm/v/%40nfsfu234%2Fshotsweep?style=for-the-badge" alt="NPM Version">
  </a>
  <a href="https://github.com/nforshifu234dev/shotsweep/blob/main/LICENSE">
    <img src="https://img.shields.io/npm/l/%40nfsfu234%2Fshotsweep?style=for-the-badge" alt="License">
  </a>
  <img src="https://img.shields.io/github/last-commit/nforshifu234dev/shotsweep?style=for-the-badge" alt="Last Commit">
  <img src="https://img.shields.io/github/stars/nforshifu234dev/shotsweep?style=for-the-badge" alt="GitHub Stars">
</p>

<p align="center">
  <a href="https://shotsweep.nforshifu234dev.com">Website</a> ·
  <a href="https://shotsweep.nforshifu234dev.com/docs/quick-start">Quick start</a> ·
  <a href="https://shotsweep.nforshifu234dev.com/docs/changelog">Changelog</a> ·
  <a href="https://www.npmjs.com/package/@nfsfu234/shotsweep">npm</a> ·
  <a href="https://github.com/nforshifu234dev/shotsweep/issues">Issues</a>
</p>

<p align="center">
  Built by <a href="https://iamnotshifu.com">IAMNOTSHIFU</a>,
  through <a href="https://nforshifu234dev.com">NFORSHIFU234 Dev</a> 🇳🇬
</p>

---

## 🎆 New in 1.4: the Happy New Year release

* 🎞️ **Scroll capture** (`--mode scroll`): frames taken only once the page has stopped moving,
  for scroll-driven animation. [Details below](#scroll-capture-scroll-driven-animation).
* ✅ **Baselines** (`shotsweep approve`): promote a reviewed run to be the new baseline.
  [Details below](#-approving-changes-baselines).
* 🎯 **A stricter diff**: a page that failed to capture in the new run now fails the diff instead
  of slipping through. [Details below](#what-fails-a-diff).
* 🎭 **Fewer false positives**: `--mask`, `--ignore`, `--height-tolerance` and `--pixel-threshold`.

See the [changelog](https://shotsweep.nforshifu234dev.com/docs/changelog) and the
[upgrade guide](https://shotsweep.nforshifu234dev.com/docs/upgrading).

---

## Why ShotSweep?

A website can pass every conventional test and still look broken.

Your build can pass.

Your unit tests can pass.

Your API tests can pass.

Your application can return HTTP 200.

And a CSS change can still move a button, break a layout, hide content, or completely change how a page looks.

That is the problem ShotSweep is designed to catch.

ShotSweep captures real pages with a real browser and gives you a repeatable way to compare those pages between runs.

```text
Application
     │
     ▼
  ShotSweep
     │
     ├── Capture pages
     ├── Capture authenticated pages
     ├── Capture multiple viewports
     ├── Save a manifest
     │
     ▼
  Deploy / Change
     │
     ▼
  ShotSweep diff
     │
     ├── unchanged → pass
     ├── changed   → fail
     └── report    → review
````

It is intentionally a CLI rather than a hosted dashboard.

Your screenshots, manifests, and diffs stay in your project or CI artifacts.

---

# 🚀 What ShotSweep does

ShotSweep can:

* 📸 Capture a single URL
* 🗺️ Capture every URL in a sitemap
* 📄 Read URLs from JSON, TXT, or CSV files
* 🏠 Capture local development sites
* 🔀 Reuse production sitemaps against localhost or staging
* 🖥️ Capture multiple viewport sizes
* 📐 Capture full pages or viewport-height sections
* 🎞️ Capture scroll-driven animation frame by frame
* 🎭 Mask volatile elements so they can't cause false diffs
* 🔐 Capture authenticated pages
* 🔑 Reuse login sessions
* 🆚 Compare two capture runs
* ✅ Approve reviewed changes as the new baseline
* 🧾 Record the browser and OS a run was made in, and flag drift
* 📊 Produce machine-readable diff results
* 🤖 Produce AI-ready run summaries
* ⏸️ Resume large capture runs
* 📦 Package results into ZIP archives
* ⚙️ Run naturally inside CI/CD
* 🪶 Keep the implementation dependency-light

The goal is simple:

> **Capture what the site looked like. Compare it later. Know what changed.**

---

# 📦 Installation

```bash
npm install -g @nfsfu234/shotsweep
```

ShotSweep uses Playwright and automatically installs Chromium during installation.

### If npm blocks the install script

Some npm configurations block package lifecycle scripts until they are explicitly approved.

If you see:

```text
npm warn install-scripts 1 package had install scripts blocked
npm warn install-scripts @nfsfu234/shotsweep@x.y.z
```

Approve the installation script:

```bash
npm install-scripts approve @nfsfu234/shotsweep
```

Then install again:

```bash
npm install -g @nfsfu234/shotsweep
```

### Installing Chromium manually

If you prefer not to allow package install scripts, install Chromium manually:

```bash
npx playwright install chromium
```

Then verify the installation:

```bash
shotsweep --help
```

You should see:

```text
capture
login
diff
approve
```

---

# ⚡ Quick Start

## Capture one page

```bash
shotsweep capture \
  --url https://example.com \
  --mode full
```

## Capture an entire sitemap

```bash
shotsweep capture \
  --sitemap https://example.com/sitemap.xml \
  --out ./screenshots
```

## Capture multiple viewports

```bash
shotsweep capture \
  --sitemap https://example.com/sitemap.xml \
  --viewport 1440x900 \
  --viewport 390x844 \
  --out ./screenshots
```

## Capture a local application

```bash
shotsweep capture \
  --base http://localhost:3000 \
  --paths paths.json \
  --viewport 1440x900
```

## Preview what would be captured

```bash
shotsweep capture \
  --sitemap https://example.com/sitemap.xml \
  --dry-run
```

---

# 🔀 Input Modes

ShotSweep accepts several ways to define what should be captured.

| Input                         | Description                                 |
| ----------------------------- | ------------------------------------------- |
| `--url <url>`                 | Capture one URL                             |
| `--urls <file>`               | JSON array or newline-delimited `.txt` file |
| `--csv <file>`                | Read URLs from a CSV                        |
| `--sitemap <url>`             | Capture URLs from a sitemap                 |
| `--base <url> --paths <file>` | Combine a base URL with relative paths      |

### Sitemap support

ShotSweep understands both normal sitemaps and sitemap indexes.

```bash
shotsweep capture \
  --sitemap https://example.com/sitemap.xml
```

This makes it possible to turn an existing site's URL structure into a visual test target without manually maintaining hundreds of URLs.

---

# 🔀 Reuse a Production Sitemap Locally

One of the useful parts of sitemap-based capture is that your production sitemap can become your staging or local test plan.

For example:

```bash
shotsweep capture \
  --sitemap https://example.com/sitemap.xml \
  --replace-origin http://localhost:3000
```

A URL such as:

```text
https://example.com/products
```

becomes:

```text
http://localhost:3000/products
```

You can therefore use the same sitemap across:

* production
* staging
* preview deployments
* localhost

without maintaining separate URL lists.

---

# 📸 Capture Modes

| `--mode` | What you get |
| --- | --- |
| `full` | The whole page in one tall image |
| `sections` | Viewport-height slices, top to bottom |
| `element` | One element, cropped to its bounding box (needs `--selector`) |
| `scroll` | One frame per scroll position, for scroll-driven animation |

The sections below cover each mode, plus the flags that make captures of real-world pages reliable.

## Pages that reveal content on scroll, or never finish loading

**Scroll-reveal and lazy images.** Full-page and sections captures scroll the
page from top to bottom (and back) before taking the screenshot, so sections
that fade in on scroll and `loading="lazy"` images have appeared. Without this,
everything below the first screen is captured blank. Turn it off with
`--no-scroll` if you want the page exactly as first rendered.

**Pages that never fire `load`.** Trackers, chat widgets and stalled images can
keep `load` from firing for minutes on a page that is otherwise fully
rendered. If `--wait-until` times out but the document is already usable,
ShotSweep captures it anyway, cancels the stalled requests, and records a
warning in `manifest.json`. Use `--strict-load` to fail instead, or
`--wait-until domcontentloaded` to skip waiting for `load` altogether.

```bash
shotsweep capture --url https://example.com --wait-until domcontentloaded --wait 3000
```

**Other useful flags**

| Flag | What it does |
| --- | --- |
| `--image-wait <ms>` | After scrolling, how long to wait for images still loading (default 10000). Images cancelled earlier are re-requested once; any that still fail are reported as a warning. Raise it for slow hosts. |
| `--freeze-animations` | Fast-forwards finite CSS animations and cancels infinite ones, for steadier screenshots and diffs. |
| `--user-agent <string>` | Presents a normal browser User-Agent; some hosts stall or block `HeadlessChrome`. |
| `--ignore-https-errors` | Accepts self-signed or invalid certificates (staging servers). |
| `--headers-all-origins` | Sends `--bearer` / `--header` values to every origin. By default they go only to the captured site and its own subdomains (plus its `www.` twin), never to third parties or parent domains. |
| `--browser <name>` | `chromium` (default), `firefox` or `webkit`. Only Chromium is downloaded on install; run `npx playwright install firefox` (or `webkit`) once first. The engine is recorded in `run-record.json`, and `diff` flags a baseline/current engine mismatch as environment drift. |
| `--mask <css>` | Repeatable. Paints a solid box over every element matching the selector (ads, timestamps, carousels, cookie banners) so volatile content can't cause false diffs. Works in `full`, `sections` and `element` modes. |
| `--mask-color <css>` | Colour of the mask boxes (default: Playwright's pink `#FF00FF`). |

URLs are forgiving: `example.com` gets `https://` added (`http://` for
localhost), and a pasted Markdown link such as `[x](https://x.com)` is
unwrapped. Invalid URLs are reported together, up front.

## Full-page capture

```bash
shotsweep capture \
  --url https://example.com \
  --mode full
```

Produces a complete page screenshot.

## Sectioned capture

```bash
shotsweep capture \
  --url https://example.com \
  --mode sections
```

Section mode divides a page into viewport-height screenshots.

This is useful for:

* long documentation pages
* marketing pages
* large dashboards
* pages where individual sections are easier to review
* CI artifacts where a giant full-page image is inconvenient

## Element capture

```bash
shotsweep capture \
  --url https://example.com \
  --mode element \
  --selector "[data-og-hero]"
```

Captures a screenshot of a single element, cropped tightly to its own
rendered bounding box — not the full page, not the full viewport.

`--selector` is required in this mode; omitting it fails immediately with a
clear error before any page is navigated to.

This is useful for:

* generating a social-share (OG) preview image from a page's real, rendered
  Hero section instead of a hand-built placeholder card
* isolating one component/section for a visual regression baseline
* any case where only one region of the page is meaningful as a standalone
  image

The output filename encodes the captured element's actual size, e.g.
`element-1200x630.png`.

## Scroll capture (scroll-driven animation)

```bash
shotsweep capture \
  --url https://example.com \
  --mode scroll \
  --viewport 1440x900 \
  --out baseline
```

For sites where the page *animates as you scroll* — pinned sections, GSAP
ScrollTrigger scrubs, `animation-timeline: scroll()`, smooth-scroll libraries
such as Lenis, wheel-hijacked "fullpage" layouts. A full-page screenshot can't
capture these: it resizes the viewport instead of scrolling, so the animation
never advances and `100vh` stages stretch.

`--mode scroll` instead scrolls to a series of positions and takes one
viewport-sized screenshot at each. Before each shot it waits for the frame to
**stop moving**: the scroll position first (smooth-scroll libraries glide), then
the pixels themselves (it re-screenshots until two consecutive shots are
identical), which catches scrubbed tweens and lerped transforms that nothing
announces. Two runs of the same page therefore produce the same frames, which is
what makes a baseline usable.

Frames are named after their scroll position, so `diff` compares the same
moment of the animation every time, even if the number of frames changes:

```text
scroll-y000000-1440x900.png
scroll-y000450-1440x900.png
...
scroll-end-1440x900.png        <- always the very bottom of the page
```

Each manifest entry also records `scrollY` and `scrollMethod`.

| Option | What it does |
| --- | --- |
| `--scroll-step <px\|%>` | Distance between frames, in pixels or as a percentage of the viewport height. Default `50%`. Use a smaller step for fast animations. |
| `--scroll-stop <px\|%>` | Repeatable. Capture exactly these offsets instead of an even grid. Pixels, or `N%` of the scrollable range; `100%` is the very bottom. Handy for pinning the moments that matter (`--scroll-stop 0 --scroll-stop 50% --scroll-stop 100%`). |
| `--scroll-method <auto\|native\|wheel>` | `native` moves the real scroll position. `wheel` sends mouse-wheel events, for pages that hijack the wheel. `auto` (default) uses `wheel` only when nothing scrolls natively. |
| `--max-frames <n>` | Upper bound on frames per page and viewport. Default `60`. A warning says so if the page needs more (the bottom would be missing). |
| `--frame-delay <ms>` | Minimum wait after each scroll. Default `250`. |
| `--settle-timeout <ms>` | How long to wait for a frame to stop changing before keeping it anyway. Default `3000`; `0` turns the check off. |

Things worth knowing:

* **Looping animations never settle** (a spinner, a video, a carousel). Those
  frames are kept, flagged `"settled": false` in the manifest, and a warning
  suggests `--freeze-animations` or `--mask <css>` for the moving element.
* **If every frame comes out identical** on a page that does scroll, it is
  probably driven by the wheel rather than the scroll position, and the run
  says so: re-run with `--scroll-method wheel`.
* **Wheel-driven pages have no measurable height**, so capture stops once the
  content stops changing (two identical frames in a row are dropped), or at
  `--max-frames`. Percent stops need a measurable range; use pixels there.
* A preloader or intro animation is best handled with the existing `--wait`.
* Re-running at a different step removes the old frames, so none are left
  behind next to the new ones. `--resume` works as for the other modes.

Make the baseline once, then compare any later run against it:

```bash
shotsweep capture --url https://example.com --mode scroll --out baseline
shotsweep capture --url https://example.com --mode scroll --out current
shotsweep diff baseline/manifest.json current/manifest.json
shotsweep approve current/manifest.json --to baseline    # when the changes are wanted
```

---

# 🖥️ Viewports

ShotSweep supports repeatable viewport arguments:

```bash
shotsweep capture \
  --url https://example.com \
  --viewport 1440x900 \
  --viewport 1024x768 \
  --viewport 390x844
```

There are also presets:

```bash
--viewport desktop
--viewport tablet
--viewport mobile
```

This allows one capture run to represent several important viewing environments.

---

# 🌙 Dark Mode

Capture pages with the browser's dark color scheme enabled:

```bash
shotsweep capture \
  --url https://example.com \
  --dark
```

ShotSweep uses the browser's `prefers-color-scheme: dark` emulation.

---

# ⏱️ Waiting for Pages

Dynamic applications often need time to finish rendering.

ShotSweep supports both fixed waits and selector-based waits:

```bash
shotsweep capture \
  --url https://example.com \
  --wait 3000
```

Or:

```bash
shotsweep capture \
  --url https://example.com \
  --wait "#app-ready"
```

You can also control the browser load condition:

```bash
shotsweep capture \
  --url https://example.com \
  --wait-until networkidle
```

The default is:

```text
load
```

This avoids making every page wait forever because of a persistent connection, analytics request, WebSocket, or other long-lived network activity.

---

# 🆚 Visual Regression

The core workflow is:

```text
capture
   ↓
make a change
   ↓
capture again
   ↓
diff
   ↓
review / CI
```

For example:

```bash
shotsweep capture \
  --sitemap https://example.com/sitemap.xml \
  --out ./before
```

Make your application change.

Then:

```bash
shotsweep capture \
  --sitemap https://example.com/sitemap.xml \
  --out ./after
```

Compare the runs:

```bash
shotsweep diff \
  ./before/manifest.json \
  ./after/manifest.json \
  --out ./diff
```

For changed screenshots, ShotSweep produces:

```text
diff/
├── ...
├── old.png
├── new.png
├── diff.png
└── diff-report.json
```

The report contains the machine-readable result of the comparison.

---

# 🎭 Reducing False Positives

Pixel diffs fail for boring reasons: a clock, a rotating banner, a page that is
three pixels taller than last time. Four tools deal with that, from best to
bluntest:

```bash
# 1. Don't capture it: cover volatile elements at capture time
shotsweep capture --sitemap https://example.com/sitemap.xml \
  --mask ".ad-slot" --mask "[data-testid=clock]" --mask-color "#000"

# 2. Don't compare it: exclude pixel regions at diff time (repeatable)
shotsweep diff old/manifest.json new/manifest.json --ignore 0,0,1440,80

# 3. Tolerate small height drift: compare the shared top region
shotsweep diff old/manifest.json new/manifest.json --height-tolerance 40

# 4. Tune sensitivity: per-pixel colour sensitivity (default 0.1; lower = stricter)
shotsweep diff old/manifest.json new/manifest.json --pixel-threshold 0.05
```

`--height-tolerance` only applies when the width is identical. Within the
tolerance the shared top region is still compared pixel by pixel, so real
changes are still caught; a larger height change is still reported as
`size-changed`.

`--ignore` regions can also live in `shotsweep.config.json` as objects, and be
scoped to URLs containing some text:

```json
{ "diff": { "ignore": ["0,0,1440,80", { "x": 0, "y": 600, "width": 400, "height": 120, "url": "/pricing" }] } }
```

## What fails a diff

A run **fails** (exit code 1) when any page is `changed`, `size-changed`,
could not be compared, or **failed to capture in the new run**
(`capture-failed`). A failed capture is never treated as a page that passed or
as a page that quietly disappeared, even if an older screenshot of it exists
in a merged manifest (the newest attempt decides). Pages that exist in only
one run are reported but pass by default; use `--fail-on-removed` and/or
`--fail-on-added` to make them fail too.

---

# ✅ Approving Changes (Baselines)

When a diff shows changes you *want*, promote the new run to be the baseline:

```bash
# review first
shotsweep diff baseline/manifest.json screenshots/manifest.json --out diff

# approve everything in the new run
shotsweep approve screenshots/manifest.json --to baseline

# or approve only the pages the diff flagged (everything else keeps its baseline)
shotsweep approve screenshots/manifest.json --to baseline --from-report diff/diff-report.json

# preview without copying anything
shotsweep approve screenshots/manifest.json --to baseline --dry-run
```

`approve` copies the screenshots, merges them into `baseline/manifest.json`,
never promotes a page whose latest capture failed, and appends an audit entry
(time, source run, file list with SHA-256 hashes) to `baseline/approvals.json`.
Approving a whole run also adopts its `run-record.json`, so environment-drift
checks compare against the environment the baseline was actually made in.

---

# 🎯 Why pixel comparison?

ShotSweep intentionally uses direct pixel comparison.

It does not attempt to decide that two images are "close enough" using an ML model.

That makes the behavior predictable:

```text
same pixels
    ↓
unchanged

different pixels
    ↓
changed
```

A threshold can then be used to decide how much pixel difference is acceptable for a run.

This is particularly useful in CI, where you want a deterministic result rather than a model making a subjective visual decision.

---

# 🎚️ Thresholds

`--threshold` controls how much of the image may differ before ShotSweep reports a page as changed.

### Raw ratio

```bash
--threshold 0.001
```

This means:

```text
0.001 = 0.1%
```

### Percentage

```bash
--threshold "0.1%"
```

### Presets

```bash
--threshold strict
--threshold default
--threshold loose
```

Current presets:

| Preset    | Value   | Intended use                             |
| --------- | ------- | ---------------------------------------- |
| `strict`  | `0.01%` | Near pixel-perfect comparisons           |
| `default` | `0.1%`  | General visual regression                |
| `loose`   | `1%`    | More tolerance for rendering differences |

For example:

```bash
shotsweep diff \
  before/manifest.json \
  after/manifest.json \
  --threshold "0.5%"
```

If your CI environment introduces small rendering differences, a looser threshold may be appropriate.

If you are testing a highly controlled environment or a design system where tiny changes matter, a stricter threshold may be better.

---

# 🚦 CI Regression Policy

By default, ShotSweep treats visual changes as a CI failure.

| Result         | CI               |
| -------------- | ---------------- |
| `changed`      | ❌ Fail           |
| `size-changed` | ❌ Fail           |
| `unchanged`    | ✅ Pass           |
| `added`        | ✅ Pass, reported (❌ with `--fail-on-added`) |
| `removed`      | ✅ Pass, reported (❌ with `--fail-on-removed`) |
| `capture-failed` | ❌ Fail (the new run could not capture the page) |

This makes `shotsweep diff` usable as a pipeline gate.

For example:

```bash
shotsweep diff \
  ./before/manifest.json \
  ./after/manifest.json
```

If a real visual regression is detected, the process exits non-zero.

That means your CI system can treat the command like any other test:

```text
tests
  ↓
build
  ↓
visual capture
  ↓
visual diff
  ↓
PASS / FAIL
```

---

# 🤖 Machine-readable CI Output

Use:

```bash
--json
```

for machine-readable output.

You can also create a human-readable report:

```bash
shotsweep diff \
  ./before/manifest.json \
  ./after/manifest.json \
  --summary \
  --text ./diff/summary.txt
```

This makes it possible to keep both:

* structured CI output
* human-readable artifacts

---

# 🔐 Authentication

Visual regression is much more useful when it can test pages that are not public.

ShotSweep supports:

* form login
* saved browser sessions
* bearer tokens
* custom headers
* cookies

## Form login

```bash
shotsweep login \
  --login-url https://example.com/login \
  --email-selector "#email" \
  --password-selector "#password" \
  --submit-selector "button[type=submit]" \
  --email you@example.com \
  --password $APP_PASSWORD \
  --session-out auth.json
```

Then reuse the session:

```bash
shotsweep capture \
  --sitemap https://example.com/sitemap.xml \
  --session auth.json
```

Credentials can also be supplied through:

```text
SHOTSWEEP_EMAIL
SHOTSWEEP_PASSWORD
```

Prefer the environment variables: a `--password` flag is visible in the process
list and your shell history, and ShotSweep warns when you use it.

### Confirm the login actually worked

Pass an element that only exists once you're logged in. The session is saved
only if it appears, so a wrong password can't silently produce a session that
screenshots the login page for every URL:

```bash
shotsweep login ... --success-selector "[data-testid=user-menu]" --success-timeout 15000
```

Without `--success-selector`, ShotSweep still warns when the password field is
still visible on the same URL after submitting.

---

## Bearer authentication

```bash
shotsweep capture \
  --sitemap https://example.com/sitemap.xml \
  --bearer $API_TOKEN
```

---

## Custom headers

```bash
shotsweep capture \
  --url https://example.com \
  --header "X-Api-Key: $API_KEY"
```

Headers can be repeated when required.

---

## Cookies

```bash
shotsweep capture \
  --url https://example.com \
  --cookie "session=xyz; Domain=example.com"
```

> **Security:** do not commit real credentials, tokens, or session cookies to your repository.

---

# ⚙️ Configuration

ShotSweep can read a:

```text
shotsweep.config.json
```

or:

```text
.shotsweeprc.json
```

Example:

```json
{
  "sitemap": "https://example.com/sitemap.xml",
  "viewport": [
    "1440x900",
    "390x844"
  ],
  "mode": "full",
  "out": "./screenshots"
}
```

Then:

```bash
shotsweep capture
```

CLI flags override configuration-file values.

This makes ShotSweep suitable for committing a project's visual-testing configuration directly alongside the application.

---

# 🔁 Capture + Diff Configuration

Capture and diff can share one configuration file.

```json
{
  "sitemap": "https://example.com/sitemap.xml",

  "viewport": [
    "1440x900",
    "390x844"
  ],

  "mode": "full",
  "out": "./screenshots",

  "diff": {
    "out": "./diff",
    "threshold": "0.2%",
    "zip": true
  }
}
```

The top-level configuration is shared.

The `diff` object provides diff-specific overrides.

An explicit CLI argument always takes priority.

---

# ⏸️ Large Runs and CI

Large websites can contain hundreds or thousands of URLs.

ShotSweep includes controls for managing those runs:

```bash
--limit <n>
--offset <n>
--resume
--concurrency <n>
--timeout <ms>
--retries <n>
```

For example:

```bash
shotsweep capture \
  --sitemap https://example.com/sitemap.xml \
  --limit 100 \
  --offset 200
```

Or retry failed pages:

```bash
shotsweep capture \
  --sitemap https://example.com/sitemap.xml \
  --retries 2
```

You can also resume a capture:

```bash
shotsweep capture \
  --sitemap https://example.com/sitemap.xml \
  --resume
```

### Concurrency

ShotSweep can capture pages in parallel:

```bash
--concurrency 4
```

Because each capture uses a real browser page, increasing concurrency also increases CPU and memory usage.

ShotSweep warns when concurrency is likely to exceed the available CPU capacity rather than pretending that more workers always means faster execution.

---

# 📋 Every Run Produces a Manifest

Each capture run produces a:

```text
manifest.json
```

and every site folder carries its own copy of the data describing it, while the
root keeps the complete picture:

```text
screenshots/
  manifest.json            <- every entry (what diff, --resume and approve read)
  run-record.json          <- the run's full provenance
  example.com/
    manifest.json          <- only this site's entries, paths relative to this folder
    run-record.json        <- this site's slice of the provenance (same browser/OS fingerprint)
    home/full-1440x900.png
  localhost_3000/
    manifest.json
    run-record.json
    ...
```

A site folder is self-contained: copy or move it anywhere and its data goes with
it, and it can be used on its own:

```bash
shotsweep diff old/example.com/manifest.json new/example.com/manifest.json
shotsweep approve screenshots/example.com/manifest.json --to baseline   # lands under baseline/example.com/
```

Per-site files are rewritten from the merged root manifest on every run, so they
never drift from it. A site whose every page failed still gets its folder, with
the errors recorded. `--no-record` skips the `run-record.json` files but not the
manifests.

The manifest records information such as:

* URL
* viewport
* capture mode
* screenshot path
* file size
* timestamp
* run information

This manifest is what allows two independent runs to be compared later.

It also makes capture output useful as a CI artifact rather than just a directory full of images.

---

# 🧾 Provenance & Replay Metadata

Every capture run also writes:

```text
run-record.json
```

right alongside `manifest.json`. Where the manifest records *what was
captured*, the run-record captures *the conditions it was captured under* —
so a run from three months ago can be understood (and its verdict trusted)
long after the fact, not just replayed as a story with no way to check it.

A run-record contains:

* ShotSweep version
* Playwright version, browser engine, and browser (Chromium) version
* Node version, OS platform, release, and architecture
* the resolved configuration for the run, with any auth secrets
  (`--bearer`, `--cookie`, `--header`, `--session`) redacted — the record
  shows *that* auth was configured, never the credentials themselves
* the input manifest path
* SHA-256 hashes of every screenshot artifact produced by the run

```json
{
  "recordVersion": 1,
  "createdAt": "2026-09-22T08:00:00.000Z",
  "tool": { "name": "@nfsfu234/shotsweep", "version": "1.4.0" },
  "browser": {
    "engine": "playwright",
    "playwrightVersion": "1.48.0",
    "browserName": "chromium",
    "browserVersion": "129.0.6668.29"
  },
  "runtime": { "node": "v22.5.0", "platform": "linux", "release": "6.8.0", "arch": "x64" },
  "resolvedConfig": { "url": "https://example.com", "mode": "full", "bearer": "[REDACTED]" },
  "run": { "durationMs": 1830, "total": 1, "manifestPath": "/abs/path/manifest.json" },
  "artifacts": [
    { "url": "https://example.com", "mode": "full", "viewport": "1440x900", "file": "...", "sizeBytes": 88213, "sha256": "…" }
  ]
}
```

Skip writing it for a throwaway/local run with `--no-record`.

## Environment drift detection in `diff`

`shotsweep diff` automatically looks for a `run-record.json` next to each of
the two manifests you're comparing. If both are present, it compares tool
version, Playwright version, Chromium version, Node version, OS platform,
and architecture between the baseline and current run, and flags anything
that differs — directly in `diff-report.json` and as a warning in the CLI
output. This is what tells you a "changed" verdict might be a font-hinting
or renderer difference between two CI runners rather than an actual change
to the pages themselves.

`diff-report.json` also gets a `provenance` block (which manifests/records
were compared, and any drift found), a `diffConfiguration` block (the
threshold used), and a `decision` block (`pass`/`fail`, regression count,
whether drift was detected) — plus a SHA-256 hash of each `old.png`/
`new.png`/`diff.png` written for a changed page, so the images referenced
in the report can be verified later, not just trusted.

None of this is required to use `diff` — a manifest with no matching
`run-record.json` (e.g. from before this feature existed, or from a
`--no-record` run) diffs exactly as before, just without the drift check.

---

# 📦 ZIP Output

Bundle a capture or diff:

```bash
shotsweep capture \
  --sitemap https://example.com/sitemap.xml \
  --zip
```

Or:

```bash
shotsweep diff \
  before/manifest.json \
  after/manifest.json \
  --zip
```

Useful for handing results to:

* designers
* QA
* developers
* clients
* CI artifacts

---

# 🤖 AI-ready Summaries

ShotSweep can produce an AI-ready summary of a capture run:

```bash
shotsweep capture \
  --sitemap https://example.com/sitemap.xml \
  --describe
```

The goal is not to make AI part of the actual regression decision.

The visual comparison remains deterministic.

Instead, `--describe` makes the resulting run easier to hand to a model or human reviewer for higher-level analysis.

---

# 🧪 A Practical CI Workflow

A simple visual regression pipeline can look like this:

```text
Pull Request
     │
     ▼
Build application
     │
     ▼
Start preview / test server
     │
     ▼
ShotSweep capture
     │
     ▼
Compare against baseline
     │
     ├── no visual changes → ✅
     │
     └── visual changes    → ❌
                              │
                              ▼
                         CI artifacts
                         old / new / diff
```

The important part is that ShotSweep does not need to replace your existing test stack.

You can keep using:

* unit tests
* integration tests
* API tests
* end-to-end tests
* accessibility tests

and add visual regression alongside them.

---

# 🧰 Example CI Command

A pipeline can run:

```bash
npm run build

shotsweep capture \
  --sitemap http://localhost:3000/sitemap.xml \
  --out ./visual/current \
  --viewport 1440x900 \
  --viewport 390x844

shotsweep diff \
  ./visual/baseline/manifest.json \
  ./visual/current/manifest.json \
  --out ./visual/diff \
  --json
```

The important property is the exit code.

If ShotSweep detects a visual regression:

```text
exit code != 0
```

Your CI system can therefore fail the job automatically.

---

# 🧱 What ShotSweep is not

ShotSweep is intentionally not trying to be everything.

It is not:

* a hosted visual testing dashboard
* a replacement for Playwright
* a replacement for end-to-end testing
* an AI judge deciding whether a page "looks good"
* a browser automation framework
* a test runner for application logic

ShotSweep focuses on one job:

> **Make visual state reproducible and comparable from the command line.**

---

# 🆚 Why not just use Playwright?

ShotSweep uses Playwright.

That is intentional.

Playwright is excellent at browser automation.

But a visual regression workflow still needs decisions around:

* how URLs are discovered
* how sitemap indexes are handled
* how local and production origins are mapped
* how screenshots are organized
* how runs are manifested
* how multiple viewports are represented
* how authenticated sessions are reused
* how two runs are matched
* how diffs are reported
* how CI knows whether to fail

ShotSweep packages those decisions into a focused CLI.

Instead of building the same visual-capture plumbing for every project, you can run:

```bash
shotsweep capture
```

and:

```bash
shotsweep diff
```

---

# 🪶 Design Philosophy

ShotSweep follows a few simple principles.

### 1. CLI first

It should work naturally in:

```text
terminal
CI
scripts
npm
shell
Docker
```

### 2. Deterministic where possible

Visual comparison should be understandable.

If something changed, the output should show you where and how.

### 3. Keep the dependency footprint reasonable

ShotSweep uses Playwright for browser automation but keeps its own comparison layer dependency-light.

### 4. Don't hide the artifacts

Screenshots, manifests, and reports should belong to the developer.

They should be easy to inspect, archive, move, or attach to a CI run.

### 5. Don't require a hosted service

ShotSweep can be used entirely locally.

No account is required to run a capture.

No external dashboard is required to inspect a diff.

---

# 📚 Documentation

Full documentation:

**[https://shotsweep.nforshifu234dev.com](https://shotsweep.nforshifu234dev.com)**

Useful starting points:

* [Quick Start](https://shotsweep.nforshifu234dev.com/docs/quick-start)
* [CLI reference](https://shotsweep.nforshifu234dev.com/docs/cli-reference)
* [Capture](https://shotsweep.nforshifu234dev.com/docs/core-concepts/capture) and
  [scroll capture](https://shotsweep.nforshifu234dev.com/docs/core-concepts/scroll-capture)
* [Authentication](https://shotsweep.nforshifu234dev.com/docs/authentication/login-sessions)
* [Baselines](https://shotsweep.nforshifu234dev.com/docs/visual-comparison/baselines) and
  [diffing two runs](https://shotsweep.nforshifu234dev.com/docs/visual-comparison/diff)
* [CI/CD](https://shotsweep.nforshifu234dev.com/docs/automation/ci-cd)
* [Recipes](https://shotsweep.nforshifu234dev.com/docs/recipes) and
  [troubleshooting](https://shotsweep.nforshifu234dev.com/docs/troubleshooting)

Want to see it work first? The website has a **live demo** that takes a real browser screenshot.

### Related repositories

| Repo | What it is |
| --- | --- |
| [`shotsweep`](https://github.com/nforshifu234dev/shotsweep) | This repo: the CLI (`@nfsfu234/shotsweep` on [npm](https://www.npmjs.com/package/@nfsfu234/shotsweep)) |
| [`shotsweep-docs`](https://github.com/nforshifu234dev/shotsweep-docs) | The website and documentation |
| [`shotsweep-capture`](https://github.com/nforshifu234dev/shotsweep-capture) | The browser worker behind the website's live demo |

---

# 🤝 Contributing

ShotSweep is open source and contributions are welcome.

You can contribute through:

* bug reports
* feature requests
* documentation
* tests
* performance improvements
* CI integrations
* new input sources
* visual regression improvements
* browser/capture improvements

Before opening a pull request, see: [CONTRIBUTING.md](CONTRIBUTING.md). Pull request titles follow
[Conventional Commits](https://www.conventionalcommits.org) (`feat:`, `fix:`, `docs:` ...) because
releases are automated.

Issues and discussions are also welcome.

---

# 📄 License

MIT License.

Free for personal and commercial use.

Copyright © NFORSHIFU LOGICFORGE LTD

---

# 🌐 The NFSFU234 Ecosystem

ShotSweep is part of the NFSFU234 ecosystem — a collection of developer tools and products built around a simple philosophy:

> **Solve a real problem. Keep it light. Make it useful on its own.**

### `@nfsfu234/formvalidation`

HTML-first form validation built around the attributes already present in your forms.

[https://formvalidation.nforshifu234dev.com](https://formvalidation.nforshifu234dev.com)

### `@nfsfu234/tour-guide`

React onboarding tours and product walkthroughs.

[https://tourguide.nforshifu234dev.com](https://tourguide.nforshifu234dev.com)

### `@nfsfu234/shotsweep`

CLI-based website capture and visual regression testing.

[https://shotsweep.nforshifu234dev.com](https://shotsweep.nforshifu234dev.com) ·
[npm](https://www.npmjs.com/package/@nfsfu234/shotsweep)

### WishIT

An emotional technology platform for creating, sharing, and preserving meaningful moments.

[https://wish-it.app](https://wish-it.app)

---

# 🇳🇬 Built from Nigeria

ShotSweep is built by:

**IAMNOTSHIFU**

through:

**NFORSHIFU234 Dev**

and published under:

**NFORSHIFU LOGICFORGE LTD**

🇳🇬

---

# 🎯 Final Word

A successful build does not guarantee a successful interface.

A test suite can tell you that your application works.

ShotSweep helps answer a different question:

> **Does it still look the way we expect?**

Capture it.

Change it.

Compare it.

Let CI catch the difference.

**Capture everything. Miss nothing.** 📸

— Built by NFORSHIFU234 Dev 🇳🇬
