import math

from features import FEATURES, build, contrast, oklab_to_rgb, rgb_to_oklab, tag_bucket


def row(site, prop, light, dark, **ctx):
    base = {"bgLight": [255, 255, 255, 1], "parentBgLight": [255, 255, 255, 1], "areaFrac": 0.1, "depth": 2,
            "tag": "p", "fontSize": 16, "fontWeight": 400, "isLink": False, "isButton": False,
            "isHeading": False, "isInput": False, "hasText": True}
    base.update(ctx)
    return {"site": site, "category": "docs", "prop": prop, "light": light, "dark": dark, "ctx": base}


def test_oklab_known_values_and_roundtrip():
    L, a, b = rgb_to_oklab([255, 255, 255])
    assert abs(L - 1) < 1e-3 and abs(a) < 1e-3 and abs(b) < 1e-3
    assert abs(rgb_to_oklab([0, 0, 0])[0]) < 1e-6
    for c in ([12, 200, 99], [255, 0, 0], [34, 34, 34], [3, 102, 214]):
        assert oklab_to_rgb(rgb_to_oklab(c)) == tuple(c)


def test_contrast():
    assert abs(contrast([0, 0, 0], [255, 255, 255]) - 21) < 1e-6


def test_tag_bucket():
    assert tag_bucket("pre") == "code" and tag_bucket("h3") == "heading" and tag_bucket("marquee") == "other"


def test_build_shapes_and_palette():
    rows = [
        row("a.com", "bg", [255, 255, 255, 1], [20, 20, 20, 1], areaFrac=5.0, tag="body"),
        row("a.com", "text", [30, 30, 30, 1], [230, 230, 230, 1]),
        row("a.com", "link", [3, 102, 214, 1], [88, 166, 255, 1], tag="a", isLink=True),
        row("b.com", "bg", [250, 250, 240, 1], [30, 30, 30, 1], areaFrac=3.0, tag="div"),
    ]
    X, Y, sites = build(rows)
    assert X.shape == (4, len(FEATURES)) and Y.shape == (4, 3)
    f = dict(zip(FEATURES, X[2]))
    assert f["prop_link"] == 1 and f["tag_a"] == 1 and f["isLink"] == 1
    assert abs(f["pageL"] - 1.0) < 1e-3  # site a's biggest bg is white
    assert f["contrastToBg"] > 4
    assert abs(math.hypot(f["hueSin"], f["hueCos"]) - 1) < 1e-5
    assert list(sites) == ["a.com", "a.com", "a.com", "b.com"]
    assert Y[0][0] < 0.3 and Y[1][0] > 0.85
