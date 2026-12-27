# The rocks of the coast and the hills: limestone, chalk and its flints, slate, what the sea has worn, and a granite tor.
# Made with what bake.py has.
#
#   /Applications/Blender.app/Contents/MacOS/Blender -b -noaudio -P packages/rocks/tools/scanned/coast.py -- all
#
# A stone here is a rule that says how far any place lies outside it: flat sides, beds, joints and cleavage are planes
# through the whole of it, and what water and frost took away is taken out of it. Its skin is then found and baked.
#
# A sheet's name must not be one of another group's: their pictures lie in one folder.

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from bake import *
import bake as bake_module
from concurrent.futures import ThreadPoolExecutor
import pyopenvdb as vdb

#: Times the size of the cubes a body is looked for in: 3 shows a shape in seconds, 1 is what is baked.
DRAFT = float(os.environ.get("DRAFT", 1))

def normals(m, plain=Tri.normals):
    """(A corner whose triangles lie back to back faces no way: it is said to face up, or it drags what is made with it to nowhere.)"""
    n = plain(m); n[np.linalg.norm(n, axis=1) < 0.5] = 0, 0, 1; return n
Tri.normals = normals

# --- bodies given as rules: how far a place lies outside them (m), negative within ------------------------------------

def many(f, p, n=40000):
    """`f` over many places, a few lots at a time."""
    if len(p) <= n: return f(p)
    with ThreadPoolExecutor(8) as go: got = list(go.map(f, [p[i:i + n] for i in range(0, len(p), n)]))
    return tuple(np.concatenate(g) for g in zip(*got)) if isinstance(got[0], tuple) else np.concatenate(got)

def carved(f, lo, hi, size, halvings=4, slack=1.3, along=None):
    """
    The skin of the body `f(p)` tells of. Looked for in cubes, halved again and again until they are `size`, and only
    those that the skin can run through: a block of millions of triangles costs what its skin does, not what it holds.
    `along`: a way across which the places are sorted first, for a body whose parts lie side by side that way.
    """
    size = size * DRAFT; lo, hi = np.array(lo, float), np.array(hi, float)
    big, far = size * 2 ** halvings, 4 * size
    n = np.ceil((hi - lo) / big).astype(int)
    at = np.stack(np.meshgrid(*[np.arange(k) for k in n], indexing="ij"), -1).reshape(-1, 3)
    full = np.full(n, far, np.float32)
    eight = np.array([(i, j, k) for i in (0, 1) for j in (0, 1) for k in (0, 1)])
    for l in range(halvings + 1):
        cube = big / 2 ** l
        x = lo + (at + 0.5) * cube
        if along is None: v = many(f, x)
        else: o = np.argsort(x @ along); v = np.empty(len(x)); v[o] = many(f, x[o])
        last = l == halvings
        full[at[:, 0], at[:, 1], at[:, 2]] = np.clip(v, -far, far) if last else np.where(v > 0, far, -far)
        if last: break
        at = (at[np.abs(v) < slack * 0.87 * cube + 1.5 * size][:, None] * 2 + eight[None]).reshape(-1, 3)
        full = full.repeat(2, 0).repeat(2, 1).repeat(2, 2)
    g = vdb.FloatGrid(far); g.copyFromArray(full, tolerance=0.0)
    p, q = g.convertToQuads(0.0)
    p, q = lo + (p + 0.5) * size, q.astype(np.int64)
    m = Tri(p, np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]]))
    # (Wound so that it faces out.)
    a, b, c = (p[m.t[:, k]] for k in range(3))
    if (np.cross(b - a, c - a) * a).sum() < 0: m.t = m.t[:, ::-1]
    return m

def less(a, b, k):
    """Both bodies as one, run together over about `k` m where they meet."""
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1); return b + (a - b) * h - k * h * (1 - h)
def more(a, b, k):
    """What the two have in common, its edge rounded over about `k` m. `more(a, -b, k)`: `a` without `b`."""
    return -less(-a, -b, k)

def ring(*rows):
    """Flat sides by (bearing, how far they face up from level, how far out), in degrees and metres."""
    r = np.array(rows, float); y, u = np.radians(r[:, 0]), np.radians(r[:, 1])
    return np.stack([np.cos(y) * np.cos(u), np.sin(y) * np.cos(u), np.sin(u)], 1), r[:, 2]

def sided(p, sides, k):
    """A body with flat sides, its edges rounded over about `k` m."""
    d = p @ sides[0].T - sides[1]; m = d.max(1)
    return m + k * np.log(np.exp((d - m[:, None]) / k).sum(1))

def jittered(sides, seed, turn=4.0, out=0.04):
    """The same flat sides, each a little otherwise."""
    rng = np.random.default_rng(seed); n = unit(sides[0] + rng.normal(0, math.radians(turn), sides[0].shape))
    return n, sides[1] + rng.uniform(-out, out, len(n))

def drift(p, seed, octaves=2):
    """Three noises: a push on a place."""
    return np.stack([fbm(p + 31.7 * k, octaves, seed + 11 * k) for k in range(3)], 1)

def slope(f, p, e=0.004):
    """The way `f` rises fastest (after Inigo Quilez's four-sided difference)."""
    k = np.array([(1, -1, -1), (-1, -1, 1), (-1, 1, -1), (1, 1, 1)], float)
    return unit(sum(f(p + e * w)[:, None] * w for w in k))

def near(p, seed, warp=0.0):
    """How far to the nearest of points strewn one to a cell, in cells."""
    if warp: p = p + warp * drift(p * 1.1, seed + 60)
    i = np.floor(p).astype(np.int64); one = np.full(len(p), 9.0)
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            for dz in (-1, 0, 1):
                c = i + np.array([dx, dy, dz])
                h = (c[:, 0] * 374761393 + c[:, 1] * 668265263 + c[:, 2] * 2147483647 + seed * 1274126177) & 0xFFFFFFFF
                h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF; h ^= h >> 16
                one = np.minimum(one, np.linalg.norm(p - c - np.stack([(h & 1023), (h >> 10) & 1023, (h >> 20) & 1023], 1) / 1023 * 0.9 - 0.05, axis=1))
    return one

def tubes(p, paths):
    """How far outside the nearest of some bent tubes (m); `paths`: (points along it, its radius at each, and for a trough the way out of it at each: it has no roof)."""
    out = np.full(len(p), 9.0)
    for q, r, *open_ in paths:
        reach = r.max() + 0.12
        i = np.nonzero(((p > q.min(0) - reach) & (p < q.max(0) + reach)).all(1))[0]
        if not len(i): continue
        x = p[i]; a, b = q[:-1], q[1:]; ab = b - a; best = np.full(len(i), 9.0)
        for k in range(len(a)):
            t = np.clip((x - a[k]) @ ab[k] / (ab[k] @ ab[k] + EPS), 0, 1); w = x - a[k] - t[:, None] * ab[k]
            if open_: w = w - np.clip(w @ open_[0][k], 0, 0.11)[:, None] * open_[0][k]
            best = np.minimum(best, np.linalg.norm(w, axis=1) - (r[k] + (r[k + 1] - r[k]) * t))
        out[i] = np.minimum(out[i], best)
    return out

def onto(f, p, rounds=10):
    """The place on the skin of `f` nearest to `p`, and the way it faces there."""
    p = np.array(p, float)[None]
    for _ in range(rounds): p = p - f(p)[:, None] * slope(f, p)
    return p[0], slope(f, p)[0]

def runnel(f, start, seed, wide, deep, long, wander=0.5, stride=0.04, head=0.25, tail=0.45, low=-0.1):
    """The trough water has cut from `start` down the skin of `f`: a tube laid half in it. It winds, and gets deep below its head."""
    rng = np.random.default_rng(seed); p = onto(f, start)[0][None]; at, face, ang = [], [], 0.0
    for _ in range(int(long / stride)):
        n = slope(f, p); p = p - f(p)[:, None] * n
        if p[0, 2] < low or n[0, 2] < -0.45: break
        at.append(p[0].copy()); face.append(n[0])
        t = n * n[:, 2:3] - np.array([0, 0, 1.0]); s = np.linalg.norm(t)
        t = t / s if s > 0.05 else np.array([[math.cos(seed), math.sin(seed), 0]])
        ang = 0.8 * ang + rng.normal(0, wander * 0.4 * (1.15 - min(1, s)))
        p = p + (t * math.cos(ang) + np.cross(n, t) * math.sin(ang)) * stride
    if len(at) < 4: return None
    at, face = np.array(at), np.array(face); x = np.arange(len(at)) * stride; end = x[-1]
    d = deep * step(0, head, x + 0.02) * (1 - step(end - tail, end + 0.02, x)) * (0.8 + 0.4 * rng.random(len(x)))
    r = wide / 2 * (0.75 + 0.35 * step(0, end, x)) * (0.9 + 0.2 * rng.random(len(x)))
    # (So wide at the skin, so deep under it: the round it is part of.)
    d = np.maximum(d, 0.004); R = np.minimum((r ** 2 + d ** 2) / (2 * d), r * 2.2)
    return at + face * (R - d)[:, None], R, face

def rim(f, bearing, top, lean=0.72, stride=0.03):
    """Where the skin of `f` turns down, going out from its middle on this bearing, `top` being over it."""
    w = np.array([math.cos(bearing), math.sin(bearing), 0]); p = np.array([[0, 0, top]], float)
    for _ in range(200):
        for _ in range(3): p = p - f(p)[:, None] * slope(f, p)
        n = slope(f, p)
        if n[0, 2] < lean and n[0] @ w > 0: break
        p = p + (w - n * (w @ n[0])) * stride
    return p[0]


# --- the map ----------------------------------------------------------------------------------------------------------

def pieces(m):
    """Which loose piece each corner belongs to: 0, 1, 2 .."""
    root = np.arange(len(m.p)); e = np.concatenate([m.t[:, [0, 1]], m.t[:, [1, 2]]])
    while True:
        a, b = root[e[:, 0]], root[e[:, 1]]; apart_ = a != b
        if not apart_.any(): return np.unique(root, return_inverse=True)[1]
        e = e[apart_]; np.minimum.at(root, np.maximum(a, b)[apart_], np.minimum(a, b)[apart_])
        while (root[root] != root).any(): root = root[root]

def chief(m, share=0.01):
    """As `Tri.largest`, for bodies of millions of triangles: the pieces with at least `share` of them."""
    of = pieces(m)[m.t[:, 0]]; return m.keep((np.bincount(of) >= share * len(m.t))[of])

def flared(m, flare=0.4, ease=6, margin=0.004, lip=0.02):
    """
    The map of flat blocks without undersides: each as seen from above, its walls laid out round it, `flare` times as
    wide as they are high (from `lip` m under the top on) and hardly any below the ground. (What unwrapping makes of a dish is nearly all wall.)
    """
    of, n = pieces(m), m.normals(); e = np.concatenate([m.t[:, [0, 1]], m.t[:, [1, 2]], m.t[:, [2, 0]]]); way, q = n[:, :2].copy(), m.p[:, :2].copy()
    for _ in range(ease):
        s = way.copy()
        for i in (0, 1): s[:, i] += np.bincount(e[:, 0], way[e[:, 1], i], len(way)) + np.bincount(e[:, 1], way[e[:, 0], i], len(way))
        way = s / np.maximum(np.linalg.norm(s, axis=1, keepdims=True), EPS)
    for k in range(of.max() + 1):
        i = np.nonzero(of == k)[0]; j = i[n[i, 2] > 0.7]; j = j if len(j) > 3 else i
        lid = np.linalg.lstsq(np.c_[m.p[j, :2], np.ones(len(j))], m.p[j, 2], rcond=None)[0]; z = m.p[i, 2]
        deep = np.maximum(0, np.c_[m.p[i, :2], np.ones(len(i))] @ lid - lip - np.maximum(z, -0.04)) + 0.25 * np.maximum(0, -0.04 - z)
        q[i] += way[i] * (flare * deep)[:, None] + np.array([10.0 * k, 0])
    return packed_(m, q, margin)

def dots(m):
    """By triangle of what is over the ground: its surface (m2), and how much of the sheet goes into a metre of it, at large and the way that has least."""
    m = m.keep(m.p[m.t].max(1)[:, 2] > 0) if len(m.t) else m; a, b = m.uv[:, 1] - m.uv[:, 0], m.uv[:, 2] - m.uv[:, 0]; u, v = m.p[m.t[:, 1]] - m.p[m.t[:, 0]], m.p[m.t[:, 2]] - m.p[m.t[:, 0]]; f = np.cross(u, v); l = np.maximum(np.linalg.norm(f, axis=1), 1e-12)
    x = unit(u); y = np.cross(f / l[:, None], x); e = np.stack([(u * x).sum(1), (v * x).sum(1), (v * y).sum(1)], 1); c = a / np.maximum(e[:, :1], 1e-9); d = (b - c * e[:, 1:2]) / np.maximum(e[:, 2:], 1e-9)
    g, h, k = (c * c).sum(1), (d * d).sum(1), (c * d).sum(1); return l / 2, np.sqrt(np.abs(a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]) / l), np.sqrt(np.maximum((g + h) / 2 - np.sqrt(((g - h) / 2) ** 2 + k * k), 0))

def told(m, say=True):
    """How much of the skin has under 0.4 of the dots, some way, that the middling part of it has. Says that, and how many metres go across the sheet."""
    s, at_large, least = dots(m); o = np.argsort(at_large); each = at_large[o][np.searchsorted(np.cumsum(s[o]), s.sum() / 2)]; out = s[least < 0.4 * each].sum() / s.sum()
    if say: a, b = m.uv[:, 1] - m.uv[:, 0], m.uv[:, 2] - m.uv[:, 0]; print(f"  map: {np.abs(a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]).sum() / 2:.0%} of the sheet used, {1000 / each:.0f} mm across it, {out:.1%} of the skin drawn out", flush=True)
    return out

