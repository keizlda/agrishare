import { supabase } from "../supabaseClient.js";
import { dbStatusToLabel, labelToDbStatus } from "../status.js";
import { todayIso } from "../dates.js";
import { farmSummary } from "./farmers.js";

const SELECT = `
  event_id, program_name, event_date, venue, barangay, barangay_id, funding_source, status, completed_at, remarks, beneficiaries_count, allocation_kg,
  created_at, updated_at, creator:profiles!distribution_events_created_by_fkey ( full_name ), editor:profiles!distribution_events_updated_by_fkey ( full_name ),
  distribution_event_items ( event_item_id, commodity_id, quantity_allocated, unit_id, units ( name ), commodities ( name, category, unit ) )
`;

const numberOrNull = (v) => (v === null || v === undefined ? null : Number(v));

function mapDistribution(row, summary) {
  const items = (row.distribution_event_items ?? []).map((i) => ({
    itemId: i.event_item_id,
    commodityId: i.commodity_id,
    name: i.commodities?.name ?? "",
    quantity: Number(i.quantity_allocated),
    // The unit this distribution was given in (e.g. Urea in bags), else the
    // commodity's.
    unitId: i.unit_id ?? null,
    unit: i.units?.name ?? i.commodities?.unit ?? "kg",
  }));
  const taggedCount = summary?.tagged_count ?? 0;
  return {
    id: row.event_id,
    date: row.event_date,
    cropType: row.distribution_event_items?.[0]?.commodities?.category ?? "",
    barangay: row.barangay,
    barangayId: row.barangay_id ?? null,
    beneficiaries: row.beneficiaries_count,
    taggedBeneficiaryCount: taggedCount,
    // Ongoing or Completed. Each farmer's acknowledgement follows from it
    // (Acknowledged on completedAt) — see lib/distributionStatus.js.
    status: dbStatusToLabel(row.status),
    completedAt: row.completed_at ?? null,
    venue: row.venue ?? "",
    program: row.program_name,
    fundingSource: row.funding_source ?? "",
    remarks: row.remarks ?? "",
    // Total allocation for the barangay (kg), when set.
    allocationKg: numberOrNull(row.allocation_kg),
    // Who recorded it and who changed it last (staff names; empty when this
    // account can't see them).
    createdBy: row.creator?.full_name ?? "",
    createdAt: row.created_at ?? null,
    updatedBy: row.editor?.full_name ?? "",
    updatedAt: row.updated_at ?? null,
    items,
  };
}

// distribution_beneficiary_summary is a view, not embeddable via PostgREST's
// nested select (no FK for it to detect) — fetched alongside and merged by
// event_id instead.
async function fetchSummaries(eventIds) {
  if (eventIds.length === 0) return new Map();
  const { data, error } = await supabase.from("distribution_beneficiary_summary").select("*").in("event_id", eventIds);
  if (error) throw error;
  return new Map(data.map((s) => [s.event_id, s]));
}

export async function listDistributions() {
  const { data, error } = await supabase
    .from("distribution_events")
    .select(SELECT)
    .eq("is_deleted", false)
    .order("event_date", { ascending: false });
  if (error) throw error;
  const summaries = await fetchSummaries(data.map((r) => r.event_id));
  return data.map((row) => mapDistribution(row, summaries.get(row.event_id)));
}

// Single-row fetch for the standalone print view, which loads in its own
// tab (no app state to reuse) and only needs the one distribution. Also
// excludes soft-deleted rows so a deleted distribution can't still be printed.
export async function getDistribution(eventId) {
  const { data, error } = await supabase.from("distribution_events").select(SELECT).eq("event_id", eventId).eq("is_deleted", false).single();
  if (error) throw error;
  const summaries = await fetchSummaries([eventId]);
  return mapDistribution(data, summaries.get(eventId));
}

// ---------------------------------------------------------------------------
// Beneficiary tagging (Phase 2)
// ---------------------------------------------------------------------------
const BENEFICIARY_SELECT = `
  claim_id, farmer_id, commodity_id, quantity_received, duplicate_override_reason, farm_size_hectares, quantity_adjusted, adjustment_reason,
  rate_kg_per_ha,
  unit_id, units ( name ), commodities ( unit ),
  farmers ( rsbsa_no, first_name, surname, status, deleted_at, addresses ( barangay, street ),
    farm_parcels ( parcel_id, barangay_id, farm_size_hectares, crops ( crop_type ) ), profiles!profile_id ( avatar_url ) ),
  distribution_events ( barangay_id )
`;

