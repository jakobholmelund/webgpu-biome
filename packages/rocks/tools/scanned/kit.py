# What the scanned-rock bake is made of: reading a scan, unwrapping, making levels, baking and packing. Runs inside
# Blender 4.3 (`bake.py` beside this file says how). Everything is in metres; Blender's z is up until it is written out.

import json, math, os, struct, subprocess, zlib
import bpy, bmesh
import numpy as np
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "../../../.."))
SCANS = os.path.join(ROOT, "packages/biome/lab/assets/photogrammetry")
OUT = os.path.abspath(os.path.join(HERE, "../../src/scanned/assets"))
WORK = os.environ.get("WORK", os.path.join(HERE, ".work"))
os.makedirs(OUT, exist_ok=True)
os.makedirs(WORK, exist_ok=True)
EPS = 1e-9

unit = lambda v: v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), EPS)
step = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
luma = lambda c: c @ np.array([0.2126, 0.7152, 0.0722])
to_linear = lambda c: np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
to_srgb = lambda c: np.where(c <= 0.0031308, c * 12.92, 1.055 * np.maximum(c, 0) ** (1 / 2.4) - 0.055)


# --- meshes ---------------------------------------------------------------------------------------------------------

class Tri:
    """Triangles: `p` (n,3), `t` (m,3); per corner `uv` (m,3,2) or None; per vertex `tag` (n,k), any numbers wanted on the map."""
    def __init__(self, p, t, uv=None, tag=None):
        self.p, self.t, self.uv, self.tag = np.asarray(p, np.float64), np.asarray(t, np.int64), uv, tag

    def keep(self, faces):
        t = self.t[faces]
        used, inv = np.unique(t, return_inverse=True)
        return Tri(self.p[used], inv.reshape(-1, 3), None if self.uv is None else self.uv[faces], None if self.tag is None else self.tag[used])

    def normals(self):
        a, b, c = (self.p[self.t[:, k]] for k in range(3))
        f, n = np.cross(b - a, c - a), np.zeros_like(self.p)
        for k in range(3):
            for i in range(3): n[:, i] += np.bincount(self.t[:, k], f[:, i], len(self.p))
        return unit(n)

    def largest(self, share=0.02):
        """Without the crumbs: only the pieces with at least `share` of the triangles."""
        root = np.arange(len(self.p))
        e = np.concatenate([self.t[:, [0, 1]], self.t[:, [1, 2]]])
        while True:
            low = np.minimum(root[e[:, 0]], root[e[:, 1]])
            new = root.copy()
            np.minimum.at(new, e[:, 0], low); np.minimum.at(new, e[:, 1], low)
            new = new[new]
            if (new == root).all(): break
            root = new
        r = root[self.t[:, 0]]
        n = np.bincount(r, minlength=len(self.p))
        return self.keep(n[r] >= share * len(self.t))


def read_cmesh(name):
    """A whole scan out of a `.cmesh` (packages/clusters/src/format.ts): the clusters of level 0."""
    raw = open(os.path.join(SCANS, name + ".cmesh"), "rb").read()
    b, h = np.frombuffer(raw, np.uint8), struct.unpack_from("<8I4f4I", raw)
    clusters, verts, bytes_ = h[5], h[6], h[7]
    low, extent, at = np.array(h[8:11]), h[11], h[12:16]
    c = b[at[1]:at[1] + clusters * 80].copy()
    cu, cf = c.view("<u4").reshape(-1, 20), c.view("<f4").reshape(-1, 20)
    v = b[at[2]:at[2] + verts * 16].copy().view("<u4").reshape(-1, 4)
    index = b[at[3]:at[3] + bytes_]
    a, d = v[:, 0].astype(np.int64), v[:, 1].astype(np.int64)
    q = np.stack([a & 0x1FFFFF, (a >> 21) | ((d & 0x3FF) << 11), (d >> 10) & 0x1FFFFF], 1)
    uv = v[:, 3].copy().view("<f2").reshape(-1, 2).astype(np.float64)
    tris = []
    for k in np.nonzero(cf[:, 12] == 0)[0]:
        vo, to, n = int(cu[k, 14]), int(cu[k, 15]), (int(cu[k, 17]) >> 8) & 255
        tris.append(index[to:to + n * 3].astype(np.int64) + vo)
    t = np.concatenate(tris).reshape(-1, 3)
    # (Clusters repeat the vertices along their borders: one again where place is the same.)
    key = q[:, 0] | (q[:, 1] << 21) | (q[:, 2] << 42)
    _, first, inv = np.unique(key, return_index=True, return_inverse=True)
    p = low + q[first] * (extent / 2097151)
    w = inv[t]
    ok = (w[:, 0] != w[:, 1]) & (w[:, 1] != w[:, 2]) & (w[:, 0] != w[:, 2])
    corner = uv[t[ok]]
    corner[..., 1] = 1 - corner[..., 1]
    m = Tri(np.stack([p[:, 0], -p[:, 2], p[:, 1]], 1), w[ok], corner)
    return m.keep(np.ones(len(m.t), bool))


