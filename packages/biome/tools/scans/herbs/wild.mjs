// The pictures of the plants of the wild flowers (packages/flora/src/herbs/wild.ts), for ../herbs.mjs. How a piece is written down: see base.mjs.
/** (A pale blue flower is not half clear, though it has much of the magenta behind it: see SOLID in ../herbs.mjs.) */
export const SOLID = { herb_plume_parts: 0.68, herb_wild_cornflower: 0.32, herb_wild_lupin: 0.32, herb_wild_alpine: 0.32, herb_wild_lotus: 0.32 };
/**
 * One ring of a lupin's flowers from the side, put together out of the flower's two pictures as the near shape puts it together (`pea` in flora/src/herbs/wild.ts): each stands
 * at an angle round the stem (degrees, 0 toward the eye) and a little higher or lower than the others (dots of the raw picture). RING: how much of that the cell holds.
 */
const RING = { half: 350, top: 600, low: 945 };
const ring = (flowers) => {
  const { half, top, low } = RING, y = (v) => (v - top) / (low - top), x = (v) => 0.5 + v / (2 * half);
  return [...flowers].sort((a, b) => Math.cos((b[0] * Math.PI) / 180) - Math.cos((a[0] * Math.PI) / 180)).flatMap(([angle, up]) => {
    const s = Math.sin((angle * Math.PI) / 180), c = Math.cos((angle * Math.PI) / 180), light = c > 0 ? 0.86 + 0.14 * c : 0.62, out = [];
    if (Math.abs(s) > 0.6) out.push([[361, 619, 687, 919], [x(s * 12), y(619 - up), x(s * 338), y(919 - up)], light * 0.84]);
    if (Math.abs(c) > 0.3) out.push([[748, 619, 957, 938], [x(s * 154 - Math.abs(c) * 104), y(619 - up), x(s * 154 + Math.abs(c) * 104), y(938 - up)], light * (Math.abs(s) > 0.6 ? 0.9 : 1)]);
    return out;
  });
};
export const SHEETS = {
  wildStems: [
    ["stemPoppy", "herb_wild_stems", 0, [0, 0, 64, 512], { strip: true, cut: [0.3, 0, 0.69, 1] }],
    ["stemCornflower", "herb_wild_stems", 1, [64, 0, 64, 512], { strip: true, tint: [1.05, 1.1, 1] }],
    ["stemFireweed", "herb_wild_stems", 2, [128, 0, 64, 512], { strip: true, tint: [0.95, 1.55, 1.2] }],
    ["stemSunflower", "herb_wild_stems", 3, [192, 0, 64, 512], { strip: true, cut: [0.16, 0, 0.87, 1], tint: [0.96, 1.14, 1.12] }],
    ["stemDaffodil", "herb_wild_stems", 4, [256, 0, 64, 512], { strip: true, tint: [1.2, 1.05, 0.7] }],
    ["stemLotus", "herb_wild_stems", 5, [320, 0, 64, 512], { strip: true }],
    ["stemWool", "herb_wild_stems", 1, [384, 0, 64, 512], { strip: true, tint: [2.3, 1.95, 2.5] }],
    ["stemThrift", "herb_wild_stems", 4, [448, 0, 64, 512], { strip: true, tint: [0.9, 0.62, 0.36] }],
  ],
  wildPoppy: [
    ["poppyPetalA", "herb_wild_poppy1", 1, [0, 0, 256, 256], { tint: [0.84, 0.62, 0.78] }],
    ["poppyPetalB", "herb_wild_poppy1", 2, [256, 0, 256, 256], { tint: [0.84, 0.62, 0.78] }],
    ["poppyFlower", "herb_wild_poppy1", 0, [0, 256, 128, 128], { tint: [0.84, 0.62, 0.78] }],
    ["poppyHeart", "herb_wild_poppy1", 3, [0, 384, 128, 128], {}],
    ["poppyLeafA", "herb_wild_poppy2", 0, [128, 256, 128, 256], {}],
    ["poppyLeafB", "herb_wild_poppy2", 1, [256, 256, 64, 256], {}],
    ["poppyBud", "herb_wild_poppy2", 2, [320, 256, 64, 128], {}],
    ["poppyPod", "herb_wild_poppy2", 3, [384, 256, 64, 128], {}],
    ["poppyPodDry", "herb_wild_poppy2", 4, [448, 256, 64, 128], {}],
  ],
  wildCornflower: [
    ["cornflowerTop", "herb_wild_cornflower", 0, [0, 0, 256, 256], { tint: [0.52, 0.58, 0.95] }],
    ["cornflowerFloret", "herb_wild_cornflower", 4, [256, 0, 128, 256], { tint: [0.52, 0.58, 0.95] }],
    ["cornflowerSide", "herb_wild_cornflower", 1, [0, 256, 256, 256], { tint: [0.68, 0.68, 0.97] }],
    ["cornflowerBud", "herb_wild_cornflower", 3, [256, 256, 64, 256], {}],
    ["cornflowerLeaf", "herb_wild_cornflower", 5, [320, 256, 64, 256], { tint: [1.15, 1.18, 1.25] }],
    ["cornflowerEgg", "herb_wild_cornflower", 1, [384, 256, 128, 128], { cut: [0.327, 0.37, 0.68, 0.74] }],
  ],
  // (The lupin's petals are laid down as plain blue, which its species' colour takes the place of: `petal` in ../herbs.mjs.)
  wildLupin: [
    ["lupinSpire", "herb_wild_lupin", 0, [0, 0, 128, 512], { petal: [2.1, 0.02, 0.92] }],
    ["lupinLeaf", "herb_wild_lupin", 2, [128, 0, 256, 256], {}],
    ["lupinLeaflet", "herb_wild_lupin", 4, [384, 0, 64, 256], {}],
    ["lupinTip", "herb_wild_lupin", 0, [384, 256, 64, 128], { petal: [1.8, 0.15], cut: [0.27, 0, 0.73, 0.2], tint: [0.62, 0.8, 0.4] }], // (its buds are green yet)
    ["lupinBuds", "herb_wild_lupin", 0, [448, 0, 64, 512], { plain: 0.52, tint: [0.4, 0.66, 0.32] }], // (the same spire before it opens: green, and squeezed)
    ["lupinFlowerSide", "herb_wild_lupin", 1, [128, 256, 128, 128], { petal: [1.7, 0.02, 0.4] }],
    ["lupinFlowerFront", "herb_wild_lupin", 3, [256, 256, 128, 128], { petal: [1.7, 0.05, 0.5] }],
    // (One flower that is about to open, off the spire, and the same while it is green; and the pod it becomes, a leaflet's outline in silky grey green.)
    ["lupinBud", "herb_wild_lupin", 0, [128, 384, 64, 64], { petal: [1.8, 0.08], tint: [0.8, 0.96, 0.82], box: [141, 296, 177, 349], within: [[152.6, 297], [162.5, 307.4], [172.5, 324.5], [176, 337.3], [169.6, 345], [159.7, 349], [147.7, 340.1], [141.5, 320.2], [143.5, 307.4], [148.3, 299]] }],
    ["lupinBudGreen", "herb_wild_lupin", 0, [128, 448, 64, 64], { petal: [1.5, 0.45], tint: [0.68, 0.95, 0.36], box: [141, 296, 177, 349], within: [[152.6, 297], [162.5, 307.4], [172.5, 324.5], [176, 337.3], [169.6, 345], [159.7, 349], [147.7, 340.1], [141.5, 320.2], [143.5, 307.4], [148.3, 299]] }],
    ["lupinPod", "herb_wild_lupin", 4, [192, 384, 64, 128], { tint: [1.95, 1.65, 2.6] }],
    // (From a step away a spire is ring over ring of these two, either way round.)
    ["lupinRingA", "herb_wild_lupin", "all", [256, 384, 192, 64], { petal: [1.75, 0.03, 0.65], stamps: ring([[4, 0], [54, 9], [-57, -6], [101, -4], [-96, 8], [152, 12], [-148, 6]]) }],
    ["lupinRingB", "herb_wild_lupin", "all", [256, 448, 192, 64], { petal: [1.75, 0.03, 0.65], stamps: ring([[27, -7], [-24, 6], [80, 7], [-76, -5], [128, 10], [-133, 4], [180, 14]]) }],
  ],
  wildFireweed: [
    ["fireweedSpire", "herb_wild_fireweed", 0, [0, 0, 256, 512], { tint: [0.94, 1, 1.02] }],
    ["fireweedFlower", "herb_wild_fireweed", 1, [256, 0, 128, 128], { tint: [0.92, 0.99, 1.04] }],
    ["fireweedSilk", "herb_wild_fireweed", 2, [384, 0, 128, 256], {}],
    ["fireweedLeaf", "herb_wild_fireweed", 3, [256, 256, 64, 256], { cut: [0.09, 0, 0.91, 1], calm: 0.85, tint: [1.1, 1.22, 0.95] }],
    // (Its sides trimmed: in a narrow leaf every wave of its edge is a tooth. Once more, for afar: there a leaf is a dot or two of its picture, and takes on the colours of those beside it. Here they are green.)
    ["fireweedLeafAfar", "herb_wild_fireweed", 3, [320, 384, 64, 64], { cut: [0.09, 0, 0.91, 1], calm: 0.85, tint: [1.1, 1.22, 0.95] }],
    ["fireweedPod", "herb_wild_fireweed", "all", [320, 448, 64, 64], { axis: [301, 893, 396.5, 748, 10.5], tint: [1.1, 0.66, 1] }],
    ["fireweedBud", "herb_wild_fireweed", "all", [320, 256, 64, 128], { cut: [0.549, 0.608, 0.628, 0.956] }],
    // (Before it flowers: a whole stem with its leaves, and the tuft at its tip.)
    ["fireweedShoot", "herb_wild_shoots", 2, [384, 256, 128, 256], { tint: [0.9, 0.88, 0.66] }],
    ["fireweedTuft", "herb_wild_shoots", 3, [256, 128, 128, 128], { cut: [0.16, 0, 0.84, 0.23], tint: [0.42, 0.5, 0.3] }],
  ],
  wildSunflower: [
    ["sunflowerHead", "herb_wild_sunflower", 1, [0, 0, 256, 256], {}],
    ["sunflowerDisc", "herb_wild_sunflower", 2, [256, 0, 256, 256], {}],
    ["sunflowerLeaf", "herb_wild_sunflower", 5, [0, 256, 256, 256], {}],
    ["sunflowerBack", "herb_wild_sunflower", 4, [256, 256, 128, 128], {}],
    ["sunflowerRayA", "herb_wild_sunflower", 0, [384, 256, 64, 256], {}],
    ["sunflowerRayB", "herb_wild_sunflower", 3, [448, 256, 64, 256], {}],
  ],
  wildBulbs: [
    ["daffodilFront", "herb_wild_bulbs", 5, [0, 0, 256, 256], {}],
    ["daffodilTrumpet", "herb_wild_bulbs", 2, [256, 0, 128, 256], {}],
    ["daffodilTepal", "herb_wild_bulbs", 0, [384, 0, 128, 256], {}],
    ["snowdropFlower", "herb_wild_bulbs", 4, [0, 256, 128, 128], { white: true, cut: [0.29, 0.335, 1, 0.92] }],
    ["snowdropPetal", "herb_wild_bulbs", 1, [256, 256, 128, 256], { white: true }],
    ["snowdropCup", "herb_wild_bulbs", 3, [384, 256, 128, 128], { white: true }],
    // (The dry skin of a bulb and of a bud, thin and finely veined: a petal, dyed.)
    ["bulbSheath", "herb_wild_bulbs", 0, [128, 256, 64, 128], { strip: true, cut: [0, 0.2, 1, 0.75], tint: [0.62, 0.55, 1.1] }],
  ],
  wildLotus: [
    ["lotusLeaf", "herb_wild_lotus", 1, [0, 0, 256, 256], {}],
    ["lotusFlower", "herb_wild_lotus", 3, [256, 0, 256, 256], { tint: [0.95, 1.12, 1.05] }],
    ["lotusPetal", "herb_wild_lotus", 0, [0, 256, 128, 256], { tint: [0.92, 1.3, 1.1] }],
    ["lotusPodTop", "herb_wild_lotus", 2, [128, 256, 128, 128], {}],
    ["lotusPodSide", "herb_wild_lotus", 4, [256, 256, 128, 128], {}],
  ],
  wildShore: [
    ["thriftTop", "herb_wild_shore", 2, [0, 0, 128, 128], {}],
    ["thriftSide", "herb_wild_shore", 0, [128, 0, 128, 128], {}],
    ["thriftTuft", "herb_wild_shore", 4, [256, 0, 256, 256], {}],
    ["marigoldFlower", "herb_wild_shore", 1, [0, 128, 128, 128], {}],
    ["marigoldSide", "herb_wild_shore", 5, [128, 128, 128, 128], {}],
    ["marigoldLeaf", "herb_wild_shore", 3, [0, 256, 256, 256], {}],
    ["stemHorsetail", "herb_wild_horsetail", 0, [256, 256, 64, 256], { strip: true, cut: [0, 0.38, 1, 0.94], tint: [0.5, 0.76, 0.56] }],
    // (The great one's stem is as white as the spring shoot of the small one that bears the cone.)
    ["stemHorsetailPale", "herb_wild_horsetail", 4, [384, 256, 64, 256], { strip: true, cut: [0, 0.5, 1, 0.995], tint: [0.88, 0.98, 0.96] }],
    ["horsetailCone", "herb_wild_horsetail", 4, [320, 256, 64, 128], { cut: [0, 0, 1, 0.46] }],
  ],
  wildYarrow: [
    ["yarrowTop", "herb_wild_yarrow", 0, [0, 0, 128, 128], {}],
    // (Near by its plate is built of these: nine heads that sit together, from above and from the side with their stalks.)
    ["yarrowCluster", "herb_plume_parts", "all", [0, 128, 128, 128], { box: [64, 664, 324, 898] }],
    ["yarrowTuft", "herb_plume_parts", "all", [128, 0, 128, 128], { box: [372, 660, 656, 918] }],
    ["yarrowSide", "herb_wild_yarrow", 2, [256, 0, 128, 128], {}],
    ["yarrowLeaf", "herb_wild_yarrow", 4, [384, 0, 128, 256], { fine: [0.78, 1.32, 0.46] }],
    ["goldenrodPlume", "herb_wild_yarrow", 1, [0, 256, 256, 256], { tint: [0.96, 1.12, 1] }],
    ["goldenrodSpray", "herb_wild_yarrow", 3, [256, 256, 128, 128], {}],
    ["goldenrodLeaf", "herb_wild_yarrow", 5, [448, 256, 64, 256], { tint: [1.6, 1.6, 1.02] }],
    // (Before it flowers, as the fireweed's.)
    ["goldenrodShoot", "herb_wild_shoots", 0, [384, 256, 64, 256], { tint: [1.04, 1.04, 0.76] }],
    ["goldenrodTuft", "herb_wild_shoots", 1, [256, 384, 128, 128], { cut: [0.24, 0, 0.8, 0.165], tint: [0.42, 0.52, 0.26] }],
  ],
  wildAlpine: [
    ["edelweissA", "herb_wild_alpine", 0, [0, 0, 256, 256], { white: true }],
    ["edelweissB", "herb_wild_alpine", 3, [256, 0, 128, 128], { white: true }],
    ["edelweissLeaf", "herb_wild_alpine", 5, [448, 0, 64, 256], { white: true }],
    ["gentianTop", "herb_wild_alpine", 1, [0, 256, 128, 128], {}],
    ["gentianSide", "herb_wild_alpine", 2, [128, 256, 128, 256], {}],
    ["gentianTube", "herb_wild_alpine", 2, [384, 256, 128, 256], { cut: [0.27, 0.1, 0.72, 0.97] }],
    ["gentianLeaf", "herb_wild_alpine", 4, [256, 256, 128, 256], {}],
  ],
};
