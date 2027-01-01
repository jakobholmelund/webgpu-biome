# Modular cliff faces, hero rock formations, and woodland dead wood for `webgpu-rocks/scanned`.
# Made with what bake.py has.
#
#   /Applications/Blender.app/Contents/MacOS/Blender -b -noaudio -P packages/rocks/tools/scanned/cliffs.py -- all
#   DRAFT=2 ... -- cliffGranite    (quick draft check; ship only DRAFT=1)
#
# Each cliff face carries a deep embedded back (-3.2 m) and buried foot (-0.8 m) so it can be placed into steep slopes
# without seams or floating edges. Sheet names are prefixed cliff*/hero*/wood* so they never collide with catalogue,
# coast, or desert sheets in packages/rocks/src/scanned/assets/.

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from bake import *
import bake as bake_module
from concurrent.futures import ThreadPoolExecutor
import pyopenvdb as vdb

DRAFT = float(os.environ.get("DRAFT", 1))


def _normals(m, plain=Tri.normals):
    n = plain(m)
    n[np.linalg.norm(n, axis=1) < 0.5] = 0, 0, 1
    return n


Tri.normals = _normals


# --- SDF primitives & surface extraction ------------------------------------------------------------------------------

def many(f, p, n=40000):
    if len(p) <= n:
        return f(p)
    with ThreadPoolExecutor(8) as go:
        got = list(go.map(f, [p[i:i + n] for i in range(0, len(p), n)]))
    return np.concatenate(got)


def carved(f, lo, hi, size, halvings=4, slack=1.35):
    """Extract the zero-isosurface of signed-distance field `f(p)` via octree-pruned OpenVDB dual contouring."""
    size = size * DRAFT
    lo, hi = np.array(lo, float), np.array(hi, float)
    big, far = size * 2 ** halvings, 4 * size
    n = np.ceil((hi - lo) / big).astype(int)
    at = np.stack(np.meshgrid(*[np.arange(k) for k in n], indexing="ij"), -1).reshape(-1, 3)
    full = np.full(n, far, np.float32)
    eight = np.array([(i, j, k) for i in (0, 1) for j in (0, 1) for k in (0, 1)])
    for l in range(halvings + 1):
        cube = big / 2 ** l
        x = lo + (at + 0.5) * cube
        v = many(f, x)
        last = l == halvings
        full[at[:, 0], at[:, 1], at[:, 2]] = np.clip(v, -far, far) if last else np.where(v > 0, far, -far)
        if last:
            break
        at = (at[np.abs(v) < slack * 0.87 * cube + 1.6 * size][:, None] * 2 + eight[None]).reshape(-1, 3)
        full = full.repeat(2, 0).repeat(2, 1).repeat(2, 2)
    g = vdb.FloatGrid(far)
    g.copyFromArray(full, tolerance=0.0)
    p, q = g.convertToQuads(0.0)
    p, q = lo + (p + 0.5) * size, q.astype(np.int64)
    m = Tri(p, np.concatenate([q[:, [0, 1, 2]], q[:, [0, 2, 3]]]))
    c = p.mean(0)
    a, b, d = (p[m.t[:, k]] - c for k in range(3))
    if (np.cross(b - a, d - a) * a).sum() < 0:
        m.t = m.t[:, ::-1]
    return m.largest(0.01)


def less(a, b, k=0.08):
    """Smooth union."""
    h = np.clip(0.5 + 0.5 * (b - a) / max(k, 1e-5), 0, 1)
    return b + (a - b) * h - k * h * (1 - h)


def more(a, b, k=0.08):
    """Smooth intersection (`more(a, -b, k)` = subtract `b` from `a`)."""
    return -less(-a, -b, k)


def drift(p, seed, octaves=2):
    return np.stack([fbm(p + 31.7 * k, octaves, seed + 11 * k) for k in range(3)], 1)


def sbox(p, center, half, r=0.12):
    e = np.abs(p - np.asarray(center, float)) - np.asarray(half, float) + r
    return np.linalg.norm(np.maximum(e, 0), axis=1) + np.minimum(e.max(1), 0) - r


def scapsule(p, a, b, ra, rb=None):
    a, b = np.asarray(a, float), np.asarray(b, float)
    ab = b - a
    t = np.clip(((p - a) @ ab) / (ab @ ab + EPS), 0, 1)
    rad = ra if rb is None else ra + (rb - ra) * t
    return np.linalg.norm(p - a - t[:, None] * ab, axis=1) - rad


def _granite_tex():
    if "granite" not in bake_module._tiles:
        a = wrap(picture(os.path.join(ROOT, "packages/biome/tools/scans/raw/granite.png")))
        l = np.log(np.maximum(luma(a), 0.01))
        h = blur(l, 1.2) - blur(l, 60)
        bake_module._tiles["granite"] = a, np.clip(h / (h.std() * 2.5), -1.4, 1.4)
    return bake_module._tiles["granite"]


