// Runs in the lab via tools/grounds.mjs --page course. Keep pixel
// readbacks outside the moving-camera timings.
export async function checkCourse() {
  const lab = window.__grassLab;
  await lab.renderer.setAnimationLoop(null);
  const queue = lab.renderer.backend.device.queue;
  const canvas = lab.renderer.domElement;
  lab.setCanopy(true);
  lab.setGroundTruth(true);
  lab.setCourseScale(true);
  lab.light.windSpeed = 0;
  lab.clouds.on = false;
  await lab.setTurfMaterials("full");
  await lab.grass.bakeCanopy(lab.renderer);
  const { stats } = lab.grass;
  const check = (ok, why) => { if (!ok) throw new Error(why); };
  const pose = (x, z) => Object.assign(lab.view, { x, z, eye: 16, pitch: -0.89, yaw: 0.04, fov: 48 });
  const copy = document.createElement("canvas");
  copy.width = canvas.width;
  copy.height = canvas.height;
  const ctx = copy.getContext("2d", { willReadFrequently: true });
  const snap = () => {
    lab.frame(3, 0);
    ctx.drawImage(canvas, 0, 0);
    return ctx.getImageData(0, 0, copy.width, copy.height).data;
  };
  const difference = (a, b) => {
    let sum = 0;
    for (let i = 0; i < a.length; i += 4) sum += Math.abs(a[i + 1] - b[i + 1]);
    return sum * 4 / a.length;
  };
  // Strips in all four directions, including wrap at negative positions.
  lab.setStillwater(false);
  pose(-4, 30);
  lab.grass.mapChanged();
  lab.frame(1, 0);
  const full = stats.courseTexels;
  check(full > 0, "Cold cache not filled");
  lab.frame(12, 0);
  check(!stats.courseTexels && !stats.courseDraws, "Static cache redrawn");
  let worst = 0;
  for (const [x, z] of [[2, 22], [9, 14], [-6, 12], [-12, 28], [3, 33]]) {
    pose(x, z);
    lab.frame(1, 0);
    check(stats.courseTexels > 0 && stats.courseTexels < full, "Expected strip update");
    const incremental = snap();
    lab.grass.mapChanged();
    const fresh = snap();
    worst = Math.max(worst, difference(incremental, fresh));
  }
  console.log("Full texels", full, "worst scroll vs rebuild mean green difference", worst.toFixed(4));
  check(worst < 0.1, "Stale or misplaced clipmap strips");
  // The exact cut path stores lighting on neutral turf. Switching back
  // to colour baked into the cache must refresh every ring both ways.
  check(lab.grass.look.edgeWobble === 0, "Golf scene must preserve the supplied cut");
  const precise = snap();
  lab.grass.look.edgeWobble = 0.03;
  lab.frame(1, 0);
  check(stats.courseTexels === full, "Wobble did not restore the baked colour");
  check(difference(precise, snap()) > 0.01, "Wobble had no effect");
  lab.grass.look.edgeWobble = 0;
  lab.frame(1, 0);
  check(stats.courseTexels === full, "Exact cuts did not refresh the cache");
  check(difference(precise, snap()) < 0.1, "Exact cuts changed after toggling wobble");
  const pattern = document.querySelector("#turf-pattern");
  let last = snap();
  for (const name of ["stripes", "checkerboard", "concentric", "diamond"]) {
    pattern.value = name;
    pattern.dispatchEvent(new Event("change"));
    lab.frame(1, 0);
    check(stats.courseTexels === full, "Mower failed to invalidate cache");
    const next = snap();
    check(difference(next, last) > 0.12, "Missing mowing pattern " + name);
    last = next;
  }
  // The canopy height ramp must have no effect between maintained
  // cuts, including rough beyond the short-turf lighting range.
  const ramp = lab.grass.transitions.edgeRamp;
  let worstCut = 0;
  // Inspect both sides of each boundary without moving the active ball.
  lab.setTurfView("putt");
  const startView = { ...lab.view };
  const ball = lab.ball.position.clone();
  const inspect = document.querySelector("#turf-inspect");
  for (const key of ["graze", "green-collar", "collar-fairway", "fairway-first-cut", "first-cut-rough", ""]) {
    inspect.value = key;
    inspect.dispatchEvent(new Event("change"));
    check(inspect.value === key && !inspect.hidden, "Inspection unavailable " + key);
    check(lab.ball.position.equals(ball), "Inspection moved the ball");
    check(Object.values(lab.view).every(Number.isFinite), "Invalid camera " + key);
    lab.frame(2, 0);
    if (key && key !== "graze") {
      // Let the projected motion filter settle after the camera jump.
      lab.frame(12, 0);
      lab.grass.transitions.edgeRamp = 0.001;
      const narrow = snap();
      lab.grass.transitions.edgeRamp = 0.15;
      const delta = difference(narrow, snap());
      check(delta < 0.01, "Canopy ramp changed " + key + " by " + delta.toFixed(4));
      worstCut = Math.max(worstCut, delta);
      lab.grass.transitions.edgeRamp = ramp;
    }
  }
  console.log("Worst cut difference across ramp widths", worstCut.toFixed(4));
  lab.setStillwater(true);
  check(Object.keys(startView).every(key => startView[key] === lab.view[key]), "Ball view changed");
  pose(-12, 45);
  const rebuild = [];
  lab.frame(12, 0);
  await queue.onSubmittedWorkDone();
  for (let i = 0; i < 7; i++) {
    lab.grass.mapChanged();
    const start = performance.now();
    lab.frame(1, 0);
    await queue.onSubmittedWorkDone();
    rebuild.push(performance.now() - start);
  }
  console.log("Full rebuild plus frame ms", rebuild.sort((a, b) => a - b)[3].toFixed(2));
  const times = [[], []];
  let scanned = 0;
  for (let batch = 0; batch < 5; batch++) {
    for (const i of batch % 2 ? [1, 0] : [0, 1]) {
      lab.setCourseScale(!!i);
      pose(-12, 45);
      lab.frame(14, 0);
      await queue.onSubmittedWorkDone();
      const start = performance.now();
      for (let frame = 1; frame <= 100; frame++) {
        pose(-12 + 0.24 * frame, 45 - 0.44 * frame);
        lab.frame(1, 0);
        if (i) scanned += stats.courseTexels;
      }
      await queue.onSubmittedWorkDone();
      times[i].push((performance.now() - start) / 100);
    }
  }
  console.log("Moving ms off/on", ...times.map(t => t.sort((a, b) => a - b)[2].toFixed(2)),
    "average refreshed %", (100 * scanned / (500 * full)).toFixed(2));
  check(!window.__gpuErrors.length, window.__gpuErrors.join("\n"));
}

