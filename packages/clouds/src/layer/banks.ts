// An optional arrangement of cumulus lobes in the moving weather field.
// Dimensions in metres. X,Z relative to the cloud cache, Y above sea level.
export type CloudBillow = readonly [x:number, y:number, z:number, radius:number, rise:number];
export const BANK_SIZE = 256, BANK_LEVELS = 48, BANK_EXTENT = 36000;
export const CLOUD_BASE = 1800, CLOUD_TOP = 4750;

// Rasterise the large volumes once. Blend overlapping domes and flatten
// their common base. Live plumes and cellular erosion supply the edges.
export function bakeCloudBanks(billows: readonly CloudBillow[]) {
  const n = BANK_SIZE, levels = BANK_LEVELS;
  const data = new Uint8Array(n*n*levels);
  const metre = n/BANK_EXTENT, vertical = levels/(CLOUD_TOP-CLOUD_BASE);
  for (const [x,y,z,r,h] of billows) {
    if (!(r>0 && h>0) || ![x,y,z,r,h].every(Number.isFinite)) throw new RangeError("Invalid cloud billow");
    const u = x*metre+n/2-0.5, v = z*metre+n/2-0.5, w = (y-CLOUD_BASE)*vertical-0.5;
    const a = r*metre, b = h*vertical;
    for (let k=Math.max(0,Math.ceil(w-b*1.4));k<=Math.min(levels-1,w+b*1.4);k++) {
      const dy = (k-w)/b;
      for (let j=Math.max(0,Math.ceil(v-a*1.4));j<=Math.min(n-1,v+a*1.4);j++) {
        const dz = (j-v)/a;
        for (let i=Math.max(0,Math.ceil(u-a*1.4));i<=Math.min(n-1,u+a*1.4);i++) {
          const dx = (i-u)/a;
          const d = Math.sqrt(dx*dx+dz*dz+dy*dy);
          const p = (k*n+j)*n+i;
          const density = Math.max(0,Math.min(1,1.84-1.34*d));
          const old = data[p]/255;
          const join = Math.max(0,1-Math.abs(old-density)*4);
          data[p] = Math.round(255*Math.min(1,Math.max(old,density)+0.063*join*join*Math.min(1,old*4,density*4)));
        }
      }
    }
  }
  return data;
}
