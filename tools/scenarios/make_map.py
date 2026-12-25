"""Draw our own hex map of the desert from open geographic data.

    python tools/scenarios/make_map.py <heights.nc> tools/scenarios/map.json [picture.png]   (needs NumPy; the picture Pillow)

The heights are ETOPO 2022 at 15 arc-seconds (NOAA), cut to 28.5-33.5 N, 18.5-32 E:
https://coastwatch.pfeg.noaa.gov/erddap/griddap/ETOPO_2022_v1_15s.nc?z[(28.5):(33.5)][(18.5):(32.0)]
They are not kept in git.

Nothing here is read from, or compared by eye with, a printed game map. The coast and the Nile come from Natural Earth
(public domain, as cut by tools/geography), town positions are their real longitudes and latitudes, and the grid is
laid out by the rule below. Escarpments, slopes and rough ground follow from the heights; sand seas are laid out by hand
from their real extent. Tracks and the railway join real places by the easiest way over that ground.
"""
import json
import math
import os
import sys

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
GEO = os.path.join(HERE, "../../packages/client/src/map/geography-data.json")

# The grid: hexes 8 km across, column 1 and row 1 at a round corner of the globe, scale true at 31 degrees north.
KM = 8.0
WEST, SOUTH = 18.75, 28.75
COLS, ROWS = 156, 68
KM_LAT = 111.2
KM_LON = KM_LAT * math.cos(math.radians(31))

TOWNS = {
    "El Agheila": (19.20, 30.26, "village"), "Mersa Brega": (19.58, 30.41, "village"), "Agedabia": (20.22, 30.76, "town"),
    "Benghazi": (20.07, 32.12, "city"), "Barce": (20.89, 32.49, "town"), "Derna": (22.64, 32.77, "town"), "Mechili": (22.28, 32.17, "fort"),
    "Gazala": (23.36, 32.15, "village"), "Tobruk": (23.96, 32.08, "city"), "Bardia": (25.09, 31.76, "town"), "Sollum": (25.15, 31.56, "town"),
    "Fort Maddalena": (24.95, 30.85, "fort"), "Giarabub": (24.52, 29.74, "oasis"), "Siwa": (25.52, 29.20, "oasis"), "Jalo": (21.55, 29.03, "oasis"),
    "Sidi Barrani": (25.92, 31.61, "village"), "Mersa Matruh": (27.24, 31.35, "town"), "El Alamein": (28.95, 30.83, "village"),
    "Fort Capuzzo": (25.00, 31.57, "fort"), "Sidi Omar": (24.93, 31.42, "fort"), "Buq Buq": (25.53, 31.55, "village"), "Sofafi": (25.62, 31.27, "village"),
    "Maktila": (26.12, 31.56, "village"), "Fuka": (27.92, 31.07, "village"), "El Daba": (28.44, 31.02, "village"), "Burg el Arab": (29.54, 30.91, "village"),
    "El Adem": (23.92, 31.86, "village"), "Gambut": (24.53, 31.87, "village"),
    "Alexandria": (29.90, 31.20, "city"), "Tanta": (31.00, 30.79, "town"), "Cairo": (31.24, 30.05, "city"),
    # Cyrenaica. Antelat, Maraua and Giovanni Berta (today El Gubba) are placed by the distances the histories give, est.
    "Arco dei Fileni": (18.78, 30.33, "village"), "Ghemines": (20.01, 31.66, "village"), "Soluch": (20.25, 31.67, "village"),
    "Msus": (21.02, 31.58, "fort"), "Antelat": (20.60, 31.13, "village"), "Marada": (19.22, 29.23, "oasis"),
    "Maraua": (21.40, 32.49, "village"), "Slonta": (21.72, 32.59, "village"), "Cyrene": (21.86, 32.82, "town"),
    "Giovanni Berta": (22.24, 32.76, "village"), "Martuba": (22.76, 32.60, "village"), "Tmimi": (23.05, 32.33, "village"),
}
COAST_ROAD = ["Arco dei Fileni", "El Agheila", "Mersa Brega", "Agedabia", "Ghemines", "Benghazi", "Barce", "Maraua", "Slonta", "Giovanni Berta", "Derna", "Martuba", "Tmimi", "Gazala", "Tobruk", "Gambut", "Bardia", "Fort Capuzzo", "Sollum", "Buq Buq", "Sidi Barrani", "Mersa Matruh", "Fuka", "El Daba", "El Alamein", "Burg el Arab", "Alexandria", "Tanta", "Cairo"]
JEBEL_ROAD = ["Barce", "Cyrene", "Giovanni Berta"]  # the coast road runs double through the green mountains
TRACKS = [["Tobruk", "El Adem", "Sidi Omar"], ["Fort Capuzzo", "Sidi Omar", "Fort Maddalena", "Giarabub", "Siwa"], ["Sidi Omar", "Sofafi", "Mersa Matruh"],
          ["Sofafi", "Sidi Barrani"], ["Sidi Barrani", "Maktila"], ["Mersa Matruh", "Siwa"], ["Siwa", "El Alamein"], ["Burg el Arab", "Cairo"],
          ["Agedabia", "Antelat", "Msus", "Mechili", "Gazala"], ["Mechili", "Derna"], ["Mechili", "Slonta"], ["Benghazi", "Mechili"], ["Agedabia", "Jalo"], ["Mechili", "El Adem"],
          ["Msus", "Soluch", "Ghemines"], ["El Agheila", "Marada"]]
