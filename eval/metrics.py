"""Aggregate eval/data/predictions.jsonl: CIEDE2000 to the real dark theme + WCAG pass rate.

    python eval/metrics.py [--in eval/data/predictions.jsonl]
"""
import argparse
import json
import sys
from collections import defaultdict
from datetime import date
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
import importlib.util  # model/metrics.py has the same module name as this file
_spec = importlib.util.spec_from_file_location("model_metrics", ROOT / "model/metrics.py")
_mm = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_mm)
ciede2000, contrast, srgb_to_lab = _mm.ciede2000, _mm.contrast, _mm.srgb_to_lab

METHODS = ["invertL", "baseline", "model"]
PROPS = ["bg", "text", "link", "border"]


def _rgb(c):
    return np.asarray(c, dtype=float)[:3]


def aggregate(rows, methods=METHODS):
    """Per method: dE site-mean/mean/median, per-prop mean dE, WCAG pass rate (own bg), plus a light reference."""
    res = {}
    for m in methods:
        de = np.array([float(ciede2000(srgb_to_lab(_rgb(r["pred"][m])), srgb_to_lab(_rgb(r["dark"])))) for r in rows])
        sites = np.array([r["site"] for r in rows])
        props = np.array([r["prop"] for r in rows])
        txt = [r for r in rows if "bg" in r]
        ok = [contrast(_rgb(r["pred"][m]), _rgb(r["bg"][m])) >= (3.0 if r["large"] else 4.5) for r in txt]
        # Backgrounds weighted by on-screen area (capped at one viewport), mean over sites:
        # how far off the surfaces you actually look at are.
        isbg = props == "bg"
        w = np.array([min(r.get("area", 0) or 0, 1.0) + 1e-4 for r in rows])
        bg_sites = [s for s in np.unique(sites[isbg])]
        bg_area = [np.average(de[isbg & (sites == s)], weights=w[isbg & (sites == s)]) for s in bg_sites]
        res[m] = {
            "bgAreaSiteMean": float(np.mean(bg_area)) if bg_area else None,
            "siteMean": float(np.mean([de[sites == s].mean() for s in np.unique(sites)])),
            "mean": float(de.mean()),
            "median": float(np.median(de)),
            "perProp": {p: float(de[props == p].mean()) if (props == p).any() else None for p in PROPS},
            "wcag": float(np.mean(ok)) if ok else None,
        }
    txt = [r for r in rows if "bg" in r]
    ok = [contrast(_rgb(r["light"]), _rgb(r["bgLight"])) >= (3.0 if r["large"] else 4.5) for r in txt]
    res["light (no theme)"] = {"wcag": float(np.mean(ok)) if ok else None}
    return res


def ratings_lines(folder):
    """Human ratings section (5.1d) from eval/human_ratings/<date>.json (owner's report votes)."""
    files = sorted(Path(folder).glob("*.json")) if Path(folder).exists() else []
    out = ["", "## Human ratings (owner, report 👍/👎)", ""]
    if not files:
        return out + ["No ratings yet."]
    out += ["| report date | 👍 | 👎 | unrated | sites rated 👎 |", "|---|---|---|---|---|"]
    for fp in files:
        r = json.loads(fp.read_text(encoding="utf-8")).get("ratings", [])
        up = sum(1 for x in r if x.get("vote") == "up")
        down = [x.get("site", "?") for x in r if x.get("vote") == "down"]
        rest = len(r) - up - len(down)
        out.append(f"| {fp.stem} | {up} | {len(down)} | {rest} | {', '.join(down) or '-'} |")
    out += ["", "Comments are turned into tasks in docs/TASKS.md; the JSON files keep them with the task ids."]
    return out


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--in", dest="inp", default=str(ROOT / "eval/data/predictions.jsonl"))
    ap.add_argument("--name", default="metrics", help="output eval/data/<name>.json")
    ap.add_argument("--title", default="Offline evaluation (5.1a)")
    ap.add_argument("--append", action="store_true", help="append a section to eval/RESULTS.md instead of rewriting it")
    a = ap.parse_args(argv)
    rows = [json.loads(l) for l in Path(a.inp).read_text(encoding="utf-8").splitlines() if l.strip()]
    methods = [m for m in METHODS + ["darkreader"] if all(m in r["pred"] for r in rows)]
    res = aggregate(rows, methods)
    model = json.loads((ROOT / "extension/model/model.json").read_text(encoding="utf-8"))
    meta = {"sites": len({r["site"] for r in rows}), "rows": len(rows), "textRows": sum("bg" in r for r in rows),
            "date": date.today().isoformat(), "model": f"{model.get('name')} {model.get('version')}"}
    out = ROOT / "eval/data"
    out.mkdir(parents=True, exist_ok=True)
    (out / f"{a.name}.json").write_text(json.dumps({"meta": meta, "methods": res}, indent=2), encoding="utf-8")

    f = lambda v, d=2: "-" if v is None else f"{v:.{d}f}"
    lines = [("## " if a.append else "# ") + a.title, "",
             "| method | site-mean ΔE | mean ΔE | median | bg | bg by area | text | link | border | WCAG pass |", "|---|---|---|---|---|---|---|---|---|---|"]
    for m, v in res.items():
        if "mean" not in v:
            lines.append(f"| {m} | - | - | - | - | - | - | - | - | {f(v['wcag'] * 100, 1)}% |")
        else:
            p = v["perProp"]
            lines.append(f"| {m} | {f(v['siteMean'])} | {f(v['mean'])} | {f(v['median'])} | {f(p["bg"])} | {f(v["bgAreaSiteMean"])} | {f(p["text"])} | {f(p['link'])} | {f(p['border'])} | {f(v['wcag'] * 100, 1)}% |")
    lines += ["", f"Measured on {meta['sites']} hold-out sites, {meta['rows']} rows ({meta['textRows']} text/link rows for WCAG), {meta['date']}, model {meta['model']}.",
              "bg by area = background ΔE weighted by on-screen area (capped at one viewport), averaged over sites: the surfaces you actually look at.",
              "ΔE = CIEDE2000 between the method's dark color and the site's real dark color (lower = closer to the designers' theme).",
              "WCAG pass = text/link contrast against the method's own painted bg >= 4.5 (3.0 for large text)."]
    if not a.append:
        lines += ratings_lines(ROOT / "eval/human_ratings")
    md = ROOT / "eval/RESULTS.md"
    prev = md.read_text(encoding="utf-8") + "\n" if a.append and md.exists() else ""
    md.write_text(prev + "\n".join(lines) + "\n", encoding="utf-8")
    sys.stdout.buffer.write(("\n".join(lines) + "\n").encode("utf-8"))


if __name__ == "__main__":
    main()
