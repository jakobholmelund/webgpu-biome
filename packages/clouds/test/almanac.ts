// Printed places of sun and moon, none of them worked out by us.

/**
 * JPL Horizons, read on 30 December 2026 from https://ssd.jpl.nasa.gov/api/horizons.api (ephemeris DE441; CENTER coord@399, SITE_COORD
 * east,north,0; QUANTITIES 4,7,10,20,24; once AIRLESS and once REFRACTED).
 * `sidereal` in hours; `round` in degrees from north over east; `up` without the air's bending, `seen` with it (under the horizon Horizons
 * adds a constant 0.65 degrees, which says nothing); `lit` the moon's lit share.
 */
export const HORIZONS: readonly {
  place: string; north: number; east: number; at: string; sidereal: number;
  sun: { round: number; up: number; seen: number; km: number }; moon: { round: number; up: number; seen: number; km: number; lit: number };
}[] = [
  { place: "Greenwich", north: 51.4779, east: -0.0015, at: "2026-06-21T12:00Z", sidereal: 5.9800014663,
    sun: { round: 179.110641, up: 61.956628, seen: 61.965657, km: 152016139 },
    moon: { round: 93.795466, up: 2.137572, seen: 2.410952, km: 385811, lit: 0.4656 } },
  { place: "Reykjavik", north: 64.15, east: -21.94, at: "2026-06-21T23:50Z", sidereal: 16.3831681455,
    sun: { round: 337.256291, up: -0.281022, seen: 0.244779, km: 152026077 },
    moon: { round: 246.347785, up: 6.872812, seen: 6.998046, km: 388078, lit: 0.5094 } },
  { place: "Tromso", north: 69.65, east: 18.96, at: "2026-05-20T23:00Z", sidereal: 16.1714980498,
    sun: { round: 4.525594, up: -0.150543, seen: 0.354946, km: 151390524 },
    moon: { round: 307.502858, up: 10.898108, seen: 10.981389, km: 366263, lit: 0.2339 } },
  { place: "Quito", north: -0.18, east: -78.47, at: "2026-03-20T17:12Z", sidereal: 23.8519681702,
    sun: { round: 84.564355, up: 87.676443, seen: 87.677132, km: 148984964 },
    moon: { round: 59.432945, up: 65.356927, seen: 65.364705, km: 362757, lit: 0.0385 } },
  { place: "Sydney", north: -33.87, east: 151.21, at: "2026-01-10T08:30Z", sidereal: 1.9061759709,
    sun: { round: 248.016643, up: 6.678102, seen: 6.806365, km: 147119829 },
    moon: { round: 159.859581, up: -45.286308, seen: -44.639695, km: 402482, lit: 0.5314 } },
  { place: "Cape Town", north: -33.92, east: 18.42, at: "2025-07-15T06:00Z", sidereal: 2.7845490107,
    sun: { round: 62.935148, up: 1.168499, seen: 1.515004, km: 152049974 },
    moon: { round: 287.540959, up: 32.039405, seen: 32.066311, km: 372920, lit: 0.7971 } },
  { place: "Honolulu", north: 21.31, east: -157.86, at: "2024-07-15T22:00Z", sidereal: 7.0921582621,
    sun: { round: 88.180357, up: 81.257380, seen: 81.259990, km: 152044295 },
    moon: { round: 100.617500, up: -31.157607, seen: -30.510995, km: 399823, lit: 0.6933 } },
  { place: "Tokyo", north: 35.68, east: 139.69, at: "2023-10-05T07:30Z", sidereal: 17.7274450010,
    sun: { round: 257.357460, up: 9.280365, seen: 9.376847, km: 149622989 },
    moon: { round: 358.910591, up: -27.050762, seen: -26.404149, km: 394820, lit: 0.6259 } },
  { place: "Dallas", north: 32.78, east: -96.80, at: "2024-04-08T18:42Z", sidereal: 1.4141728212,
    sun: { round: 187.637665, up: 64.632165, seen: 64.640204, km: 149818282 },
    moon: { round: 187.632053, up: 64.624243, seen: 64.632285, km: 354059, lit: 0.0000 } },
  { place: "Ushuaia", north: -54.80, east: -68.30, at: "2022-12-01T01:00Z", sidereal: 1.1049461107,
    sun: { round: 225.822922, up: -2.147339, seen: -1.500726, km: 147532196 },
    moon: { round: 321.229788, up: 39.110899, seen: 39.131669, km: 371646, lit: 0.5496 } },
  { place: "Singapore", north: 1.35, east: 103.82, at: "2000-01-01T12:00Z", sidereal: 1.6185694255,
    sun: { round: 246.695235, up: -12.487307, seen: -11.840695, km: 147105097 },
    moon: { round: 241.387336, up: -69.893651, seen: -69.247039, km: 408399, lit: 0.2323 } },
  { place: "McMurdo", north: -77.85, east: 166.67, at: "2010-12-21T18:00Z", sidereal: 11.1246696971,
    sun: { round: 107.585502, up: 20.230085, seen: 20.275257, km: 147160882 },
    moon: { round: 292.89715, up: -19.740022, seen: -19.093409, km: 377114, lit: 0.9981 } },
  { place: "Delhi", north: 28.61, east: 77.21, at: "1999-08-11T12:30Z", sidereal: 14.9495187767,
    sun: { round: 280.566313, up: 12.926480, seen: 12.997336, km: 151626368 },
    moon: { round: 280.457154, up: 12.898893, seen: 12.969895, km: 372070, lit: 0.0000 } },
  { place: "Boulder", north: 40.01, east: -105.27, at: "1976-07-04T14:00Z", sidereal: 1.8290905851,
    sun: { round: 80.023226, up: 24.572474, seen: 24.609097, km: 152097191 },
    moon: { round: 31.347105, up: -53.279341, seen: -52.632728, km: 375556, lit: 0.4884 } },
  { place: "Nairobi", north: -1.29, east: 36.82, at: "2035-09-02T03:30Z", sidereal: 4.6961851826,
    sun: { round: 82.020270, up: -0.822498, seen: -0.206084, km: 150975657 },
    moon: { round: 81.933562, up: -2.739792, seen: -2.093179, km: 371418, lit: 0.0003 } },
  { place: "Longyearbyen", north: 78.22, east: 15.65, at: "2040-02-20T11:00Z", sidereal: 22.0437196641,
    sun: { round: 177.270940, up: 0.793270, seen: 1.176819, km: 147898455 },
    moon: { round: 80.455194, up: 19.055813, seen: 19.103899, km: 400013, lit: 0.5552 } },
  { place: "Ulaanbaatar", north: 47.92, east: 106.92, at: "2049-11-09T23:45Z", sidereal: 10.1836137091,
    sun: { round: 114.075194, up: -1.725828, seen: -1.079215, km: 148164318 },
    moon: { round: 292.379581, up: 4.610505, seen: 4.781759, km: 384124, lit: 0.9992 } },
  { place: "Rio", north: -22.91, east: -43.17, at: "2012-05-06T08:30Z", sidereal: 20.5954794999,
    sun: { round: 76.272202, up: -10.716274, seen: -10.069661, km: 150927622 },
    moon: { round: 255.000506, up: 12.733546, seen: 12.805433, km: 355540, lit: 0.9996 } },
  { place: "New York", north: 40.71, east: -74.01, at: "1955-10-01T10:50Z", sidereal: 6.5259082199,
    sun: { round: 92.913801, up: -1.171686, seen: -0.525073, km: 149758371 },
    moon: { round: 278.970247, up: -2.674152, seen: -2.027540, km: 375855, lit: 0.9961 } },
  { place: "Barrow", north: 71.29, east: -156.79, at: "2025-01-13T22:30Z", sidereal: 19.6241025894,
    sun: { round: 178.580355, up: -2.606360, seen: -1.959748, km: 147138698 },
    moon: { round: 357.789722, up: 6.180485, seen: 6.317142, km: 380699, lit: 0.9990 } },
];

/**
 * The same sky from the US Naval Observatory, a second hand: https://aa.usno.navy.mil/api/celnav?date=…&time=…&coords=north,east, read on
 * 30 December 2026. `up` is without refraction and as from the Earth's middle; Dubhe is the star.
 */
export const USNO = [
  { north: 64.15, east: -21.94, at: "2026-06-21T23:50Z", sun: { round: 337.25595, up: -0.278569 }, dubhe: { round: 303.125334, up: 56.080235 } },
  { north: 32.78, east: -96.8, at: "2024-04-08T18:42Z", sun: { round: 187.637804, up: 64.633233 }, dubhe: { round: 15.96076, up: 8.547201 } },
  { north: 35.68, east: 139.69, at: "2023-10-05T07:30Z", sun: { round: 257.357359, up: 9.282841 }, dubhe: { round: 328.378622, up: 26.6549 } },
  { north: -22.91, east: -43.17, at: "2012-05-06T08:30Z", sun: { round: 76.271367, up: -10.711859 }, dubhe: null },
] as const;
