# The rocks of the coast and the hills: chalk, limestone and slate. Made with what bake.py has.
#
#   /Applications/Blender.app/Contents/MacOS/Blender -b -noaudio -P packages/rocks/tools/scanned/coast.py -- all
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

def burrow(f, start, seed, wide, long, down=-0.15, stride=0.03):
    """A hole eaten into the skin of `f` at `start`: a crooked tube, wider and narrower."""
    rng = np.random.default_rng(seed); p, n = onto(f, start); way = unit(-n + np.array([0, 0, down])); at, r = [p + n * wide], [wide]
    for k in range(max(3, int(long / stride))):
        way = unit(way + rng.normal(0, 0.28, 3)); at.append(at[-1] + way * stride); r.append(wide * rng.uniform(0.65, 1.25))
    return np.array(at), np.array(r)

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
        low = np.minimum(root[e[:, 0]], root[e[:, 1]]); new = root.copy()
        np.minimum.at(new, e[:, 0], low); np.minimum.at(new, e[:, 1], low); new = new[new]
        if (new == root).all(): return np.unique(root, return_inverse=True)[1]
        root = new

def flared(m, flare=0.4, ease=6, margin=0.004):
    """
    The map of flat blocks without undersides: each as seen from above, its walls laid out round it, `flare` times as
    wide as they are high and hardly any below the ground. (What unwrapping makes of a dish is nearly all wall.)
    """
    of, n = pieces(m), m.normals(); e = np.concatenate([m.t[:, [0, 1]], m.t[:, [1, 2]], m.t[:, [2, 0]]]); way, q = n[:, :2].copy(), m.p[:, :2].copy()
    for _ in range(ease):
        s = way.copy()
        for i in (0, 1): s[:, i] += np.bincount(e[:, 0], way[e[:, 1], i], len(way)) + np.bincount(e[:, 1], way[e[:, 0], i], len(way))
        way = s / np.maximum(np.linalg.norm(s, axis=1, keepdims=True), EPS)
    for k in range(of.max() + 1):
        i = np.nonzero(of == k)[0]; j = i[n[i, 2] > 0.7]; j = j if len(j) > 3 else i
        lid = np.linalg.lstsq(np.c_[m.p[j, :2], np.ones(len(j))], m.p[j, 2], rcond=None)[0]; z = m.p[i, 2]
        deep = np.maximum(0, np.c_[m.p[i, :2], np.ones(len(i))] @ lid - 0.02 - np.maximum(z, -0.04)) + 0.25 * np.maximum(0, -0.04 - z)
        q[i] += way[i] * (flare * deep)[:, None] + np.array([10.0 * k, 0])
    return packed_(m, q, margin)

def told(m):
    """Says how much of the sheet a map uses, and how many metres of level ground go across it."""
    a, b = m.uv[:, 1] - m.uv[:, 0], m.uv[:, 2] - m.uv[:, 0]; s = np.abs(a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]) / 2
    f = np.cross(m.p[m.t[:, 1]] - m.p[m.t[:, 0]], m.p[m.t[:, 2]] - m.p[m.t[:, 0]]); l = np.linalg.norm(f, axis=1); up = f[:, 2] > 0.7 * l
    print(f"  map: {s.sum():.0%} of the sheet used, {math.sqrt(l[up].sum() / 2 / s[up].sum()) * 1000:.0f} mm across it where it faces up", flush=True)

#: (A thing can bring how it is laid out: `lay` in its map.)
bake_module.unwrap = lambda m, lay=None, shrink_below=None, **how: lay(m, **how) if lay else unwrap(m, shrink_below=shrink_below, **how)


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