// Run the actual comparison controls. Timing all seven configurations
// in rotating order keeps shader warm-up and readbacks out of each batch.
export async function checkMowingEdges() {
  const lab = window.__grassLab;
  const check = (ok, why) => { if (!ok) throw new Error(why); };
  await lab.renderer.setAnimationLoop(null);
  const queue = lab.renderer.backend.device.queue;
  const canvas = lab.renderer.domElement;
  const byId = id => document.getElementById(id);
  const look = lab.grass.look;
  const parts = Array.from(byId("edge-parts").querySelectorAll("input"));
  const modes = ["off", ...parts.map(input => input.id), "all"];
  check(parts.length === 5, "Missing mowing controls");
  lab.setCanopy(true);
  lab.setGroundTruth(true);
  lab.setStillwater(true);
  lab.setCourseScale(true);
  lab.setMacroRealism(true);
  lab.light.windSpeed = 0;
  lab.clouds.on = false;
  await lab.setTurfMaterials("full");
  await lab.grass.bakeCanopy(lab.renderer);
  check(document.querySelector("#turf-materials [aria-pressed=true]").textContent === "Full", "Missing materials");
  const toggle = mode => {
    lab.setMowingEdges(true);
    for (const part of parts) {
      const active = mode === "all" || mode === part.id;
      if (part.checked !== active) part.click();
      check(look[part.id] === active, part.id);
    }
    if (mode === "off") byId("turf-edges").click();
    check(look.mowingEdges === (mode !== "off") && look.courseScale, "Wrong comparison state");
  };
  const buffer = document.createElement("canvas");
  buffer.width = 240;
  buffer.height = 400;
  const ctx = buffer.getContext("2d", { willReadFrequently: true });
  check(canvas.width === 1920 && canvas.height === 1080, "Mowing comparison needs a 1080p canvas");
  const strip = () => {
    // Draw and read back in the same task. The browser may discard a
    // presented WebGPU canvas while we wait for the queue fence.
    lab.frame(1, 0);
    ctx.drawImage(canvas, 840, 440, 240, 400, 0, 0, 240, 400);
    const rgba = ctx.getImageData(0, 0, 240, 400).data;
    check(rgba[3] > 0 && rgba[1] > 0, "Empty edge crop");
    return rgba;
  };
  const signals = [];
  const suns = document.querySelectorAll("[data-edge-light]");
  for (const view of ["line", "high"]) {
    byId("edge-" + view).click();
    for (const [light, button] of Array.from(suns).entries()) {
      button.click();
      const pose = JSON.stringify([lab.view, lab.light]);
      const samples = modes.map(() => []);
      const images = [];
      let triangles;
      for (let round = 0; round < modes.length; round++) {
        for (let j = 0; j < modes.length; j++) {
          const i = (j + round * 3) % modes.length;
          toggle(modes[i]);
          lab.frame(round ? 5 : 18, 0);
          await queue.onSubmittedWorkDone();
          const start = performance.now();
          lab.frame(12, 0);
          await queue.onSubmittedWorkDone();
          samples[i].push((performance.now() - start) / 12);
          check(!lab.grass.stats.courseTexels && JSON.stringify([lab.view, lab.light]) === pose, "Cache or pose changed");
          if (!round) {
            images.push(strip());
            await lab.grass.countDrawn(lab.renderer);
            triangles ??= lab.grass.stats.bladeTriangles;
            check(triangles > 0 && triangles === lab.grass.stats.bladeTriangles, "Triangle count changed");
          }
        }
      }
      const delta = (i, absolute) => {
        let sum = 0;
        for (let k = 1; k < images[i].length; k += 4) {
          const d = images[i][k] - images[0][k];
          sum += absolute ? Math.abs(d) : d;
        }
        return sum * 4 / images[i].length;
      };
      if (view === "line") {
        signals.push([delta(1, false), delta(2, false)]);
        for (const i of [3, 4, 5]) check(delta(i, true) > 0.01, modes[i] + " had no visible effect");
      }
      console.log(view, button.textContent, "triangles", triangles, "ms", ...samples.map((s, i) =>
        modes[i] + "=" + s.sort((a, b) => a - b)[3].toFixed(2)));
      console.log("strip absolute change", ...modes.slice(1).map((_, i) => delta(i + 1, true).toFixed(3)));
    }
  }
  const [right, left, high] = signals;
  console.log("Shadow and highlight deltas", JSON.stringify(signals));
  check(right[0] < -0.5 && left[0] > right[0] * 0.2 && high[0] > right[0] * 0.3, "Shadow failed to follow the sun");
  check(left[1] > 0.1 && left[1] > right[1] && left[1] > high[1], "Exposed tips failed to catch light");
  if (window.__gpuErrors.length) throw new Error(window.__gpuErrors.join("\n"));
}
