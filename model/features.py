"""Feature extraction: pairs rows -> (X, Y, groups).

One row = one (element, property) pair: the light color plus context, and the
dark color the site's designers chose. Features are plain numbers in a fixed
order (FEATURES) so the trained model can be re-implemented in the extension
(task 3.3): every feature here must be computable from a live page.

Colors are in OKLab (same math as extension/lib/color.js). Target = dark color
in OKLab (L, a, b); alpha is a feature, not a target.
"""
import json
import math
from collections import defaultdict
from pathlib import Path

import numpy as np

PROPS = ["bg", "text", "link", "border"]
# Tag buckets (common tags get their own one-hot; the rest share 'other').
TAG_BUCKETS = {
    "text": {"span", "p", "li", "td", "th", "em", "strong", "b", "i", "small", "label", "figcaption", "dt", "dd", "blockquote", "cite", "abbr", "time"},
    "code": {"code", "pre", "kbd", "samp", "var", "tt"},
    "a": {"a"},
    "heading": {"h1", "h2", "h3", "h4", "h5", "h6", "summary", "caption", "legend"},
    "control": {"button", "input", "select", "textarea", "option"},
    "container": {"div", "section", "article", "main", "aside", "nav", "header", "footer", "body", "html", "ul", "ol", "dl", "table", "tbody", "thead", "tr", "form", "details", "figure"},
}
TAGS = list(TAG_BUCKETS) + ["other"]


def _lin(c):
    s = c / 255.0
    return s / 12.92 if s <= 0.04045 else ((s + 0.055) / 1.055) ** 2.4


def rgb_to_oklab(rgb):
    r, g, b = (_lin(v) for v in rgb[:3])
    l_ = (0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b) ** (1 / 3)
    m_ = (0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b) ** (1 / 3)
    s_ = (0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b) ** (1 / 3)
    a = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_
    b = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_
    # Neutral grays give a, b ~ 1e-11 float noise that differs between numpy and JS;
    # a tree split inside that noise breaks Python/JS parity, so snap it to 0.
    return (
        0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_,
        0.0 if abs(a) < 1e-6 else a,
        0.0 if abs(b) < 1e-6 else b,
    )


def oklab_to_rgb(lab):
    L, A, B = lab
    l_ = L + 0.3963377774 * A + 0.2158037573 * B
    m_ = L - 0.1055613458 * A - 0.0638541728 * B
    s_ = L - 0.0894841775 * A - 1.291485548 * B
    l, m, s = l_ ** 3, m_ ** 3, s_ ** 3
    lin = (
        4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    )

    def enc(v):
        v = min(1.0, max(0.0, v))
        return 12.92 * v if v <= 0.0031308 else 1.055 * v ** (1 / 2.4) - 0.055

    return tuple(round(enc(v) * 255) for v in lin)


def rel_luminance(rgb):
    r, g, b = (_lin(v) for v in rgb[:3])
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def contrast(c1, c2):
    a, b = rel_luminance(c1), rel_luminance(c2)
    hi, lo = max(a, b), min(a, b)
    return (hi + 0.05) / (lo + 0.05)


def tag_bucket(tag):
    for k, s in TAG_BUCKETS.items():
        if tag in s:
            return k
    return "other"


def site_palette(rows):
    """Page-level summary from the light colors of one site (computable in the extension too).

    pageL: OKLab L of the largest-area background; textL: median L of text colors;
    chroma: mean OKLab chroma over all colors; chromaticFrac: share of colors with chroma > 0.05.
    """
    best_bg, best_area = None, -1.0
    text_l, chromas = [], []
    for r in rows:
        lab = rgb_to_oklab(r["light"])
        ch = math.hypot(lab[1], lab[2])
        chromas.append(ch)
        if r["prop"] == "bg" and r["ctx"].get("areaFrac", 0) > best_area:
            best_area, best_bg = r["ctx"]["areaFrac"], lab
        if r["prop"] in ("text", "link"):
            text_l.append(lab[0])
    page_l = best_bg[0] if best_bg else 1.0
    return {
        "pageL": page_l,
        "textL": float(np.median(text_l)) if text_l else 0.2,
        "chroma": float(np.mean(chromas)) if chromas else 0.0,
        "chromaticFrac": float(np.mean([c > 0.05 for c in chromas])) if chromas else 0.0,
    }


