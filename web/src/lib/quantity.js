// Units that can't be split: the Units list (Settings → Lists → Units) marks
// them "whole numbers only" (bags, pieces, sets, heads, sacks…); kg, liters
// and the rest keep 2 decimals. The database applies the same rule
// (is_whole_unit). Until the list has loaded, these older names count.
const WHOLE_UNITS = new Set(["set", "sets", "pc", "pcs", "piece", "pieces", "head", "heads", "bag", "bags", "sack", "sacks", "unit", "units", "pack", "packs"]);
const unitRules = new Map(); // lower-case name -> whole numbers only
const unitKey = (unit) => String(unit ?? "").trim().toLowerCase().replace(/\.$/, "");
// The Units list as loaded (lists.js calls this): [{ name, wholeNumbers }].
export function registerUnits(units) {
  for (const u of units ?? []) unitRules.set(unitKey(u.name), !!u.wholeNumbers);
}
export function isWholeUnit(unit) {
  const key = unitKey(unit);
  return unitRules.has(key) ? unitRules.get(key) : WHOLE_UNITS.has(key);
}

// Splits `total` equally among `count` farmers in steps of 1 (whole units)
// or 0.01: everyone gets the same share rounded down, and what's left goes
// out one step at a time to the first farmers in the list, so the shares
// always add up to exactly the total (23 sets for 2 → 12 and 11).
export function splitEqually(total, count, unit) {
  if (count <= 0) return [];
  const step = isWholeUnit(unit) ? 1 : 0.01;
  const steps = Math.max(Math.floor(Math.round((Number(total) || 0) * 100) / (step * 100)), 0);
  const share = Math.floor(steps / count);
  const left = steps - share * count;
  return Array.from({ length: count }, (_, i) => Math.round((share + (i < left ? 1 : 0)) * step * 100) / 100);
}

// A quantity typed with decimals for a unit that can't be split.
export function isSplitQuantity(value, unit) {
  const n = Number(value);
  return isWholeUnit(unit) && Number.isFinite(n) && !Number.isInteger(n);
}

// Quantities carry the unit they were given in (kg, bags, pieces…).
export function formatQuantity(qty, unit) {
  return `${Number(qty || 0).toLocaleString()} ${unit || "kg"}`;
}

// Totals per commodity and unit, each in its own unit — different
// commodities or units are never added into one number. items: [{ name (or
// commodity), quantity, unit }]. Sorted by commodity, then unit.
export function totalsByCommodity(items) {
  const map = new Map();
  for (const i of items ?? []) {
    const name = i.name ?? i.commodity ?? "";
    const unit = i.unit || "kg";
    const key = `${name}\u0000${unit}`;
    const t = map.get(key) ?? { key, name, unit, quantity: 0 };
    t.quantity = Math.round((t.quantity + Number(i.quantity || 0)) * 100) / 100;
    map.set(key, t);
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name) || a.unit.localeCompare(b.unit));
}

// "120 bags" when it's all one commodity in one unit (or names: "never");
// otherwise "Hybrid rice seeds — 120 bags · Urea — 40 bags · Urea — 25 kg".
export function formatItemsTotal(items, { names = "auto" } = {}) {
  const totals = totalsByCommodity(items);
  if (!totals.length) return "0";
  if (names === "never" || (names === "auto" && totals.length === 1)) {
    return totals.map((t) => formatQuantity(t.quantity, t.unit)).join(" · ");
  }
  return totals.map((t) => `${t.name || "Items"} — ${formatQuantity(t.quantity, t.unit)}`).join(" · ");
}

// The one unit every item shares, or null when they differ.
export function sharedUnit(items) {
  const units = new Set((items ?? []).map((i) => i.unit || "kg"));
  return units.size === 1 ? [...units][0] : null;
}
