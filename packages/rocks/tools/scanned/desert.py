# The rocks of the dry lands: red sandstone, and what volcanoes leave. Made with what bake.py has.
#
#   /Applications/Blender.app/Contents/MacOS/Blender -b -noaudio -P packages/rocks/tools/scanned/desert.py -- all
#   COARSE=3 ... -- desertBoulder     (a quick look: every cell three times as wide; do not ship what it writes)
#
# A sheet's name must not be one of another group's: their pictures lie in one folder.
#
# These are carved, not pushed about: a stone is a function of place, how far (m) that lies outside it, below 0 inside.
# So a bed is a plane through all of it, a soft bed is worn back under a hard one, a crack goes in and a bubble is a
# hole. `solid` finds the surface; the last few millimetres of relief are then laid on along its normals.

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from bake import *
import pyopenvdb as vdb
from concurrent.futures import ThreadPoolExecutor

COARSE = float(os.environ.get("COARSE", 1))
HANDS = 6
rad = math.radians


# --- noise, places --------------------------------------------------------------------------------------------------

_ways = (unit(np.random.default_rng(5).normal(size=(4096, 3))) * 1.6).astype(np.float32)
def hum(p, seed=0):
    """Smooth noise in about -1..1, like kit's `noise` and twice as quick: a solid asks for it a hundred million times."""
    p = np.asarray(p, np.float32); i = np.floor(p); f = p - i; i = i.astype(np.int32)
    u = f * f * f * (f * (f * 6 - 15) + 10)
    with np.errstate(over="ignore"):
        hx, hy, hz = ([(i[:, a] + k) * np.int32(m) + np.int32(more) for k in (0, 1)] for a, m, more in ((0, 374761393, 0), (1, 668265263, 0), (2, 1274126177, (seed * 7919 + 13) & 0x3FFFFFFF)))
        out = 0
        for x in (0, 1):
            for y in (0, 1):
                hxy, w = hx[x] ^ hy[y], (u[:, 0] if x else 1 - u[:, 0]) * (u[:, 1] if y else 1 - u[:, 1])
                for z in (0, 1):
                    h = hxy ^ hz[z]; h = (h ^ (h >> 15)) * np.int32(-2048144789)
                    g = _ways[(h >> 19) & 4095]
                    out = out + w * (u[:, 2] if z else 1 - u[:, 2]) * (g[:, 0] * (f[:, 0] - x) + g[:, 1] * (f[:, 1] - y) + g[:, 2] * (f[:, 2] - z))
    return out

def hums(p, octaves=4, seed=0, gain=0.5):
    out, a, s = 0, 1.0, 0.0
    for k in range(octaves): out = out + a * hum(p * 2.03 ** k + 17.3 * k, seed + k); s += a; a *= gain
    return out / s

def pulled(p, size, by, seed, octaves=2):
    """The places themselves pushed about by up to about `by` (m), in swirls `size` wide: straight things come out less so."""
    return p + by * np.stack([hums(p / size + 31.7 * k, octaves, seed + 50 + 10 * k) for k in range(3)], 1)

def shared(f, *of, size=1 << 17):
    """`f` over long arrays, a stretch at a time, by a few threads."""
    n = len(of[0])
    if n <= size: return f(*of)
    with ThreadPoolExecutor(HANDS) as pool: return np.concatenate(list(pool.map(lambda i: f(*(a[i:i + size] for a in of)), range(0, n, size))))

az = lambda deg, up=0.0: (math.cos(rad(deg)), math.sin(rad(deg)), up)

def frame(yaw=0.0, tilt=0.0, toward=0.0):
    """Axes turned by `yaw` about the upright and then leaned over by `tilt` toward `toward` (degrees), as rows."""
    x, y = math.cos(rad(toward + 90)), math.sin(rad(toward + 90)); c, s = math.cos(rad(tilt)), math.sin(rad(tilt))
    K = np.array([[0, 0, y], [0, 0, -x], [-y, x, 0]]); lean = np.eye(3) + s * K + (1 - c) * K @ K
    a = rad(yaw); return (lean @ np.array([[math.cos(a), -math.sin(a), 0], [math.sin(a), math.cos(a), 0], [0, 0, 1]])).T


# --- solids -----------------------------------------------------------------------------------------------------------

def both(a, b, r=0.0):
    """Inside both of two, the edge between them rounded by `r`."""
    if r <= 0: return np.maximum(a, b)
    return np.minimum(np.maximum(a, b) + r, 0) - r + np.hypot(np.maximum(a + r, 0), np.maximum(b + r, 0))

def without(a, b, r=0.0): return both(a, -b, r)
def both_out(a, b, r=0.0): return -both(-a, -b, r)

def slit(f, off, wide, deep):
    """
    A crack along where `off` is 0, `wide`, going `deep` in from the surface and wider at its mouth. Let it end by getting
    shallow, not thin: where its mouth (2.8 times `wide`) is less than a cell and a half, it breaks into dashes.
    """
    return np.maximum(f, np.minimum(wide * (0.5 + 0.9 * np.exp(np.minimum(f, 0) / 0.02)) - np.abs(off), f + deep))

def hull(n, d, r):
    """A body with flat sides facing `n`, `d` out, its edges rounded over about `r`."""
    n, d = np.asarray(n, np.float32), np.asarray(d, np.float32)
    def f(p):
        x = (p.astype(np.float32) @ n.T - d) / r; m = x.max(1)
        return r * (m + np.log(np.exp(x - m[:, None]).sum(1)))
    return f

def corners_of(n, d):
    """The corners of the body those sides enclose."""
    out = []
    for i in range(len(n)):
        for j in range(i):
            for k in range(j):
                M = n[[i, j, k]]
                if abs(np.linalg.det(M)) < 1e-3: continue
                x = np.linalg.solve(M, d[[i, j, k]])
                if (n @ x <= d + 1e-6).all(): out.append(x)
    return np.array(out)

class Block:
    """
    A broken block: flat sides [(way it faces, how far out)], `bevels` smaller flats where its edges and corners have
    gone, `scars` shallow shells knocked out along what edges are left. `beds`: many a scar stops at a level of these,
    as a break does in bedded stone.
    """
    def __init__(self, sides, seed, r=0.02, bevels=20, deep=(0.01, 0.12), scars=24, wide=(0.2, 1.1), bite=(0.012, 0.06), beds=None, at=(0, 0, 0)):
        rng = np.random.default_rng(seed); n, d = unit(np.array([k[0] for k in sides], float)), np.array([k[1] for k in sides], float)
        V = corners_of(n, d); self.at = np.array(at, float)
        for _ in range(bevels):
            v = V[rng.integers(len(V))]; near = np.argsort(d - n @ v)[:3]; w = rng.random(3) + 0.15
            if rng.random() < 0.6: w[2] *= 0.1
            way = unit(w @ n[near] + rng.normal(0, 0.10, 3)); out = (V @ way).max() - deep[0] - (deep[1] - deep[0]) * rng.random() ** 2
            n, d = np.concatenate([n, way[None]]), np.append(d, out)
        self.f, self.n, self.d, self.scars = hull(n, d, r), n, d, []
        for _ in range(scars * 30):
            if len(self.scars) >= scars: break
            way = unit(rng.normal(size=3)); t = np.where(n @ way > 1e-6, d / np.maximum(n @ way, 1e-6), 1e9); i, j = np.argsort(t)[:2]
            if t[j] / t[i] > 1.10 or n[i] @ n[j] > 0.86: continue
            R = wide[0] + (wide[1] - wide[0]) * rng.random() ** 1.6; x = way * t[i]; axis = unit(n[i] * (0.3 + rng.random()) + n[j] * (0.3 + rng.random()) + rng.normal(0, 0.12, 3))
            stop = (-9.0, 9.0)
            if beds is not None and rng.random() < 0.65:
                k = beds.parting(beds.at((x + self.at)[None])[0])
                stop = (k - 0.03 * rng.random(), 9.0) if rng.random() < 0.6 else (-9.0, k + 0.03 * rng.random())
            self.scars.append((x + axis * (R - bite[0] - (bite[1] - bite[0]) * rng.random() ** 1.5), R, stop))
    def __call__(self, p, s=None, whole=False):
        p = p - self.at; f = self.f(p)
        if whole: return f
        for c, R, (low, high) in self.scars:
            bite = R - np.linalg.norm(p - c, axis=1)
            if s is not None and low > -9: bite = np.minimum(bite, s - low)
            if s is not None and high < 9: bite = np.minimum(bite, high - s)
            f = np.maximum(f, bite)
        return f

def plan(xy, corners):
    """How far places lie outside a polygon."""
    d, odd = np.full(len(xy), 1e9, np.float32), np.zeros(len(xy), bool)
    c = np.asarray(corners, np.float32)
    for a, b in zip(c, np.roll(c, -1, 0)):
        e, w = b - a, xy - a; k = np.clip((w @ e) / (e @ e), 0, 1)
        d = np.minimum(d, (w[:, 0] - k * e[0]) ** 2 + (w[:, 1] - k * e[1]) ** 2)
        odd ^= ((a[1] > xy[:, 1]) != (b[1] > xy[:, 1])) & (w[:, 0] < e[0] * w[:, 1] / (e[1] if abs(e[1]) > 1e-9 else 1e-9))
    return np.where(odd, -1, 1) * np.sqrt(d)

def on_skin(f, deg, z, far=4.0):
    """Where a ray from outside, level with `z`, first meets a solid."""
    way = np.array([math.cos(rad(deg)), math.sin(rad(deg)), 0]); r = np.linspace(far, 0, 1600)
    return way * r[np.argmax(f(way * r[:, None] + [0, 0, z]) < 0)] + [0, 0, z]

def spots(f, seed, count, wide, deg=(0, 360), z=(0.2, 1.8), bias=1.6, apart=0.0):
    """Places on a solid's skin, each with a size out of `wide`, the small ones more often; none nearer another than `apart` of their two sizes."""
    rng = np.random.default_rng(seed); out = []
    for _ in range(count):
        at, r = on_skin(f, deg[0] + (deg[1] - deg[0]) * rng.random(), z[0] + (z[1] - z[0]) * rng.random()), wide[0] + (wide[1] - wide[0]) * rng.random() ** bias
        if all(np.linalg.norm(at - c) > apart * (r + w) for c, w in out): out.append((at, r))
    return out

def surface(g):
    """The surface where a grid's numbers are 0, in its own steps."""
    p, q = g.convertToQuads(0); p, q = p.astype(np.float64), q.astype(np.int64)
    return p, np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]])

def round_about(a, less, r):
    """Each place takes the least (np.minimum) or the most (np.maximum) of those up to `r` steps from it."""
    for axis in list(range(3)) * r:
        b, x = a.copy(), np.moveaxis(a, axis, 0); y = np.moveaxis(b, axis, 0); less(y[1:], x[:-1], out=y[1:]); less(y[:-1], x[1:], out=y[:-1]); a = b
    return a

def bridged(a, r):
    """
    The same solid with every crack and hole narrower than `2 * r` steps drawn straight over: each place takes the least of
    those round it, and then the most of that. Flat and round sides come back to where they were, to a fraction of a step.
    """
    return round_about(round_about(a, np.minimum, r), np.maximum, r)

def trimmed(a, r=1, more=2):
    """
    The same solid without its leaves and splinters: what is thinner than `2 * r` steps may stand out no more than `more`
    steps from the rest. (The grid breaks such things up into rows of teeth.) Sides, edges and corners stay as they are.
    """
    return np.maximum(a, round_about(round_about(a, np.maximum, r), np.minimum, r + more))

def outward(m, floor, crumbs):
    """Wound to face out, its floor off, and without crumbs and the holes that never break the surface: nobody sees those."""
    a, b, c = (m.p[m.t[:, k]] for k in range(3)); m = Tri(m.p, m.t[:, ::-1]) if (np.cross(b, c) * a).sum() < 0 else m
    m = m.largest(crumbs); m = m.keep((m.p[:, 2] > floor)[m.t].any(1)); a, b, c = (m.p[m.t[:, k]] - [*m.p[0, :2], floor] for k in range(3)); of = pieces_of(m.t, len(m.p))
    return m.keep((np.bincount(of, (np.cross(b, c) * a).sum(1)) > 0)[of])

def solid(body, shape, lo, hi, cell, reach, crumbs=0.002, gap=0.012, leaf=1):
    """
    The surface where `shape` is 0, in triangles about `cell` wide. `body` is the same thing in the rough: only where it
    has its surface within `reach` is `shape` asked at all. What lies at the box's floor is left open: it is under the ground.
    With it goes its `cage`, what the levels of detail are made from: the same, its narrow cracks (`gap`; 0: none) bridged.
    `leaf`: what is thinner than twice so many cells is trimmed (0: nothing is).
    """
    B, cell, lo = 16, cell * COARSE, np.array(lo, float)
    n = np.ceil((np.array(hi) - lo) / cell / B).astype(int)
    at = np.stack(np.meshgrid(*[np.arange(k) for k in n], indexing="ij"), -1).reshape(-1, 3)
    off = shared(body, lo + (at + 0.5) * B * cell)
    near = np.abs(off) < B * cell * 0.9 + reach
    g = vdb.FloatGrid(1.0)
    for i in (at[(off < 0) & ~near] * B).tolist(): g.fill(tuple(i), tuple(k + B - 1 for k in i), -1.0)
    box = np.stack(np.meshgrid(*[np.arange(B)] * 3, indexing="ij"), -1).reshape(1, -1, 3); todo = at[near] * B
    def one(k): return np.clip(shape((todo[k:k + 24, None] + box).reshape(-1, 3) * cell + lo), -0.999, 0.999).astype(np.float32).reshape(-1, B, B, B)
    with ThreadPoolExecutor(HANDS) as pool:
        for k, got in zip(range(0, len(todo), 24), pool.map(one, range(0, len(todo), 24))):
            for i, a in zip(todo[k:k + 24].tolist(), got): g.copyFromArray(a, ijk=tuple(i))
    k = 4; a = np.ones(n * B + 2 * k, np.float32); g.copyToArray(a, ijk=(-k,) * 3)
    def whole(a): h = vdb.FloatGrid(1.0); h.copyFromArray(a, ijk=(-k,) * 3); return outward(Tri(*(lambda p, t: (p * cell + lo, t))(*surface(h))), lo[2] + cell * 1.01, crumbs)
    if leaf: a = trimmed(a, leaf)
    m = whole(a); m.cage = whole(bridged(a, max(1, round(gap / cell)))) if gap else m
    print(f"  solid: {len(todo) * B ** 3 / 1e6:.1f} M places asked, {len(m.t)} triangles, {len(m.cage.t)} with its cracks bridged", flush=True)
    return m

