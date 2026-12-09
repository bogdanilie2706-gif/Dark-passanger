"""Train/test split by site group: hold-out sites are never seen in training.

Sites are grouped by registrable domain (go.dev and pkg.go.dev are one group), so
a project's docs and its package index can't leak across the split. Assignment is
a stable hash of the group name, so adding sites later never moves existing ones.

    python model/split.py [--in collector/data/pairs.jsonl] [--out model/data/split.json] [--test 0.2]
"""
import argparse
import hashlib
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

# Second-level public suffixes we may meet; enough for the site list (no external dependency).
MULTI_SUFFIXES = {
    "co.uk", "org.uk", "ac.uk", "gov.uk", "com.au", "org.au", "co.jp", "co.nz",
    "com.br", "co.in", "github.io", "gitlab.io", "readthedocs.io", "netlify.app",
    "vercel.app", "pages.dev",
}
# Hosting suffixes where each subdomain is a different owner (keep one more label).
PER_OWNER = {"github.io", "gitlab.io", "readthedocs.io", "netlify.app", "vercel.app", "pages.dev"}


def site_group(host: str) -> str:
    """Registrable domain of a host: 'pkg.go.dev' -> 'go.dev', 'foo.github.io' -> 'foo.github.io'."""
    host = host.lower().strip(".")
    if host.startswith("www."):
        host = host[4:]
    labels = host.split(".")
    if len(labels) <= 2:
        return host
    last2 = ".".join(labels[-2:])
    if last2 in MULTI_SUFFIXES:
        return ".".join(labels[-3:])
    return last2


def is_test(group: str, test_frac: float) -> bool:
    h = int(hashlib.sha1(group.encode("utf-8")).hexdigest()[:8], 16)
    return h / 0xFFFFFFFF < test_frac


def read_sites(path: Path):
    """Per site: row count and category, from the pairs file (meta lines included)."""
    rows, cats = Counter(), {}
    with path.open(encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            try:
                o = json.loads(line)
            except json.JSONDecodeError:
                continue  # partial line from an interrupted run
            site = o.get("site")
            if not site:
                continue
            cats.setdefault(site, o.get("category"))
            if not o.get("meta"):
                rows[site] += 1
    return rows, cats


def make_split(rows: Counter, cats: dict, test_frac: float) -> dict:
    sites = {}
    for site in sorted(cats):
        g = site_group(site)
        sites[site] = {"group": g, "split": "test" if is_test(g, test_frac) else "train",
                       "category": cats[site], "rows": rows.get(site, 0)}
    summary = defaultdict(lambda: {"sites": 0, "groups": set(), "rows": 0})
    for s in sites.values():
        t = summary[s["split"]]
        t["sites"] += 1
        t["groups"].add(s["group"])
        t["rows"] += s["rows"]
    return {
        "testFraction": test_frac,
        "summary": {k: {"sites": v["sites"], "groups": len(v["groups"]), "rows": v["rows"]}
                    for k, v in sorted(summary.items())},
        "sites": sites,
    }


def main(argv=None):
    root = Path(__file__).resolve().parent.parent
    ap = argparse.ArgumentParser()
    ap.add_argument("--in", dest="inp", default=str(root / "collector/data/pairs.jsonl"))
    ap.add_argument("--out", default=str(root / "model/data/split.json"))
    ap.add_argument("--test", type=float, default=0.2)
    a = ap.parse_args(argv)
    rows, cats = read_sites(Path(a.inp))
    split = make_split(rows, cats, a.test)
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(split, indent=2) + "\n", encoding="utf-8")
    for k, v in split["summary"].items():
        print(f"{k}: {v['sites']} sites, {v['groups']} groups, {v['rows']} rows")
    by_cat = Counter((s["category"], s["split"]) for s in split["sites"].values())
    for (c, sp), n in sorted(by_cat.items(), key=lambda x: (str(x[0][0]), x[0][1])):
        print(f"  {c} {sp}: {n}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
