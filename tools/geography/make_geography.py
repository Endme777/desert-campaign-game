"""Cut the lands around the board out of Natural Earth's public-domain data.

    python -I tools/geography/make_geography.py <folder with the three files> packages/client/src/map/geography-data.json

The folder holds ne_10m_land.geojson, ne_10m_lakes.geojson and
ne_10m_rivers_lake_centerlines.geojson from
https://github.com/nvkelso/natural-earth-vector. Only the cut-out is kept in
the repository. Lines are thinned, and stored as whole thousandths of a
degree, each point as the step from the one before.
"""
import json
import os
import sys

BOX = (8.5, 23.0, 37.0, 42.0)  # west, south, east, north
RIVERS = {"Nile", "Rosetta Branch", "Damietta Branch", "Suez Canal", "Jordan", "Tevere", "Evros", "Haliacmon"}
LAKES = {"Sea of Galilee", "Dead Sea", "Great Bitter Lake", "Lake Tuz", "Beyşehir", "Eğirdir"}


def rings(g):
    c = g["coordinates"]
    return {"Polygon": lambda: c, "MultiPolygon": lambda: [r for p in c for r in p], "LineString": lambda: [c], "MultiLineString": lambda: c}[g["type"]]()


def thin(pts, tol):
    """Douglas-Peucker."""
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        (ax, ay), (bx, by) = pts[a], pts[b]
        dx, dy = bx - ax, by - ay
        n = (dx * dx + dy * dy) ** 0.5
        best, at = 0, None
        for i in range(a + 1, b):
            x, y = pts[i][0] - ax, pts[i][1] - ay
            d = abs(x * dy - y * dx) / n if n > 1e-12 else (x * x + y * y) ** 0.5
            if d > best:
                best, at = d, i
        if at is not None and best > tol:
            keep[at] = True
            stack += [(a, at), (at, b)]
    return [p for p, k in zip(pts, keep) if k]


def clip(pts):
    """A ring cut to the box, side by side (Sutherland-Hodgman)."""
    w, s, e, n = BOX
    for k, v, sign in ((0, w, 1), (1, s, 1), (0, e, -1), (1, n, -1)):
        out = []
        for i, p in enumerate(pts):
            q = pts[i - 1]
            pin, qin = (p[k] - v) * sign >= 0, (q[k] - v) * sign >= 0
            if pin != qin:
                t = (v - q[k]) / (p[k] - q[k])
                m = [q[0] + (p[0] - q[0]) * t, q[1] + (p[1] - q[1]) * t]
                m[k] = v
                out.append(m)
            if pin:
                out.append(p)
        pts = out
        if not pts:
            return []
    return pts


def area(pts):
    return abs(sum(pts[i - 1][0] * p[1] - p[0] * pts[i - 1][1] for i, p in enumerate(pts))) / 2


def pack(pts):
    out, x, y = [], 0, 0
    for p in pts:
        a, b = round(p[0] * 1000), round(p[1] * 1000)
        if out and a == x and b == y:
            continue
        out += [a - x, b - y]
        x, y = a, b
    return out


def split_thin(ring, tol):
    """A closed ring in two halves, so that thinning has fixed ends."""
    m = len(ring) // 2
    return thin(ring[: m + 1], tol)[:-1] + thin(ring[m:] + ring[:1], tol)[:-1]


def main(folder, target):
    load = lambda n: json.load(open(os.path.join(folder, n), encoding="utf-8"))["features"]
    land = []
    for f in load("ne_10m_land.geojson"):
        for r in rings(f["geometry"]):
            c = clip([p[:2] for p in r[:-1]])
            if len(c) > 3 and area(c) > 0.0005:
                land.append(pack(split_thin(c, 0.005)))
    lakes = []
    for f in load("ne_10m_lakes.geojson"):
        if f["properties"].get("name") in LAKES:
            for r in rings(f["geometry"]):
                c = clip([p[:2] for p in r[:-1]])
                if len(c) > 3:
                    lakes.append(pack(split_thin(c, 0.005)))
    rivers = []
    w, s, e, n = BOX
    for f in load("ne_10m_rivers_lake_centerlines.geojson"):
        if f["properties"].get("name") in RIVERS and f["geometry"]:
            for r in rings(f["geometry"]):
                run = []
                for p in r + [None]:
                    if p and w <= p[0] <= e and s <= p[1] <= n:
                        run.append(p[:2])
                    else:
                        if len(run) > 1:
                            rivers.append({"name": f["properties"]["name"], "line": pack(thin(run, 0.005))})
                        run = []
    data = {"source": "Made with Natural Earth (public domain), naturalearthdata.com", "box": BOX, "land": land, "lakes": lakes, "rivers": rivers}
    with open(target, "w", encoding="utf-8", newline="\n") as out:
        json.dump(data, out, separators=(",", ":"), ensure_ascii=False)
        out.write("\n")
    print(len(land), "coasts,", sum(len(l) // 2 for l in land), "points;", len(rivers), "rivers;", len(lakes), "lakes;", os.path.getsize(target), "bytes")


main(sys.argv[1], sys.argv[2])
