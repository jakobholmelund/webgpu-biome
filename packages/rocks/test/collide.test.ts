import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ALL_ROCK_SPECIES,
  ROCK_SPECIES,
  createRockCollider,
  evalRockVertexWorld,
  extractRockTrianglesCpu,
  makeRockGeometry,
  packRocks,
  readRock,
} from "../src/index.ts";

test("extractRockTrianglesCpu matches placed rock world bounds and filters cobbles by default", () => {
  const cobbleSp = ALL_ROCK_SPECIES.find((s) => s.archetype === "cobble")!;
  const sp = [ROCK_SPECIES.graniteErratic, cobbleSp];
  const inst = packRocks(
    [
      { x: 5, y: 2, z: -3, species: 0, yaw: 0.4, seed: 7 },
      { x: 0, y: 0, z: 0, species: 1, yaw: 0, seed: 3 },
    ],
    sp,
  );
  const erraticOnly = extractRockTrianglesCpu({ instances: inst, species: sp });
  const withCobbles = extractRockTrianglesCpu({
    instances: inst,
    species: sp,
    includeArchetypes: ["cliff", "erratic", "talus", "cobble"],
  });
  assert.ok(erraticOnly.length > 0 && erraticOnly.length % 9 === 0);
  assert.ok(withCobbles.length > erraticOnly.length);

  // Check world vertex extent agrees with evalRockVertexWorld on the actual crest vertex.
  const r0 = readRock(inst, 0);
  const tmpl = makeRockGeometry("erratic", { variant: r0.seed % 3 });
  const p = tmpl.getAttribute("position");
  let topIdx = 0;
  for (let i = 1; i < p.count; i++) if (p.getY(i) > p.getY(topIdx)) topIdx = i;
  const apexWorld = evalRockVertexWorld([p.getX(topIdx), p.getY(topIdx), p.getZ(topIdx)], r0, sp[0].embed)!;
  tmpl.dispose();
  let maxY = -Infinity;
  for (let i = 1; i < erraticOnly.length; i += 3) maxY = Math.max(maxY, erraticOnly[i]);
  assert.ok(Math.abs(maxY - apexWorld[1]) < 1e-4, `triangle maxY ${maxY} vs apex ${apexWorld[1]}`);
});

test("createRockCollider answers heightAt, querySphere, and raycast on boulders and cliffs", () => {
  const sp = [ROCK_SPECIES.basaltColumnCrag, ROCK_SPECIES.graniteErratic];
  const inst = packRocks(
    [
      { x: 0, y: 0, z: 0, species: 1, scale: 1.5, yaw: 0, seed: 12 },
      { x: 20, y: 0, z: 0, species: 0, yaw: 0, seed: 4 },
    ],
    sp,
  );
  const collider = createRockCollider({ instances: inst, species: sp });
  assert.ok(collider.triangleCount > 100);

  const surf = collider.heightAt(0, 0);
  assert.ok(surf !== null && surf.y > 0.3 && surf.normal[1] > 0.2, `expected surface hit on boulder center, got ${JSON.stringify(surf)}`);
  assert.equal(collider.heightAt(100, 100), null);

  const sph = collider.querySphere(0, surf!.y - 0.05, 0, 0.2);
  assert.ok(sph !== null && sph.depth > 0.2 && sph.normal[1] > 0.2 && sph.rockIndex === 0);

  const ray = collider.raycast(0, 10, 0, 0, -1, 0, 20);
  assert.ok(ray !== null && Math.abs(ray.point[1] - surf!.y) < 1e-4 && ray.rockIndex === 0);
  assert.equal(collider.raycast(100, 10, 100, 0, -1, 0, 20), null);
});

test("rock collider guards invalid dimensions/radii/maxDist, orients behind-face normals outward, and traverses multi-cell rays via DDA", () => {
  const sp = [ROCK_SPECIES.graniteErratic];
  const badInst = packRocks([{ x: 0, y: 0, z: 0, species: 0, seed: 5 }], sp);
  // Force non-positive height and NaN radius -> should fall back cleanly to sp.height / sp.radius.
  badInst[4] = 0;
  badInst[5] = Number.NaN;
  const tris = extractRockTrianglesCpu({ instances: badInst, species: sp });
  assert.ok(tris.length > 0);
  for (let i = 0; i < tris.length; i++) {
    assert.ok(Number.isFinite(tris[i]), `triangle vertex ${i} must be finite after fallback`);
  }

  const collider = createRockCollider({ instances: badInst, species: sp, cellSize: 1 });
  assert.ok(collider.triangleCount > 0);
  assert.equal(collider.querySphere(0, 0, 0, 0), null);
  assert.equal(collider.querySphere(0, 0, 0, -1), null);
  assert.equal(collider.querySphere(0, 0, 0, Number.NaN), null);
  assert.equal(collider.raycast(0, 10, 0, 0, -1, 0, 0), null);
  assert.equal(collider.raycast(0, 10, 0, 0, -1, 0, -5), null);
  assert.equal(collider.raycast(0, 10, 0, 0, -1, 0, Number.NaN), null);

  // Behind-face penetration: query slightly below top crest must push outward (+Y) with depth = radius + dist.
  const surf = collider.heightAt(0, 0)!;
  assert.ok(surf !== null);
  const behindHit = collider.querySphere(0, surf.y - 0.08, 0, 0.3);
  assert.ok(behindHit !== null);
  assert.ok(behindHit.normal[1] > 0.2, `expected outward +Y normal when behind top face, got ${behindHit.normal}`);
  assert.ok(behindHit.depth > 0.3, `expected depth = radius + dist (> 0.3), got ${behindHit.depth}`);

  // Multi-cell diagonal finite ray via 2D DDA and infinite ray should agree.
  const ddaHit = collider.raycast(-8, surf.y * 0.5, -8, 1, 0, 1, 25);
  const infHit = collider.raycast(-8, surf.y * 0.5, -8, 1, 0, 1);
  assert.ok(ddaHit !== null && infHit !== null);
  assert.ok(Math.abs(ddaHit.distance - infHit.distance) < 1e-6);
});
