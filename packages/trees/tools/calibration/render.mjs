import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, copyFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { renderedCsv } from "./coverage.mjs";
import { createServer } from "vite";
import { findChrome, launchChromeCdp } from "../cambium-loop.mjs";
import { readManifest, setsFor } from "../../lab/referenceRow.ts";

const root = resolve(import.meta.dirname,"../..");
const refs = join(root,"lab/references");
const manifest = readManifest(readFileSync(join(refs,"manifest.json"),"utf8"));

export function references(name) {
  const pictures = {};
  for (const [mode, keys] of [
    ["leaf", {tee25:"tee",fairway60:"60m",up:"under",foot:"foot"}],
    ["bare", {wood:"tee",below:"under"}], ["ages",{ages:"ages"}],
  ]) {
    const set = setsFor(manifest,name,mode)[0];
    for (const [view,k] of Object.entries(keys)) {
      const file = set?.pictures.get(k)?.file;
      if (file) pictures[view] = file;
    }
  }
  return pictures;
}

// Executed inside the real gallery. Always restore the species, even on
// failed renders. The gallery's normal cell cache does not include DNA.
async function capture(name, code, seed, reference, ages, cameras) {
  const api = window.__gallery;
  const sp = api.species.find(s => s.name === name);
  const original = sp.dna;
  const { extractReferenceProfile, compareProfiles } = await import("/src/referenceCalibration.ts");
  const frames = {}, shots = {}, pixels = {}, refPixels = {};
  const decode = async url => {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img,0,0);
    return {canvas, image:ctx.getImageData(0,0,img.width,img.height)};
  };
  const map = {tee25:"tee",fairway60:"fairway60",up:"under",foot:"foot"};
  try {
    sp.dna = code;
    api.forget();
    for (const parts of ["all","wood","foliage"]) {
      const bare = parts === "wood";
      const views = parts === "foliage" ? ["tee25","fairway60","up"] : bare ? ["tee25","boughUnder"] : [...Object.keys(map), ...(ages ? ["ages"] : [])];
      const { cells } = await api.render({species:[name],refs:true,look:"real",growthModel:"cambium",
        bare, parts, measureOutline:parts==="foliage", views, shots:cameras, seed, wind:0, hour:8, sunLeft:true});
      if (cells.length !== views.length) throw Error("Incomplete gallery row for " + name);
      for (const cell of cells) {
        const key = parts==="foliage" ? (cell.view==="tee25" ? "sprays" : cell.view==="up" ? "underMask" : "distantSprays") : bare ? (cell.view === "tee25" ? "wood" : "below") : cell.view;
        const {canvas,image} = await decode(cell.dataURL);
        if (key !== "underMask") frames[key] = canvas.toDataURL("image/webp",.94).split(",")[1];
        shots[key] = {camera:cell.shot, tiers:cell.tiers,coverage:cell.foliageCoverage,profile:cell.foliageLight};
        if (parts==="all" && map[cell.view] && reference[key]) {
          pixels[map[key]] = image;
          refPixels[map[key]] = (await decode("/lab/references/"+reference[key])).image;
        }
      }
    }
    const comparison = pixels.tee || pixels.fairway60
      ? compareProfiles(extractReferenceProfile(refPixels),extractReferenceProfile(pixels)) : null;
    return {frames, shots, comparison};
  } finally {
    sp.dna = original;
    api.forget();
  }
}

export function buildGallery(out, data) {
  writeFileSync(join(out,"rendered.csv"), renderedCsv(data));
  const template = readFileSync(join(import.meta.dirname,"review.html"),"utf8");
  writeFileSync(join(out,"index.html"), template.replace("/*REPORT*/", () => JSON.stringify(data).replaceAll("<","\\u003c")));
}

