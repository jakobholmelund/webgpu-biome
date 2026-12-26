// What the site's pages lay their shelves with (front.ts, library.ts).

export function made<K extends keyof HTMLElementTagNameMap>(tag: K, set: Partial<HTMLElementTagNameMap[K]> = {}, ...inside: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), set);
  e.append(...inside);
  return e;
}

/** The `i`-th picture of a sheet of `of`, eight a row, as a CSS background. */
export function sheetAt(sheet: string, i: number, of: number): string {
  const rows = Math.ceil(of / 8);
  return `#2b352c url("${sheet}") ${((i % 8) / 7) * 100}% ${rows > 1 ? (Math.floor(i / 8) / (rows - 1)) * 100 : 0}% / 800% ${rows * 100}%`;
}
