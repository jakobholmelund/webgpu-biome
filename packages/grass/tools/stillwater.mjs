// Same fixed camera and GPU fence as the lab's Measure button, alternating
// the order every batch. "isolate" keeps geometry identical for both renders.
export async function timeStillwater() {
  const lab = window.__grassLab;
  const params = new URLSearchParams(location.search);
  const truth = params.get("compare") === "truth";
  const course = params.get("compare") === "course";
  const macro = params.get("compare") === "macro";
  const isolate = !macro && !course && !truth && params.has("isolate");
  const queue = lab.renderer.backend.device.queue;
  await lab.renderer.setAnimationLoop(null);
  for (const name of isolate ? ["green", "first-cut"] : ["green", "first-cut", "fairway", "collar"]) {
    lab.applyScene(lab.scenes.findIndex(s => s.id === "golf-" + name));
    lab.light.windSpeed = 0;
    lab.clouds.on = false;
    lab.setCanopy(true);
    if (truth || course || macro) lab.setStillwater(true);
    if (course || macro) lab.setGroundTruth(true);
    if (macro) lab.setCourseScale(true);
    await lab.setTurfMaterials("full");
    if (truth || course || macro) await lab.grass.bakeCanopy(lab.renderer);
    if (document.querySelector("#turf-materials [aria-pressed=true]").textContent !== "Full") throw new Error("Full materials unavailable");
    await new Promise(r => setTimeout(r, 750));
    for (const view of isolate ? ["putt", "address", "approach"] : ["macro", "putt", "address", "approach", "flight"]) {
      lab.setTurfView(view);
      const times = [[], []], counts = [];
      for (let batch = 0; batch < (isolate ? 7 : 5); batch++) {
        for (const i of batch % 2 ? [1, 0] : [0, 1]) {
          if (macro) lab.setMacroRealism(Boolean(i));
          else if (course) lab.setCourseScale(Boolean(i));
          else if (truth) lab.setGroundTruth(Boolean(i));
          else lab.setStillwater(Boolean(i));
          if (isolate) lab.grass.look.stillwater = true;
          lab.frame(batch ? 3 : 12, 0);
          await queue.onSubmittedWorkDone();
          const start = performance.now();
          lab.frame(24, 0);
          await queue.onSubmittedWorkDone();
          times[i].push((performance.now() - start) / 24);
          if (macro && (lab.grass.look.macroRealism !== Boolean(i) || lab.grass.stats.courseTexels)) {
            throw new Error("Macro switch failed or invalidated the terrain cache");
          }
          if (course && (lab.grass.look.courseScale !== Boolean(i) || lab.grass.stats.courseTexels)) {
            throw new Error("Course Scale switch failed or stationary camera rebaked the cache");
          }
          if (!batch) {
            await lab.grass.countDrawn(lab.renderer);
            counts[i] = lab.grass.stats.bladeTriangles;
          }
        }
      }
      if (truth && view === "flight" && counts[1] >= counts[0]) throw new Error("Virtual canopy did not reduce distant geometry");
      if ((isolate || macro) && counts[0] !== counts[1]) throw new Error("Geometry changed in the isolated run");
      const median = values => values.sort((a, b) => a - b)[values.length >> 1].toFixed(2);
      console.log(name, view, "ms", ...times.map(median), "triangles", ...counts);
      if (window.__gpuErrors.length) throw new Error(window.__gpuErrors.join("\n"));
    }
  }
}

