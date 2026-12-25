# The pictures laid over every scanned rock and log: moss, lichen, leaf litter, and the fine grain of stone.
#   Blender -b -noaudio -P packages/rocks/tools/scanned/cover.py
# Each is four numbers a dot, kept as two pictures (three numbers and one), 1024 dots a side:
#   moss    its colour as two numbers along its two main directions (COVER.moss in cover.ts turns them back), its relief (x, y)
#   lichen  colour, and where the stone is covered
#   litter  colour, height
#   grain   how much lighter or darker than the mean, height, relief (x, y)

import sys, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kit import *

RAW = os.path.join(HERE, "raw")
load = lambda n: wrap(picture(f"{RAW}/rocks-{n}.jpg"))
def fit(a, n=1024):
    """Back to 1024 dots after the edges were joined, still meeting itself."""
    h, w = a.shape[:2]
    v, u = np.meshgrid((np.arange(n) + 0.5) / n, (np.arange(n) + 0.5) / n, indexing="ij")
    return look(a, u.ravel(), v.ravel()).reshape(n, n, *a.shape[2:])
def flat(c, r, share=1.0):
    """Without the broad light and dark that would show as a grid when the tile is laid side by side."""
    l = np.log(np.maximum(luma(c), 0.004)); b = blur(l, r)
    return c * np.exp(-(b - b.mean()) * share)[..., None]
def height(c, bands):
    l = np.log(np.maximum(luma(c), 0.004))
    h = sum(k * (lambda x: x / x.std())(blur(l, a) - blur(l, b)) for a, b, k in bands)
    return np.clip(h / (h.std() * 2.6), -1, 1)
def slopes(h, strong):
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * strong; dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * strong
    l = np.sqrt(dx * dx + dy * dy + 1)
    return -dx / l, -dy / l

def write(name, rgb, a):
    png(f"{WORK}/cover.{name}.png", np.clip(rgb, 0, 1)); png(f"{WORK}/cover.{name}.a.png", np.clip(a, 0, 1))
    s = [avif(f"{WORK}/cover.{name}.png", f"cover.{name}", 60, "-y", "444", "--cicp", "1/13/1"), avif(f"{WORK}/cover.{name}.a.png", f"cover.{name}.a", 55, "-y", "400")]
    print(name, [x // 1024 for x in s], "KB", flush=True)

book = {}
c = fit(flat(load("moss"), 110, 0.7))
s = to_srgb(c).reshape(-1, 3)
mean = s.mean(0); u, w, vt = np.linalg.svd(s[::7] - mean, full_matrices=False)
k = (s - mean) @ vt[:2].T
lo, hi = np.percentile(k, 0.1, 0), np.percentile(k, 99.9, 0)
k = np.clip((k - lo) / (hi - lo), 0, 1).reshape(1024, 1024, 2)
book["moss"] = dict(base=(mean + lo @ vt[:2]).round(5).tolist(), first=(vt[0] * (hi - lo)[0]).round(5).tolist(), second=(vt[1] * (hi - lo)[1]).round(5).tolist())
if book["moss"]["first"][1] < 0:  # (Lighter is more.)
    book["moss"]["base"] = (np.array(book["moss"]["base"]) + book["moss"]["first"]).round(5).tolist(); book["moss"]["first"] = [-x for x in book["moss"]["first"]]; k[..., 0] = 1 - k[..., 0]
h = height(c, [(1.2, 9, 0.8), (6, 60, 1.0)])
nx, ny = slopes(blur(h, 0.8), 9)
write("moss", np.stack([k[..., 0], k[..., 1], nx * 0.5 + 0.5], -1), ny * 0.5 + 0.5)

c = fit(load("lichen"))
s = to_srgb(c)
mx, mn = s.max(-1), s.min(-1)
lum = blur(luma(s), 1.5); warm = blur((s[..., 0] + s[..., 1]) / 2 - s[..., 2], 2.0)
on = np.clip(step(0.40, 0.53, blur(lum, 2.5)) + step(0.16, 0.26, warm) * step(0.22, 0.32, lum), 0, 1)
on = np.clip(blur(on, 1.2) * 1.3 - 0.12, 0, 1)
print("lichen covers", on.mean().round(2))
under = spread(c, on > 0.55)
write("lichen", to_srgb(c * on[..., None] + under * (1 - on[..., None])), on)

c = fit(flat(load("litter"), 150, 0.6))
write("litter", to_srgb(c), height(c, [(1.5, 20, 1.0), (10, 70, 0.6)]) * 0.5 + 0.5)

for name in ("micro",):
    c = fit(flat(load(name), 40))
    l = luma(c); r = l / l.mean()
    h = height(c, [(0.8, 5, 0.9), (3, 30, 1.0)])
    nx, ny = slopes(blur(h, 0.6), 7)
    write("grain", np.stack([np.clip(r / 2.5, 0, 1) ** 0.5, h * 0.5 + 0.5, nx * 0.5 + 0.5], -1), ny * 0.5 + 0.5)
json.dump(book, open(os.path.join(HERE, "cover.json"), "w"), indent=1)
