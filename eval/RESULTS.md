# Offline evaluation (5.1a)

| method | site-mean ΔE | mean ΔE | median | bg | bg by area | text | link | border | WCAG pass |
|---|---|---|---|---|---|---|---|---|---|
| invertL | 27.44 | 26.36 | 19.31 | 28.09 | 19.68 | 25.65 | 27.23 | 23.96 | 70.1% |
| baseline | 13.24 | 11.58 | 6.77 | 18.87 | 7.86 | 10.05 | 7.69 | 38.10 | 100.0% |
| model | 10.25 | 8.91 | 6.33 | 13.27 | 7.13 | 8.03 | 7.58 | 17.03 | 100.0% |
| light (no theme) | - | - | - | - | - | - | - | - | 90.9% |

Measured on 26 hold-out sites, 11249 rows (9402 text/link rows for WCAG), 2026-12-10, model hgb_leaf31 16052c4321.
bg by area = background ΔE weighted by on-screen area (capped at one viewport), averaged over sites: the surfaces you actually look at.
ΔE = CIEDE2000 between the method's dark color and the site's real dark color (lower = closer to the designers' theme).
WCAG pass = text/link contrast against the method's own painted bg >= 4.5 (3.0 for large text).

## Human ratings (owner, report 👍/👎)

| report date | 👍 | 👎 | unrated | sites rated 👎 |
|---|---|---|---|---|
| 2026-12-09 | 3 | 2 | 3 | en.wikipedia.org, school.moodledemo.net |
| 2026-12-10 | 6 | 5 | 1 | docs.djangoproject.com/en/6.1/intro/tutorial01, gwern.net, scikit-learn.org/stable/getting_started.html, vuejs.org/guide/introduction.html, www.joshwcomeau.com/css/interactive-guide-to-flexbox |

Comments are turned into tasks in docs/TASKS.md; the JSON files keep them with the task ids.

## Same sites, fresh renders, with Dark Reader (5.1b)

| method | site-mean ΔE | mean ΔE | median | bg | bg by area | text | link | border | WCAG pass |
|---|---|---|---|---|---|---|---|---|---|
| invertL | 27.56 | 26.51 | 19.27 | 29.88 | 20.11 | 25.76 | 26.84 | 24.60 | 71.8% |
| baseline | 13.09 | 11.40 | 6.77 | 19.62 | 7.82 | 10.04 | 7.80 | 33.36 | 100.0% |
| model | 10.48 | 9.07 | 6.73 | 13.16 | 7.10 | 8.49 | 7.47 | 16.97 | 100.0% |
| darkreader | 11.39 | 10.19 | 7.52 | 13.24 | 7.19 | 9.82 | 8.21 | 21.36 | 97.2% |
| light (no theme) | - | - | - | - | - | - | - | - | 91.2% |

Measured on 26 hold-out sites, 10186 rows (8602 text/link rows for WCAG), 2026-12-10, model hgb_leaf31 16052c4321.
bg by area = background ΔE weighted by on-screen area (capped at one viewport), averaged over sites: the surfaces you actually look at.
ΔE = CIEDE2000 between the method's dark color and the site's real dark color (lower = closer to the designers' theme).
WCAG pass = text/link contrast against the method's own painted bg >= 4.5 (3.0 for large text).
