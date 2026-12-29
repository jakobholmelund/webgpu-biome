// When the southern magnolia flowers, as data: [day of the year, share in flower], the share being of the most
// flowers it has open at once. `bloomShare` (scans.ts) eases between two
// days and runs December into January.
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
