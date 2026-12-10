import { supabase } from "../supabaseClient.js";
import { registerUnits } from "../quantity.js";

// Managed lists (see migrations 20261124000300 and 20261124000500):
// sitios/puroks, farmers' associations, crops and barangays. Everyone signed
// in reads them; the MAO Admin and the Farmers' Association President add
// sitios and associations; only the MAO Admin adds crops and barangays,
// renames, deactivates or deletes. Barangays are never deleted (posts and
// farmers point to them), only deactivated.
export const LISTS = {
  sitios: { table: "sitios", title: "Sitios / Puroks", noun: "sitio/purok", addLabel: "Add new sitio/purok", placeholder: "Select sitio/purok" },
  associations: { table: "associations", title: "Farmers' Associations", noun: "farmers' association", addLabel: "Add new association", placeholder: "Select farmers' association" },
  crops: { table: "crop_types", title: "Crops", noun: "commodity/crop", addLabel: "Add new crop", placeholder: "Select commodity" },
  farmerTypes: { table: "farmer_types", title: "Types of Farmer", noun: "type of farmer", addLabel: "Add new type of farmer", placeholder: "Select type of farmer" },
  barangays: { table: "barangays", title: "Barangays", noun: "barangay", addLabel: "Add new barangay", placeholder: "Select barangay" },
  // Units for commodities and distributions (kg, bags, pieces…), each with a
  // "whole numbers only" switch.
  units: { table: "units", title: "Units", noun: "unit", addLabel: "Add new unit", placeholder: "Select unit" },
};
const KINDS = Object.keys(LISTS);

// Sitios/puroks and associations belong to a barangay; a barangay keeps its
// former names (so older text still matches) and, when known, a center.
const SELECT = {
  sitios: "id, name, is_active, created_at, barangay_id",
  associations: "id, name, is_active, created_at, barangay_id",
  crop_types: "id, name, is_active, created_at",
  farmer_types: "id, name, examples, sort_order, is_active, created_at",
  barangays: "id, name, is_active, created_at, former_names, center_lat, center_lng",
  units: "id, name, is_active, created_at, whole_numbers",
};
const mapEntry = (row) => ({
  id: row.id,
  name: row.name,
  isActive: row.is_active,
  createdAt: row.created_at,
  barangayId: row.barangay_id ?? null,
  formerNames: row.former_names ?? [],
  center: row.center_lat != null && row.center_lng != null ? { lat: Number(row.center_lat), lng: Number(row.center_lng) } : null,
  examples: row.examples ?? "",
  sortOrder: row.sort_order ?? 0,
  wholeNumbers: !!row.whole_numbers,
});

// Types of farmer keep the MAO's order (Rice farmer first); the others go
// by name.
const ORDER = { farmer_types: ["sort_order", "name"] };

// The lists change rarely: kept for a few minutes (a page switch doesn't
// fetch them again) and dropped whenever an entry is added or changed.
const LIST_TTL_MS = 5 * 60_000;
const listCache = new Map(); // kind -> { at, promise }
export function clearListCache() {
  listCache.clear();
}
export function listEntries(kind) {
  const hit = listCache.get(kind);
  if (hit && Date.now() - hit.at < LIST_TTL_MS) return hit.promise;
  const promise = loadEntries(kind).catch((err) => {
    listCache.delete(kind);
    throw err;
  });
  listCache.set(kind, { at: Date.now(), promise });
  return promise;
}

async function loadEntries(kind) {
  const table = LISTS[kind].table;
  let query = supabase.from(table).select(SELECT[table]);
  for (const col of ORDER[table] ?? ["name"]) query = query.order(col);
  const { data, error } = await query;
  if (error) throw error;
  const entries = data.map(mapEntry);
  // Whole-numbers-only units are known everywhere quantities are checked.
  if (table === "units") registerUnits(entries);
  return entries;
}

// All the lists at once: { sitios, associations, crops, barangays, farmerTypes }.
export async function listAllEntries() {
  const lists = await Promise.all(KINDS.map(listEntries));
  return Object.fromEntries(KINDS.map((k, i) => [k, lists[i]]));
}

// barangayId: the barangay a new sitio/purok or association belongs to.
export async function addEntry(kind, name, barangayId = null, extra = {}) {
  clearListCache();
  const table = LISTS[kind].table;
  const { data, error } = await supabase.from(table).insert({ name, ...(barangayId ? { barangay_id: Number(barangayId) } : {}), ...extra }).select(SELECT[table]).single();
  if (error) throw error;
  return mapEntry(data);
}

async function updateEntry(kind, id, fields) {
  clearListCache();
  const { data, error } = await supabase.from(LISTS[kind].table).update(fields).eq("id", id).select(SELECT[LISTS[kind].table]).maybeSingle();
  if (error) throw error;
  if (!data) throw new Error(kind === "sitios" ? "You can only change your own barangay's sitios/puroks." : "Only the MAO Admin can change this list.");
  return mapEntry(data);
}

export const renameEntry = (kind, id, name, extra = {}) => updateEntry(kind, id, { name, ...extra });
export const setEntryActive = (kind, id, isActive) => updateEntry(kind, id, { is_active: isActive });

// What still uses an entry (Edit window): { farmers, sitios, associations,
// distributions, posts, presidents } — only farmers for all but barangays.
export async function listEntryUses(kind, id) {
  const { data, error } = await supabase.rpc("list_entry_uses", { p_list: LISTS[kind].table, p_id: id });
  if (error) throw error;
  return data ?? {};
}

// "5 farmers", "45 farmers, 6 sitios/puroks and 1 Farmers' Association
// President" — or "" when nothing uses it (the same wording as the server).
const USE_LABELS = [
  ["farmers", "farmer", "farmers"],
  ["sitios", "sitio/purok", "sitios/puroks"],
  ["associations", "farmers' association", "farmers' associations"],
  ["distributions", "distribution", "distributions"],
  ["posts", "post", "posts"],
  ["presidents", "Farmers' Association President", "Farmers' Association Presidents"],
  ["commodities", "commodity", "commodities"],
];
export function usesText(uses) {
  const parts = USE_LABELS.filter(([k]) => Number(uses?.[k]) > 0).map(([k, one, many]) => `${uses[k]} ${Number(uses[k]) === 1 ? one : many}`);
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

// Deletes an entry nothing uses (the server refuses one still in use).
export async function deleteListEntry(kind, id) {
  clearListCache();
  const { error } = await supabase.rpc("delete_list_entry", { p_list: LISTS[kind].table, p_id: id });
  if (error) throw error;
}

// Removes a sitio/purok (MAO Admin, or the Farmers' Association President
// for their own barangay): deleted when no farmer has it, otherwise hidden
// from the list and kept on those farmers. Returns "deleted" or "hidden".
export async function removeSitio(id) {
  clearListCache();
  const { data, error } = await supabase.rpc("remove_sitio", { p_id: id });
  if (error) throw error;
  return data;
}

// { sitios: { [id]: farmers }, associations: {...}, crops: {...}, barangays: {...}, farmerTypes: {...} }
export async function listUsage() {
  const { data, error } = await supabase.rpc("list_usage");
  if (error) throw error;
  const out = Object.fromEntries(KINDS.map((k) => [k, {}]));
  const kindOf = Object.fromEntries(KINDS.map((k) => [LISTS[k].table, k]));
  for (const r of data ?? []) if (kindOf[r.list]) out[kindOf[r.list]][r.id] = Number(r.uses);
  return out;
}
