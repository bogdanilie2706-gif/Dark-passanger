import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from metrics import aggregate  # noqa: E402


def row(site, prop, dark, pred, bg=None, light=(0, 0, 0)):
    r = {"site": site, "prop": prop, "dark": list(dark), "light": list(light), "bgLight": [255, 255, 255], "large": False, "pred": {"m": list(pred)}}
    if bg:
        r["bg"] = {"m": list(bg)}
    return r


def test_aggregate():
    rows = [
        row("a", "bg", (20, 20, 20), (20, 20, 20)),
        row("a", "text", (230, 230, 230), (230, 230, 230), bg=(20, 20, 20)),
        row("b", "text", (230, 230, 230), (100, 100, 100), bg=(90, 90, 90)),
    ]
    r = aggregate(rows, methods=["m"])
    m = r["m"]
    assert m["perProp"]["bg"] == 0 and m["perProp"]["border"] is None
    assert m["mean"] > 0 and m["siteMean"] > m["mean"] / 2
    assert m["wcag"] == 0.5
    assert r["light (no theme)"]["wcag"] == 1.0
