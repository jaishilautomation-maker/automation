// Custom ("Add new product") helpers, shared by the modal and /api/custom-product.
//
// Pure functions only: the browser form and the server route validate with the
// same code, and the rules can be tested without a database.

export type CustomKind = "material" | "product";
export type ParamType = "number" | "text";

/** One parameter (QC field + its specification) entered by the user. */
export interface CustomParam {
  /** test_key of an existing parameter when editing; absent for a new one. */
  key?: string;
  label: string;
  unit: string;
  type: ParamType;
  /** number type only. null = no limit */
  min: number | null;
  max: number | null;
  /** text type only: the requirement as written, e.g. "White powder". */
  specText: string;
}

export const MAX_PARAMS = 30;
export const NAME_MIN = 2;
export const NAME_MAX = 80;

/** Roles allowed to add a product / edit its specs ("any user" except read-only viewers). */
export const CUSTOM_PRODUCT_ROLES = [
  "company_admin", "factory_admin", "lab_manager", "chemist",
  "production_incharge", "operator", "stores",
];

export function slugify(s: string, max = 24): string {
  const slug = s.normalize("NFKD").replace(/[^\x00-\x7F]/g, "")
    .toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return (slug || "ITEM").slice(0, max).replace(/_+$/g, "") || "ITEM";
}

/** CUSTOM_<NAME>_<4 hex>. `rand` is injectable for tests. */
export function newCode(name: string, rand: () => number = Math.random): string {
  const hex = Math.floor(rand() * 0xffff).toString(16).toUpperCase().padStart(4, "0");
  return `CUSTOM_${slugify(name)}_${hex}`;
}

/** Stable, unique test_key for a new parameter: custom_<slug>[_n]. */
export function paramKey(label: string, taken: Set<string>): string {
  const base = "custom_" + slugify(label, 28).toLowerCase();
  if (!taken.has(base)) return base;
  for (let i = 2; i < 100; i++) {
    const k = `${base}_${i}`;
    if (!taken.has(k)) return k;
  }
  return `${base}_${Date.now().toString(36)}`;
}

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : String(parseFloat(n.toPrecision(10)));
}

/** The limit as it is printed on the specification ("Min: 80", "Max: 0.5", "6 to 7", or the text). */
export function specTextFor(p: Pick<CustomParam, "type" | "min" | "max" | "specText">): string {
  if (p.type === "text") return p.specText.trim() || "Report";
  if (p.min != null && p.max != null) return `${fmt(p.min)} to ${fmt(p.max)}`;
  if (p.min != null) return `Min: ${fmt(p.min)}`;
  if (p.max != null) return `Max: ${fmt(p.max)}`;
  return "Report";
}

export function normaliseName(s: string): string {
  return s.trim().replace(/\s+/g, " ");
}

/** Returns a list of problems; empty = valid. */
export function validateCustom(input: { name: string; params: CustomParam[] }): string[] {
  const errors: string[] = [];
  const name = normaliseName(input.name ?? "");
  if (name.length < NAME_MIN) errors.push(`Enter a name of at least ${NAME_MIN} characters.`);
  if (name.length > NAME_MAX) errors.push(`The name can be at most ${NAME_MAX} characters.`);
  if (/[\x00-\x1F\x7F]/.test(name)) errors.push("The name contains invalid characters.");

  const params = input.params ?? [];
  if (params.length > MAX_PARAMS) errors.push(`At most ${MAX_PARAMS} parameters are allowed.`);

  const seen = new Set<string>();
  params.forEach((p, i) => {
    const row = `Parameter ${i + 1}`;
    const label = (p.label ?? "").trim();
    if (!label) { errors.push(`${row}: enter a name.`); return; }
    if (label.length > 80) errors.push(`${row}: the name is too long (max 80).`);
    const lk = label.toLowerCase();
    if (seen.has(lk)) errors.push(`${row}: "${label}" is listed twice.`);
    seen.add(lk);
    if ((p.unit ?? "").length > 20) errors.push(`${row}: the unit is too long (max 20).`);
    if (p.type !== "number" && p.type !== "text") { errors.push(`${row}: choose Number or Text.`); return; }
    if (p.type === "number") {
      for (const [k, v] of [["minimum", p.min], ["maximum", p.max]] as const) {
        if (v != null && !Number.isFinite(v)) errors.push(`${row}: the ${k} is not a valid number.`);
      }
      if (p.min != null && p.max != null && Number.isFinite(p.min) && Number.isFinite(p.max) && p.min > p.max) {
        errors.push(`${row}: the minimum is above the maximum.`);
      }
    } else if ((p.specText ?? "").length > 200) {
      errors.push(`${row}: the requirement text is too long (max 200).`);
    }
  });
  return errors;
}

/** Empty form row. */
export function blankParam(label = ""): CustomParam {
  return { label, unit: "", type: "number", min: null, max: null, specText: "" };
}
