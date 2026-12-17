import { annotatedFrame } from "./references.mjs";

// Only the isolated pass uses the colour key. Never infer tree pixels from
// grass colour in a beauty render. Key strength also rejects blended edges.
export function isolate(frame, file=null, under=false, threshold=0) {
  const {width:w,height:h,data}=frame;
  const mask=new Uint8Array(w*h);
  const region=file && !under ? annotatedFrame(file,frame) : null;
  if (file && !under && !region) return null;
  // Removing the terrain exposes the buried end of the trunk. Project its
  // root at the origin into these centred, upright gallery cameras.
  let bottom=h;
  if (!file && !under && frame.shot) {
    const {eye:[x,y,z],target,fov}=frame.shot;
    const d=Math.hypot(x,z);
    const angle=Math.atan2(y,d)+Math.atan2(target[1]-y,d);
    bottom=Math.round(h*.5*(1+Math.tan(angle)/Math.tan(fov*Math.PI/360)));
  }
  for (let y=0,i=0;y<Math.min(bottom,h);y++) {
    for (let x=0;x<w;x++,i++) {
      const r=data[i*4],g=data[i*4+1],b=data[i*4+2];
      if(!file) {
        mask[i]=+(Math.min(r,b)-g < 151+threshold);
      } else if (!region || y<region.bottom[x]) {
        const sky=(b>=g-5 && b>r+3 && b>108+threshold) || Math.min(r,g,b)>172+threshold;
        const ground=region && y>=region.horizon && .213*r+.715*g+.072*b>region.limit+threshold;
        mask[i]=+(!sky && !ground);
      }
    }
  }
  return mask;
}

export function bounds(mask,w) {
  const h=mask.length/w;
  let x0=w,x1=-1,y0=h,y1=-1,n=0;
  for(let i=0;i<mask.length;i++) if(mask[i]){
    const x=i%w,y=(i/w)|0;
    x0=Math.min(x0,x);x1=Math.max(x1,x);
    y0=Math.min(y0,y);y1=Math.max(y1,y);n++;
  }
  if (!n) return null;
  const height=y1-y0+1,width=x1-x0+1;
  return {x0,y0,x1,y1,height,width,n,ratio:width/(2*height),
    clipped:x0===0||y0===0||x1===w-1||y1===h-1};
}