// A deleted farmer's past distribution record is kept (never hidden here —
// see friendlyError.js's sibling rule in the Farmers page for the "hide
// deleted everywhere else" half of this), just flagged so the Distributions
// detail panel can show "(removed)" next to their name.
// farmSize is the size the quantity was computed from (kept on the claim);
// claims saved before that existed fall back to the farmer's current size.
function mapBeneficiary(row) {
  const address = row.farmers?.addresses?.[0];
  // The farms in the distribution's barangay (every farm when none there).
  const current = farmSummary(row.farmers?.farm_parcels, row.distribution_events?.barangay_id);
  return {
    claimId: row.claim_id,
    farmerId: row.farmer_id,
    commodityId: row.commodity_id,
    firstName: row.farmers?.first_name ?? "",
    lastName: row.farmers?.surname ?? "",
    rsbsaNo: row.farmers?.rsbsa_no ?? "",
    barangay: address?.barangay ?? "",
    sitioPurok: address?.street ?? "",
    cropType: current.cropType,
    farmSize: row.farm_size_hectares != null ? Number(row.farm_size_hectares) : current.farmSize,
    currentFarmSize: current.farmSize,
    status: dbStatusToLabel(row.farmers?.status ?? "active"),
    avatarUrl: row.farmers?.profiles?.avatar_url ?? null,
    farmerDeleted: !!row.farmers?.deleted_at,
    quantity: Number(row.quantity_received),
    unit: row.units?.name ?? row.commodities?.unit ?? "kg",
    // The per-hectare rate (in the row's unit) this row was saved with (a later change to the
    // commodity's rate never alters it).
    rate: numberOrNull(row.rate_kg_per_ha),
    adjusted: !!row.quantity_adjusted,
    adjustmentReason: row.adjustment_reason ?? "",
    overrideReason: row.duplicate_override_reason,
  };
}

export async function listDistributionBeneficiaries(eventId) {
  const { data, error } = await supabase.from("distribution_claims").select(BENEFICIARY_SELECT).eq("event_id", eventId);
  if (error) throw error;
  return data.map(mapBeneficiary);
}

// Farmer Profile drawer: every (non-deleted) distribution this farmer was
// tagged in, newest first.
const FARMER_HISTORY_SELECT = `
  claim_id, quantity_received,
  units ( name ), commodities ( name, unit ),
  distribution_events ( event_id, event_date, program_name, status, is_deleted )
`;

export async function listFarmerDistributionHistory(farmerId) {
  const { data, error } = await supabase.from("distribution_claims").select(FARMER_HISTORY_SELECT).eq("farmer_id", farmerId);
  if (error) throw error;
  return data
    .filter((row) => row.distribution_events && !row.distribution_events.is_deleted)
    .map((row) => ({
      claimId: row.claim_id,
      eventId: row.distribution_events.event_id,
      date: row.distribution_events.event_date,
      program: row.distribution_events.program_name ?? "",
      status: dbStatusToLabel(row.distribution_events.status ?? "ongoing"),
      commodity: row.commodities?.name ?? "",
      unit: row.units?.name ?? row.commodities?.unit ?? "kg",
      quantity: Number(row.quantity_received),
    }))
    .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? "") || String(b.eventId).localeCompare(String(a.eventId)));
}

// Distribution Report page 2+ (List of Beneficiaries): one row per tagged
// farmer per commodity, masterlist-style "Surname, First M." names sorted by
// surname. Deleted farmers are deliberately included, since this is a record
// of who received what.
const PRINT_BENEFICIARY_SELECT = `
  claim_id, farmer_id, quantity_received, farm_size_hectares,
  farmers ( rsbsa_no, first_name, middle_name, surname, extension_name, sex, farm_parcels ( farm_size_hectares ) ),
  units ( name ), commodities ( name, unit )
`;

// "Caburnay, Analyn T." — the initial (and suffix) stay on the first name's
// line when a printed name wraps (no single letter on its own line).
function masterlistName(f) {
  if (!f) return "";
  const middle = f.middle_name ? `\u00a0${f.middle_name.trim()[0]}.` : "";
  const ext = f.extension_name ? `\u00a0${f.extension_name.trim()}` : "";
  return `${f.surname}, ${f.first_name}${middle}${ext}`;
}

