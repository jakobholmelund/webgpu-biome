// Distances use the same fixed units for every species. Each scale below
// specifies the discrepancy that costs half the similarity in that feature.
export const scales = {
  outline: {ratio:.18, widths:.19, base:.16, shoulder:.18, taper:.18},
  wood: {widths:.20, crossings:5, thickness:.017, lowerSpread:.22},
  foliage: {mass:.025, chord:.085, texture:.145, layering:.085},
  gaps: {holes:.18, large:.14, sky:.23},
  light: {shadow:.11, median:.14, contrast:.20, under:.15, underContrast:.20},
};
export const mean = a => a.reduce((s,v)=>s+v,0)/a.length;
export function quantile(a,q) {
  if (!a.length) return null;
  const b = [...a].sort((x,y)=>x-y);
  const i = (b.length-1)*q;
  return b[Math.floor(i)]+(i%1)*(b[Math.ceil(i)]-b[Math.floor(i)]);
}
const bands = (a,n) => Array.from({length:n},(_,i)=>mean(a.slice(i*a.length/n,(i+1)*a.length/n)));
const H=160;

// Area resampling keeps the subpixel contribution of fine twigs when the
// source image is much larger than the common grid. Never stretch to a box.
function raster(mask,w,b) {
  const scale=H/b.height, W=Math.ceil(b.width*scale);
  const grid=new Float32Array(W*H);
  for(let y=0;y<b.height;y++) {
    const y0=y*scale, y1=Math.min(H,(y+1)*scale);
    for(let x=0;x<b.width;x++) {
      if(!mask[(y+b.y0)*w+x+b.x0]) continue;
      const x0=x*scale,x1=(x+1)*scale;
      for(let j=Math.floor(y0);j<y1;j++)
        for(let i=Math.floor(x0);i<x1;i++)
          grid[j*W+i]+=(Math.min(j+1,y1)-Math.max(j,y0))*(Math.min(i+1,x1)-Math.max(i,x0));
    }
  }
  return {W,grid};
}

export function profile(mask,w,b) {
  if (!b || b.clipped || b.height<96 || b.width/b.height>8) return null;
  const {W,grid}=raster(mask,w,b);
  const span=[], counts=[], runs=[], left=[], right=[], chords=[], thickness=[];
  // Index zero is the tip. Keep row widths in units of whole-tree height.
  for (let y=0;y<H;y++) {
    let first=W, last=-1, n=0, pieces=0, run=0;
    for(let x=0;x<=W;x++) {
      if(x<W && grid[y*W+x]>=.45) {
        first=Math.min(x,first); last=x; n++; run++;
      } else if(run) {
        pieces++;
        chords.push(run/H);
        if(y>=H*.3 && y<H*.85) thickness.push(run/H);
        run=0;
      }
    }
    counts.push(n); runs.push(pieces); left.push(first); right.push(last);
    span.push(Math.max(0,last-first+1)/H);
  }
  const peak=Math.max(...span), total=counts.reduce((s,x)=>s+x,0);
  if (!peak || !total) return null;
  const end=span.findLastIndex(v=>v>=peak*.25);
  // Bridge concavities only where foreground exists both above and below,
  // so a gap between two whorls counts but sky beside a clear trunk does not.
  let slots=0, holes=0, large=0, texture=0, samples=0, layering=0;
  for (let y=0;y<=end;y++) {
    const l=Math.max(Math.min(...left.slice(0,y+1)),Math.min(...left.slice(y,end+1)));
    const r=Math.min(Math.max(...right.slice(0,y+1)),Math.max(...right.slice(y,end+1)));
    let gap=0;
    for(let x=l;x<=r+1;x++) {
      if(x<=r) slots++;
      if(x<=r && grid[y*W+x]<.45) { gap++; holes++; }
      else { if(gap>=H*.05) large+=gap; gap=0; }
      if(x+4<=r) {
        texture+=Math.abs(grid[y*W+x]-grid[y*W+x+4]);
        samples++;
      }
    }
    layering+=Math.abs(counts[y]-mean(counts.slice(Math.max(0,y-8),Math.min(end+1,y+9))))/(peak*H);
  }
  return {
    ratio:b.ratio, widths:bands(span,20), base:1-(end+1)/H,
    shoulder:mean(span.slice(24,56))/peak, taper:mean(span.slice(0,24))/peak,
    mass:bands(counts,10).map(x=>x*H/10/total),
    chord:quantile(chords,.90), texture:texture/Math.max(1,samples), layering:layering/(end+1),
    holes:holes/slots, large:large/slots, crossings:bands(runs,10),
    thickness:quantile(thickness,.9), lowerSpread:mean(span.slice(88,136)),
  };
}

// Interior sRGB luma only. Edge pixels on the key are mixtures with magenta.
// Use the same one-pixel erosion on both sources. This is an appearance
// diagnostic, not a measurement of the optical properties of real needles.
export function lighting({data,width:w},mask) {
  const hist=new Uint32Array(256);
  let count=0;
  for(let i=w+1;i<mask.length-w-1;i++) {
    if(!mask[i]||!mask[i-w]||!mask[i+w]||!mask[i-1]||!mask[i+1]||i%w===0||i%w===w-1) continue;
    const j=i*4;
    hist[Math.round(.213*data[j]+.715*data[j+1]+.072*data[j+2])]++;
    count++;
  }
  if(count<128) return null;
  function at(q) {
    let n=0;
    for(let i=0;i<256;i++) if((n+=hist[i])>=q*count) return i/255;
  }
  return {shadow:at(.1),median:at(.5),contrast:at(.9)-at(.1)};
}

export function features(frames) {
  const side=frames.side, up=frames.up;
  if (!side?.profile && !frames.wood?.profile) return {};
  const light=side?.light && up?.light && {...side.light,under:up.light.median,underContrast:up.light.contrast};
  return {outline:side?.profile,foliage:side?.profile,wood:frames.wood?.profile,
    gaps:side?.profile && up?.box && {...side.profile,sky:1-up.box.n/(up.width*up.height)},light};
}

export function compare(render,ref) {
  const a=features(render), b=features(ref);
  const scores={},terms={};
  for(const [axis,weights] of Object.entries(scales)) {
    const values={};
    let valid=true;
    for(const [k,unit] of Object.entries(weights)) {
      const x=[a[axis]?.[k]].flat(), y=[b[axis]?.[k]].flat();
      if(!x.length || x.length!==y.length || ![...x,...y].every(Number.isFinite)) {valid=false;break;}
      values[k]=mean(x.map((v,i)=>Math.abs(v-y[i])))/unit;
    }
    scores[axis]=valid ? 100*2**(-mean(Object.values(values))) : null;
    terms[axis]=valid ? values : null;
  }
  return {scores,terms};
}
