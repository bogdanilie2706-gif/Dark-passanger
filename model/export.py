"""Export the trained gradient-boosting model to JSON for the extension (task 3.3).

    python model/export.py [--model model/data/model.pkl] [--out extension/model/model.json]
               [--parity model/data/parity.json] [--n 300]

Format (compact, one entry per output L, a, b):
  {"version", "features": [...], "outputs": [{"base": float, "trees": [[f, t, l, r, v], ...]}]}
Each tree is 5 parallel arrays: f = feature index (-1 for a leaf), t = threshold
(go left when x <= t), l / r = child node indices, v = leaf value. Prediction =
base + sum of leaf values. Also writes a parity file (feature rows + Python
predictions) that extension/test/model.test.js compares against the JS predictor.
"""
import argparse
import hashlib
import json
import pickle
from pathlib import Path

import numpy as np

from features import build, read_rows

ROOT = Path(__file__).resolve().parent.parent


def export_hgb(est):
    trees = []
    for (pred,) in est._predictors:
        n = pred.nodes
        leaf = n["is_leaf"].astype(bool)
        trees.append([
            [-1 if lf else int(fi) for fi, lf in zip(n["feature_idx"], leaf)],
            [0 if lf else float(t) for t, lf in zip(n["num_threshold"], leaf)],
            [int(x) for x in n["left"]],
            [int(x) for x in n["right"]],
            [round(float(v), 6) if lf else 0 for v, lf in zip(n["value"], leaf)],
        ])
    return {"base": float(np.ravel(est._baseline_prediction)[0]), "trees": trees}


def predict_exported(model, X):
    out = np.zeros((len(X), len(model["outputs"])))
    for k, o in enumerate(model["outputs"]):
        acc = np.full(len(X), o["base"])
        for f, t, l, r, v in o["trees"]:
            for i, x in enumerate(X):
                j = 0
                while f[j] != -1:
                    j = l[j] if x[f[j]] <= t[j] else r[j]
                acc[i] += v[j]
        out[:, k] = acc
    return out


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default=str(ROOT / "model/data/model.pkl"))
    ap.add_argument("--out", default=str(ROOT / "extension/model/model.json"))
    ap.add_argument("--parity", default=str(ROOT / "extension/test/fixtures/model-parity.json"))
    ap.add_argument("--data", default=str(ROOT / "collector/data/pairs.jsonl"))
    ap.add_argument("--n", type=int, default=300)
    a = ap.parse_args(argv)

    d = pickle.load(open(a.model, "rb"))
    m = d["model"]
    if not hasattr(m, "estimators_") or not hasattr(m.estimators_[0], "_predictors"):
        raise SystemExit(f"export supports the HGB model only, got {d['name']}")
    model = {"name": d["name"], "features": d["features"], "target": "oklab",
             "outputs": [export_hgb(e) for e in m.estimators_]}
    body = json.dumps(model, separators=(",", ":"))
    model["version"] = hashlib.sha1(body.encode()).hexdigest()[:10]
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(model, separators=(",", ":")), encoding="utf-8")
    print(f"wrote {out} ({out.stat().st_size / 1024:.0f} KiB), version {model['version']}, "
          f"{sum(len(o['trees']) for o in model['outputs'])} trees")

    # Parity: rows (raw, so JS can recompute features too) + Python predictions.
    rows = read_rows(a.data)
    rng = np.random.default_rng(0)
    idx = rng.choice(len(rows), size=min(a.n, len(rows)), replace=False)
    X, _, _ = build(rows)
    Xs = X[idx]
    py = m.predict(Xs)
    ex = predict_exported(model, Xs.astype(np.float64))
    err = np.abs(py - ex).max()
    print(f"exported vs sklearn max abs diff {err:.2e}")
    assert err < 1e-4, "exported trees disagree with sklearn"
    from features import palettes
    pals = palettes(rows)
    parity = {"version": model["version"], "cases": [
        {"row": rows[i], "palette": pals[rows[i]["site"]], "x": [float(v) for v in X[i]], "y": [float(v) for v in p]}
        for i, p in zip(idx, py)]}
    pp = Path(a.parity)
    pp.parent.mkdir(parents=True, exist_ok=True)
    pp.write_text(json.dumps(parity, separators=(",", ":")), encoding="utf-8")
    print(f"wrote {pp} ({len(parity['cases'])} cases)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
