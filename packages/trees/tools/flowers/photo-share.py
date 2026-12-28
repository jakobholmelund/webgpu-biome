#!/usr/bin/env python3
"""The share of a photographed southern magnolia's crown that is flower: what share.mjs is held against.

    python3 tools/flowers/photo-share.py "Magnolia_grandiflora_001.jpg" [--marked out.png]

The photograph is H. Zell's (CC BY-SA 3.0, https://commons.wikimedia.org/wiki/File:Magnolia_grandiflora_001.jpg) and is
not in the repository: fetch it 960 pixels wide, as the outline below was drawn on it at that size. Needs ImageMagick
(`magick`). `--marked` writes the photograph with the outline and what was counted.

Flowers are white patches inside the outline, 60 pixels or more: as large, for the crown, as 20 pixels of a flower in
our own pictures. Patches that are something else were told by eye and are listed in NOT_FLOWERS.
"""

import argparse
import subprocess
from collections import deque

WIDTH, HEIGHT = 960, 1440
LEAST = 60

# The crown, drawn by hand; the roses in front of it are left out.
CROWN = [
    (490, 190), (600, 180), (720, 170), (745, 265), (735, 350), (790, 470), (840, 520), (835, 600), (850, 665),
    (820, 740), (865, 880), (850, 950), (840, 1040), (720, 1075), (650, 1050), (640, 1030), (600, 1005), (560, 1000),
    (500, 1030), (465, 1080), (400, 1100), (215, 1110), (200, 1070), (55, 1010), (130, 900), (140, 800), (110, 710),
    (170, 640), (165, 560), (190, 500), (245, 400), (350, 365), (410, 320), (490, 280),
]
# Roses, the pergola, a plant label, glare: the middles of their patches.
NOT_FLOWERS = {
    (769, 1049), (805, 807), (835, 812), (301, 1092), (707, 278), (608, 805), (807, 979), (374, 1040), (83, 991),
    (165, 981),
}


def inside(x, y):
    within = False
    for (x0, y0), (x1, y1) in zip(CROWN, CROWN[1:] + CROWN[:1]):
        if (y0 > y) != (y1 > y) and x < (x1 - x0) * (y - y0) / (y1 - y0) + x0:
            within = not within
    return within


def patches(points):
    """The points in groups, each within two pixels of another of its group."""
    left = set(points)
    found = []
    while left:
        start = left.pop()
        queue, group = deque([start]), [start]
        while queue:
            x, y = queue.popleft()
            for dx in range(-2, 3):
                for dy in range(-2, 3):
                    n = (x + dx, y + dy)
                    if n in left:
                        left.remove(n)
                        queue.append(n)
                        group.append(n)
        found.append(group)
    return found


def middle(group):
    return sum(x for x, _ in group) // len(group), sum(y for _, y in group) // len(group)


def main():
    ask = argparse.ArgumentParser()
    ask.add_argument("photo")
    ask.add_argument("--marked")
    args = ask.parse_args()

    size = subprocess.check_output(["magick", "identify", "-format", "%w %h", args.photo], text=True)
    if size.split() != [str(WIDTH), str(HEIGHT)]:
        raise SystemExit(f"the outline is for {WIDTH} x {HEIGHT} pixels, this is {size}")
    raw = subprocess.check_output(["magick", args.photo, "-colorspace", "sRGB", "-depth", "8", "rgb:-"])

    crown = [(x, y) for y in range(HEIGHT) for x in range(WIDTH) if inside(x, y)]

    def white(x, y):
        o = (y * WIDTH + x) * 3
        rgb = raw[o : o + 3]
        return min(rgb) > 190 and max(rgb) - min(rgb) < 28

    flowers = [g for g in patches(p for p in crown if white(*p)) if len(g) >= LEAST and middle(g) not in NOT_FLOWERS]
    pixels = sum(map(len, flowers))
    print(f"{len(flowers)} flowers, {pixels} of the crown's {len(crown)} pixels: {100 * pixels / len(crown):.2f} %")

    if args.marked:
        draw = ["-fill", "none", "-stroke", "red", "-draw", "polygon " + " ".join(f"{x},{y}" for x, y in CROWN), "-stroke", "magenta"]
        for g in flowers:
            xs, ys = [x for x, _ in g], [y for _, y in g]
            draw += ["-draw", f"rectangle {min(xs) - 4},{min(ys) - 4} {max(xs) + 4},{max(ys) + 4}"]
        subprocess.run(["magick", args.photo, *draw, args.marked], check=True)


if __name__ == "__main__":
    main()
