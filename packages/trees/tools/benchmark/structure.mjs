import { growCambiumTree } from "../../src/index.ts";
import { measure,variantFor } from "../calibration/metrics.mjs";
import { quantile } from "./profile.mjs";

// True topology is available only for generated trees. Treat each leader
// system independently, allowing a species to have several root collars.
export function hierarchy(tree) {
  const s=tree.skeleton, highest=new Uint16Array(s.count), ties=new Uint16Array(s.count);
  const heights=[];
  let order=0;
  for(let i=s.count-1;i>=0;i--) {
    if(tree.nodeState && tree.nodeState[i]!==1) continue;
    const rank=highest[i] ? highest[i]+Number(ties[i]>1) : 1;
    order=Math.max(order,rank);
    const p=s.parent[i];
    if (p<0) continue;
    if(rank>highest[p]) { highest[p]=rank; ties[p]=1; }
    else if(rank===highest[p]) ties[p]++;
    if(s.order[i]>s.order[p] && s.radius[i]>=.003*tree.size.height) heights.push(s.y[p]/tree.size.height);
  }
  return {order,branchQ25:quantile(heights,.25),branchQ50:quantile(heights,.50),branchQ75:quantile(heights,.75)};
}

export function structure(sp,dna,seed,onGrowthYear) {
  const variant=variantFor(sp,seed);
  const tree=growCambiumTree({...sp,dna},variant.size,variant.seed,undefined,{onGrowthYear});
  const {spread,dbh,start,bend,daughter,forks,nodes,tips,clumps,clump,base}=measure(tree);
  return {spread,dbh,start,bend,daughter,forks,nodes,tips,clumps,clump,base,...hierarchy(tree),...branchTurns(tree)};
}

// Follow the thickest live continuation at a fork, starting a separate
// path for every daughter. Sample by distance, not by internode count.
// At 18 m the steps are 0.4, 0.8 and 1.6 m. A missing path has no score.
export function branchTurns(tree, height=tree.size.height) {
  if (!(height>0 && Number.isFinite(height))) throw new RangeError("Invalid height");
  const s=tree.skeleton, next=new Int32Array(s.count).fill(-1);
  const live=i=>!tree.nodeState || tree.nodeState[i]===1;
  for(let i=1;i<s.count;i++) {
    const p=s.parent[i];
    if(p<0 || !live(p) || !live(i) || !s.order[i]) continue;
    if(next[p]<0 || s.radius[i]>s.radius[next[p]]) next[p]=i;
  }
  const turns={};
  for(const [key,factor] of [["Short",1],["Medium",2],["Long",4]]) {
    const step=height*factor/45, total=[0,0], count=[0,0];
    for(let first=1;first<s.count;first++) {
      const root=s.parent[first];
      if(root<0 || !live(root) || !live(first) || !s.order[first] || s.radius[first]<height/400) continue;
      const group=Number(s.order[root]>0);
      if(group && next[root]===first) continue;
      let x=s.x[root], y=s.y[root], z=s.z[root], remaining=step;
      let ux=0, uy=0, uz=0, previous=0;
      for(let i=first;i>=0 && s.radius[i]>=height/600;i=next[i]) {
        const p=s.parent[i], dx=s.x[i]-s.x[p], dy=s.y[i]-s.y[p], dz=s.z[i]-s.z[p];
        const length=Math.hypot(dx,dy,dz);
        for(;remaining<=length && length>0;remaining+=step) {
          const t=remaining/length;
          const px=s.x[p]+t*dx, py=s.y[p]+t*dy, pz=s.z[p]+t*dz;
          const vx=px-x, vy=py-y, vz=pz-z, chord=Math.hypot(vx,vy,vz);
          if(previous>0 && chord>0) {
            const dot=(ux*vx+uy*vy+uz*vz)/(previous*chord);
            total[group]+=Math.acos(Math.max(-1,Math.min(1,dot)))*180/Math.PI;
            count[group]++;
          }
          x=px; y=py; z=pz;
          ux=vx; uy=vy; uz=vz; previous=chord;
        }
        remaining-=length;
      }
    }
    turns["primary"+key]=count[0]?total[0]/count[0]:null;
    turns["daughter"+key]=count[1]?total[1]/count[1]:null;
  }
  return turns;
}
