import { crownCoverage } from "../../lab/foliage.ts";

// Approximate the native shoot layer at middle distance. Use the 60 m
// stride and scale from engine.ts. A disk at the middle of a spray is a
// proxy only. The gallery checks actual rasterised pixels independently.
export function shootCoverage(t, height) {
  const lines = 128, width = 4 * lines, rows = 2 * lines;
  const mask = new Uint8Array(width * rows);
  const scale = lines / height;
  let cover = 0, bridge = 0, footprint = 0, sprayArea = 0, maxTwigScale = 0, sumTwigScale = 0;
  for (let i = 0; i < t.count; i++) {
    const sc = t.scale[i];
    sprayArea += (sc / height) ** 2;
    if (sc > maxTwigScale) maxTwigScale = sc;
    sumTwigScale += sc;
  }
  const meanTwigScale = t.count > 0 ? +(sumTwigScale / t.count).toFixed(3) : 0;
  maxTwigScale = +maxTwigScale.toFixed(3);
  for (let view = 0; view < 4; view++) {
    const theta = view * Math.PI / 4;
    const cos = Math.cos(theta), sin = Math.sin(theta);
    mask.fill(0);
    for (let i = 0; i < t.count; i += 4) {
      const reach = t.scale[i] * 1.56;
      const cx = width/2 + scale * ((t.x[i]+.4*reach*t.dx[i])*cos + (t.z[i]+.4*reach*t.dz[i])*sin);
      const cy = lines/2 + scale * (t.y[i]+.4*reach*t.dy[i]);
      const r = Math.max(.6, .21 * reach * scale);
      for (let y = Math.max(0,Math.ceil(cy-r)); y <= Math.min(rows-1,Math.floor(cy+r)); y++) {
        const w = Math.sqrt(Math.max(0,r*r-(cy-y)**2));
        const a = Math.max(0,Math.ceil(cx-w)), b = Math.min(width,Math.floor(cx+w)+1);
        if (b > a) mask.fill(1,y*width+a,y*width+b);
      }
    }
    const profile = crownCoverage(mask,width);
    cover += profile.cover / 4;
    bridge += profile.bridge / 4;
    footprint += profile.pixels / (4 * lines * lines);
  }
  return {cover,bridge,footprint,sprayArea,shoots:t.count,maxTwigScale,meanTwigScale};
}

// Use paired views only. An edge-clipped mask disqualifies both sides of
// that seed, so a wider trial cannot silently drop a weak baseline.
export function renderedCsv(reports) {
  const rows = [["species","changed","view","matched_seeds","cover_before","cover_after",
    "bridge_before","bridge_after","profile_before","profile_after","squared_scale_ratio",
    "banding_before","banding_after","under_pairs","under_median_before","under_median_after","under_dark_before","under_dark_after"]];
  const average = a => a.length && a.every(Number.isFinite) ? (a.reduce((s,x)=>s+x,0)/a.length).toFixed(4) : "";
  for (const r of reports) {
    const pairs = r.review.pairs;
    const under = pairs.filter(p=>p.before.shots.underMask?.profile && p.after.shots.underMask?.profile);
    const means = (list,fn) => ["before","after"].map(key=>average(list.map(p=>fn(p[key]))));
    for (const view of ["sprays","distantSprays"]) {
      const valid = pairs.filter(p=>p.before.shots[view]?.coverage && p.after.shots[view]?.coverage);
      rows.push(['"'+r.name.replaceAll('"','""')+'"',r.before.code!==r.after.code,view,valid.length,
        ...means(valid,s=>s.shots[view].coverage.cover),...means(valid,s=>s.shots[view].coverage.bridge),
        ...means(pairs,s=>s.comparison?.score),
        r.before.metrics.sprayArea ? (r.after.metrics.sprayArea/r.before.metrics.sprayArea).toFixed(2) : "",
        ...means(valid,s=>s.shots[view].profile?.banding),under.length,
        ...means(under,s=>s.shots.underMask.profile.median),...means(under,s=>s.shots.underMask.profile.dark)]);
    }
  }
  return rows.map(row=>row.join(",")).join("\n")+"\n";
}
