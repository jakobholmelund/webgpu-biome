# Turns scans, and stones modelled here, into the small assets that `webgpu-rocks/scanned` draws. Offline, on this Mac:
#
#   /Applications/Blender.app/Contents/MacOS/Blender -b -noaudio -P packages/rocks/tools/scanned/bake.py -- all
#   ... -- boulder log           (only these sheets; the others keep what they have)
#
# This file holds the woodland's rocks and what every group is made with. The other groups are files beside it (desert.py,
# coast.py), each with sheets, a book (<group>.json) and a list in src/scanned/<group>.ts of its own.
#
# A sheet is one square picture set (colour, normal, hollows + moss) that one or more things share. For each thing: its
# levels of detail as one packed file, and a row in catalogue.json, from which catalogue.ts is written.

import sys
sys.path.insert(0, __import__("os").path.dirname(__import__("os").path.abspath(__file__)))
from kit import *

RAW = os.path.join(HERE, "raw")
scan_maps = lambda n, strength=1: dict(colour=f"{SCANS}/{n}_diff.jpg", normal=f"{SCANS}/{n}_nor_gl.jpg" if os.path.exists(f"{SCANS}/{n}_nor_gl.jpg") else None, strength=strength)
POLY = "Poly Haven scan, CC0 1.0"
MADE = "modelled for this package; its surface from AI-generated pictures (Nano Banana via Antigravity)"
#: The common hue the stones are brought toward, so that a wood's rocks are of one kind: a warm grey.
STONE = (0.172, 0.158, 0.136)

_tiles = {}
def tile(name):
    if name not in _tiles: _tiles[name] = wrap(picture(f"{RAW}/rocks-{name}.jpg"))
    return _tiles[name]
def relief(name, fine=1.2, broad=60):
    """A height out of a picture: what is darker than round it lies deeper."""
    key = name + "^"
    if key not in _tiles:
        l = np.log(np.maximum(luma(tile(name)), 0.01))
        h = blur(l, fine) - blur(l, broad)
        _tiles[key] = np.clip(h / (h.std() * 2.5), -1.4, 1.4)
    return _tiles[key]


# --- the sources: each gives (high, how its colour is found) ----------------------------------------------------------

def skirted(m, down=0.35, inward=0.8):
    """An open scan closed under the ground: its rim drawn down and in."""
    e = np.concatenate([m.t[:, [0, 1]], m.t[:, [1, 2]], m.t[:, [2, 0]]])
    s = np.sort(e, 1)
    k, inv, n = np.unique(s[:, 0] * len(m.p) + s[:, 1], return_inverse=True, return_counts=True)
    rim = e[n[inv] == 1]
    corner = np.tile(np.arange(len(m.t)), 3)[n[inv] == 1], np.repeat([0, 1, 2], len(m.t))[n[inv] == 1]
    mid = m.p[:, :2].mean(0)
    v = np.unique(rim)
    at = np.full(len(m.p), -1); at[v] = len(m.p) + np.arange(len(v))
    low = m.p[v].copy()
    low[:, :2] = mid + (low[:, :2] - mid) * inward
    low[:, 2] = np.minimum(low[:, 2] - down * 0.5, -down)
    a, b = rim[:, 0], rim[:, 1]
    t = np.concatenate([m.t, np.stack([b, a, at[a]], 1), np.stack([b, at[a], at[b]], 1)])
    ua, ub = m.uv[corner[0], corner[1]], m.uv[corner[0], (corner[1] + 1) % 3]
    uv = np.concatenate([m.uv, np.stack([ub, ua, ua], 1), np.stack([ub, ua, ub], 1)])
    return Tri(np.concatenate([m.p, low]), t, uv)


def scanned(name, seat=0.0, scale=1.0, crop=None, skirt=True, share=0.02):
    m = read_cmesh(name).largest(share)
    lo, hi = m.p.min(0), m.p.max(0)
    m.p[:, :2] -= (lo + hi)[:2] / 2
    m.p[:, 2] -= lo[2]
    m.p *= scale
    m.p[:, 2] -= seat
    if crop is not None: m = crop(m)
    return skirted(m) if skirt else m


def ball(steps):
    bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=steps, radius=1)
    me = bpy.data.meshes.new("ball"); bm.to_mesh(me); bm.free()
    o = bpy.data.objects.new("ball", me); m = from_blender(o)
    bpy.data.objects.remove(o); bpy.data.meshes.remove(me)
    return Tri(m.p, m.t)


def chunk(dims, sides, seed, edge=14, steps=6, flat=0.0, rough=0.16):
    """
    A block of stone: a body with so many flat sides, its edges the sharper the higher `edge`. `flat`: the share of the
    sides that face up or down, as in slabs.
    """
    rng = np.random.default_rng(seed)
    n = unit(rng.normal(size=(sides, 3)))
    # (Pushed apart, or two sides fall together and a third is missing.)
    for _ in range(40):
        d = n[:, None] - n[None]
        n = unit(n + 0.04 * (d / (np.sum(d * d, -1, keepdims=True) + 0.05)).sum(1))
    k = rng.random(sides) < flat
    n[k] = unit(np.c_[rng.normal(0, 0.12, (k.sum(), 2)), np.where(rng.random(k.sum()) < 0.65, 1, -1)])
    dims = np.array(dims) / 2
    h = np.linalg.norm(n * dims, axis=1) * (1 - rough * rng.random(sides) * 2)
    b = ball(steps)
    d = unit(b.p * dims)
    r = np.maximum((np.maximum(d @ n.T, 0) / h) ** edge, 0).sum(1) ** (-1 / edge)
    b.p = d * np.minimum(r, np.linalg.norm(dims) * 1.05)[:, None]
    return b


def turned(m, yaw=0.0, tilt=0.0, toward=0.0, at=(0, 0, 0)):
    def rot(axis, a):
        x, y, z = axis; c, s = math.cos(a), math.sin(a)
        K = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
        return np.eye(3) + s * K + (1 - c) * K @ K
    R = rot((math.cos(toward), math.sin(toward), 0), tilt) @ rot((0, 0, 1), yaw)
    m.p = m.p @ R.T + np.array(at)
    return m


