// Offline calibration. Run with the lab server up and the existing
// table present: node tools/grounds.mjs <url> --page canopy --plain
// This function is sent to the page. Use only the lab's public controls.
export async function sampleCanopy() {
  const lab = window.__grassLab;
  await lab.renderer.setAnimationLoop(null);
  const image = document.createElement("canvas");
  image.width = 144;
  image.height = 60;
  const context = image.getContext("2d", { willReadFrequently: true });
  const linear = Array.from({ length: 256 }, (_, i) => i < 11 ? i / 3294.6 : ((i / 255 + 0.055) / 1.055) ** 2.4);
  const measure = () => {
    lab.frame(1, 0);
    const canvas = lab.renderer.domElement;
    context.drawImage(canvas, (canvas.width - 144) / 2, (canvas.height - 60) / 2, 144, 60, 0, 0, 144, 60);
    const { data } = context.getImageData(0, 0, 144, 60);
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += linear[data[i]] * 0.2126 + linear[data[i + 1]] * 0.7152 + linear[data[i + 2]] * 0.0722;
    return sum / (data.length / 4);
  };
  const patches = [];
  for (const [cut, z] of [["green", 0], ["fairway", 16]]) {
    lab.applyScene(lab.scenes.findIndex(s => s.id === "golf-" + cut));
    lab.setBall(null);
    lab.light.windSpeed = 0;
    lab.clouds.on = false;
    lab.mow.width = 100;
    lab.grass.look.stripes = 1;
    // Keep the entire footprint inside one mower pass. The eye is on
    // the +Z side of the patch. A heading of zero lays blades toward it.
    Object.assign(lab.view, { yaw: 0, fov: 32, x: 0 });
    await new Promise(r => setTimeout(r, 800));
    const samples = [];
    for (let sun = 0; sun < 4; sun++) {
      lab.light.sunElevation = Math.asin(0.13 + 0.28 * sun) * 180 / Math.PI;
      for (let view = 0; view < 5; view++) {
        const y = 0.12 + 0.21 * view;
        Object.assign(lab.view, { eye: y * 0.27, z: z + 0.27 * Math.sqrt(1 - y * y), pitch: -Math.asin(y) });
        const row = [];
        for (let az = 0; az < 9; az++) {
          lab.light.sunAzimuth = Math.acos(az / 4 - 1) * 180 / Math.PI;
          const readings = [];
          for (const heading of [0, 90, 180, 270]) {
            lab.mow.heading = heading;
            readings.push(measure());
          }
          row.push(readings);
        }
        samples.push(row);
      }
    }
    patches.push(samples);
    console.log("Sampled " + cut);
  }
  if (window.__gpuErrors.length) throw new Error(window.__gpuErrors.join("\n"));
  return patches;
}