def _granite_colour(r, seed, scale=1.3, stain=0.58):
    on = r["on"]
    tg = r["tag"][on]
    p, n = tg[:, :3], unit(tg[:, 3:6])
    t = _granite_tex()[0]
    hollow = 1 - np.clip(r["ao"][on], 0, 1)
    k = step(-0.15, 0.15, fbm(p * 0.45, 3, seed + 1))[:, None]
    c = boxed(t, p, n, scale) * (1 - k) + boxed(t, p + 0.53, n, scale * 1.18, turn=0.9) * k
    fine = boxed(luma(tile("micro")), p, n, scale * 0.35)
    c = c / np.maximum(luma(c).mean(), 0.01) * 0.195 * (0.68 + 0.32 * fine / np.maximum(fine.mean(), 0.01))[:, None]
    # Cool weathered grey on exposed rock, warm mineral veins, dark vertical rain streaks & crevice AO.
    cool = step(-0.2, 0.35, fbm(p * 0.42, 4, seed + 2) + 0.25 * n[:, 2])[:, None]
    l = luma(c)[:, None]
    c = c * (1 - cool * 0.55) + l * np.array([0.95, 0.99, 1.02]) * cool * 0.55
    streak = step(0.08, 0.48, fbm(p * np.array([1.6, 1.6, 0.22]), 4, seed + 3)) * step(0.72, 0.18, np.abs(n[:, 2]))
    dark = np.clip(0.62 * step(0.08, 0.72, hollow) + 0.42 * streak, 0, 0.82) * stain
    c = c * (1 - dark[:, None] * np.array([0.64, 0.61, 0.64]))
    pale = step(0.24, 0.46, fbm(p * 3.1, 3, seed + 4)) * step(-0.1, 0.65, n[:, 2]) * 0.24
    c = c * (1 - pale[:, None] * 0.4) + np.array([0.24, 0.255, 0.215]) * pale[:, None] * 0.4
    out = np.zeros_like(r["place"])
    out[on] = c
    return out


def _limestone_colour(r, seed, scale=1.45):
    on = r["on"]
    tg = r["tag"][on]
    p, n = tg[:, :3], unit(tg[:, 3:6])
    hollow = 1 - np.clip(r["ao"][on], 0, 1)
    c = boxed(tile("coast-limestone"), p, n, scale)
    fine = boxed(luma(tile("micro")), p, n, scale * 0.32)
    c = c / np.maximum(luma(c).mean(), 0.01) * 0.25 * (0.72 + 0.28 * fine / np.maximum(fine.mean(), 0.01))[:, None]
    # Subtle bedding bands & pale chalky ledges, dark damp karst crevices and rain streaks.
    bed = np.sin(p[:, 2] * 3.8 + 1.4 * fbm(p * 0.4, 3, seed + 1)) * 0.5 + 0.5
    c = c * (0.86 + 0.26 * bed)[:, None]
    streak = step(0.12, 0.5, fbm(p * np.array([1.8, 1.8, 0.2]), 4, seed + 2)) * step(0.7, 0.15, np.abs(n[:, 2]))
    dark = np.clip(0.58 * step(0.08, 0.7, hollow) + 0.38 * streak, 0, 0.78)[:, None]
    c = c * (1 - dark * np.array([0.55, 0.52, 0.50]))
    out = np.zeros_like(r["place"])
    out[on] = c
    return out


def _sandstone_colour(r, seed, scale=1.55):
    on = r["on"]
    tg = r["tag"][on]
    p, n = tg[:, :3], unit(tg[:, 3:6])
    hollow = 1 - np.clip(r["ao"][on], 0, 1)
    base = boxed(tile("desert-bedded"), p, n, scale)
    varn = boxed(tile("desert-varnish"), p, n, scale * 1.1)
    # Cross-bedded ochre/terracotta strata + dark desert varnish streaks on vertical faces.
    strata = np.sin(p[:, 2] * 5.2 + 0.7 * p[:, 0] + 1.8 * fbm(p * 0.35, 3, seed + 1)) * 0.5 + 0.5
    c = base * (0.78 + 0.42 * strata)[:, None]
    streak = step(0.14, 0.52, fbm(p * np.array([1.4, 1.4, 0.18]), 4, seed + 2)) * step(0.65, 0.12, np.abs(n[:, 2]))
    c = c * (1 - 0.55 * streak[:, None]) + varn * 0.55 * streak[:, None]
    dark = np.clip(0.55 * step(0.08, 0.75, hollow), 0, 0.72)[:, None]
    c = c * (1 - dark * np.array([0.52, 0.58, 0.64]))
    out = np.zeros_like(r["place"])
    out[on] = c
    return out


def _displace_rock(m, rel_name, metres, amp, seed):
    p, n = m.p, m.normals()
    if rel_name == "granite":
        rel = _granite_tex()[1]
    else:
        rel = relief(rel_name)
    d = amp * boxed(rel, p, n, metres) + (amp * 0.7) * fbm(p * 4.5, 3, seed)
    out = Tri(p + n * d[:, None], m.t)
    out.tag = np.c_[p, n]
    return out


# --- 1. Modular 6-10 m Cliff Faces (walls & corners, deep embedded backs) ---------------------------------------------