def facets(p, cell, seed, warp=0.35, ease=0.12):
    """Broken faces: space in ragged cells, each with a flat of its own slope. In shares of a cell, about -0.5..0.5."""
    q = p / cell + warp * np.stack([fbm(p / cell * 0.9 + 31 * k, 3, seed + 90 + k) for k in range(3)], 1)
    i = np.floor(q).astype(np.int64)
    best, second, out, other = np.full(len(p), 9.0), np.full(len(p), 9.0), np.zeros(len(p)), np.zeros(len(p))
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            for dz in (-1, 0, 1):
                c = i + np.array([dx, dy, dz])
                h = (c[:, 0] * 374761393 + c[:, 1] * 668265263 + c[:, 2] * 2147483647 + seed * 1274126177) & 0xFFFFFFFF
                h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF; h ^= h >> 16
                k = ((h * 2654435761) & 0xFFFFFFFF) ^ (h >> 7)
                at = c + np.stack([(h & 1023), (h >> 10) & 1023, (h >> 20) & 1023], 1) / 1023 * 0.8 + 0.1
                g = np.stack([(k & 1023), (k >> 10) & 1023, (k >> 20) & 1023], 1) / 1023 * 2 - 1
                d = np.linalg.norm(q - at, axis=1)
                v = ((q - at) * g).sum(1) + g[:, 0] * 0.25
                near = d < best
                other = np.where(near, out, np.where(d < second, v, other)); second = np.where(near, best, np.minimum(second, d))
                out = np.where(near, v, out); best = np.where(near, d, best)
    # (A break is steep, not a cliff: the last of the way to the next cell is a slope.)
    k = 0.5 * (1 - step(0, ease, second - best))
    return out * (1 - k) + other * k


def weathered(m, seed, picture_="gneiss", metres=0.85, swell=0.05, broken=0.09, grain=0.007, cracks=(), soften=0, bed=None):
    """
    Give a block its age: swells and hollows, faces broken off in flats large and small (more on some sides than others),
    cracks, and the relief of the picture its colour is from. `bed`: stretch the flats along the bedding, as (x, y, z).
    """
    p = m.p
    n = m.normals()
    for _ in range(soften):
        s = np.zeros_like(n)
        for k in range(3):
            for i in range(3): s[:, i] += np.bincount(m.t[:, k], n[m.t].sum(1)[:, i], len(p))
        n = unit(s)
    d = swell * fbm(p * 1.7, 4, seed)
    q = p if bed is None else p * np.array(bed)
    fresh = 0.25 + 0.75 * step(-0.25, 0.3, fbm(p * 1.1, 3, seed + 40))
    d += broken * fresh * (0.55 * facets(q, 0.52, seed + 1) + 0.24 * facets(q, 0.2, seed + 2) + 0.10 * facets(q, 0.075, seed + 3))
    for (cx, cy, cz), off, wide, deep in cracks:
        w = unit(np.array([cx, cy, cz], float))
        gap = np.abs(p @ w - off + 0.16 * fbm(p * 1.6, 5, seed + 80, 0.6))
        some = step(-0.15, 0.25, fbm(p * 1.3, 2, seed + 83))
        d -= deep * some * (1 - step(0, wide * (1 + 0.8 * noise(p * 5, seed + 81)), gap))
    d += 0.006 * fbm(p * 14, 4, seed + 50, 0.6)
    d += grain * boxed(relief(picture_), p, n, metres)
    out = Tri(p + n * d[:, None], m.t)
    out.tag = np.concatenate([p, n], 1)
    return out


def stone_colour(r, seed, picture_="gneiss", metres=0.85, stain=0.55):
    """The colour of a modelled stone, dot by dot: the picture its relief is from, stained where water runs and stands."""
    on = r["on"]
    p, n = r["tag"][on][:, :3], unit(r["tag"][on][:, 3:6])
    c = boxed(tile(picture_), p, n, metres)
    fine = boxed(luma(tile("micro")), p, n, metres * 0.31)
    c = c * (0.55 + 0.45 * fine / fine.mean())[:, None]
    # Algae: dark, in the hollows, and in streaks down from them. A lichen bloom on what is dry and open.
    hollow = 1 - np.clip(r["ao"][on], 0, 1)
    streak = fbm(p * np.array([5.0, 5.0, 0.7]), 4, seed + 7)
    dark = np.clip(step(0.05, 0.65, hollow) * 0.75 + step(0.02, 0.45, streak) * step(-0.2, 0.7, 1 - np.abs(n[:, 2])) * 0.55, 0, 1) * stain
    c = c * (1 - dark[:, None] * np.array([0.62, 0.58, 0.64]))
    pale = step(0.1, 0.5, fbm(p * 1.9, 4, seed + 9)) * step(0.0, 0.8, n[:, 2]) * 0.22
    c = c * (1 + pale[:, None])
    out = np.zeros_like(r["place"]); out[on] = c
    return out


# --- the things -------------------------------------------------------------------------------------------------------

def rugged():
    m = scanned("boulder_01", seat=0.14)
    return dict(high=m, scan=scan_maps("boulder_01"), grade=dict(mean=0.13, chroma=0.55, hue=STONE, toward=0.55, contrast=1.2), credit=POLY + ' ("Boulder 01")')

def erratic():
    # A big block the ice left: flat-sided, its edges worn, one long crack across it.
    m = turned(chunk((2.6, 1.9, 1.85), 11, 8, edge=17, steps=9, rough=0.2), 0.3, 0.16, 0.4, (0, 0, 0.55))
    m = weathered(m, 3, swell=0.06, broken=0.17, cracks=[((0.75, 0.45, 0.3), 0.32, 0.012, 0.035)])
    return dict(high=m, colour=lambda r: stone_colour(r, 3), grade=dict(mean=0.13, chroma=1.0, hue=STONE, toward=0.15, contrast=1.15), credit=MADE)

