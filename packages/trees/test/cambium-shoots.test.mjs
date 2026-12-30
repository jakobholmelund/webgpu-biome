import assert from "node:assert/strict";
import test from "node:test";
import { ALL_SPECIES, buildTwigPrototypesLod, leafSet, speciesToCambiumDna } from "../src/index.ts";
import { planShoot } from "../src/cambium/shoot.ts";
import { scansSigOf } from "../src/cooked.ts";
import { scanLookOf } from "../src/scans.ts";

const forms = ["shrub-sprig", "conifer-comb"];
const delta = (a,b) => a.map((x,i) => x-b[i]);
const dot = (a,b) => a.reduce((s,x,i) => s+x*b[i],0);
const distance = (a,b) => Math.hypot(...delta(a,b));

function onStem(point, {a,b}) {
  const u = delta(b,a), w = delta(point,a);
  const t = Math.max(0, Math.min(1, dot(w,u) / dot(u,u)));
  return Math.hypot(...w.map((x,i) => x-u[i]*t)) < 1e-6;
}

test("terminal forks grow on the parent wood and keep their shoulders at middle distance", () => {
  for (const form of forms) for (const seed of [42,113,872,11239]) {
    const near = planShoot(form,seed,.25,0), mid = planShoot(form,seed,.25,1);
    assert.deepEqual(near,planShoot(form,seed,.25,0));
    assert.notDeepEqual(near.stems,planShoot(form,seed+1,.25,0).stems);
    for (const shoot of [near,mid]) {
      assert.deepEqual(shoot.stems[0].a,[0,0,0]);
      for (const [i,stem] of shoot.stems.entries()) {
        assert.ok(stem.r1 > 0 && stem.r0 > stem.r1);
        if (i) assert.ok(shoot.stems.slice(0,i).some(parent => onStem(stem.a,parent)));
      }
      for (const bud of shoot.buds) {
        assert.ok(shoot.stems.some(s=>onStem(bud.origin,s)));
        assert.ok(Math.abs(Math.hypot(...bud.axis)-1) < 1e-6);
      }
    }
    assert.equal(near.stems.length,14);
    assert.equal(mid.stems.length,6);
    for (const stem of mid.stems) assert.ok(near.stems.some(s => distance(stem.b,s.b)<1e-6));
    const lateral = near.stems.slice(4);
    assert.ok(lateral.filter(s => lateral.some(p => p!==s && onStem(s.a,p))).length >= 4);
  }
});

// Recover a scan's true base from the UV triangles, independently of the
// generator's choice of diagonal. This catches shifts caused by folding.
function baseOf(p, i, sprite, sheet) {
  const uv = j => [p.uv[2*j]*sheet.size[0],p.uv[2*j+1]*sheet.size[1]];
  const pt = [sprite.x+sprite.base[0],sprite.y+sprite.base[1]];
  const cross = (u,v) => u[0]*v[1]-u[1]*v[0];
  const [a,b,c] = p.index.subarray(i,i+3);
  const x = delta(uv(b),uv(a)), y = delta(uv(c),uv(a)), w = delta(pt,uv(a));
  const u = cross(w,y)/cross(x,y), v = cross(x,w)/cross(x,y);
  if (u < -1e-6 || v < -1e-6 || u+v > 1+1e-6) return null;
  return [0,1,2].map(k => (1-u-v)*p.position[3*a+k] + u*p.position[3*b+k] + v*p.position[3*c+k]);
}

