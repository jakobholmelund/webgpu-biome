import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ALL_SPECIES,
  evalSggxMicroflakeSheen,
  evalSggxNdf,
  evalSggxProjectedArea,
  speciesSggxParams,
} from "../src/index.ts";

test("speciesSggxParams maps horizontal pads oblate, weeping curtains prolate, and broadleaf underside flash higher than pines", () => {
  const padConifer = ALL_SPECIES.find((s) => (s.pads ?? 0) >= 0.5)!;
  const willow = ALL_SPECIES.find((s) => s.name === "Weeping willow")!;
  const pine = ALL_SPECIES.find((s) => s.leafKind === "pine" && (s.pads ?? 0) < 0.2)!;
  const oak = ALL_SPECIES.find((s) => s.name === "Oak")!;

  const pPad = speciesSggxParams(padConifer);
  const pWil = speciesSggxParams(willow);
  const pPine = speciesSggxParams(pine);
  const pOak = speciesSggxParams(oak);

  assert.ok(pPad.sigmaVert < 0.9, `pad conifer should be oblate (sigmaVert=${pPad.sigmaVert})`);
  assert.ok(pWil.sigmaVert > pPad.sigmaVert + 0.3, `weeping willow sigmaVert (${pWil.sigmaVert}) should exceed pad (${pPad.sigmaVert})`);
  assert.ok(pOak.undersideFlash > pPine.undersideFlash, `broadleaf oak undersideFlash (${pOak.undersideFlash}) > pine (${pPine.undersideFlash})`);
  assert.ok(pWil.undersideFlash >= pOak.undersideFlash * 0.9);
});

test("analytic SGGX projected area, NDF, and microflake sheen satisfy anisotropy and gust scaling", () => {
  for (const sigmaVert of [0.5, 1.0, 1.5]) {
    const sigTop = evalSggxProjectedArea(0, 1, 0, 0, 1, 0, sigmaVert);
    const sigSide = evalSggxProjectedArea(1, 0, 0, 0, 1, 0, sigmaVert);
    assert.ok(Number.isFinite(sigTop) && sigTop > 0);
    assert.ok(Number.isFinite(sigSide) && sigSide > 0);
    if (sigmaVert < 1) {
      assert.ok(sigTop < sigSide, `oblate SGGX aligned with normal has smaller sigma=${sigTop} than orthogonal=${sigSide}`);
    } else if (sigmaVert > 1) {
      assert.ok(sigTop > sigSide, `prolate SGGX aligned with normal has larger sigma=${sigTop} than orthogonal=${sigSide}`);
    }
    const ndf = evalSggxNdf(0, 1, 0, 0, 1, 0, sigmaVert);
    assert.ok(Number.isFinite(ndf) && ndf > 0);
  }

  const oakParams = speciesSggxParams(ALL_SPECIES.find((s) => s.name === "Oak")!);
  const calm = evalSggxMicroflakeSheen(0, 1, 0, 0, 1, 0, 0, 1, 0, oakParams, 0);
  const gusty = evalSggxMicroflakeSheen(0, 1, 0, 1, 0.15, 0, 0, 1, 0, oakParams, 1);
  assert.ok(calm.specular > 0);
  assert.ok(gusty.underside > calm.underside * 2, `gusty underside ${gusty.underside} should exceed calm ${calm.underside}`);
});