def as_was(m, out):
    """What is known of a mesh besides its corners, handed on."""
    if hasattr(m, "cage"): out.cage = m.cage
    if hasattr(m, "of") and len(m.of) == len(out.p): out.of = m.of
    return out

def finer(m):
    """Every triangle cut in four, the new corners eased toward a round surface; its tags come along, and whose each corner is (`of`)."""
    e = np.concatenate([m.t[:, [0, 1]], m.t[:, [1, 2]], m.t[:, [2, 0]]]); s = np.sort(e, 1)
    _, first, inv = np.unique(s[:, 0] * len(m.p) + s[:, 1], return_index=True, return_inverse=True)
    n = m.normals(); a, b = s[first].T
    # (After Boubekeur and Alexa's Phong tessellation: an edge's middle drawn onto its ends' tangent planes.)
    mid = (m.p[a] + m.p[b]) / 2; on = lambda i: mid - ((mid - m.p[i]) * n[i]).sum(1, keepdims=True) * n[i]
    mid = mid * 0.4 + (on(a) + on(b)) / 2 * 0.6
    k = len(m.p) + inv.reshape(3, -1)
    t = np.concatenate([np.stack([m.t[:, 0], k[0], k[2]], 1), np.stack([m.t[:, 1], k[1], k[0]], 1), np.stack([m.t[:, 2], k[2], k[1]], 1), k.T])
    out = Tri(np.concatenate([m.p, mid]), t, None, None if m.tag is None else np.concatenate([m.tag, (m.tag[a] + m.tag[b]) / 2]))
    if hasattr(m, "of"): out.of = np.concatenate([m.of, m.of[a]])
    return as_was(m, out)

def bulge(m, wide):
    """How far each corner stands out over the surface round it `wide` (m) across, in shares of that: edges over 0, hollows under it."""
    a, b = np.concatenate([m.t[:, [0, 1]], m.t[:, [1, 2]], m.t[:, [2, 0]]]).T; k = np.maximum(np.bincount(a, minlength=len(m.p)), 1)
    mean = lambda v: np.stack([np.bincount(a, v[b, i], len(m.p)) / k for i in range(3)], 1)
    q, edge = m.p, np.median(np.linalg.norm(m.p[a[::97]] - m.p[b[::97]], axis=1))
    for _ in range(max(1, int((wide / edge) ** 2 * 0.5))): q = q * 0.4 + mean(q) * 0.6
    return ((m.p - q) * m.normals()).sum(1) / wide


# --- the map --------------------------------------------------------------------------------------------------------------

def pieces_of(t, n):
    """Which piece each triangle is of: those joined by a corner are of one."""
    root = np.arange(n); e = np.concatenate([t[:, [0, 1]], t[:, [1, 2]]])
    while True:
        low = np.minimum(root[e[:, 0]], root[e[:, 1]]); new = root.copy()
        np.minimum.at(new, e[:, 0], low); np.minimum.at(new, e[:, 1], low); new = new[new]
        if (new == root).all(): return np.unique(root[t[:, 0]], return_inverse=True)[1]
        root = new

