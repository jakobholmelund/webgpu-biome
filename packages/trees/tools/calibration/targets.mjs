const cohorts={
 'Spreading crowns':'Oak|Plane|Coast live oak|California sycamore|Red oak|Holm oak|Sweet chestnut',
 'Upright rounded crowns':'Beech|Sugar maple|Sycamore maple|Small-leaved lime|Norway maple|Hornbeam|Southern magnolia|American sweetgum',
 'Open or irregular crowns':'Eucalyptus|Silver birch|Black alder|Ash|Red alder|Aspen|Rowan|Black poplar',
 'Narrow crowns':'Lombardy poplar|Leyland cypress',
 'Hanging and arching branches':'Weeping willow|White willow|Crack willow',
 'Spreading conifers':'Stone pine|Scots pine|Monterey cypress|Monterey pine|Torrey pine|Aleppo pine',
 'Conifers with a central leader':'Spruce|Sitka spruce|Corsican pine|Douglas fir|Western red cedar|Eastern white pine|White spruce|European larch|Western hemlock|Subalpine fir|Canary Island pine',
 'Shrubs and low branching':'Shrub|Hawthorn|Gorse|Sea buckthorn|Elder|Scotch broom|Blackthorn'
};

// Working intervals, not measured botanical constants. These encode the
// open-grown habits in docs/MORPHOLOGY.md and the gallery studies. Targets
// for a particular tree live here, never in the grower or fitness function.
const groups = [
  { cover:[.83,.94], bridge:[.42,.8], stem:[.15,.55], shoulder:[.65,.91], bend:[14,36], lowReach:[.32,.86] },
  { cover:[.83,.95], bridge:[.46,.86], stem:[.3,.82], shoulder:[.65,.9], angle:[28,65] },
  { cover:[.63,.82], bridge:[.24,.68], gap:[.1,.36], shoulder:[.46,.9] },
  { cover:[.8,.94], bridge:[.48,.86], stem:[.7,1], shoulder:[.55,.92] },
  { cover:[.82,.96], bridge:[.42,.85], shoulder:[.62,.95], down:[.15,.9] },
  { cover:[.83,.94], bridge:[.20,.74], shoulder:[.55,.94], angle:[29,80] },
  { cover:[.89,.97], bridge:[.68,.94], stem:[.85,1], shoulder:[.22,.64] },
  { cover:[.82,.94], bridge:[.49,.85], base:[0,.18], shoulder:[.48,.91] },
];
export const pilot = {
  Oak: {
    goal: "Broad, crooked lower limbs carrying a connected middle crown",
    ranges: { stem:[.19,.38], dbh:[.076,.103], start:[.08,.23], angle:[50,87], bend:[18,35],
      lowReach:[.5,.83], mid:[14,25], tips:[5500,7600], daughter:[.56,.82],
      shoulder:[.73,.92], gap:[.04,.14], base:[.045,.18], clump:[.031,.055] },
    protect: { lowReach:.94, mid:.86, tips:.9 },
  },
  "Stone pine": {
    goal: "Clear stem, strong ascending leaders and a broad, shallow umbrella",
    ranges: { base:[.36,.58], shoulder:[.79,.95], stem:[.17,.4], angle:[10,42],
      gap:[.03,.12], daughter:[.62,.9], balance:[.84,1], clump:[.042,.079] },
  },
  Beech: {
    goal: "Low skirt with ascending limbs and a rounded, dense crown",
    ranges: { stem:[.4,.75], base:[.04,.15], angle:[30,50], bend:[9,23],
      shoulder:[.7,.88], gap:[.025,.1], tips:[1050,3200], clump:[.035,.066] },
  },
  Spruce: {
    goal: "Continuous leader and low whorls tapering to a conical tip",
    ranges: { stem:[.94,1], base:[0,.1], shoulder:[.25,.48], balance:[.86,1],
      clump:[.016,.037], gap:[.035,.13], tips:[950,2800] },
    protect: { stem:.97 },
  },
  "Weeping willow": {
    goal: "Heavy arching limbs under long curtains reaching near the ground",
    ranges: { stem:[.14,.3], angle:[36,56], base:[0,.065], shoulder:[.72,.92],
      down:[.66,.93], gap:[.025,.11], clump:[.027,.05] },
    protect: { down:.9 },
  },
};

export function targetFor(sp) {
  const index = Object.values(cohorts).findIndex(names => names.split("|").includes(sp.name));
  const study = pilot[sp.name];
  const width = 2 * sp.crownRadius / sp.height;
  const base = sp.crownBase / sp.height;
  return {
    group: Object.keys(cohorts)[index] ?? "Unclassified",
    goal: study?.goal ?? "Provisional ranges from the growth group and catalogue dimensions",
    provisional: !study,
    ranges: {
      spread:[width * .87, width * 1.1], base:[Math.max(0,base - .11),base + .09],
      balance:[.75,1], gap:[.04,.2], clump:[.018,.09], ...groups[index], ...study?.ranges,
    },
    protect: study?.protect ?? {},
  };
}