def slabs():
    # Bedrock coming through the turf: broken plates of one bed, dipping the same way.
    parts = [
        turned(chunk((2.5, 1.7, 0.62), 13, 21, edge=26, steps=7, flat=0.3, rough=0.12), 0.2, at=(-0.35, 0.1, 0.02)),
        turned(chunk((1.7, 1.35, 0.6), 12, 22, edge=26, steps=7, flat=0.3, rough=0.12), 1.1, at=(0.95, -0.55, -0.1)),
        turned(chunk((1.25, 0.95, 0.5), 12, 25, edge=26, steps=7, flat=0.3, rough=0.14), 2.0, at=(-0.5, 0.35, 0.36)),
        turned(chunk((0.8, 0.6, 0.4), 11, 27, edge=20, steps=6, flat=0.2), 0.6, at=(0.75, 0.75, -0.02)),
    ]
    m = join(parts)
    m = turned(m, 0, 0.13, 0.7)
    m = remesh(m, 0.007)
    m = weathered(m, 31, swell=0.04, broken=0.12, soften=6, bed=(1, 1, 3.2), cracks=[((1, 0.2, 0.1), 0.1, 0.012, 0.045), ((0.3, 1, 0.0), -0.12, 0.01, 0.035)])
    return dict(high=m, colour=lambda r: stone_colour(r, 31), grade=dict(mean=0.13, chroma=1.0, hue=STONE, toward=0.15, contrast=1.15), credit=MADE, wear=0.88)

def flush(m, way, off):
    """What stands past a plane pressed flat onto it: a cut face."""
    w = unit(np.array(way, float)); m.p = m.p - np.maximum(0, m.p @ w - off)[:, None] * w
    return m

def split():
    # Frost has opened a block along a joint, and its halves have leaned apart.
    way = (0.93, 0.34, 0.0); body = lambda: chunk((2.7, 1.75, 1.75), 12, 64, edge=18, steps=7, rough=0.18)
    a = flush(body(), way, 0.10); b = flush(body(), tuple(-x for x in way), -0.16)
    b = turned(b, 0.05, 0.13, math.atan2(0.34, 0.93) + math.pi / 2, (0.02, 0.0, -0.10))
    m = remesh(join([a, b]), 0.0085)
    m = turned(m, 0.4, 0.05, 1.0, (0, 0, 0.55))
    m = weathered(m, 61, swell=0.05, broken=0.13, soften=4, cracks=[((0.2, 0.9, 0.35), 0.28, 0.011, 0.03)])
    return dict(high=m, colour=lambda r: stone_colour(r, 61), grade=dict(mean=0.125, chroma=1.0, hue=STONE, toward=0.15, contrast=1.15), credit=MADE)

def block(seed, dims, sides, edge, up, tilt, flat=0.1, rough=0.17, broken=0.1, swell=0.04, bed=None, cracks=(), steps=7, metres=0.62, wear=1.0):
    """A stone a person could just not lift."""
    def make():
        m = turned(chunk(dims, sides, seed, edge=edge, steps=steps, rough=rough, flat=flat), seed * 0.7, tilt, seed * 1.3, (0, 0, up))
        m = weathered(m, seed, metres=metres, swell=swell, broken=broken, bed=bed, cracks=cracks, grain=0.005)
        return dict(high=m, colour=lambda r: stone_colour(r, seed, metres=metres), grade=dict(mean=0.13, chroma=1.0, hue=STONE, toward=0.15, contrast=1.15), credit=MADE, wear=wear)
    return make

def log():
    m = scanned("dead_tree_trunk", seat=0.05, skirt=False)
    return dict(high=m, scan=scan_maps("dead_tree_trunk"), grade=dict(mean=0.115, chroma=0.9), credit=POLY + ' ("Dead Tree Trunk")', stuff="wood", wear=0.72)

def stones(count, spread, sizes, seed, sunk=0.35, steps=5, wear=0.3):
    """Loose rounded stones lying side by side, each with the skin of one of sixteen photographed ones."""
    def make():
        rng = np.random.default_rng(seed)
        put, parts = [], []
        for i in range(count):
            for _ in range(200):
                s = sizes[0] + (sizes[1] - sizes[0]) * rng.random() ** 2.2
                a, r = rng.random() * 2 * math.pi, spread * math.sqrt(rng.random())
                x, y = r * math.cos(a), r * math.sin(a) * 0.8
                if all(math.hypot(x - q[0], y - q[1]) > (s + q[2]) * 0.52 for q in put): break
            else: continue
            put.append((x, y, s))
            m = chunk((s, s * (0.68 + 0.24 * rng.random()), s * (0.46 + 0.22 * rng.random())), int(9 + 6 * rng.random()), int(rng.integers(1 << 30)), edge=3.6 + 3 * rng.random(), steps=steps, rough=0.12)
            tall = np.ptp(m.p[:, 2])
            d = unit(m.p)
            # (From above onto a disc, evenly: the photograph's middle goes on the stone's top.)
            rho = np.sqrt(np.maximum(0, 1 - np.abs(d[:, 2]))) * 0.86
            e = d[:, :2] / np.maximum(np.linalg.norm(d[:, :2], axis=1, keepdims=True), EPS) * rho[:, None]
            which = int(rng.integers(16))
            m.tag = np.c_[e, np.full(len(d), which + 0.5)]
            n = m.normals()
            m.p = m.p + n * (s * 0.016 * fbm(m.p / s * 3, 3, which + i) + s * 0.009 * cobble(e, which, True))[:, None]
            m = turned(m, rng.random() * 6.28, 0.25 * rng.random(), rng.random() * 6.28, (x, y, tall * (0.5 - sunk) + 0.0))
            parts.append(m.keep((m.p[:, 2] > -0.24 * tall)[m.t].all(1)))
        m = join(parts)
        def colour(r):
            on = r["on"]; out = np.zeros_like(r["place"]); t = r["tag"][on]
            c = np.zeros((len(t), 3))
            for k in range(16):
                at = np.floor(t[:, 2]).astype(int) == k
                if at.any(): c[at] = cobble(t[at][:, :2], k)
            out[on] = c
            return out
        return dict(high=m, colour=colour, grade=dict(mean=0.17, chroma=0.62, hue=STONE, toward=0.18), credit=MADE, whole=True, wear=wear)
    return make