def laid_out(m, w, h, gap=5, rows=256, turns=4):
    """
    A map's pieces laid out again on a sheet of `w` by `h` dots, `gap` dots apart and as large as they go: each, the largest
    first, tried at every place and in `turns` ways round, and put as far down as it fits. (Blender's own packing leaves
    near half of a sheet empty, and knows square ones only.)
    """
    wide, gap = w / h, gap / h
    key = np.round(m.uv.reshape(-1, 2) * 1e6).astype(np.int64); v = np.unique(m.t.reshape(-1) * (1 << 42) + key[:, 0] * (1 << 21) + key[:, 1], return_inverse=True)[1].reshape(-1, 3)
    of = pieces_of(v, v.max() + 1); n = of.max() + 1; parts = []
    for k in range(n):
        uv = m.uv[of == k]; q = uv.reshape(-1, 2)
        spin = lambda a: np.array([[math.cos(a), -math.sin(a)], [math.sin(a), math.cos(a)]])
        least = min(np.radians(np.arange(0, 90, 3)), key=lambda a: np.prod(np.ptp(q @ spin(a), 0))); d1, d2 = uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]
        parts.append((np.abs(d1[:, 0] * d2[:, 1] - d1[:, 1] * d2[:, 0]).sum() / 2, [uv @ spin(least + a) for a in np.arange(turns) * 2 * math.pi / turns]))
    order = sorted(range(n), key=lambda k: -parts[k][0]); total = sum(p[0] for p in parts); H, W = rows, int(rows * wide); g = gap * rows
    disc = lambda r: np.hypot(*np.meshgrid(np.arange(-math.ceil(r), math.ceil(r) + 1), np.arange(-math.ceil(r), math.ceil(r) + 1))) <= r
    def dots(uv, scale):
        """The cells a piece lies in, from its lowest corner."""
        x = uv * scale * rows; lo = x.reshape(-1, 2).min(0); x = x - lo; long = np.linalg.norm(x - np.roll(x, 1, 1), axis=2).max(1); on = np.zeros(np.ceil(x.reshape(-1, 2).max(0)).astype(int)[::-1] + 1, bool)
        for a, b in zip((0, 1, 2, 4, 8, 16, 32, 64), (1, 2, 4, 8, 16, 32, 64, 1e9)):
            y = x[(long > a) & (long <= b)]
            if not len(y): continue
            k = int(min(b, long.max()) * 2) + 1; i, j = np.triu_indices(k + 1); w = np.stack([i, j - i, k - j], 1) / k
            for part in np.array_split(y, 1 + len(y) * len(w) // 2000000): z = np.floor(np.einsum("wk,nkd->nwd", w, part)).astype(int).reshape(-1, 2); on[z[:, 1], z[:, 0]] = True
        return on, lo
    def fit(scale):
        taken, out = np.zeros((H, W), np.float32), [None] * n; edge = max(1, math.ceil(g / 2)); taken[:edge] = taken[-edge:] = 1; taken[:, :edge] = taken[:, -edge:] = 1; full = None
        for k in order:
            # (A crumb goes by the square round it, which is far quicker.)
            best, crumb = None, parts[k][0] < 0.004 * total
            if crumb: sums = np.pad(taken.cumsum(0).cumsum(1), ((1, 0), (1, 0)))
            elif full is None: full = np.fft.rfft2(taken)
            for uv in parts[k][1][:2 if crumb else turns]:
                on, lo = dots(uv, scale); h, w = on.shape
                if h >= H or w >= W: continue
                hit = (sums[h:, w:] - sums[:-h, w:] - sums[h:, :-w] + sums[:-h, :-w] if crumb else np.fft.irfft2(full * np.conj(np.fft.rfft2(on, (H, W))), (H, W))[:H - h + 1, :W - w + 1]) < 0.5
                if not hit.any(): continue
                y, x = np.nonzero(hit); c = (y + h) * 4 + (x + w) * 0.5 + y; i = np.argmin(c)
                if best is None or c[i] < best[0]: best = (c[i], uv, lo, y[i], x[i], on)
            if best is None: return None
            _, uv, lo, y, x, on = best; out[k] = (uv * scale * rows - lo + [x, y]) / [W, H]
            r = math.ceil(g); pad = np.pad(on, r); thick = np.fft.irfft2(np.fft.rfft2(pad.astype(np.float32)) * np.fft.rfft2(np.roll(np.pad(disc(g).astype(np.float32), ((0, pad.shape[0] - 2 * r - 1), (0, pad.shape[1] - 2 * r - 1))), (-r, -r), (0, 1))), pad.shape) > 0.5
            yy, xx = np.nonzero(thick); yy, xx = yy + y - r, xx + x - r; ok = (yy >= 0) & (yy < H) & (xx >= 0) & (xx < W); taken[yy[ok], xx[ok]] = 1; full = None
        return out
    scale, got = math.sqrt(wide / total) * 0.87, None
    while got is None: scale *= 0.98; got = fit(scale)
    uv = np.zeros_like(m.uv)
    for k in range(n): uv[of == k] = got[k]
    skin = np.linalg.norm(np.cross(m.p[m.t[:, 1]] - m.p[m.t[:, 0]], m.p[m.t[:, 2]] - m.p[m.t[:, 0]]), axis=1).sum() / 2; used = total * scale ** 2 / wide
    print(f"  laid out: {n} pieces, {used:.0%} of the sheet used, {math.sqrt(skin / used / w / h) * 1000:.1f} mm to a dot", flush=True)
    return Tri(m.p, m.t, uv)

def twice(uv, of, n, dots=640):
    """The share of each piece of a map that lies over another part of itself."""
    low, high = np.full((n, 2), 1e9), np.full((n, 2), -1e9); np.minimum.at(low, of, uv.min(1)); np.maximum.at(high, of, uv.max(1))
    x = (uv - low[of][:, None]) / (high - low).max(0).max() * dots; d1, d2 = x[:, 1] - x[:, 0], x[:, 2] - x[:, 0]; det = d1[:, 0] * d2[:, 1] - d1[:, 1] * d2[:, 0]; ok = np.abs(det) > 1e-6
    a = np.floor(x.min(1)).astype(int); size = (np.ceil(x.max(1)).astype(int) - a).max(1); cells = []
    for least, most in zip((0, 2, 4, 8, 16, 32, 64, 128, 256), (2, 4, 8, 16, 32, 64, 128, 256, 1 << 20)):
        i = np.nonzero(ok & (size > least) & (size <= most))[0]
        if not len(i): continue
        k = min(most, int(size[i].max())); g = np.stack(np.meshgrid(np.arange(k), np.arange(k)), -1).reshape(-1, 2)
        for j in np.array_split(i, 1 + len(i) * len(g) // 4000000):
            q = a[j][:, None] + g[None] + 0.5 - x[j][:, :1]; u = (q[..., 0] * d2[j][:, None, 1] - q[..., 1] * d2[j][:, None, 0]) / det[j][:, None]; v = (q[..., 1] * d1[j][:, None, 0] - q[..., 0] * d1[j][:, None, 1]) / det[j][:, None]
            t, c = np.nonzero((u > 0) & (v > 0) & (u + v < 1)); z = a[j[t]] + g[c]; cells.append((of[j[t]] * (dots + 2) + z[:, 1]) * (dots + 2) + z[:, 0])
    key, count = np.unique(np.concatenate(cells), return_counts=True); own = key // (dots + 2) ** 2
    return np.bincount(own, count > 1, n) / np.maximum(np.bincount(own, minlength=n), 1)

def cut_open(m, ease=14, crumbs=0.012, under=0.02, rounds=7, whose=None, own=None):
    """
    Lay a surface out flat in pieces, as kit's `unwrap` does: faces that, smoothed, look the same way of six, the small
    pieces joined to the neighbour they share most of their rim with. A piece that will not lie flat, or comes to lie over
    itself, is cut across, and again. No piece goes over from one stone to the next (`whose`, as `heaped` gives it), and
    with each stone's `own` axes the six ways are its own: a drum is cut along its edges, not across the middle of a side.
    """
    p, t = m.p, m.t; a, b, c = (p[t[:, k]] for k in range(3)); f = np.cross(b - a, c - a); area = np.linalg.norm(f, axis=1) / 2 + EPS; mid = (a + b + c) / 3
    e = np.sort(np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]), 1); who = np.tile(np.arange(len(t)), 3); key = e[:, 0] * len(p) + e[:, 1]; order = np.argsort(key, kind="stable")
    same = np.nonzero(key[order][1:] == key[order][:-1])[0]; pairs = np.stack([who[order[same]], who[order[same + 1]]], 1); long = np.linalg.norm(p[e[order[same], 0]] - p[e[order[same], 1]], axis=1)
    if whose is not None: j = whose(mid); one = j[pairs[:, 0]] == j[pairs[:, 1]]; pairs, long = pairs[one], long[one]
    n = f.copy()
    for _ in range(ease): n = unit(n + np.stack([np.bincount(pairs[:, 0], n[pairs[:, 1], i], len(t)) + np.bincount(pairs[:, 1], n[pairs[:, 0], i], len(t)) for i in range(3)], 1)) * area[:, None]
    if own is not None: n = np.einsum("nij,nj->ni", own[j], n)
    label = np.argmax(np.concatenate([unit(n), -unit(n)], 1), 1)
    def joined():
        q = pairs[label[pairs[:, 0]] == label[pairs[:, 1]]]; root = np.arange(len(t))
        while True:
            low = np.minimum(root[q[:, 0]], root[q[:, 1]]); new = root.copy(); np.minimum.at(new, q[:, 0], low); np.minimum.at(new, q[:, 1], low); new = new[new]
            if (new == root).all(): return np.unique(root, return_inverse=True)[1]
            root = new
    def tidied(least):
        for _ in range(12):
            root = joined(); small = np.bincount(root, area)[root] < least * area.sum(); x = root[pairs[:, 0]] != root[pairs[:, 1]]
            q, w = np.concatenate([pairs[x], pairs[x][:, ::-1]]), np.tile(long[x], 2); q, w = q[small[q[:, 0]]], w[small[q[:, 0]]]
            if not len(q): break
            ks, inv = np.unique(root[q[:, 0]] * 100000 + label[q[:, 1]], return_inverse=True); total = np.bincount(inv, w); best = {}
            for j in np.argsort(total): best[ks[j] // 100000] = ks[j] % 100000
            for r, l in best.items(): label[root == r] = l
        return joined()
    root = tidied(crumbs)
    for k in range(rounds):
        o = to_blender(Tri(p, t), "flat"); only(o); bpy.ops.object.mode_set(mode="EDIT"); bm = bmesh.from_edit_mesh(o.data); bm.faces.ensure_lookup_table()
        for ed in bm.edges: l = ed.link_faces; ed.seam = len(l) != 2 or bool(root[l[0].index] != root[l[1].index])
        bmesh.update_edit_mesh(o.data); bpy.ops.mesh.select_all(action="SELECT"); bpy.ops.uv.unwrap(method="ANGLE_BASED", margin=0.001); bpy.ops.uv.minimize_stretch(iterations=30)
        bpy.ops.uv.select_all(action="SELECT"); bpy.ops.uv.average_islands_scale(); bpy.ops.object.mode_set(mode="OBJECT"); out = from_blender(o); bpy.data.objects.remove(o)
        d1, d2 = out.uv[:, 1] - out.uv[:, 0], out.uv[:, 2] - out.uv[:, 0]; s = (d1[:, 0] * d2[:, 1] - d1[:, 1] * d2[:, 0]) / 2; count = root.max() + 1
        sign = np.sign(np.bincount(root, s, count)); each = np.abs(np.bincount(root, s, count)) / np.bincount(root, area, count); bad = s * sign[root] / area < 0.30 * each[root]
        share = np.bincount(root, area * bad, count) / np.bincount(root, area, count); size = np.bincount(root, area, count) / area.sum(); over = twice(out.uv, root, count); cut = np.nonzero(((share > 0.04) | (over > 0.015)) & (size > 0.002))[0]
        if not len(cut) or k == rounds - 1: break
        for r in cut:
            i = np.nonzero(root == r)[0]; w = area[i] / area[i].sum(); x = mid[i] - w @ mid[i]; way = np.linalg.eigh((x * w[:, None]).T @ x)[1][:, 2]; y = x @ way; root[i[y > 0]] = root.max() + 1
        label = root.copy(); root = tidied(min(crumbs, 0.0015))
    print(f"  cut: {count} pieces, {(area * bad).sum() / area.sum():.1%} of it squeezed, {(over * size).sum():.1%} over itself", flush=True)
    top = np.full(count, -1e9); np.maximum.at(top, root, p[t][..., 2].max(1)); out.uv[top[root] < under] *= 0.45
    return out

def remapped(low, m):
    """
    A coarser level's map, laid again from the finest one's. (Blender's thinning drags the rims of a map's pieces about: a
    triangle comes to reach over a rim, into the next piece or between two, and shows as a dark shard.) Each triangle takes
    the one piece it lies on most, and its corners their places on that, or on its rim.
    """
    from mathutils.bvhtree import BVHTree
    key = np.round(low.uv.reshape(-1, 2) * 1e6).astype(np.int64); of = pieces_of(np.unique(low.t.reshape(-1) * (1 << 42) + key[:, 0] * (1 << 21) + key[:, 1], return_inverse=True)[1].reshape(-1, 3), len(low.t) * 3)
    A, E, F = low.p[low.t[:, 0]], low.p[low.t[:, 1]] - low.p[low.t[:, 0]], low.p[low.t[:, 2]] - low.p[low.t[:, 0]]; n = unit(np.cross(E, F)); ee, ef, ff = (E * E).sum(1), (E * F).sum(1), (F * F).sum(1); det = np.maximum(ee * ff - ef * ef, 1e-18)
    whole = BVHTree.FromPolygons(low.p.tolist(), low.t.tolist()); faces = [np.nonzero(of == k)[0] for k in range(of.max() + 1)]; trees = {}; found = {}
    turned = lambda uv: (uv[..., 1, 0] - uv[..., 0, 0]) * (uv[..., 2, 1] - uv[..., 0, 1]) - (uv[..., 2, 0] - uv[..., 0, 0]) * (uv[..., 1, 1] - uv[..., 0, 1])
    skin = np.linalg.norm(np.cross(E, F), axis=1); dense = np.bincount(of, turned(low.uv)) / np.maximum(np.bincount(of, skin), 1e-12)
    def place(v, k):
        """Where a corner lies on a piece's part of the map."""
        if (v, k) not in found:
            if k not in trees: trees[k] = BVHTree.FromPolygons(low.p.tolist(), low.t[faces[k]].tolist())
            at, _, i, _ = trees[k].find_nearest(m.p[v].tolist()); i = faces[k][i]; d = np.array(at) - A[i]; x, y = d @ E[i], d @ F[i]
            b, c = (ff[i] * x - ef[i] * y) / det[i], (ee[i] * y - ef[i] * x) / det[i]; found[v, k] = low.uv[i, 0] + b * (low.uv[i, 1] - low.uv[i, 0]) + c * (low.uv[i, 2] - low.uv[i, 0])
        return found[v, k]
    a, b, c = (m.p[m.t[:, k]] for k in range(3)); f = np.cross(b - a, c - a); big = np.linalg.norm(f, axis=1); f = f / np.maximum(big, 1e-12)[:, None]
    w = np.array([(i + 1 / 3, j + 1 / 3) for i in range(4) for j in range(4 - i)]) / 4; uv = m.uv.copy()
    for t in range(len(m.t)):
        votes = {}
        for x, y in w:
            i = whole.find_nearest((a[t] + x * (b[t] - a[t]) + y * (c[t] - a[t])).tolist())[2]; votes[of[i]] = votes.get(of[i], 0) + max(n[i] @ f[t], 0) + 0.02
        # (The one with most votes, if the triangle does not come out there turned over or squeezed to a line.)
        best = None
        for k, got in sorted(votes.items(), key=lambda z: -z[1])[:3]:
            q = np.array([place(v, k) for v in m.t[t].tolist()]); good = min(max(turned(q) / max(abs(dense[k]) * big[t], 1e-12) * np.sign(dense[k]), 0), 0.5) + 0.02
            if best is None or got * good > best[0]: best = (got * good, q)
        uv[t] = best[1]
    return Tri(m.p, m.t, uv)

def mapped(w=1024, h=1024, gap=5, **how):
    """How `make` is to lay a thing out on its `w` by `h` dots. What is under the ground gets less of them."""
    return lambda m: laid_out(cut_open(m, **how), w, h, gap)

def heap_mapped(whose, w=512, h=512, gap=4, down=0.45, ease=3, up=-0.25):
    """The same for loose stones: each in two, what is seen of it from above and, smaller, what is not. `whose`: which stone is where."""
    def lay(m):
        t = m.t; a, b, c = (m.p[t[:, k]] for k in range(3)); n = np.cross(b - a, c - a); area = np.linalg.norm(n, axis=1) / 2 + EPS
        for _ in range(ease): v = np.stack([sum(np.bincount(t[:, k], n[:, i], len(m.p)) for k in range(3)) for i in range(3)], 1); n = unit(v[t].sum(1)) * area[:, None]
        low = unit(n)[:, 2] < up; kind = whose((a + b + c) / 3) * 2 + low; o = to_blender(Tri(m.p, t), "heap"); only(o); bpy.ops.object.mode_set(mode="EDIT"); bm = bmesh.from_edit_mesh(o.data)
        for e in bm.edges: l = e.link_faces; e.seam = len(l) != 2 or bool(kind[l[0].index] != kind[l[1].index])
        bmesh.update_edit_mesh(o.data); bpy.ops.mesh.select_all(action="SELECT"); bpy.ops.uv.unwrap(method="CONFORMAL", margin=0.001); bpy.ops.uv.minimize_stretch(iterations=20)
        bpy.ops.uv.select_all(action="SELECT"); bpy.ops.uv.average_islands_scale(); bpy.ops.object.mode_set(mode="OBJECT")
        out = from_blender(o); bpy.data.objects.remove(o); out.uv[low] *= down
        return laid_out(out, w, h, gap)
    return lay


# --- pictures as skins --------------------------------------------------------------------------------------------------

_shown = {}
def shown(name, dot, even_=0.0):
    """A picture, over its own mean colour, as seen through dots `dot` (in shares of its width) wide, and by `even_` without its own broad stripes."""
    key = (name, round(dot, 5), even_)
    if key not in _shown:
        a = tile(name); a = blur(a, max(0.6, dot * a.shape[1] * 0.42))
        if even_: r = blur(a.mean(1, keepdims=True).repeat(8, 1), 1.5)[:, :1]; a = a * (a.mean((0, 1)) / np.maximum(r, 0.01)) ** even_
        a = np.maximum(a, 0.003); _shown[key] = a / a.mean((0, 1))
    return _shown[key]

def height(name, dot, broad=0.06, even_=0.0):
    """A height out of a picture, about -1..1: what is darker than round it lies deeper."""
    key = (name, round(dot, 5), broad, even_, "h")
    if key not in _shown:
        l = np.log(np.maximum(luma(tile(name)), 0.01)); w = l.shape[1]
        if even_: l = l - even_ * l.mean(1, keepdims=True)
        h = blur(l, max(1.0, dot * w * 0.7)) - blur(l, broad * w); _shown[key] = np.clip(h / (h.std() * 2.5), -1.6, 1.4)
    return _shown[key]


# --- sandstone ----------------------------------------------------------------------------------------------------------

#: Sandstone's colours, from bleached to rusted (linear).
CREAM, BUFF, ORANGE, SALMON, RED, BRICK, MAROON = (np.array(c) for c in ((0.62, 0.42, 0.28), (0.54, 0.31, 0.18), (0.47, 0.210, 0.104), (0.45, 0.225, 0.140), (0.35, 0.135, 0.070), (0.25, 0.088, 0.048), (0.16, 0.058, 0.040)))
VARNISH = np.array([0.060, 0.034, 0.026])

class Beds:
    """
    The beds a sandstone was laid in: planes through all of it, their upright leaned by `tilt` toward `toward`
    (degrees), each bed so thick, so hard and of its own colour, with plates in it and laminae in those. What there is to
    know of a level is in tables, a row a millimetre. `cuts`: where the partings are, if not anywhere.
    """
    def __init__(self, seed, low, high, thick=(0.12, 0.4), tilt=0.0, toward=0.0, wave=0.014, colours=(ORANGE, SALMON, RED, BUFF), cuts=None, axes=None, pale=0.10, plate=0.045, lamina=0.014):
        rng = np.random.default_rng(seed); self.seed, self.wave = seed, wave
        self.u, self.v, self.w = frame(0, tilt, toward) if axes is None else axes
        if cuts is None:
            cuts = [low]
            while cuts[-1] < high: cuts.append(cuts[-1] + thick[0] + (thick[1] - thick[0]) * rng.random() ** 1.4)
        self.cuts = np.array(cuts, float); n = self.n = len(cuts) - 1
        self.hard, self.shift = rng.random(n), rng.random((n, 3))
        x = self.x = np.arange(self.cuts[0], self.cuts[-1], 0.001); of = np.clip(np.searchsorted(self.cuts, x, "right") - 1, 0, n - 1)
        def steps(mean, spread=0.7):
            out, i = np.zeros(len(x)), 0
            while i < len(x): k = max(1, int(1000 * mean * math.exp(spread * rng.normal()))); out[i:i + k] = rng.random(); i += k
            return out
        g = lambda mm: np.exp(-0.5 * (np.arange(-60, 61) / mm) ** 2)
        soft = lambda a, mm: np.convolve(np.pad(a, 60, "edge"), g(mm) / g(mm).sum(), "valid")
        self.plates, self.laminae = soft(steps(plate) * 2 - 1, 1.5), soft(steps(lamina, 0.5) * 2 - 1, 1.5)
        self.gap = np.abs(x[:, None] - self.cuts[None]).min(1)
        k = rng.integers(len(colours), size=n)
        for i in range(1, n):
            if k[i] == k[i - 1]: k[i] = (k[i] + 1) % len(colours)
        # (Within a bed the rust comes and goes by plates, and here and there a thin one is bleached.)
        c = np.array(colours)[k][of] * (1 + 0.16 * self.plates + 0.10 * self.laminae)[:, None]
        bleached = 0.44 * soft((steps(0.022) > 1 - pale) * 1.0, 1.5)[:, None]
        self.colours = np.stack([soft(c[:, i], 1.2) for i in range(3)], 1) * (1 - bleached) + CREAM * bleached
    def at(self, p):
        """The level of a place among the beds (m)."""
        return p @ self.w + self.wave * hum(p * 0.9, self.seed + 1) + self.wave * 0.16 * hum(p * 6.0, self.seed + 2)
    def look(self, table, s): return np.interp(s, self.x, table)
    def which(self, s): return np.clip(np.searchsorted(self.cuts, s, "right") - 1, 0, self.n - 1)
    def parting(self, s): return self.cuts[np.argmin(np.abs(self.cuts - s))]
    def own(self, p): return np.stack([p @ self.u, p @ self.v, p @ self.w], 1)
    def worn(self, s, soft=0.45):
        """How far a level is worn back, 0..1: soft beds are, most right under the bed over them."""
        i = self.which(s); u = (s - self.cuts[i]) / (self.cuts[i + 1] - self.cuts[i])
        return step(soft, 0.0, self.hard[i]) * (0.15 + 0.85 * u ** 1.5)

def laid(side, top, B, p, n, metres, sharp=5, top_metres=1.0):
    """One picture on the beds' broken edges, level with them, and another on their tops; each bed has its own place in the first."""
    q, m = B.own(p), np.abs(B.own(n)) ** sharp; m /= m.sum(1, keepdims=True)
    s = B.at(p); i = B.which(s); v = s / metres + B.shift[i, 0] * 7
    a, b, c = (m[:, k:k + 1] if side.ndim == 3 else m[:, k] for k in range(3))
    return look(side, q[:, 1] / metres + B.shift[i, 1] * 3, v) * a + look(side, q[:, 0] / metres + B.shift[i, 2] * 3, v) * b + look(top, q[:, 0] / top_metres + 0.19, q[:, 1] / top_metres + 0.4) * c

def flaked(p, at, seed, beds=None):
    """
    Where skins have come off round each spot, most of them stopped straight at a parting: how far places lie from that,
    and how deep it goes there (0..1): each has one steep side and runs out toward the other.
    """
    off, deep = np.full(len(p), 9.0, np.float32), np.zeros(len(p), np.float32); s = beds.at(p) if beds else None
    q = pulled(p, 0.45, 0.13, seed, 3); rng = np.random.default_rng(seed)
    for k, (c, r) in enumerate(at):
        e = unit(np.array([0, 0, 1.0]) + rng.normal(0, 0.9, 3)); w = q - c; d = np.linalg.norm(w * [1, 1, 1.25], axis=1) - r
        if beds:
            level = beds.at(np.array(c)[None])[0]; cut = beds.parting(level)
            if k % 3 < 2: d = np.maximum(d, (s - cut) * (1 if cut > level else -1))
        less = d < off; off = np.where(less, d, off); deep = np.where(less, step(-0.9, 0.5, w @ e / r), deep)
    return off, deep

def hollows(f, p, at, seed, flat=1.35, lip=0.012, inside=0.25):
    """Holes the wind and the salt have eaten (tafoni): round, wider than high, run together."""
    wob = 0.40 * hum(p * 5, seed) + 0.26 * hum(p * 13, seed + 1) + 0.12 * hum(p * 31, seed + 2)
    for i, (c, r) in enumerate(at):
        d = p - (c + unit(np.array([c[0], c[1], 0])) * r * inside)
        f = without(f, np.sqrt(d[:, 0] ** 2 + d[:, 1] ** 2 + (d[:, 2] * flat * (0.85 + 0.25 * (i % 4))) ** 2) - r * (1 + wob), lip)
    return f

def sanded(m, B, dot, metres=1.0, grain=0.003, etch=0.006, lamina=0.0014, side="desert-bedded", where=None, homes=None):
    """
    The last of a sandstone's relief, along its normals: the pictures' own, and the plates and laminae the wind has
    picked out, `etch` and `lamina` deep. With it goes what its colour wants to know of each place. `homes`: where the
    stones of a heap have their beds, [(axes as rows, where, from which place among the beds)].
    """
    m.tag = bulge(m, 0.05)[:, None]; m = finer(m)
    def one(p, n):
        s = B.at(p); aside = 1 - np.abs(n @ B.w) ** 3; i = B.which(s)
        k = step(-0.15, 0.45, hum(p * [1.6, 1.6, 3.0], B.seed + 43)) * (0.25 + 0.75 * B.shift[i, 1])
        if where is not None: k = k * where(p)
        d = grain * laid(height(side, dot / metres), height("desert-bedtop", dot), B, p, n, metres)
        return d + aside * (etch * (0.2 + 0.8 * k) * B.look(B.plates, s) + lamina * (0.4 + 0.6 * k) * B.look(B.laminae, s)) + 0.0010 * hums(p * 55, 2, B.seed + 9)
    n = m.normals(); q, k = m.p, n
    if homes is not None:
        R, at, by = (np.array([h[i] for h in homes])[m.of] for i in range(3))
        q, k = np.einsum("nij,nj->ni", R, m.p - at) + by, np.einsum("nij,nj->ni", R, n)
    d = shared(one, q, k)
    out = as_was(m, Tri(m.p + n * d[:, None], m.t)); out.tag = np.concatenate([q, k, np.stack([m.tag[:, 0], bulge(out, 0.014), d], 1)], 1)
    return out

def sand_colour(r, B, dot, metres=1.0, fresh=None, varnish=0.0, tall=2.0, stain=0.0, mean_side="desert-bedded"):
    """
    Sandstone's colour, dot by dot: its beds', times the pictures' own; paler where it breaks at an edge, orange where a
    skin has just come off, dust in the hollows, and blue-black desert varnish run down from its top.
    """
    on = r["on"]
    def one(tag, ao, up):
        p, n, b, fine = tag[:, :3], unit(tag[:, 3:6]), tag[:, 6], tag[:, 7]
        s = B.at(p); t = laid(shown(mean_side, dot / metres, 0.45), shown("desert-bedtop", dot), B, p, n, metres)
        c = np.stack([B.look(B.colours[:, k], s) for k in range(3)], 1)
        k = (fresh(p) if fresh is not None else np.zeros(len(p)))[:, None]
        young = laid(shown("desert-fresh", dot / 0.6), shown("desert-fresh", dot / 0.6), B, p, n, 0.6)
        c = c * t ** 0.95 * (1 - k) + (c * 0.30 + RED * 0.62 + ORANGE * 0.24) * young * k
        c = c * (1 + 0.16 * hums(p * 1.3, 3, B.seed + 20) + 0.10 * hums(p * 7, 3, B.seed + 21))[:, None]
        # (The weather bleaches what faces it.)
        l = luma(c)[:, None]; c = c + (l * np.array([1.16, 0.97, 0.82]) - c) * 0.22 * step(0.2, 0.9, up)[:, None] * (1 - k)
        if varnish:
            w = np.abs(n) ** 5; w /= w.sum(1, keepdims=True); black = shown("desert-varnish", dot / 2)
            # (It runs in streaks down a face, and lies in blots on a top.)
            run = luma(look(black, p[:, 1] / 2 + 0.21, p[:, 2] / 2) * w[:, :1] + look(black, p[:, 0] / 2 + 0.63, p[:, 2] / 2) * w[:, 1:2]) + np.clip(0.62 - 1.3 * hums(p * 4.5, 4, B.seed + 32), 0.1, 1.6) * w[:, 2]
            dark = 1 - np.clip(run / 1.25, 0, 1); broad = hums(p * [1.2, 1.2, 0.5], 3, B.seed + 31)
            v = step(0.0, 0.45, 1.05 * np.clip(p[:, 2] / tall, 0, 1.1) + 1.15 * (dark - 0.5) + 0.75 * broad - 0.75 + 0.2 * varnish) * step(-0.35, 0.05, up) * (1 - 0.35 * step(0.5, 0.95, up))
            v = (v * (1 - 0.75 * step(0.10, 0.45, b)) * varnish)[:, None] * (1 - k)
            c = c * (1 - v) + VARNISH * np.clip(run * 2.6, 0.55, 1.7)[:, None] * v
        if stain:
            # (Loose stones have no top of their own to run from: theirs is a brown bloom on whatever faces the sky.)
            v = (stain * step(-0.05, 0.6, hums(p * 4.1, 4, B.seed + 33)) * step(0.35, 0.85, up))[:, None]; c = c * (1 - v) + (c * 0.3 + VARNISH * 1.5) * v
        edge = (step(0.08, 0.5, b) * 0.26 + step(0.10, 0.6, fine) * 0.22)[:, None]
        c = c * (1 + edge) + CREAM * 0.05 * edge
        hollow = np.clip(0.50 * step(0.25, 0.95, 1 - np.clip(ao, 0, 1)) + 0.45 * step(-0.05, -0.6, fine), 0, 0.62)[:, None]
        return c * (1 - hollow * np.array([0.72, 0.95, 1.0]))
    out = np.zeros_like(r["place"]); out[on] = shared(one, r["tag"][on], r["ao"][on], r["normal"][on][:, 1])
    return out


def boulder():
    # Rounded by wind off a joint block, and in two: what lies over its deepest parting has worn back on one side and
    # hangs out on the other. Scars where skins have flaked off; hollows along the parting.
    B = Beds(11, -0.8, 2.6, thick=(0.2, 0.5), tilt=11, toward=28)
    low = [(az(8, 0.10), 1.42), (az(62, 0.22), 1.06), (az(118, 0.06), 1.06), (az(181, 0.12), 1.40), (az(240, 0.0), 1.08), (az(301, 0.16), 1.12), ((0, 0, 1), 1.2), (az(270, -0.75), 1.04), (az(200, -0.6), 1.36), ((0, 0, -1), 1.3)]
    high = [(az(14, 0.22), 1.26), (az(70, 0.34), 0.86), (az(128, 0.16), 0.98), (az(186, 0.26), 1.42), (az(246, 0.14), 1.14), (az(310, 0.30), 0.98), ((0.20, 0.10, 1.0), 0.90), ((-0.55, 0.25, 0.8), 1.12), ((0, 0, -1), 1.3)]
    cut = B.parting(0.72)
    L = Block(low, 5, r=0.035, bevels=12, deep=(0.03, 0.2), scars=18, wide=(0.3, 1.2), bite=(0.015, 0.08), beds=B, at=(0, 0, 0.72))
    H, S = (Block(high, 6, r=r, bevels=10, deep=(0.03, 0.2), scars=k, wide=(0.3, 1.0), bite=(0.015, 0.06), beds=B, at=(0, 0, 0.76)) for r, k in ((0.03, 14), (0.14, 0)))
    def masses(p, s, whole=False):
        k = step(0.4, 1.2, p[:, 2] + 0.35 * hum(p * 1.1, 44)); h = H(p, s, whole)
        return np.minimum(both(L(p, s, whole), s - cut, 0.03), both(h * (1 - k) + np.maximum(S(p, whole=True), h - 0.03) * k, cut - 0.02 - s, 0.03))
    body = lambda p: masses(p, B.at(p), True)
    # (Pits come in crowds: one by itself is an eye, and two are nostrils.)
    scales = spots(body, 3, 10, (0.16, 0.5), (0, 360), (0.3, 1.5)); pits = spots(body, 8, 22, (0.03, 0.15), (215, 300), (cut - 0.22, cut + 0.1), 2.0) + spots(body, 9, 150, (0.018, 0.075), (126, 160), (0.74, 1.06), 1.3, 1.15)
    def shape(p):
        q = pulled(p, 0.9, 0.05, 31, 3); s = B.at(p); f = masses(q, s)
        f = slit(f + 0.05 * B.worn(s), B.look(B.gap, s), 0.012, 0.035 * step(-0.2, 0.3, hum(p * 1.7, 41)))
        off, deep = flaked(p, scales, 61, B); f = f + 0.028 * deep * (off < 0)
        return hollows(f, p, pits, 71) + 0.006 * hums(p * 5, 4, 81)
    def fresh(p): off, deep = flaked(p, scales, 61, B); return step(0.004, -0.004, off) * step(0.05, 0.5, deep)
    m = sanded(solid(body, shape, (-1.9, -1.7, -0.3), (1.9, 1.7, 2.1), 0.014, 0.2, leaf=2), B, 0.005, where=lambda p: 1 - 0.8 * fresh(p))
    return dict(high=m, colour=lambda r: sand_colour(r, B, 0.005, fresh=fresh, varnish=0.9, tall=1.7), grade=dict(mean=0.20, chroma=1.0), credit=MADE, remap=remapped, whole=mapped(ease=8, crumbs=0.006), grain=0.2, wear=0.5)


def old_block():
    # A block that came down long ago and lies askew, half in the ground: its corners gone, its faces black with varnish
    # but where a piece has come off since. (With its beds level it looked like a cake.)
    B = Beds(29, -0.9, 1.6, thick=(0.07, 0.40), tilt=20, toward=250, wave=0.008, colours=(RED, BRICK, SALMON, RED), pale=0.02, plate=0.03)
    R, at = frame(0, 13, 200), np.array([0, 0, -0.03])
    sides = [(az(12, 0.12), 0.50), (az(80, -0.05), 0.36), (az(141, 0.18), 0.42), (az(188, 0.02), 0.47), (az(262, 0.10), 0.37), (az(318, 0.30), 0.46), ((*az(250)[:2] * np.array([0.36, 0.36]), 1), 0.28), ((0, 0, -1), 0.66)]
    K = Block(sides, 3, r=0.022, bevels=16, deep=(0.015, 0.11), scars=22, wide=(0.10, 0.6), bite=(0.008, 0.04), beds=B, at=(0, 0, 0.24))
    # (On one side its top bed is gone, back to a joint.)
    cut, way = B.parting(0.42), unit(np.array([*az(158)[:2], 0.12])); gone = lambda p, s, by=0.0: np.minimum(s - cut, p @ way - 0.10 + by); body = lambda p: np.maximum(K(p, whole=True), gone(p, B.at(p)))
    pits = spots(body, 4, 9, (0.015, 0.05), (150, 260), (0.12, 0.45), 1.8); scales = spots(body, 6, 6, (0.08, 0.2), (0, 360), (0.10, 0.36))
    def shape(p):
        s = B.at(p); f = K(pulled(p, 0.5, 0.018, 31, 3), s) + 0.018 * B.worn(s, 0.45); off, deep = flaked(p, scales, 61, B)
        f = both(f, gone(p, s, 0.035 * hums(p * 3.1, 3, 98) + 0.010 * hum(p * 13, 99)), 0.010)
        f = slit(f + 0.012 * deep * (off < 0), B.look(B.gap, s), 0.006, 0.03 * step(-0.2, 0.3, hum(p * 3.1, 41)))
        return hollows(f, p, pits, 71, lip=0.008) + 0.0035 * hums(p * 9, 4, 81)
    def fresh(p): off, deep = flaked(p, scales, 61, B); return step(0.004, -0.004, off) * step(0.05, 0.5, deep)
    m = heaped([(R, at, 1.0, body, shape)], (-0.85, -0.85, -0.13), (0.85, 0.85, 0.95), 0.0077, 0.13, gap=0.012)
    m = sanded(m, B, 0.0045, metres=0.7, grain=0.0020, etch=0.0030, where=lambda p: 1 - 0.8 * fresh(p), homes=[(R, at, np.zeros(3))])
    return dict(high=m, colour=lambda r: sand_colour(r, B, 0.0045, metres=0.7, fresh=fresh, varnish=0.75, tall=0.42), grade=dict(mean=0.16, chroma=1.05), credit=MADE, remap=remapped, whole=mapped(512, 512, 4, ease=6, crumbs=0.005), grain=0.2, wear=0.5)


def pile(xy, s, beds, whole=False, p=None, shells=()):
    """
    Beds one on another: [(from, to, plan, rounding of its lip, how far out its edge stands at each place)]. `shells`: what
    has been broken out of their lips, [(of which bed, middle, how far round it)].
    """
    out = np.ones(len(s), np.float32)
    for k, (low, high, corners, r, edge) in enumerate(beds):
        near = (s > low - 0.25) & (s < high + 0.25)
        if not near.any(): continue
        # (Each goes on down into the one under it, so that no gap opens between them.)
        d = plan(xy[near], corners) - (0 if whole or edge is None else edge[near])
        f = both(d, np.maximum(s[near] - high, low - 0.05 - s[near]), r)
        for j, c, R in shells:
            if j == k: f = np.maximum(f, R - np.linalg.norm(p[near] - c, axis=1))
        out[near] = np.minimum(out[near], f)
    return out

def snapped(rng, size, step_=(0.6, 1.6), jut=0.10, lost=0.25, back=(0.2, 0.5), skew=0.10, bite=0.25):
    """The plan of a bed of about `size` (x, y), broken all round along its joints: flats that step in and out, corners gone."""
    w, h = size[0] / 2, size[1] / 2; out = []
    for (ax, ay), (bx, by) in (((-w, -h), (w, -h)), ((w, -h), (w, h)), ((w, h), (-w, h)), ((-w, h), (-w, -h))):
        long = math.hypot(bx - ax, by - ay); d = np.array([bx - ax, by - ay]) / long; inn = np.array([-d[1], d[0]]); at, end = bite * (0.2 + rng.random()), long - bite * (0.2 + rng.random())
        while at < end - 0.05:
            l = min(step_[0] + (step_[1] - step_[0]) * rng.random(), end - at)
            if end - at - l < 0.35: l = end - at
            off = jut * rng.normal() + (back[0] + (back[1] - back[0]) * rng.random() if rng.random() < lost and l < long * 0.6 else 0); lean = skew * rng.normal()
            out += [np.array([ax, ay]) + d * (at + 0.07 * rng.random()) + inn * (off + lean), np.array([ax, ay]) + d * (at + l - 0.07 * rng.random()) + inn * (off - lean)]
            at += l
    return np.array(out)

def knocked(rng, beds, of, B, count, wide=(0.12, 0.5), bite=(0.015, 0.06)):
    """Shells broken out along the lips of some of a pile's beds (`of`), as `pile` takes them."""
    out = []
    for _ in range(count):
        j = of[rng.integers(len(of))]; low, high, P, *_ = beds[j]; k = rng.integers(len(P)); a, b, c = P[k - 1], P[k], P[(k + 1) % len(P)]
        t = 0 if rng.random() < 0.6 else 0.15 + 0.7 * rng.random(); x = b + (c - b) * t; e = unit(c - b); n = np.array([e[1], -e[0]])
        # (An inner corner has no lip to lose, and one that hardly turns is none.)
        if not t and np.cross(unit(b - a), unit(c - b)) < 0.35: continue
        if not t: g = unit(b - a); n = unit(n + np.array([g[1], -g[0]]))
        up = rng.choice([-0.7, 0.9] if t else [-0.7, 0.2, 0.9]); level = high if up > 0.5 else low if up < 0 else low + (high - low) * rng.random()
        R = wide[0] + (wide[1] - wide[0]) * rng.random() ** 1.5; way = unit(np.array([n[0], n[1], up]) + rng.normal(0, 0.15, 3))
        q = np.array([x[0], x[1], level]) + way * (R - bite[0] - (bite[1] - bite[0]) * rng.random())
        out.append((j, q @ np.stack([B.u, B.v, B.w]), R))
    return out

def ledge():
    # Bedrock where a slope is cut: hard beds broken off along their joints, the soft ones between worn back under them.
    cuts = [-0.7, 0.04, 0.20, 0.76, 0.86, 1.13, 1.25]
    B = Beds(23, 0, 0, cuts=[-1.2] + cuts + [1.8], tilt=5, toward=200, wave=0.02, colours=(RED, ORANGE, SALMON, BRICK), plate=0.035)
    rng = np.random.default_rng(17)
    sizes = [((5.0, 2.5), (0.05, -0.02), 0.2, 0.05), ((4.3, 1.7), (0, 0.10), 0.0, 0.03), ((4.6, 2.0), (-0.05, 0.08), 0.22, 0.05), ((4.2, 1.7), (-0.05, 0.14), 0.0, 0.02), ((4.4, 1.9), (0.0, 0.02), 0.35, 0.06), ((2.2, 1.0), (0.55, 0.42), 0.3, 0.03)]
    beds = [(a, b, snapped(rng, size, lost=lost, jut=0.08 if lost else 0.04) + at, r) for a, b, (size, at, lost, r) in zip(cuts, cuts[1:], sizes)]
    shells = knocked(rng, beds, (0, 2, 4, 5), B, 46)
    joints = [((*az(12)[:2], 0.10), -1.35, (0, 3)), ((*az(-14)[:2], -0.06), 0.35, (2, 9)), ((*az(20)[:2], 0.12), 1.55, (1, 5)), ((*az(79)[:2], 0.05), 0.50, (3, 9)), ((*az(-9)[:2], 0.03), -0.55, (4, 9))]
    def shape(p, whole=False):
        q = p if whole else pulled(pulled(p, 1.4, 0.07, 31), 0.3, 0.02, 32, 3)
        s = B.at(p); xy = B.own(q)[:, :2]
        if whole: return pile(xy, s, [(*b, None) for b in beds], True)
        plates, i = B.look(B.plates, s), B.which(s)
        # (No face is quite upright, and each bed's leans its own way.)
        lean = 0.20 * hum(np.c_[xy * 0.55, i * 3.7], 94) * (s - (B.cuts[i] + B.cuts[i + 1]) / 2)
        soft = 0.035 * plates + 0.05 * hums(p * [2.0, 2.0, 7], 3, 91); hard = 0.007 * plates + 0.014 * hums(p * [2.2, 2.2, 5], 3, 93) + lean
        f = pile(xy, s, [(*b, soft if k in (1, 3) else hard) for k, b in enumerate(beds)], False, pulled(p, 0.4, 0.02, 33), shells)
        for way, o, (low, high) in joints: f = np.where((i > low) & (i <= high), slit(f, p @ unit(np.array(way)) - o + 0.07 * hums(p * 0.9, 3, 95) + 0.02 * hum(p * [1, 1, 4], 96), 0.0105, 0.042 * step(-0.35, 0.25, hum(p * 0.9 + 9, 97))), f)
        return f + 0.006 * hums(p * 6, 4, 81)
    body = lambda p: shape(p, True)
    m = solid(body, shape, (-2.9, -1.8, -0.35), (2.9, 1.9, 1.7), 0.0154, 0.22, leaf=2)
    m = sanded(m, B, 0.006)
    return dict(high=m, colour=lambda r: sand_colour(r, B, 0.006, varnish=0.7, tall=1.2), grade=dict(mean=0.19, chroma=1.0), credit=MADE, remap=remapped, whole=mapped(ease=3, crumbs=0.003), grain=0.2, wear=0.5)


def round_plan(rng, r, flat=0.16, n=11, wide=1.0):
    """The plan of a weathered pillar about `r` across from its middle: some flats left of its joints, no two alike."""
    a = np.sort((np.arange(n) + 0.55 * rng.random(n)) / n * 2 * math.pi)
    return np.stack([np.cos(a) * wide, np.sin(a) / wide], 1) * (r * (1 + flat * rng.normal(size=n) * 0.5))[:, None]

def hoodoo():
    # A pillar the rain has left of a fin of rock, under a harder cap: joint faces run up it from bed to bed, it is
    # waisted where the beds are soft, and the cap is a thick broken slab that hangs out over it.
    cuts = [-0.5, 0.22, 0.41, 0.98, 1.12, 1.26, 1.84, 1.95, 2.40, 2.52, 2.74, 2.98, 3.50, 3.66]
    B = Beds(38, 0, 0, cuts=[-1.2] + cuts + [4.6], tilt=5, toward=140, wave=0.02, colours=(ORANGE, SALMON, RED, BUFF, BRICK), plate=0.04, pale=0.12)
    B.hard = np.array([1, 0.8, 0.2, 0.9, 0.15, 0.35, 0.95, 0.1, 0.75, 0.05, 0.4, 0.2, 1, 0.9, 1])
    rng = np.random.default_rng(8); capped = 2.98
    # How wide it is, level by level, and where its middle has got to.
    high, wide = np.array([-1.2, -0.3, 0.1, 0.45, 0.8, 1.15, 1.6, 1.95, 2.3, 2.6, 2.85, 5]), np.array([1.05, 1.0, 0.86, 0.71, 0.70, 0.58, 0.60, 0.50, 0.50, 0.40, 0.42, 0.42])
    drift = np.cumsum(rng.normal(0, 0.065, (len(high), 2)), 0); drift -= drift[2]
    A, C = round_plan(rng, 1, 0.24, 8, 1.10), round_plan(rng, 1, 0.24, 9, 0.94)
    slab = [(capped, 3.50, snapped(rng, (1.75, 1.36), step_=(0.5, 1.1), jut=0.05, lost=0.1, back=(0.1, 0.2), skew=0.07, bite=0.40) + drift[-1] + [0.05, -0.03], 0.07), (3.50, 3.66, snapped(rng, (1.15, 0.85), step_=(0.4, 0.8), jut=0.05, lost=0.1, back=(0.1, 0.2), skew=0.07, bite=0.3) + drift[-1] + [-0.1, 0.05], 0.05)]
    shells = knocked(rng, slab, (0, 1), B, 18)
    def shape(p, whole=False):
        q = p if whole else pulled(pulled(p, 1.0, 0.10, 31), 0.32, 0.035, 32, 3)
        s = B.at(p); xy = B.own(q)[:, :2]; R = np.interp(s, high, wide); on = (xy - np.stack([np.interp(s, high, drift[:, k]) for k in (0, 1)], 1)) / R[:, None]
        k = step(0.6, 2.6, s); d = np.where(s < capped + 0.02, (plan(on, A) * (1 - k) + plan(on, C) * k) * R, 1)
        if whole: return np.minimum(d, pile(xy, s, [(*b, None) for b in slab], True))
        plates, i = B.look(B.plates, s), B.which(s)
        a = np.arctan2(on[:, 1], on[:, 0]); rills = np.abs(hum(np.c_[np.cos(a) * 3.0, np.sin(a) * 3.0, s * 0.5], 95))
        soft = step(0.5, 0.1, B.hard[i])
        d = d + 0.11 * B.worn(s, 0.5) - 0.012 * plates * (1 + soft) - 0.03 * hums(p * [2.0, 2.0, 4], 3, 91) + 0.035 * step(0.14, 0.0, rills) * (0.3 + soft) + 0.03 * np.exp(-B.look(B.gap, s) / 0.02) * step(-0.3, 0.3, hum(p * 1.6, 44))
        hard = 0.007 * plates + 0.012 * hums(p * [2.2, 2.2, 5], 3, 93) + 0.25 * hum(np.c_[xy * 0.7, i * 3.7], 94) * (s - (B.cuts[i] + B.cuts[i + 1]) / 2)
        f = np.minimum(both(d, s - capped - 0.03), pile(xy, s, [(*b, hard) for b in slab], False, pulled(p, 0.4, 0.02, 33), shells))
        for way, o in (((*az(25)[:2], 0.10), 0.12), ((*az(100)[:2], -0.08), -0.05)): f = slit(f, p @ unit(np.array(way)) - o + 0.08 * hums(p * 0.8, 3, 95) + 0.02 * hum(p * [1, 1, 4], 96), 0.0095, 0.042 * step(-0.2, 0.35, hum(p * 0.8 + 9, 97)))
        return f + 0.008 * hums(p * 6, 4, 81)
    body = lambda p: shape(p, True)
    m = solid(body, shape, (-1.5, -1.5, -0.35), (1.5, 1.5, 4.1), 0.014, 0.25, leaf=0)
    m = sanded(m, B, 0.0055)
    return dict(high=m, colour=lambda r: sand_colour(r, B, 0.0055, varnish=0.75, tall=3.6), grade=dict(mean=0.21, chroma=1.0), credit=MADE, remap=remapped, whole=mapped(ease=6, crumbs=0.005), grain=0.2, wear=0.5)


def heaped(pieces, lo, hi, cell, reach, crumbs=0.002, gap=0.0):
    """
    Several stones lying together as one surface: [(axes as rows, where, how far out it goes at most, body, shape)],
    each a solid in axes of its own. `of` says of which stone each corner is, and `whose` tells it of any place. With a
    third, plainer shape the levels of detail are made from that: a hole no wider than their triangles is only in the pictures.
    """
    def nearest(p, k, who=None):
        f = np.ones(len(p), np.float32)
        for j, (R, at, far, *fs) in enumerate(pieces):
            q = p - at; i = np.nonzero((q * q).sum(1) < (far + 0.08) ** 2)[0]
            if not len(i): continue
            d = fs[k](q[i] @ R.T); less = d < f[i]; f[i[less]] = d[less]
            if who is not None: who[i[less]] = j
        return f
    m = solid(lambda p: nearest(p, 0), lambda p: nearest(p, 1), lo, hi, cell, reach, crumbs, gap)
    if len(pieces[0]) > 5: m.cage = solid(lambda p: nearest(p, 0), lambda p: nearest(p, 2), lo, hi, cell, reach, crumbs, 0)
    def whose(p): who = np.zeros(len(p), int); nearest(p, 1, who); return who
    m.whose = whose; m.of = whose(m.p)
    return m

def dropped(stones, seed, spread=0.2, gap=0.25, frames=220, rough_=0.9, even_=0.5):
    """Let stones fall one after another and lie as they come to rest: [corners of each] in, [(axes as rows, where)] out."""
    rng = np.random.default_rng(seed); sc = bpy.context.scene
    bpy.ops.rigidbody.world_add(); world = sc.rigidbody_world; world.collection = bpy.data.collections.new("fall"); world.substeps_per_frame = 20; world.solver_iterations = 40
    def thing(corners, kind, at, turn):
        bm = bmesh.new()
        for v in corners: bm.verts.new(v)
        bmesh.ops.convex_hull(bm, input=bm.verts); me = bpy.data.meshes.new("fall"); bm.to_mesh(me); bm.free()
        o = bpy.data.objects.new("fall", me); sc.collection.objects.link(o); o.location = at; o.rotation_euler = turn; only(o)
        bpy.ops.rigidbody.object_add(type=kind); b = o.rigid_body; b.collision_shape, b.friction, b.restitution, b.use_margin, b.collision_margin, b.linear_damping, b.angular_damping = "CONVEX_HULL", rough_, 0.0, True, 0.0005, 0.1, 0.35
        return o
    c = np.array([(x, y, z) for x in (-9, 9) for y in (-9, 9) for z in (-1, 0)], float); all_ = [thing(c, "PASSIVE", (0, 0, 0), (0, 0, 0))]; up = 0.0
    for v in stones:
        r = np.linalg.norm(v, axis=1).max(); up += gap * r + 0.02; a, d = rng.random() * 6.28, spread * rng.random() ** even_
        all_.append(thing(v, "ACTIVE", (d * math.cos(a), d * math.sin(a), up + r * 0.5), (rng.normal(0, 0.35), rng.normal(0, 0.35), rng.random() * 6.28)))
    world.point_cache.frame_start, world.point_cache.frame_end = 1, frames
    for k in range(1, frames + 1): sc.frame_set(k)
    dg = bpy.context.evaluated_depsgraph_get(); out = []
    for o in all_[1:]: M = np.array(o.evaluated_get(dg).matrix_world); out.append((M[:3, :3].T.copy(), M[:3, 3].copy()))
    for o in all_: bpy.data.objects.remove(o)
    bpy.ops.rigidbody.world_remove(); sc.frame_set(1)
    return out

def standing(bits, lie, least):
    """Of stones that lie as they fell, those that stand out of the ground at all: the ground's own colour climbs a finger's breadth up everything, and what is lower is only a pale patch."""
    keep = [j for j, (b, (R, at)) in enumerate(zip(bits, lie)) if (b[0] @ R + at)[:, 2].max() > least]
    return keep, [bits[j] for j in keep], [lie[j] for j in keep]

def block():
    # Fresh off a cliff: two bedding planes, joints that meet them squarely, a corner knocked off, and one old face still
    # black. It has come to rest on an edge, and has begun to part along a bed.
    B = Beds(52, -0.9, 0.9, thick=(0.10, 0.34), wave=0.006, colours=(SALMON, ORANGE, RED), pale=0.05, lamina=0.012)
    R, at = frame(24, 15, 205), np.array([0, 0, 0.36]); top, low, cut = B.parting(0.36), B.parting(-0.40), B.parting(0.12)
    sides = [((0, 0, 1), top - 0.012), ((0, 0, -1), -low), (az(3, 0.03), 0.70), (az(88, -0.06), 0.47), (az(171, 0.05), 0.66), (az(262, 0.04), 0.52), (az(226, 0.30), 0.66)]
    K = Block(sides, 7, r=0.008, bevels=9, deep=(0.006, 0.07), scars=26, wide=(0.10, 0.6), bite=(0.006, 0.035))
    def shape(q):
        s = B.at(q)
        # (What lies over the open bed has slid a little.)
        f = K(pulled(q, 0.6, 0.012, 21, 3) - (s > cut)[:, None] * np.array([0.022, -0.016, 0.0]))
        f = slit(f, s - cut, 0.009, 0.042 * step(-0.3, 0.2, hum(q * 1.9, 41))) + 0.02 * B.worn(s, 0.35) * step(-0.1, 0.4, hum(q * 2.1, 42))
        return f + 0.008 * facets(q, 0.16, 5) + 0.0035 * hums(q * 11, 4, 81)
    m = heaped([(R, at, 1.15, lambda q: K(q, whole=True), shape)], (-1.1, -1.0, -0.16), (1.1, 1.0, 1.1), 0.0075, 0.1, gap=0.012)
    m = sanded(m, B, 0.006, grain=0.0022, etch=0.0025, lamina=0.0010, side="desert-fresh", metres=0.6, homes=[(R, at, np.zeros(3))])
    return dict(high=m, colour=lambda r: sand_colour(r, B, 0.006, metres=0.6, mean_side="desert-fresh"), grade=dict(mean=0.22, chroma=1.0), credit=MADE, remap=remapped, whole=mapped(512, 512, 4, ease=5, crumbs=0.004), grain=0.2, wear=0.5)

def broken_plates(B, sizes, seed, squat=1.0, r=0.004):
    """Flat pieces of bedded stone, each a few-sided plate so wide and so thick: [(corners, how far out, body, shape, where in the beds)]."""
    rng = np.random.default_rng(seed); out = []
    for k, (wide, thick) in enumerate(sizes):
        n = int(rng.integers(4, 7)); a = (np.arange(n) + 0.75 * rng.random(n)) / n * 360 + rng.random() * 360; long = 1.0 + 0.45 * rng.random()
        sides = [((0, 0, 1), thick / 2), ((0, 0, -1), thick / 2)] + [(az(x, rng.normal(0, 0.22)), wide / 2 * (0.72 + 0.28 * rng.random()) * (long * math.cos(rad(x)) ** 2 + squat / long * math.sin(rad(x)) ** 2)) for x in a]
        K = Block(sides, seed * 31 + k, r=r, bevels=6, deep=(0.003, 0.10 * wide), scars=int(8 + 14 * wide), wide=(0.4 * thick, 2.5 * thick), bite=(0.08 * thick, 0.35 * thick))
        at = np.array([rng.random() * 9, rng.random() * 9, B.x[0] + 0.3 + (B.x[-1] - B.x[0] - 0.6) * rng.random()])
        def shape(q, K=K, at=at, thick=thick):
            g = q + at; s = B.at(g); i = B.look(B.plates, s); w = min(1.0, thick / 0.06)
            # (Its edge is the beds' own, and its faces have lost a lamina here and there. Right under a face the beds must not
            # show: a soft one there is a void, and what is left below it a leaf that hangs on pegs.)
            i = i * step(0.012, 0.028, thick / 2 - np.abs(q[:, 2])); f = K(pulled(q, 0.25, 0.010 * w, 21, 3)) - 0.006 * w * i + 0.004 * w * (hums(g * 5, 3, 33) > 0.15)
            return f + 0.006 * w * facets(g, 0.07, 5) + 0.0025 * w * hums(g * 16, 3, 81)
        V = corners_of(K.n, K.d); out.append((V, np.linalg.norm(V, axis=1).max(), lambda q, K=K: K(q, whole=True), shape, at))
    return out

def slabs_():
    # Flags the weather has lifted off a bed and let slide into a heap.
    B = Beds(61, 0, 2.6, thick=(0.08, 0.3), wave=0.004, colours=(ORANGE, RED, SALMON), pale=0.03, plate=0.022, lamina=0.008)
    bits = broken_plates(B, [(0.86, 0.075), (0.78, 0.055), (0.66, 0.07), (0.6, 0.04), (0.5, 0.055), (0.42, 0.035), (0.36, 0.05), (0.26, 0.03), (0.2, 0.035), (0.17, 0.03), (0.14, 0.025), (0.12, 0.03)], 5)
    lie = dropped([b[0] for b in bits], 3, spread=0.42)
    lie = [(R, at - [0, 0, 0.018]) for R, at in lie]
    m = heaped([(R, at, b[1], b[2], b[3]) for (R, at), b in zip(lie, bits)], (-1.4, -1.4, -0.05), (1.4, 1.4, 0.7), 0.0065, 0.04, 0.0004)
    m = sanded(m, B, 0.005, grain=0.0016, etch=0.0012, lamina=0.0008, side="desert-fresh", metres=0.6, homes=[(R, at, b[4]) for (R, at), b in zip(lie, bits)])
    return dict(high=m, colour=lambda r: sand_colour(r, B, 0.005, metres=0.6, stain=0.6, mean_side="desert-fresh"), grade=dict(mean=0.19, chroma=1.15), credit=MADE, remap=remapped, whole=mapped(512, 512, 4, ease=4, crumbs=0.002), grain=0.2, wear=0.5)

def rubble():
    # What a ledge sheds: blocky bits and chips of its beds, from a fist to a head, lying as they fell.
    B = Beds(67, 0, 2.6, thick=(0.08, 0.3), wave=0.004, colours=(SALMON, ORANGE, RED), pale=0.04, plate=0.022, lamina=0.008); rng = np.random.default_rng(2)
    # (The small ones are the blocky ones: a flat chip would be lost in the sand.)
    sizes = [(w, w * (0.30 + 0.35 * rng.random() + 0.35 * step(0.13, 0.07, w))) for w in 0.06 + 0.21 * rng.random(56) ** 2.8]
    bits = broken_plates(B, sorted(sizes, reverse=True), 9); lie = [(R, at - [0, 0, 0.005]) for R, at in dropped([b[0] for b in bits], 6, spread=0.72, gap=0.12, even_=0.75)]; _, bits, lie = standing(bits, lie, 0.046)
    h = heaped([(R, at, b[1], b[2], b[3]) for (R, at), b in zip(lie, bits)], (-1.1, -1.1, -0.03), (1.1, 1.1, 0.5), 0.00532, 0.03, 0.0002)
    m = sanded(h, B, 0.004, grain=0.0013, etch=0.0010, lamina=0.0006, side="desert-fresh", metres=0.6, homes=[(R, at, b[4]) for (R, at), b in zip(lie, bits)])
    return dict(high=m, colour=lambda r: sand_colour(r, B, 0.004, metres=0.6, stain=0.3, mean_side="desert-fresh"), grade=dict(mean=0.20, chroma=1.1), credit=MADE, remap=remapped, whole=heap_mapped(h.whose), grain=0.2, wear=0.5)


# --- what volcanoes leave -----------------------------------------------------------------------------------------------

def cells_of(sites):
    """The cell round each site that is nearer to it than to any other: its sides, (ways they face, how far out from the site)."""
    out = []
    for k, a in enumerate(sites):
        d = np.delete(sites, k, 0) - a; l = np.linalg.norm(d, axis=1); n, off = d / l[:, None], l / 2
        near = np.argsort(off)[:14]; n, off = n[near], off[near]
        # (Only the sides that are there: a corner of two neighbours must lie on it.)
        V = []
        for i in range(len(n)):
            for j in range(i):
                M = n[[i, j]]
                if abs(np.linalg.det(M)) < 1e-4: continue
                x = np.linalg.solve(M, off[[i, j]])
                if (n @ x <= off + 1e-6).all(): V += [i, j]
        k_ = sorted(set(V)); out.append((n[k_], off[k_]))
    return out

def basalt_skin(m, tag, dot, metres=0.6, grain=0.0018, turn=None):
    """The last of a basalt's relief: its picture's own. `tag(p)`: three numbers its colour wants to know of a place."""
    m.tag = bulge(m, 0.05)[:, None]; m = finer(m); n = m.normals(); q, k, by = m.p, n, np.zeros(3)
    if turn is not None: R, at, by = (np.array([h[i] for h in turn])[m.of] for i in range(3)); q, k = np.einsum("nij,nj->ni", R, m.p - at), np.einsum("nij,nj->ni", R, n)
    d = grain * shared(lambda p, n: boxed(height("desert-basalt", dot / metres), p, n, metres), q + by, k) + 0.0010 * shared(lambda p: hums(p * 50, 2, 9), q)
    out = as_was(m, Tri(m.p + n * d[:, None], m.t)); out.tag = np.concatenate([q + by, k, np.stack([m.tag[:, 0], bulge(out, 0.014), d], 1), tag(m, q)], 1)
    return out

def basalt_colour(r, dot, metres=0.6, seed=0):
    """Basalt: near black inside, a paler skin where weather has had it, rust along its joints and down from them."""
    on = r["on"]
    def one(tag, ao, up):
        p, n, b, fine, joint, old = tag[:, :3], unit(tag[:, 3:6]), tag[:, 6], tag[:, 7], tag[:, 9], tag[:, 10]
        t = boxed(shown("desert-basalt", dot / metres), p, n, metres); l = luma(t)[:, None]
        c = np.array([0.076, 0.079, 0.086]) * (l + (t - l) * 0.75) ** 0.85
        skin = np.clip(old * (0.55 + 0.6 * hums(p * 2.3, 4, seed + 1)) + 0.35 * step(0.3, 0.95, up), 0, 1)[:, None]
        c = c * (1 - skin) + c * np.array([1.56, 1.50, 1.42]) * skin
        rust = np.clip(step(0.045, 0.0, joint) * 0.8 + 0.55 * step(0.15, 0.6, hums(p * [3.2, 3.2, 0.9], 4, seed + 2)), 0, 1)[:, None] * step(-0.35, 0.3, hums(p * 1.7, 3, seed + 3))[:, None]
        c = c * (1 - 0.7 * rust) + np.array([0.150, 0.078, 0.036]) * (0.4 + 0.6 * l) * 0.7 * rust
        edge = (step(0.08, 0.5, b) * 0.30 + step(0.10, 0.6, fine) * 0.25)[:, None]; hollow = np.clip(0.6 * step(0.25, 0.95, 1 - np.clip(ao, 0, 1)) + 0.45 * step(-0.05, -0.6, fine), 0, 0.75)[:, None]
        return c * (1 + edge) * (1 - hollow)
    out = np.zeros_like(r["place"]); out[on] = shared(one, r["tag"][on], r["ao"][on], r["normal"][on][:, 1])
    return out

def prism(e, y, z, k, worn, c):
    """
    How far places lie outside a column's sides, being `e` out from each, `y` across it and `z` along it: its edges knocked
    about where it is `worn`, and marks across it as of a chisel, a hand apart, where the crack that made it stopped and went on.
    """
    r = 0.007 + 0.010 * worn; g = e / r[:, None]; m = g.max(1); d = r * (m + np.log(np.exp(g - m[:, None]).sum(1)))
    two = np.partition(e, -2, 1)[:, -2:]; corner = step(0.050, 0.0, two[:, 1] - two[:, 0])
    beat = z / 0.085 + k * 0.37 + 0.7 * hum(np.c_[y * 2.5, z * 2], 40 + k); saw = beat - np.floor(beat)
    return d + 0.030 * corner * step(0.05, 0.55, c + 0.30 * worn - 0.10) + 0.0035 * saw ** 2 * step(-0.4, 0.4, hum(np.c_[y * 1.5, z * 1.1], 140 + k)) + 0.003 * c

def columns():
    # A stand of basalt columns, five to seven sided as the lava shrank, broken off at their cross joints at every height.
    rng = np.random.default_rng(21); w = 0.47
    sites = np.array([(x * w + (y % 2) * w / 2, y * w * 0.87) for y in range(-4, 5) for x in range(-5, 6)]) + rng.normal(0, 0.075, (99, 2))
    cells = cells_of(sites); mid = np.array([0.1, 0.0])
    tops, joints = [], []
    for k, (x, y) in enumerate(sites - mid):
        inside = (x / 1.42) ** 2 + (y / 1.08) ** 2 < 1
        z, at = [], -0.5 + 0.4 * rng.random()
        while at < 3.6: z.append(at); at += 0.30 + 0.5 * rng.random()
        want = 2.95 - 0.95 * abs(x - 0.15) ** 1.4 - 1.25 * max(0, 0.35 - y) ** 1.15 - 0.5 * max(0, y - 0.55) + rng.normal(0, 0.30)
        z = np.array(z); top = max(0.12, z[np.argmin(np.abs(z - want))]) if inside else -9.0; tops.append(top); joints.append(np.append(z[z < top - 0.12], -5))
    tops = np.array(tops); dish, slope, slack = rng.normal(0, 0.03, len(sites)), rng.normal(0, 0.05, (len(sites), 2)), 0.004 + 0.006 * rng.random(len(sites))
    drawn = [k for k in range(len(sites)) if np.linalg.norm((sites[k] - mid) / [1.42, 1.08]) < 1.65]
    lean = np.array([0.05, -0.035])
    def ground_plan(p, whole=False):
        x = p[:, :2] - p[:, 2:] * lean
        return x if whole else x + 0.014 * np.stack([hums(p * 1.3 + 9 * k, 2, 11 + k) for k in (0, 1)], 1)
    def out_of(x, k):
        n, off = cells[k]; return (x - sites[k]) @ n.T - off
    def shape(p, whole=False):
        x, z = ground_plan(p, whole), p[:, 2]; f, roof = np.ones(len(p)), np.full(len(p), 9.0)
        chips = 0 if whole else 0.7 * hums(p * 8, 3, 31) + 0.3 * hums(p * 27, 2, 32)
        for k in drawn:
            e = out_of(x, k); d = e.max(1); roof = np.where(d < 0.055, np.minimum(roof, tops[k]), roof); near = d < 0.25
            if tops[k] < 0 or not near.any(): continue
            y, zz = x[near] - sites[k], z[near]; bowl = dish[k] * ((y * y).sum(1) / 0.055 - 0.5); top = tops[k] + y @ slope[k] + bowl
            if whole: f[near] = np.minimum(f[near], np.maximum(d[near], zz - top)); continue
            c = chips[near]; h = both(prism(e[near], y, zz, k, 1 - np.clip((top - zz) / 0.30, 0, 1), c) + slack[k], zz - top + 0.006 * c, 0.010)
            J = joints[k]; i = np.argmin(np.abs(zz[:, None] - J[None]), 1); gap = zz - J[i] - bowl - 0.012 * hum(np.c_[y * 5, i * 1.7], 50 + k)
            open_ = step(-0.55, 0.0, hum(np.c_[y * 2, i * 3.1], 60 + k))
            f[near] = np.minimum(f[near], slit(h + 0.007 * open_ * np.exp(-(gap / 0.024) ** 2), gap, 0.0085, 0.030 * open_))
        # (The cracks between them close a hand in.)
        # (No deeper than this, or `solid` takes what lies near a column's face for its heart.)
        return np.minimum(f, np.where(roof > 8, 1, np.maximum(z - roof + 0.05, -0.1)))
    body = lambda p: shape(p, True)
    m = solid(body, shape, (-1.9, -1.5, -0.3), (2.0, 1.6, 3.6), 0.0133, 0.14, leaf=0)
    def tag(m, q):
        def one(p):
            x, z = ground_plan(p), p[:, 2]; best, edge, cross = np.full(len(p), 9.0), np.zeros(len(p)), np.zeros(len(p))
            for k in drawn:
                d = out_of(x, k); d = np.sort(d, 1)[:, -2:]; near = d[:, 1] < best; best = np.where(near, d[:, 1], best)
                edge = np.where(near, -d[:, 0], edge); cross = np.where(near, np.abs(z[:, None] - joints[k][None]).min(1), cross)
            return np.stack([np.minimum(cross, np.maximum(edge, 0.0)), 0.75 + 0.25 * np.clip(z / 1.5, 0, 1), best], 1)
        return shared(one, q)
    m = basalt_skin(m, tag, 0.0055)
    def whose(p): x = ground_plan(p); return np.argmin(np.stack([out_of(x, k).max(1) for k in drawn], 1), 1)
    def own(k):
        """A column's own axes, turned so that no side of it looks half-way between two."""
        n = cells[k][0]; a = np.arctan2(n[:, 1], n[:, 0]); t = max(np.radians(np.arange(90)), key=lambda t: np.abs((a - t) % (math.pi / 2) - math.pi / 4).min()); c, s = math.cos(t), math.sin(t)
        return [[c, s, 0], [-s, c, 0], [0, 0, 1]]
    return dict(high=m, colour=lambda r: basalt_colour(r, 0.0055, seed=5), grade=dict(mean=0.056, chroma=1.0), credit=MADE, remap=remapped, whole=mapped(ease=4, crumbs=0.002, whose=whose, own=np.array([own(k) for k in drawn])), grain=0.28)


def fallen():
    # Two columns come down across each other, lying in their drums a little out of line; one drum has rolled off.
    rng = np.random.default_rng(14); pieces, longs = [], []
    def drum(n, off, long, R, at, k):
        dish, lean = rng.normal(0, 0.03, 2), rng.normal(0, 0.07, (2, 2)); n = np.array(n); off = np.array(off)
        def shape(q, whole=False):
            y, z = q[:, :2], q[:, 2]; e = y @ n.T - off; bowl = (y * y).sum(1) / 0.05 - 0.5
            low, high = -long / 2 + dish[0] * bowl + y @ lean[0], long / 2 + dish[1] * bowl + y @ lean[1]
            if whole: return np.maximum(e.max(1), np.maximum(z - high, low - z))
            c = 0.7 * hums(q * 8 + k, 3, 31) + 0.3 * hums(q * 27 + k, 2, 32); near = np.minimum(high - z, z - low); y = y + 0.010 * hum(q * 1.6 + k, 12)[:, None]
            return both(prism(y @ n.T - off, y, z + k, k, 0.8 - np.clip(near / 0.10, 0, 0.8), c), -near + 0.006 * c, 0.009)
        pieces.append((R, at, math.hypot(long / 2, off.max() * 1.25) + 0.05, lambda q: shape(q, True), shape)); longs.append(long)
    k = 0
    for start, yaw, w, count, up in (((-1.18, -0.30), 9, 0.235, 5, 0.0), ((0.18, 0.21), 58, 0.205, 2, 0.0)):
        sides = 6 if k == 0 else 5; a = np.radians(-90 + np.arange(sides) * 360 / sides + np.r_[0, rng.normal(0, 6, sides - 1)]); n = np.stack([np.cos(a), np.sin(a)], 1); off = w * (1 + 0.07 * rng.normal(size=sides)); off[0] = w
        x = 0.0
        for j in range(count):
            long = 0.36 + 0.34 * rng.random(); yaw_ = yaw + rng.normal(0, 5) + 2.0 * j; along = np.array([math.cos(rad(yaw_)), math.sin(rad(yaw_)), rng.normal(0, 0.02)]); along /= np.linalg.norm(along)
            side = unit(np.cross([0, 0, 1.0], along)); lift = np.cross(along, side); turn = rad(rng.normal(0, 6)); side, lift = side * math.cos(turn) + lift * math.sin(turn), lift * math.cos(turn) - side * math.sin(turn)
            line = np.array([math.cos(rad(yaw)), math.sin(rad(yaw))]); mid = np.array(start) + line * (x + long / 2) + np.array([-line[1], line[0]]) * (0.034 * rng.normal() + 0.012 * j)
            drum(n, off, long, np.stack([side, lift, along]), np.array([*mid, w - 0.055 + up]), k); x += long + 0.012 + 0.05 * rng.random() ** 2; k += 1
    # (The one that rolled, tipped on its end in the ground.)
    a = np.radians(np.arange(6) * 60 + rng.normal(0, 6, 6)); drum(np.stack([np.cos(a), np.sin(a)], 1), 0.215 * (1 + 0.07 * rng.normal(size=6)), 0.42, frame(20, 24, 200), np.array([0.70, -0.62, 0.13]), k)
    h = heaped(pieces, (-1.7, -1.3, -0.12), (1.7, 1.3, 0.75), 0.0105, 0.06)
    long = np.array(longs)
    m = basalt_skin(h, lambda m, q: np.stack([np.maximum(long[m.of] / 2 - np.abs(q[:, 2]), 0), np.full(len(q), 0.9), np.zeros(len(q))], 1), 0.0065, turn=[(R, at, np.array([1.7 * j, 0, 0])) for j, (R, at, *_) in enumerate(pieces)])
    return dict(high=m, colour=lambda r: basalt_colour(r, 0.0065, seed=9), grade=dict(mean=0.056, chroma=1.0), credit=MADE, remap=remapped, whole=mapped(1024, 512, ease=4, crumbs=0.002, whose=h.whose, own=np.stack([R for R, *_ in pieces])), grain=0.28)


def dice(i, seed, n):
    """`n` even numbers 0..1 for each whole place `i`."""
    with np.errstate(over="ignore"):
        h = i[:, 0].astype(np.int32) * np.int32(374761393) ^ i[:, 1].astype(np.int32) * np.int32(668265263) ^ i[:, 2].astype(np.int32) * np.int32(1274126177) + np.int32(seed * 7919 + 13)
        out = []
        for k in range(n): h = (h ^ ((h >> 15) & 0x1FFFF)) * np.int32(-2048144789) + np.int32(k * 40503 + 7); out.append(((h >> 9) & 0x3FFFFF) / 4194304)
    return np.stack(out, 1)

def bubbles(p, cell, seed, full=0.6, wide=(0.16, 0.44), flat=1.0):
    """How deep places lie in round holes strewn about (m), below 0 outside them: at most one to a cell of a lattice turned its own way, and wholly in it."""
    q = p @ frame(seed * 37 % 360, 20 + seed * 53 % 50, seed * 91 % 360).T / cell; q[:, 2] *= flat; i = np.floor(q); f = q - i; h = dice(i, seed, 5)
    r = wide[0] + (wide[1] - wide[0]) * h[:, 0] ** 1.7
    return np.where(h[:, 4] < full, r - np.linalg.norm(f - r[:, None] - (1 - 2 * r)[:, None] * h[:, 1:4], axis=1), -1) * cell

ridged = lambda p, seed, octaves=3: 1 - 2.2 * np.abs(hums(p, octaves, seed, 0.55))

def clinkered(f, p, seed, big=1.0, holes=(0.115, 0.062, 0.036)):
    """The skin of a'a: torn into points and blades as it was dragged along half stiff, and the gas's holes broken open all over it."""
    f = f - big * (0.030 * ridged(p * 5.5 / big, seed) + 0.016 * ridged(p * 15, seed + 5, 2)) + 0.012
    for k, cell in enumerate(holes):
        thick = step(-0.25, 0.35, hum(p * 2.6 / big, seed + 20 + k))
        f = np.maximum(f, np.minimum(bubbles(p, cell, seed + k, 0.75, flat=1.25), 1) - (1 - thick) * cell * 0.5)
    return f

def clinker_colour(r, dot, metres=0.5, seed=0, tint=None):
    """Lava's colour: near black, dull, with rust and a purple brown where hot steam has been at it."""
    on = r["on"]
    def one(tag, ao, up):
        p, n, b, fine = tag[:, :3], unit(tag[:, 3:6]), tag[:, 6], tag[:, 7]
        t = boxed(shown("desert-clinker", dot / metres), p, n, metres); l = luma(t)[:, None]
        c = np.array([0.056, 0.057, 0.062]) * (l + (t - l) * 0.7)
        rust = (step(0.0, 0.42, hums(p * 1.7, 4, seed + 2)) * step(-0.4, 0.3, hums(p * 9, 3, seed + 3)))[:, None] if tint is None else tint(tag)[0]
        red = np.array([0.125, 0.046, 0.028]) if tint is None else tint(tag)[1]
        c = c * (1 - 0.7 * rust) + red * (0.35 + 0.65 * l) * 0.7 * rust
        # (Dust lies on what faces the sky, and its points are rubbed paler.)
        c = c + np.array([0.016, 0.015, 0.014]) * step(0.55, 0.95, up)[:, None] * 0.6
        edge = (step(0.05, 0.5, b) * 0.35 + step(0.08, 0.6, fine) * 0.35)[:, None]; hollow = np.clip(0.75 * step(0.15, 0.9, 1 - np.clip(ao, 0, 1)) + 0.4 * step(-0.05, -0.6, fine), 0, 0.85)[:, None]
        return c * (1 + edge) * (1 - hollow)
    out = np.zeros_like(r["place"]); out[on] = shared(one, r["tag"][on], r["ao"][on], r["normal"][on][:, 1])
    return out

def lava_skin(m, dot, picture_="desert-clinker", metres=0.5, grain=0.004, turn=None):
    m.tag = bulge(m, 0.05)[:, None]; m = finer(m); n = m.normals(); q, k = m.p, n
    if turn is not None: R, at, by = (np.array([h[i] for h in turn])[m.of] for i in range(3)); q, k = np.einsum("nij,nj->ni", R, m.p - at) + by, np.einsum("nij,nj->ni", R, n)
    d = grain * shared(lambda p, n: boxed(height(picture_, dot / metres), p, n, metres), q, k)
    out = as_was(m, Tri(m.p + n * d[:, None], m.t)); own = m.of[:, None] if turn is not None else np.zeros((len(m.p), 1))
    out.tag = np.concatenate([q, k, np.stack([m.tag[:, 0], bulge(out, 0.014), d], 1), own, own, own], 1)
    return out

def clinker():
    # A block off the front of an a'a flow: carried along, torn, dropped and half buried.
    sides = [(az(12, 0.35), 0.72), (az(66, -0.15), 0.50), (az(118, 0.55), 0.50), (az(176, 0.10), 0.70), (az(236, 0.45), 0.50), (az(300, -0.10), 0.56), ((0.45, 0.1, 1), 0.44), ((-0.35, -0.25, 1), 0.50), ((0, 0, -1), 0.6)]
    K = Block(sides, 15, r=0.03, bevels=12, deep=(0.02, 0.16), scars=14, wide=(0.12, 0.6), bite=(0.03, 0.12), at=(0, 0, 0.36))
    def shape(p):
        q = pulled(pulled(p, 0.75, 0.13, 31), 0.22, 0.045, 32, 3)
        return clinkered(K(q) + 0.05 - 0.07 * ridged(p * [2.2, 2.2, 3.0], 81, 2), p, 7, holes=(0.19, 0.115, 0.062, 0.036))
    m = solid(lambda p: K(p, whole=True), shape, (-1.2, -1.1, -0.2), (1.2, 1.1, 1.3), 0.00952, 0.26, 0.05, 0.024, 0)
    m = lava_skin(m, 0.0065)
    return dict(high=m, colour=lambda r: clinker_colour(r, 0.0065, seed=3), grade=dict(mean=0.037, chroma=1.0), credit=MADE, remap=remapped, whole=mapped(1024, 512), grain=0.5)

def along(xy, line):
    """Where places lie by a bent line: how far from it, how far along it, and how far to its left."""
    best, s, t = np.full(len(xy), 9.0), np.zeros(len(xy)), np.zeros(len(xy)); run = 0.0; c = np.array(line, float); last = len(c) - 2
    for k, (a, b) in enumerate(zip(c, c[1:])):
        e = b - a; l = np.linalg.norm(e); e = e / l; w = xy - a; u = w @ e; v = w @ np.array([-e[1], e[0]])
        d = np.hypot(np.maximum(np.maximum(-u, u - l), 0), v); less = d < best
        best = np.where(less, d, best); s = np.where(less, run + np.clip(u, -9 if k == 0 else 0, 9 if k == last else l), s); t = np.where(less, v, t); run += l
    return best, s, t

def rope():
    # A tongue of pahoehoe that ran out and stiffened: its skin dragged into ropes, bowed the way it flowed, folds upon
    # folds; toes that broke out of its rim, smooth and swollen; in places the skin has come off.
    # (Each: its middle line, how wide, how high at its start and at its end, how strong its ropes, how far apart, how far bowed.)
    lobes = [([(-0.85, 0.06), (-0.2, 0.0), (0.44, 0.03)], 0.86, (0.17, 0.32), 1.0, 0.115, 1.25), ([(0.40, 0.30), (0.80, 0.46)], 0.52, (0.20, 0.20), 0.8, 0.085, 0.7),
        ([(0.55, -0.20), (0.86, -0.27)], 0.55, (0.17, 0.24), 0.75, 0.08, 0.8), ([(1.05, 0.12), (1.20, 0.17)], 0.27, (0.09, 0.115), 0.0, 0.06, 0.5), ([(-0.55, -0.35), (-0.28, -0.66)], 0.42, (0.10, 0.13), 0.35, 0.06, 0.6),
        ([(-0.75, 0.62), (-0.52, 0.76)], 0.30, (0.09, 0.11), 0.0, 0.06, 0.5)]
    longs = [sum(math.dist(a, b) for a, b in zip(l[0], l[0][1:])) for l in lobes]
    def shape(p, whole=False):
        q = p if whole else pulled(pulled(p, 0.9, 0.10, 31), 0.3, 0.02, 32); f = np.full(len(p), 9.0)
        for k, ((path, R, (h0, h1), strong, wide, bow), long) in enumerate(zip(lobes, longs)):
            d, s, t = along(q[:, :2], path); H = h0 + (h1 - h0) * step(-0.05, 0.75, s / long); r = max(h0, h1) * 1.15; at = np.c_[q[:, :2], np.full(len(q), k * 3.1)]
            # (A rim as round as it is high, a top that sags and swells.)
            g = np.hypot(np.maximum(d - (R - r), 0), np.maximum(q[:, 2] - H + r, 0)) - r
            if not whole:
                g = g - 0.05 * hums(at * 1.7, 2, 50); out = np.clip(d / R, 0, 1.2); u = t / R; way = s + bow * R * u ** 2 / (0.35 + np.abs(u))
                fold = way / 0.36 + 0.9 * hum(at * [0.9, 0.9, 1], 60); back = np.abs(np.sin(math.pi * fold))
                x = way / wide + 1.6 * hums(at * [1.0, 1.0, 1], 2, 63) + 0.35 * hum(at * [3.2, 3.2, 1], 64); i = np.floor(x); own = dice(np.stack([i, np.full(len(i), k), i * 0], 1), 65, 2)
                # (Ropes: round backs, no two as thick, and sharp creases between them.)
                line = np.sin(math.pi * (x - i)) ** 0.75 * (0.45 + 0.75 * own[:, 0]); twist = np.sin(2 * math.pi * (x * 0.5 + t / wide * 0.9 + own[:, 1]))
                has = strong * step(0.86, 0.56, out) * step(-0.42, 0.05, hum(at * [1.5, 1.5, 1] + 3.3, 61))
                g = g - strong * step(0.95, 0.5, out) * 0.060 * (back - 0.6) - has * (0.58 * wide * (line - 0.55) + 0.05 * wide * line * twist)
                g = g + (1 - has) * 0.006 * hums(p * [1.5, 9, 3], 3, 62)
            f = np.minimum(f, g) if whole else both_out(f, g, 0.010)
        return f
    broke = lambda p: step(0.26, 0.34, hums(p * [1.5, 1.5, 0.9] + 4.7, 3, 71) + 0.06 * hums(p * 14, 2, 72))
    def full(p):
        f = shape(p); k = broke(p)
        # (Where the skin is off, the rock under it is froth.)
        f = f + 0.022 * k - 0.010 * k * ridged(p * 16, 73, 2)
        for c, cell in ((0, 0.062), (1, 0.036)): f = np.maximum(f, np.minimum(bubbles(p, cell, 74 + c, 0.8), 1) - (1 - k) * cell)
        return f
    m = solid(lambda p: shape(p, True), full, (-1.85, -1.2, -0.12), (1.7, 1.3, 0.5), 0.0119, 0.12, leaf=0)
    m = lava_skin(m, 0.005, "desert-ropeskin", 0.4, 0.0009)
    def colour(r):
        on = r["on"]
        def one(tag, ao, up):
            p, n, b, fine = tag[:, :3], unit(tag[:, 3:6]), tag[:, 6], tag[:, 7]; k = broke(p)[:, None]
            t = boxed(shown("desert-ropeskin", 0.005 / 0.4), p, n, 0.4); u = boxed(shown("desert-clinker", 0.013), p, n, 0.5)
            c = np.array([0.058, 0.059, 0.065]) * (luma(t)[:, None] * 0.8 + t * 0.2) ** 0.5 * (1 + 0.30 * hums(p * 2.1, 3, 77))[:, None] * (1 - k) + np.array([0.066, 0.040, 0.031]) * u * k
            c = c * (1 - 0.35 * step(0.0, 0.5, hums(p * 1.2, 3, 78)))[:, None] + np.array([0.034, 0.024, 0.015]) * (step(0.0, 0.5, hums(p * 1.2, 3, 78)) * step(0.2, 0.9, up))[:, None]
            edge = (step(0.05, 0.5, b) * 0.25 + step(0.08, 0.6, fine) * 0.2)[:, None]; hollow = np.clip(0.75 * step(0.15, 0.9, 1 - np.clip(ao, 0, 1)) + 0.4 * step(-0.05, -0.6, fine), 0, 0.85)[:, None]
            return c * (1 + edge) * (1 - hollow)
        out = np.zeros_like(r["place"]); out[on] = shared(one, r["tag"][on], r["ao"][on], r["normal"][on][:, 1])
        return out
    return dict(high=m, colour=colour, grade=dict(mean=0.037, chroma=1.0), credit=MADE, remap=remapped, whole=mapped(1024, 512), grain=0.25, shine=0.45)


def spread_out(n, times=40):
    """Ways pushed apart, so that none is missing."""
    for _ in range(times): d = n[:, None] - n[None]; n = unit(n + 0.04 * (d / (np.sum(d * d, -1, keepdims=True) + 0.05)).sum(1))
    return n

def cinders():
    # What a cinder cone throws out: light, torn, full of holes; black ones, and ones that steam has rusted.
    rng = np.random.default_rng(31); bits, hue = [], []
    for k, w in enumerate(sorted(0.032 + 0.09 * rng.random(84) ** 2.4, reverse=True)):
        long = w / 2 * np.array([1.0, 0.55 + 0.35 * rng.random(), 0.45 + 0.25 * rng.random()])
        K = Block([(a, np.linalg.norm(a * long) * (0.66 + 0.36 * rng.random())) for a in spread_out(unit(rng.normal(size=(10, 3))))], 300 + k, r=0.03 * w, bevels=5, deep=(0.02 * w, 0.12 * w), scars=0); V = corners_of(K.n, K.d)
        def shape(q, K=K, w=w, k=k, holes=True):
            g = q + 1.7 * (k if k != 10 else 110); f = K(q + 0.12 * w * np.stack([hums(g * 1.7 / w + 31.7 * j, 2, 50 + j) for j in range(3)], 1)) - w * (0.06 * ridged(g * 2.3 / w, 7, 2) + 0.035 * ridged(g * 7 / w, 8, 2)) + 0.022 * w
            # (With bigger ones a cinder looks like a skull. No 10 did all the same: its holes come from another place.)
            return np.maximum.reduce([f] + [bubbles(g, c * w, 40 + j, 0.85) for j, c in enumerate((0.30, 0.20, 0.13)) if holes and c * w > 0.008])
        bits.append((V, np.linalg.norm(V, axis=1).max(), lambda q, K=K: K(q, whole=True), shape, lambda q, f=shape: f(q, holes=False)))
        red = rng.random() < 0.42; hue.append([*((np.array([0.150, 0.052, 0.030]) if rng.random() < 0.6 else np.array([0.095, 0.052, 0.046])) * (0.7 + 0.5 * rng.random())), (0.65 + 0.35 * rng.random()) if red else 0.25 * rng.random() ** 2])
    lie = [(R, at - [0, 0, 0.004]) for R, at in dropped([b[0] for b in bits], 12, spread=0.5, gap=0.05, even_=0.7)]; keep, bits, lie = standing(bits, lie, 0.021); hue = np.array(hue)[keep]
    h = heaped([(R, at, *b[1:]) for (R, at), b in zip(lie, bits)], (-0.8, -0.8, -0.02), (0.8, 0.8, 0.3), 0.00336, 0.02, 0.0001)
    m = lava_skin(h, 0.003, metres=0.25, grain=0.0012, turn=[(R, at, np.full(3, 0.37 * j)) for j, (R, at) in enumerate(lie)])
    own = lambda tag: hue[np.clip(np.round(tag[:, 9]).astype(int), 0, len(hue) - 1)]
    return dict(high=m, colour=lambda r: clinker_colour(r, 0.003, 0.25, tint=lambda tag: (own(tag)[:, 3:], own(tag)[:, :3])), grade=dict(mean=0.028, chroma=1.1), credit=MADE, remap=remapped, whole=heap_mapped(h.whose), grain=0.4)

def obsidian():
    # Volcanic glass: it breaks in shells, each with rings round where it was struck, and its edges cut.
    rng = np.random.default_rng(5); at = np.array([0, 0, 0.13])
    n = spread_out(unit(rng.normal(size=(9, 3)))); K = Block([(a, np.linalg.norm(a * [0.22, 0.26, 0.19]) * (0.85 + 0.3 * rng.random())) for a in n], 9, r=0.002, bevels=4, deep=(0.01, 0.05), scars=26, wide=(0.07, 0.34), bite=(0.012, 0.045), at=at)
    # (No face of it is flat: each is the inside of a wide shell.)
    for a, d in zip(K.n[:9], K.d): R = 0.35 + 0.5 * rng.random(); K.scars.insert(0, (a * d + unit(a + rng.normal(0, 0.12, 3)) * (R - 0.012 - 0.022 * rng.random()), R, (-9.0, 9.0)))
    m = solid(lambda p: K(p, whole=True), lambda p: K(p) + 0.0015 * hums(p * 9, 2, 5), (-0.45, -0.45, -0.05), (0.45, 0.45, 0.5), 0.0042, 0.05, leaf=0)
    m.tag = bulge(m, 0.02)[:, None]; m = finer(m); n = m.normals(); d, best = np.zeros(len(m.p)), np.full(len(m.p), 0.004)
    for c, R, _ in K.scars:
        q = m.p - at - c; off = np.abs(np.linalg.norm(q, axis=1) - R); near = off < best; best[near] = off[near]
        # (Rings round the blow, closer and fainter away from it.)
        x = np.linalg.norm(q[near] - R * unit(-c + 0.8 * rng.normal(size=3) * np.linalg.norm(c)), axis=1); d[near] = 0.0009 * np.sin(2 * math.pi * (x / 0.016) ** 0.9 + hum(m.p[near] * 14, 3)) * np.exp(-x / 0.20)
    out = as_was(m, Tri(m.p + n * d[:, None], m.t)); out.tag = np.concatenate([m.p, n, np.stack([m.tag[:, 0], bulge(out, 0.012), d], 1)], 1)
    def colour(r):
        on = r["on"]; tag = r["tag"][on]; p = tag[:, :3]; c = np.full((len(p), 3), 0.011) * (1 + 0.25 * hums(p * 9, 3, 2))[:, None]
        # (Flow bands, brown with rust.)
        band = step(0.1, 0.5, hums(p @ frame(0, 30, 70).T * [3, 3, 22], 3, 4))[:, None]; c = c * (1 - band) + np.array([0.026, 0.014, 0.010]) * band
        out = np.zeros_like(r["place"]); out[on] = c * (1 + 0.9 * step(0.10, 0.6, tag[:, 6]))[:, None]; return out
    return dict(high=out, colour=colour, grade=dict(mean=None, chroma=1.0), credit=MADE, remap=remapped, whole=mapped(512, 512, 4, ease=4), grain=0.0, shine=0.9)


#: sheet: (side in dots, [(thing, source, x, y, w, h in shares of the sheet, triangles by level, how far the first may lie from the scan (m), map)])
LOW, HIGH = (0, 0, 1, .5), (0, .5, 1, .5)
SHEETS = {
    "desertBoulder": (1024, [("sandstoneBoulder", boulder, FULL, (12000, 3500, 900, 220), 0.03, {})]),
    "desertLedge": (1024, [("sandstoneLedge", ledge, FULL, (14000, 4500, 1200, 300), 0.03, {})]),
    "desertHoodoo": (1024, [("sandstoneHoodoo", hoodoo, FULL, (13000, 4000, 1000, 240), 0.03, {})]),
    "desertLoose": (1024, [
        ("sandstoneBlock", block, (0, 0, .5, .5), (6000, 2000, 600, 160), 0.02, {}), ("sandstoneSlabs", slabs_, (.5, 0, .5, .5), (6000, 2200, 700, 300), 0.012, {}),
        ("sandstoneRubble", rubble, (0, .5, .5, .5), (5000, 1800, 550, 150), 0.006, {}), ("sandstoneStone", old_block, (.5, .5, .5, .5), (5000, 1700, 500, 140), 0.02, {})]),
    "lavaColumns": (1024, [("basaltColumns", columns, FULL, (14000, 4500, 1200, 300), 0.03, {})]),
    "lavaFallen": (1024, [
        ("basaltColumnFallen", fallen, LOW, (8000, 2600, 800, 300), 0.02, {}),
        ("lavaCinders", cinders, (0, .5, .5, .5), (5000, 1800, 600, 260), (0.004, 0.025), {}), ("obsidianChunk", obsidian, (.5, .5, .5, .5), (3000, 1000, 300, 90), 0.006, {})]),
    "lavaFlow": (1024, [("lavaRope", rope, LOW, (10000, 3200, 900, 220), 0.02, {}), ("lavaBlock", clinker, HIGH, (10000, 3200, 900, 220), 0.045, {})]),
}

if __name__ == "__main__": run(SHEETS, "desert.json")