def to_blender(m, name, uv="map"):
    me = bpy.data.meshes.new(name)
    n = len(m.t)
    me.vertices.add(len(m.p)); me.vertices.foreach_set("co", m.p.astype(np.float32).ravel())
    me.loops.add(n * 3); me.loops.foreach_set("vertex_index", m.t.astype(np.int32).ravel())
    me.polygons.add(n); me.polygons.foreach_set("loop_start", np.arange(0, n * 3, 3, dtype=np.int32)); me.polygons.foreach_set("loop_total", np.full(n, 3, np.int32))
    if m.uv is not None: me.uv_layers.new(name=uv).data.foreach_set("uv", m.uv.astype(np.float32).ravel())
    if m.tag is not None:
        for k in range(0, m.tag.shape[1], 3):
            a = me.attributes.new(f"tag{k // 3}", "FLOAT_VECTOR", "POINT"); a.data.foreach_set("vector", m.tag[:, k:k + 3].astype(np.float32).ravel())
    me.update()
    me.polygons.foreach_set("use_smooth", np.ones(n, bool))
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    return o


def from_blender(o):
    me = o.data
    me.calc_loop_triangles()
    n = len(me.loop_triangles)
    p, t, l = np.zeros(len(me.vertices) * 3, np.float32), np.zeros(n * 3, np.int32), np.zeros(n * 3, np.int32)
    me.vertices.foreach_get("co", p); me.loop_triangles.foreach_get("vertices", t); me.loop_triangles.foreach_get("loops", l)
    uv = None
    if me.uv_layers:
        w = np.zeros(len(me.loops) * 2, np.float32); me.uv_layers.active.data.foreach_get("uv", w)
        uv = w.reshape(-1, 2)[l].reshape(-1, 3, 2).astype(np.float64)
    return Tri(p.reshape(-1, 3), t.reshape(-1, 3), uv)


def only(o):
    bpy.ops.object.select_all(action="DESELECT")
    o.select_set(True)
    bpy.context.view_layer.objects.active = o


def modify(o, kind, **how):
    only(o)
    m = o.modifiers.new("m", kind)
    for k, v in how.items(): setattr(m, k, v)
    bpy.ops.object.modifier_apply(modifier=m.name)


def fewer(m, triangles):
    """The same surface with about so many triangles; its map comes along."""
    o = to_blender(m, "fewer")
    if len(m.t) > triangles: modify(o, "DECIMATE", ratio=triangles / len(m.t), use_collapse_triangulate=True)
    out = from_blender(o)
    bpy.data.objects.remove(o)
    # (A thin splinter's tip can be thrown past where it was: never outside what it came from.)
    out.p = np.clip(out.p, m.p.min(0), m.p.max(0))
    return out


def remesh(m, size):
    o = to_blender(Tri(m.p, m.t), "remesh")
    modify(o, "REMESH", mode="VOXEL", voxel_size=size, adaptivity=0)
    out = from_blender(o)
    bpy.data.objects.remove(o)
    return Tri(out.p, out.t)


