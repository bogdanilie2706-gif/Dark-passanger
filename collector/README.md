# collector
Node + Playwright: renders sites light/dark and collects color pairs.

## Setup
```
cd collector
npm install
npx playwright install chromium
```
Firefox renders use the **installed Firefox** (puppeteer-core over WebDriver BiDi), found in the standard install folder or via `FIREFOX_PATH`. Playwright's own Firefox build does not start on this machine (see `docs/DECISIONS.md`).

## Render a site (light + dark screenshots and meta.json into `out/<host>/`)
```
node render.js https://developer.mozilla.org/en-US/ [--browser firefox|chromium|both] [--out dir] [--width 1280] [--height 800] [--full]
```

Tests: `npm test`

## Check native-dark detection (Chromium, dark scheme)
```
node detect-check.js [urls-or-html-files...]
```

## End-to-end extension check (system Firefox, light scheme; screenshots at 100/500/2000 ms per visit)
```
node ext-check.js <url>... [--shots 3] [--scheme light|dark] [--force]
```

## Verify native-dark sites (system Firefox, light vs dark render) into `sites.json`
```
node sites-check.js [--limit N] [--concurrency 2] [--in sites-candidates.txt] [--out sites.json] [--recheck]
```
Resumes from the existing `sites.json`; `verified: true` = light luminance >= 0.6 and dark <= 0.25.

## Collect light -> dark color pairs per element (verified sites from `sites.json`) into `data/pairs.jsonl`
```
node pairs.js [--limit N] [--concurrency 2] [--browser chromium|firefox] [--out data/pairs.jsonl] [--sites sites.json]
node pairs-stats.js [--in data/pairs.jsonl] [--out data/pairs-stats.json]
```
One JSONL row per (site, element, property bg|text|border|link) with light/dark rgba and context features; one `{"meta":true,...}` line per finished site (match counts; also the resume marker, by URL). Only colors, numbers and tag names are stored. `data/*.jsonl` is git-ignored, `data/pairs-stats.json` may be committed. Max 3000 elements per render; page loads are spaced >= 1 s per host and robots.txt is respected.

## Comparison screenshots
```
node report-shots.js [--only host,host] [--out out/report]
```
`report-shots.js` reads `report-sites.json` (owner-editable: `noDark` = sites without their own dark theme, `ownDark` = hold-out sites with one; each entry `{url, label}`) and, in Firefox at 1280x800 (viewport shots), writes per site into `out/report/<host>/`: `light.png`, `baseline.png` (rule-based theme injected), `darkreader.png`, `dp.png` (real extension, second visit), and for `ownDark` also `real-dark.png`, plus `meta.json` (`applied`, `failed: {file: reason}`). Page loads are spaced >= 1.1 s per host and robots.txt is respected.

## Baseline (regression) set

```
node baseline.js add https://example.org/ [--id name]   # offline copy (DOM without scripts + assets)
node baseline.js add-pdf file.pdf --id name [--page N]
node baseline.js approve [id,id] [--ext dir]            # record the current look as the approved one
node baseline.js check [id,id] [--ext dir]              # compare with it; exit 1 on a regression
```

`eval/baseline/config.json` lists the items and the limits: texts may move by CIEDE2000 5, large surfaces and pixels by 3 (the formula understates differences between dark shades), no text may fall below 4.5:1, at most 1% of the pixels may change visibly. An item that differs is themed a second time in a fresh browser; only a difference that repeats is a regression. The saved copies (`eval/baseline/items/`) are third-party pages and stay local. `snapshot.js` makes the copies; `fetch-review-pdfs.mjs` downloads the public PDFs of `review-pdfs.json` for the report; `sheet.js` joins PNGs into one contact sheet.
