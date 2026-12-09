# Offline evaluation (5.1a)

| method | site-mean ΔE | mean ΔE | median | bg | text | link | border | WCAG pass |
|---|---|---|---|---|---|---|---|---|
| invertL | 27.48 | 26.75 | 19.31 | 29.00 | 25.90 | 27.79 | 23.92 | 69.9% |
| baseline | 13.32 | 11.58 | 6.77 | 18.95 | 10.05 | 7.63 | 38.04 | 100.0% |
| model | 11.82 | 9.22 | 5.47 | 12.48 | 8.68 | 7.91 | 16.15 | 99.9% |
| light (no theme) | - | - | - | - | - | - | - | 91.1% |

Measured on 26 hold-out sites, 10836 rows (9081 text/link rows for WCAG), 2026-12-09, model hgb_d6 ef53a04235.
ΔE = CIEDE2000 between the method's dark color and the site's real dark color (lower = closer to the designers' theme).
WCAG pass = text/link contrast against the method's own painted bg >= 4.5 (3.0 for large text).