def _cliff_body(p, kind, corner, seed):
    # Embedded cliff volume: front face near y = +1.3..+2.0, buried back to y = -2.6, foot buried to z = -0.85.
    q = p + 0.35 * drift(p * 0.24, seed + 10)
    if corner:
        # L-shaped outer corner bastion (two meeting faces facing +Y and +X, deep back in -X/-Y).
        a = sbox(q, (-0.5, -0.5, 2.7), (3.1, 3.1, 3.65), 0.35)
        b = sbox(q, (0.6, -1.2, 2.2), (2.7, 2.1, 3.2), 0.3)
        c = sbox(q, (-1.2, 0.6, 2.3), (2.1, 2.7, 3.2), 0.3)
        d = less(less(a, b, 0.28), c, 0.28)
        # Batter back gently with height so upper cliffs step back naturally.
        d = d + 0.14 * np.maximum(p[:, 2], 0)
    else:
        # Wide modular cliff wall (~8.5 m wide x 6.5 m tall x 4.4 m deep) with slight forward buttresses.
        d = sbox(q, (0.0, -0.6, 2.7), (4.25, 2.15, 3.65), 0.38)
        buttL = sbox(q, (-2.3, 0.35, 1.9), (1.45, 1.45, 2.8), 0.32)
        buttR = sbox(q, (2.2, 0.2, 2.3), (1.55, 1.4, 3.0), 0.32)
        d = less(less(d, buttL, 0.35), buttR, 0.35)
        d = d + 0.12 * np.maximum(p[:, 2], 0)

    if kind == "granite":
        # Fractured stepped ledges + bold facets + steep diagonal & vertical diaclase joints.
        step_z = 0.24 * np.sin(q[:, 2] * 1.65 + 0.6 * fbm(p * 0.3, 2, seed + 20))
        d += step_z + 0.32 * facets(p, 1.45, seed + 21, ease=0.14) + 0.14 * facets(p, 0.58, seed + 22, ease=0.15)
        for ang, off, w in ((0.15, -1.6, 0.08), (-0.12, 0.4, 0.09), (0.22, 2.2, 0.075)):
            g = np.abs(q[:, 0] * math.cos(ang) + q[:, 2] * math.sin(ang) - off)
            d = more(d, np.minimum(w - g, d + 0.26), 0.08)
    elif kind == "limestone":
        # Strong horizontal bedding ledges with deeply recessed soft-shale partings & karst flutes.
        beds = np.sin(q[:, 2] * 3.1 + 0.45 * fbm(p * 0.28, 3, seed + 30))
        shelf = 0.28 * np.tanh(beds * 2.2)
        parting = np.maximum(0, 0.11 - np.abs(np.mod(q[:, 2] + 0.25 * fbm(p * 0.35, 2, seed + 31), 1.35) - 0.65))
        d += shelf + 0.16 * facets(p * np.array([1.0, 1.0, 2.4]), 1.15, seed + 32, ease=0.12) + 1.1 * parting
        # Vertical solution cracks.
        vjoint = np.abs(np.mod(q[:, 0] + 1.2 + 0.35 * fbm(p * 0.4, 2, seed + 33), 2.4) - 1.2)
        d = more(d, np.minimum(0.07 - vjoint, d + 0.22), 0.06)
    else:
        # Cross-bedded sandstone with bold overhanging caprock, wind-scoured soft strata, and smooth flutes.
        strata = np.sin(q[:, 2] * 2.7 + 0.22 * q[:, 0] + 0.7 * fbm(p * 0.25, 3, seed + 40))
        undercut = 0.42 * np.exp(-((p[:, 2] - 2.2) / 1.15) ** 2) * step(-0.2, 0.6, p[:, 1])
        d += 0.24 * strata + undercut + 0.14 * facets(p * np.array([0.8, 0.8, 2.8]), 1.3, seed + 41, ease=0.18)
        d += 0.11 * fbm(p * 0.9, 3, seed + 42)

    d += 0.08 * fbm(p * 1.4, 3, seed + 50)
    return np.maximum(d, -0.82 - p[:, 2])


def cliff_piece(kind, corner, seed):
    def make():
        box = ((-3.8, -3.8, -0.86), (3.8, 3.8, 6.9)) if corner else ((-4.9, -3.1, -0.86), (4.9, 2.8, 6.9))
        m = carved(lambda p: _cliff_body(p, kind, corner, seed), *box, size=0.055)
        rel = "granite" if kind == "granite" else ("coast-limestone" if kind == "limestone" else "desert-bedded")
        m = _displace_rock(m, rel, 1.4, 0.018, seed + 60)
        if kind == "granite":
            col = lambda r: _granite_colour(r, seed + 70, 1.35)
            grade_ = dict(mean=0.185, chroma=0.86, contrast=1.06)
            wear = 0.65
        elif kind == "limestone":
            col = lambda r: _limestone_colour(r, seed + 70, 1.45)
            grade_ = dict(mean=0.245, chroma=0.82, contrast=1.05)
            wear = 0.45
        else:
            col = lambda r: _sandstone_colour(r, seed + 70, 1.55)
            grade_ = dict(mean=0.21, chroma=0.95, contrast=1.08)
            wear = 0.15
        return dict(high=m, colour=col, grade=grade_, credit=MADE, wear=wear)
    return make


# --- 2. Hero Rock Formations ------------------------------------------------------------------------------------------

def rock_arch():
    # Natural weathered stone arch (~8.0 m span x 5.2 m tall) with thick grounded piers & sculpted soffit.
    def body(p):
        q = p + 0.28 * drift(p * 0.26, 201)
        pierL = scapsule(q, (-3.1, 0.0, -0.7), (-2.35, 0.05, 3.45), 1.45, 1.15)
        pierR = scapsule(q, (3.15, 0.05, -0.7), (2.3, -0.05, 3.5), 1.52, 1.12)
        spanL = scapsule(q, (-2.4, 0.0, 3.25), (0.0, 0.0, 4.35), 1.12, 0.92)
        spanR = scapsule(q, (0.0, 0.0, 4.35), (2.35, 0.0, 3.3), 0.92, 1.10)
        d = less(less(pierL, pierR, 0.4), less(spanL, spanR, 0.45), 0.45)
        # Carve clean open arch tunnel underneath.
        hole = np.hypot((q[:, 0]) / 2.05, (q[:, 2] - 1.25) / 1.85) - 1.0
        hole = np.maximum(hole * 1.8, np.abs(q[:, 1]) - 3.5)
        d = more(d, -hole, 0.22)
        strata = 0.16 * np.sin(q[:, 2] * 3.2 + 0.35 * q[:, 0] + 0.7 * fbm(p * 0.35, 3, 202))
        d += strata + 0.18 * facets(p * np.array([1.0, 1.0, 2.2]), 1.1, 203, ease=0.16) + 0.07 * fbm(p * 1.4, 3, 204)
        return np.maximum(d, -0.68 - p[:, 2])

    m = carved(body, (-4.8, -2.2, -0.72), (4.8, 2.2, 5.65), size=0.052)
    m = _displace_rock(m, "desert-bedded", 1.35, 0.016, 205)
    return dict(high=m, colour=lambda r: _sandstone_colour(r, 206, 1.45), grade=dict(mean=0.215, chroma=0.92, contrast=1.06), credit=MADE, wear=0.35)