_cobbles = None
def cobble(e, k, height=False):
    """The `k`th photographed stone at `e`, a place on the unit disc."""
    global _cobbles
    if _cobbles is None:
        a = picture(f"{RAW}/rocks-cobbles.jpg")
        key = (a[..., 1] < 0.35 * np.minimum(a[..., 0], a[..., 2])) & (np.minimum(a[..., 0], a[..., 2]) > 0.25)
        _cobbles = []
        s = a.shape[0] // 4
        for j in range(4):
            for i in range(4):
                c, m = a[j * s:(j + 1) * s, i * s:(i + 1) * s], ~key[j * s:(j + 1) * s, i * s:(i + 1) * s]
                yy, xx = np.nonzero(m)
                cy, cx, r = yy.mean(), xx.mean(), math.sqrt(m.sum() / math.pi)
                l = np.log(np.maximum(luma(c), 0.01)); l = np.where(m, l, l[m].mean())
                h = blur(l, 1.0) - blur(l, 14)
                # (The photograph is darker toward the stone's rim: evened out.)
                rim = np.hypot(*np.meshgrid((np.arange(s) - cx) / r, (np.arange(s) - cy) / r)) if False else np.hypot((np.arange(s)[None] - cx) / r, (np.arange(s)[:, None] - cy) / r)
                k_ = np.polyfit(np.minimum(rim[m], 1), l[m], 3); fit = np.polyval(k_, np.minimum(rim, 1))
                _cobbles.append((c * np.exp(-(fit - fit[m].mean()))[..., None], np.clip(h / (h[m].std() * 2.5), -1.5, 1.5), cx, cy, r, s))
    c, h, cx, cy, r, s = _cobbles[k]
    a = h if height else c
    return look(a, (cx + e[:, 0] * r + 0.5) / s, (cy + e[:, 1] * r + 0.5) / s)


def checks(t):
    """The long cracks that dry wood opens along its grain, 0..1, by place on it in metres."""
    p = np.c_[t[:, 0] * 15, t[:, 1] * 0.9, np.zeros(len(t))]; wob = 0.25 * fbm(p * np.array([1, 6, 1]), 2, 91)
    a_, b_ = np.abs(noise(p + wob[:, None], 92)), np.abs(noise(p * 2.3 + wob[:, None], 93))
    some = step(-0.15, 0.3, fbm(p * 0.5, 2, 94))
    return np.clip((1 - step(0.0, 0.085, a_)) * some + 0.55 * (1 - step(0.0, 0.10, b_)) * step(0.0, 0.4, fbm(p * 0.7, 2, 95)), 0, 1)

def tube(points, radii, seed, sides=36, per=0.012, tile_=0.3, deep=0.0016, lumps=((30, 0.10), (9, 0.05)), shape=None, bare=0.0, torn=0.0, ease=3):
    """
    A length of branch or trunk along `points`, its bark's place kept: metres round, metres along, and 1 where it is bare
    or broken wood. `shape(angle, metres along)`: times its radius. `bare`: how much of the bark has come off. `torn`: broken across, and how much
    higher one side stands than the other, in radii. `ease`: rounds over which its kinks are smoothed.
    """
    p, r = np.array(points, float), np.array(radii, float)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))]
    n = max(8, int(s[-1] / per))
    x = np.linspace(0, s[-1], n)
    c = np.stack([np.interp(x, s, p[:, k]) for k in range(3)], 1)
    # (Its kinks a little eased, as wood grows.)
    for _ in range(ease): c[1:-1] = (c[:-2] + 2 * c[1:-1] + c[2:]) / 4
    R = np.interp(x, s, r)
    d = unit(np.gradient(c, axis=0))
    side = unit(np.cross(d, [0.13, 0.21, 1.0])); up = np.cross(side, d)
    a = np.linspace(0, 2 * math.pi, sides + 1)
    ring = c[:, None] + R[:, None, None] * (np.cos(a)[None, :, None] * side[:, None] + np.sin(a)[None, :, None] * up[:, None])
    q = ring.reshape(-1, 3)
    rough = 1 + sum(a_ * fbm(q * k_, 3, seed + 5 * j) for j, (k_, a_) in enumerate(lumps))
    if shape is not None: rough = rough * shape(np.tile(a, n), np.repeat(x, sides + 1))
    base = np.repeat(c, sides + 1, 0)
    q = base + (q - base) * rough[:, None]
    # (The seam's two rows are one place.)
    grid = np.arange(n * (sides + 1)).reshape(n, sides + 1)
    q[grid[:, -1]] = q[grid[:, 0]]
    around = (a[None] * R[:, None]).ravel()
    off = step(0.0, 0.07, fbm(q * np.array([2.1, 2.1, 2.1]), 4, seed + 60) + bare - 0.5) if bare else np.zeros(len(q))
    off[grid[:, -1]] = off[grid[:, 0]]
    tag = np.c_[around, np.repeat(x, sides + 1), off]
    crack = look(relief("bark", 1.0, 40), tag[:, 0] / tile_, tag[:, 1] / tile_)
    streak = fbm(np.c_[tag[:, 0] * 70, tag[:, 1] * 4, np.zeros(len(q))], 3, seed + 61)
    split_ = checks(tag)
    q = q + unit(q - base) * ((deep * crack * (1 - off) - (0.012 if deep > 0.006 else 0.003) * split_ * off + deep * (0.35 * streak - 0.9) * off) * np.minimum(1, np.repeat(R, sides + 1) / 0.012))[:, None]
    i = grid[:-1, :-1].ravel()
    t = np.concatenate([np.c_[i, i + 1, i + sides + 2], np.c_[i, i + sides + 2, i + sides + 1]])
    parts_p, parts_t, parts_tag = [q], [t], [tag]
    # Its map: the bark slit open along it and cut into lengths, each a strip; the broken ends discs.
    row, col = np.divmod(i, sides + 1)
    cut = max(1, int(round(0.42 / per))); cuts = max(1, round((n - 1) / cut)); cut = math.ceil((n - 1) / cuts)
    piece, wide = row // cut, 2 * math.pi * R.max()
    at = lambda dc, dr: np.c_[(col + dc) / sides * wide, x[row + dr] - x[piece * cut]]
    uv = [np.concatenate([np.stack([at(0, 0), at(1, 0), at(1, 1)], 1), np.stack([at(0, 0), at(1, 1), at(0, 1)], 1)])]
    of = [np.tile(piece, 2)]
    sizes = [(wide, x[min(n - 1, (k + 1) * cut)] - x[k * cut]) for k in range(piece.max() + 1)]
    k = len(q)
    rng = np.random.default_rng(seed)
    for end, way in ((0, -1), (n - 1, 1)):
        rim = q[grid[end]]
        # Broken across: splinters round a hollow middle.
        if torn:
            # Broken slantwise, long splinters standing on the high side, none like the next.
            turn_ = a[:-1]; lean = (0.5 + 0.5 * np.cos(turn_ - rng.random() * 6.28)) ** 1.5
            teeth = torn * lean + 0.12 * fbm(np.c_[np.cos(turn_), np.sin(turn_), np.full(sides, end * 0.37)] * 2.4, 3, seed + 70)
            for _ in range(34):
                mid_, half_, high_ = rng.random() * 6.28, 0.07 + 0.2 * rng.random() ** 2, 0.1 + 0.85 * rng.random() ** 2.5
                d_ = (turn_ - mid_ + math.pi) % (2 * math.pi) - math.pi
                d_ = np.where(d_ < 0, d_ / (half_ * 0.5), d_ / half_)
                teeth = np.maximum(teeth, (torn * np.interp(mid_, turn_, lean) * 0.85 + high_ * (0.35 + 0.65 * np.interp(mid_, turn_, lean))) * np.maximum(0, 1 - np.abs(d_)) ** 0.8)
            teeth = R[end] * np.maximum(teeth, 0.02)
        else: teeth = R[end] * 1.6 * rng.random(sides) ** 2
        teeth = np.r_[teeth, teeth[0]]
        ring_ = lambda share, up_: rim * share + c[end] * (1 - share) + d[end] * way * up_[:, None]
        rings = [rim, ring_(0.95, teeth + 0.002)]
        if torn: rings += [ring_(0.74, teeth * 0.75), ring_(0.5, teeth * 0.1 - R[end] * 0.5)]
        mid = c[end] + d[end] * way * R[end] * (-0.62 if torn else 0.2)
        parts_p += rings + [mid[None]]
        f, m_ = [], len(rings)
        for j in range(m_ - 1):
            g0, g1 = k + j * (sides + 1) + np.arange(sides), k + (j + 1) * (sides + 1) + np.arange(sides)
            f += [np.c_[g0, g0 + 1, g1 + 1], np.c_[g0, g1 + 1, g1]]
        f = np.concatenate(f + [np.c_[g1, g1 + 1, np.full(sides, k + m_ * (sides + 1))]])
        parts_t.append(f if way > 0 else f[:, ::-1])
        wide_ = np.linalg.norm(rim - c[end], axis=1).max()
        disc = lambda r_: np.c_[np.cos(a), np.sin(a)] * r_ * wide_ + 1.5 * wide_
        flat = np.concatenate([disc(1.5 - 1.1 * j / m_) for j in range(m_)] + [np.full((1, 2), 1.5 * wide_)])[f - k]
        uv.append(flat if way > 0 else flat[:, ::-1]); of.append(np.full(len(f), len(sizes))); sizes.append((3 * wide_, 3 * wide_))
        far_ = np.concatenate([np.full(sides + 1, x[end] + way * 0.03 * j) for j in range(m_)] + [[x[end]]])
        parts_tag.append(np.c_[np.r_[np.tile(around[grid[end]], m_), 0], far_, np.r_[np.zeros(sides + 1), np.ones((m_ - 1) * (sides + 1) + 1)]])
        k += m_ * (sides + 1) + 1
    # (Wound so, all of it faces in: turned over.)
    out = Tri(np.concatenate(parts_p), np.concatenate(parts_t)[:, ::-1], np.concatenate(uv)[:, ::-1], np.concatenate(parts_tag))
    out.of, out.sizes = np.concatenate(of), sizes
    return out


