# Sites without a dark theme (5.0)

Measured 2026-12-10 in Firefox with the extension (dark OS scheme, second visit = cached theme), 32 of 32 sites loaded. No designer theme exists here, so these are quality checks, not ΔE.

- **WCAG**: share of visible text elements (first 3 screens) whose color passes 4.5:1 (3:1 large text) against the background actually painted behind them. "light page" = the same page untouched.
- **left light**: share of the first screen (grid of points, images excluded) whose background is still light (luminance > 0.4): parts the theme missed.
- **photos inverted**: images larger than 150 px that got an invert filter (should be 0). Owner 👍/👎 per site: in the report.

| | sites | WCAG pass (mean) | left light (mean) | sites with > 5% left light | photos inverted |
|---|---|---|---|---|---|
| Dark Passenger | 32 | 97.5% | 1.4% | 2 | 0 |
| light page (no theme) | 30 | 91.6% | 89.0% | - | - |

| site | category | theme | WCAG | WCAG light page | left light | images | inverted (photos) |
|---|---|---|---|---|---|---|---|
| school.moodledemo.net | report | model | 100.0% | 100.0% | 0.0% | 3 | 0 (0) |
| news.ycombinator.com | report | model | 100.0% | 17.0% | 0.0% | 0 | 0 (0) |
| en.wikipedia.org | report | model | 100.0% | 100.0% | 0.0% | 2 | 0 (0) |
| paulgraham.com | report | model | 100.0% | 100.0% | 0.0% | 2 | 0 (0) |
| gnu.org | report | model | 100.0% | 100.0% | 0.0% | 3 | 0 (0) |
| lwn.net | report | none | 100.0% | 100.0% | 0.0% | 2 | 0 (0) |
| go.dev | docs | model | 100.0% | 84.9% | 0.0% | 1 | 0 (0) |
| wiki.debian.org | wiki | model | 100.0% | 99.0% | 0.0% | 17 | 0 (0) |
| kernel.org | oss | model | 57.0% | 95.9% | 1.3% | 7 | 1 (0) |
| stackoverflow.com | community | model | 100.0% | - | 0.0% | 5 | 0 (0) |
| joelonsoftware.com | blog | model | 100.0% | 40.7% | 0.0% | 1 | 0 (0) |
| wired.com | news | model | 100.0% | 100.0% | 0.0% | 16 | 0 (0) |
| cdc.gov | gov-edu | model | 100.0% | 56.4% | 0.0% | 6 | 0 (0) |
| figma.com | design | model | 89.5% | 100.0% | 1.4% | 52 | 52 (0) |
| about.gitlab.com | product | none | 75.0% | 75.0% | 14.5% | 19 | 18 (0) |
| nuxt.com | docs | model | 100.0% | 100.0% | 0.0% | 0 | 0 (0) |
| wiki.gentoo.org | wiki | model | 100.0% | 100.0% | 0.0% | 1 | 0 (0) |
| debian.org | oss | model | 100.0% | 100.0% | 0.0% | 1 | 0 (0) |
| superuser.com | community | model | 100.0% | - | 23.6% | 3 | 2 (0) |
| blog.codinghorror.com | blog | model | 100.0% | 100.0% | 0.0% | 5 | 1 (0) |
| theguardian.com | news | model | 100.0% | 100.0% | - | 13 | 0 (0) |
| noaa.gov | gov-edu | model | 100.0% | 92.4% | 0.0% | 6 | 0 (0) |
| tailwindcss.com | design | model | 100.0% | 100.0% | 0.0% | 1 | 0 (0) |
| slack.com | product | model | 100.0% | 100.0% | 0.0% | 14 | 4 (0) |
| flask.palletsprojects.com | docs | model | 100.0% | 95.5% | 0.0% | 3 | 0 (0) |
| mediawiki.org | wiki | model | 100.0% | 100.0% | 0.0% | 4 | 0 (0) |
| ubuntu.com | oss | model | 100.0% | 100.0% | 0.0% | 1 | 0 (0) |
| dev.to | community | model | 100.0% | 100.0% | 0.0% | 2 | 0 (0) |
| danluu.com | blog | none | 100.0% | 100.0% | 0.0% | 0 | 0 (0) |
| bbc.com | news | model | 100.0% | 100.0% | - | 14 | 0 (0) |
| designsystem.digital.gov | gov-edu | model | 100.0% | 93.8% | 0.0% | 11 | 0 (0) |
| netlify.com | design | model | 100.0% | 98.4% | 0.0% | 23 | 4 (0) |

Commands: `cd collector && node light-only-eval.js` (and `--no-ext --out ../eval/data/light-only-reference.json`), then `node eval/light-only-table.js`. Site list: `eval/light-only-sites.json` (`node eval/pick-light-only.js`).
