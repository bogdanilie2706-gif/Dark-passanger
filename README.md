# Dark Passenger 🌑

A Firefox extension that gives websites a dark theme **learned from real, designer-made dark themes**, instead of blindly inverting colors.

| Light | Dark Passenger |
|---|---|
| ![Wikipedia, light](docs/img/wikipedia-light.png) | ![Wikipedia, Dark Passenger](docs/img/wikipedia-dark-passenger.png) |
| ![paulgraham.com, light](docs/img/paulgraham-light.png) | ![paulgraham.com, Dark Passenger](docs/img/paulgraham-dark-passenger.png) |

## How it works

1. **Skip sites that already have a dark theme.** If a page supports `prefers-color-scheme: dark` or already looks dark, the extension leaves it alone.
2. **Learn from those sites.** A collector renders ~150 sites that ship their own dark theme in light and dark mode, matches elements across the two renders and records *(light color + context → the designer's dark color)*: ~93k pairs.
3. **Small model.** A gradient-boosted tree model (scikit-learn `HistGradientBoostingRegressor`, 1,200 small trees) predicts the dark color in OKLab from 36 features: the color itself, its role (background / text / link / border), the element type, the background behind it, its size, and a summary of the site's palette. It is exported to plain JSON and runs inside the extension (no network, no data collection).
4. **One mapping per site.** On a site's first visit the extension reads the page's colors once, the model predicts a dark version of each color (big surfaces weigh more than small widgets), brand colors keep their hue, and text is lightened until it passes WCAG contrast. The mapping is cached per site, so later visits are themed while the page loads.
5. **Rules for the rest.** Images and photos are left alone; small dark icons on transparent backgrounds are inverted; colors the mapping has never seen (content added later) fall back to a rule-based theme.
6. **Dark PDFs** (v0.2.0, switch "Dark PDFs" in the popup). PDFs opened from a web page show in a dark viewer (bundled PDF.js): page lightness inverted with hue kept, photos untouched, text selectable, Ctrl+F search, Save/Print give the original file. Limits: local `file://` PDFs stay in Firefox's viewer (extensions can't see or read them); password-protected PDFs are handed to Firefox's viewer, which asks for the password (the extension never handles passwords); pages render one at a time, so a 100-page PDF shows its first page in about a second.

## Results

Hold-out evaluation on 26 sites the model never saw in training (`eval/RESULTS.md`). ΔE is the CIEDE2000 color distance to the site's **real** dark theme (lower = closer to what the designers chose); WCAG pass is the share of text that meets the contrast minimum.

| method | site-mean ΔE | text ΔE | border ΔE | WCAG pass |
|---|---|---|---|---|
| Lightness inversion | 27.6 | 25.8 | 24.6 | 71.8% |
| Rule-based baseline | 13.1 | 10.0 | 33.4 | 100% |
| Dark Reader (default) | 11.4 | 9.8 | 21.4 | 97.2% |
| **Dark Passenger** | **10.5** | **8.5** | **17.0** | **100%** |

Long paragraph text is deliberately a bit brighter than most designers make it (contrast 7:1 instead of 4.5:1), which costs a little ΔE. On the largest surfaces (page backgrounds weighted by area) Dark Passenger is now closer than Dark Reader (ΔE 7.1 vs 7.2) since backgrounds that are already dark keep their color, as designers do. Accent bars are deliberately a bit darker than designers make them (owner preference), which costs a little ΔE (site-mean 10.2 → 10.5).

**On sites without a dark theme** (the real target; no designer theme to compare with, 32 sites, dark OS setting): 99.8% of visible text passes WCAG against the background actually painted behind it (91.6% on the untouched light pages), 0.0% of the first screen is left light on average, and no photo is inverted (4 of the 32 turn out to be dark already in dark OS mode and are left alone). Per-site table: [`eval/RESULTS-light-only.md`](eval/RESULTS-light-only.md).

## Try it (development)

```
cd extension
npm install
npx web-ext run --source-dir .
```
or load `extension/manifest.json` from `about:debugging` → *This Firefox* → *Load Temporary Add-on*. Requires Firefox 142+.

## Reproduce

