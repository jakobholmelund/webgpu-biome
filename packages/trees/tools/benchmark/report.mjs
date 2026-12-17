import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, deflateSync, crc32 } from "node:zlib";
import { digest } from "./capture.mjs";
import { regionalBranching } from "./regions.mjs";
import { landmarks } from "./references.mjs";
import { bounds, isolate } from "./masks.mjs";
import { compare, features, lighting, profile, quantile, scales } from "./profile.mjs";

// Native-resolution grayscale masks, viewable offline without another decoder.
function png(mask,w,h) {
  const int=n=>{const b=Buffer.alloc(4); b.writeUInt32BE(n); return b;};
  const chunk=(tag,data)=>{
    const body=Buffer.concat([Buffer.from(tag),data]);
    return Buffer.concat([int(data.length),body,int(crc32(body))]);
  };
  const buf=Buffer.alloc(h*(w+1));
  for(let y=0;y<h;y++) for(let x=0;x<w;x++) buf[y*(w+1)+1+x]=255*mask[y*w+x];
  return Buffer.concat([Buffer.from("89504e470d0a1a0a","hex"),
    chunk("IHDR",Buffer.concat([int(w),int(h),Buffer.from([8,0,0,0,0])])),
    chunk("IDAT",deflateSync(buf,{level:2})),chunk("IEND",Buffer.alloc(0))]);
}

export function overlap(a,b) {
  assert.equal(a.length,b.length);
  let intersection=0,union=0;
  for(let i=0;i<a.length;i++) { intersection+=a[i]&b[i]; union+=a[i]|b[i]; }
  return union ? intersection/union : null;
}

function evaluate(out,frames,files,keep=false) {
  const views={}, masks={}, perturb=[{},{}];
  for(const [key,f] of Object.entries(frames)) {
    const {base,width,height}=f, file=files?.[key];
    assert.match(base,/^[a-z0-9-]+$/);
    const data=gunzipSync(readFileSync(join(out,"frames",base+".gz")));
    assert.equal(data.length,width*height*4);
    assert.equal(digest(data),f.hash,"Corrupt capture "+base);
    const under=key==="up" || key==="below";
    const raw={data,width,height,shot:f.shot};
    const analyse=mask=>{
      const box=mask && bounds(mask,width);
      return {base,width,height,box,
        profile:box && !under ? profile(mask,width,box) : null,
        light:box && ["side","cross","up"].includes(key) ? lighting(raw,mask) : null};
    };
    const mask=isolate(raw,file,under);
    const view=views[key]=analyse(mask);
    if (!mask) continue; // An unreviewed reference is display-only.
    if(!view.box && !files && ["side","cross","wood"].includes(key)) throw Error("Empty "+base);
    if(keep) masks[key]=mask;
    if(key==="wood" && view.profile) view.regions=regionalBranching(mask,width,view.box);
    writeFileSync(join(out,"masks",base+".png"),png(mask,width,height));
    if (file && landmarks[file] && view.box) {
      const {x0,y0,x1,y1}=view.box;
      const edges=[480*x0/width,270*y0/height,480*x1/width,270*y1/height];
      view.edgeError=Math.max(...edges.map((v,i)=>Math.abs(v-landmarks[file].box[i])))/270;
      if(view.edgeError>.07) view.profile=null;
    }
    if (!["side","wood","up"].includes(key)) continue;
    view.stability=1;
    for(const [i,step] of [-8,8].entries()) {
      const m=isolate(raw,file,under,step);
      perturb[i][key]=analyse(m);
      view.stability=Math.min(view.stability,overlap(m,mask)??0);
    }
  }
  return {views,perturb,masks};
}

