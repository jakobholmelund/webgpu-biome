import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { ALL_SPECIES, decodeCambiumDna } from "../src/index.ts";
import { growth } from "./benchmark/growth.mjs";
import { capture, studyPlan } from "./benchmark/capture.mjs";

const {values:v}=parseArgs({options:{
  out:{type:"string"}, seed:{type:"string",default:"61823047"}, count:{type:"string",default:"6"},
  species:{type:"string",default:"Oak,Stone pine,Hawthorn,Western hemlock,Blackthorn,Spruce"},
  dna:{type:"string"}, rescore:{type:"boolean"}, "capture-only":{type:"boolean"},
}});
if (!v.out) throw Error("Specify --out DIRECTORY");
const out=resolve(v.out);
if (!v.rescore) {
  const names=v.species.split(",").map(s=>s.trim());
  const set=names.map(n=>ALL_SPECIES.find(s=>s.name===n&&s.architecture!=="palm"));
  if (set.includes(undefined)||new Set(names).size!==names.length) throw Error("Unknown, duplicate or palm species");
  const seed=Number(v.seed),count=Number(v.count);
  if(!Number.isInteger(seed)||seed<1||seed>2147483647||!Number.isInteger(count)||count<1||count>64) throw Error("Invalid seed or count");
  if(existsSync(resolve(out,"frames")))throw Error("Choose an empty directory or use --rescore");
  const codes=v.dna?JSON.parse(readFileSync(v.dna,"utf8")):{};
  for(const sp of set)if(codes[sp.name] && decodeCambiumDna(codes[sp.name]).name!==sp.name)throw Error("DNA name mismatch");
  const plan=studyPlan(set,seed,count,codes);
  mkdirSync(out,{recursive:true});
  growth(plan,out);
  await capture(plan,out);
}
if(!v["capture-only"]) {
  const {report}=await import("./benchmark/report.mjs");
  await report(out);
}