def heaped(parts, spread, seed, sunk=0.0, sheets=False, apart_=0.03):
    """
    Pieces dropped one after another over a round of `spread` m, the biggest first, as they come to rest: `sunk` (m) into
    the ground. Each without its underside, so that it is one patch of the map: what faces down of `sheets`, of lumps what is under the ground.
    """
    rng = np.random.default_rng(seed); parts = sorted(parts, key=lambda m: -np.ptp(m.p, 0).max()); shapes, puts = [], []
    look_ = unit(np.random.default_rng(1).normal(size=(90, 3)))
    for k, m in enumerate(parts):
        shapes.append(m.p[np.unique((m.p @ look_.T).argmax(0))]); a, r = rng.random() * 6.28, spread * math.sqrt(rng.random())
        puts.append((np.array([r * math.cos(a), r * math.sin(a), 0.10 + apart_ * k]), turned(Tri(np.eye(3), np.zeros((0, 3))), rng.random() * 6.28, rng.normal(0, 0.25), rng.random() * 6.28).p.T))
    out = []
    for m, M in zip(parts, settled(shapes, puts, spread * 1.5)):
        m = Tri(m.p @ M[:3, :3].T + M[:3, 3] - np.array([0, 0, sunk]), m.t, None, m.tag); z = m.p[:, 2]
        if sheets: n = m.normals(); a, b, c = (m.p[m.t[:, i]] for i in range(3)); f = unit(np.cross(b - a, c - a)); m = m.keep(~((f[:, 2] < -0.3) & (n[m.t][..., 2].max(1) < 0.25)))
        else: m = m.keep((z > max(-0.006, z.min() + 0.06 * np.ptp(z)))[m.t].all(1))
        out.append(m.largest(0.3))
    return join(out)

def discs(m, margin=0.006):
    """The map of loose lumps without their undersides: each as the sky sees it, its sides laid out round it as far as they are high."""
    of, n, q = pieces(m), m.normals(), np.zeros((len(m.p), 2))
    for k in range(of.max() + 1):
        i = np.nonzero(of == k)[0]; lo, hi = m.p[i].min(0), m.p[i].max(0); half = (hi - lo) / 2; j = i[np.abs(n[i, 2]) < 0.3]
        # (Its middle is as high as its sides are.)
        c = np.r_[(lo + hi)[:2] / 2, np.median(m.p[j, 2]) if len(j) > 3 else (lo + hi)[2] / 2]; d = unit((m.p[i] - c) / np.r_[half[:2], max(hi[2] - c[2], 0.3 * half[2])]); a = np.arccos(np.clip(d[:, 2], -1, 1))
        q[i] = d[:, :2] * half[:2] * (a / np.maximum(np.sin(a), 0.02))[:, None] + np.array([10.0 * k, 0])
    return packed_(m, q, margin)

def packed_(m, q, margin):
    """Lays the pieces of a map given in metres by corner on the sheet."""
    uv = q[m.t]; uv = (uv - uv.min((0, 1))) / np.ptp(uv.reshape(-1, 2), 0).max()
    o = to_blender(Tri(m.p, m.t, uv), "packed"); only(o)
    bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT"); bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(rotate=True, scale=True, margin_method="FRACTION", margin=margin, shape_method="CONCAVE")
    bpy.ops.object.mode_set(mode="OBJECT")
    out = from_blender(o); bpy.data.objects.remove(o); told(out); return out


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
        a = wrap(a); bake_module._tiles[key] = a * ((0.40, 0.020)[which] / luma(a).mean())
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

def shell(rng, s, near_=0.24):
    """A piece struck off a lump about `s` m long: the hollow a shell-shaped break leaves, as a ball that is taken away: (its middle, its radius)."""
    d = unit(rng.normal(size=3) * np.array([1, 1, 0.8])); R = s * rng.uniform(0.7, 2.2); return d * (R + s * rng.uniform(0.02, near_)), R

def flint_colour(p, n, deep, rind):
    """White rind so far in, `rind` m, then black glass."""
    k = step(-0.0006, 0.0008, deep - rind)[:, None]
    white, black = boxed2(flint(0), p, n, 0.16), boxed2(flint(1), p, n, 0.16)
    grey = step(0.0, 0.004, deep - rind)[:, None]; black = black * (1 + 2.2 * (1 - grey))
    return white * (1 - k) + black * k

