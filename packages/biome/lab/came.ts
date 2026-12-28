// Whether what went wrong is a file that did not come: a page then says so and offers to try again. The libraries throw
// `address: 503`, a browser its own words, and a worker whose script did not come says nothing at all.

const BROWSERS = /failed to fetch|network ?error|load failed|dynamically imported module|importing a module script failed/i;

export function didNotCome(fault: unknown): boolean {
  const says = fault instanceof Error ? fault.message : String(fault ?? "");
  return !says || BROWSERS.test(says) || /did not come|\S: [45]\d\d\b/.test(says);
}
