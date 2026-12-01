// A species' settings as a form: one control per setting, built from a field list, for the rock and flora
// labs. The form edits a plain object; the lab reads it back through its package's preset validator.

/** One setting's control. */
export interface FieldSpec {
  key: string;
  label: string;
  /** A line under the control. */
  help?: string;
  /** Shown after the label (`m`, `per m`). */
  unit?: string;
  kind: "number" | "text" | "hex" | "choice";
  /** For numbers: the slider's range (the number box takes the package's whole allowed range). */
  slider?: readonly [number, number];
  step?: number;
  /** The package's allowed range (from its rules table). */
  min?: number;
  max?: number;
  integer?: boolean;
  /** For choices: the values and what to call them. */
  choices?: readonly { value: string | number; label: string }[];
}

export interface SpeciesForm {
  /** Show `value`'s settings; mark the ones that differ from `base`. */
  show(value: Record<string, unknown>, base: Record<string, unknown>): void;
}

const hexOf = (v: unknown) => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v : "#808080");

/** Build the controls for `fields` into `host`; `onChange(key, value)` is called as one is changed. */
export function buildSpeciesForm(host: HTMLElement, fields: readonly FieldSpec[], onChange: (key: string, value: unknown) => void): SpeciesForm {
  host.replaceChildren();
  const rows = new Map<string, { row: HTMLElement; set: (v: unknown) => void }>();
  for (const f of fields) {
    const row = document.createElement("div");
    row.className = "field";
    const label = document.createElement("label");
    const id = `field-${f.key}`;
    label.htmlFor = id;
    label.textContent = f.label;
    if (f.unit) {
      const unit = document.createElement("span");
      unit.textContent = f.unit;
      label.append(unit);
    }
    row.append(label);
    let set: (v: unknown) => void;
    if (f.kind === "number") {
      const range = document.createElement("input");
      range.type = "range";
      const [lo, hi] = f.slider ?? [f.min ?? 0, f.max ?? 1];
      range.min = String(lo);
      range.max = String(hi);
      range.step = String(f.step ?? (f.integer ? 1 : (hi - lo) / 200));
      range.setAttribute("aria-label", f.label);
      const box = document.createElement("input");
      box.type = "number";
      box.id = id;
      box.step = range.step;
      if (f.min !== undefined) box.min = String(f.min);
      if (f.max !== undefined) box.max = String(f.max);
      range.addEventListener("input", () => {
        box.value = range.value;
        onChange(f.key, Number(range.value));
      });
      box.addEventListener("change", () => {
        const v = Number(box.value);
        if (box.value.trim() === "" || !Number.isFinite(v)) return;
        range.value = String(v);
        onChange(f.key, v);
      });
      row.append(range, box);
      set = (v) => {
        const n = typeof v === "number" ? v : Number.NaN;
        range.value = String(n);
        box.value = Number.isFinite(n) ? String(Math.round(n * 10000) / 10000) : "";
      };
    } else if (f.kind === "choice") {
      const select = document.createElement("select");
      select.id = id;
      for (const c of f.choices ?? []) {
        const o = document.createElement("option");
        o.value = String(c.value);
        o.textContent = c.label;
        select.append(o);
      }
      select.addEventListener("change", () => {
        const c = (f.choices ?? []).find((x) => String(x.value) === select.value);
        if (c) onChange(f.key, c.value);
      });
      row.append(select);
      set = (v) => (select.value = String(v));
    } else if (f.kind === "hex") {
      const color = document.createElement("input");
      color.type = "color";
      color.id = id;
      color.addEventListener("input", () => onChange(f.key, color.value));
      row.append(color);
      set = (v) => (color.value = hexOf(v));
    } else {
      const text = document.createElement("input");
      text.type = "text";
      text.id = id;
      text.addEventListener("change", () => onChange(f.key, text.value));
      row.append(text);
      set = (v) => (text.value = typeof v === "string" ? v : "");
    }
    if (f.help) {
      const help = document.createElement("div");
      help.className = "help";
      help.textContent = f.help;
      row.append(help);
    }
    host.append(row);
    rows.set(f.key, { row, set });
  }
  return {
    show(value, base) {
      for (const [key, { row, set }] of rows) {
        set(value[key]);
        row.classList.toggle("changed", JSON.stringify(value[key]) !== JSON.stringify(base[key]));
      }
    },
  };
}

/** Keys of `rules` that no field edits (a lab's field list must cover every setting its package checks). */
export function uncoveredKeys(rules: Record<string, unknown>, fields: readonly FieldSpec[]): string[] {
  const have = new Set(fields.map((f) => f.key));
  return Object.keys(rules).filter((k) => !have.has(k));
}

/** Download `text` as a file named `name`. */
export function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
