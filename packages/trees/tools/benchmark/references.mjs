// Studio reference annotations in 480 × 270 display coordinates. The polyline
// is a ceiling on the foreground near distant trees, grass and cast shadows.
// Only the obscured *lower* edge needs tracing. The crown itself is segmented
// from sky. Boxes are independent visual checks, never inputs to the segmenter.
// Background samples are the horizon start and a maximum ground-region luma.
export const landmarks = {
  "oak-tee.avif": {
    box:[23,17,465,245], ground:[170,98],
    floor:[[0,170],[22,170],[29,201],[82,208],[151,203],[216,216],[219,245],[257,245],[252,215],[318,221],[404,225],[467,220],[470,170],[480,170]],
  },
  "oak-bare-tee.avif": {
    box:[29,19,442,247], ground:[226,108],
    floor:[[0,226],[225,226],[215,247],[264,247],[251,226],[480,226]],
  },
  "stone-pine-tee.avif": {
    box:[62,30,417,234], ground:[157,120],
    floor:[[0,140],[62,140],[93,166],[149,172],[201,174],[226,197],[230,234],[252,234],[251,196],[279,173],[329,177],[403,162],[421,143],[480,143]],
  },
  "hawthorn-tee.avif": {
    box:[167,77,313,203], ground:[181,86],
    floor:[[0,181],[227,181],[230,203],[246,203],[242,181],[480,181]],
  },
  "hawthorn-bare-tee.avif": {
    box:[169,82,311,203], ground:[181,86],
    floor:[[0,181],[227,181],[230,203],[246,203],[242,181],[480,181]],
  },
  "western-hemlock-tee.avif": {
    box:[177,22,304,238], ground:[222,130],
    floor:[[0,222],[232,222],[233,238],[248,238],[246,222],[480,222]],
  },
  "blackthorn-tee.avif": {
    box:[174,112,307,198], ground:[173,78],
    floor:[[0,173],[171,173],[180,188],[214,198],[263,198],[290,191],[307,180],[311,173],[480,173]],
  },
  "blackthorn-bare-tee.avif": {
    box:[176,111,303,198], ground:[173,72],
    floor:[[0,173],[174,173],[191,190],[216,198],[257,198],[284,188],[306,173],[480,173]],
  },
  "spruce-tee.avif": {
    box:[164,13,313,242], ground:[214,108],
    floor:[[0,214],[168,214],[180,229],[233,231],[236,242],[249,242],[246,232],[298,228],[309,214],[480,214]],
  },
};

export function annotatedFrame(file, frame) {
  const a=landmarks[file];
  if (!a) return null;
  const {width:w,height:h}=frame;
  if (Math.abs(w/h-16/9)>.03) throw Error("Reference framing changed for "+file);
  const bottom=new Float32Array(w);
  let j=1;
  for (let x=0;x<w;x++) {
    const u=480*x/w;
    while (a.floor[j][0]<u) j++;
    const [x0,y0]=a.floor[j-1], [x1,y1]=a.floor[j];
    bottom[x]=(y0+(u-x0)*(y1-y0)/(x1-x0))*h/270;
  }
  return {bottom,horizon:a.ground[0]*h/270,limit:a.ground[1]};
}