def flints():
    # Flint out of the chalk: knobbly lumps in a white rind, and the broken ones show black glass.
    rng = np.random.default_rng(83); parts = []
    for k in range(15):
        s = 0.06 + 0.15 * rng.random() ** 1.3; f = nodule(rng, s, rng.uniform(0.65, 0.95)); cuts = [shell(rng, s) for _ in range(int(rng.integers(1, 4)))] if rng.random() < 0.72 else []; q = rng.uniform(-9, 9, 3); hit = rng.normal(size=3) * s * 0.3
        def body(p):
            d = f(p); ripple = 0.004 * s * np.sin(np.linalg.norm(p - hit, axis=1) / (0.035 * s) + 1.5 * fbm(p / s * 3, 2, k))
            for c, R in cuts: d = np.maximum(d, R - np.linalg.norm(p - c, axis=1) + ripple)
            return d
        m = carved(body, (-s * 0.85,) * 3, (s * 0.85,) * 3, max(0.0011, s / 120), halvings=2); n = m.normals(); deep = -many(f, m.p); old = deep < 0.0012
        d = np.where(old, 0.0010 * boxed2(flint(0, True), m.p + q, n, 0.16) + 0.0012 * fbm(m.p / 0.012, 3, k), 0.0002 * boxed2(flint(1, True), m.p + q, n, 0.16)); m.tag = np.c_[m.p + q, n, deep, np.full(len(m.p), rng.uniform(0.0022, 0.0045)), np.zeros(len(m.p))]
        m.p = m.p + n * d[:, None]; parts.append(m)
    m = heaped(parts, 0.27, 84, 0.010)
    def colour(r):
        on = r["on"]; t = r["tag"][on]; rind = t[:, 7] * (1 + 0.5 * fbm(t[:, :3] / 0.03, 2, 85)); c = flint_colour(t[:, :3], unit(t[:, 3:6]), t[:, 6], rind)
        dirt = step(0.1, 0.8, 1 - np.clip(r["ao"][on], 0, 1)) * 0.5 + 0.35 * step(0.0, 0.5, fbm(t[:, :3] / 0.05, 3, 86)); out = np.zeros_like(r["place"]); out[on] = c * (1 - dirt[:, None] * np.array([0.42, 0.52, 0.68])); return out
    return dict(high=m, colour=colour, grade=dict(), credit=MADE, wear=0.15)

