// Shared stats/reference helpers for the AgriShare web frontend. Shapes
// mirror the ERD (tbl_Farmers, tbl_Distributions, tbl_Commodities, tbl_Requests)
// and match exactly what src/lib/api/*.js maps Supabase rows into, so these
// pure functions work unchanged whether fed real or (in tests) fake records.

import { totalsByCommodity } from "../lib/quantity.js";

// Totals per commodity and unit (never different commodities or units in one
// number): [{ key, name, unit, quantity }], largest first, and the most
// distributed one.
export function computeCommodityStats(commodityList, distributionList) {
  const entries = totalsByCommodity(distributionList.flatMap((d) => d.items)).sort((a, b) => b.quantity - a.quantity);
  const top = entries[0] ?? { name: commodityList[0]?.name ?? "-", unit: "", quantity: 0 };
  return { entries, mostDistributedName: top.name, mostDistributedQty: top.quantity, mostDistributedUnit: top.unit };
}

export const reportTypes = ["Beneficiary List", "Distribution Summary", "Liquidation Report", "Accomplishment Report", "Attendance Sheet", "Harvest Report", "List of Farmers"];

// Buckets real distribution quantities by month for whichever year the data
// actually falls in (the most recent event's year), instead of assuming
// "this year" — seed/demo data and today's calendar date won't usually match.
// `key`: one commodity in one unit (totalsByCommodity's key): only its
// quantities are added up, never different commodities or units.
export function computeDistributionTrend(distributionList, key = null) {
  const year = distributionList.reduce((latest, d) => {
    const y = new Date(d.date).getFullYear();
    return Number.isFinite(y) && y > latest ? y : latest;
  }, new Date().getFullYear());

  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const trend = months.map((month) => ({ month, quantity: 0 }));
  for (const d of distributionList) {
    const date = new Date(d.date);
    if (date.getFullYear() !== year) continue;
    for (const i of d.items) {
      if (key && `${i.name}\u0000${i.unit || "kg"}` !== key) continue;
      trend[date.getMonth()].quantity = Math.round((trend[date.getMonth()].quantity + Number(i.quantity || 0)) * 100) / 100;
    }
  }
  return { year, trend };
}

// The commodities given most, each in its own unit (no "Others" total: that
// would add different commodities together).
export function computeDistributionByCommodity(commodityList, distributionList, topN = 4) {
  const { entries } = computeCommodityStats(commodityList, distributionList);
  return entries.slice(0, topN).map((t) => ({ key: t.key, name: t.name, unit: t.unit, value: t.quantity }));
}

export function computeRequestStats(list) {
  const total = list.length;
  const pending = list.filter((r) => r.status === "Pending").length;
  const forwarded = list.filter((r) => r.status === "Forwarded").length;
  const approved = list.filter((r) => r.status === "Approved").length;
  const rejected = list.filter((r) => r.status === "Rejected").length;
  return { total, pending, forwarded, approved, rejected };
}

// A farmer's own status is only Active/Inactive — validation belongs to
// proof-of-planting submissions (see computeSubmissionStats).
export function computeFarmerStats(list) {
  const total = list.length;
  const active = list.filter((f) => f.status === "Active").length;
  const inactive = total - active;
  return { total, active, inactive };
}

export function computeSubmissionStats(submissions) {
  const total = submissions.length;
  const approved = submissions.filter((s) => s.status === "Approved").length;
  const pending = submissions.filter((s) => s.status === "Pending").length;
  const rejected = submissions.filter((s) => s.status === "Rejected").length;
  return { total, approved, pending, rejected };
}