def sea_stack():
    # Coastal wave-undercut rock tower (~3.8 m wide x 8.4 m tall) with dark intertidal waist and shattered crown.
    def body(p):
        q = p + 0.24 * drift(p * 0.32, 211)
        z = np.clip(p[:, 2] / 8.2, 0, 1)
        # Wave-notched waist around z = 1.1 m, flaring base, narrowing serrated summit.
        waist = 1.0 - 0.28 * np.exp(-((p[:, 2] - 1.15) / 0.85) ** 2)
        rad_x = (1.85 * (1.0 - 0.52 * z ** 1.3) + 0.22 * np.sin(p[:, 2] * 1.3)) * waist
        rad_y = (1.55 * (1.0 - 0.48 * z ** 1.25) + 0.18 * np.cos(p[:, 2] * 1.5)) * waist
        cyl = (np.hypot(q[:, 0] / np.maximum(rad_x, 0.3), q[:, 1] / np.maximum(rad_y, 0.3)) - 1.0) * 1.25
        cap = q[:, 2] - (8.15 + 0.35 * np.sin(q[:, 0] * 1.5))
        d = more(cyl, cap, 0.35)
        # Vertical sea-cleft & layered fractures.
        cleft = np.abs(q[:, 0] - 0.25 + 0.2 * fbm(p * 0.45, 2, 212))
        d = more(d, np.minimum(0.08 - cleft, d + 0.32), 0.08)
        d += 0.22 * facets(p, 0.95, 213, ease=0.14) + 0.10 * np.sin(q[:, 2] * 2.8) + 0.06 * fbm(p * 1.6, 3, 214)
        return np.maximum(d, -0.78 - p[:, 2])

    m = carved(body, (-2.6, -2.4, -0.82), (2.6, 2.4, 8.85), size=0.048)
    m = _displace_rock(m, "coast-searock", 1.2, 0.015, 215)

    def colour(r):
        on = r["on"]
        tg = r["tag"][on]
        p, n = tg[:, :3], unit(tg[:, 3:6])
        hollow = 1 - np.clip(r["ao"][on], 0, 1)
        c = boxed(tile("coast-searock"), p, n, 1.25)
        c = c / np.maximum(luma(c).mean(), 0.01) * 0.175
        # Dark wet tide-line zone below 1.6 m, pale salt-spray & lichen above 5 m.
        wet = 1 - step(0.4, 2.0, p[:, 2] + 0.35 * fbm(p * 1.1, 3, 216))
        c = c * (1 - 0.58 * wet[:, None] * np.array([0.85, 0.80, 0.92]))
        pale = step(4.2, 7.2, p[:, 2]) * step(0.1, 0.6, n[:, 2] + 0.3 * fbm(p * 1.5, 3, 217))
        c = c * (1 - 0.35 * pale[:, None]) + np.array([0.26, 0.265, 0.21]) * 0.35 * pale[:, None]
        dark = np.clip(0.55 * step(0.1, 0.75, hollow), 0, 0.72)[:, None]
        c = c * (1 - dark * 0.62)
        out = np.zeros_like(r["place"])
        out[on] = c
        return out

    return dict(high=m, colour=colour, grade=dict(mean=0.165, chroma=0.84, contrast=1.08), credit=MADE, wear=0.35)


def cave_mouth():
    # Rock shelter / cave entrance (~6.8 m wide x 4.8 m tall x 5.2 m deep) with overhanging brow & dark interior vault.
    def body(p):
        q = p + 0.25 * drift(p * 0.28, 221)
        outer = sbox(q, (0.0, -0.5, 2.0), (3.45, 2.55, 2.65), 0.55)
        brow = sbox(q, (0.0, 0.95, 3.65), (3.1, 1.35, 1.05), 0.42)
        d = less(outer, brow, 0.35)
        # Deep vaulted cave cavity opening toward +Y.
        vault = np.hypot(q[:, 0] / 1.85, (q[:, 2] - 1.15) / 1.65) - 1.0
        cav_y = -1.65 - q[:, 1]
        cav = np.maximum(vault * 1.6, cav_y)
        d = more(d, -cav, 0.28)
        d += 0.22 * facets(p, 1.15, 222, ease=0.15) + 0.14 * np.sin(q[:, 2] * 2.4) + 0.06 * fbm(p * 1.5, 3, 223)
        return np.maximum(d, -0.68 - p[:, 2])

    m = carved(body, (-4.1, -3.5, -0.72), (4.1, 2.8, 5.15), size=0.052)
    m = _displace_rock(m, "granite", 1.3, 0.016, 224)

    def colour(r):
        c = _granite_colour(r, 225, 1.3, 0.65)
        on = r["on"]
        p = r["tag"][on][:, :3]
        # Deep interior shadowing inside the vault so the cave reads pitch-dark even under bright noon sky.
        inside = step(0.4, -1.2, p[:, 1]) * (1 - step(2.2, 3.4, p[:, 2])) * (1 - step(1.6, 2.4, np.abs(p[:, 0])))
        c[on] = c[on] * (1 - 0.72 * inside[:, None])
        return c

    return dict(high=m, colour=colour, grade=dict(mean=0.175, chroma=0.85, contrast=1.1), credit=MADE, wear=0.65)


