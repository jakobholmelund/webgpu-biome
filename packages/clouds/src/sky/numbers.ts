// One named table for all frame numbers in `extra` (`extra.e[0..47]`, 192 floats).
// No bare index for Steps 7 & 8 outside this file; every slot is audited against Step 6 (`e[9].y` = sunSpread, `e[36..37]` = lightning, `e[40..43]` = storm faces).

/** Total number of vec4 rows in `extra` for domes skies (towers skies still use 20). */
export const EXTRA_LONG = 48;

/** Angular radius of the solar disc in radians (~0.268 deg). */
export const SUN_WIDE = 0.004675;

/** Float offsets into `extraF32` (4 floats per vec4 row). */
export const AT = Object.freeze({
  // Rows 0..19 (visible to LUTs, resolve, gather, shafts, march)
  faceLeft: 36,     // e[9].x  (existing)
  sunSpread: 37,    // e[9].y  (existing Step 6 SUN_THROUGH_WGSL)
  haze: 38,         // e[9].z  extra haze extinction per km over the air's own (0 default)
  eye: 39,          // e[9].w  eye adaptation gain (1 default for domes, 0 for towers)
  trueSun: 44,      // e[11].xyz true sun direction
  moonShare: 47,    // e[11].w 0 by day, 1 when key light is moon
  keyOver: 48,      // e[12].xyz key light rgb over the air beside the sun's (with night tint)
  nightGlow: 51,    // e[12].w night airglow floor (0 by day)
  moonDir: 52,      // e[13].xyz moon direction
  eyeHigh: 55,      // e[13].w (existing)
  eyeRatio: 56,     // e[14].x eye_now / eye_history (1 default)
  shafts: 57,       // e[14].y shafts strength 0..1 (0 default)
  eyeXZ: 58,        // e[14].zw (existing)
  // Rows 20..47 (domes skies only)
  hazeGiven: 107,   // e[26].w 1 when explicit visibility was given (turns off grey-sky duplicate haze)
  lightFollow: 110, // e[27].z 0..1 smooth temporal tracking during moving dusk/night lighting (0 by day & steady/true-clock)
  sunOver: 152,     // e[38].xyz sun strength + night tint for two-light sky bake
  duskW: 155,       // e[38].w smoothstep(15 deg, 8 deg, trueSunDeg) when night enabled, else 0
  moonOver: 156,    // e[39].xyz moon strength + night tint for two-light sky bake
  moonSize: 159,    // e[39].w moon angular size multiplier (1 default)
  townGlow: 176,    // e[44].xyz town light rgb added to landMean (0 default)
  lowWayMix: 179,   // e[44].w blend from high sunway volume to low sunway volume (0 above 3.5 deg, 1 below 2.5 deg)
  lowSun: 180,      // e[45].xyz low-sun volume ray direction
  lowRowMin: 183,   // e[45].w low-sun volume h0 lower bound (m)
  lowHeading: 184,  // e[46].xy low-sun volume horizontal heading
  lowOffset: 186,   // e[46].zw eye + wind minus low-sun volume middle (m)
  lowReach: 188,    // e[47].x low-sun volume half-reach (m, 32000)
  lowRowSpan: 189,  // e[47].y low-sun volume h0 span (m)
  lowSunTan: 190,   // e[47].z tan(sun elevation) for low-sun volume (clamped)
  lowWayOn: 191,    // e[47].w 1 when low-sun volume is active, 0 otherwise
} as const);

/** WGSL expressions for each slot in `AT`. */
export const NUM = Object.freeze({
  faceLeft: "extra.e[9].x",
  sunSpread: "extra.e[9].y",
  haze: "extra.e[9].z",
  eye: "extra.e[9].w",
  trueSun: "extra.e[11].xyz",
  moonShare: "extra.e[11].w",
  keyOver: "extra.e[12].xyz",
  nightGlow: "extra.e[12].w",
  moonDir: "extra.e[13].xyz",
  eyeHigh: "extra.e[13].w",
  eyeRatio: "extra.e[14].x",
  shafts: "extra.e[14].y",
  eyeXZ: "extra.e[14].zw",
  hazeGiven: "extra.e[26].w",
  lightFollow: "extra.e[27].z",
  sunOver: "extra.e[38].xyz",
  duskW: "extra.e[38].w",
  moonOver: "extra.e[39].xyz",
  moonSize: "extra.e[39].w",
  townGlow: "extra.e[44].xyz",
  lowWayMix: "extra.e[44].w",
  lowSun: "extra.e[45].xyz",
  lowRowMin: "extra.e[45].w",
  lowHeading: "extra.e[46].xy",
  lowOffset: "extra.e[46].zw",
  lowReach: "extra.e[47].x",
  lowRowSpan: "extra.e[47].y",
  lowSunTan: "extra.e[47].z",
  lowWayOn: "extra.e[47].w",
} as const);

