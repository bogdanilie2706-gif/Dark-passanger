import json

from split import is_test, make_split, read_sites, site_group


def test_site_group():
    assert site_group("pkg.go.dev") == "go.dev"
    assert site_group("go.dev") == "go.dev"
    assert site_group("www.example.com") == "example.com"
    assert site_group("docs.python.org") == "python.org"
    assert site_group("www.bbc.co.uk") == "bbc.co.uk"
    assert site_group("foo.github.io") == "foo.github.io"
    assert site_group("a.b.readthedocs.io") == "b.readthedocs.io"


def test_split_is_stable_and_grouped(tmp_path):
    p = tmp_path / "pairs.jsonl"
    lines = []
    for host in ["go.dev", "pkg.go.dev", "docs.python.org", "www.python.org", "doc.rust-lang.org", "mdn.io"]:
        lines.append(json.dumps({"site": host, "category": "docs", "prop": "bg"}))
        lines.append(json.dumps({"meta": True, "site": host, "category": "docs"}))
    lines.append('{"site": "broken')  # partial line
    p.write_text("\n".join(lines) + "\n", encoding="utf-8")
    rows, cats = read_sites(p)
    assert rows["go.dev"] == 1 and len(cats) == 6
    s1 = make_split(rows, cats, 0.5)
    s2 = make_split(rows, cats, 0.5)
    assert s1 == s2
    sites = s1["sites"]
    assert sites["go.dev"]["split"] == sites["pkg.go.dev"]["split"]
    assert sites["docs.python.org"]["split"] == sites["www.python.org"]["split"]
    total = sum(v["sites"] for v in s1["summary"].values())
    assert total == 6


def test_fraction_roughly_respected():
    groups = [f"site{i}.com" for i in range(2000)]
    frac = sum(is_test(g, 0.2) for g in groups) / len(groups)
    assert 0.16 < frac < 0.24