def twice(m, side=1024):
    """The pairs of triangles that lie over each other on the map, once for each dot they share, and how many dots are in use."""
    first, got = np.full((side, side), -1), []
    for j, q in enumerate(m.uv * side - 0.5):
        lo, hi = np.maximum(np.ceil(q.min(0)), 0).astype(int), np.minimum(np.floor(q.max(0)) + 1, side).astype(int); e, f = q[1] - q[0], q[2] - q[0]; s = e[0] * f[1] - e[1] * f[0]
        if abs(s) < 1e-9 or (hi <= lo).any(): continue
        y, x = np.mgrid[lo[1]:hi[1], lo[0]:hi[0]]; dx, dy = x - q[0, 0], y - q[0, 1]; b, c = (dx * f[1] - dy * f[0]) / s, (dy * e[0] - dx * e[1]) / s; i = (b > 1e-3) & (c > 1e-3) & (b + c < 1 - 1e-3); y, x = y[i], x[i]; o = first[y, x]; k = o >= 0
        got += [(a, j) for a in o[k].tolist()]; first[y[~k], x[~k]] = j
    return got, int((first >= 0).sum())

def on_map(m):
    """Which piece of its map each triangle is in, and its corners there."""
    k = np.unique(np.c_[m.t.ravel(), np.round(m.uv.reshape(-1, 2) * 1e6)], axis=0, return_inverse=True)[1].reshape(-1, 3); return pieces(Tri(np.zeros((k.max() + 1, 3)), k))[k[:, 0]], k

def patches(m):
    """
    Which piece of its map each triangle is in: 0, 1, 2 .. A piece that lies over itself is taken as several: from its
    biggest triangle out, what would lie over what is there already is left for the next. (Else what is out of sight lends
    its dark to what is not: black blots on the face of a sheet of slate.)
    """
    of, k = on_map(m); over, by, at = {}, [[] for _ in k], {}
    for a, b in set(twice(m)[0]): over.setdefault(a, set()).add(b); over.setdefault(b, set()).add(a)
    for j, t in enumerate(k.tolist()):
        for e in ((t[0], t[1]), (t[1], t[2]), (t[2], t[0])):
            i = at.setdefault((min(e), max(e)), j)
            if i != j: by[i].append(j); by[j].append(i)
    big = np.linalg.norm(np.cross(m.p[m.t[:, 1]] - m.p[m.t[:, 0]], m.p[m.t[:, 2]] - m.p[m.t[:, 0]]), axis=1); new = of.max() + 1
    for o in {int(of[j]) for j in over}:
        left = set(np.nonzero(of == o)[0].tolist()); one = True
        while left:
            j = max(left, key=lambda i: big[i]); got, edge = {j}, [j]
            while edge:
                more_ = []
                for i in edge:
                    for n in by[i]:
                        if n in left and n not in got and not (over.get(n, set()) & got): got.add(n); more_.append(n)
                edge = more_
            left -= got
            if not one: of[list(got)] = new; new += 1
            one = False
    return of

def in_uv(o, *steps):
    """Runs Blender's map tools on all of it."""
    only(o); bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT"); bpy.ops.uv.select_all(action="SELECT")
    for f, how in steps: f(**how)
    bpy.ops.object.mode_set(mode="OBJECT"); return from_blender(o)

def laid_out(m, shrink_below=0.02, margin=0.006, wide=1, frame=None):
    """
    As `unwrap`, but the pieces get smaller, and are laid again with the least stretch there can be, until hardly any skin
    is drawn out: down the walls of a flute, or on a sheet of slate at the end of a long piece, a picture came out as hairs, or
    as one flat colour. `frame`: the rock's own, if it is split. `wide`: how many times as wide as high its share of the sheet is.
    """
    best = None
    for ease, crumbs in ((14, 0.012), (8, 0.006), (4, 0.003), (2, 0.0015)):
        q = Tri(m.p, m.t, unwrap(Tri(m.p @ frame.T if frame is not None else m.p, m.t), ease=ease, crumbs=crumbs).uv); out = told(q)
        if best is None or out < best[0]: best = out, q
        if out > 0.01:
            o = to_blender(q, "laid"); uv = bpy.ops.uv; q = in_uv(o, (uv.seams_from_islands, {}), (uv.unwrap, dict(method="MINIMUM_STRETCH", iterations=10, fill_holes=True, no_flip=True, margin=0.001)), (uv.average_islands_scale, {})); bpy.data.objects.remove(o); out = told(q)
            if out < best[0]: best = out, q
        if best[0] < 0.01: break
    m = best[1]; of = patches(m); high = np.full(of.max() + 1, -9.0); np.maximum.at(high, of, m.p[m.t][..., 2].max(1))
    for j in range(of.max() + 1):
        i = of == j; q = m.uv[i]; mid = q.mean((0, 1)); q = (q - mid) * (0.45 if high[j] < shrink_below else 1)
        if wide != 1:
            # (Its long way along the sheet's, then squeezed, since the packing knows only squares.)
            r = min((a for a in np.radians(np.arange(0, 180, 5))), key=lambda a: np.ptp((q @ np.array([-math.sin(a), math.cos(a)])))); q = np.stack([(q[..., 0] * math.cos(r) + q[..., 1] * math.sin(r)) / wide, q[..., 1] * math.cos(r) - q[..., 0] * math.sin(r)], -1)
        m.uv[i] = q + np.array([20.0 * j, 0])
    o = to_blender(m, "laid"); m = in_uv(o, (bpy.ops.uv.pack_islands, dict(rotate=wide == 1, rotate_method="ANY", scale=True, margin_method="FRACTION", margin=margin, shape_method="CONCAVE"))); bpy.data.objects.remove(o)
    g, n = twice(m); print(f"  {of.max() + 1} pieces, laid on the sheet, {len(g) / n:.1%} of it twice:", flush=True); told(Tri(m.p, m.t, m.uv * np.array([wide, 1.0]))); return m

#: (A thing can bring how it is laid out: `lay` in its map.)
bake_module.unwrap = lambda m, lay=laid_out, shrink_below=None, **how: lay(m, **how)


# --- what the levels are cut down from --------------------------------------------------------------------------------

#: By the id of a body's triangles, those and a plainer double of it: what lies in its narrow gaps is painted dark, and not worth a triangle.
doubles = {}
def doubled(m, other): doubles[id(m.t)] = m.t, chief(other); return m
def boxes(m, of, corners):
    """Flat blocks (`of`: which each corner is of) each as a lid of so many corners and its walls: `fewer` eats them up whole when it comes to so little. Its map is the biggest patch of the block's own."""
    own, big = on_map(m)[0], of[m.t[:, 0]]; size = np.bincount(own, np.linalg.norm(np.cross(m.p[m.t[:, 1]] - m.p[m.t[:, 0]], m.p[m.t[:, 2]] - m.p[m.t[:, 0]]), axis=1)); best = np.zeros(of.max() + 1, int); o = np.argsort(size[own], kind="stable"); best[big[o]] = own[o]; m = m.keep(best[big] == own); of = pieces(m)
    at, p, uv, t = np.zeros((len(m.p), 2)), [], [], []; at[m.t] = m.uv; q = m.p[:, :2]
    cut = lambda a, b, c: (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    for k in range(of.max() + 1):
        i = np.nonzero(of == k)[0]; j = i[m.p[i, 2] > 0.5 * m.p[i, 2].max()]; low = i[m.p[i, 2] < 0.04]
        if len(j) < 4 or len(low) < 4: continue
        hull = []
        for way in (1, -1):
            side = []
            for v in j[np.lexsort((q[j, 1], q[j, 0]))][::way]:
                while len(side) > 1 and cut(q[side[-2]], q[side[-1]], q[v]) <= 0: side.pop()
                side.append(v)
            hull += side[:-1]
        while len(hull) > corners: hull.pop(int(np.argmin([cut(q[hull[a - 1]], q[hull[a]], q[hull[(a + 1) % len(hull)]]) for a in range(len(hull))])))
        c, mid = len(hull), q[hull].mean(0); foot = [low[np.linalg.norm(q[low] - q[v] - 0.05 * unit(q[v] - mid), axis=1).argmin()] for v in hull]; b = sum(map(len, p))
        p.append(m.p[[*hull, *foot]]); uv.append(at[[*hull, *foot]])
        t += [(b, b + a, b + a + 1) for a in range(1, c - 1)] + [x for a in range(c) for x in ((b + a, b + c + a, b + c + (a + 1) % c), (b + a, b + c + (a + 1) % c, b + (a + 1) % c))]
    if not p: return None
    t = np.array(t); return Tri(np.concatenate(p), t, np.concatenate(uv)[t])
def sound(m):
    """Without triangles that have no surface, or lie back to back: a corner of only such ones faces no way at all."""
    while True:
        f = np.cross(m.p[m.t[:, 1]] - m.p[m.t[:, 0]], m.p[m.t[:, 2]] - m.p[m.t[:, 0]]); l = np.linalg.norm(f, axis=1); a = np.zeros(len(m.p)); n = np.zeros_like(m.p)
        for k in range(3): a += np.bincount(m.t[:, k], l, len(a)); n += np.stack([np.bincount(m.t[:, k], f[:, i], len(a)) for i in range(3)], 1)
        bad = (l < 1e-9) | (np.linalg.norm(n, axis=1) < 0.01 * a)[m.t].any(1)
        if not bad.any(): return m
        m = m.keep(~bad)
def untied(m):
    """
    Without its little tunnels, which `fewer` cannot close and gets stuck on: wherever three edges run round one, and no
    triangle lies between them, it is cut through there and both sides are closed. To the eye nothing changes.
    """
    t, uv, src, at = m.t.tolist(), None if m.uv is None else m.uv.tolist(), list(range(len(m.p))), {}
    for f, (a, b, c) in enumerate(t): at[a, b] = at[b, c] = at[c, a] = f
    by = [set() for _ in src]
    for a, b in at: by[a].add(b); by[b].add(a)
    third = lambda f, a, b: sum(t[f]) - a - b
    def side(a, b, c):
        """The triangles round `b` to the left of the way a, b, c."""
        out = [at.get((a, b))]
        while out[-1] is not None and len(out) < 99:
            x = third(out[-1], a, b)
            if x == c: return out
            a = x; out.append(at.get((a, b)))
    def neck(a, b, c):
        """Whether what is left and right of the three edges hangs together nowhere else."""
        shut_ = {(a, b), (b, a), (b, c), (c, b), (c, a), (a, c)}; seen = [{at[a, b]}, {at[b, a]}]; edge = [list(seen[0]), list(seen[1])]
        while True:
            for k in (0, 1):
                new = []
                for f in edge[k]:
                    for i in range(3):
                        e = t[f][i], t[f][i - 2]; g = None if e in shut_ else at.get((e[1], e[0]))
                        if g is None or g in seen[k]: continue
                        if g in seen[1 - k]: return False
                        seen[k].add(g); new.append(g)
                if not new: return True
                edge[k] = new
    todo = [e for e in at if e[0] < e[1]]
    while todo:
        a, b = todo.pop()
        if (a, b) not in at or (b, a) not in at: continue
        for c in (by[a] & by[b]) - {third(at[a, b], a, b), third(at[b, a], a, b)}:
            if any(e not in at for e in ((b, c), (c, b), (a, c), (c, a))): continue
            left = side(c, a, b), side(a, b, c), side(b, c, a)
            if None in left or neck(a, b, c): continue
            new = [len(src) + k for k in range(3)]; src += [src[a], src[b], src[c]]; by += [set(), set(), set()]; hit = {f for l in left for f in l}; skin = None if uv is None else [uv[left[0][0]][t[left[0][0]].index(a)], uv[at[b, a]][t[at[b, a]].index(a)]]
            for f in hit:
                for k in range(3): at.pop((t[f][k], t[f][k - 2]), None)
            for l, old, now in zip(left, (a, b, c), new):
                for f in l: t[f][t[f].index(old)] = now
            for tri, k in (([new[0], new[2], new[1]], 0), ([a, b, c], 1)):
                hit.add(len(t)); t.append(tri)
                if uv is not None: uv.append([skin[k]] * 3)
            near_ = {v for f in hit for v in t[f]} | {a, b, c}
            for f in hit:
                for k in range(3): at[t[f][k], t[f][k - 2]] = f
            for v in near_:
                for u in near_:
                    if (u, v) in at or (v, u) in at: by[v].add(u); by[u].add(v)
                    else: by[v].discard(u); by[u].discard(v)
            todo += [(u, v) for u in (a, b, c, *new) for v in by[u] if u < v]; break
    return Tri(m.p[src], np.array(t), None if uv is None else np.array(uv), None if m.tag is None else m.tag[src])
def apart_over(high, low):
    """As `apart`, of what can be seen: over the ground, and of a double what it is like."""
    m = doubles.get(id(high.t), (0, high))[1]; return apart(m.keep((m.p[:, 2] > 0)[m.t].any(1)), low)
bake_module.apart = apart_over

#: By the id of a level's triangles, those and the first level that has a map.
firsts = {}
def fewer_(m, n):
    """As `fewer`, but each level is cut down from the first, not from the one before it (which loses the shape much sooner), in two or three ways, and the one that stays nearest is kept."""
    if m.uv is None: return sound(fewer(untied(fewer(doubles.get(id(m.t), (0, m))[1], n)), n))
    m = firsts.get(id(m.t), (0, m))[1]; of = pieces(m); k = of.max() + 1; ways = [fewer(m, n), fewer(untied(fewer(m, min(len(m.t), round(2.5 * n)))), n)]
    if k > 5 and 13 * k <= n < 40 * k and (b := boxes(m, of, round((n / k + 2) / 3))): ways.append(b)
    out = sound(min(ways, key=lambda w: (max(len(w.t), 1.03 * n), apart_over(m, w)))); firsts[id(out.t)] = out.t, m; return out
bake_module.fewer = fewer_

def filled(high, low, w, h, reach, bake=bake_module.bake, **how):
    """
    As `bake`. But a level runs straight over what lies open in split or stacked rock, further out than the bake's rays look,
    and what they miss came out as a smear: such a dot is given the skin that is nearest to it.
    """
    r = bake(high, low, w, h, reach, **how); at, face, need = np.zeros((h, w, 3)), np.zeros((h, w, 3)), np.zeros((h, w), bool); ways = low.normals()
    for uv, t in zip(low.uv * (w, h) - 0.5, low.t):
        lo, hi = np.maximum(np.floor(uv.min(0)), 0).astype(int), np.minimum(np.ceil(uv.max(0)) + 1, (w, h)).astype(int); e, f = uv[1] - uv[0], uv[2] - uv[0]; s = e[0] * f[1] - e[1] * f[0]
        if abs(s) < 1e-9 or (hi <= lo).any() or r["on"][lo[1]:hi[1], lo[0]:hi[0]].all(): continue
        y, x = np.mgrid[lo[1]:hi[1], lo[0]:hi[0]]; d = np.stack([x, y], -1) - uv[0]; b, c = (d[..., 0] * f[1] - d[..., 1] * f[0]) / s, (d[..., 1] * e[0] - d[..., 0] * e[1]) / s
        i = (b > -1e-3) & (c > -1e-3) & (b + c < 1.001) & ~r["on"][y, x]; k = np.stack([1 - b - c, b, c], -1)[i]; at[y[i], x[i]], face[y[i], x[i]], need[y[i], x[i]] = k @ low.p[t], k @ ways[t], True
    if not need.any(): return r
    # (Only what lies about there is searched: the whole of it is millions.)
    cell = lambda p, by=0: (np.floor(p / 0.1).astype(np.int64) + 512 + by) @ np.array([1 << 20, 1 << 10, 1]); about = np.unique([cell(at[need], np.array([i, j, k])) for i in (-1, 0, 1) for j in (-1, 0, 1) for k in (-1, 0, 1)])
    some = np.isin(cell(high.p[high.t[:, 0]]), about); high = high.keep(some) if some.any() else high; tree = BVHTree.FromPolygons(high.p.tolist(), high.t.tolist(), all_triangles=True); got = [tree.find_nearest(p) for p in at[need].tolist()]; q, t = np.array([g[0] for g in got]), high.t[[g[2] for g in got]]
    a, b, c = (high.p[t[:, k]] for k in range(3)); full = np.linalg.norm(np.cross(b - a, c - a), axis=1) + EPS; k = np.stack([np.linalg.norm(np.cross(b - q, c - q), axis=1), np.linalg.norm(np.cross(c - q, a - q), axis=1), np.linalg.norm(np.cross(a - q, b - q), axis=1)], 1) / full[:, None]; k = k / (k.sum(1, keepdims=True) + EPS)
    # (Skin that faces another way than the level does there only lends its colour.)
    n, f = unit((high.normals()[t] * k[..., None]).sum(1)), unit(face[need]); n = np.where((n * f).sum(1, keepdims=True) > 0.4, n, f); r["ao"] = spread(r["ao"], r["on"]); r["normal"][need], r["place"][need] = n[:, [0, 2, 1]] * np.array([1, 1, -1]), q
    if high.tag is not None: r["tag"][need] = (high.tag[t] * k[..., None]).sum(1)[:, :r["tag"].shape[-1]]
    print(f"  {need.sum() / (need | r['on']).sum():.1%} of it from the nearest skin", flush=True); r["on"] = r["on"] | need; return r
bake_module.bake = filled

def shut(m, gap, cell=0.008):
    """The body with every gap narrower than `gap` m filled: grown by half of it, without what is closed in, and shrunk back."""
    for by in (gap / 2, -gap / 2):
        # (Both lists row by row in memory: OpenVDB reads them so whatever numpy says, and what it then sees runs down the stone like wax.)
        g = vdb.FloatGrid.createLevelSetFromPolygons(np.ascontiguousarray(m.p, np.float32), triangles=np.ascontiguousarray(m.t, np.uint32), transform=vdb.createLinearTransform(cell * DRAFT), halfWidth=gap / 2 / cell / DRAFT + 3)
        p, q = g.convertToQuads(by); q = q.astype(np.int64); m = chief(Tri(p.astype(float), np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]])), 0.05); a, b, c = (m.p[m.t[:, k]] for k in range(3))
        if (np.cross(b - a, c - a) * a).sum() < 0: m.t = m.t[:, ::-1]
    return m