/**
 * Full map of all occupied float ranges in `extra` (for unit tests verifying zero overlap).
 * Every range is `[start, end)` in floats.
 */
export const EXTRA_SLOTS: Readonly<Record<string, readonly [number, number]>> = Object.freeze({
  res: [0, 4],
  bayerAndFrame: [4, 7],
  bsmZOffset: [7, 8],
  bsmRightAndHalf: [8, 12],
  bsmUpAndHalfV: [12, 16],
  bsmShadowDirAndMid: [16, 20],
  fluid: [20, 24],
  groundAlbedoAndOzone: [24, 28],
  airScales: [28, 32],
  windLeanAndFibre: [32, 36],
  faceLeft: [36, 37],
  sunSpread: [37, 38],
  haze: [38, 39],
  eye: [39, 40],
  landAndCloudLight: [40, 44],
  trueSun: [44, 47],
  moonShare: [47, 48],
  keyOver: [48, 51],
  nightGlow: [51, 52],
  moonDir: [52, 55],
  eyeHigh: [55, 56],
  eyeRatio: [56, 57],
  shafts: [57, 58],
  eyeXZ: [58, 60],
  motionClouds: [60, 64],
  motionIceAndHidden: [64, 68],
  sunWaySun: [68, 72],
  sunWayHeadingOffset: [72, 76],
  sunWayLies: [76, 80],
  kind: [80, 106],
  stormCount: [106, 107],
  hazeGiven: [107, 108],
  stormAhead: [108, 110],
  lightFollow: [110, 111],
  storms: [112, 128],
  middle: [128, 132],
  ice: [132, 136],
  grey: [136, 142],
  rows: [142, 143],
  swells: [143, 144],
  flash: [144, 152],
  sunOver: [152, 155],
  duskW: [155, 156],
  moonOver: [156, 159],
  moonSize: [159, 160],
  stormFaces: [160, 176],
  townGlow: [176, 179],
  lowWayMix: [179, 180],
  lowSun: [180, 183],
  lowRowMin: [183, 184],
  lowHeading: [184, 186],
  lowOffset: [186, 188],
  lowReach: [188, 189],
  lowRowSpan: [189, 190],
  lowSunTan: [190, 191],
  lowWayOn: [191, 192],
});

/**
 * Fixed WGSL head for local-height & Earth-shadow transmittance (`sunAtPlace`) shared by Package 3, Package 4, and `lab/reference.ts`.
 * Included only in domes/anywhere shaders so towers keeps its byte-identical shader text.
 */
export const SUN_AT_PLACE_WGSL = /* wgsl */ `
const SUN_WIDE: f32 = ${SUN_WIDE};
/** Transmittance to the key light at l (m, y over sea at eye, xz from eye). w: 0 by day (matches flat lookup), 1 at dusk/night. */
fn sunAtPlace(l: vec3<f32>, flatKm: f32, w: f32) -> vec3<f32> {
  let r = RG_KM + mix(flatKm, max(l.y + dot(l.xz, l.xz) / (2.0 * R_EARTH), 0.0) * 0.001, w);
  let key = uni.u[7].xyz;
  let mu = mix(key.y, (key.y * (R_EARTH + l.y) + dot(key.xz, l.xz)) / (r * 1000.0), w);
  let s = RG_KM / max(r, RG_KM);
  let edge = -sqrt(max(1.0 - s * s, 0.0));
  let seen = smoothstep(-s * SUN_WIDE, s * SUN_WIDE, mu - edge);
  return textureSampleLevel(transLutTex, linClampSampler, transmittanceUV(r, max(mu, edge)), 0.0).rgb * mix(1.0, seen, w);
}
`;

/** Extra haze optical depth between two altitudes (km) over distance `farKm`, matching `sampleMedium` scale height 1.2 km. */
export const HAZE_TAU_WGSL = /* wgsl */ `
fn hazeTau(aKm: f32, bKm: f32, farKm: f32) -> f32 {
  let hz = ${NUM.haze};
  if (hz <= 0.0) { return 0.0; }
  let a = max(aKm, 0.0);
  let b = max(bKm, 0.0);
  let mean = select(1.2 * (exp(-a / 1.2) - exp(-b / 1.2)) / (b - a), exp(-(a + b) / 2.4), abs(a - b) < 0.02);
  return hz * mean * farKm;
}
`;