def rock_pinnacle():
    # Alpine frost-shattered granite needle/spire (~3.2 m wide x 7.2 m tall) with sharp arêtes & stepped shoulders.
    def body(p):
        q = p + 0.2 * drift(p * 0.38, 231)
        z = np.clip(p[:, 2] / 7.2, 0, 1)
        taper = np.maximum(0.14, 1.0 - 0.86 * z ** 0.95)
        # Triangular-rhomboid ridge cross-section.
        ang = np.arctan2(q[:, 1], q[:, 0])
        ridge = 1.0 + 0.24 * np.cos(3 * ang + 0.5) + 0.12 * np.cos(5 * ang - 0.8)
        r = np.hypot(q[:, 0], q[:, 1]) / np.maximum(1.55 * taper * ridge, 0.16)
        spire = (r - 1.0) * (1.2 * taper + 0.25)
        shoulder = sbox(q, (-0.85, 0.35, 1.35), (0.95, 0.88, 2.05), 0.25)
        d = less(spire, shoulder, 0.24)
        d = more(d, q[:, 2] - 7.15, 0.18)
        d += 0.24 * facets(p, 0.85, 232, ease=0.12) + 0.11 * facets(p, 0.36, 233, ease=0.14) + 0.05 * fbm(p * 1.8, 3, 234)
        return np.maximum(d, -0.68 - p[:, 2])

    m = carved(body, (-2.3, -2.1, -0.72), (2.2, 2.1, 7.65), size=0.045)
    m = _displace_rock(m, "granite", 1.15, 0.015, 235)
    return dict(high=m, colour=lambda r: _granite_colour(r, 236, 1.15, 0.55), grade=dict(mean=0.195, chroma=0.84, contrast=1.08), credit=MADE, wear=0.45)


def river_boulder():
    # Water-smoothed dark river gneiss boulder (~2.6 m) with smooth rounded shoulders and shallow current flutes.
    def body(p):
        q = p + 0.14 * drift(p * 0.65, 241)
        d = (np.hypot(np.hypot(q[:, 0] / 1.32, q[:, 1] / 1.02), (q[:, 2] - 0.32) / 0.78) - 1.0) * 0.95
        # Smooth water-flattened top & fluted flow grooves along X.
        d = more(d, q[:, 2] - 0.92 + 0.08 * np.sin(q[:, 0] * 1.8), 0.28)
        flute = 0.032 * np.sin(q[:, 1] * 6.5 + 1.4 * fbm(p * 1.3, 3, 242)) * step(-0.1, 0.6, q[:, 2])
        d += flute + 0.045 * fbm(p * 1.9, 3, 243)
        return np.maximum(d, -0.32 - p[:, 2])

    m = carved(body, (-1.65, -1.35, -0.36), (1.65, 1.35, 1.25), size=0.022)
    m = _displace_rock(m, "gneiss", 0.9, 0.006, 244)

    def colour(r):
        on = r["on"]
        tg = r["tag"][on]
        p, n = tg[:, :3], unit(tg[:, 3:6])
        hollow = 1 - np.clip(r["ao"][on], 0, 1)
        c = boxed(tile("gneiss"), p, n, 0.95)
        c = c / np.maximum(luma(c).mean(), 0.01) * 0.135
        wet = 1 - step(0.05, 0.52, p[:, 2] + 0.12 * fbm(p * 2.2, 3, 245))
        c = c * (1 - 0.45 * wet[:, None])
        c = c * (1 - 0.5 * step(0.12, 0.75, hollow)[:, None])
        out = np.zeros_like(r["place"])
        out[on] = c
        return out

    return dict(high=m, colour=colour, grade=dict(mean=0.145, chroma=0.82, contrast=1.06), credit=MADE, wear=0.55)


def moraine_heap():
    # Glacial moraine pile (~4.2 m across): mounded bed of angular frost-riven boulders & tight scree.
    rng = np.random.default_rng(251)
    rocks = [
        ((-0.65, -0.25, 0.48), (0.88, 0.72, 0.65), 0.12),
        ((0.68, 0.18, 0.42), (0.95, 0.78, 0.62), 0.12),
        ((-0.05, 0.58, 0.62), (0.78, 0.68, 0.64), 0.11),
        ((0.15, -0.78, 0.34), (0.82, 0.62, 0.52), 0.10),
        ((-1.28, 0.36, 0.22), (0.68, 0.56, 0.44), 0.09),
        ((1.22, -0.45, 0.20), (0.66, 0.58, 0.42), 0.09),
        ((0.02, 0.02, 0.96), (0.62, 0.54, 0.50), 0.10),
    ]
    for _ in range(10):
        ang = rng.uniform(0, 6.28)
        rad = rng.uniform(0.95, 1.75)
        rocks.append(((rad * math.cos(ang), rad * math.sin(ang), rng.uniform(0.06, 0.22)), (rng.uniform(0.32, 0.52), rng.uniform(0.28, 0.46), rng.uniform(0.24, 0.38)), 0.07))

    def body(p):
        q = p + 0.12 * drift(p * 0.7, 252)
        # Low scree base mound holding the angular boulders together.
        d = (np.hypot(np.hypot(q[:, 0] / 2.05, q[:, 1] / 1.95), (q[:, 2] + 0.18) / 0.85) - 1.0) * 0.8
        for c, h, r in rocks:
            b = sbox(q, c, h, r)
            d = less(d, b, 0.04)
        d += 0.13 * facets(p, 0.55, 253, ease=0.11) + 0.06 * facets(p, 0.24, 254, ease=0.13) + 0.03 * fbm(p * 2.4, 3, 255)
        return np.maximum(d, -0.28 - p[:, 2])

    m = carved(body, (-2.35, -2.25, -0.32), (2.35, 2.25, 1.75), size=0.032)
    m = _displace_rock(m, "granite", 0.95, 0.011, 256)
    return dict(high=m, colour=lambda r: _granite_colour(r, 257, 0.95, 0.62), grade=dict(mean=0.18, chroma=0.84, contrast=1.08), credit=MADE, wear=0.5)


