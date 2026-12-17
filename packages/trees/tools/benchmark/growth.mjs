// Record one continuously growing specimen. A new run at year N can differ
// from the first N steps of a longer simulation, especially for a scaffold.
import { readFileSync,writeFileSync,mkdirSync,copyFileSync } from "node:fs";
import { join } from "node:path";
import { readManifest, setsFor } from "../../lab/referenceRow.ts";
import { ALL_SPECIES } from "../../src/index.ts";
import { structure } from "./structure.mjs";
import assert from "node:assert/strict";

const refs=new URL("../../lab/references/",import.meta.url);
const manifest=readManifest(readFileSync(new URL("manifest.json",refs),"utf8"));

export function trace(sp,dna,row,out) {
  const series=[], drawings=[];
  let prior=new Set();
  function record(f) {
    const live=new Set(), edges=[];
    let height=0, x0=Infinity, x1=-Infinity, dbh2=0, losses=0;
    // Points are stored in millimetres. Each segment keeps the simulation
    // node index, parent, birth flush, location and radius.
    for(let i=0;i<f.alive.length;i++) {
      if(f.alive[i]!==1) continue;
      live.add(i);
      height=Math.max(height,f.y[i]);
      x0=Math.min(x0,f.x[i]); x1=Math.max(x1,f.x[i]);
      const p=f.parent[i];
      if(p<0 || f.alive[p]!==1) continue;
      if(f.y[p]<1.3 && f.y[i]>=1.3) {
        const t=(1.3-f.y[p])/(f.y[i]-f.y[p]);
        dbh2+=(f.radius[p]+t*(f.radius[i]-f.radius[p]))**2;
      }
      edges.push(i,p,f.birthYear[i],...[f.x[p],f.y[p],f.z[p],f.x[i],f.y[i],f.z[i],f.radius[i]].map(x=>Math.round(x*1000)));
    }
    for(const i of prior) if(!live.has(i)) losses++;
    series.push({year:f.year,height,span:x1-x0,section:dbh2>0 ? 2*Math.sqrt(dbh2) : null,
      nodes:live.size,added:live.size-prior.size+losses,lost:losses});
    prior=live;
    drawings.push(edges);
  }
  const stats=structure(sp,dna,row.seed,record);
  assert.deepEqual(stats,row.structure,"History produced a different specimen");
  assert.ok(series.length>0);
  const base="tree-"+row.variant;
  writeFileSync(join(out,"growth",base+".js"),"showGrowth("+row.variant+","+JSON.stringify(drawings)+")");
  return {base,series};
}

export function growth(plan,out) {
  mkdirSync(join(out,"growth"),{recursive:true});
  for(const r of plan) {
    const sp=ALL_SPECIES.find(s=>s.name===r.name);
    r.latin=sp.latin;
    r.lineups=[];
    for(const mode of ["ages","ages-bare"]) {
      const file=setsFor(manifest,r.name,mode)[0]?.pictures.get("ages")?.file;
      if(!file) continue;
      copyFileSync(new URL(file,refs),join(out,"growth",file));
      r.lineups.push({file,mode,source:"AI",ageYears:null});
    }
    for(const row of r.cases) row.growth=trace(sp,r.dna,row,out);
  }
}