def join(parts):
    n, p, t, uv, tag = 0, [], [], [], []
    for m in parts:
        p.append(m.p); t.append(m.t + n); n += len(m.p)
        if m.uv is not None: uv.append(m.uv)
        if m.tag is not None: tag.append(m.tag)
    return Tri(np.concatenate(p), np.concatenate(t), np.concatenate(uv) if len(uv) == len(parts) else None, np.concatenate(tag) if len(tag) == len(parts) else None)


# --- noise and tiles ------------------------------------------------------------------------------------------------

def noise(p, seed=0):
    """Smooth noise in -1..1 by place."""
    i = np.floor(p).astype(np.int64)
    f = p - i
    u = f * f * f * (f * (f * 6 - 15) + 10)
    def corner(dx, dy, dz):
        h = ((i[:, 0] + dx) * 374761393 + (i[:, 1] + dy) * 668265263 + (i[:, 2] + dz) * 2147483647 + seed * 1274126177) & 0xFFFFFFFF
        h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF
        h = h ^ (h >> 16)
        a, z = (h & 0xFFFF) / 65536 * 2 * math.pi, ((h >> 16) & 0xFFFF) / 65536 * 2 - 1
        r = np.sqrt(1 - z * z)
        return r * np.cos(a) * (f[:, 0] - dx) + r * np.sin(a) * (f[:, 1] - dy) + z * (f[:, 2] - dz)
    mix = lambda a, b, k: a + (b - a) * k
    x = [mix(corner(0, y, z), corner(1, y, z), u[:, 0]) for z in (0, 1) for y in (0, 1)]
    return 1.6 * mix(mix(x[0], x[1], u[:, 1]), mix(x[2], x[3], u[:, 1]), u[:, 2])


def fbm(p, octaves=4, seed=0, gain=0.5):
    out, a, s = 0, 1.0, 0.0
    for k in range(octaves):
        out = out + a * noise(p * 2.03 ** k + 17.3 * k, seed + k); s += a; a *= gain
    return out / s


def picture(path):
    """A picture as linear colour, its first row at the bottom."""
    i = bpy.data.images.load(path)
    i.colorspace_settings.name = "Non-Color"
    w, h = i.size
    a = np.zeros(w * h * 4, np.float32); i.pixels.foreach_get(a)
    bpy.data.images.remove(i)
    return to_linear(a.reshape(h, w, 4)[..., :3].astype(np.float64))


def blur(a, r):
    """A wrapped, round blur of about `r` dots."""
    h, w = a.shape[:2]
    fy, fx = np.fft.fftfreq(h)[:, None], np.fft.fftfreq(w)[None]
    g = np.exp(-2 * (math.pi * r) ** 2 * (fx * fx + fy * fy))
    one = lambda c: np.fft.ifft2(np.fft.fft2(c) * g).real
    return one(a) if a.ndim == 2 else np.stack([one(a[..., k]) for k in range(a.shape[2])], -1)


def wrap(a, band=0.12):
    """Make a picture meet itself at its edges (they nearly do): each edge fades into its other side."""
    for axis in (0, 1):
        n = a.shape[axis]
        b = int(n * band)
        a = np.moveaxis(a, axis, 0).copy()
        k = step(0, 1, np.arange(b) / b).reshape(-1, *[1] * (a.ndim - 1))
        head = a[:b] * k + a[n - b:] * (1 - k)
        a = np.concatenate([head, a[b:n - b]])
        a = np.moveaxis(a, 0, axis)
    return a


def look(tile, u, v):
    """The tile at (u, v), eased between its dots."""
    h, w = tile.shape[:2]
    x, y = (u % 1) * w - 0.5, (v % 1) * h - 0.5
    x0, y0 = np.floor(x).astype(int), np.floor(y).astype(int)
    fx, fy = x - x0, y - y0
    if tile.ndim == 3: fx, fy = fx[:, None], fy[:, None]
    g = lambda i, j: tile[(y0 + j) % h, (x0 + i) % w]
    return (g(0, 0) * (1 - fx) + g(1, 0) * fx) * (1 - fy) + (g(0, 1) * (1 - fx) + g(1, 1) * fx) * fy