const axes=Object.keys(scales);
const byAxis=fn=>Object.fromEntries(axes.map(k=>[k,fn(k)]));
function change(scores,others) {
  return byAxis(k=>scores[k]===null || others.some(s=>s[k]===null) ? null :
    Math.max(...others.map(s=>Math.abs(scores[k]-s[k]))));
}
function evaluateSpecies(out,r) {
  assert.ok(r.repeat && r.cases.length,"Incomplete capture for "+r.name);
  const held=r.cases.map(c=>c.seed);
  assert.equal(new Set([...held,...r.reserved]).size,held.length+r.reserved.length);
  assert.equal(new Set([...r.reservedVariants,...r.cases.map(c=>c.variant)]).size,held.length+r.reserved.length);
  const ref=evaluate(out,r.reference,r.files);
  let repeat;
  const rows=r.cases.map(({frames,...row},i)=>{
    for(const f of Object.values(frames)) assert.equal(f.seed,row.variant);
    const a=evaluate(out,frames,null,!i);
    const {scores,terms}=compare(a.views,ref.views);
    const cross=compare({...a.views,side:a.views.cross},ref.views).scores.outline;
    const sensitivity=change(scores,[
      ...ref.perturb.map(p=>compare(a.views,p).scores),
      ...a.perturb.map(p=>compare(p,ref.views).scores),
    ]);
    if(i===0) {
      const b=evaluate(out,r.repeat,null,true);
      const iou={}, identical=[];
      for(const [k,f] of Object.entries(frames)) {
        assert.equal(r.repeat[k].seed,row.variant);
        assert.deepEqual(r.repeat[k].shot,f.shot);
        iou[k]=overlap(a.masks[k],b.masks[k]);
        if(f.hash===r.repeat[k].hash) identical.push(k);
      }
      repeat={iou,identical,delta:change(scores,[compare(b.views,ref.views).scores])};
    }
    return {...row,views:a.views,scores,terms,sensitivity,cross};
  });
  const summary=byAxis(k=>{
    const values=rows.map(c=>c.scores[k]).filter(Number.isFinite);
    const stress=rows.map(c=>c.sensitivity[k]).filter(Number.isFinite);
    return values.length ? {n:values.length,median:quantile(values,.5),
      min:Math.min(...values),max:Math.max(...values),sensitivity:stress.length===values.length?Math.max(...stress):null} : null;
  });
  return {name:r.name,slug:r.slug,latin:r.latin,lineups:r.lineups,masterSeed:r.masterSeed,files:r.files,ref:ref.views,rows,summary,repeat};
}

function flatten(o) {
  const f=features(o);
  return {ratio:o.side?.profile?.ratio,base:o.side?.profile?.base,shoulder:o.side?.profile?.shoulder,
    taper:o.side?.profile?.taper,texture:f.foliage?.texture,layering:f.foliage?.layering,
    chord:f.foliage?.chord,holes:o.side?.profile?.holes,large:o.side?.profile?.large,sky:f.gaps?.sky,
    ...Object.fromEntries(Object.keys(scales.light).map(k=>[k,f.light?.[k]])),
    bareThickness:f.wood?.thickness,bareReach:f.wood?.lowerSpread,crossRatio:o.cross?.profile?.ratio,
    farHeight:o.far?.box?.height,farRatio:o.far?.profile?.ratio};
}

export function report(out) {
  const plan=JSON.parse(readFileSync(join(out,"capture.json"),"utf8"));
  mkdirSync(join(out,"masks"),{recursive:true});
  const species=plan.map(r=>evaluateSpecies(out,r));
  // A blind nearest-outline sanity check. Every candidate gets the same
  // height-normalized query, with no name, size, branching or colour hint.
  for(const r of species) for(const row of r.rows) {
    row.nearest=species.map(s=>({name:s.name,score:compare(row.views,s.ref).scores.outline}))
      .filter(v=>Number.isFinite(v.score)).sort((a,b)=>b.score-a.score);
  }
  const fieldRecords=JSON.parse(readFileSync(new URL("./field-records.json",import.meta.url),"utf8"));
  const data={version:1,scales,species,fieldRecords};
  const json=JSON.stringify(data,(_k,x)=>{
    if(typeof x==="number") assert.ok(Number.isFinite(x));
    return x;
  });
  writeFileSync(join(out,"study.json"),json);
  const annual=["species,seed,variant,flush,rawHeightM,rawSideSpanM,sectionEquivalentM,liveNodes,newLiveNodes,lostLiveNodes"];
  for(const r of species) for(const c of r.rows) for(const a of c.growth.series) {
    annual.push([r.name,c.seed,c.variant,a.year,a.height,a.span,a.section,a.nodes,a.added,a.lost].join(","));
  }
  writeFileSync(join(out,"growth.csv"),annual.join("\n")+"\n");
  const csv=[];
  for(const r of species) {
    console.log(r.name,...axes.map(k=>k+" "+(r.summary[k]?.median.toFixed(1)??"—")));
    const identity={species:r.name,masterSeed:r.masterSeed};
    csv.push({...identity,source:"AI",...flatten(r.ref)});
    for(const row of r.rows) csv.push({...identity,source:"Cambium",seed:row.seed,variant:row.variant,
      ...row.scores,crossOutline:row.cross,nearestOutline:row.nearest[0]?.name,...flatten(row.views),
      ...Object.fromEntries(Object.entries(row.structure).map(([k,v])=>["skeleton_"+k,v])),
      ...Object.fromEntries(axes.map(k=>["sensitivity_"+k,row.sensitivity[k]]))});
  }
  const cols=[...new Set(csv.flatMap(Object.keys))];
  const cell=v=>typeof v==="string" ? '"'+v.replaceAll('"','""')+'"' : v??"";
  writeFileSync(join(out,"measurements.csv"),[cols.join(","),...csv.map(r=>cols.map(k=>cell(r[k])).join(","))].join("\n")+"\n");
  const html=readFileSync(new URL("./viewer.html",import.meta.url),"utf8");
  writeFileSync(join(out,"index.html"),html.replace("/*STUDY*/",()=>json.replaceAll("<","\\u003c")));
  return data;
}