// Compare matched camera paths with one switch changed. Readback is
// deliberately separate from the lab's timed batches. This runs in-page.
export async function turfMotion() {
  const lab = window.__grassLab;
  await lab.renderer.setAnimationLoop(null);
  const image = document.createElement("canvas");
  image.width = 1280;
  image.height = 512;
  const ctx = image.getContext("2d", { willReadFrequently: true });
  const size = image.width * image.height;
  const comparison = new URLSearchParams(location.search).get("compare");
  const still = comparison === "stillwater";
  const truth = comparison === "truth";
  const course = comparison === "course";
  const filter = comparison === "macro-filter";
  const detail = comparison === "turf-detail";
  const edges = comparison === "mowing-edges";
  const macro = comparison === "macro" || filter || detail || edges;
  const setting = {
    "mowing-edges": "mowingEdges", "turf-detail": "turfDetail", "macro-filter": "motionFilter", macro: "macroRealism", course: "courseScale",
    truth: "groundTruth", stillwater: "stillwater",
  }[comparison] ?? "canopy";
  const frames = Array.from({ length: 3 }, () => new Float32Array(size));
  for (const name of edges ? ["golf-collar"] : ["golf-green", "golf-first-cut"]) {
    const scene = lab.scenes.find(s => s.id === name);
    lab.applyScene(lab.scenes.indexOf(scene));
    await lab.setTurfMaterials("full");
    if (course || macro) {
      lab.setCanopy(true);
      lab.setStillwater(true);
      lab.setGroundTruth(true);
    }
    if (macro) lab.setCourseScale(true);
    if (truth || course || macro) await lab.grass.bakeCanopy(lab.renderer);
    if (document.querySelector("#turf-materials [aria-pressed=true]").textContent !== "Full") throw new Error("Full materials unavailable");
    lab.light.windSpeed = 0;
    lab.clouds.on = false;
    if (edges) {
      lab.setStillwater(true);
      Object.assign(lab.light, { sunAzimuth: 98, sunElevation: 19 });
    }
    const { x, z } = scene.view;
    const paths = {
      side: t => [x - 2 + 4 * t, z, 0.44, -0.74, 0],
      rise: t => [x, z + 1.8 - 3.6 * t, 0.115 * (15 / 0.115) ** (Math.sin(t * Math.PI) ** 2), -1.08, 0.12],
      skim: t => [x - 0.35 + 0.7 * t, z, 0.13 + 0.18 * t, -0.37, -0.12 + 0.24 * t],
    };
    if (macro) {
      lab.setTurfView("macro");
      const cam = { ...lab.view };
      // Ease in and out over a 13 cm tracking move.
      paths.close = t => [cam.x - 0.065 * Math.cos(Math.PI * t), cam.z, cam.eye, cam.pitch, cam.yaw];
      paths.pullback = t => [cam.x, cam.z + 0.32 * t, cam.eye + 0.16 * t, cam.pitch, cam.yaw];
    }
    if (course || macro) paths.fly = t => [x - 14 + 28 * t, z + 42 - 52 * t, 14, -0.64, 0.24];
    if (edges) {
      paths.fly = t => [6 + 10 * t, 2, 8, -1.35, 0.14];
      paths.along = t => [10 + 0.14 * t, t, 0.26, -0.55, 0.14];
    }
    for (const [path, pose] of Object.entries(paths)) {
      for (const enabled of [false, true]) {
        if (macro) {
          lab.setMacroRealism(filter || detail || edges || enabled);
          if (edges) lab.setMowingEdges(enabled);
          if (detail) lab.grass.look.turfDetail = enabled;
          lab.grass.look.motionFilter = !filter || enabled;
        } else if (course) lab.setCourseScale(enabled);
        else if (truth) lab.setGroundTruth(enabled);
        else if (still) lab.setStillwater(enabled);
        else lab.setCanopy(enabled);
        if (lab.grass.look[setting] !== enabled || ((filter || detail) && !lab.grass.look.macroRealism)) {
          throw new Error("Comparison mode unavailable for " + setting);
        }
        const steps = path === "rise" || path === "fly" ? 144 : 64;
        let total = 0, peak = 0, peakFrame = 0, jumps = 0;
        for (let i = 0; i <= steps; i++) {
          const [x, z, eye, pitch, yaw] = pose(i / steps);
          Object.assign(lab.view, { x, z, eye, pitch, yaw, fov: 47 });
          lab.frame(i === 0 ? 13 : 1, 0);
          ctx.drawImage(lab.renderer.domElement, 0, -208);
          const rgba = ctx.getImageData(0, 0, image.width, image.height).data;
          const now = frames[i % 3], last = frames[(i + 2) % 3], prior = frames[(i + 1) % 3];
          let field = 0;
          for (let j = 0; j < size; j++) {
            const k = 4 * j;
            now[j] = rgba[k] * 0.2126 + rgba[k + 1] * 0.7152 + rgba[k + 2] * 0.0722;
            if (i < 2) continue;
            const delta = now[j] - 2 * last[j] + prior[j];
            total += Math.abs(delta);
            if (Math.abs(delta) > 24) jumps++;
            field += delta;
          }
          if (Math.abs(field) / size > peak) {
            peak = Math.abs(field) / size;
            peakFrame = i;
          }
        }
        console.log(name, path, enabled ? "on" : "off", "pixel", (total / (size * (steps - 1))).toFixed(2), "jumps %", (100 * jumps / (size * (steps - 1))).toFixed(2), "field peak", peak.toFixed(2), "at frame", peakFrame);
        if (macro && path === "close" && enabled) {
          // Compare the end of the move with the same pose from a cold history.
          const settle = () => {
            lab.frame(18, 0);
            ctx.drawImage(lab.renderer.domElement, 0, -208);
            return ctx.getImageData(0, 0, image.width, image.height).data;
          };
          const tracked = settle();
          lab.setMacroRealism(true); // resets Stillwater
          const fresh = settle();
          let error = 0;
          for (let j = 1; j < tracked.length; j += 4) error += Math.abs(tracked[j] - fresh[j]);
          console.log(name, "stopped green-channel MAE", (error / size).toFixed(4));
          if (error / size > 1) throw new Error("Close tracking left a persistent image after 18 frames");
        }
        if (window.__gpuErrors.length) throw new Error(window.__gpuErrors.join("\n"));
      }
    }
  }
}

// Separate the mean from the two signed coefficients of the first
// harmonic of mower direction. Normalise within each sun/view slice
// to keep the host's exposure, sun tint and species colour independent.
export function canopyTable(patches) {
  const table = [];
  for (let i = 0; i < 20; i++) {
    const values = Array.from({ length: 9 }, () => [0, 0, 0]);
    for (const patch of patches) {
      const row = patch[i];
      const mean = row.flat().reduce((a, b) => a + b, 0) / 36;
      if (!(mean > 0)) throw new Error("Empty canopy sample");
      row.forEach(([a, b, c, d], j) => {
        const sum = a + b + c + d;
        if (!(sum > 0 && Number.isFinite(sum))) throw new Error("Invalid canopy direction");
        values[j][0] += (sum / (4 * mean) - 1) / patches.length;
        values[j][1] += 2 * (a - c) / sum / patches.length;
        if (j > 0 && j < 8) values[j][2] += 2 * (b - d) / sum / patches.length;
      });
    }
    // Each byte spans -0.5..+0.496, with 128 exactly neutral.
    table.push(values.flat().map(v => Math.min(255, Math.max(0, Math.round(v * 256) + 128))));
  }
  return "// Generated by tools/canopy.mjs. Rows: sun then eye elevation. Columns: relative azimuth cosine.\n" +
    "export const CANOPY_TABLE = new Uint8Array([\n" + table.map(row => "  " + row.join(", ") + ",").join("\n") + "\n]);\n";
}