def cored(f, lo, hi, cell=0.04, probe=0.06, skin=0.05):
    """
    The body `f`, solid a little way in: a cleft that a ball of `probe` m cannot get into is only `skin` m deep. Nobody sees
    further, and the walls in there would take as much of the sheet as those outside.
    """
    lo, hi = np.array(lo, float) - 3 * cell, np.array(hi, float) + 3 * cell; n = np.ceil((hi - lo) / cell).astype(int)
    free = many(f, lo + np.stack(np.meshgrid(*[np.arange(k) for k in n], indexing="ij"), -1).reshape(-1, 3) * cell).reshape(n) > probe
    def grown(m, corners=False):
        for a in range(3):
            o = m.copy(); w = np.moveaxis(m, a, 0); v = np.moveaxis(o, a, 0); v[1:] |= w[:-1]; v[:-1] |= w[1:]
            if corners: m = o
            else: whole = o if a == 0 else whole | o
        return m if corners else whole
    seen = np.zeros(n, bool); seen[0] = seen[-1] = True; seen[:, 0] = seen[:, -1] = True; seen[:, :, 0] = seen[:, :, -1] = True; seen &= free
    while True:
        new = grown(seen) & free
        if (new == seen).all(): break
        seen = new
    # (How far in, in steps: a core that says no more than "within" has all of it searched for a skin.)
    deep, k = np.zeros(n), 0
    while not seen.all(): k += 1; new = grown(seen, k % 2 == 0); deep[new & ~seen] = k; seen = new
    core = (deep - round((probe + skin) / cell) - 0.5) * cell
    def body(p):
        q = (p - lo) / cell; i = np.clip(np.floor(q).astype(int), 0, n - 2); t = np.clip(q - i, 0, 1); v = np.zeros(len(p))
        for a in (0, 1):
            for b in (0, 1):
                for c in (0, 1): v += np.where(a, t[:, 0], 1 - t[:, 0]) * np.where(b, t[:, 1], 1 - t[:, 1]) * np.where(c, t[:, 2], 1 - t[:, 2]) * core[i[:, 0] + a, i[:, 1] + b, i[:, 2] + c]
        return np.minimum(f(p), -v)
    return body

# --- loose pieces ---------------------------------------------------------------------------------------------------

def settled(shapes, puts, fence, frames=150, rub=0.8):
    """Lets bodies fall on level ground and come to rest. `shapes`: corners (n,3) of each, about its own middle; `puts`: (place, turn as a 3x3); none rolls further than `fence` m. Gives how each lies then, as 4x4."""
    from mathutils import Matrix
    s = bpy.context.scene
    if s.rigidbody_world is None: bpy.ops.rigidbody.world_add()
    s.frame_set(1); w = s.rigidbody_world; w.substeps_per_frame = 20; w.solver_iterations = 40; w.point_cache.frame_start, w.point_cache.frame_end = 1, frames
    def body(o, kind, shape):
        only(o); bpy.ops.rigidbody.object_add(type=kind); b = o.rigid_body; b.collision_shape, b.friction, b.restitution = shape, rub, 0.0
        b.use_margin, b.collision_margin, b.linear_damping, b.angular_damping = True, 0.0005, 0.25, 0.85; return b
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, -0.5)); ground = bpy.context.active_object; ground.scale = (20, 20, 1); body(ground, "PASSIVE", "BOX"); got, walls = [], []
    for k in range(12):
        a = k / 12 * 2 * math.pi; bpy.ops.mesh.primitive_cube_add(size=1, location=((fence + 0.25) * math.cos(a), (fence + 0.25) * math.sin(a), 1), rotation=(0, 0, a)); walls.append(bpy.context.active_object); walls[-1].scale = (0.5, fence, 4); body(walls[-1], "PASSIVE", "BOX")
    for p, (at, R) in zip(shapes, puts):
        me, bm = bpy.data.meshes.new("s"), bmesh.new()
        for v in p: bm.verts.new(v)
        bmesh.ops.convex_hull(bm, input=bm.verts); bm.to_mesh(me); vol = max(1e-7, abs(bm.calc_volume())); bm.free()
        o = bpy.data.objects.new("s", me); s.collection.objects.link(o)
        M = np.eye(4); M[:3, :3] = R; M[:3, 3] = at; o.matrix_world = Matrix(M.tolist()); bpy.context.view_layer.update()
        body(o, "ACTIVE", "CONVEX_HULL").mass = vol * 2700; got.append(o)
    for f in range(1, frames + 1): s.frame_set(f)
    d = bpy.context.evaluated_depsgraph_get(); out = [np.array(o.evaluated_get(d).matrix_world) for o in got]
    for o in [*got, *walls, ground]: bpy.data.objects.remove(o)
    bpy.ops.rigidbody.world_remove(); s.frame_set(1)
    return out

def hemmed(m, rounds=16):
    """Its open edge drawn smooth: a ragged one costs the levels their triangles."""
    e = np.sort(np.concatenate([m.t[:, [0, 1]], m.t[:, [1, 2]], m.t[:, [2, 0]]]), 1); _, i, k = np.unique(e[:, 0] * len(m.p) + e[:, 1], return_index=True, return_counts=True)
    a, b = e[i[k == 1]].T; n = np.bincount(np.r_[a, b], minlength=len(m.p)); on = n > 0
    for _ in range(rounds):
        mid = np.stack([np.bincount(a, m.p[b, c], len(m.p)) + np.bincount(b, m.p[a, c], len(m.p)) for c in range(3)], 1); m.p[on] = (m.p[on] + mid[on] / n[on, None]) / 2
    return m

def heaped(parts, spread, seed, sunk=0.0, sheets=False, apart_=0.03):
    """
    Pieces dropped one after another over a round of `spread` m, the biggest first, as they come to rest: `sunk` (m) into
    the ground. Each without its underside, so that it is one patch of the map: what faces down of `sheets`, of lumps what is under the ground.
    A piece with a `last` is made anew by it once it lies: it is told how it is turned.
    """
    rng = np.random.default_rng(seed); parts = sorted(parts, key=lambda m: -np.ptp(m.p, 0).max()); shapes, puts = [], []
    look_ = unit(np.random.default_rng(1).normal(size=(90, 3)))
    for k, m in enumerate(parts):
        shapes.append(m.p[np.unique((m.p @ look_.T).argmax(0))]); a, r = rng.random() * 6.28, spread * math.sqrt(rng.random())
        puts.append((np.array([r * math.cos(a), r * math.sin(a), 0.10 + apart_ * k]), turned(Tri(np.eye(3), np.zeros((0, 3))), rng.random() * 6.28, rng.normal(0, 0.25), rng.random() * 6.28).p.T))
    out = []
    for m, M in zip(parts, settled(shapes, puts, spread * 1.5)):
        if hasattr(m, "last"): m = m.last(M[:3, :3])
        m = Tri(m.p @ M[:3, :3].T + M[:3, 3] - np.array([0, 0, sunk]), m.t, None, m.tag); z = m.p[:, 2]
        if sheets:
            # (How it faces at large, not corner by corner: its broken edges have lips, and without what is under those they were all slits.)
            face, many_ = m.normals(), np.maximum(np.bincount(m.t.ravel(), minlength=len(m.p)), 1)
            for _ in range(16): face = np.stack([np.bincount(m.t.ravel(), np.repeat(face[m.t][..., a].mean(1), 3), len(m.p)) for a in range(3)], 1) / many_[:, None]
            # Only the underside itself: a hollow in its top faces down somewhere too, and that taken off was a hole one saw the grass through.
            gone = unit(face)[m.t][..., 2].mean(1) <= -0.5; of = pieces(Tri(m.p, m.t[gone]))[m.t[gone][:, 0]]; gone[gone] = np.bincount(of)[of] > 0.1 * len(of); m = m.keep(~gone)
        else: m = m.keep((z > max(-0.006, z.min() + 0.06 * np.ptp(z)))[m.t].all(1))
        # (A splinter of which hardly anything is left is left out.)
        if len(m.t) and np.ptp((m := hemmed(chief(m, 0.3))).p, 0).max() > 0.02: out.append(m)
    return join(out)

def discs(m, margin=0.006):
    """The map of loose lumps without their undersides: each as the sky sees it, its sides laid out round it as far as they are high."""
    of, n, q = pieces(m), m.normals(), np.zeros((len(m.p), 2))
    for k in range(of.max() + 1):
        i = np.nonzero(of == k)[0]; lo, hi = m.p[i].min(0), m.p[i].max(0); half = (hi - lo) / 2; j = i[np.abs(n[i, 2]) < 0.3]
        # (Its middle is as high as its sides are.)
        c = np.r_[(lo + hi)[:2] / 2, np.median(m.p[j, 2]) if len(j) > 3 else (lo + hi)[2] / 2]; d = unit((m.p[i] - c) / np.r_[half[:2], max(hi[2] - c[2], 0.3 * half[2])]); a = np.arccos(np.clip(d[:, 2], -1, 1))
        q[i] = d[:, :2] * half[:2] * (a / np.maximum(np.sin(a), 0.02))[:, None] + np.array([10.0 * k, 0])
    # (What spans its open underside from rim to rim would lie over all of its picture. It is in the ground: it goes.)
    e, f = (q[m.t[:, k]] - q[m.t[:, 0]] for k in (1, 2)); t = m.t[(e[:, 0] * f[:, 1] - e[:, 1] * f[:, 0] > 0) | (m.p[m.t][..., 2].max(1) > 0.012)]; used, t = np.unique(t, return_inverse=True)
    return packed_(Tri(m.p[used], t.reshape(-1, 3)), q[used], margin, True)