def mossy_boulder_group():
    # Nested woodland cluster of 4 sculptural granite boulders (~4.5 m across) with mossy clefts between them.
    boulders = [
        ((-0.78, -0.18, 0.62), (1.18, 0.98, 0.96)),
        ((0.88, 0.12, 0.48), (1.05, 0.92, 0.82)),
        ((0.05, -0.98, 0.34), (0.86, 0.72, 0.66)),
        ((-0.12, 0.96, 0.38), (0.84, 0.76, 0.68)),
    ]

    def body(p):
        q = p + 0.16 * drift(p * 0.55, 261)
        d = np.full(len(p), 9.0)
        for c, h in boulders:
            b = sbox(q, c, h, 0.34)
            d = less(d, b, 0.07)
        d += 0.15 * facets(p, 0.78, 262, ease=0.16) + 0.06 * facets(p, 0.32, 263, ease=0.18) + 0.035 * fbm(p * 2.0, 3, 264)
        return np.maximum(d, -0.35 - p[:, 2])

    m = carved(body, (-2.35, -2.05, -0.38), (2.35, 2.05, 1.95), size=0.034)
    m = _displace_rock(m, "granite", 1.0, 0.012, 265)
    return dict(high=m, colour=lambda r: _granite_colour(r, 266, 1.05, 0.68), grade=dict(mean=0.17, chroma=0.88, contrast=1.06), credit=MADE, wear=1.25)


# --- 3. Missing Dead Wood ---------------------------------------------------------------------------------------------

def _wood_colour(r, seed, bleached=0.0):
    on = r["on"]
    tg = r["tag"][on]
    p, n = tg[:, :3], unit(tg[:, 3:6])
    hollow = 1 - np.clip(r["ao"][on], 0, 1)
    bark = boxed(tile("bark"), p, n, 0.72)
    fine = boxed(luma(tile("micro")), p, n, 0.25)
    bark = bark * (0.65 + 0.35 * fine / np.maximum(fine.mean(), 0.01))[:, None]
    if bleached > 0:
        # Sun-bleached silver-grey driftwood grain.
        l = luma(bark)[:, None]
        silver = l * np.array([1.22, 1.18, 1.12]) + 0.055
        bark = bark * (1 - bleached) + silver * bleached
    else:
        bark = bark * np.array([0.64, 0.56, 0.46])
        # Exposed warm heartwood patches where bark sloughed off.
        bare = step(0.18, 0.45, fbm(p * 2.2, 3, seed + 1)) * 0.55
        heart = np.array([0.22, 0.145, 0.085]) * (0.75 + 0.5 * fbm(p * 7.5, 3, seed + 2))[:, None]
        bark = bark * (1 - bare[:, None]) + heart * bare[:, None]
    # Damp earth/algae darkening near ground and deep inside hollows.
    foot = np.exp(-np.maximum(p[:, 2], 0) / 0.35)
    dark = np.clip(0.65 * step(0.08, 0.72, hollow) + 0.35 * foot, 0, 0.85)[:, None]
    bark = bark * (1 - dark * np.array([0.65, 0.62, 0.68]))
    out = np.zeros_like(r["place"])
    out[on] = bark
    return out


def root_plate():
    # Upturned windthrow root plate (~3.2 m wide x 2.9 m tall): tilted earthen disc, broken trunk stub, and radial gnarled roots.
    rng = np.random.default_rng(271)
    # Tilted vertical earth/root fan centered at (0, 0, 1.35) facing +Y, plus broken trunk lying back toward -Y.
    roots = []
    for k in range(13):
        ang = (k / 13.0) * 6.283 + rng.uniform(-0.18, 0.18)
        ln = rng.uniform(1.15, 1.85)
        r0 = rng.uniform(0.12, 0.21)
        mid = (math.cos(ang) * ln * 0.55, rng.uniform(0.12, 0.38), 1.25 + math.sin(ang) * ln * 0.52)
        tip = (math.cos(ang) * ln, rng.uniform(0.28, 0.72), 1.25 + math.sin(ang) * ln * 0.92)
        roots.append(((0.0, 0.05, 1.25), mid, r0, r0 * 0.55))
        roots.append((mid, tip, r0 * 0.55, r0 * 0.18))

    def body(p):
        q = p + 0.09 * drift(p * 1.1, 272)
        # Earth clod & matted root disc standing upright.
        disc = (np.hypot(np.hypot(q[:, 0] / 1.48, (q[:, 2] - 1.22) / 1.32), (q[:, 1] + 0.12) / 0.52) - 1.0) * 0.55
        # Snapped trunk stub extending behind (-Y) and angled slightly up.
        trunk = scapsule(q, (0.0, -0.1, 1.15), (0.18, -1.75, 0.78), 0.38, 0.31)
        d = less(disc, trunk, 0.22)
        for a, b, ra, rb in roots:
            d = less(d, scapsule(q, a, b, ra, rb), 0.08)
        d += 0.07 * fbm(p * 2.4, 3, 273) + 0.025 * fbm(p * 7.0, 3, 274)
        return np.maximum(d, -0.35 - p[:, 2])

    m = carved(body, (-2.1, -2.25, -0.38), (2.1, 1.25, 3.15), size=0.032)
    m = _displace_rock(m, "bark", 0.75, 0.014, 275)

    def colour(r):
        c = _wood_colour(r, 276, bleached=0.0)
        on = r["on"]
        tg = r["tag"][on]
        p, n = tg[:, :3], unit(tg[:, 3:6])
        # Rich dark forest earth clinging to the front face (+Y) of the upturned root disc.
        earth = step(0.05, 0.55, n[:, 1]) * (1 - step(0.95, 1.45, np.hypot(p[:, 0], p[:, 2] - 1.22)))
        soil = np.array([0.072, 0.052, 0.036]) * (0.75 + 0.5 * fbm(p * 6.0, 3, 277))[:, None]
        c[on] = c[on] * (1 - 0.65 * earth[:, None]) + soil * 0.65 * earth[:, None]
        return c

    return dict(high=m, colour=colour, grade=dict(mean=0.105, chroma=0.92, contrast=1.12), credit=MADE, stuff="wood", wear=0.9)


