import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { references, withGallery } from "../calibration/render.mjs";
import { seedSets } from "../calibration/search.mjs";
import { structure } from "./structure.mjs";
import { variantFor } from "../calibration/metrics.mjs";

export const digest = bytes => createHash("sha256").update(bytes).digest("hex");

// Runs in the gallery. RGB values for the measurements bypass WebP compression.
// The colour key is rendered against the same scene and camera as the photograph.
async function readFrame(url, preview) {
  async function read(src) {
    const img = new Image();
    img.src = src;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img,0,0);
    return {canvas,ctx};
  }
  const {canvas,ctx} = await read(url);
  const {width,height} = canvas;
  const rgba = ctx.getImageData(0,0,width,height).data;
  const blob = await new Response(new Blob([rgba]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
  const raw = await new Promise((ok,fail) => {
    const f = new FileReader();
    f.onload = () => ok(f.result.split(",")[1]);
    f.onerror = fail;
    f.readAsDataURL(blob);
  });
  const display = preview ? (await read(preview)).canvas : canvas;
  return {width,height,raw,photo:display.toDataURL("image/webp",.95).split(",")[1]};
}

async function specimen(readFrame, name, dna, seed, shots, reference) {
  const api = window.__gallery;
  const sp = api.species.find(s => s.name === name);
  const prior = sp.dna;
  const frames = {};
  try {
    if (reference) {
      for (const [key,file] of Object.entries(reference)) {
        if (file) frames[key] = await readFrame("/lab/references/"+file);
      }
      return frames;
    }
    sp.dna = dna;
    api.forget();
    // Force the close wood tier for inspection. Never use a cropped
    // underneath view or the small 60 m image to estimate tree height.
    for (const [parts,keys] of [
      ["all",{tee25:"side",boughSide:"cross",fairway60:"far",up:"up"}],
      ["wood",{tee25:"wood",boughUnder:"below"}],
      ["foliage",{tee25:"leaves"}],
    ]) {
      const views = Object.keys(keys);
      const {cells} = await api.render({species:[name],seed,views,shots,parts,
        growthModel:"cambium",look:"real",refs:true,wind:0,hour:8,sunLeft:true,
        bare:parts==="wood",isolate:true});
      if (views.length !== cells.length) throw Error("Incomplete render");
      for (const c of cells) {
        if (!c.isolated) throw Error("Missing isolated pass");
        frames[keys[c.view]] = {...await readFrame(c.isolated,c.dataURL),
          seed:c.variantSeed,shot:c.shot,tiers:c.tiers};
      }
    }
    return frames;
  } finally {
    sp.dna = prior;
    api.forget();
  }
}

export function studyPlan(species, seed, count, codes) {
  return species.map(sp => {
    const {tee25,up,wood,below} = references(sp.name);
    const set = seedSets(sp,seed,[4,8,count]);
    const h = sp.height;
    const distance = 5*h;
    const fov = 360/Math.PI*Math.atan(Math.max(.71, .42*sp.crownRadius*2/h)/5);
    const target = [0,h*.5,0];
    const shots = {
      tee25:{eye:[0,target[1],distance],target,fov},
      boughSide:{eye:[distance,target[1],0],target,fov},
      boughUnder:{eye:[0,.04*h,.44*h],target,fov:91},
    };
    const slug = sp.name.toLowerCase().replace(/[^a-z0-9]+/g,"-");
    return {name:sp.name,slug,masterSeed:seed,dna:codes[sp.name]??sp.dna,height:h,shots,
      files:{side:tee25,up,wood,below},reserved:[...set.train,...set.selection],
      reservedVariants:[...set.train,...set.selection].map(s=>variantFor(sp,s).seed),
      cases:set.test.map(seed=>({seed,variant:variantFor(sp,seed).seed,structure:structure(sp,codes[sp.name]??sp.dna,seed)}))};
  });
}

export async function capture(plan,out) {
  const dir=join(out,"images"), cache=join(out,"frames");
  mkdirSync(dir,{recursive:true});
  mkdirSync(cache,{recursive:true});
  await withGallery(async ({nav,evalInPage,check})=>{
    for (const r of plan) {
      await nav();
      const run=async (id, row) => {
        const args=[r.name,r.dna,row?.seed,r.shots,row ? null : r.files];
        const frames=await evalInPage("("+specimen+")("+readFrame+",..."+JSON.stringify(args)+")");
        await check();
        const saved={};
        for (const [key,{photo,raw,...meta}] of Object.entries(frames)) {
          if (row) assert.equal(meta.seed,row.variant,"Gallery variant differs from measured variant");
          const base=r.slug+"-"+id+"-"+key;
          const bytes=Buffer.from(raw,"base64");
          const rgba=gunzipSync(bytes);
          assert.equal(rgba.length,meta.width*meta.height*4);
          saved[key]={...meta,base,hash:digest(rgba)};
          writeFileSync(join(cache,base+".gz"),bytes);
          writeFileSync(join(dir,base+".webp"),Buffer.from(photo,"base64"));
        }
        if(row) {
          for (const key of ["wood","leaves"]) assert.deepEqual(saved.side.shot,saved[key].shot);
          assert.equal(Object.keys(saved).length,7);
        }
        return saved;
      };
      r.reference=await run("ref");
      for (const c of r.cases) {
        c.frames=await run(c.seed,c);
        console.log(r.name,c.seed,"variant",c.variant);
      }
      r.repeat=await run("repeat",r.cases[0]);
      writeFileSync(join(out,"capture.json"),JSON.stringify(plan,null,2));
    }
  });
}