// Run via tools/grounds.mjs --page contacts --plain. Runs in the page,
// with its own stopped clock. Readbacks never participate in the timings.
export async function checkContacts() {
  const lab = window.__grassLab;
  await lab.renderer.setAnimationLoop(null);
  lab.applyScene(lab.scenes.findIndex(s => s.id === "golf-fairway"));
  lab.setTurfView("putt");
  lab.setTurfCondition("dew");
  lab.setCanopy(true);
  lab.setStillwater(true);
  lab.light.windSpeed = 0;
  await lab.setTurfMaterials("full");
  const canvas = lab.renderer.domElement;
  const copy = document.createElement("canvas");
  copy.width = canvas.width;
  copy.height = canvas.height;
  const ctx = copy.getContext("2d", { willReadFrequently: true });
  const snap = (n = 1, dt = 0) => {
    lab.frame(n, dt);
    ctx.drawImage(canvas, 0, 0);
    return ctx.getImageData(0, 0, copy.width, copy.height).data;
  };
  const changed = (a, b) => {
    let count = 0;
    for (let i = 0; i < a.length; i += 4) {
      if (Math.abs(a[i + 1] - b[i + 1]) > 12) count++;
    }
    return count;
  };
  const require = (ok, what) => { if (!ok) throw new Error(what); };
  const initial = snap(15);
  const target = lab.ball.position.clone();
  lab.interact("roll");
  let worst = 0;
  for (let i = 0; i < 8; i++) {
    const rolling = snap(10, 1 / 60);
    // Re-render this exact pose without history. A stale white ball
    // would leave bright pixels over turf which is dark in the reference.
    lab.setStillwater(true);
    const cold = snap();
    let ghosts = 0;
    for (let j = 0; j < cold.length; j += 4) {
      if (rolling[j + 2] > 185 && cold[j + 2] < 135) ghosts++;
    }
    worst = Math.max(worst, ghosts);
    if (i === 0) require(lab.ball.position.distanceTo(target) > 0.08, "Ball did not roll");
  }
  snap(8, 1 / 60);
  require(lab.ball.position.distanceTo(target) < 0.0001, "Ball did not settle");
  require(worst < 10, "White remnants behind the ball: " + worst);
  const dew = snap(42, 0.1);
  lab.interact("clear");
  const clear = snap(10);
  const wiped = changed(dew, clear);
  require(wiped > 100, "No persistent dew trail");
  lab.interact("divot");
  const scar = changed(snap(45, 0.1), clear);
  require(scar > 100, "No persistent divot");
  lab.interact("clear");
  lab.setTurfCondition("fresh");
  lab.setTurfView("address");
  const unmarked = snap(10);
  lab.interact("step");
  const fresh = changed(unmarked, snap(3));
  const recovered = changed(unmarked, snap(24, 0.1));
  require(fresh > 50 && recovered < fresh * 0.25, "Dry prints did not recover: " + fresh + " / " + recovered);
  console.log("Bright remnants", worst, "wiped", wiped, "divot", scar, "prints", fresh, "after recovery", recovered, "clear drift", changed(initial, clear));
  if (window.__gpuErrors.length) throw new Error(window.__gpuErrors.join("\n"));
}

// Uses the same controls and 3:2 canvas as the interactive comparison.
// Keep reference decoding, readback and history resets outside the timer.
export async function timeTurfStudy() {
  const lab = window.__grassLab;
  await lab.renderer.setAnimationLoop(null);
  const byId = id => document.getElementById(id);
  const study = byId("green-study");
  if (byId("compare-green").hidden) throw new Error("Install the local reference for this cut first");
  await lab.setTurfMaterials("full");
  if (document.querySelector("#turf-materials [aria-pressed=true]").textContent !== "Full") throw new Error("Full materials unavailable");
  lab.setCanopy(true);
  lab.setStillwater(true);
  lab.setGroundTruth(true);
  lab.setCourseScale(true);
  await lab.grass.bakeCanopy(lab.renderer);
  const saved = () => JSON.stringify([lab.view, lab.light, lab.ball.position]);
  const original = saved();
  const queue = lab.renderer.backend.device.queue;
  byId("compare-green").click();
  if (!study.open) throw new Error("Comparison did not open");
  for (const button of byId("study-angle").children) {
    button.click();
    await byId("study-image").decode();
    const times = [[], []], counts = [];
    const pose = JSON.stringify(lab.view);
    for (let batch = 0; batch < 7; batch++) {
      for (const state of batch % 2 ? [1, 0] : [0, 1]) {
        byId("study-detail").children[state].click();
        if (!lab.grass.look.macroRealism || lab.grass.look.turfDetail !== !!state) throw new Error("Wrong detail mode");
        lab.frame(batch ? 5 : 16, 0);
        await queue.onSubmittedWorkDone();
        const start = performance.now();
        lab.frame(24, 0);
        await queue.onSubmittedWorkDone();
        times[state].push((performance.now() - start) / 24);
        if (JSON.stringify(lab.view) !== pose || lab.grass.stats.courseTexels) throw new Error("View moved or course cache invalidated");
        if (!batch) {
          await lab.grass.countDrawn(lab.renderer);
          counts[state] = lab.grass.stats.bladeTriangles;
        }
      }
    }
    if (!counts[0] || counts[0] !== counts[1]) throw new Error("Terrain triangle count changed");
    console.log(byId("study-title").textContent, button.textContent, "ms", ...times.map(row => row.sort((a, b) => a - b)[3].toFixed(2)), "triangles", ...counts);
  }
  const closed = new Promise(resolve => study.addEventListener("close", resolve, { once: true }));
  byId("study-exit").click();
  await closed;
  if (original !== saved()) throw new Error("Lab pose was not restored");
  if (window.__gpuErrors.length) throw new Error(window.__gpuErrors.join("\n"));
}
