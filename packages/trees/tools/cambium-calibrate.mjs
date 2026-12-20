// Offline multi-seed calibration. This tool deliberately has no write-back path.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { ALL_SPECIES } from "../src/index.ts";
import { calibrate, summaryCsv } from "./calibration/search.mjs";
import { pilot } from "./calibration/targets.mjs";

const read = path => JSON.parse(readFileSync(path, "utf8"));
const save = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + "\n");

function runJob(job) {
  return new Promise((ok, fail) => {
    const worker = new Worker(new URL(import.meta.url), {workerData:job});
    worker.once("message", ok);
    worker.once("error", fail);
    worker.once("exit", code => { if (code) fail(Error(job.name + " exited with " + code)); });
  });
}

async function main() {
  const {values:v} = parseArgs({ options: {
    out:{type:"string"}, baseline:{type:"string"}, species:{type:"string"}, all:{type:"boolean"},
    "fill-only":{type:"boolean"}, competition:{type:"boolean"}, boughs:{type:"boolean"}, "selection-only":{type:"boolean"}, render:{type:"boolean"}, "render-only":{type:"boolean"}, seed:{type:"string",default:"251217"},
    workers:{type:"string",default:"3"}, population:{type:"string",default:"6"},
    generations:{type:"string",default:"2"}, views:{type:"string",default:"3"},
  }});
  if (!v.out) throw Error("Supply --out <directory> for the report");
  const out = resolve(v.out), path = resolve(out,"results.json");
  const number = (key,max) => {
    const n = Number(v[key]);
    if (!Number.isSafeInteger(n) || n < 1 || n > max) throw Error("Invalid --"+key);
    return n;
  };
  if (v.species && v.all) throw Error("Choose --all or --species");
  const requested = v.species?.split(",").map(s => s.trim());
  if (!v["render-only"]) {
    const available = ALL_SPECIES.filter(s => s.architecture !== "palm").map(s => s.name);
    const names = v.all ? available : requested ?? Object.keys(pilot);
    if (new Set(names).size !== names.length || names.some(n=>!available.includes(n))) throw Error("Unknown, duplicate or palm entry");
    if (existsSync(path) || existsSync(resolve(out,"index.html"))) {
      throw Error("Use a fresh output directory for a new search, or --render-only for existing results");
    }
    const source = v.baseline ? read(v.baseline) : {};
    const initial = source.decisions ? source.baseline : source;
    if (!initial || Array.isArray(initial) || typeof initial !== "object" ||
      Object.entries(initial).some(([name,code]) => !available.includes(name) || typeof code !== "string" || !code.trim())) {
      throw Error("Expected non-palm species names mapped to DNA codes or a gallery decision export");
    }
    if ([v["fill-only"],v.competition,v.boughs].filter(Boolean).length > 1) throw Error("Choose a single DNA sweep");
    const options = {fillOnly:!!v["fill-only"],competition:!!v.competition,boughs:!!v.boughs,selectionOnly:!!v["selection-only"],seed:number("seed",2147483647),population:number("population",200),generations:number("generations",100)};
    const jobs = names.map(name => ({name,...options,initial:initial[name]}));
    mkdirSync(out,{recursive:true});
    const results = new Map();
    const work = async () => {
      while (jobs.length) {
        const job = jobs.shift();
        const r = await runJob(job);
        results.set(job.name,r);
        console.log(job.name, r.evaluations, "evaluations, held-out loss", r.before.loss.toFixed(4), "->", r.after.loss.toFixed(4), r.wins, "wins", r.after.warnings);
        save(resolve(out,"partial.json"),names.flatMap(n=>results.has(n)?[results.get(n)]:[]));
      }
    };
    await Promise.all(Array.from({length:Math.min(number("workers",16),jobs.length)}, work));
    const rows = names.map(n=>results.get(n));
    save(path,rows);
    writeFileSync(resolve(out,"summary.csv"),summaryCsv(rows));
    save(resolve(out,"trials.json"),Object.fromEntries(rows.map(r=>[r.name,r.after.code])));
  }
  if (v.render || v["render-only"]) {
    const {renderReview} = await import("./calibration/render.mjs");
    const results = read(path);
    const rows = requested ? results.filter(r => requested.includes(r.name)) : results;
    if (!rows.length || (requested && rows.length !== requested.length)) {
      throw Error("Choose unique species present in results.json");
    }
    await renderReview(rows,out,number("views",8));
  }
}

if (isMainThread) await main();
else parentPort.postMessage(calibrate(workerData));