test("every scanned petiole touches its support, including after area compensation", () => {
  for (const [index,sp] of ALL_SPECIES.entries()) {
    if (sp.architecture === "palm") continue;
    const dna = speciesToCambiumDna(sp), form = dna.twigForm;
    if (!forms.includes(form) && form !== "pine-tuft") continue;
    const scan = scanLookOf(sp), sheet = leafSet(scan.leaves);
    const seed = 713+31*index;
    const options = {seed,leafSet:sheet,leafDroop:dna.leafDroop,tipRadiusM:dna.tipRadiusMm/1000,leafScaleCm:scan.leafCm};
    const near = buildTwigPrototypesLod(form,0,3,options);
    for (const lod of [0,1,2]) {
      const tier = lod ? buildTwigPrototypesLod(form,lod,3,options,near) : near;
      for (const [v,p] of tier.entries()) {
        const name = sp.name+" / "+lod+" / "+v;
        const triangles = form === "pine-tuft" ? [170,22,8] : form==="shrub-sprig" ? [272,84,8] : [196,68,8];
        assert.equal(p.triangleCount,triangles[lod],name);
        assert.ok(p.uv.every(x => x>=0 && x<=1),name);
        assert.ok(p.position.every(Number.isFinite),name);
        assert.ok(p.index.every(i => i<p.vertexCount),name);
        // (The middle tier carries the near shoot's own sprigs, but for a pine's.)
        const plan = planShoot(form,seed+394*v,dna.leafDroop,lod===1 && form!=="pine-tuft" ? 0 : lod);
        if (form === "pine-tuft" && lod < 2) {
          for (const bud of plan.buds) assert.ok(plan.stems.some(stem=>onStem(bud.origin,stem)),name);
          for (const [k,stem] of plan.stems.entries()) {
            if (k) assert.ok(plan.stems.slice(0,k).some(parent=>onStem(stem.a,parent)),name);
          }
        }
        let tri = p.index.findIndex(j => p.aLeafMeta[4*j] === 1);
        for (const [j,bud] of plan.buds.entries()) {
          const sprite = sheet.sprites[(j+v*3)%sheet.sprites.length];
          const end = tri + (lod===0 && bud.folded ? 24 : 6);
          let pt;
          for (;tri<end;tri+=3) pt ??= baseOf(p,tri,sprite,sheet);
          assert.ok(pt && distance(pt,bud.origin)<1e-5,name+" detached at "+j);
        }
        assert.equal(tri,p.index.length);
      }
    }
  }
});

test("cooked prototype banks from before the branching change are stale", () => {
  assert.notEqual(scansSigOf(false,"real","cambium"),"real:none:twigs-3");
  assert.notEqual(scansSigOf(false,"real","classic","instanced"),"real:none:instanced-2");
  assert.ok(JSON.parse(scansSigOf({},"real","cambium")).twigRecipe >= 5);
  assert.ok(JSON.parse(scansSigOf({},"real","seasonal","instanced")).instanced >= 4);
  assert.equal(scansSigOf(false,"real","cambium","shared"),"real:none:shared:wood-5");
});

test("tuft compositing keeps the anchor and sheet gutters and rotates normal detail", async () => {
  const { clusterTufts } = await import("../src/cambium/tuftAtlas.ts");
  const size = 64;
  const set = { size: [size,size], meanLinear: [0.2,0.3,0.1],
    sprites: [{x:8,y:4,w:48,h:56,base:[24,54],tip:[24,2],size:1}] };
  function bake() {
    const a = new Uint8Array(size*size*4), n = a.slice();
    for (let y=5; y<59; y++) for (let x=30; x<34; x++) {
      const i = (y*size+x)*4;
      a.set([76,144,55,255],i);
      n.set([180,128,232,255],i);
    }
    clusterTufts(set,size,a,n);
    return {a,n};
  }
  const {a,n} = bake();
  assert.deepEqual(bake(),{a,n});
  assert.ok(a[(57*size+32)*4+3]>0);
  let lateral = 0;
  for (let y=0; y<size; y++) for (let x=0; x<size; x++) {
    const i = (y*size+x)*4;
    if (x<8 || x>=56 || y<4 || y>=60) assert.deepEqual([...a.slice(i,i+4), ...n.slice(i,i+4)],Array(8).fill(0));
    if (Math.abs(x-32)>4 && a[i+3] && n[i+1]!==128) lateral++;
  }
  assert.ok(lateral>10);
});
