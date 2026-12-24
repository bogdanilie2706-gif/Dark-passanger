# Offline evaluation (5.1a)

| method | site-mean ΔE | mean ΔE | median | bg | bg by area | text | link | border | WCAG pass |
|---|---|---|---|---|---|---|---|---|---|
| invertL | 27.44 | 26.36 | 19.31 | 28.09 | 19.68 | 25.65 | 27.23 | 23.96 | 70.1% |
| baseline | 13.24 | 11.58 | 6.77 | 18.87 | 7.86 | 10.05 | 7.69 | 38.10 | 100.0% |
| model | 10.42 | 8.94 | 6.06 | 14.25 | 6.66 | 8.19 | 7.03 | 16.69 | 100.0% |
| light (no theme) | - | - | - | - | - | - | - | - | 90.9% |

Measured on 26 hold-out sites, 11249 rows (9402 text/link rows for WCAG), 2026-12-24, model hgb_leaf31 16052c4321.
bg by area = background ΔE weighted by on-screen area (capped at one viewport), averaged over sites: the surfaces you actually look at.
ΔE = CIEDE2000 between the method's dark color and the site's real dark color (lower = closer to the designers' theme).
WCAG pass = text/link contrast against the method's own painted bg >= 4.5 (3.0 for large text).

## Human ratings (owner, report 👍/👎)

| report date | 👍 | 👎 | unrated | sites rated 👎 |
|---|---|---|---|---|
| 2026-12-09 | 3 | 2 | 3 | en.wikipedia.org, school.moodledemo.net |
| 2026-12-10 | 6 | 5 | 1 | docs.djangoproject.com/en/6.1/intro/tutorial01, gwern.net, scikit-learn.org/stable/getting_started.html, vuejs.org/guide/introduction.html, www.joshwcomeau.com/css/interactive-guide-to-flexbox |
| 2026-12-11 | 13 | 1 | 1 | www.python.org |
| 2026-12-11b | 10 | 0 | 3 | - |
| 2026-12-11c | 24 | 0 | 0 | - |
| 2026-12-11e | 14 | 3 | 0 | pdf-own02, pdf-slides-p4, tailwindcss.com |
| 2026-12-13 | 27 | 4 | 0 | pdf-ch-report-p16, pdf-emotions-deck-p8, www.ikea.com_gb-en, www.instructables.com |
| 2026-12-15c | 18 | 3 | 2 | pdf-ch-report-p16, pdf-emotions-deck-p8, stripe.com |
| 2026-12-16b | 13 | 4 | 6 | pdf-ch-report-p16, pdf-emotions-deck-p8, www.ikea.com_gb-en, www.lonelyplanet.com |
| 2026-12-18 | 17 | 0 | 0 | - |
| 2026-12-22 | 13 | 2 | 0 | pdf-emotions-deck-p8, www.ikea.com_gb-en |

Comments are turned into tasks in docs/TASKS.md; the JSON files keep them with the task ids.
