# Offline evaluation (5.1a)

| method | site-mean ΔE | mean ΔE | median | bg | bg by area | text | link | border | WCAG pass |
|---|---|---|---|---|---|---|---|---|---|
| invertL | 27.48 | 26.75 | 19.31 | 29.00 | 19.81 | 25.90 | 27.79 | 23.92 | 69.9% |
| baseline | 13.32 | 11.58 | 6.77 | 18.95 | 8.12 | 10.05 | 7.63 | 38.04 | 100.0% |
| model | 10.32 | 8.51 | 5.91 | 11.16 | 9.42 | 7.72 | 7.73 | 16.56 | 100.0% |
| light (no theme) | - | - | - | - | - | - | - | - | 91.1% |

Measured on 26 hold-out sites, 10836 rows (9081 text/link rows for WCAG), 2026-12-09, model hgb_d6 a1fa1f7e78.
bg by area = background ΔE weighted by on-screen area (capped at one viewport), averaged over sites: the surfaces you actually look at.
ΔE = CIEDE2000 between the method's dark color and the site's real dark color (lower = closer to the designers' theme).
WCAG pass = text/link contrast against the method's own painted bg >= 4.5 (3.0 for large text).

## Same sites, fresh renders, with Dark Reader (5.1b)

| method | site-mean ΔE | mean ΔE | median | bg | bg by area | text | link | border | WCAG pass |
|---|---|---|---|---|---|---|---|---|---|
| invertL | 27.56 | 26.51 | 19.27 | 29.88 | 20.11 | 25.76 | 26.84 | 24.60 | 71.8% |
| baseline | 13.09 | 11.40 | 6.77 | 19.62 | 7.82 | 10.04 | 7.80 | 33.36 | 100.0% |
| model | 10.28 | 8.58 | 5.91 | 11.33 | 9.22 | 7.83 | 7.96 | 15.74 | 100.0% |
| darkreader | 11.39 | 10.19 | 7.52 | 13.24 | 7.19 | 9.82 | 8.21 | 21.36 | 97.2% |
| light (no theme) | - | - | - | - | - | - | - | - | 91.2% |

Measured on 26 hold-out sites, 10186 rows (8602 text/link rows for WCAG), 2026-12-09, model hgb_d6 a1fa1f7e78.
bg by area = background ΔE weighted by on-screen area (capped at one viewport), averaged over sites: the surfaces you actually look at.
ΔE = CIEDE2000 between the method's dark color and the site's real dark color (lower = closer to the designers' theme).
WCAG pass = text/link contrast against the method's own painted bg >= 4.5 (3.0 for large text).