RAILWAY = ["Mersa Matruh", "Fuka", "El Daba", "El Alamein", "Burg el Arab", "Alexandria", "Tanta", "Cairo"]

# Where the sand seas lie (longitude and latitude), roughly.
SAND = [[(24.9, 29.05), (26.0, 28.95), (27.3, 28.9), (27.3, 28.0), (24.9, 28.0)], [(21.9, 29.6), (23.6, 29.7), (24.3, 29.2), (24.3, 28.0), (21.9, 28.0)]]

# What the heights make of the ground, in metres. A hexside is judged by the drop from hex to hex.
ESCARPMENT, SLOPE = 85, 40
ROUGH, GRAVEL = 26, 15  # spread of the heights inside a hex, with its general tilt taken out
MARSH = -25  # the salt pans of the depressions


def hex_id(col, row):
    section = min((col - 1) // 33, 4)
    return "ABCDE"[section] + f"{row:02d}{col - section * 33:02d}"


def centre(col, row):
    """Longitude and latitude of a hex; odd rows sit half a hex west."""
    x = (col - 1 - (0.5 if row % 2 else 0)) * KM
    y = (row - 1) * KM * math.sqrt(3) / 2
    return WEST + x / KM_LON, SOUTH + y / KM_LAT


def nearest(lon, lat, allowed):
    return min(allowed, key=lambda h: ((allowed[h][0] - lon) * KM_LON) ** 2 + ((allowed[h][1] - lat) * KM_LAT) ** 2)


def unpack(steps):
    out, x, y = [], 0, 0
    for i in range(0, len(steps) - 1, 2):
        x += steps[i]
        y += steps[i + 1]
        out.append((x / 1000, y / 1000))
    return out


def scan(rings, lat):
    """The longitudes where a parallel crosses the coasts, sorted."""
    xs = []
    for r in rings:
        for i, (x1, y1) in enumerate(r):
            x0, y0 = r[i - 1]
            if (y0 > lat) != (y1 > lat):
                xs.append(x0 + (x1 - x0) * (lat - y0) / (y1 - y0))
    return sorted(xs)


def neighbours(col, row):
    d = -1 if row % 2 else 0
    return [(col - 1, row), (col + 1, row), (col + d, row + 1), (col + d + 1, row + 1), (col + d, row - 1), (col + d + 1, row - 1)]


def path(a, b, land, extra):
    """The easiest way over land (A*): the real distance, and more for steep hexsides and bad ground."""
    import heapq
    dist = lambda p, q: math.hypot((land[p][0] - land[q][0]) * KM_LON, (land[p][1] - land[q][1]) * KM_LAT)
    queue, best, prev = [(dist(a, b), a)], {a: 0}, {}
    while queue:
        _, h = heapq.heappop(queue)
        if h == b:
            break
        for n in neighbours(*h):
            if n not in land:
                continue
            c = best[h] + dist(h, n) + extra(h, n)
            if c < best.get(n, 1e9):
                best[n], prev[n] = c, h
                heapq.heappush(queue, (c + dist(n, b), n))
    out = [b]
    while out[-1] != a:
        out.append(prev[out[-1]])
    return out[::-1]


def river(line, cells):
    """The hexsides a river follows: a walk over the corners of the hexes, without its loops and dead ends."""
    flat = lambda lon, lat: ((lon - WEST) * KM_LON, (lat - SOUTH) * KM_LAT)
    corner, sides = {}, {}
    for h, p in cells.items():
        x, y = flat(*p)
        mine = []
        for k in range(6):
            a = math.radians(60 * k - 30)
            c = (x + KM / math.sqrt(3) * math.cos(a), y + KM / math.sqrt(3) * math.sin(a))
            key = (round(c[0] * 2), round(c[1] * 2))
            key = next((q for q in ((key[0] + i, key[1] + j) for i in (0, -1, 1) for j in (0, -1, 1)) if q in corner), key)
            corner.setdefault(key, c)
            mine.append(key)
        for a, b in zip(mine, mine[1:] + mine[:1]):
            sides.setdefault(frozenset((a, b)), []).append(h)
    beside = {}
    for s in sides:
        a, b = s
        beside.setdefault(a, []).append(b)
        beside.setdefault(b, []).append(a)
    points = []
    for (x0, y0), (x1, y1) in zip([flat(*p) for p in line], [flat(*p) for p in line[1:]]):
        n = max(1, int(math.hypot(x1 - x0, y1 - y0)))
        points += [(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n) for i in range(n)]
    walk = []
    for x, y in points:
        near = min(corner, key=lambda c: (corner[c][0] - x) ** 2 + (corner[c][1] - y) ** 2)
        if math.hypot(corner[near][0] - x, corner[near][1] - y) > KM:
            continue  # beyond the edge of the map
        while not walk or walk[-1] != near:
            step = near if not walk else min(beside[walk[-1]], key=lambda c: math.hypot(corner[c][0] - corner[near][0], corner[c][1] - corner[near][1]))
            if step in walk:
                walk = walk[: walk.index(step) + 1]
            else:
                walk.append(step)
    return [sorted(sides[frozenset(s)]) for s in zip(walk, walk[1:]) if len(sides[frozenset(s)]) == 2]


def heights(file):
    """The grid of a classic NetCDF file whose last variable is the heights."""
    raw = open(file, "rb").read()
    assert raw[:4] == b"CDF\x01"
    lats, lons = 1201, 3241
    z = np.frombuffer(raw[-lats * lons * 4:], ">f4").reshape(lats, lons)
    assert -4000 < z.min() < -100 and 500 < z.max() < 3000, "not the grid this script expects"
    return z


def inside(poly, x, y):
    return sum((a[1] > y) != (b[1] > y) and x < a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) for a, b in zip(poly, poly[1:] + poly[:1])) % 2 == 1


