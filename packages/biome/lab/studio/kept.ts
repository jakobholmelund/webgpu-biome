// The trees a person has made in the studio and kept: each a name of their own and its recipe, a line of a few hundred
// letters from which it is grown again just so (`recipeOf`, edits.ts). They lie on a small shelf in this browser and
// nowhere else. A made place plants them by their names (../places/made/).

export interface Kept { name: string; /** `Oak/1/age,0.5/cut,limb1`. */ recipe: string }

/** So many trees lie on the shelf at most; and no recipe is longer than this, or an address with a few of them would be too long to send. */
export const SHELF = 12, LONGEST_RECIPE = 1200;
const ON = "biome-kept-trees", NAME = /^[A-Za-z][A-Za-z0-9]{0,19}$/, RECIPE = /^[A-Za-z][\w.,/-]*$/;
/** What a place calls its own trees (../places/made/edits.ts): a kept one is called otherwise. */
const TAKEN = [
  "spruce", "youngspruce", "pine", "birch", "slimbirch", "beech", "oldbeech", "broadbeech", "youngbeech", "oak", "roundoak", "ash", "hornbeam", "larch", "slimlarch", "oldlarch", "younglarch",
  "widepine", "lowpine", "slimpine", "youngpine", "widebirch", "youngbirch", "alder", "slimalder", "youngalder", "willow", "greywillow", "aspen", "tallaspen",
];
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Why a tree cannot be called so, or null. */
export const notAName = (name: string): string | null => (!NAME.test(name) ? "a name is one word of letters and digits, 20 at most, and begins with a letter" : TAKEN.includes(name.toLowerCase()) ? `places have a "${name}" of its own: choose another name` : null);
export const isKept = (v: unknown): v is Kept => { const { name, recipe } = Object(v) as Partial<Kept>; return typeof name === "string" && typeof recipe === "string" && !notAName(name) && recipe.length <= LONGEST_RECIPE && RECIPE.test(recipe); };
/** The kept tree of that name, however it is written. */
export const keptAs = <T extends Kept>(shelf: readonly T[], name: string): T | undefined => shelf.find((k) => same(k.name, name));
/** The shelf with this tree on it, in the place of an older one of its name. */
export const withKept = (shelf: readonly Kept[], tree: Kept): Kept[] => (keptAs(shelf, tree.name) ? shelf.map((k) => (same(k.name, tree.name) ? tree : k)) : [...shelf, tree]);
export const without = (shelf: readonly Kept[], name: string): Kept[] => shelf.filter((k) => !same(k.name, name));

/** What lies on it now. Whatever else may have been written there is left out. */
export function readShelf(): Kept[] {
  try { const all: unknown = JSON.parse(localStorage.getItem(ON) ?? "[]"); return (Array.isArray(all) ? all : []).filter(isKept).map(({ name, recipe }) => ({ name, recipe })).slice(0, SHELF); } catch { return []; }
}
/** Lays on it, or takes off, what is otherwise in `now` than in `was`: another tab may have changed the rest since. False where the browser keeps nothing. */
export function changeShelf(was: readonly Kept[], now: readonly Kept[]): boolean {
  let shelf = readShelf();
  for (const { name } of was) if (!keptAs(now, name)) shelf = without(shelf, name);
  for (const k of now) { const old = keptAs(was, k.name); if (!old || old.recipe !== k.recipe || old.name !== k.name) shelf = withKept(shelf, k); }
  try { localStorage.setItem(ON, JSON.stringify(shelf.slice(0, SHELF))); return true; } catch { return false; }
}
/** The address of a valley with one of them in it, in a meadow where the largest has room (beside the pages). */
export const valleyWith = ({ name, recipe }: Kept): string => `grove.html?seed=7&light=clear&tree=${name}:${recipe}&edit=trees,${name},30,-6`;
/** A name nobody has given yet, to begin with. */
export function freeName(shelf: readonly Kept[], kind: string): string {
  for (let n = 1; ; n++) { const name = `my${kind.replace(/[^A-Za-z0-9]/g, "").slice(0, 15)}${n > 1 ? n : ""}`; if (!keptAs(shelf, name)) return name; }
}