def hollow_log():
    # Fallen decaying hollow trunk (~4.2 m long) with open dark rotted heartwood tunnel & split side opening.
    def body(p):
        q = p + 0.07 * drift(p * 0.9, 281)
        # Gently curved fallen trunk lying along X.
        cy = 0.16 * np.sin(q[:, 0] * 0.85)
        cz = 0.34 + 0.05 * np.cos(q[:, 0] * 0.7)
        t = np.clip((q[:, 0] + 2.1) / 4.2, 0, 1)
        outer_r = 0.44 - 0.09 * t + 0.04 * np.sin(np.arctan2(q[:, 2] - cz, q[:, 1] - cy) * 5 + q[:, 0] * 1.4)
        rad = np.hypot(q[:, 1] - cy, q[:, 2] - cz)
        outer = np.maximum(rad - outer_r, np.abs(q[:, 0]) - 2.1)
        # Hollow core bored right through both ends, plus a weathered side split opening on top/+Y.
        inner_r = 0.27 - 0.05 * t + 0.03 * fbm(p * 3.2, 3, 282)
        cavity = rad - inner_r
        split = np.maximum(np.abs(q[:, 0] - 0.25) - 0.72, np.maximum(np.abs(q[:, 1] - cy - 0.18) - 0.22, 0.36 - q[:, 2]))
        d = more(outer, -np.minimum(cavity, split), 0.035)
        # Two snapped stubby limbs.
        s1 = scapsule(q, (-0.85, cy.mean(), 0.42), (-1.15, 0.55, 0.82), 0.13, 0.08)
        s2 = scapsule(q, (0.92, cy.mean(), 0.36), (1.18, -0.48, 0.72), 0.11, 0.06)
        d = less(d, less(s1, s2, 0.06), 0.06)
        d += 0.025 * fbm(p * 4.2, 3, 283)
        return np.maximum(d, -0.18 - p[:, 2])

    m = carved(body, (-2.35, -0.85, -0.22), (2.35, 0.92, 1.15), size=0.022)
    m = _displace_rock(m, "bark", 0.65, 0.011, 284)

    def colour(r):
        c = _wood_colour(r, 285, bleached=0.0)
        on = r["on"]
        tg = r["tag"][on]
        p = tg[:, :3]
        cy = 0.16 * np.sin(p[:, 0] * 0.85)
        cz = 0.34 + 0.05 * np.cos(p[:, 0] * 0.7)
        rad = np.hypot(p[:, 1] - cy, p[:, 2] - cz)
        # Dark damp rotted interior of the hollow log.
        inner = 1 - step(0.24, 0.34, rad)
        c[on] = c[on] * (1 - 0.68 * inner[:, None])
        return c

    return dict(high=m, colour=colour, grade=dict(mean=0.105, chroma=0.92, contrast=1.14), credit=MADE, stuff="wood", wear=0.95)


def driftwood():
    # Sun-bleached silver-grey weathered coastal/river driftwood trunk (~3.8 m) with water-worn twisted roots & smooth knots.
    def body(p):
        q = p + 0.06 * drift(p * 0.95, 291)
        pts = np.array([(-1.85, 0.18, 0.16), (-1.1, -0.04, 0.22), (-0.2, -0.12, 0.24), (0.75, 0.06, 0.21), (1.65, 0.22, 0.18)])
        rads = [0.22, 0.24, 0.21, 0.16, 0.11]
        d = np.full(len(p), 9.0)
        for i in range(len(pts) - 1):
            d = less(d, scapsule(q, pts[i], pts[i + 1], rads[i], rads[i + 1]), 0.09)
        # Twisted root arms at the thick end (-X) and worn fork at (+X).
        for a, b, ra, rb in (
            ((-1.45, 0.08, 0.20), (-1.92, -0.45, 0.32), 0.13, 0.05),
            ((-1.35, 0.06, 0.21), (-1.78, 0.62, 0.14), 0.12, 0.045),
            ((-1.55, 0.10, 0.18), (-2.05, 0.15, 0.06), 0.11, 0.04),
            ((0.95, 0.10, 0.20), (1.58, -0.35, 0.34), 0.10, 0.04),
        ):
            d = less(d, scapsule(q, a, b, ra, rb), 0.07)
        # Smooth water-scoured grain flutes along length.
        d += 0.014 * np.sin(np.arctan2(q[:, 2] - 0.2, q[:, 1]) * 7 + q[:, 0] * 1.1) + 0.016 * fbm(p * 3.8, 3, 292)
        return np.maximum(d, -0.14 - p[:, 2])

    m = carved(body, (-2.25, -0.78, -0.18), (1.95, 0.85, 0.68), size=0.020)
    m = _displace_rock(m, "bark", 0.72, 0.006, 293)
    return dict(high=m, colour=lambda r: _wood_colour(r, 294, bleached=0.82), grade=dict(mean=0.22, chroma=0.42, contrast=1.08), credit=MADE, stuff="wood", wear=0.18)