export async function listPrintBeneficiaries(eventId) {
  const { data, error } = await supabase.from("distribution_claims").select(PRINT_BENEFICIARY_SELECT).eq("event_id", eventId);
  if (error) throw error;
  return data
    .map((row) => ({
      claimId: row.claim_id,
      farmerId: row.farmer_id,
      surname: row.farmers?.surname ?? "",
      firstName: row.farmers?.first_name ?? "",
      name: masterlistName(row.farmers),
      rsbsaNo: row.farmers?.rsbsa_no ?? "",
      sex: row.farmers?.sex === "male" ? "M" : row.farmers?.sex === "female" ? "F" : "",
      commodity: row.commodities?.name ?? "",
      unit: row.units?.name ?? row.commodities?.unit ?? "kg",
      farmSize: row.farm_size_hectares != null ? Number(row.farm_size_hectares) : farmSummary(row.farmers?.farm_parcels).farmSize,
      quantity: Number(row.quantity_received),
    }))
    .sort((a, b) => a.surname.localeCompare(b.surname) || a.firstName.localeCompare(b.firstName) || a.commodity.localeCompare(b.commodity));
}

// ---------------------------------------------------------------------------
// Reports (Phase 4) — Beneficiary List / Distribution Summary / Attendance
// Sheet all read from actual tagged claims rather than the farmers table or
// the legacy headcount, so an untagged old distribution simply contributes
// no rows here (same "not tagged" gap shown on the Distributions page).
// ---------------------------------------------------------------------------
const BENEFICIARY_REPORT_SELECT = `
  claim_id, farmer_id, event_id, quantity_received, farm_size_hectares,
  farmers ( rsbsa_no, first_name, surname, addresses ( barangay ), farm_parcels ( farm_size_hectares ) ),
  units ( name ), commodities ( name, unit ),
  distribution_events ( event_id, event_date, program_name, status, completed_at, is_deleted )
`;

// Status, and so each farmer's acknowledgement (Completed = Acknowledged on
// completedAt), is one value per distribution, not the unused per-claim
// column — every row from the same distribution reports the same value.
function mapBeneficiaryReportRow(row) {
  const event = row.distribution_events;
  return {
    claimId: row.claim_id,
    farmerId: row.farmer_id,
    eventId: row.event_id,
    firstName: row.farmers?.first_name ?? "",
    lastName: row.farmers?.surname ?? "",
    rsbsaNo: row.farmers?.rsbsa_no ?? "",
    barangay: row.farmers?.addresses?.[0]?.barangay ?? "",
    commodity: row.commodities?.name ?? "",
    unit: row.units?.name ?? row.commodities?.unit ?? "kg",
    farmSize: row.farm_size_hectares != null ? Number(row.farm_size_hectares) : farmSummary(row.farmers?.farm_parcels).farmSize,
    quantity: Number(row.quantity_received),
    eventDate: event?.event_date,
    program: event?.program_name,
    status: dbStatusToLabel(event?.status ?? "ongoing"),
    completedAt: event?.completed_at ?? null,
  };
}

export async function listBeneficiaryReport() {
  const { data, error } = await supabase.from("distribution_claims").select(BENEFICIARY_REPORT_SELECT);
  if (error) throw error;
  return data.filter((row) => row.distribution_events && !row.distribution_events.is_deleted).map(mapBeneficiaryReportRow);
}

// Same-commodity/program/year duplicate check — one call per tagged chip.
export async function checkDuplicateDistribution({ farmerId, commodityId, programName, year, excludeEventId }) {
  const { data, error } = await supabase.rpc("find_duplicate_distribution", {
    p_farmer_id: farmerId,
    p_commodity_id: commodityId,
    p_program_name: programName,
    p_year: year,
    p_exclude_event_id: excludeEventId ?? null,
  });
  if (error) throw error;
  const row = data?.[0];
  if (!row) return null;
  return { eventId: row.event_id, program: row.program_name, date: row.event_date, quantity: Number(row.quantity_received) };
}

