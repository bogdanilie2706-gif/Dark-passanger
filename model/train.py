"""Train and compare models on the light->dark pairs (task 3.2).

Models predict the dark color in OKLab (L, a, b) from the features in features.py.
Evaluation is on hold-out sites only (split.py), with:
  - CIEDE2000 (dE) between the predicted and the real designer-made dark color
    (mean over rows, and mean of per-site means so big sites don't dominate);
  - WCAG pass rate: predicted text/link color vs the predicted dark background
    behind it (>= 4.5:1, or 3:1 for large text), i.e. what the extension would render.

    python model/train.py [--in collector/data/pairs.jsonl] [--split model/data/split.json] [--quick]
Writes model/data/results.json and the winner's estimator to model/data/model.pkl.
"""
import argparse
import json
import pickle
import time
from pathlib import Path

import numpy as np
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.multioutput import MultiOutputRegressor
from sklearn.neural_network import MLPRegressor
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from features import FEATURES, bg_row_for, build, oklab_to_rgb, palettes, read_rows, rgb_to_oklab
from metrics import ciede2000, contrast, srgb_to_lab
from split import site_group, is_test

ROOT = Path(__file__).resolve().parent.parent
FI = {n: i for i, n in enumerate(FEATURES)}


class InvertL:
    """Reference rule: flip OKLab lightness, keep a/b (what naive 'smart invert' does)."""

    def fit(self, X, Y, sample_weight=None):
        return self

    def predict(self, X):
        return np.stack([1.0 - X[:, FI["L"]], X[:, FI["a"]], X[:, FI["b"]]], axis=1)


def candidates(quick):
    hgb = lambda **k: MultiOutputRegressor(HistGradientBoostingRegressor(random_state=0, **k))
    mlp = lambda **k: make_pipeline(StandardScaler(), MLPRegressor(random_state=0, early_stopping=True, max_iter=200, **k))
    c = {
        "invertL": InvertL(),
        "hgb_d6": hgb(max_depth=6, max_iter=200, learning_rate=0.1),
        "mlp_64x32": mlp(hidden_layer_sizes=(64, 32), alpha=1e-4),
    }
    if not quick:
        c["hgb_leaf31"] = hgb(max_leaf_nodes=31, max_iter=400, learning_rate=0.05, l2_regularization=1.0)
        c["mlp_128x64"] = mlp(hidden_layer_sizes=(128, 64), alpha=1e-3)
    return c


def to_rgb(lab_arr):
    return np.array([oklab_to_rgb(tuple(v)) for v in lab_arr], dtype=np.float64)


def evaluate(model, X, Y, sites, props, Xbg, large):
    pred = model.predict(X)
    p_rgb, y_rgb = to_rgb(pred), to_rgb(Y)
    de = ciede2000(srgb_to_lab(p_rgb), srgb_to_lab(y_rgb))
    per_site = [de[sites == s].mean() for s in np.unique(sites)]
    out = {"dE_mean": float(de.mean()), "dE_median": float(np.median(de)), "dE_siteMean": float(np.mean(per_site)),
           "dE_perProp": {p: float(de[props == p].mean()) for p in np.unique(props)}}
    txt = (props == "text") | (props == "link")
    bg_rgb = to_rgb(model.predict(Xbg[txt]))
    cr = contrast(p_rgb[txt], bg_rgb)
    need = np.where(large[txt], 3.0, 4.5)
    out["wcag_pass"] = float((cr >= need).mean())
    fixed = enforce_contrast(pred[txt], bg_rgb, need)
    f_rgb = to_rgb(fixed)
    de_fix = ciede2000(srgb_to_lab(f_rgb), srgb_to_lab(y_rgb[txt]))
    out["wcag_pass_fixed"] = float((contrast(f_rgb, bg_rgb) >= need).mean())
    out["dE_text_fixed"] = float(de_fix.mean())
    out["dE_text_raw"] = float(de[txt].mean())
    return out


def enforce_contrast(lab, bg_rgb, need, step=0.02, max_steps=50):
    """Move OKLab L away from the background (keep a/b, i.e. hue) until contrast >= need, like the extension does."""
    lab = np.array(lab, dtype=np.float64)
    bg_l = np.array([rgb_to_oklab(c)[0] for c in bg_rgb])
    up = bg_l < 0.6
    for _ in range(max_steps):
        bad = contrast(to_rgb(lab), bg_rgb) < need
        if not bad.any():
            break
        lab[bad, 0] = np.clip(lab[bad, 0] + np.where(up[bad], step, -step), 0, 1)
    return lab