def packed_(m, q, margin, cut=False):
    """Lays the pieces of a map given in metres by corner, ten from each other, on the sheet; `cut`: none of them over itself."""
    uv = q[m.t]; k = np.rint(uv[:, 0, 0] / 10).astype(int); of = k
    if cut:
        # (Each in a square of its own first: in one long row there would be no dots to see that by.)
        uv = uv - np.array([10.0, 0]) * k[:, None, None]; side = math.ceil(math.sqrt(k.max() + 1)); cell = 1.02 * np.ptp(uv.reshape(-1, 2), 0).max()
        uv = (uv - uv.min((0, 1)) + cell * np.stack([k % side, k // side], 1)[:, None]) / (cell * side); of = patches(Tri(m.p, m.t, uv)); uv = uv + np.array([1.1, 0]) * of[:, None, None]
    else: uv = (uv - uv.min((0, 1))) / np.ptp(uv.reshape(-1, 2), 0).max()
    o = to_blender(Tri(m.p, m.t, uv), "packed"); only(o)
    bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT"); bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(rotate=True, scale=True, margin_method="FRACTION", margin=margin, shape_method="CONCAVE")
    bpy.ops.object.mode_set(mode="OBJECT")
    out = from_blender(o); bpy.data.objects.remove(o); g, n = twice(out); print(f"  {k.max() + 1} stones in {of.max() + 1} pieces, {len(g) / n:.1%} of them twice:", flush=True); told(out); return out


# --- limestone --------------------------------------------------------------------------------------------------------

def bedded(beds, sides, k, dip=(0.0, 0.0), core=0.09, seed=70):
    """
    Beds on each other, rounded at their edges, the joints between them open only so far in: `core`. A bed: (its
    middle's height, half its thickness, (pushed so far in x and y), times as wide, seed).
    """
    own = [(z, h, np.array([*at, 0.0]), wide, jittered(sides, s, 5, 0.05)) for z, h, at, wide, s in beds]
    low, high = beds[0][0] - beds[0][1], beds[-1][0] + beds[-1][1]
    def f(p):
        z_ = p[:, 2] - dip[0] * p[:, 0] - dip[1] * p[:, 1]
        out = np.maximum(sided(p, sides, k) + core * (1 + 0.8 * fbm(p * 1.6, 2, seed)), np.abs(z_ - (low + high) / 2) - (high - low) / 2 + 0.06)
        for z, h, at, wide, S in own:
            d = sided((p - at) / np.array([wide, wide, 1]), S, k); up = np.abs(z_ - z) - h
            out = np.minimum(out, np.maximum(d, up) + k * np.log1p(np.exp(-np.abs(d - up) / k)))
        return out
    return f

def limy(m, seed, metres=0.95, pits=(0.03, 0.010), flats=(0.03, 0.015), grain=0.008, picture_="coast-limestone", fine=1.0):
    """The skin of old limestone: cups and pits with sharp rims in patches, broken faces, and the picture's own relief. `fine`: times the size of the cups and faces."""
    p, n = m.p, m.normals(); q = p / fine
    one, two = many(lambda x: near(x / 0.13, seed + 1, 0.35), q), many(lambda x: near(x / 0.045, seed + 2, 0.3), q)
    some, small = step(0.0, 0.4, fbm(q * 1.6, 3, seed + 3)), step(-0.2, 0.3, fbm(q * 2.6, 3, seed + 4))
    cup = some * pits[0] * np.maximum(0, 1 - (one / 0.6) ** 2) + small * pits[1] * np.maximum(0, 1 - (two / 0.6) ** 2)
    rough = 0.3 + 0.7 * step(0.1, -0.3, fbm(q * 1.1, 2, seed + 5))
    d = rough * (flats[0] * many(lambda x: facets(x, 0.30, seed + 6), q) + flats[1] * many(lambda x: facets(x, 0.11, seed + 7), q)) + grain * boxed(relief(picture_), p, n, metres) - cup
    return Tri(p + n * d[:, None], m.t, None, np.c_[p, n])

def lime_colour(r, seed, metres=0.95, stain=1.0, foot=0.35):
    """Pale and grey where the rain washes it, dark in the hollows and in streaks down from the rims, browner toward the ground."""
    on = r["on"]; p, n = r["tag"][on][:, :3], unit(r["tag"][on][:, 3:6])
    c = boxed(tile("coast-limestone"), p, n, metres)
    hollow = 1 - np.clip(r["ao"][on], 0, 1)
    ink = step(0.12, 0.5, fbm(p * np.array([7.0, 7.0, 0.55]), 4, seed + 7)) * step(0.75, 0.2, np.abs(n[:, 2])) * step(-0.3, 0.3, fbm(p * 1.3, 2, seed + 8))
    dark = np.clip(step(0.10, 0.8, hollow) * 0.62 + ink * 0.5, 0, 0.85) * stain
    c = c * (1 - dark[:, None] * np.array([0.60, 0.59, 0.60]))
    pale = step(-0.1, 0.5, fbm(p * 2.1, 4, seed + 9)) * step(0.1, 0.8, n[:, 2]) * 0.18
    c = c * (1 + pale[:, None] * np.array([1.0, 1.0, 0.97]))
    earth = np.exp(-np.maximum(p[:, 2], 0) / foot) * np.clip(0.5 + 0.8 * fbm(p * 2.7, 3, seed + 10), 0, 1)
    c = c * (1 - earth[:, None] * np.array([0.30, 0.38, 0.52]))
    out = np.zeros_like(r["place"]); out[on] = c
    return out

LIME = dict(mean=0.25, chroma=0.9, contrast=1.1)

def limestone_boulder():
    # A block the ice left on a hill, and ten thousand years of rain: its rims round, runnels down from them, hollows gone deep.
    S = ring((8, 2, 1.05), (62, -6, 0.82), (118, 5, 0.76), (176, -4, 1.04), (232, 4, 0.84), (296, -5, 0.80), (34, 12, 1.02), (150, 10, 0.95), (268, 8, 0.84))
    beds = bedded([(-0.32, 0.60, (0.02, 0.0), 0.97, 1), (0.52, 0.245, (-0.03, 0.03), 1.0, 2), (1.12, 0.355, (-0.01, 0.02), 0.98, 3)], S, 0.022, (0.10, -0.06))
    T = ring((20, 78, 1.33), (190, 86, 1.42), (285, 76, 1.36), (100, 74, 1.38), (325, 44, 1.34), (62, 30, 1.18), (212, 36, 1.24))
    # (It has come to rest askew: its beds are not level.)
    lie = turned(Tri(np.eye(3), np.zeros((0, 3))), 0, 0.21, 0.9).p
    bend = lambda p: p @ lie.T + 0.05 * drift(p * 1.1, 5)
    smooth = lambda p: np.maximum(sided(bend(p), S, 0.05), sided(bend(p), T, 0.05))
    rng, runs = np.random.default_rng(12), []
    for first, count, apart_, wide, deep, long in ((-50, 6, 11, 0.15, 0.075, 1.2), (28, 5, 10, 0.14, 0.07, 1.0), (105, 7, 11, 0.13, 0.065, 0.9), (205, 5, 12, 0.17, 0.085, 1.3)):
        for k in range(count):
            a = math.radians(first + (k + rng.uniform(-0.22, 0.22)) * apart_); at = rim(smooth, a, 1.4); s = rng.uniform(0.7, 1.2)
            r = runnel(smooth, at * np.array([0.8, 0.8, 1]) + np.array([0, 0, 0.1]), 100 + len(runs), wide * s, deep * s, long * rng.uniform(0.5, 1.15))
            if r: runs.append(r)
    def body(p):
        q = bend(p); d = more(beds(q), sided(q, T, 0.03), 0.09)
        return np.maximum(more(d, -tubes(p, runs), 0.02), -0.42 - p[:, 2])
    m = limy(carved(body, (-1.6, -1.4, -0.45), (1.6, 1.4, 1.7), 0.006), 50)
    return dict(high=m, colour=lambda r: lime_colour(r, 50), grade=LIME, credit=MADE)

def clints(strips, high, seed):
    """
    A bed split by two sets of joints into flat blocks. `strips`: between two lines across x, (from, to, the lines across
    y). Gives each block's own sides in the plane, how high it stands, and how it lies.
    """
    rng = np.random.default_rng(seed); out = []
    for x0, x1, ys in strips:
        for k, (y0, y1) in enumerate(zip(ys[:-1], ys[1:])):
            half = rng.uniform(0.020, 0.055, 4); lean = rng.normal(0, 0.03, 4)
            n = np.array([(1, lean[0]), (-1, lean[1]), (lean[2], 1), (lean[3], -1)]); n /= np.linalg.norm(n, axis=1)[:, None]
            c = np.array([(x0 + x1) / 2, (y0 + y1) / 2]); h = np.array([(x1 - x0) / 2, (x1 - x0) / 2, (y1 - y0) / 2, (y1 - y0) / 2]) - half
            # (A corner gone here and there.)
            for _ in range(int(rng.integers(0, 3))):
                a = math.radians(rng.choice([45, 135, 225, 315]) + rng.uniform(-20, 20)); w = np.array([math.cos(a), math.sin(a)])
                n = np.r_[n, w[None]]; h = np.r_[h, (np.abs(w) * np.array([h[0], h[2]])).sum() * rng.uniform(0.74, 0.95)]
            # (Toward the edge of it all they lie lower, and lean into the turf.)
            edge = k in (0, len(ys) - 2) or x0 < -1.7 or x1 > 1.7; out_ = c / (np.linalg.norm(c) + 0.1)
            out.append((c, n, h, high + rng.normal(0, 0.014) - (0.055 if edge else 0), rng.normal(0, 0.012, 2) - out_ * (0.075 if edge else 0)))
    return out

def limestone_pavement():
    # Bare beds on a hilltop, scraped flat by the ice: clints, and between them grikes, straight as the joints they opened along.
    blocks = clints([(-2.20, -1.42, (-0.92, 0.55, 1.12)), (-1.42, -0.36, (-1.60, -0.30, 1.52)), (-0.36, 0.46, (-1.78, -1.02, 0.66, 1.70)), (0.46, 1.52, (-1.50, 0.24, 1.46)), (1.52, 2.22, (-1.10, -0.35, 0.86))], 0.25, 5)
    ca, sa = math.cos(0.24), math.sin(0.24); there = lambda u: (u[0] * ca - u[1] * sa, u[0] * sa + u[1] * ca)
    def plane(p, wander=1.0):
        u = np.stack([p[:, 0] * ca + p[:, 1] * sa, -p[:, 0] * sa + p[:, 1] * ca], 1)
        return u + wander * np.stack([0.030 * fbm(p * 1.4 * np.array([1, 1, 0.3]) + 9.1 * j, 2, 15 + j) + 0.014 * fbm(p * np.array([5, 5, 1.5]) + 9.1 * j, 3, 17 + j) for j in (0, 1)], 1) if wander else u
    def one(b, p, u, R, crown=0.0, k=0.022):
        """One of the blocks; a little higher in its middle, its rim worn round."""
        c, n, h, z, tilt = b; e = (u - c) @ n.T - h; m_ = e.max(1); d = m_ + k * np.log(np.exp((e - m_[:, None]) / k).sum(1))
        up = p[:, 2] - z - (u - c) @ tilt - crown * np.minimum(1, np.maximum(0, -d) / 0.3)
        a_, b_ = d + R, up + R
        return np.minimum(np.maximum(a_, b_), 0) + np.hypot(np.maximum(a_, 0), np.maximum(b_, 0)) - R
    rng, runs, pans, shut = np.random.default_rng(3), [], [], []
    for b in blocks:
        c, n, h, z, tilt = b; smooth = lambda p: one(b, p, plane(p, 0), 0.05, 0.05, 0.05); mine = []
        for _ in range(int(3 + 6 * h[0] * h[2] * rng.uniform(1, 2))):
            at = (*there(c + (rng.random(2) * 2 - 1) * np.array([h[0], h[2]]) * 0.72), z + 0.1); s = rng.uniform(0.6, 1.35)
            r = runnel(smooth, at, 300 + len(mine) + 20 * len(runs), 0.13 * s, 0.072 * s, 1.5, wander=0.7, head=0.25, tail=0.12, low=z - 0.17)
            if r: mine.append(r)
        runs.append(mine)
        # (A pan where the water stands; a joint it has not opened yet.)
        pans.append((c + (rng.random(2) * 2 - 1) * np.array([h[0], h[2]]) * 0.45, rng.uniform(0.07, 0.17), rng.uniform(0.55, 1.0), rng.random() * 3.1, rng.uniform(0.03, 0.055)) if rng.random() < 0.6 else None)
        a = rng.normal(0, 0.10) + (0 if rng.random() < 0.5 else math.pi / 2); w = np.array([math.cos(a), math.sin(a)])
        shut.append((w, w @ c + rng.uniform(-0.6, 0.6) * h[0 if abs(w[0]) > 0.5 else 2], rng.uniform(-1.2, 0.2), rng.random() < 0.55) if h[0] * h[2] > 0.16 else None)
    def body(p):
        u, R = plane(p), np.maximum(0.045 + 0.055 * fbm(p * 2.3, 2, 14), 0.014); out = np.full(len(p), 9.0); low = 0.012 * fbm(p * 3.1, 3, 21); line, gape = 0.05 * fbm(p * 2.2, 4, 25), 0.009 + 0.012 * fbm(p * 3, 2, 26)
        for b, mine, pan, joint in zip(blocks, runs, pans, shut):
            c, n, h, z, tilt = b; i = np.nonzero((np.abs(u - c) < np.array([h[0], h[2]]) + 0.2).all(1))[0]
            if not len(i): continue
            q, v = p[i], u[i]; d = one(b, q, v, R[i]) + low[i]
            if mine: d = more(d, -tubes(q, mine), 0.013)
            if joint:
                w, off, start, there_ = joint; al = -(v - c) @ np.array([-w[1], w[0]]) * (1 if there_ else -1)
                d = more(d, -np.maximum(np.maximum(np.abs(v @ w - off - line[i]) - gape[i], start - al), z - 0.13 - q[:, 2]), 0.010)
            if pan:
                at, r, thin, a, deep = pan; e = v - at + 0.05 * np.stack([fbm(q * 4 + 7.7 * j, 2, 23) for j in (0, 1)], 1); e = np.stack([e[:, 0] * math.cos(a) + e[:, 1] * math.sin(a), (e[:, 1] * math.cos(a) - e[:, 0] * math.sin(a)) / thin], 1)
                d = more(d, -np.maximum(np.linalg.norm(e, axis=1) - r, z + (at - c) @ tilt + 0.004 - deep - q[:, 2]), 0.016)
            out[i] = np.minimum(out[i], d)
        return np.maximum(out, -0.26 - p[:, 2])
    m = limy(carved(body, (-2.6, -2.3, -0.30), (2.6, 2.3, 0.45), 0.0075), 80, pits=(0.02, 0.009), flats=(0.012, 0.010))
    # (Nothing under them: nobody sees it.)
    n = m.normals(); m = m.keep(~((m.p[:, 2] < -0.23) & (n[:, 2] < -0.4))[m.t].any(1))
    return dict(high=m, colour=lambda r: lime_colour(r, 80, foot=0.10), grade=LIME, credit=MADE)

def limestone_stack():
    # A tor of beds. Joints run down through all of it, and what stood between them has gone, here two beds down, there five.
    main = ring((8, 2, 0.60), (55, -3, 0.74), (100, 3, 0.70), (150, -2, 0.78), (186, 3, 0.74), (236, -4, 0.78), (282, 2, 0.70), (325, -3, 0.74))
    half = ring((4, 4, 0.66), (48, -2, 0.70), (97, 5, 0.60), (140, 0, 0.62), (184, 0, 0.44), (225, 2, 0.60), (278, 5, 0.56), (318, -2, 0.72))
    knee = ring((12, 3, 0.55), (60, -2, 0.62), (104, 4, 0.50), (152, 0, 0.66), (193, 4, 0.70), (240, 0, 0.72), (284, 3, 0.52), (330, 2, 0.60))
    rng = np.random.default_rng(23); z, rows = -0.42, []
    for thick in (0.70, 0.34, 0.12, 0.47, 0.20, 0.42, 0.13, 0.40, 0.31): rows.append((z, thick)); z += thick
    k_, dip, blocks, cores = 0.024, (0.075, -0.06), [], []
    #: (its middle, its sides, how wide each bed of it is)
    for c, S, wide in (((-0.40, 0.05), main, (1.22, 1.12, 0.98, 1.08, 0.94, 1.03, 0.80, 0.95, 0.74)), ((0.62, -0.02), half, (1.16, 1.06, 0.92, 1.0, 0.70)), ((-0.62, -0.72), knee, (1.10, 0.95, 0.7))):
        for k, w in enumerate(wide):
            z0, thick = rows[k]; at = np.array([*c, 0]) + np.r_[rng.normal(0, 0.05, 2), 0]
            cores.append((np.array([*c, 0]), (S[0], S[1] * w), z0, thick))
            split_ = thick > 0.33 and rng.random() < 0.6; a = math.radians(rng.choice([0, 90]) + rng.normal(8, 9)); way = np.array([[math.cos(a), math.sin(a), 0]]); off = rng.uniform(-0.3, 0.3)
            for side in (1, -1) if split_ else (0,):
                n, h = jittered((S[0], S[1] * w), 60 + k * 3 + side + (100 if S is half else 200 if S is knee else 0), 6, 0.06)
                if split_: n = np.r_[n, side * way]; h = np.r_[h, side * off - 0.008]
                blocks.append((at, n, h, z0, thick))
    # (What is left of the uppermost bed: broken off aslant.)
    snap = ring((40, 40, 2.02), (215, 62, 2.60))
    bend = lambda p: p + 0.05 * drift(p * 1.2, 6)
    def stacked(q, core=0.09):
        z_ = q[:, 2] - dip[0] * q[:, 0] - dip[1] * q[:, 1]; out = np.full(len(q), 9.0); eat = core * (1 + 0.8 * fbm(q * 1.7, 2, 71))
        for c, S, z0, thick in cores: out = np.minimum(out, np.maximum(sided(q - c, S, 0.05) + eat, np.abs(z_ - z0 - thick / 2) - thick / 2 - 0.03))
        for at, n, h, z0, thick in blocks:
            d = sided(q - at, (n, h), k_); up = np.abs(z_ - z0 - thick / 2) - thick / 2
            out = np.minimum(out, np.maximum(d, up) + k_ * np.log1p(np.exp(-np.abs(d - up) / k_)))
        return np.maximum(out, sided(q, snap, 0.02))
    smooth, runs = lambda p: stacked(bend(p), 0.05), []
    for k, (x, y, z1) in enumerate([(-0.40 + 0.5 * math.cos(a), 0.05 + 0.45 * math.sin(a), 2.6) for a in np.linspace(0.3, 6.5, 8)[:-1]] + [(0.65 + 0.3 * math.cos(a), 0.3 * math.sin(a), 1.6) for a in (-1.9, -1.1, -0.4, 0.5, 1.4)] + [(-0.7 + 0.3 * math.cos(a), -0.8 + 0.25 * math.sin(a), 0.8) for a in (3.3, 4.2, 5.2)]):
        r = runnel(smooth, (x, y, z1), 500 + k, rng.uniform(0.09, 0.15), rng.uniform(0.045, 0.07), rng.uniform(0.6, 1.1))
        if r: runs.append(r)
    body = lambda p: more(stacked(bend(p)), -tubes(p, runs), 0.02)
    m = limy(carved(body, (-1.9, -1.9, -0.44), (1.9, 1.4, 3.2), 0.0075), 90)
    return dict(high=m, colour=lambda r: lime_colour(r, 90), grade=LIME, credit=MADE)

def broken(rng, dims, sides, rough=0.28):
    """The flat sides of a broken piece, by its three widths (m): ways and distances."""
    n = unit(rng.normal(size=(sides, 3)))
    for _ in range(40): d = n[:, None] - n[None]; n = unit(n + 0.04 * (d / (np.sum(d * d, -1, keepdims=True) + 0.05)).sum(1))
    return n, np.linalg.norm(n * np.array(dims) / 2, axis=1) * (1 - rough * rng.random(sides))

def limestone_rubble():
    # What the frost has taken off a limestone edge: broken pieces, their edges a little worn, in a heap.
    rng = np.random.default_rng(67); parts = []
    for k in range(32):
        s = 0.05 + 0.215 * rng.random() ** 2.0; dims = s * np.array([1, rng.uniform(0.62, 0.95), rng.uniform(0.42, 0.75)]); S = broken(rng, dims, int(rng.integers(8, 12)))
        body = lambda p: sided(p + 0.05 * s * drift(p / s * 1.6, 70 + k), S, 0.022 * s)
        m = carved(body, -0.72 * dims, 0.72 * dims, max(0.0017, s / 95), halvings=2); at = rng.uniform(-9, 9, 3)
        m = limy(Tri(m.p + at, m.t), 72, 0.62, (0.022 * s, 0.012 * s), (0.045 * s, 0.022 * s), 0.0028, fine=0.32); m.p = m.p - at; parts.append(m)
    m = heaped(parts, 0.36, 68, 0.016)
    return dict(high=m, colour=lambda r: lime_colour(r, 72, 0.62, 0.7, 0.05), grade=dict(LIME, mean=0.235), credit=MADE, wear=0.4)


# --- chalk and flint --------------------------------------------------------------------------------------------------

def flint(which, height=False):
    """Of the picture of flint, the white rind (0) or the black inside (1), each made to meet itself."""
    key = f"flint{which}"
    if key not in bake_module._tiles:
        a = picture(f"{RAW}/rocks-coast-flint.jpg"); h, w = a.shape[:2]; s = w / 1024
        a = a[int(70 * s):int(980 * s), int(24 * s):int(492 * s)] if which == 0 else a[int(90 * s):int(950 * s), int(545 * s):int(965 * s)]
        a = wrap(a); bake_module._tiles[key] = a * ((0.33, 0.042)[which] / luma(a).mean())
        l = np.log(np.maximum(luma(a), 0.01)); l = blur(l, 1.2) - blur(l, 40); bake_module._tiles[key + "^"] = np.clip(l / (l.std() * 2.5), -1.4, 1.4)
    return bake_module._tiles[key + "^" if height else key]

def boxed2(t, p, n, tall, sharp=6):
    """As `boxed`, for a picture that is not square: `tall` metres high."""
    a = np.array([tall * t.shape[1] / t.shape[0], tall]); w = np.abs(n) ** sharp; w = w / w.sum(1, keepdims=True); s = (lambda x: x[:, None]) if t.ndim == 3 else (lambda x: x)
    return look(t, p[:, 1] / a[0] + 0.37, p[:, 2] / a[1]) * s(w[:, 0]) + look(t, p[:, 0] / a[0], p[:, 2] / a[1] + 0.61) * s(w[:, 1]) + look(t, p[:, 0] / a[0] + 0.19, p[:, 1] / a[1]) * s(w[:, 2])

def nodule(rng, s, flat=0.75, balls=(3, 6), knobs=(4, 9)):
    """A lump of flint about `s` m long, as a rule: thick limbs run together, knobs on them, a hole here and there."""
    n = int(rng.integers(*balls)); at, r = [np.zeros(3)], [s * rng.uniform(0.20, 0.28)]
    for _ in range(n - 1): d = unit(rng.normal(size=3) * np.array([1.3, 0.9, 0.5])); at.append(at[int(rng.integers(len(at)))] + d * s * rng.uniform(0.16, 0.27)); r.append(s * rng.uniform(0.13, 0.25))
    at, r = np.array(at) - np.mean(at, 0), np.array(r); small = []
    for _ in range(int(rng.integers(*knobs))): i = int(rng.integers(n)); d = unit(rng.normal(size=3)); small.append((at[i] + d * r[i] * rng.uniform(0.85, 1.1), s * rng.uniform(0.045, 0.10)))
    holes = []
    for _ in range(int(rng.integers(0, 3))): i = int(rng.integers(n)); d = unit(rng.normal(size=3)); holes.append((at[i] + d * r[i] * 1.05, s * rng.uniform(0.04, 0.08)))
    seed = int(rng.integers(1 << 20))
    def f(p):
        p = (p + 0.07 * s * drift(p / s * 2.1, seed)) * np.array([1, 1, 1 / flat]); d = np.full(len(p), 9.0)
        for c, q in zip(at, r): d = less(d, np.linalg.norm(p - c, axis=1) - q, 0.09 * s)
        for c, q in small: d = less(d, np.linalg.norm(p - c, axis=1) - q, 0.05 * s)
        for c, q in holes: d = more(d, q - np.linalg.norm(p - c, axis=1), 0.03 * s)
        return (d + 0.010 * s * fbm(p / s * 7, 3, seed + 3)) * flat ** 0.5
    return f

def flint_colour(p, n, deep, rind):
    """White rind so far in, `rind` m, then black glass."""
    k = step(-0.0006, 0.0008, deep - rind)[:, None]
    white, black = boxed2(flint(0), p, n, 0.16), boxed2(flint(1), p, n, 0.16)
    grey = step(0.0, 0.004, deep - rind)[:, None]; black = black * (1 + 1.6 * (1 - grey))
    return white * (1 - k) + black * k

def flints():
    # Flint out of the chalk: knobbly lumps in a white rind, and the broken ones show black glass.
    rng = np.random.default_rng(83); parts = []
    def one(k, s, broken_, thick):
        f = nodule(rng, s, rng.uniform(0.6, 0.95), (4, 8), (5, 11)); q = rng.uniform(-9, 9, 3); far = rng.normal(size=3) * s * 0.3; box = (-s * 0.85,) * 3, (s * 0.85,) * 3
        # (Which sides are struck off is settled once it lies: a break that faces the ground is not seen.)
        ways = [(rng.random() * 6.28, rng.uniform(0.0, 1.25), rng.uniform(0.7, 2.4) * s, rng.uniform(-0.02, 0.17) * s) for _ in range(broken_)]
        def last(R):
            cuts = [(R.T @ np.array([math.cos(a) * math.cos(u), math.sin(a) * math.cos(u), math.sin(u)]) * (r + away), r) for a, u, r, away in ways]
            def body(p):
                d = f(p); ripple = 0.004 * s * np.sin(np.linalg.norm(p - far, axis=1) / (0.035 * s) + 1.5 * fbm(p / s * 3, 2, k))
                for c, r in cuts: d = np.maximum(d, r - np.linalg.norm(p - c, axis=1) + ripple)
                return d
            m = carved(body, *box, max(0.0011, s / 120), halvings=2); n = m.normals(); deep = -many(f, m.p); old = deep < 0.0012
            d = np.where(old, 0.0010 * boxed2(flint(0, True), m.p + q, n, 0.16) + 0.0012 * fbm(m.p / 0.012, 3, k), 0.0002 * boxed2(flint(1, True), m.p + q, n, 0.16))
            return Tri(m.p + n * d[:, None], m.t, None, np.c_[m.p + q, n, deep, np.full(len(m.p), thick), np.zeros(len(m.p))])
        m = carved(f, *box, s / 40, halvings=1); m.last = last; parts.append(m)
    for k in range(17): one(k, 0.06 + 0.15 * rng.random() ** 1.3, int(rng.integers(1, 4)) if rng.random() < 0.72 else 0, rng.uniform(0.0022, 0.0045))
    for k in range(9): one(20 + k, rng.uniform(0.035, 0.065), int(rng.integers(3, 6)), rng.uniform(0.0018, 0.003))
    m = heaped(parts, 0.27, 84, 0.010)
    def colour(r):
        on = r["on"]; t = r["tag"][on]; rind = t[:, 7] * (1 + 0.5 * fbm(t[:, :3] / 0.03, 2, 85)); c = flint_colour(t[:, :3], unit(t[:, 3:6]), t[:, 6], rind)
        dirt = step(0.1, 0.8, 1 - np.clip(r["ao"][on], 0, 1)) * 0.5 + 0.35 * step(0.0, 0.5, fbm(t[:, :3] / 0.05, 3, 86)); out = np.zeros_like(r["place"]); out[on] = c * (1 - dirt[:, None] * np.array([0.42, 0.52, 0.68])); return out
    return dict(high=m, colour=colour, grade=dict(), credit=MADE, wear=0.15)

def chalk_block():
    # A block come down from a chalk face: flat on its joints, its corners gone in steps, and through it a band of flints.
    rng = np.random.default_rng(91); I = lambda *a: turned(Tri(np.eye(3), np.zeros((0, 3))), *a).p
    S = ring((3, 3, 0.62), (62, -5, 0.60), (95, 5, 0.50), (150, 10, 0.60), (183, -4, 0.62), (236, 7, 0.60), (272, -3, 0.52), (322, 12, 0.62), (30, 84, 0.86), (205, 58, 0.88), (335, 46, 0.90), (85, 40, 0.80), (15, -34, 0.66))
    lie, J = I(0.3, 0.21, 2.4), I(0.18, 0.06, 1.0); bend = lambda p: p @ lie.T + 0.010 * drift(p * 1.5, 92); plain = lambda q: sided(q, S, 0.006)
    # (What has gone along the joints: a corner or a slab each time, with flat sides, open to the outside.)
    gone = [(np.array(c), np.array(w)) for c, w in (((0.40, 0.18, 0.60), (1, 1, 1)), ((-0.42, 0.20, 0.34), (-1, 1, 1)), ((-0.08, -0.40, 0.66), (-1, -1, 1)), ((0.46, -0.26, 0.14), (1, -1, 1)))]
    # (And slabs off its faces, each from an edge inward: where, the ways out of the face and along it, how deep and how far.)
    slabs = []
    for k in range(13):
        at, n = onto(plain, unit(rng.normal(size=3) * np.array([1, 1, 0.55]) + np.array([0, 0, 0.35])) * 1.3 + np.array([0, 0, 0.2])); X = unit(np.cross([0, 0, 1.0], n) + 1e-6); Y = np.cross(n, X); a = rng.normal(0, 0.22); X, Y = X * math.cos(a) + Y * math.sin(a), Y * math.cos(a) - X * math.sin(a)
        slabs.append((at, np.stack([n, X * rng.choice([-1, 1]), Y * rng.choice([-1, 1, 1])]), np.array([rng.uniform(0.010, 0.045), rng.uniform(-0.05, 0.12), rng.uniform(-0.05, 0.12)])))
    bites = [(unit(np.array(d, float)), R, far) for d, R, far in (((1, 0.1, 0.25), 0.55, 0.60), ((-0.3, -1, 0.1), 0.45, 0.50), ((0.6, -0.9, 0.55), 0.35, 0.66), ((-1, 0.3, 0.2), 0.6, 0.60), ((0.2, 1, 0.3), 0.45, 0.50))]
    band = lambda q: q[:, 2] - 0.40 - 0.020 * fbm(q * np.array([2.2, 2.2, 0]), 2, 90)
    def chalk(q):
        d = plain(q); j = q @ J.T; broke = 0.030 * facets(q * np.array([1, 1, 1.4]), 0.21, 93, ease=0.03) + 0.012 * facets(q, 0.075, 94, ease=0.05)
        for c, way in gone: d = more(d, ((j - c) * way).min(1) + 0.35 * broke, 0.005)
        for c, T, deep in slabs: d = more(d, ((q - c) @ T.T + deep).min(1) + 0.3 * broke, 0.004)
        for w, R, far in bites: d = more(d, R - np.linalg.norm(q - w * (far + R) - np.array([0, 0, 0.25]), axis=1) + 0.5 * broke, 0.005)
        # The bed the flints lie in has weathered back a little, and a bed parts below it.
        z = band(q); d = d + 0.016 * np.exp(-(z / 0.045) ** 2) * step(-0.3, 0.3, fbm(q * 2.5, 2, 89)); g = np.abs(q[:, 2] - 0.13 - 0.02 * fbm(q * 1.6, 3, 88)); d = d + 0.022 * step(0.007, 0.0, g) * step(-0.1, 0.2, fbm(q * 1.4, 2, 87))
        return d + broke * step(-0.35, 0.25, fbm(q * 1.4, 2, 86)) + 0.003 * fbm(q * 11, 3, 95)
    lumps = []
    def put(a, z, s, flat, sink, struck):
        w = np.array([math.cos(a), math.sin(a), 0]); at = onto(chalk, w * 0.95 + np.array([0, 0, z]))[0]; at = at * np.array([1, 1, 0]) + np.array([0, 0, z]); side = np.array([-w[1], w[0], 0]); turn = rng.normal(0, 0.35); X = side * math.cos(turn) + w * math.sin(turn); Y = np.cross([0, 0, 1.0], X)
        lumps.append((at - w * s * sink, nodule(rng, s, flat, (5, 9), (6, 12)), s, struck, np.stack([X, Y, [0, 0, 1.0]])))
    a = 0.0
    # (One struck by the fall stands out to its middle, and shows black glass in a white ring. A whole one hardly does: its knobs were horns on the block's outline.)
    while a < 6.1: s = rng.uniform(0.15, 0.33); hit = rng.random() < 0.72; put(a + s * 0.75, 0.40 + rng.normal(0, 0.012), s, rng.uniform(0.45, 0.65), rng.uniform(-0.03, 0.08) if hit else rng.uniform(0.12, 0.26), hit); a += s * rng.uniform(0.95, 1.35)
    for k in range(9): s = rng.uniform(0.04, 0.10); put(rng.random() * 6.28, rng.choice([0.66, 0.66, 0.13]) + rng.normal(0, 0.025), s, 0.7, 0.08, rng.random() < 0.6)
    def stones_(q, skin):
        """(the flints as they stand out of the chalk, how deep in a flint)"""
        out, deep = np.full(len(q), 9.0), np.full(len(q), 9.0)
        for c, f, s, struck, turn in lumps:
            i = np.nonzero((np.abs(q - c) < s).all(1))[0]
            if not len(i): continue
            d = f((q[i] - c) @ turn.T); deep[i] = np.minimum(deep[i], d)
            out[i] = np.minimum(out[i], np.maximum(d, skin[i] - 0.016 - 0.10 * s * facets(q[i] - c, 0.45 * s, 99, ease=0.06)) if struck else more(d, skin[i] - min(0.022, 0.22 * s), 0.006))
        return out, deep
    def body(p): q = bend(p); d = chalk(q); return np.maximum(np.minimum(d, stones_(q, d)[0]), -0.24 - p[:, 2])
    m = carved(body, (-1.1, -1.1, -0.26), (1.1, 1.1, 1.25), 0.0045); m = chief(m, 0.05); p, n = m.p, m.normals()
    q = bend(p); d = many(chalk, q); deep = np.concatenate([stones_(q[i:i + 40000], d[i:i + 40000])[1] for i in range(0, len(q), 40000)]); is_ = step(0.004, 0.0, deep)
    m = Tri(p + n * (0.0035 * boxed(relief("coast-chalk"), p, n, 0.8) * (1 - is_))[:, None], m.t, None, np.c_[p, n, is_, -deep, d]); doubled(m, shut(m, 0.03, 0.006))
    def colour(r):
        on = r["on"]; t = r["tag"][on]; p, n = t[:, :3], unit(t[:, 3:6]); hollow = 1 - np.clip(r["ao"][on], 0, 1); c = boxed(tile("coast-chalk"), p, n, 0.8); c = c * (0.33 / luma(c).mean())
        c = c * (1 - 0.35 * step(0.15, 0.85, hollow)[:, None] * np.array([0.75, 0.80, 1.0]))
        weed = np.exp(-np.maximum(p[:, 2], 0) / 0.12) * np.clip(0.5 + 0.9 * fbm(p * 3, 3, 96), 0, 1) + 0.35 * step(0.15, 0.5, fbm(p * 2.2, 3, 97)); c = c * (1 - weed[:, None] * np.array([0.42, 0.30, 0.56]))
        k = step(0.35, 0.65, t[:, 6])[:, None]; c = c * (1 - k) + flint_colour(p, n, t[:, 7], 0.0080 * (1 + 0.6 * fbm(p / 0.04, 2, 98))) * k
        out = np.zeros_like(r["place"]); out[on] = c * np.array([0.965, 1.0, 1.05]); return out
    return dict(high=m, colour=colour, grade=dict(), credit=MADE, wear=0.2)


# --- slate ------------------------------------------------------------------------------------------------------------

def leaning(strike, lean):
    """A frame for split rock: along its sheets, up them, and across them. `strike` where they run, `lean` how far over (degrees)."""
    a, l = math.radians(strike), math.radians(lean); u = np.array([math.cos(a), math.sin(a), 0]); c = np.array([-math.sin(a) * math.cos(l), math.cos(a) * math.cos(l), math.sin(l)])
    return np.stack([u, np.cross(u, c), c])

def plate(rng, mid, half, n, h, run=0.012, open_=0.35, peels=(1, 3), size=0.5):
    """
    One sheet of split rock: its middle across the sheets, how that runs off along and up them, half as thick, the ways its
    edges face in its plane (k,2), how far out each stands, and what has flaked off its two faces: (side, ways, distances, how deep).
    """
    off = []
    for _ in range(int(rng.integers(*peels)) if peels[1] > peels[0] else 0):
        a = rng.uniform(0, 6.28); w = np.array([(math.cos(b), math.sin(b)) for b in (a, a + rng.uniform(1.2, 2.2))])
        at = rng.normal(0, size, 2) + np.array([(h[0] - h[1]) / 2, 0.25]); off.append((rng.choice([-1, 1]), w, w @ at, min(rng.uniform(0.003, 0.010), 0.35 * half)))
    return mid, rng.normal(0, run, 2), half - (rng.uniform(0.004, 0.008) if half > 0.012 and rng.random() < open_ else 0), n, h, off

def sheets_(p, frame, plates, wave=0.0, seed=0, shut=0.12, rag=0.010, which=False):
    """
    Split rock, `plates` side by side, each with straight broken edges. The gaps between them are open only so far in from
    the edges: `shut`. `rag`: how far a break strays from its line.
    """
    q = p @ frame.T; c, e2 = q[:, 2], q[:, :2]
    if wave: c = c + wave * fbm(q * np.array([0.8, 0.8, 0.3]), 2, seed)
    torn = rag * (1.8 * facets(q * np.array([1, 1, 2.0]), 0.17, seed + 3) + 0.7 * facets(q * np.array([1, 1, 2.0]), 0.05, seed + 4)) if rag else np.zeros(len(p))
    in_ = shut * (1 + 0.8 * fbm(q * np.array([1.5, 1.5, 4]), 2, seed + 1)) if shut else 0
    out, who, one, two = np.full(len(p), 9.0), np.zeros(len(p), int), np.full(len(p), 9.0), np.full(len(p), 9.0); lo, hi = c.min() - 0.16, c.max() + 0.16
    for k, (mid, run, half, n, h, off) in enumerate(plates):
        if mid + half + 0.1 < lo or mid - half - 0.1 > hi: continue
        at, edge = c - mid - e2 @ run, (e2 @ n.T - h).max(1) + torn; up, down = at - half, -at - half
        for side, w, far, deep in off:
            gone = deep * step(0.002, -0.002, (e2 @ w.T - far).max(1) + 1.5 * torn)
            if side > 0: up = up + gone
            else: down = down + gone
        across = np.maximum(up, down); d = np.maximum(across, edge)
        if which: who = np.where(d < out, k, who)
        out = np.minimum(out, d)
        if shut:
            # (Further in, what lies between two of them is stone too: it is never seen, and hollows there cost millions of triangles.)
            d = np.maximum(across - 0.03, edge + in_); two = np.where(d < one, one, np.minimum(two, d)); one = np.minimum(one, d)
    return who if which else np.minimum(out, two)

def broken_top(rng, left, right, top, down):
    """The edges of a plate that stands up: snapped across flat, aslant, or to a blunt point."""
    a, b = rng.normal(0, 0.10, 2); s = rng.choice([-1, 1]); way = lambda ang: (math.cos(ang), math.sin(ang)); up = math.pi / 2
    kind = rng.random(); mid, wide = (left + right) / 2, (right - left) / 2
    if kind < 0.35: t1, t2, x = up + s * rng.uniform(0.0, 0.16), up - s * rng.uniform(0.9, 1.3), s * wide * rng.uniform(0.6, 0.95)
    elif kind < 0.7: t1, t2, x = up + s * rng.uniform(0.25, 0.75), up - s * rng.uniform(0.9, 1.4), s * wide * rng.uniform(0.6, 1.0)
    else: t1, t2, x = up + s * rng.uniform(0.1, 0.5), up - s * rng.uniform(0.3, 0.9), s * wide * rng.uniform(-0.4, 0.4)
    n = np.array([way(a), way(math.pi + b), way(t1), way(t2), (0, -1)]); at = np.array([mid + x, top])
    return n, np.array([n[0] @ (right, 0), n[1] @ (left, 0), n[2] @ at, n[3] @ at, down])

def slaty(m, frame, seed, metres=(1.2, 0.6), grain=(0.006, 0.010)):
    """The skin of split rock: its faces with one picture's relief, its broken edges with the other's, line by line along the sheets."""
    p, n = m.p, m.normals(); f, e, w = laid(p, n, frame, seed, metres)
    d = f(relief("coast-slate-face")) * grain[0] * w + e(relief("coast-slate-edge", 1.0, 40)) * grain[1] * (1 - w)
    return Tri(p + n * d[:, None], m.t, None, np.c_[p, n])

def laid(p, n, frame, seed, metres):
    """How the two pictures of split rock lie on a place that faces `n`: (the faces' one, the edges' one, how much it is face)."""
    q, m = p @ frame.T, n @ frame.T; w = step(0.55, 0.8, np.abs(m[:, 2])); c = q[:, 2] + 0.0
    # (On the faces it is laid twice, the one turned: it must not be seen to come again.)
    k = step(-0.12, 0.12, fbm(q * 0.9, 3, seed + 20)); a, b = metres
    def face(t):
        s = (lambda x: x[:, None]) if t.ndim == 3 else (lambda x: x)
        return look(t, q[:, 0] / a + 0.31 * np.round(c / 0.23), q[:, 1] / a) * s(1 - k) + look(t, 0.47 - q[:, 0] / a / 1.13, 0.2 - q[:, 1] / a / 1.13) * s(k)
    side = np.abs(m[:, 0]) / np.maximum(np.hypot(m[:, 0], m[:, 1]), EPS); s1 = step(0.55, 0.8, side)
    def edge(t):
        s = (lambda x: x[:, None]) if t.ndim == 3 else (lambda x: x)
        return look(t, q[:, 1] / b, c / b) * s(s1) + look(t, q[:, 0] / b + 0.4, c / b) * s(1 - s1)
    return face, edge, w

def slate_colour(r, frame, seed, metres=(1.2, 0.6), rust=1.0, foot=0.3):
    """Dark and blue where it broke lately, rust where water comes out between the sheets, green toward the ground."""
    on = r["on"]; p, n, at = r["tag"][on][:, :3], unit(r["tag"][on][:, 3:6]), r["place"][on]; f, e, w = laid(p, n, frame, seed, metres)
    c = f(tile("coast-slate-face")) * w[:, None] + e(tile("coast-slate-edge")) * 1.05 * (1 - w)[:, None]
    q = p @ frame.T; hollow = 1 - np.clip(r["ao"][on], 0, 1)
    red = step(0.05, 0.45, fbm(q * np.array([1.7, 1.1, 5.0]), 4, seed + 30) + 0.25 * step(0.1, 0.6, hollow)) * rust
    l = luma(c)[:, None]; c = c * (1 - 0.45 * red[:, None]) + l * np.array([1.75, 0.92, 0.42]) * 0.45 * red[:, None]
    dark = step(0.12, 0.8, hollow) * 0.55; c = c * (1 - dark[:, None])
    # (The rims, where flakes come off, are pale and new.)
    green_ = np.exp(-np.maximum(at[:, 2], 0) / foot) * np.clip(0.4 + 0.9 * fbm(at * 2.3, 3, seed + 31), 0, 1) + 0.5 * step(0.1, 0.5, fbm(at * 1.3, 3, seed + 32)) * step(0.3, 0.9, unit(r["normal"][on])[:, 2])
    c = c * (1 - 0.35 * green_[:, None] * np.array([1.0, 0.65, 1.25]))
    out = np.zeros_like(r["place"]); out[on] = c
    return out

SLATE = dict(mean=0.105, chroma=0.95, hue=(0.100, 0.115, 0.135), toward=0.12, contrast=1.1)

def slate_outcrop():
    # Slate on edge: the hill's skin has gone and its sheets stand out of the turf like the pages of a book, broken off at all heights.
    F = leaning(12, 20); rng = np.random.default_rng(31); plates = []; c = -0.98; joints = np.array([-1.62, -1.02, -0.45, 0.10, 0.66, 1.18, 1.66])
    while c < 0.98:
        slab = rng.uniform(0.09, 0.30); mid = c + slab / 2
        tall = 1.62 * math.exp(-((mid + 0.12) / 0.60) ** 2) + 0.06; k = int(rng.integers(0, 2)) + (abs(mid) > 0.6); last = len(joints) - 1 - int(rng.integers(0, 2)) - (abs(mid) > 0.6)
        while k < last:
            to = min(last, k + int(rng.integers(1, 4))); x, y = joints[k] + rng.normal(0, 0.05), joints[to] + rng.normal(0, 0.05); m = (x + y) / 2
            top = tall * (1 - 0.6 * abs((m - 0.12) / 1.75) ** 1.6) * rng.uniform(0.55, 1.15) + 0.04; n, h = broken_top(rng, x, y, top, 0.9); run = rng.normal(0, 0.016, 2)
            z = c
            while z < c + slab - 0.02:
                t = min(c + slab - z, rng.uniform(0.022, 0.048) if rng.random() < 0.6 else rng.uniform(0.05, 0.11)); g = h + rng.normal(0, 0.014, len(h)); g[4] = 0.9
                if rng.random() < 0.25: g[2:4] -= rng.uniform(0.05, 0.35)
                if rng.random() < 0.18: g[int(rng.integers(0, 2))] -= rng.uniform(0.05, 0.3)
                q = plate(rng, z + t / 2, t / 2, n, g); plates.append((q[0], run + q[1] * 0.3, *q[2:])); z += t
            k = to
        c += slab
    def body(p): return np.maximum(sheets_(p + 0.010 * drift(p * 2.6, 35), F, plates, 0.05, 36, 0.024), -0.34 - p[:, 2])
    m = slaty(carved(body, (-2.2, -1.9, -0.36), (2.2, 1.9, 1.9), 0.006, along=F[2]), F, 36); doubled(m, shut(m, 0.045))
    return dict(high=m, colour=lambda r: slate_colour(r, F, 36), grade=SLATE, credit=MADE)

def slate_stack():
    # Slate lying nearly level: a knoll the frost has split sheet from sheet, its edges gone back in steps.
    F = leaning(24, 81); rng = np.random.default_rng(47); plates = []; z = -0.36
    way = np.radians(np.array([4, 66, 128, 187, 246, 312.0])); n = np.stack([np.cos(way), np.sin(way)], 1); h = np.array([0.74, 0.62, 0.52, 0.70, 0.60, 0.58]); back = np.zeros(6)
    while z < 0.98:
        t = rng.uniform(0.022, 0.045) if rng.random() < 0.55 else rng.uniform(0.045, 0.085)
        # (Each sheet ends a little otherwise than the one under it; now and then a side goes back for good.)
        back = np.clip(back + rng.normal(0, 0.012, 6), -0.05, 0.6) + 0.004
        if rng.random() < 0.30 and z > -0.1: back[int(rng.integers(6))] += rng.uniform(0.05, 0.20)
        g = h - back + rng.normal(0, 0.010, 6) - (rng.random(6) < 0.08) * rng.uniform(0.04, 0.14)
        turn_ = way + rng.normal(0, 0.05, 6); q = np.stack([np.cos(turn_), np.sin(turn_)], 1)
        if rng.random() < 0.3:
            a = rng.choice([0.1, 1.6]) + rng.normal(0, 0.15); w = np.array([[math.cos(a), math.sin(a)]]); o = rng.uniform(-0.25, 0.25)
            for side in (1, -1): plates.append(plate(rng, z + t / 2 + rng.normal(0, 0.002), t / 2, np.r_[q, side * w], np.r_[g, side * o - rng.uniform(0.002, 0.012)], 0.010, 0.4, size=0.3))
        else: plates.append(plate(rng, z + t / 2, t / 2, q, g, 0.010, 0.4, size=0.3))
        z += t
    def body(p): return np.maximum(sheets_(p + 0.008 * drift(p * 2.6, 37), F, plates, 0.03, 38, 0.022), -0.30 - p[:, 2])
    m = slaty(carved(body, (-1.1, -1.1, -0.32), (1.1, 1.1, 1.25), 0.0045, along=F[2]), F, 38); doubled(m, shut(m, 0.045, 0.006))
    return dict(high=m, colour=lambda r: slate_colour(r, F, 38, foot=0.2), grade=SLATE, credit=MADE)

def slate_chips():
    # What falls from it: flat pieces lying over each other.
    rng = np.random.default_rng(53); parts = []; F = np.eye(3)
    for k in range(44):
        s = 0.055 + 0.25 * rng.random() ** 1.7; t = float(np.clip(s * rng.uniform(0.05, 0.13), 0.010, 0.026)); sides = int(rng.integers(4, 7)); long = rng.uniform(0.5, 0.95)
        a = np.sort(np.arange(sides) / sides * 6.28 + rng.uniform(-0.42, 0.42, sides)); n = np.stack([np.cos(a), np.sin(a)], 1); h = s / 2 * np.hypot(n[:, 0], n[:, 1] * long) * rng.uniform(0.78, 1.0, sides)
        one = plate(rng, 0.0, t / 2, n, h, 0.0, 0.0, (1, 4), s * 0.22)
        # (What has flaked off one side comes to less than half of that side, and its skin is the finer the thinner it is: or there are holes in it.)
        one = (*one[:5], [(*o[:3], min(o[3], 0.35 * t / 2 / sum(b[0] == o[0] for b in one[5]))) for o in one[5]]); at = rng.uniform(-9, 9, 3) * np.array([1, 1, 0.1])
        # (Its edge worn a little, thinner at one end than at the other, by no more than a third.)
        lean = rng.normal(0, 0.03, 2); lean *= min(1, 0.33 * t / s / np.linalg.norm(lean))
        body = lambda p: sheets_(p * np.array([1, 1, 1]) + (p[:, :2] @ lean)[:, None] * np.array([0, 0, 1.0]) * np.sign(p[:, 2:3]) + 0.05 * s * drift(p / s * 1.3, 40 + k), F, [one], 0, 41 + k, shut=0, rag=0.05 * s) - 0.0008
        m = carved(body, (-s * 0.75, -s * 0.75, -t - 0.012), (s * 0.75, s * 0.75, t + 0.012), max(0.0016, s / 130), halvings=2)
        local = Tri(m.p + at, m.t); m = slaty(local, F, 55, (0.75, 0.5), (min(0.0022, 0.16 * t), 0.0028)); m.p = m.p - at; parts.append(m)
    m = heaped(parts, 0.40, 61, 0.004, True)
    return dict(high=m, colour=lambda r: slate_colour(r, F, 55, (0.75, 0.5), foot=0.02), grade=dict(SLATE, mean=0.115), credit=MADE, wear=0.3)


# --- the shore --------------------------------------------------------------------------------------------------------

def sea_boulder():
    # Hard dark rock the sea has rolled and rubbed for ages: its sides still flat, no edge left between them, a vein of quartz standing out of it, a pool on top.
    rng = np.random.default_rng(101)
    S = ring((12, 10, 1.10), (66, 18, 0.80), (112, -10, 0.80), (166, 20, 0.92), (214, -14, 0.96), (262, 12, 0.80), (318, -6, 0.90), (30, 74, 0.66), (205, 58, 0.80), (300, 46, 0.86), (120, 44, 0.90), (350, 40, 1.02), (80, -46, 0.82), (250, -44, 0.86), (350, -40, 1.02), (165, -42, 0.94))
    lie = turned(Tri(np.eye(3), np.zeros((0, 3))), 0.2, 0.17, 0.8).p; bend = lambda p: (p - np.array([0, 0, 0.40])) @ lie.T + 0.085 * drift(p * 0.95, 102)
    veins = [(unit(np.array([0.80, 0.42, 0.52])), 0.20, 0.030, None), (unit(np.array([0.25, 0.93, -0.30])), -0.14, 0.013, 1), (unit(np.array([0.93, -0.10, 0.34])), 0.36, 0.007, None)]
    def quartz(p):
        """How far outside the veins: they swell and pinch out, their sides are frayed, and bits of the rock lie in them."""
        out = np.full(len(p), 9.0); w = 0.055 * fbm(p * 1.5, 4, 103) + 0.014 * fbm(p * 8, 3, 124); thin = 0.55 + 1.35 * fbm(p * 2.2, 4, 104); fray = 0.0055 * fbm(p * 34, 3, 125)
        for n, off, half, side in veins:
            d = np.abs(p @ n - off + w) - half * np.clip(thin, -0.25, 1.6) + fray
            # (The branch leaves the great vein and does not cross it.)
            if side is not None: d = np.maximum(d, veins[0][1] - 0.02 - p @ veins[0][0])
            out = np.minimum(out, d)
        return out + 0.02 * step(0.24, 0.34, fbm(p * 12, 3, 128))
    smooth = lambda p: sided(bend(p), S, 0.07)
    # The pool, and two cups where stones have been turned round and round; old breaks, their rims long gone.
    holes = [(onto(smooth, at)[0], np.array(h), a, k) for at, h, a, k in (((-0.05, 0.02, 1.4), (0.36, 0.23, 0.17), 0.5, 0.05), ((0.52, 0.16, 1.2), (0.12, 0.09, 0.055), 0.2, 0.035), ((-0.60, 0.26, 1.1), (0.09, 0.11, 0.05), 0.9, 0.03))]
    worn = [((1.12, 0.62, 0.95), 0.40), ((-0.80, -0.92, 0.95), 0.38), ((0.25, -1.55, 0.30), 0.84), ((-1.62, 0.40, 0.20), 0.70)]
    # Flats broken off it, (way, how far out), worn since.
    flats = [(unit(np.array(w, float)), o) for w, o in (((0.75, -0.62, 0.25), 0.80), ((-0.55, 0.80, 0.30), 0.74), ((-0.88, -0.30, 0.42), 0.88), ((0.42, 0.72, 0.62), 0.82), ((-0.20, -0.70, 0.75), 0.76), ((0.95, 0.05, 0.55), 0.94))]
    # Joints in it that the sea has worked at, their lips worn round: (way, off, how wide, its wander's seed).
    joints = [(unit(np.array([-0.35, 0.90, 0.25])), 0.46, 0.011, 110), (unit(np.array([0.95, 0.20, -0.22])), -0.50, 0.008, 113)]
    # (What the stones of a winter's storm have knocked off since: their edges are still to be felt.)
    struck = [((1.08, -0.98, 1.16), 0.72), ((-1.30, -0.62, 1.02), 0.62), ((0.10, 1.42, 1.00), 0.70)]
    def body(p):
        q = bend(p); d = sided(q, S, 0.06) + 0.030 * fbm(p * 1.9, 3, 106) + 0.016 * fbm(p * 5.2, 3, 107) + 0.004 * fbm(p * 15, 3, 117)
        for c, r in worn: d = more(d, r - np.linalg.norm(p - np.array(c), axis=1), 0.09)
        for w, o in flats: d = more(d, (p - np.array([0, 0, 0.40])) @ w - o + 0.03 * fbm(p * 2.4, 3, 108), 0.035)
        chip = 0.020 * facets(p, 0.19, 126, ease=0.05) + 0.007 * facets(p, 0.06, 127, ease=0.08)
        for c, r in struck: d = more(d, r - np.linalg.norm(p - np.array(c), axis=1) + chip, 0.012)
        push = 0.05 * drift(p * 2.6, 105)
        for c, h, a, k in holes:
            e = p - c + push * h[0] / 0.36; e = np.stack([e[:, 0] * math.cos(a) + e[:, 1] * math.sin(a), e[:, 1] * math.cos(a) - e[:, 0] * math.sin(a), e[:, 2]], 1) / h; d = more(d, (1 - np.linalg.norm(e, axis=1)) * h.min(), k)
        for w, off, wide, sd in joints:
            # (Wide at the skin and nothing a hand deeper; it dies out along its way, and below the pool.)
            g = np.abs(q @ w - off + 0.08 * fbm(p * 1.5, 4, sd) + 0.012 * fbm(p * 7, 3, sd + 1) + 0.020 * facets(p, 0.24, sd + 2)); gape = wide * step(0.02, 0.5, fbm(p * 0.9, 2, sd + 9) + 0.12) * step(1.0, 0.6, p[:, 2] + 0.25 * fbm(p * 1.2, 2, sd + 3)) * np.clip(1 + d / 0.10, 0, 1) - 0.002; d = more(d, gape - g, 0.02)
        return np.maximum(d - 0.004 * step(0.004, -0.004, quartz(p)), -0.36 - p[:, 2])
    m = carved(body, (-1.7, -1.5, -0.38), (1.7, 1.5, 1.5), 0.005); p, n = m.p, m.normals(); v = many(quartz, p)
    rough = 0.25 + 0.75 * step(-0.25, 0.35, fbm(p * 1.3, 3, 109) - 0.35 * n[:, 2])
    d = 0.0042 * rough * boxed(relief("coast-searock"), p, n, 0.95) * step(-0.002, 0.004, v) - 0.004 * step(0.15, 0.5, fbm(p * 26, 2, 111)) * step(0.0, 0.3, fbm(p * 2.3, 2, 112))
    m = Tri(p + n * d[:, None], m.t, None, np.c_[p, n, v, np.zeros((len(p), 2))])
    def colour(r):
        on = r["on"]; t = r["tag"][on]; p, n, v = t[:, :3], unit(t[:, 3:6]), t[:, 6]; hollow = 1 - np.clip(r["ao"][on], 0, 1); z = r["place"][on][:, 2]
        k = step(-0.12, 0.12, fbm(p * 0.9, 3, 113))[:, None]; c = boxed(tile("coast-searock"), p, n, 0.95) * (1 - k) + boxed(tile("coast-searock"), p + 0.43, n, 1.1, turn=1.1) * k
        # (Bands in it, faint, of a lighter and a darker rock.)
        band = fbm(np.c_[p @ unit(np.array([0.3, 0.2, 0.93])) * 7 + 1.2 * fbm(p * 1.1, 3, 114), p[:, 0] * 0.4, p[:, 1] * 0.4], 4, 115); c = c * (1 + 0.42 * band[:, None])
        # The vein: milky, a little rust along its sides.
        q = step(0.003, -0.002, v)[:, None]; milk = 0.37 * (0.86 + 0.34 * fbm(p * 30, 4, 116) + 0.45 * fbm(p * 7, 3, 117))[:, None] * np.array([1.0, 0.975, 0.93]); rust = (step(0.012, 0.0, np.abs(v)) * step(0.0, 0.4, fbm(p * 5, 3, 118)))[:, None]
        c = c * (1 - q) + milk * q; c = c * (1 - 0.5 * rust) + luma(c)[:, None] * np.array([1.6, 0.95, 0.5]) * 0.5 * rust
        c = c * (1 - 0.45 * step(0.15, 0.85, hollow))[:, None]
        # Low down it is black with weed's own skin, and paler above where the salt dries.
        foot = step(0.42, 0.14, z + 0.10 * fbm(p * 2.2, 3, 119)); c = c * (1 - foot[:, None] * np.array([0.50, 0.44, 0.56]) * (1 - 0.6 * q))
        dry = step(0.55, 1.0, z) * 0.22 * (1 + fbm(p * 3, 3, 120)); c = c * (1 + dry[:, None])
        out = np.zeros_like(r["place"]); out[on] = c; return out
    return dict(high=m, colour=colour, grade=dict(mean=0.070, chroma=0.75, hue=(0.091, 0.097, 0.105), toward=0.6, contrast=1.12), credit=MADE, wear=0.35)

def sea_cobbles():
    # Shingle: stones of every hill the ice and the rivers brought down, rolled round, lying as they fell.
    rng = np.random.default_rng(141); parts = []; kinds = rng.permutation(16)
    for k in range(34):
        s = 0.045 + 0.20 * rng.random() ** 1.9; dims = s * np.array([1, rng.uniform(0.66, 0.95), rng.uniform(0.42, 0.72)]) / 2; b = ball(7 if s > 0.11 else 6); d = b.p; e = rng.uniform(2.1, 2.7)
        p = d * ((np.abs(d) ** e).sum(1) ** (-1 / e))[:, None]
        # (Worn flat here and there, and none quite even.)
        for _ in range(int(rng.integers(1, 5))): w = unit(rng.normal(size=3)); p = p - w * np.maximum(0, less(p @ w - rng.uniform(0.68, 0.92), 0 * p[:, 0] - 0.02, 0.12) + 0.02)[:, None]
        p = p * (1 + 0.05 * fbm(d * 1.3 + k * 3.7, 2, 142))[:, None] * dims; which = int(kinds[k % 16]); u = unit(p / dims)
        rho = np.sqrt(np.maximum(0, 1 - np.abs(u[:, 2]))) * 0.88; at = u[:, :2] / np.maximum(np.linalg.norm(u[:, :2], axis=1, keepdims=True), EPS) * rho[:, None]
        m = Tri(p, b.t); n = m.normals(); m.p = p + n * (s * 0.005 * cobble(at, which, True) + s * 0.006 * fbm(d * 5, 3, 143 + k))[:, None]
        m.tag = np.c_[at, np.full(len(p), which + 0.5), np.tile(np.exp(rng.normal(0, 0.16) + rng.normal(0, 0.05, 3)), (len(p), 1))]; parts.append(m)
    m = heaped(parts, 0.33, 144, 0.014)
    def colour(r):
        on = r["on"]; t = r["tag"][on]; c, kind = np.zeros((len(t), 3)), np.floor(t[:, 2]).astype(int)
        for k in range(16):
            i = kind == k
            if i.any(): c[i] = cobble(t[i][:, :2], k)
        hollow = 1 - np.clip(r["ao"][on], 0, 1); c = c * t[:, 3:6] * (1 - 0.45 * step(0.2, 0.9, hollow))[:, None]; out = np.zeros_like(r["place"]); out[on] = c; return out
    return dict(high=m, colour=colour, grade=dict(mean=0.165, chroma=0.82), credit=MADE, wear=0.12)


# --- granite ----------------------------------------------------------------------------------------------------------

def granite_():
    """The package's own picture of granite, and the height out of it."""
    if "granite" not in bake_module._tiles:
        a = wrap(picture(os.path.join(ROOT, "packages/biome/tools/scans/raw/granite.png"))); l = np.log(np.maximum(luma(a), 0.01)); h = blur(l, 1.2) - blur(l, 60); bake_module._tiles["granite"] = a, np.clip(h / (h.std() * 2.5), -1.4, 1.4)
    return bake_module._tiles["granite"]

def granite_tor():
    # What the weather leaves of a granite hill: the rock between its joints, gone round, still lying as it grew.
    rng = np.random.default_rng(121); z, layers = -0.55, []
    for thick, blocks in ((1.12, [(-0.85, 0.05, 1.55, 1.40), (0.72, -0.10, 1.50, 1.50), (0.0, 1.0, 1.7, 0.8), (-0.1, -1.1, 1.5, 0.75)]), (0.62, [(-0.72, 0.0, 1.55, 1.40), (0.76, 0.05, 1.35, 1.35)]), (0.34, [(-0.60, 0.03, 1.62, 1.32)]), (0.80, [(-0.55, 0.05, 1.50, 1.28), (0.72, -0.02, 1.02, 1.08)]), (0.40, [(-0.42, 0.05, 1.62, 1.15)]), (0.66, [(-0.50, 0.0, 1.22, 0.98)])):
        for x, y, w, l in blocks:
            # (A block that has lost what it stood on has come down.)
            low = z if x < 0.5 or z < 0.6 else z - 0.34
            layers.append((np.array([x, y, low + thick / 2]) + np.r_[rng.normal(0, 0.04, 2), 0], np.array([w, l, thick]) / 2, rng.normal(0, 0.07), rng.uniform(0.30, 0.46)))
        z += thick
    ca, sa = math.cos(0.3), math.sin(0.3)
    #: joints begun inside the blocks: level ones through them all, (how high, its wander's seed), and here and there an upright one, each block's its own: (which way, how far from its middle)
    level = [(0.20, 1), (0.88, 2), (1.88, 3), (2.52, 4)]; cut = np.random.default_rng(8); upright = [(int(cut.integers(2)), cut.uniform(-0.55, 0.55) * h) if cut.random() < 0.6 and h[2] > 0.25 else None for _, h, _, _ in layers]
    def body(p, plain=False):
        q = np.stack([p[:, 0] * ca + p[:, 1] * sa, -p[:, 0] * sa + p[:, 1] * ca, p[:, 2] - 0.05 * p[:, 0] + 0.03 * p[:, 1]], 1) + 0.055 * drift(p * 0.9, 122); out = np.full(len(p), 9.0)
        wob, some = (0, 0) if plain else (0.05 * fbm(p * 1.1, 3, 145), step(-0.3, 0.2, fbm(p * 0.9, 2, 150)))
        for (c, h, turn, r), split in zip(layers, upright):
            e = q - c; e = np.stack([e[:, 0] * math.cos(turn) + e[:, 1] * math.sin(turn), -e[:, 0] * math.sin(turn) + e[:, 1] * math.cos(turn), e[:, 2]], 1); R = min(r * h[2] * 2, h.min() * 0.9)
            k = np.abs(e) - h + R; d = np.linalg.norm(np.maximum(k, 0), axis=1) + np.minimum(k.max(1), 0) - R
            if split and not plain: g = np.abs(e[:, split[0]] - split[1][split[0]] - wob); d = more(d, np.minimum(0.014 * some - g, d + 0.08), 0.02)
            out = less(out, d, 0.07 if plain else 0.012)
        # Its skin comes off in shells, and it crumbles more in some places than in others.
        shells = 0.022 * step(-0.02, 0.02, fbm(p * 1.5, 4, 126) - 0.10) + 0.016 * step(-0.02, 0.02, fbm(p * 2.6, 4, 127) - 0.18)
        out = out + 0.035 * fbm(p * 1.9, 3, 123) + 0.014 * fbm(p * 5, 3, 124) + shells + 0.012 * facets(p, 0.22, 125, ease=0.2)
        if plain: return np.maximum(out, -0.5 - p[:, 2])
        for h, sd in level: g = np.abs(q[:, 2] - h - 0.04 * fbm(p * 1.2, 3, 130 + sd)); out = more(out, np.minimum(0.013 * step(-0.05, 0.25, fbm(p * 0.9, 2, 135 + sd)) - g, out + 0.07), 0.018)
        return np.maximum(out, -0.5 - p[:, 2])
    box = (-2.4, -2.2, -0.52), (2.4, 2.2, 3.7); m = carved(cored(body, *box), *box, 0.009); p, n = m.p, m.normals(); t = granite_()
    d = 0.0030 * boxed(t[1], p, n, 0.42) + 0.006 * fbm(p * 18, 3, 128)
    m = doubled(Tri(p + n * d[:, None], m.t, None, np.c_[p, n]), carved(cored(lambda p: body(p, True), *box), *box, 0.018))
    def colour(r):
        on = r["on"]; tg = r["tag"][on]; p, n = tg[:, :3], unit(tg[:, 3:6]); hollow = 1 - np.clip(r["ao"][on], 0, 1); k = step(-0.12, 0.12, fbm(p * 1.3, 3, 131))[:, None]
        c = boxed(t[0], p, n, 0.42) * (1 - k) + boxed(t[0], p + 0.37, n, 0.47, turn=1.0) * k; c = c / luma(c).mean() * 0.2
        # Grey with lichen on what is open, warm where it has come off lately, black streaks below the ledges.
        grey = step(-0.25, 0.25, fbm(p * 1.4, 4, 132) + 0.25 * n[:, 2])[:, None]; l = luma(c)[:, None]; c = c * (1 - grey * 0.75) + l * np.array([0.96, 1.0, 0.98]) * grey * 0.75
        ink = step(0.10, 0.5, fbm(p * np.array([6.0, 6.0, 0.5]), 4, 133)) * step(0.7, 0.2, np.abs(n[:, 2])) * step(-0.2, 0.3, fbm(p * 1.1, 2, 134)); dark = np.clip(0.55 * step(0.12, 0.8, hollow) + 0.45 * ink, 0, 0.8)[:, None]; c = c * (1 - dark * np.array([0.66, 0.64, 0.64]))
        spot = step(0.22, 0.42, fbm(p * 11, 3, 136)) * step(0.0, 0.35, fbm(p * 1.7, 3, 137)); c = c * (1 - 0.55 * spot[:, None]) + np.array([0.26, 0.27, 0.235]) * 0.55 * spot[:, None]
        out = np.zeros_like(r["place"]); out[on] = c; return out
    return dict(high=m, colour=colour, grade=dict(mean=0.185, chroma=0.85, contrast=1.05), credit=MADE)


#: sheet: (side in dots, [(thing, source, x, y, w, h in shares of the sheet, triangles by level, how far the first may lie from the scan (m), map)])
SHEETS = {
    "coastKarst": (1024, [("limestoneBoulder", limestone_boulder, FULL, (12000, 3500, 900, 220), 0.03, {})]),
    "coastPavement": (1024, [("limestonePavement", limestone_pavement, FULL, (13000, 4000, 1000, 240), 0.03, dict(lay=flared, flare=0.7))]),
    "coastStack": (1024, [("limestoneStack", limestone_stack, FULL, (13000, 4000, 1000, 240), 0.03, {})]),
    "slateOutcrop": (1024, [("slateOutcrop", slate_outcrop, FULL, (14000, 4500, 1200, 280), 0.025, dict(frame=leaning(12, 20)))]),
    "slateSmall": (1024, [("slateStack", slate_stack, (0, 0, 1, .5), (9000, 3000, 900, 220), 0.025, dict(wide=2, frame=leaning(24, 81))), ("slateChips", slate_chips, (0, .5, .5, .5), (5000, 1800, 550, 150), 0.006, dict(lay=flared, flare=1.3, lip=0.003)), ("limestoneRubble", limestone_rubble, (.5, .5, .5, .5), (4200, 1500, 450, 130), 0.008, dict(lay=discs))]),
    "coastBeach": (1024, [("chalkBlock", chalk_block, (0, 0, 1, .5), (9000, 3000, 900, 220), 0.02, dict(wide=2)), ("flints", flints, (0, .5, .5, .5), (3600, 1300, 400, 110), 0.005, dict(lay=discs)), ("seaCobbles", sea_cobbles, (.5, .5, .5, .5), (4200, 1500, 450, 130), 0.008, dict(lay=discs))]),
    "coastShore": (1024, [("seaBoulder", sea_boulder, FULL, (9000, 3000, 900, 220), 0.02, {})]),
    "coastTor": (1024, [("graniteTor", granite_tor, FULL, (13000, 4000, 1000, 240), 0.03, {})]),
}

#: How much of the grain the engine lays over all stones shows on one of these close by (1 if not here): it is granite's, and what dissolves, splits, breaks or wears smooth has less.
GRAIN = dict(limestoneBoulder=0.55, limestonePavement=0.55, limestoneStack=0.55, limestoneRubble=0.55, chalkBlock=0.35, flints=0.2, slateOutcrop=0.3, slateStack=0.3, slateChips=0.3, seaBoulder=0.55, seaCobbles=0.35)
#: (Eight sheets that go over a wire: squeezed a little harder than the wood's. Side by side at twice their size nobody could tell.)
bake_module.avif = lambda src, name, quality, *how: avif(src, name, quality - 8, *how)
bake_module.make = lambda sheet, sheets, make=bake_module.make: [dict(r, **({"grain": GRAIN[r["name"]]} if r["name"] in GRAIN else {})) for r in make(sheet, sheets)]

if __name__ == "__main__": run(SHEETS, "coast.json")
