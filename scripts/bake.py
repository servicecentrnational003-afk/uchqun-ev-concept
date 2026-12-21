"""Bake OpenStreetMap extracts (data/raw/*.json) into compact binaries for the site.

Coordinates: local metres around (LAT0, LON0); x east, y north. Stored as int16 in 0.5 m units.
  data/roads.bin      'UQR1' u32 nNodes, u32 nEdges, nodes int16[2n], edges (u32 a, u32 b, u8 cls)
  data/buildings.bin  'UQB1' u32 count, then per building: u16 nPts, u16 height_dm, int16[2*nPts]
  data/water.bin      'UQW1' u32 nLines, per line: u8 kind (0 canal,1 river,2 area), u16 n, int16[2n]
  data/metro.json     [{x,y,uz,ru,en}]
"""
import json, math, struct, hashlib, os

ROOT = os.path.join(os.path.dirname(__file__), '..', 'data')
RAW = os.path.join(ROOT, 'raw')
LAT0, LON0 = 41.3125, 69.265
KX = math.cos(math.radians(LAT0)) * 111320.0
KY = 110540.0
Q = 2.0  # units per metre

def xy(p):
    return ((p['lon'] - LON0) * KX, (p['lat'] - LAT0) * KY)

def q(v):
    return max(-32767, min(32767, int(round(v * Q))))

def load(name):
    with open(os.path.join(RAW, name), encoding='utf-8') as f:
        return json.load(f)['elements']

def h01(s):
    return int(hashlib.md5(str(s).encode()).hexdigest()[:8], 16) / 0xffffffff

# ---------------- roads ----------------
CLS = {'motorway': 0, 'trunk': 0, 'motorway_link': 1, 'trunk_link': 1, 'primary': 1, 'primary_link': 2,
       'secondary': 2, 'secondary_link': 2, 'tertiary': 2, 'tertiary_link': 3,
       'unclassified': 3, 'residential': 3, 'living_street': 3}
nodes, nid, edges, seen = [], {}, [], set()
for w in load('roads.json'):
    c = CLS.get(w['tags'].get('highway'))
    if c is None or 'geometry' not in w:
        continue
    ids = w['nodes']
    for i, (n, g) in enumerate(zip(ids, w['geometry'])):
        if n not in nid:
            nid[n] = len(nodes)
            nodes.append(xy(g))
        if i:
            a, b = nid[ids[i - 1]], nid[n]
            k = (min(a, b), max(a, b))
            if a != b and k not in seen:
                seen.add(k)
                edges.append((a, b, c))
with open(os.path.join(ROOT, 'roads.bin'), 'wb') as f:
    f.write(b'UQR1' + struct.pack('<II', len(nodes), len(edges)))
    f.write(b''.join(struct.pack('<hh', q(x), q(y)) for x, y in nodes))
    f.write(b''.join(struct.pack('<IIB', a, b, c) for a, b, c in edges))
print('roads', len(nodes), 'nodes', len(edges), 'edges')

# ---------------- buildings ----------------
def area(pts):
    s = 0
    for i in range(len(pts)):
        x1, y1 = pts[i]; x2, y2 = pts[(i + 1) % len(pts)]
        s += x1 * y2 - x2 * y1
    return s / 2

def num(v):
    try:
        return float(str(v).replace(',', '.').split(';')[0].split()[0])
    except Exception:
        return None

out, kept = [], 0
for b in load('buildings.json'):
    g = b.get('geometry')
    if not g or len(g) < 4:
        continue
    pts = [xy(p) for p in g]
    if pts[0] == pts[-1]:
        pts = pts[:-1]
    # drop near-duplicate points
    clean = [pts[0]]
    for p in pts[1:]:
        if math.dist(p, clean[-1]) > 0.6:
            clean.append(p)
    if len(clean) < 3:
        continue
    a = area(clean)
    if abs(a) < 30:
        continue
    if a < 0:
        clean.reverse()  # counter-clockwise
    t = b.get('tags', {})
    r = h01(b['id'])
    h = num(t.get('height'))
    if h is None and num(t.get('building:levels')):
        h = num(t.get('building:levels')) * 3.3 + 1
    if h is None:
        kind, A = t.get('building', 'yes'), abs(a)
        if kind in ('house', 'detached', 'garage', 'shed', 'hut'):
            h = 3.5 + r * 3
        elif kind == 'apartments' or A > 900:
            h = 14 + r * 16
        elif A > 300:
            h = 8 + r * 10
        else:
            h = 3.2 + r * 4.5
    h = max(3, min(h, 260))
    out.append(struct.pack('<HH', len(clean), int(h * 10)) + b''.join(struct.pack('<hh', q(x), q(y)) for x, y in clean))
    kept += 1
with open(os.path.join(ROOT, 'buildings.bin'), 'wb') as f:
    f.write(b'UQB1' + struct.pack('<I', kept) + b''.join(out))
print('buildings', kept)

# ---------------- water ----------------
lines = []
for w in load('water.json'):
    g = w.get('geometry')
    if not g:
        continue
    t = w['tags']
    kind = 2 if t.get('natural') == 'water' else (1 if t.get('waterway') == 'river' else 0)
    lines.append((kind, [xy(p) for p in g]))
with open(os.path.join(ROOT, 'water.bin'), 'wb') as f:
    f.write(b'UQW1' + struct.pack('<I', len(lines)))
    for kind, pts in lines:
        f.write(struct.pack('<BH', kind, len(pts)) + b''.join(struct.pack('<hh', q(x), q(y)) for x, y in pts))
print('water', len(lines))

# ---------------- metro ----------------
m = []
for n in load('metro.json'):
    x, y = xy(n); t = n.get('tags', {})
    m.append({'x': round(x, 1), 'y': round(y, 1), 'uz': t.get('name:uz') or t.get('name'),
              'ru': t.get('name:ru') or t.get('name'), 'en': t.get('name:en') or t.get('name')})
with open(os.path.join(ROOT, 'metro.json'), 'w', encoding='utf-8') as f:
    json.dump(m, f, ensure_ascii=False)
print('metro', len(m))

# ---------------- parks / green ----------------
polys = []
for w in load('parks.json'):
    g = w.get('geometry')
    if not g or len(g) < 4 or w.get('type') != 'way':
        continue
    pts = [xy(p) for p in g]
    if pts[0] != pts[-1]:
        continue
    pts = pts[:-1]
    a = area(pts)
    if abs(a) < 400:
        continue
    if a < 0:
        pts.reverse()
    polys.append(pts)
with open(os.path.join(ROOT, 'parks.bin'), 'wb') as f:
    f.write(b'UQP1' + struct.pack('<I', len(polys)))
    for pts in polys:
        f.write(struct.pack('<H', len(pts)) + b''.join(struct.pack('<hh', q(x), q(y)) for x, y in pts))
print('parks', len(polys))