| Step | Command |
|---|---|
| Find sites with a native dark theme | `cd collector && node sites-check.js` |
| Collect light → dark color pairs | `node pairs.js` |
| Split by site, train, export | `cd model && .venv/Scripts/python.exe split.py && .venv/Scripts/python.exe train.py && .venv/Scripts/python.exe export.py` |
| Evaluate | `node eval/predict.js && model/.venv/Scripts/python.exe eval/metrics.py` |
| Dark Reader comparison | `cd collector && node darkreader-pairs.js`, then `node eval/predict.js --pairs eval/data/darkreader-pairs.jsonl --out eval/data/predictions-dr.jsonl` and `eval/metrics.py --in … --append` |
| Review report (sites, PDFs, speed, extension zip) in one command | `cd collector && node make-report.mjs` |
| Test zip with the day in its version (made by the report too) | `cd collector && node dated-zip.mjs` |
| Colors of a button or link at rest and while hovered | `cd collector && node hover-check.mjs <url> --text "<label>"` |
| Do slides and cards still move smoothly with the extension on? | `cd collector && node motion-check.mjs <url> --find "<text in the section>" [--hover "<selector>"] [--click "<selector>"]` |
| Do pictures blended with the light page (multiply) turn dark while loading? | `cd collector && node blend-frames.mjs <url> [--scroll]` |
| Are menus, dialogs and tabs dark in the first frame they open in? | `cd collector && node open-check.mjs` |
| When do pictures show, and how long are the frames, extension off and on | `cd collector && node image-times.mjs <url>... [--runs 3]` |
| How long do our own functions take while a page opens and scrolls | `cd collector && node func-times.mjs <url>... [--slow] [--names all] [--top N]` |
| When does a visitor see the final theme, two versions in turns (first and later visit) | `cd collector && node theme-times.mjs <url>... --ref <revision or folder> [--rounds 3]` (alone, on AC) |
| How much of our time is pure calculation that another thread could do | `cd collector && node thread-share.mjs <url>...` |
| "Force dark theme" on sites with their own dark theme | `cd collector && node force-check.mjs <url>...` (same look from a light and a dark browser preference) |
| End-to-end check in Firefox | `cd collector && node ext-check.js <url>` |
| Text contrast on the themed page (4.19) | `cd collector && node text-contrast.js <url> [--full]` |
| Quality sweep of many sites at once (skip list, robots.txt, contrast, contact sheets) | `cd collector && node sweep.mjs <url>...` or `--file list.txt` (`--again` repeats swept sites, never bot-check ones) |
| Computed colors of elements (debug) | `cd collector && node style-peek.js <url> "<selector>"` |
| PDF viewer check (Phase 7) | `cd extension && node scripts/vendor-pdfjs.mjs`, then `cd collector && node make-test-pdfs.mjs && node pdf-check.js` |
| Baseline check (approved pages and PDFs, saved offline) | `cd collector && node baseline.js check` (exit 1 on a regression); `add <url>`, `add-pdf <file> --id <name>`, `approve [ids]`; limits in `eval/baseline/config.json` |
| Where our loading time goes on a saved page, two versions in turns | `cd collector && node phase-compare.mjs <baseline id> --ref <extension folder>` |
| Cost on animated pages: fps, CPU, our script time (4.80) | `cd collector && node perf-check.js <url> [--slow] [--headful]` |
| Is a wrong "has its own dark theme" verdict avoided, and forgotten when it happened (4.160) | `cd collector && node native-check.mjs` (`--dark <url>`: a dark site must stay untouched) |
| Re-theme stability check (4.12) | `cd collector && node retheme-check.js` |
| Big background surfaces, light → mapped dark | `cd collector && node bg-probe.js <url>` |
| Sites without a dark theme (5.0) | `cd collector && node light-only-eval.js` (+ `--no-ext --out ../eval/data/light-only-reference.json`), then `node eval/light-only-table.js` → `eval/RESULTS-light-only.md` |

Tests: `cd extension && npm test`, `cd collector && npm test`, `cd model && .venv/Scripts/python.exe -m pytest`.

## Project layout

`extension/` the Firefox add-on · `collector/` Playwright/puppeteer tools (site checks, color pairs, screenshots, reports) · `model/` features, training, export · `eval/` metrics · `docs/` roadmap, decisions, run log.

🚧 Work in progress.