def chalk_block():
    # A block come down from a chalk face: soft, its corners broken off along its joints, and through it a band of flints.
    rng = np.random.default_rng(91)
    S = ring((4, 4, 0.60), (58, -6, 0.64), (94, 6, 0.50), (139, 14, 0.60), (182, -5, 0.62), (228, 8, 0.66), (272, -3, 0.54), (321, 12, 0.60), (30, 82, 0.86), (205, 52, 0.86), (335, 44, 0.88), (85, 38, 0.80), (262, 30, 0.72), (15, -30, 0.62))
    lie = turned(Tri(np.eye(3), np.zeros((0, 3))), 0.3, 0.24, 2.4).p; bend = lambda p: p @ lie.T + 0.020 * drift(p * 1.6, 92); J = turned(Tri(np.eye(3), np.zeros((0, 3))), 0.22, 0.06, 1.0).p
    # (What has gone along the joints: a corner each time, with flat sides, open to the outside.)
    gone = [((0.40, 0.18, 0.56), (1, 1, 1)), ((-0.40, 0.22, 0.30), (-1, 1, 1)), ((-0.10, -0.42, 0.62), (-1, -1, 1)), ((0.47, -0.28, 0.12), (1, -1, 1)), ((-0.52, -0.30, 0.16), (-1, -1, -1))]
    bites = [(unit(np.array(d, float)), R, far) for d, R, far in (((1, 0.1, 0.25), 0.55, 0.60), ((-0.3, -1, 0.1), 0.45, 0.52), ((0.6, -0.9, 0.55), 0.35, 0.68), ((-1, 0.3, 0.2), 0.6, 0.60), ((0.2, 1, 0.3), 0.45, 0.52))]
    def chalk(q):
        d = sided(q, S, 0.007); j = q @ J.T; broke = 0.055 * facets(q * np.array([1, 1, 1.5]), 0.30, 93, ease=0.06) + 0.020 * facets(q, 0.105, 94, ease=0.08)
        for c, way in gone: d = more(d, -((np.array(c) - j) * np.array(way)).max(1) + 0.4 * broke, 0.007)
        for w, R, far in bites: d = more(d, R - np.linalg.norm(q - w * (far + R) - np.array([0, 0, 0.25]), axis=1), 0.007)
        return d + 0.6 * broke + 0.004 * fbm(q * 9, 3, 95)
    lumps = []
    for k in range(20):
        a = (k + rng.uniform(-0.25, 0.25)) / 20 * 6.28; w = np.array([math.cos(a), math.sin(a), 0]); p, z = w * 0.9, 0.38 + rng.normal(0, 0.014)
        for _ in range(40): p = p - w * float(np.clip(chalk((p + np.array([0, 0, z]))[None])[0], -0.03, 0.05))
        s = rng.uniform(0.10, 0.23); lumps.append((p - w * s * rng.uniform(0.04, 0.22) + np.array([0, 0, z]), nodule(rng, s, 0.6), s, rng.random() < 0.68))
    for k in range(6):
        a = rng.random() * 6.28; w = np.array([math.cos(a), math.sin(a), 0]); p, z = w * 0.9, rng.uniform(0.05, 0.7)
        for _ in range(40): p = p - w * float(np.clip(chalk((p + np.array([0, 0, z]))[None])[0], -0.03, 0.05))
        s = rng.uniform(0.035, 0.08); lumps.append((p - w * s * 0.1 + np.array([0, 0, z]), nodule(rng, s, 0.8), s, rng.random() < 0.6))
    def stones_(q, skin):
        """(the flints as they stand out of the chalk, how deep in a flint)"""
        out, deep = np.full(len(q), 9.0), np.full(len(q), 9.0)
        for c, f, s, struck in lumps:
            i = np.nonzero((np.abs(q - c) < s).all(1))[0]
            if not len(i): continue
            d = f(q[i] - c); deep[i] = np.minimum(deep[i], d)
            out[i] = np.minimum(out[i], np.maximum(d, skin[i] - 0.010 - 0.10 * s * facets(q[i] - c, 0.45 * s, 99, ease=0.10)) if struck else d)
        return out, deep
    def body(p): q = bend(p); d = chalk(q); return np.maximum(np.minimum(d, stones_(q, d)[0]), -0.24 - p[:, 2])
    m = carved(body, (-1.1, -1.1, -0.26), (1.1, 1.1, 1.25), 0.0045); p, n = m.p, m.normals()
    q = bend(p); d = many(chalk, q); deep = np.concatenate([stones_(q[i:i + 40000], d[i:i + 40000])[1] for i in range(0, len(q), 40000)]); is_ = step(0.004, 0.0, deep)
    m = Tri(p + n * (0.0045 * boxed(relief("coast-chalk"), p, n, 0.8) * (1 - is_))[:, None], m.t, None, np.c_[p, n, is_, -deep, d])
    def colour(r):
        on = r["on"]; t = r["tag"][on]; p, n = t[:, :3], unit(t[:, 3:6]); hollow = 1 - np.clip(r["ao"][on], 0, 1); c = boxed(tile("coast-chalk"), p, n, 0.8); c = c * (0.40 / luma(c).mean())
        c = c * (1 - 0.35 * step(0.15, 0.85, hollow)[:, None] * np.array([0.75, 0.80, 1.0]))
        weed = np.exp(-np.maximum(p[:, 2], 0) / 0.12) * np.clip(0.5 + 0.9 * fbm(p * 3, 3, 96), 0, 1) + 0.35 * step(0.15, 0.5, fbm(p * 2.2, 3, 97)); c = c * (1 - weed[:, None] * np.array([0.42, 0.30, 0.56]))
        k = step(0.35, 0.65, t[:, 6])[:, None]; c = c * (1 - k) + flint_colour(p, n, t[:, 7], 0.0055 * (1 + 0.4 * fbm(p / 0.04, 2, 98))) * k
        out = np.zeros_like(r["place"]); out[on] = c * np.array([0.965, 1.0, 1.05]); return out
    return dict(high=m, colour=colour, grade=dict(), credit=MADE, wear=0.55)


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
            d = np.maximum(across, edge + in_); two = np.where(d < one, one, np.minimum(two, d)); one = np.minimum(one, d)
    return who if which else np.minimum(out, two - 0.015)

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
    def body(p): return np.maximum(sheets_(p + 0.010 * drift(p * 2.6, 35), F, plates, 0.05, 36), -0.34 - p[:, 2])
    m = slaty(carved(body, (-2.2, -1.9, -0.36), (2.2, 1.9, 1.9), 0.0065, along=F[2]), F, 36)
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
    def body(p): return np.maximum(sheets_(p + 0.008 * drift(p * 2.6, 37), F, plates, 0.03, 38, shut=0.10), -0.30 - p[:, 2])
    m = slaty(carved(body, (-1.1, -1.1, -0.32), (1.1, 1.1, 1.25), 0.0045, along=F[2]), F, 38)
    return dict(high=m, colour=lambda r: slate_colour(r, F, 38, foot=0.2), grade=SLATE, credit=MADE)

