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
  assert.ok(sph !== null && sph.depth > 0.01 && sph.rockIndex === 0);

  const ray = collider.raycast(0, 10, 0, 0, -1, 0, 20);
  assert.ok(ray !== null && Math.abs(ray.point[1] - surf!.y) < 1e-4 && ray.rockIndex === 0);
  assert.equal(collider.raycast(100, 10, 100, 0, -1, 0, 20), null);
});