def main(source, target, picture=None):
    geo = json.load(open(GEO, encoding="utf-8"))
    rings = [unpack(r) for r in geo["land"]]
    rivers = {}
    for r in geo["rivers"]:
        rivers.setdefault(r["name"], []).append(unpack(r["line"]))
    cells = {(c, r): centre(c, r) for r in range(1, ROWS + 1) for c in range(1, COLS + 1)}

    # A hex is land when most of it is: 5 scan lines with 7 points each.
    wet = dict.fromkeys(cells, 0)
    for row in range(1, ROWS + 1):
        for k in range(-2, 3):
            xs = scan(rings, cells[(1, row)][1] + k * KM * 0.19 / KM_LAT)
            for col in range(1, COLS + 1):
                for j in range(-3, 4):
                    lon = cells[(col, row)][0] + j * KM * 0.14 / KM_LON
                    wet[(col, row)] += sum(1 for x in xs if x < lon) % 2 == 0
    land = {h: p for h, p in cells.items() if wet[h] <= 17}

    # The delta: between the two arms of the Nile and 25 km to either side.
    def arm(name, lat):
        return [x for line in rivers.get(name, []) for x in scan([line + line[::-1]], lat)]
    terrain = {}
    for h in cells:
        terrain[h] = "clear" if h in land else "sea"
    for h, (lon, lat) in land.items():
        xs = arm("Rosetta Branch", lat) + arm("Damietta Branch", lat)
        if xs and min(xs) - 25 / KM_LON <= lon <= max(xs) + 25 / KM_LON:
            terrain[h] = "delta"

    z = heights(source)
    mean, spread = {}, {}
    for h, (lon, lat) in land.items():
        r0, c0 = (lat - 28.5) * 240, (lon - 18.5) * 240
        dr, dc = KM / 2 / KM_LAT * 240, KM / 2 / KM_LON * 240
        b = z[max(0, int(r0 - dr)): int(r0 + dr) + 1, max(0, int(c0 - dc)): int(c0 + dc) + 1].astype(float)
        yy, xx = np.mgrid[: b.shape[0], : b.shape[1]]
        fit = np.linalg.lstsq(np.c_[yy.ravel(), xx.ravel(), np.ones(b.size)], b.ravel(), rcond=None)[0]
        mean[h] = b.mean()
        spread[h] = float((b.ravel() - np.c_[yy.ravel(), xx.ravel(), np.ones(b.size)] @ fit).std())
    for h, (lon, lat) in land.items():
        if terrain[h] != "clear":
            continue
        if mean[h] < MARSH:
            terrain[h] = "saltmarsh"
        elif any(inside(p, lon, lat) for p in SAND):
            terrain[h] = "desert"
        elif spread[h] >= ROUGH:
            terrain[h] = "rough"
        elif spread[h] >= GRAVEL:
            terrain[h] = "gravel"
    places = {n: nearest(lon, lat, land) for n, (lon, lat, _) in TOWNS.items()}
    for h in places.values():
        terrain[h] = "delta" if terrain[h] == "delta" else "clear"
    sides, steep = [], {}
    for h in sorted(land):
        for n in neighbours(*h):
            if n not in land or n < h:
                continue
            drop = abs(mean[h] - mean[n])
            if drop >= SLOPE:
                kind = "escarpment" if drop >= ESCARPMENT else "slope"
                steep[(h, n)] = steep[(n, h)] = kind
                sides.append([hex_id(*h), hex_id(*n), kind, hex_id(*min(h, n, key=mean.get))])

    # The Nile, too wide for vehicles without a bridge, and its two arms.
    for name, kind in (("Rosetta Branch", "minorRiver"), ("Damietta Branch", "minorRiver"), ("Nile", "majorRiver")):
        for line in rivers.get(name, []):
            for a, b in river(line, cells):
                if a in land and b in land:
                    sides = [s for s in sides if s[:2] != [hex_id(*a), hex_id(*b)]] + [[hex_id(*a), hex_id(*b), kind]]
                    steep[(a, b)] = steep[(b, a)] = kind

    def extra(a, b):
        return {"escarpment": 40, "majorRiver": 40, "minorRiver": 16, "slope": 8}.get(steep.get((a, b)), 0) + {"saltmarsh": 60, "desert": 12, "rough": 6}.get(terrain[b], 0)

    def lines(routes):
        seen, out = set(), []
        for route in routes:
            for a, b in zip(route, route[1:]):
                p = path(places[a], places[b], land, extra)
                for x, y in zip(p, p[1:]):
                    if (x, y) not in seen and (y, x) not in seen:
                        seen.add((x, y))
                        out.append([hex_id(*x), hex_id(*y)])
        return out

    roads, tracks, rails = lines([COAST_ROAD, JEBEL_ROAD]), lines(TRACKS), lines([RAILWAY])
    laid = {frozenset(x) for x in roads}
    tracks = [x for x in tracks if frozenset(x) not in laid]
    data = {
        "notice": "Our own work, CC BY-SA 4.0. Coast and rivers made with Natural Earth (public domain); heights from ETOPO 2022, NOAA National Centers for Environmental Information, DOI 10.25921/fd45-gt74.",
        "hexes": {hex_id(*h): t for h, t in terrain.items()}, "hexsides": sides, "roads": roads, "tracks": tracks, "railroads": rails,
        "places": [{"name": n, "hex": hex_id(*h), "kind": TOWNS[n][2]} for n, h in places.items()],
    }
    with open(target, "w", encoding="utf-8", newline="\n") as f:
        json.dump(data, f, separators=(",", ":"), ensure_ascii=False)
    count = {t: list(terrain.values()).count(t) for t in sorted(set(terrain.values()))}
    print(count, {k: sum(s[2] == k for s in sides) for k in ("escarpment", "slope")}, len(roads), "road steps;", {n: hex_id(*h) for n, h in places.items()})

    if picture:
        from PIL import Image, ImageDraw, ImageFont
        S = 14
        at = lambda c, r: ((c + (0 if r % 2 else 0.5)) * S, (ROWS - r) * S * 0.866 + S)
        im = Image.new("RGB", (int((COLS + 2) * S), int((ROWS + 1) * S * 0.866 + S)), "#cfe0e6")
        d = ImageDraw.Draw(im)
        for h, t in terrain.items():
            x, y = at(*h)
            pts = [(x + S / math.sqrt(3) * math.sin(math.radians(60 * k)), y + S / math.sqrt(3) * math.cos(math.radians(60 * k))) for k in range(6)]
            d.polygon(pts, fill={"sea": "#9cc3d5", "clear": "#ecd9a8", "delta": "#a9c47f", "rough": "#c9a56a", "gravel": "#dcc48e", "desert": "#f3e3a2", "saltmarsh": "#b9c0b0"}[t], outline="#00000022" if t == "sea" else "#cdb98a")
        back = {hex_id(*h): h for h in cells}
        for a, b, kind, *_ in sides:
            (x0, y0), (x1, y1) = at(*back[a]), at(*back[b])
            mx, my, ux, uy = (x0 + x1) / 2, (y0 + y1) / 2, -(y1 - y0) / S, (x1 - x0) / S
            d.line([mx - ux * 4, my - uy * 4, mx + ux * 4, my + uy * 4], fill={"escarpment": "#5b2d0e", "slope": "#b0834a"}.get(kind, "#2b5677"), width=2 if kind == "slope" else 3)
        for some, colour, width in ((tracks, "#8a6a4a", 1), (rails, "#333333", 2), (roads, "#8a3b22", 3)):
            for a, b in some:
                d.line([at(*back[a]), at(*back[b])], fill=colour, width=width)
        font = ImageFont.truetype("arialbd.ttf", 17)
        for n, h in places.items():
            x, y = at(*h)
            d.ellipse([x - 5, y - 5, x + 5, y + 5], fill="#222")
            d.text((x + 8, y + 4), n, fill="#111", font=font, stroke_width=2, stroke_fill="#ffffffcc")
        im.save(picture)


main(*sys.argv[1:4])
