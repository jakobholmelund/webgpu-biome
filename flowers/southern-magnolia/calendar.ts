// When the southern magnolia flowers, as data: [day of the year, share in flower], the share being of the most
// flowers it has open at once. Between two days it runs straight; the year is a ring, so December runs into January.
//
// Sources:
// - USDA Forest Service, Fire Effects Information System, "Magnolia grandiflora": flowers April to June, fruit from
//   September. Read in a search result's summary; the page itself refuses automated reading.
// - NC State Extension, "Magnolia grandiflora": flowers May to June, then sparsely through the summer. Read on the
//   page.
// - Trees and Shrubs Online (citing Jacobson 1996): spring to summer, often longer in gardens. Read on the page.
//
// The sources give months and the word "sparsely". The days, and a tenth for "sparsely", are our reading of them.
// For the northern hemisphere; no source for Los Angeles was found.

export type FlowerCalendar = readonly (readonly [day: number, share: number])[];

export const SOUTHERN_MAGNOLIA_CALENDAR: FlowerCalendar = [
  [100, 0], // 10 April: the first open
  [135, 1], // 15 May
  [172, 1], // 21 June
  [200, 0.1], // 19 July: down to the summer's few
  [235, 0.1], // 23 August
  [251, 0], // 8 September: over, and in fruit
];

const YEAR = 365;

/** The share in flower on a day of the year (any number; 366 is 1 again, 0 is 365). */
export function shareInFlower(calendar: FlowerCalendar, day: number): number {
  if (calendar.length === 0) return 0;
  const d = ((((day - 1) % YEAR) + YEAR) % YEAR) + 1;
  // The last mark on or before the day; before the year's first, that is the last one of the year before.
  let i = calendar.length - 1;
  for (let k = 0; k < calendar.length && calendar[k][0] <= d; k++) i = k;
  if (d < calendar[0][0]) i = calendar.length - 1;
  const [d0, s0] = calendar[i];
  const [d1, s1] = calendar[(i + 1) % calendar.length];
  const span = (d1 - d0 + YEAR) % YEAR;
  if (span === 0) return s0;
  return s0 + (s1 - s0) * (((d - d0 + YEAR) % YEAR) / span);
}