def packed(parts, gap=0.0035, wider=1):
    """Pieces with maps in metres, laid in rows on one sheet, `wider` times as wide as high: the smallest it goes into."""
    of, sizes = [], []
    for m in parts: of.append(m.of + len(sizes)); sizes += m.sizes
    of, sizes = np.concatenate(of), np.array(sizes)
    turn = sizes[:, 1] < sizes[:, 0]
    w, h = np.where(turn, sizes[:, 1], sizes[:, 0]), np.where(turn, sizes[:, 0], sizes[:, 1])
    order = np.argsort(-h)
    def lay(side):
        g = gap * side / 0.6; x, y, tall, at = g, g, 0, np.zeros((len(w), 2))
        for k in order:
            if x + w[k] + g > side * wider: x, y, tall = g, y + tall + g, 0
            at[k] = x, y; x += w[k] + g; tall = max(tall, h[k])
        return at, y + tall + g, g
    lo, hi = max(h.max(), w.max() / wider), 8.0
    for _ in range(40):
        s = (lo + hi) / 2
        if lay(s)[1] <= s: hi = s
        else: lo = s
    at = lay(hi)[0]
    p, t, tag, uv, n = [], [], [], [], 0
    for m in parts: p.append(m.p); t.append(m.t + n); tag.append(m.tag); uv.append(m.uv); n += len(m.p)
    uv = np.concatenate(uv)
    uv = np.where(turn[of][:, None, None], uv[..., ::-1], uv) + at[of][:, None]
    print(f"  map: {len(w)} strips, {(w * h).sum() / hi ** 2 / wider * 100:.0f}% of the sheet used, {hi * 1000:.0f} mm across it", flush=True)
    return Tri(np.concatenate(p), np.concatenate(t), uv / hi / np.array([wider, 1]), np.concatenate(tag))