def exposed_roots():
    # Gnarled spreading surface tree roots (~3.4 m across) arching over banks and stones.
    rng = np.random.default_rng(301)
    arms = []
    for k in range(7):
        ang = (k / 7.0) * 6.283 + rng.uniform(-0.22, 0.22)
        l1, l2 = rng.uniform(0.65, 0.95), rng.uniform(1.35, 1.78)
        r0 = rng.uniform(0.14, 0.20)
        p0 = (0.0, 0.0, 0.34)
        p1 = (math.cos(ang) * l1, math.sin(ang) * l1, rng.uniform(0.24, 0.44))
        p2 = (math.cos(ang + rng.uniform(-0.28, 0.28)) * l2, math.sin(ang + rng.uniform(-0.28, 0.28)) * l2, -0.05)
        arms.append((p0, p1, r0, r0 * 0.65))
        arms.append((p1, p2, r0 * 0.65, r0 * 0.24))
        # Secondary fork off each main root.
        ang2 = ang + (0.48 if k % 2 else -0.48)
        p3 = (p1[0] + math.cos(ang2) * 0.68, p1[1] + math.sin(ang2) * 0.68, -0.04)
        arms.append((p1, p3, r0 * 0.48, r0 * 0.16))

    def body(p):
        q = p + 0.06 * drift(p * 1.25, 302)
        hub = scapsule(q, (0, 0, -0.2), (0.04, -0.02, 0.56), 0.34, 0.26)
        d = hub
        for a, b, ra, rb in arms:
            d = less(d, scapsule(q, a, b, ra, rb), 0.07)
        d += 0.02 * fbm(p * 4.5, 3, 303)
        return np.maximum(d, -0.24 - p[:, 2])

    m = carved(body, (-2.05, -2.05, -0.28), (2.05, 2.05, 0.85), size=0.024)
    m = _displace_rock(m, "bark", 0.68, 0.009, 304)
    return dict(high=m, colour=lambda r: _wood_colour(r, 305, bleached=0.0), grade=dict(mean=0.115, chroma=0.9, contrast=1.12), credit=MADE, stuff="wood", wear=0.85)


# --- Sheet table ------------------------------------------------------------------------------------------------------

SHEETS = {
    "cliffGranite": (1024, [
        ("graniteCliffWall", cliff_piece("granite", False, 101), (0, 0, 1, .5), (14000, 4500, 1200, 300), 0.06, {}),
        ("graniteCliffCorner", cliff_piece("granite", True, 102), (0, .5, 1, .5), (14000, 4500, 1200, 300), 0.06, {}),
    ]),
    "cliffLimestone": (1024, [
        ("limestoneCliffWall", cliff_piece("limestone", False, 111), (0, 0, 1, .5), (14000, 4500, 1200, 300), 0.06, {}),
        ("limestoneCliffCorner", cliff_piece("limestone", True, 112), (0, .5, 1, .5), (14000, 4500, 1200, 300), 0.06, {}),
    ]),
    "cliffSandstone": (1024, [
        ("sandstoneCliffWall", cliff_piece("sandstone", False, 121), (0, 0, 1, .5), (14000, 4500, 1200, 300), 0.06, {}),
        ("sandstoneCliffCorner", cliff_piece("sandstone", True, 122), (0, .5, 1, .5), (14000, 4500, 1200, 300), 0.06, {}),
    ]),
    "heroArch": (1024, [("rockArch", rock_arch, FULL, (14000, 4500, 1200, 300), 0.055, {})]),
    "heroStack": (1024, [("seaStack", sea_stack, FULL, (14000, 4500, 1200, 300), 0.055, {})]),
    "heroCave": (1024, [("caveMouth", cave_mouth, FULL, (14000, 4500, 1200, 300), 0.055, {})]),
    "heroPinnacle": (1024, [("rockPinnacle", rock_pinnacle, FULL, (13000, 4200, 1100, 280), 0.05, {})]),
    "heroBoulders": (1024, [
        ("riverBoulder", river_boulder, (0, 0, .5, .5), (8000, 2600, 750, 180), 0.025, {}),
        ("moraineHeap", moraine_heap, (.5, 0, .5, .5), (11000, 3600, 1000, 240), 0.035, {}),
        ("mossyBoulderGroup", mossy_boulder_group, (0, .5, 1, .5), (12000, 3800, 1050, 250), 0.035, {}),
    ]),
    "woodRootPlate": (1024, [("rootPlate", root_plate, FULL, (12000, 3800, 1000, 250), 0.035, {})]),
    "woodHollow": (1024, [("hollowLog", hollow_log, FULL, (12000, 3800, 1000, 250), 0.025, {})]),
    "woodDrift": (1024, [
        ("driftwood", driftwood, (0, 0, 1, .5), (10000, 3200, 900, 220), 0.025, {}),
        ("exposedRoots", exposed_roots, (0, .5, 1, .5), (11000, 3500, 950, 230), 0.025, {}),
    ]),
}

GRAIN = dict(
    graniteCliffWall=0.95, graniteCliffCorner=0.95,
    limestoneCliffWall=0.55, limestoneCliffCorner=0.55,
    sandstoneCliffWall=0.35, sandstoneCliffCorner=0.35,
    rockArch=0.4, seaStack=0.6, caveMouth=0.9, rockPinnacle=0.95,
    riverBoulder=0.45, moraineHeap=0.9, mossyBoulderGroup=0.95,
    rootPlate=0.45, hollowLog=0.45, driftwood=0.35, exposedRoots=0.45,
)

bake_module.avif = lambda src, name, quality, *how: avif(src, name, quality - 6, *how)
bake_module.make = lambda sheet, sheets, make=bake_module.make: [
    dict(r, **({"grain": GRAIN[r["name"]]} if r["name"] in GRAIN else {})) for r in make(sheet, sheets)
]

if __name__ == "__main__":
    run(SHEETS, "cliffs.json")