// "Tag by type of farmer": the Active farmers of one type in the
// distribution's barangay, each with their farm size and — when a commodity
// and program are given — the same-commodity/program/year distribution they
// already got. MAO Admin only (the database returns nothing to anyone else).
export async function listFarmersOfType({ farmerTypeId, barangayId, commodityId = null, programName = null, year = null, excludeEventId = null }) {
  const { data, error } = await supabase.rpc("farmers_of_type", {
    p_farmer_type_id: Number(farmerTypeId),
    p_barangay_id: barangayId ? Number(barangayId) : null,
    p_commodity_id: commodityId ? Number(commodityId) : null,
    p_program_name: programName || null,
    p_year: year,
    p_exclude_event_id: excludeEventId ?? null,
  });
  if (error) throw error;
  return (data ?? []).map((r) => ({
    id: r.farmer_id,
    rsbsaNo: r.rsbsa_no,
    firstName: r.first_name,
    lastName: r.surname,
    barangay: r.barangay ?? "",
    sitioPurok: r.sitio_purok ?? "",
    farmSize: Number(r.farm_size_hectares) || 0,
    avatarUrl: r.avatar_url ?? null,
    status: "Active",
    duplicate: r.duplicate_program
      ? { program: r.duplicate_program, date: r.duplicate_date, quantity: Number(r.duplicate_quantity) }
      : null,
  }));
}

export async function markAllBeneficiariesReceived(eventId) {
  const { error } = await supabase.rpc("mark_all_beneficiaries_received", { p_event_id: eventId });
  if (error) throw error;
}

// Both saves go through save_distribution (database function): the event,
// its item and the full list of tagged farmers are written in one
// transaction, so nothing is half-saved if the connection drops.
// taggedBeneficiaries: [{ farmerId, quantity, overrideReason,
// adjustmentReason }] — when non-empty, its quantities are the item's total
// and beneficiaries_count follows the list; an empty list removes every
// tagged farmer. A quantity that differs from farm size × allocation per
// hectare needs its adjustmentReason (the database refuses it otherwise).
// recompute: the admin chose to use the commodity's current rate for a row
// saved with an older one (otherwise an unchanged row keeps its saved rate).
// adjustment: a quantity changed in the Adjust quantity window this time —
// { reason, attachments: [{ path, name }] }; the database refuses an
// adjustment without a reason (10+ characters) and a supporting document.
const toBeneficiaryPayload = (list) =>
  list.map((b) => ({
    farmer_id: b.farmerId,
    quantity_received: b.quantity,
    duplicate_override_reason: b.overrideReason || null,
    adjustment_reason: b.adjustment?.reason ?? (b.adjustmentReason || null),
    ...(b.adjustment ? { adjusted: true, attachments: b.adjustment.attachments.map(({ path, name }) => ({ path, name })) } : {}),
    ...(b.recompute ? { recompute: true } : {}),
    // A rate for this distribution only (the commodity keeps its own).
    ...(b.rate != null ? { rate: b.rate } : {}),
  }));

// ---------------------------------------------------------------------------
// Quantity adjustments: supporting documents (private bucket, MAO Admin) and
// the history of each adjustment.
// ---------------------------------------------------------------------------
const ADJUSTMENT_BUCKET = "distribution-adjustments";
export const ADJUSTMENT_MAX_BYTES = 10 * 1024 * 1024;
export const isAdjustmentFileType = (file) => /^image\//.test(file.type) || file.type === "application/pdf";

// Uploads one document chosen in the Adjust quantity window: { path, name, size, type }.
export async function uploadAdjustmentDocument(file) {
  const safe = file.name.replace(/[^\w.-]+/g, "_").slice(-80) || "document";
  const path = `pending/${crypto.randomUUID()}/${safe}`;
  const { error } = await supabase.storage.from(ADJUSTMENT_BUCKET).upload(path, file, { contentType: file.type });
  if (error) throw error;
  return { path, name: file.name, size: file.size, type: file.type };
}

// A document removed from the window before the adjustment is saved.
export async function removeAdjustmentDocument(path) {
  const { error } = await supabase.storage.from(ADJUSTMENT_BUCKET).remove([path]);
  if (error) throw error;
}

export async function adjustmentDocumentUrl(path) {
  const { data, error } = await supabase.storage.from(ADJUSTMENT_BUCKET).createSignedUrl(path, 600);
  if (error) throw error;
  return data.signedUrl;
}

// Every adjustment of one farmer's quantity in a distribution, newest first.
export async function listQuantityAdjustments(eventId, farmerId) {
  const { data, error } = await supabase
    .from("distribution_claim_adjustments")
    .select("adjustment_id, old_quantity, new_quantity, reason, attachments, adjusted_at, adjuster:profiles!adjusted_by ( full_name )")
    .eq("event_id", eventId)
    .eq("farmer_id", farmerId)
    .order("adjusted_at", { ascending: false });
  if (error) throw error;
  return (data ?? []).map((r) => ({
    id: r.adjustment_id,
    oldQuantity: numberOrNull(r.old_quantity),
    newQuantity: Number(r.new_quantity),
    reason: r.reason,
    attachments: r.attachments ?? [],
    at: r.adjusted_at,
    by: r.adjuster?.full_name ?? "MAO Admin",
  }));
}