FEATURES = (
    ["L", "a", "b", "alpha", "chroma", "hueSin", "hueCos"]
    + [f"prop_{p}" for p in PROPS]
    + [f"tag_{t}" for t in TAGS]
    + ["bgL", "bgA", "bgB", "parentL", "contrastToBg", "logArea", "depth", "fontSize", "bold",
       "isLink", "isButton", "isHeading", "isInput", "hasText"]
    + ["pageL", "textL", "siteChroma", "siteChromaticFrac"]
)


def row_features(r, pal):
    lab = rgb_to_oklab(r["light"])
    ch = math.hypot(lab[1], lab[2])
    hue = math.atan2(lab[2], lab[1])
    ctx = r["ctx"]
    bg = ctx.get("bgLight") or [255, 255, 255, 1]
    parent = ctx.get("parentBgLight") or bg
    bg_lab = rgb_to_oklab(bg)
    tb = tag_bucket(ctx.get("tag", ""))
    return (
        [lab[0], lab[1], lab[2], float(r["light"][3]) if len(r["light"]) > 3 else 1.0, ch,
         math.sin(hue) if ch > 1e-4 else 0.0, math.cos(hue) if ch > 1e-4 else 0.0]
        + [1.0 if r["prop"] == p else 0.0 for p in PROPS]
        + [1.0 if tb == t else 0.0 for t in TAGS]
        + [bg_lab[0], bg_lab[1], bg_lab[2], rgb_to_oklab(parent)[0],
           contrast(r["light"], bg) if r["prop"] != "bg" else contrast(r["light"], parent),
           math.log10(max(ctx.get("areaFrac", 0.0), 1e-6)), min(ctx.get("depth", 0), 40) / 40.0,
           min(ctx.get("fontSize", 16.0), 64.0) / 16.0, 1.0 if ctx.get("fontWeight", 400) >= 600 else 0.0,
           float(bool(ctx.get("isLink"))), float(bool(ctx.get("isButton"))), float(bool(ctx.get("isHeading"))),
           float(bool(ctx.get("isInput"))), float(bool(ctx.get("hasText")))]
        + [pal["pageL"], pal["textL"], pal["chroma"], pal["chromaticFrac"]]
    )


def read_rows(path):
    rows = []
    with Path(path).open(encoding="utf-8") as f:
        for line in f:
            try:
                o = json.loads(line)
            except json.JSONDecodeError:
                continue
            if o.get("meta") or "light" not in o or "dark" not in o:
                continue
            rows.append(o)
    return rows


def palettes(rows):
    by_site = defaultdict(list)
    for r in rows:
        by_site[r["site"]].append(r)
    return {s: site_palette(rs) for s, rs in by_site.items()}


def bg_row_for(r):
    """Synthetic 'bg' row for the effective background behind r (to predict the dark bg a text sits on)."""
    ctx = dict(r["ctx"])
    ctx.update(tag="div", hasText=False, isLink=False, isButton=False, isHeading=False, isInput=False)
    bg = ctx.get("bgLight") or [255, 255, 255, 1]
    return {"site": r["site"], "prop": "bg", "light": bg, "dark": r.get("dark"), "ctx": ctx}


def build(rows, pals=None):
    """Returns X (n×F), Y (n×3 OKLab dark), sites (n,) as numpy arrays.

    pals: site palettes (default: computed from rows). Pass them when rows are synthetic.
    """
    pals = pals or palettes(rows)
    X = np.array([row_features(r, pals[r["site"]]) for r in rows], dtype=np.float32)
    Y = np.array([rgb_to_oklab(r["dark"]) if r.get("dark") else (0, 0, 0) for r in rows], dtype=np.float32)
    sites = np.array([r["site"] for r in rows])
    assert X.shape[1] == len(FEATURES)
    return X, Y, sites