def branch(seed, long, thick, forks):
    """A fallen branch: crooked, tapering, broken at both ends, with side branches, most of them snapped short."""
    def make():
        rng = np.random.default_rng(seed)
        parts = []
        def grow(at, way, length, r0, depth, k):
            n = max(3, int(length / 0.16))
            pts, d = [np.array(at, float)], np.array(way, float)
            for i in range(n):
                d = unit(d + rng.normal(0, 0.17, 3) * np.array([1, 1, 0.35]) + np.array([0, 0, -0.35 * max(0, pts[-1][2] - r0) - 0.6 * min(0, pts[-1][2] - r0 * 0.6)]))
                pts.append(pts[-1] + d * length / n * (0.8 + 0.4 * rng.random()))
            pts = np.array(pts)
            taper = np.linspace(1, 0.45 if depth == 0 else 0.35, len(pts))
            knots = 1 + 0.12 * rng.random(len(pts))
            parts.append(tube(pts, r0 * taper * knots, seed * 10 + k, sides=36 if depth == 0 else 20, per=0.01))
            if depth < 2:
                for j in range(forks[depth]):
                    i = int(rng.integers(max(1, len(pts) // 5), len(pts) - 1))
                    here = unit(pts[min(i + 1, len(pts) - 1)] - pts[i - 1])
                    s = unit(np.cross(here, [0, 0, 1.0])) * (1 if j % 2 else -1)
                    out = unit(here * (0.7 + 0.5 * rng.random()) + s * (0.7 + 0.4 * rng.random()) + np.array([0, 0, 0.5 * rng.random() - 0.05]))
                    snapped = rng.random() < 0.45
                    ln = length * (0.06 + 0.08 * rng.random() if snapped else 0.25 + 0.3 * rng.random())
                    grow(pts[i], out, ln, r0 * taper[i] * (0.4 + 0.2 * rng.random()), depth + 1, k * 7 + j + 1)
        grow((-long / 2, 0, thick * 0.6), (1, 0.05, 0.02), long, thick, 0, 1)
        m = packed(parts)
        m.p[:, 1] -= (m.p[:, 1].min() + m.p[:, 1].max()) / 2
        def colour(r):
            on = r["on"]; out = np.zeros_like(r["place"]); t = r["tag"][on]
            bark = look(tile("bark"), t[:, 0] / 0.3, t[:, 1] / 0.3)
            wood = np.array([0.30, 0.215, 0.13]) * (0.75 + 0.5 * np.random.default_rng(1).random(len(t)))[:, None]
            out[on] = bark * (1 - t[:, 2:3]) + wood * t[:, 2:3]
            return out
        return dict(high=m, colour=colour, grade=dict(mean=0.125, chroma=0.85), credit=MADE, stuff="wood", mapped=True, wear=0.35)
    return make


def barked(r, tile_):
    """The colour of bark, and of bare wood: grey where the weather has had it, brown where it is torn."""
    on = r["on"]; out = np.zeros_like(r["place"]); t = r["tag"][on]; p = r["place"][on]
    bark = look(tile("bark"), t[:, 0] / tile_, t[:, 1] / tile_)
    hair = lambda k_, l_, n_: fbm(np.c_[t[:, 0] * k_, t[:, 1] * l_, np.zeros(len(t))], 4, n_)
    fine = np.clip(0.95 + 0.75 * hair(120, 4, 3) + 0.55 * hair(34, 1.6, 4), 0.35, 1.7) * (1 - 0.8 * checks(t))
    grey = np.clip(0.55 + 0.9 * fbm(p * 1.7, 3, 8) + 0.5 * hair(9, 0.9, 6), 0, 1)
    wood = (np.array([0.20, 0.118, 0.06]) * (1 - grey[:, None]) + np.array([0.25, 0.225, 0.19]) * grey[:, None]) * fine[:, None]
    # (Its foot dark with damp and algae.)
    foot = np.exp(-np.maximum(p[:, 2], 0) / 0.22)[:, None] * np.clip(0.55 + 0.7 * fbm(p * 3.1, 3, 9), 0, 1)[:, None]
    wood = wood * (1 - 0.5 * foot) + np.array([0.035, 0.045, 0.02]) * 0.5 * foot
    bark = bark * np.array([0.60, 0.54, 0.46])
    f = np.clip(t[:, 2:3], 0, 1)
    out[on] = bark * (1 - f) + wood * f
    return out

def stubs(on_, count, seed, thick, long):
    """Side branches, snapped: (points, radii) on a trunk given as points."""
    rng = np.random.default_rng(seed); out = []; p = np.array(on_, float)
    for k in range(count):
        i = int(rng.integers(1, len(p) - 1)); along = unit(p[i + 1] - p[i - 1]); side = unit(np.cross(along, unit(rng.normal(size=3)))); way = unit(side + along * (0.35 + 0.4 * rng.random()))
        l = long * (0.35 + rng.random()); r = thick * (0.6 + 0.6 * rng.random()); q = [p[i]]
        for _ in range(5): way = unit(way + rng.normal(0, 0.13, 3)); q.append(q[-1] + way * l / 5)
        out.append((q, np.linspace(r, r * 0.6, 6)))
    return out

def trunk_down():
    # A trunk that fell a few winters ago: bark coming off it, both ends torn, the stubs of its boughs.
    rng = np.random.default_rng(5); x = np.linspace(-2.1, 2.1, 9)
    p = np.c_[x, 0.10 * np.sin(x * 0.9 + 0.4), 0.17 + 0.04 * np.sin(x * 0.7)]
    side = dict(tile_=0.62, deep=0.010, lumps=((7, 0.05), (2.2, 0.09)), torn=0.9, ease=500)
    parts = [tube(p, np.linspace(0.27, 0.19, 9), 81, sides=170, per=0.0085, bare=0.42, **side)]
    parts += [tube(q, r, 90 + k, sides=48, per=0.009, tile_=0.4, deep=0.004, bare=0.5) for k, (q, r) in enumerate(stubs(p, 5, 12, 0.055, 0.42))]
    return dict(high=packed(parts, wider=2), colour=lambda r: barked(r, 0.62), grade=dict(mean=0.115, chroma=0.9, contrast=1.1), credit=MADE, stuff="wood", mapped=True, wear=0.85)

def snag():
    # What is left standing of a dead tree: snapped over a man's head, one side torn higher, leaning a little, its roots showing.
    p = np.array([(0, 0, -0.22), (0.0, 0.01, 0.0), (0.03, 0.03, 0.5), (0.10, 0.03, 1.0), (0.14, -0.02, 1.5), (0.24, -0.05, 1.95)])
    def shape(a, x):
        z = x - 0.22
        fin = np.maximum(0, np.cos(2.5 * a + 0.5 + 0.35 * np.sin(2 * a))) ** 2 * 0.75 + np.maximum(0, np.cos(1.5 * a - 0.8)) ** 3 * 0.35
        # (Old boughs' collars swell it here and there, and it is not round.)
        knot = sum(h_ * np.exp(-((z - z_) / 0.09) ** 2 - ((((a - a_ + math.pi) % (2 * math.pi)) - math.pi) / 0.5) ** 2) for z_, a_, h_ in ((0.72, 1.1, 0.28), (1.18, 3.9, 0.34), (1.52, 5.6, 0.25), (0.95, 5.0, 0.2)))
        return 1 + np.exp(-np.maximum(z, 0) / 0.2) * (0.12 + 1.15 * fin) * (1 - 0.25 * np.clip(-z / 0.2, 0, 1)) + 0.07 * np.exp(-np.maximum(z, 0) / 1.4) * np.cos(5 * a + 1) + 0.05 * np.cos(2 * a + z) + knot
    parts = [tube(p, [0.27, 0.25, 0.21, 0.19, 0.175, 0.15], 83, sides=190, per=0.0085, tile_=0.62, deep=0.012, lumps=((7, 0.05), (2.4, 0.10)), shape=shape, bare=0.34, torn=2.3, ease=300)]
    parts += [tube(q, r, 70 + k, sides=48, per=0.009, tile_=0.4, deep=0.004, bare=0.6) for k, (q, r) in enumerate(stubs(p[2:], 3, 21, 0.036, 0.34))]
    return dict(high=packed(parts, wider=2), colour=lambda r: barked(r, 0.62), grade=dict(mean=0.095, chroma=0.95, contrast=1.15), credit=MADE, stuff="wood", mapped=True, wear=0.95)


def stump():
    # An old stump: the tree broke off at the knee, its heart has gone, and its roots run out over the ground.
    rng = np.random.default_rng(9)
    p = np.array([(0, 0, -0.16), (0, 0, 0.0), (0.005, 0.01, 0.15), (0.015, 0.01, 0.3), (0.02, 0.0, 0.42)])
    roots = [(k / 7 * 6.28 + 0.5 * rng.random(), 0.15 + 0.13 * rng.random(), 0.5 + 0.95 * rng.random()) for k in range(7)]
    def shape(a, x):
        z = np.maximum(x - 0.16, -0.03); fin = 0
        for a_, w_, h_ in roots:
            d_ = ((a - a_ - 0.5 * (0.2 - z) * (1 if h_ > 1 else -1) + math.pi) % (2 * math.pi)) - math.pi
            fin = np.maximum(fin, h_ * np.exp(-(d_ / (w_ * (1 + 2.2 * np.maximum(z, 0)))) ** 2))
        return 1 + np.exp(-(z + 0.03) / 0.12) * (0.08 + 1.05 * fin) + np.exp(-np.maximum(z, 0) / 0.35) * 0.16 * fin + 0.05 * np.cos(2 * a + 1)
    parts = [tube(p, [0.33, 0.31, 0.275, 0.255, 0.245], 84, sides=300, per=0.006, tile_=0.62, deep=0.012, lumps=((8, 0.05), (2.6, 0.08)), shape=shape, bare=0.3, torn=0.55, ease=60)]
    return dict(high=packed(parts), colour=lambda r: barked(r, 0.62), grade=dict(mean=0.095, chroma=0.95, contrast=1.15), credit=MADE, stuff="wood", mapped=True, wear=0.72)


#: sheet: (side in dots, [(thing, source, x, y, w, h in shares of the sheet, triangles by level, how far the first may lie from the scan (m), map)])
FULL = (0, 0, 1, 1)
SHEETS = {
    "boulder": (1024, [("boulderRugged", rugged, FULL, (12000, 3500, 900, 220), 0.03, {})]),
    "blocks": (1024, [
        ("stoneAngular", block(41, (1.15, 0.85, 0.85), 10, 24, 0.24, 0.3, broken=0.13), (0, 0, .5, .5), (6000, 2000, 600, 160), 0.03, {}), ("stoneRound", block(42, (1.05, 0.9, 0.66), 15, 7, 0.17, 0.15, broken=0.035, swell=0.05), (.5, 0, .5, .5), (5000, 1700, 500, 140), 0.03, {}),
        ("stoneSlab", block(43, (1.3, 0.92, 0.36), 12, 26, 0.1, 0.16, flat=0.35, broken=0.09, bed=(1, 1, 3), wear=0.68), (0, .5, .5, .5), (6000, 2000, 600, 160), 0.03, {}), ("stoneTall", block(44, (0.74, 0.62, 1.3), 10, 22, 0.32, 0.16, broken=0.12, cracks=[((0.5, 0.2, 0.7), 0.12, 0.009, 0.025)]), (.5, .5, .5, .5), (6000, 2000, 600, 160), 0.03, {})]),
    "split": (1024, [("boulderSplit", split, FULL, (13000, 4000, 1000, 240), 0.03, {})]),
    "erratic": (1024, [("boulderErratic", erratic, FULL, (12000, 3500, 900, 220), 0.03, {})]),
    "slabs": (1024, [("outcropSlabs", slabs, FULL, (13000, 4000, 1000, 240), 0.03, {})]),
    "log": (1024, [("fallenLog", log, FULL, (9000, 2800, 800, 200), 0.02, dict(split=(0, 3)))]),
    "stump": (1024, [("stump", stump, FULL, (11000, 3500, 900, 220), 0.02, {})]),
    "trunks": (1024, [("trunkDown", trunk_down, (0, 0, 1, .5), (12000, 3800, 1000, 240), 0.03, {}), ("snag", snag, (0, .5, 1, .5), (11000, 3500, 900, 220), 0.03, {})]),
    "small": (1024, [
        ("cobbles", stones(11, 0.42, (0.09, 0.24), 4), (0, 0, .5, .5), (3000, 1100, 330, 90), 0.006, {}), ("pebbles", stones(34, 0.34, (0.022, 0.07), 9, steps=4, wear=0.0), (.5, 0, .5, .5), (2400, 900, 260, 70), 0.0022, {}),
        ("branchForked", branch(5, 1.7, 0.028, (4, 2)), (0, .5, .5, .5), (3600, 1300, 420, 110), 0.004, dict(split=(0, 3), crumbs=0.0, ease=3)), ("branchShort", branch(12, 0.95, 0.02, (3, 1)), (.5, .5, .5, .5), (2200, 800, 260, 80), 0.003, dict(split=(0, 2), crumbs=0.0, ease=3))]),
}


def make(sheet, sheets=None):
    side, things = (sheets or SHEETS)[sheet]
    colour, normal, more, on = np.zeros((side, side, 3)), np.zeros((side, side, 3)), np.zeros((side, side, 3)), np.zeros((side, side), bool)
    rows = []
    for name, source, rect, levels, reach, how in things:
        print(f"{name}", flush=True)
        s = source()
        high = s["high"]
        print(f"  from {len(high.t)} triangles, {np.round(np.ptp(high.p, 0), 2)} m, seat at {-high.p[:, 2].min():.2f} m", flush=True)
        base = getattr(high, "cage", high)
        low = Tri(base.p, base.t, base.uv if s.get("mapped") else None)
        low = fewer(low, levels[0])
        if not s.get("mapped"): low = low.largest(0.0004)
        if s.get("mapped"): pass
        elif s.get("whole"):
            low = (s["whole"] if callable(s["whole"]) else unwrap_whole)(low)
        else: low = unwrap(low, shrink_below=0.02, **how)
        w, h = round(rect[2] * side), round(rect[3] * side)
        r = bake(high, low, w, h, reach, far=0.45, scan=s.get("scan"))
        ok = r["on"]
        c = r["colour"] if s.get("scan") else s["colour"](r)
        moss = np.zeros((h, w))
        if s.get("scan"):
            moss = green(c) * ok
            c = even(c, r["normal"], r["ao"], ok & (moss < 0.4))
            # (Under its own moss the stone is given its own mean hue: ours is laid there instead.)
            bare = c[ok & (moss < 0.2)].mean(0)
            c = c * (1 - moss[..., None]) + luma(c)[..., None] * bare / luma(bare) * moss[..., None] * 0.8
            moss = moss * s.get("moss", 1.0)
        c = grade(c, ok, **s["grade"])
        c, n, a, g = spread(c, ok), unit(spread(r["normal"], ok)), np.clip(spread(r["ao"], ok), 0, 1), np.clip(spread(moss, ok), 0, 1)
        # (Rows run up from the bottom here, and down from the top on the sheet.)
        x0, y0 = round(rect[0] * side), side - round(rect[1] * side) - h
        colour[y0:y0 + h, x0:x0 + w], normal[y0:y0 + h, x0:x0 + w], on[y0:y0 + h, x0:x0 + w] = c, n, ok
        more[y0:y0 + h, x0:x0 + w, 0], more[y0:y0 + h, x0:x0 + w, 1] = a, g
        ladder = [low]
        for k in levels[1:]: ladder.append(fewer(ladder[-1], k))
        if s.get("remap"): ladder = [low] + [s["remap"](low, m) for m in ladder[1:]]
        off = [apart(base, m) for m in ladder]
        data, size, counts = pack_mesh(ladder, a, rect)
        open(os.path.join(OUT, name + ".mesh"), "wb").write(data)
        radius, grid = top_grid(ladder[1])
        foot = high.p[np.abs(high.p[:, 2]) < 0.06 + 0.04 * np.ptp(high.p[:, 2])]
        rows.append(dict(name=name, sheet=sheet, stuff=s.get("stuff", "stone"), size=round(size, 5), levels=[dict(vertices=v, corners=i, off=round(o, 5)) for (v, i), o in zip(counts, off)],
            bounds=dict(radius=round(float(np.hypot(high.p[:, 0], high.p[:, 1]).max()), 3), top=round(float(high.p[:, 2].max()), 3), under=round(float(-high.p[:, 2].min()), 3), foot=round(float(np.percentile(np.hypot(foot[:, 0], foot[:, 1]), 90)), 3)),
            top=dict(half=round(float(radius), 4), cells=grid.shape[0], step=0.02, values=np.clip(np.round(grid / 0.02), 0, 255).astype(int).ravel().tolist()), credit=s["credit"], moss=s.get("wear", 1.0), **{k: s[k] for k in ("grain", "shine") if k in s}))
        print(f"  levels {[len(m.t) for m in ladder]}, off by {[f'{o * 1000:.1f}' for o in off]} mm, {len(data) // 1024} KB", flush=True)
    png(f"{WORK}/{sheet}.colour.png", to_srgb(colour)); png(f"{WORK}/{sheet}.normal.png", normal * 0.5 + 0.5)
    k = np.stack([more[..., i] for i in range(3)], -1).reshape(side // 2, 2, side // 2, 2, 3).mean((1, 3))
    png(f"{WORK}/{sheet}.more.png", k)
    sizes = [avif(f"{WORK}/{sheet}.colour.png", sheet + ".colour", 62, "-y", "420"), avif(f"{WORK}/{sheet}.normal.png", sheet + ".normal", 58, "-y", "444", "--cicp", "1/13/1"), avif(f"{WORK}/{sheet}.more.png", sheet + ".more", 60, "-y", "444", "--cicp", "1/13/1")]
    print(f"{sheet}: colour {sizes[0] // 1024} KB, normal {sizes[1] // 1024} KB, hollows and moss {sizes[2] // 1024} KB", flush=True)
    return rows


def unwrap_whole(m):
    """Each loose piece one patch of the map: for stones that show only their upper side."""
    o = to_blender(Tri(m.p, m.t), "whole"); only(o)
    bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.unwrap(method="CONFORMAL", margin=0.001); bpy.ops.uv.select_all(action="SELECT"); bpy.ops.uv.average_islands_scale()
    bpy.ops.uv.pack_islands(rotate=True, scale=True, margin_method="FRACTION", margin=0.006, shape_method="CONCAVE")
    bpy.ops.object.mode_set(mode="OBJECT")
    out = from_blender(o); bpy.data.objects.remove(o)
    return out


def run(sheets, book_):
    """Bakes the sheets named after `--` (`all`: each) into the group's book."""
    setup()
    want = [a for a in sys.argv[sys.argv.index("--") + 1:]]
    want = list(sheets) if "all" in want else want
    path = os.path.join(HERE, book_)
    for s in want:
        rows = make(s, sheets)
        book = json.load(open(path)) if os.path.exists(path) else {}
        for r in rows: book[r["name"]] = r
        json.dump(book, open(path, "w"), indent=1)


if __name__ == "__main__": run(SHEETS, "catalogue.json")