// Ids from a <select> arrive as text; numeric ones are sent as numbers.
const idOf = (v) => (v === "" || v == null ? null : /^\d+$/.test(String(v)) ? Number(v) : v);

async function readDistribution(eventId) {
  const { data, error } = await supabase.from("distribution_events").select(SELECT).eq("event_id", eventId).single();
  if (error) throw error;
  const summaries = await fetchSummaries([eventId]);
  return mapDistribution(data, summaries.get(eventId));
}

export async function createDistribution({ program, venue, barangay, beneficiaries, commodityId, unitId = null, quantity, allocationKg = null, fundingSource, status, taggedBeneficiaries = [] }) {
  const { data: eventId, error } = await supabase.rpc("save_distribution", {
    p_event_id: null,
    p_event: {
      program_name: program,
      venue,
      barangay,
      funding_source: fundingSource || null,
      status: labelToDbStatus(status || "Ongoing"),
      event_date: todayIso(),
      beneficiaries_count: Number(beneficiaries) || 0,
      allocation_kg: allocationKg,
      // The unit it's given in (default: the commodity's).
      ...(unitId ? { unit_id: Number(unitId) } : {}),
    },
    p_item_id: null,
    p_commodity_id: idOf(commodityId),
    p_quantity: Number(quantity) || 0,
    p_beneficiaries: toBeneficiaryPayload(taggedBeneficiaries),
  });
  if (error) throw error;
  return readDistribution(eventId);
}

// Edits the event fields plus its first item's commodity/quantity (the
// same single-item shape createDistribution uses — this app has no
// stock/inventory tracking to reconcile, "Total Distributed" is always
// computed live from distribution_event_items, so overwriting the
// quantity here is all that's needed, no delta math). Distributions
// seeded with more than one item keep their other items untouched.
// save_distribution only lets the MAO Admin do this. `status` is only
// passed when the admin changed it, so status_updated_by/at stay accurate.
// With no farmers tagged, the recorded beneficiary count is left as it was.
export async function updateDistribution(eventId, { date, program, venue, barangay, fundingSource, status, commodityId, unitId = null, quantity, allocationKg = null, itemId, taggedBeneficiaries = [] }) {
  const { error } = await supabase.rpc("save_distribution", {
    p_event_id: eventId,
    p_event: {
      program_name: program,
      venue,
      barangay,
      funding_source: fundingSource || null,
      event_date: date,
      allocation_kg: allocationKg,
      ...(unitId ? { unit_id: Number(unitId) } : {}),
      ...(status ? { status: labelToDbStatus(status) } : {}),
    },
    p_item_id: itemId ?? null,
    p_commodity_id: idOf(commodityId),
    p_quantity: Number(quantity) || 0,
    p_beneficiaries: toBeneficiaryPayload(taggedBeneficiaries),
  });
  if (error) throw error;
  return readDistribution(eventId);
}

// RLS ("events: MAO writes") already restricts this to mao_admin — FA
// President rows never match, so .maybeSingle() coming back empty means
// either the row vanished or the caller isn't allowed to touch it.
export async function updateDistributionStatus(eventId, status) {
  const { data: auth } = await supabase.auth.getUser();
  const { data, error } = await supabase
    .from("distribution_events")
    .update({
      status: labelToDbStatus(status),
      status_updated_by: auth?.user?.id ?? null,
      status_updated_at: new Date().toISOString(),
    })
    .eq("event_id", eventId)
    .select(SELECT)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Couldn't update this distribution's status — refresh and try again.");
  const summaries = await fetchSummaries([eventId]);
  return mapDistribution(data, summaries.get(eventId));
}

// Soft delete — sets is_deleted/deleted_at/deleted_by instead of removing
// the row, so distribution_event_items (and any claims against them) are
// preserved. RLS restricts this to mao_admin the same way it does status.
export async function deleteDistribution(eventId) {
  const { data: auth } = await supabase.auth.getUser();
  const { data, error } = await supabase
    .from("distribution_events")
    .update({
      is_deleted: true,
      deleted_at: new Date().toISOString(),
      deleted_by: auth?.user?.id ?? null,
    })
    .eq("event_id", eventId)
    .select("event_id")
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("Couldn't delete this distribution — refresh and try again.");
  return eventId;
}