def site_weights(sites):
    _, inv, counts = np.unique(sites, return_inverse=True, return_counts=True)
    w = 1.0 / counts[inv]
    return w * len(w) / w.sum()


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--in", dest="inp", default=str(ROOT / "collector/data/pairs.jsonl"))
    ap.add_argument("--split", default=str(ROOT / "model/data/split.json"))
    ap.add_argument("--out", default=str(ROOT / "model/data"))
    ap.add_argument("--quick", action="store_true")
    ap.add_argument("--models", default="", help="comma-separated candidate names to train (default: all)")
    ap.add_argument("--area-weight", default="sqrt", choices=["none", "sqrt", "log"],
                    help="extra sample weight by element area (capped at one viewport), renormalized per site")
    a = ap.parse_args(argv)

    rows = read_rows(a.inp)
    split = json.loads(Path(a.split).read_text(encoding="utf-8"))["sites"]
    test_frac = json.loads(Path(a.split).read_text(encoding="utf-8"))["testFraction"]
    in_test = lambda s: split[s]["split"] == "test" if s in split else is_test(site_group(s), test_frac)
    pals = palettes(rows)
    X, Y, sites = build(rows, pals)
    Xbg, _, _ = build([bg_row_for(r) for r in rows], pals)
    props = np.array([r["prop"] for r in rows])
    large = np.array([(r["ctx"].get("fontSize", 16) >= 24) or (r["ctx"].get("fontSize", 16) >= 18.66 and r["ctx"].get("fontWeight", 400) >= 700) for r in rows])
    te = np.array([in_test(s) for s in sites])
    tr = ~te
    txt_te = te & ((props == "text") | (props == "link"))
    light_cr = np.array([contrast(np.array(r["light"][:3], float), np.array((r["ctx"].get("bgLight") or [255,255,255])[:3], float)) for r in np.array(rows, dtype=object)[txt_te]])
    light_need = np.where(large[txt_te], 3.0, 4.5)
    print(f"reference: light pages' own text contrast pass rate on test rows {(light_cr >= light_need).mean()*100:.1f}%")
    print(f"rows {len(rows)}: train {tr.sum()} ({len(np.unique(sites[tr]))} sites), test {te.sum()} ({len(np.unique(sites[te]))} sites)")
    w = site_weights(sites[tr])
    if a.area_weight != "none":
        area = np.array([min(r["ctx"].get("areaFrac", 0) or 0, 1.0) for r in rows])[tr]
        f = np.sqrt(area + 1e-3) if a.area_weight == "sqrt" else np.log10(area + 1e-3) + 3.01
        base = w
        w = w * f
        for s in np.unique(sites[tr]):  # keep each site's total weight unchanged
            m_ = sites[tr] == s
            w[m_] *= base[m_].sum() / w[m_].sum()

    results, fitted = {}, {}
    wanted = set(filter(None, a.models.split(",")))
    for name, m in candidates(a.quick).items():
        if wanted and name not in wanted and name != "invertL":
            continue
        t = time.time()
        if isinstance(m, MultiOutputRegressor):
            m.fit(X[tr], Y[tr], sample_weight=w)
        else:
            m.fit(X[tr], Y[tr])  # MLP: no per-site weights
        fit_s = time.time() - t
        r = evaluate(m, X[te], Y[te], sites[te], props[te], Xbg[te], large[te])
        r["fit_seconds"] = round(fit_s, 1)
        results[name] = r
        fitted[name] = m
        print(f"{name:12s} dE mean {r['dE_mean']:.2f} median {r['dE_median']:.2f} siteMean {r['dE_siteMean']:.2f} "
              f"WCAG {r['wcag_pass']*100:.1f}% (fixed {r['wcag_pass_fixed']*100:.1f}%, text dE {r['dE_text_raw']:.1f}->{r['dE_text_fixed']:.1f})  ({fit_s:.0f}s)  {', '.join(f'{k} {v:.1f}' for k, v in r['dE_perProp'].items())}")

    learned = {k: v for k, v in results.items() if k != "invertL"}
    winner = min(learned, key=lambda k: learned[k]["dE_siteMean"])
    print(f"winner by site-mean dE: {winner}")
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    meta = {"rows": len(rows), "trainRows": int(tr.sum()), "testRows": int(te.sum()),
            "trainSites": len(np.unique(sites[tr])), "testSites": len(np.unique(sites[te])),
            "features": FEATURES, "winner": winner, "results": results}
    (out / "results.json").write_text(json.dumps(meta, indent=2) + "\n", encoding="utf-8")
    with (out / "model.pkl").open("wb") as f:
        pickle.dump({"name": winner, "model": fitted[winner], "features": FEATURES}, f)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