def slate_chips():
    # What falls from it: flat pieces lying over each other.
    rng = np.random.default_rng(53); parts = []; F = np.eye(3)
    for k in range(44):
        s = 0.055 + 0.25 * rng.random() ** 1.7; t = float(np.clip(s * rng.uniform(0.05, 0.13), 0.006, 0.026)); sides = int(rng.integers(4, 7)); long = rng.uniform(0.5, 0.95)
        a = np.sort(np.arange(sides) / sides * 6.28 + rng.uniform(-0.42, 0.42, sides)); n = np.stack([np.cos(a), np.sin(a)], 1); h = s / 2 * np.hypot(n[:, 0], n[:, 1] * long) * rng.uniform(0.78, 1.0, sides)
        one = plate(rng, 0.0, t / 2, n, h, 0.0, 0.0, (1, 4), s * 0.22); at = rng.uniform(-9, 9, 3) * np.array([1, 1, 0.1])
        # (Its edge worn a little, thinner at one end than at the other.)
        lean = rng.normal(0, 0.03, 2)
        body = lambda p: sheets_(p * np.array([1, 1, 1]) + (p[:, :2] @ lean)[:, None] * np.array([0, 0, 1.0]) * np.sign(p[:, 2:3]) + 0.05 * s * drift(p / s * 1.3, 40 + k), F, [one], 0, 41 + k, shut=0, rag=0.05 * s) - 0.0008
        m = carved(body, (-s * 0.75, -s * 0.75, -t - 0.012), (s * 0.75, s * 0.75, t + 0.012), max(0.0016, s / 130), halvings=2)
        local = Tri(m.p + at, m.t); m = slaty(local, F, 55, (0.75, 0.5), (0.0022, 0.0028)); m.p = m.p - at; parts.append(m)
    m = heaped(parts, 0.40, 61, 0.004, True)
    return dict(high=m, colour=lambda r: slate_colour(r, F, 55, (0.75, 0.5), foot=0.02), grade=dict(SLATE, mean=0.115), credit=MADE, whole=True, wear=0.3)


#: sheet: (side in dots, [(thing, source, x, y, w, h in shares of the sheet, triangles by level, how far the first may lie from the scan (m), map)])
SHEETS = {
    "coastKarst": (1024, [("limestoneBoulder", limestone_boulder, FULL, (12000, 3500, 900, 220), 0.03, {})]),
    "coastPavement": (1024, [("limestonePavement", limestone_pavement, FULL, (13000, 4000, 1000, 240), 0.03, dict(lay=flared))]),
    "coastStack": (1024, [("limestoneStack", limestone_stack, FULL, (13000, 4000, 1000, 240), 0.03, {})]),
    "slateOutcrop": (1024, [("slateOutcrop", slate_outcrop, FULL, (14000, 4500, 1200, 280), 0.02, {})]),
    "slateSmall": (1024, [("slateStack", slate_stack, (0, 0, 1, .5), (9000, 3000, 900, 220), 0.02, {}), ("slateChips", slate_chips, (0, .5, .5, .5), (5000, 1800, 550, 150), 0.006, {}), ("limestoneRubble", limestone_rubble, (.5, .5, .5, .5), (4200, 1500, 450, 130), 0.008, dict(lay=discs))]),
    "coastChalk": (1024, [("chalkBlock", chalk_block, (0, 0, 1, .5), (9000, 3000, 900, 220), 0.02, {}), ("flints", flints, (0, .5, .5, .5), (3600, 1300, 400, 110), 0.005, dict(lay=discs))]),
}

if __name__ == "__main__": run(SHEETS, "coast.json")