def boxed(tile, p, n, metres, sharp=6, turn=0.0):
    """The tile laid on from three sides, one of its widths being `metres`."""
    c, s = math.cos(turn), math.sin(turn)
    q = np.stack([p[:, 0] * c - p[:, 1] * s, p[:, 0] * s + p[:, 1] * c, p[:, 2]], 1) / metres
    m = np.stack([n[:, 0] * c - n[:, 1] * s, n[:, 0] * s + n[:, 1] * c, n[:, 2]], 1)
    w = np.abs(m) ** sharp
    w /= w.sum(1, keepdims=True)
    if tile.ndim == 3: a, b, d = (w[:, k:k + 1] for k in range(3))
    else: a, b, d = w.T
    return look(tile, q[:, 1] + 0.37, q[:, 2]) * a + look(tile, q[:, 0], q[:, 2] + 0.61) * b + look(tile, q[:, 0] + 0.19, q[:, 1]) * d


# --- the map --------------------------------------------------------------------------------------------------------

def unwrap(m, split=None, shrink_below=None, ease=14, crumbs=0.012, margin=0.006):
    """
    Lay the surface out flat in a few large pieces: faces that, smoothed, look the same way of six. `split`: (axis, how
    many) cuts a long thing in lengths. Pieces wholly below `shrink_below` (m) are under the ground and get less room.
    """
    p, t = m.p, m.t
    a, b, c = (p[t[:, k]] for k in range(3))
    f = np.cross(b - a, c - a)
    area = np.linalg.norm(f, axis=1) / 2 + EPS
    e = np.sort(np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]), 1)
    who = np.tile(np.arange(len(t)), 3)
    key = e[:, 0] * len(p) + e[:, 1]
    order = np.argsort(key, kind="stable")
    same = np.nonzero(key[order][1:] == key[order][:-1])[0]
    pairs = np.stack([who[order[same]], who[order[same + 1]]], 1)
    length = np.linalg.norm(p[e[order[same], 0]] - p[e[order[same], 1]], axis=1)
    n = f.copy()
    for _ in range(ease):
        s = n.copy()
        for i in range(3):
            s[:, i] += np.bincount(pairs[:, 0], n[pairs[:, 1], i], len(t)) + np.bincount(pairs[:, 1], n[pairs[:, 0], i], len(t))
        n = unit(s) * area[:, None]
    n = unit(n)
    label = np.argmax(np.concatenate([n, -n], 1), 1)
    if split is not None:
        x = (a + b + c)[:, split[0]] / 3
        label = label + 6 * np.clip(((x - x.min()) / (np.ptp(x) + EPS) * split[1]).astype(int), 0, split[1] - 1)
    # Pieces: joined faces of one label. A small piece joins the neighbour it shares the longest border with.
    for _ in range(12):
        root = np.arange(len(t))
        q = pairs[label[pairs[:, 0]] == label[pairs[:, 1]]]
        while True:
            low = np.minimum(root[q[:, 0]], root[q[:, 1]])
            new = root.copy()
            np.minimum.at(new, q[:, 0], low); np.minimum.at(new, q[:, 1], low)
            new = new[new]
            if (new == root).all(): break
            root = new
        size = np.bincount(root, area, len(t))
        small = size[root] < crumbs * area.sum()
        if not small.any(): break
        x = root[pairs[:, 0]] != root[pairs[:, 1]]
        q, w = np.concatenate([pairs[x], pairs[x][:, ::-1]]), np.tile(length[x], 2)
        q, w = q[small[q[:, 0]]], w[small[q[:, 0]]]
        if not len(q): break
        k = root[q[:, 0]] * 1000 + label[q[:, 1]]
        ks, inv = np.unique(k, return_inverse=True)
        total = np.bincount(inv, w)
        # (The biggest shared border wins; only pieces smaller than what they join change hands.)
        best = {}
        for j in np.argsort(total): best[ks[j] // 1000] = ks[j] % 1000
        for r, lab in best.items(): label[root == r] = lab
    o = to_blender(Tri(p, t), "unwrap")
    only(o)
    bpy.ops.object.mode_set(mode="EDIT")
    bm = bmesh.from_edit_mesh(o.data)
    bm.faces.ensure_lookup_table()
    for ed in bm.edges:
        lf = ed.link_faces
        ed.seam = len(lf) != 2 or label[lf[0].index] != label[lf[1].index]
    bmesh.update_edit_mesh(o.data)
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.unwrap(method="ANGLE_BASED", margin=0.001)
    bpy.ops.uv.minimize_stretch(iterations=30)
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.average_islands_scale()
    bpy.ops.object.mode_set(mode="OBJECT")
    out = from_blender(o)
    if shrink_below is not None:
        top = np.full(len(t), -1e9)
        np.maximum.at(top, root, p[t][..., 2].max(1))
        low = top[root] < shrink_below
        mid = np.stack([np.bincount(root, out.uv[..., k].mean(1), len(t)) / np.maximum(1, np.bincount(root, minlength=len(t))) for k in (0, 1)], 1)
        for k in range(3): out.uv[low, k] = mid[root[low]] + (out.uv[low, k] - mid[root[low]]) * 0.45
    o.data.uv_layers.active.data.foreach_set("uv", out.uv.astype(np.float32).ravel())
    only(o)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT"); bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(rotate=True, rotate_method="ANY", scale=True, margin_method="FRACTION", margin=margin, shape_method="CONCAVE")
    bpy.ops.object.mode_set(mode="OBJECT")
    out = from_blender(o)
    bpy.data.objects.remove(o)
    d1, d2 = out.uv[:, 1] - out.uv[:, 0], out.uv[:, 2] - out.uv[:, 0]
    used = np.abs(d1[:, 0] * d2[:, 1] - d1[:, 1] * d2[:, 0]).sum() / 2
    print(f"  map: {len(np.unique(root))} pieces, {used:.0%} of the sheet used, {math.sqrt(area.sum() / max(used, .01)) * 1000:.0f} mm across it", flush=True)
    return out


# --- baking ---------------------------------------------------------------------------------------------------------

def setup():
    p = bpy.context.preferences.addons["cycles"].preferences
    p.compute_device_type = "METAL"; p.get_devices()
    for d in p.devices: d.use = d.type == "METAL"
    s = bpy.context.scene
    for o in list(bpy.data.objects): bpy.data.objects.remove(o)
    s.render.engine = "CYCLES"; s.cycles.device = "GPU"; s.cycles.use_denoising = False
    s.world = s.world or bpy.data.worlds.new("w")
    s.render.bake.margin = 0


def bake(high, low, w, h, reach, far=0.5, scan=None, ao_samples=96):
    """
    What `high` looks like from `low`, on the map of `low`: normal (y up), ambient light, `tag`, place, the scan's own
    colour, and which dots are covered at all. `reach` (m): how far apart the two may be, or a pair: how far `high` may lie
    outside `low`, and how far inside it (`low` may be without the holes, and other stones may stand close by).
    """
    over, ray = (reach[0], reach[0] + reach[1]) if isinstance(reach, tuple) else (reach, reach * 2.2)
    s = bpy.context.scene
    a, b = to_blender(high, "high", "scan"), to_blender(low, "low")
    m = bpy.data.materials.new("high"); m.use_nodes = True
    nt = m.node_tree; nt.nodes.clear()
    out, emit, skin = nt.nodes.new("ShaderNodeOutputMaterial"), nt.nodes.new("ShaderNodeEmission"), nt.nodes.new("ShaderNodeBsdfDiffuse")
    a.data.materials.append(m)
    load = lambda path, data: (lambda i: (setattr(i.colorspace_settings, "name", "Non-Color" if data else "sRGB"), i)[1])(bpy.data.images.load(path))
    if scan and scan.get("normal"):
        im, nm = nt.nodes.new("ShaderNodeTexImage"), nt.nodes.new("ShaderNodeNormalMap")
        im.image = load(scan["normal"], True); nm.uv_map = "scan"; nm.inputs["Strength"].default_value = scan.get("strength", 1)
        nt.links.new(im.outputs[0], nm.inputs["Color"]); nt.links.new(nm.outputs[0], skin.inputs["Normal"])
    if scan:
        im = nt.nodes.new("ShaderNodeTexImage"); im.image = load(scan["colour"], False)
        colour = im.outputs[0]
    n = bpy.data.materials.new("low"); n.use_nodes = True
    target = n.node_tree.nodes.new("ShaderNodeTexImage"); n.node_tree.nodes.active = target
    b.data.materials.append(n)
    bpy.ops.object.select_all(action="DESELECT")
    a.select_set(True); b.select_set(True); bpy.context.view_layer.objects.active = b
    def run(kind, samples, source=None, **how):
        img = bpy.data.images.new("bake", w, h, alpha=True, float_buffer=True); img.colorspace_settings.name = "Non-Color"
        img.generated_color = (0, 0, 0, 0)
        target.image = img
        for l in list(nt.links):
            if l.to_node == out: nt.links.remove(l)
        if source is not None: nt.links.new(source, emit.inputs[0]); nt.links.new(emit.outputs[0], out.inputs[0])
        else: nt.links.new(skin.outputs[0], out.inputs[0])
        s.cycles.samples = samples
        bpy.ops.object.bake(type=kind, use_selected_to_active=True, cage_extrusion=over, max_ray_distance=ray, use_clear=True, margin=0, **how)
        px = np.zeros(w * h * 4, np.float32); img.pixels.foreach_get(px)
        bpy.data.images.remove(img)
        return px.reshape(h, w, 4).astype(np.float64)
    r = {}
    normal = run("NORMAL", 12, normal_space="OBJECT", normal_r="POS_X", normal_g="POS_Z", normal_b="NEG_Y")
    r["normal"] = unit(normal[..., :3] * 2 - 1)
    s.world.light_settings.distance = far
    r["ao"] = run("AO", ao_samples)[..., 0]
    geo = nt.nodes.new("ShaderNodeNewGeometry")
    r["place"] = run("EMIT", 4, geo.outputs["Position"])[..., :3]
    if high.tag is not None:
        got = []
        for k in range(high.tag.shape[1] // 3):
            at = nt.nodes.new("ShaderNodeAttribute"); at.attribute_name = f"tag{k}"
            got.append(run("EMIT", 1, at.outputs["Vector"])[..., :3])
        r["tag"] = np.concatenate(got, -1)
    if scan: r["colour"] = run("EMIT", 12, colour)[..., :3]
    # (A dot is covered where the ray found the scan: Blender leaves the others as they were.)
    r["on"] = (np.abs(normal[..., :3]).sum(-1) > 0.01) & (np.linalg.norm(normal[..., :3] * 2 - 1, axis=-1) > 0.4)
    bpy.data.objects.remove(a); bpy.data.objects.remove(b)
    return r


def spread(a, on):
    """Fill the dots between the pieces from the covered ones round them, so that no smaller picture shows a seam."""
    def fill(c, w):
        h, k = w.shape
        if min(h, k) == 1: return c / np.maximum(w, EPS)[..., None]
        s = lambda x: x[0::2, 0::2] + x[1::2, 0::2] + x[0::2, 1::2] + x[1::2, 1::2]
        up = fill(s(c), np.minimum(s(w), 1e6)) if h % 2 == 0 and k % 2 == 0 else np.zeros((h // 2, k // 2, c.shape[-1]))
        big = np.repeat(np.repeat(up, 2, 0), 2, 1)
        if h > 8: big = (big + np.roll(big, 1, 0) + np.roll(big, 1, 1) + np.roll(big, (1, 1), (0, 1))) / 4
        got = w > 0
        return np.where(got[..., None], c / np.maximum(w, EPS)[..., None], big)
    flat = a.ndim == 2
    c = a[..., None] if flat else a
    w = on.astype(np.float64)
    out = fill(c * w[..., None], w)
    return out[..., 0] if flat else out


def even(colour, normal, ao, on, sideways=1.0, hollows=0.6):
    """
    Take the light of the day it was scanned on out of the colour: how bright a dot is on the whole goes with the way it
    faces (that is the sun and sky, and is taken out) and with how deep it lies (that is partly true dirt: some is left).
    """
    c = np.log(np.maximum(luma(colour[on]), 0.004))
    n, a = normal[on], ao[on]
    x = np.stack([np.ones(len(c)), n[:, 0], n[:, 1], n[:, 2], np.log(np.maximum(a, 0.08))], 1)
    k = np.linalg.lstsq(x, c, rcond=None)[0]
    print("  light in the colour (x, up, z, hollow):", np.round(k[1:], 2), flush=True)
    off = x[:, 1:4] @ k[1:4] * sideways + x[:, 4] * max(0, k[4]) * hollows
    out = colour.copy()
    out[on] = colour[on] * np.exp(-(off - off.mean()))[:, None]
    return out


def green(colour):
    """0..1: how much a dot is moss, by its hue."""
    r, g, b = colour[..., 0], colour[..., 1], colour[..., 2]
    l = np.maximum(luma(colour), 0.002)
    return step(0.02, 0.2, (g - r * 0.98) / l + 0.10) * step(0.25, 0.6, (g - b) / l)


def grade(colour, on, mean=None, chroma=1.0, hue=None, toward=0.0, contrast=1.0):
    """Bring a colour to a mean brightness, and by `toward` to a common hue (linear rgb)."""
    c = colour.copy()
    l = luma(c)[..., None]
    c = l + (c - l) * chroma
    if hue is not None:
        h = np.array(hue) / luma(np.array(hue))
        c = c * (1 - toward) + l * h * toward
    if contrast != 1:
        g = math.exp(np.log(np.maximum(luma(c[on]), 0.004)).mean())
        l = np.maximum(luma(c), 0.004)[..., None]
        c = c * (l / g) ** (contrast - 1)
    if mean: c = c * (mean / luma(c[on]).mean())
    return np.clip(c, 0, 1)


# --- writing --------------------------------------------------------------------------------------------------------

def png(path, a):
    a = np.clip(np.round(a * 255), 0, 255).astype(np.uint8)[::-1]
    if a.ndim == 2: a = np.repeat(a[..., None], 3, 2)
    h, w = a.shape[:2]
    rows = np.concatenate([np.zeros((h, 1), np.uint8), a.reshape(h, -1)], 1).tobytes()
    part = lambda k, d: struct.pack(">I", len(d)) + k + d + struct.pack(">I", zlib.crc32(k + d))
    open(path, "wb").write(b"\x89PNG\r\n\x1a\n" + part(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + part(b"IDAT", zlib.compress(rows, 4)) + part(b"IEND", b""))


def avif(src, name, quality, *how):
    out = os.path.join(OUT, name + ".avif")
    subprocess.run(["avifenc", "-q", str(quality), "-s", "4", "-j", "6", "--ignore-icc", *how, src, out], check=True, stdout=subprocess.DEVNULL)
    return os.path.getsize(out)


def ordered(m):
    """Triangles in runs of neighbours and vertices in the order they are met: kinder to the card, and it packs smaller."""
    at = {}
    for i, (a, b, c) in enumerate(m.t.tolist()):
        for v in (a, b, c): at.setdefault(v, []).append(i)
    done, out = np.zeros(len(m.t), bool), []
    for seed in np.argsort(m.p[m.t[:, 0], 2]):
        stack = [int(seed)]
        while stack:
            f = stack.pop()
            if done[f]: continue
            done[f] = True; out.append(f)
            near = [g for v in m.t[f].tolist() for g in at[v] if not done[g]]
            near.sort(key=lambda g: len(set(m.t[g].tolist()) & set(m.t[f].tolist())))
            stack.extend(near)
    return np.array(out)


def pack_mesh(levels, ao, rect):
    """
    The levels as one small file: for each, corners (place and ambient light in 16 bits, map in 16, normal in 8) and
    corners' numbers, every column on its own and as differences, all of it deflated. scanned/mesh.ts reads it.
    """
    size = max(np.abs(m.p).max() for m in levels) * 1.0001
    body, rows = b"", []
    for m in levels:
        n = m.normals()
        f = ordered(m)
        t, uv = m.t[f], m.uv[f]
        q = np.round(uv * 65535).astype(np.int64).reshape(-1, 2)
        v = t.reshape(-1)
        key = v * (1 << 34) + q[:, 0] * (1 << 17) + q[:, 1]
        _, first, inv = np.unique(key, return_index=True, return_inverse=True)
        rank = np.empty(len(first), np.int64); rank[np.argsort(first)] = np.arange(len(first))
        index, src = rank[inv], np.sort(first)
        p, nn = m.p[v[src]], n[v[src]]
        cu, cv = uv.reshape(-1, 2)[src].T
        h, w = ao.shape
        light = ao[np.clip((cv * h).astype(int), 0, h - 1), np.clip((cu * w).astype(int), 0, w - 1)]
        # (y up, and the map's first row at the top, as the card has it.)
        U, V = rect[0] + cu * rect[2], rect[1] + (1 - cv) * rect[3]
        i16 = lambda x: np.round(np.clip(x, -1, 1) * 32767).astype(np.int64) & 0xFFFF
        u16 = lambda x: np.round(np.clip(x, 0, 1) * 65535).astype(np.int64)
        i8 = lambda x: np.round(np.clip(x, -1, 1) * 127).astype(np.int64) & 0xFF
        cols16 = [i16(p[:, 0] / size), i16(p[:, 2] / size), i16(-p[:, 1] / size), i16(light), u16(U), u16(V), index]
        for c in cols16:
            d = np.diff(c, prepend=0) & 0xFFFF
            d = ((d << 1) ^ np.where(d & 0x8000, 0xFFFF, 0)) & 0xFFFF
            body += (d & 0xFF).astype(np.uint8).tobytes() + (d >> 8).astype(np.uint8).tobytes()
        for c in (i8(nn[:, 0]), i8(nn[:, 2]), i8(-nn[:, 1])): body += (np.diff(c, prepend=0) & 0xFF).astype(np.uint8).tobytes()
        rows.append([len(src), len(index)])
    z = zlib.compressobj(9, zlib.DEFLATED, -15)
    return z.compress(body) + z.flush(), size, rows


def apart(high, low, n=16000):
    """How far the levels lie from the scan (m): 95 of 100 places are nearer than this."""
    rng = np.random.default_rng(1)
    t = high.t[rng.choice(len(high.t), min(n, len(high.t)), replace=False)]
    p = high.p[t].mean(1)
    tree = BVHTree.FromPolygons(low.p.tolist(), low.t.tolist(), all_triangles=True)
    return float(np.percentile([tree.find_nearest(v)[3] for v in p.tolist()], 95))


def top_grid(m, cells=24):
    """The top of the thing by place, seen from above: `cells` squared over its bounding square, metres above its seat."""
    r = np.abs(m.p[:, :2]).max() * 1.0001
    n = 6 * cells
    tree = BVHTree.FromPolygons(m.p.tolist(), m.t.tolist(), all_triangles=True)
    g = np.zeros((cells, cells))
    for j in range(cells):
        for i in range(cells):
            best = 0.0
            for dy in (0.25, 0.75):
                for dx in (0.25, 0.75):
                    hit = tree.ray_cast((-r + (i + dx) / cells * 2 * r, -(-r + (j + dy) / cells * 2 * r), 1e2), (0, 0, -1))[0]
                    if hit: best = max(best, hit[2])
            g[j, i] = best
    return r, g