// Share the same renderer, muted headless browser and WebGPU diagnostics
// between the calibration review and the independent visual benchmark.
export async function withGallery(run) {
  const server = await createServer({root,server:{host:"127.0.0.1",port:0,open:false,hmr:false},logLevel:"error"});
  const temp = mkdtempSync(join(tmpdir(),"cambium-review-"));
  let browser;
  try {
    await server.listen();
    browser = await launchChromeCdp(findChrome(),temp);
    const {send,on,sessionId,evalInPage} = browser;
    const errors = [];
    on("Runtime.exceptionThrown", e => errors.push(e.exceptionDetails.exception?.description ?? e.exceptionDetails.text));
    on("Runtime.consoleAPICalled", e => { if (e.type === "error") errors.push(e.args.map(a=>a.value).join(" ")); });
    const url = "http://127.0.0.1:"+server.httpServer.address().port+"/lab/gallery.html?refs=1&species=Oak&thumbs=0&wind=0&growth=cambium&cell=576";
    const nav = async () => {
      const loaded = new Promise(done => {
        const off = on("Page.loadEventFired", () => { off(); done(); });
      });
      await send("Page.navigate",{url},sessionId);
      await loaded;
      await evalInPage(`(async()=>{
        for(let i=0;i<600&&!window.__gallery;i++) await new Promise(r=>setTimeout(r,100));
        if(!window.__gallery) throw Error("Gallery unavailable "+document.body.innerText.slice(0,300));
        const device = window.__gallery.renderer.backend.device;
        if(!device) throw Error("WebGPU unavailable");
        window.gpuIssues=[];
        device.addEventListener("uncapturederror", e=>window.gpuIssues.push(e.error.message));
      })()`);
    };
    const check = async () => {
      const issues = [...errors,...await evalInPage("window.gpuIssues")];
      if (issues.length) throw Error(issues.join("\n"));
    };
    await run({ nav, evalInPage, check });
  } finally {
    if (browser) {
      const {proc,ws} = browser;
      ws.close();
      if (proc.exitCode === null && !proc.signalCode) {
        const stopped = once(proc,"exit");
        proc.kill();
        await stopped;
      }
    }
    await server.close();
    rmSync(temp,{recursive:true,force:true});
  }
}

export async function renderReview(results, out, viewCount) {
  const dir = join(out,"images");
  mkdirSync(dir,{recursive:true});
  await withGallery(async ({nav,evalInPage,check}) => {
    let count = 0;
    for (const [index,r] of results.entries()) {
      if (count % 4 === 0) await nav();
      count++;
      const reference = references(r.name);
      for (const file of Object.values(reference)) copyFileSync(join(refs,file),join(dir,file));
      // Use the same lens for both versions and every seed, including
      // wide crowns extending beyond the catalogue bounding box.
      const h = r.height;
      const span = Math.max(...[...r.before.rows,...r.after.rows].map(row => row.metrics.spread));
      // A projected clump envelope can miss outlying sprays. If the side
      // mask touches the frame, widen both sides and restart this species.
      const seeds = r.seeds.test.slice(0,viewCount);
      for (const margin of [1,1.22]) {
        const cameras = {
          tee25: { eye:[0,.12*h,3.05*h], target:[0,.50*h,0], fov:2*Math.atan(margin*Math.max(.73,span*.45)/3.05)*180/Math.PI },
          boughUnder: { eye:[0,.04*h,.44*h], target:[0,.5*h,0], fov:91 },
          ages: { fov:51 },
        };
        r.review = { reference, pairs:[] };
        for (const [i,seed] of seeds.entries()) {
          const pair = {seed};
          for (const key of ["before","after"]) {
            if (key === "after" && r.after.code === r.before.code) {
              pair.after = pair.before;
              continue;
            }
            const params = [r.name,r[key].code,seed,reference,i===0,cameras];
            const result = await evalInPage("("+capture+")(..."+JSON.stringify(params)+")");
            const images = {};
            for (const [view,base64] of Object.entries(result.frames)) {
              const file = [encodeURIComponent(r.name).replaceAll("%","_"),seed,key,view].join("-")+".webp";
              writeFileSync(join(dir,file),Buffer.from(base64,"base64"));
              images[view]=file;
            }
            pair[key] = {images,shots:result.shots,comparison:result.comparison};
          }
          for (const [view,shot] of Object.entries(pair.before.shots)) assert.deepEqual(shot.camera,pair.after.shots[view].camera);
          await check();
          if (margin === 1 && (!pair.before.shots.sprays.coverage || !pair.after.shots.sprays.coverage)) break;
          r.review.pairs.push(pair);
          console.log(r.name,seed,"matched",Object.keys(pair.before.images).length,"views");
        }
        if (r.review.pairs.length === seeds.length) break;
        console.log(r.name, "retrying all side views with a wider lens");
      }
      writeFileSync(join(out,"review.json"), JSON.stringify(results.slice(0,index+1),null,2));
    }
  });
  buildGallery(out,results);
}
