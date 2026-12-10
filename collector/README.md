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

## Morning report (gallery + 👍/👎 ratings) into `reports/<date>/`
```
node report.js --browser chromium [--date YYYY-MM-DD]
```
Publish the folder as a private claude.ai artifact and declare the `db` capability; ratings land in the `ratings` collection (`<date>__<site>` docs).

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

## Morning report (screenshots + HTML)
```
node report-shots.js [--only host,host] [--out out/report]
node report.js [--date YYYY-MM-DD] [--out out/report]
```
`report-shots.js` reads `report-sites.json` (owner-editable: `noDark` = sites without their own dark theme, `ownDark` = hold-out sites with one; each entry `{url, label}`) and, in Firefox at 1280x800 (viewport shots), writes per site into `out/report/<host>/`: `light.png`, `baseline.png` (rule-based theme injected), `darkreader.png`, `dp.png` (real extension, second visit), and for `ownDark` also `real-dark.png`, plus `meta.json` (`applied`, `failed: {file: reason}`). Page loads are spaced >= 1.1 s per host and robots.txt is respected. `report.js` builds `reports/<date>/index.html` + `img/` (frames that failed show a "screenshot failed" placeholder; ratings are saved per site to the artifact database).
