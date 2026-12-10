import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import PrintLayout, { Cols, KV, Signatures, usePrintOrientation } from "../components/print/PrintLayout.jsx";
import { computeCommodityStats } from "../data/mockData.js";
import { listFarmers } from "../lib/api/farmers.js";
import { listBeneficiaryReport, listDistributions } from "../lib/api/distributions.js";
import { listCommodities } from "../lib/api/commodities.js";
import { listSubmissions } from "../lib/api/cropValidation.js";
import { listRequests } from "../lib/api/requests.js";
import { reviewLabel } from "../lib/requestStatus.js";
import { listHarvestReports, totals as harvestTotals } from "../lib/api/harvest.js";
import { formatKg } from "../lib/allocation.js";
import { friendlyError } from "../lib/friendlyError.js";
import { acknowledgementLabel, dateReceived, isCompleted } from "../lib/distributionStatus.js";
import { formatDate, formatDateNumeric } from "../lib/dates.js";
import { formatItemsTotal, formatQuantity } from "../lib/quantity.js";
import { listEntries } from "../lib/api/lists.js";
import { entryForText, inBarangay } from "../lib/listMatch.js";
import { useAuth } from "../context/AuthContext.jsx";

// Wide tables open in landscape (the toolbar switches; the choice is kept
// per report type).
const WIDE_REPORTS = ["Beneficiary List", "Harvest Report", "List of Farmers", "Attendance Sheet"];
// One barangay chosen (always, for a Farmers' Association President): its
// name is in the header, so no Barangay column.
const oneBarangay = (filters) => !!filters.barangay && filters.barangay !== "All Barangays";
// "Caburnay, Analyn" (wraps between the parts, never inside a word).
const lastFirst = (c) => `${c.lastName}, ${c.firstName}`;

export default function PrintReport() {
  const [searchParams] = useSearchParams();
  const reportType = searchParams.get("type") || "Accomplishment Report";
  const dateFrom = searchParams.get("dateFrom") || "";
  const dateTo = searchParams.get("dateTo") || "";
  const status = searchParams.get("status") || "All Status";
  const commodity = searchParams.get("commodity") || "All Commodities";
  // A Farmers' Association President's reports are their barangay's.
  const { user } = useAuth();
  const barangay = user?.role === "FA President" && user.barangayName ? user.barangayName : searchParams.get("barangay") || "All Barangays";
  const sex = searchParams.get("sex") || "All";
  const association = searchParams.get("association") || "All";
  const farmerType = searchParams.get("farmerType") || "All Types";

  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    // includeDeleted: the Liquidation Report totals historical distributions
    // per commodity, so a since-deleted commodity must still get its row —
    // AccomplishmentReport's "types available" count filters back down to
    // active ones itself.
    Promise.all([listFarmers(), listDistributions(), listCommodities({ includeDeleted: true }), listBeneficiaryReport(), listSubmissions(), listRequests(), listHarvestReports(), listEntries("barangays")])
      .then(([farmers, distributions, commodities, beneficiaryClaims, submissions, requests, harvests, barangays]) =>
        setData({ farmers, distributions, commodities, beneficiaryClaims, submissions, requests, harvests, barangays }),
      )
      .catch((err) => setError(friendlyError(err, "Couldn't load this report.")));
  }, []);


  if (error) {
    return <div className="pr-message" role="alert">{error}</div>;
  }
  if (!data) {
    return <div className="pr-message">Loading…</div>;
  }

  const subtitleParts = [];
  // The Harvest Report's range is on the harvest date; the List of Farmers'
  // on the date registered.
  const farmerList = reportType === "List of Farmers";
  const rangeLabel = reportType === "Harvest Report" ? "Harvest Date" : farmerList ? "Registered" : "Date Range";
  if (dateFrom && dateTo) subtitleParts.push(`${rangeLabel}: ${formatDate(dateFrom)} to ${formatDate(dateTo)}`);
  else if (dateFrom) subtitleParts.push(`${reportType === "Harvest Report" ? "Harvested from" : farmerList ? "Registered from" : "From"}: ${formatDate(dateFrom)}`);
  else if (dateTo) subtitleParts.push(`${reportType === "Harvest Report" ? "Harvested through" : farmerList ? "Registered through" : "Through"}: ${formatDate(dateTo)}`);
  if (status !== "All Status") subtitleParts.push(`Status: ${status}`);
  if (barangay !== "All Barangays") subtitleParts.push(`Barangay: ${barangay}`);
  if (!farmerList && commodity !== "All Commodities") subtitleParts.push(`Commodity: ${commodity}`);
  if (farmerList && farmerType !== "All Types") subtitleParts.push(`Type of farmer: ${farmerType}`);
  if (farmerList && sex !== "All") subtitleParts.push(`Sex: ${sex}`);
  if (farmerList && association !== "All") subtitleParts.push(association === "None" ? "No farmers' association" : `Association: ${association}`);

  const filters = { barangay, commodity, dateFrom, dateTo, status, sex, association, farmerType, barangays: data.barangays };

  return (
    <PrintLayout title={reportType} subtitle={subtitleParts.join(" · ") || undefined} backTo="/reports" landscape={WIDE_REPORTS.includes(reportType)} orientationKey={reportType} barangayLine={barangay === "All Barangays" ? "ALL BARANGAYS" : `Barangay ${barangay}`}>
      {reportType === "Beneficiary List" && (
        <BeneficiaryList claims={data.beneficiaryClaims} distributions={data.distributions} filters={filters} />
      )}
      {reportType === "Distribution Summary" && <DistributionSummary distributions={data.distributions} filters={filters} />}
      {reportType === "Liquidation Report" && <LiquidationReport commodities={data.commodities} distributions={data.distributions} filters={filters} />}
      {reportType === "Accomplishment Report" && <AccomplishmentReport {...data} filters={filters} />}
      {reportType === "Attendance Sheet" && <AttendanceSheet claims={data.beneficiaryClaims} filters={filters} />}
      {reportType === "Harvest Report" && <HarvestReport harvests={data.harvests} filters={filters} />}
      {farmerList && <FarmerList farmers={data.farmers} filters={filters} />}
      <Signatures />
    </PrintLayout>
  );
}

// Case-insensitive on program/commodity (freeform text now, see Part 1) so
// "RCEF Seed Distribution" and "rcef seed distribution" aren't treated as
// different programs.
const ciEquals = (a, b) => (a || "").trim().toLowerCase() === (b || "").trim().toLowerCase();

// Is a record (its barangay text, or id) in the report's barangay? Former
// names count ("Langapud" is Langapod).
const allBarangays = (f) => f.barangay === "All Barangays";
function inReportBarangay(f, text, id = null) {
  if (allBarangays(f)) return true;
  const chosen = entryForText(f.barangays ?? [], f.barangay);
  return chosen ? inBarangay(f.barangays, String(chosen.id), id, text) : ciEquals(text, f.barangay);
}
// A record's barangay under its current name.
const barangayOf = (f, text) => entryForText(f.barangays ?? [], text)?.name ?? (text || "—");

// "By barangay" subtotals, shown when the report covers all barangays.
// columns: [{ label, value(list) , num }].
function ByBarangay({ filters, items, textOf, columns }) {
  if (!allBarangays(filters) || items.length === 0) return null;
  const groups = new Map();
  for (const it of items) {
    const name = barangayOf(filters, textOf(it));
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(it);
  }
  const rows = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
  return (
    <>
      <div className="pr-section-label" style={{ marginTop: 18 }}>By Barangay</div>
      <table className="pr-items-table">
        <thead>
          <tr>
            <th>Barangay</th>
            {columns.map((c) => <th key={c.label} className={c.num ? "pr-num" : undefined}>{c.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, list]) => (
            <tr key={name}>
              <td>{name}</td>
              {columns.map((c) => <td key={c.label} className={c.num ? "pr-num" : undefined}>{c.value(list)}</td>)}
            </tr>
          ))}
          <tr className="pr-items-total">
            <td>All barangays</td>
            {columns.map((c) => <td key={c.label} className={c.num ? "pr-num" : undefined}>{c.value(items)}</td>)}
          </tr>
        </tbody>
      </table>
    </>
  );
}
const count = (list) => list.length.toLocaleString();
// Each commodity in its own unit (never one number for different ones).
const qtyOf = (list) => formatItemsTotal(list) || "—";

function filterClaims(claims, filters) {
  const { commodity, dateFrom, dateTo, status } = filters;
  return claims
    .filter((c) => inReportBarangay(filters, c.barangay, c.barangayId))
    .filter((c) => commodity === "All Commodities" || ciEquals(c.commodity, commodity))
    .filter((c) => status === "All Status" || c.status === status)
    .filter((c) => !dateFrom || (c.eventDate ?? "") >= dateFrom)
    .filter((c) => !dateTo || (c.eventDate ?? "") <= dateTo);
}

function filterDistributions(distributions, filters) {
  const { commodity, dateFrom, dateTo, status } = filters;
  return distributions
    .filter((d) => inReportBarangay(filters, d.barangay, d.barangayId))
    .filter((d) => !commodity || commodity === "All Commodities" || d.items.some((i) => ciEquals(i.name, commodity)))
    .filter((d) => status === "All Status" || d.status === status)
    .filter((d) => !dateFrom || (d.date ?? "") >= dateFrom)
    .filter((d) => !dateTo || (d.date ?? "") <= dateTo);
}

// Built from tagged distribution_claims rows (Phase 2), not the farmers
// table — a farmer only appears once per distribution they were actually
// tagged in, with the real quantity they were given, the distribution's
// status, and their acknowledgement (Acknowledged with the Date Received
// once the distribution is Completed, otherwise Pending).
// Older distributions recorded before per-farmer tagging only have a
// numeric headcount and no claims at all — those still get one summary row
// each (clearly marked as not individually tagged) instead of silently
// disappearing from the report.
function BeneficiaryList({ claims, distributions, filters }) {
  const rows = filterClaims(claims, filters);
  const untaggedRows = filterDistributions(distributions, filters).filter((d) => d.taggedBeneficiaryCount === 0 && d.beneficiaries > 0);
  const qty = (n, unit) => `${n.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${unit || "kg"}`;
  const brgyCol = !oneBarangay(filters);

  return (
    <div className="pr-section">
      <table className="pr-items-table pr-dense-table">
        <Cols
          portrait={brgyCol ? [16.5, 14, 10.5, 11.5, 6.5, 10, 9.5, 12, 9.5] : [16.5, 19, 15.5, 6.5, 10, 9.5, 12, 11]}
          landscape={brgyCol ? [13, 18, 11, 15, 7, 8, 9, 10.5, 8.5] : [13, 24, 20, 7, 8, 9, 10.5, 8.5]}
        />
        <thead>
          <tr>
            <th>RSBSA No.</th>
            <th>Name of Beneficiary</th>
            {brgyCol && <th>Barangay</th>}
            <th>Commodity</th>
            <th className="pr-num">Farm (ha)</th>
            <th className="pr-num">Qty</th>
            <th className="pr-center">Date</th>
            <th className="pr-center">Acknowledged</th>
            <th className="pr-center">Date Rcvd</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c) => (
            <tr key={c.claimId}>
              <td className="pr-nowrap">{c.rsbsaNo}</td>
              <td>{lastFirst(c)}</td>
              {brgyCol && <td>{barangayOf(filters, c.barangay)}</td>}
              <td>{c.commodity}</td>
              <td className="pr-num">{c.farmSize > 0 ? c.farmSize.toFixed(2) : "—"}</td>
              <td className="pr-num pr-nowrap">{qty(c.quantity, c.unit)}</td>
              <td className="pr-center pr-nowrap">{formatDateNumeric(c.eventDate)}</td>
              <td className="pr-center pr-nowrap">{acknowledgementLabel(c)}</td>
              <td className="pr-center pr-nowrap">{dateReceived({ ...c, date: c.eventDate })}</td>
            </tr>
          ))}
          {untaggedRows.map((d) => (
            <tr key={`untagged-${d.id}`}>
              <td colSpan={2} className="agri-muted">{d.beneficiaries} beneficiaries (not individually tagged)</td>
              {brgyCol && <td>{d.barangay}</td>}
              <td>{d.items.map((i) => i.name).join(", ")}</td>
              <td className="pr-num">—</td>
              <td className="pr-num pr-nowrap">{formatItemsTotal(d.items, { names: "never" })}</td>
              <td className="pr-center pr-nowrap">{formatDateNumeric(d.date)}</td>
              <td className="pr-center pr-nowrap">{acknowledgementLabel(d)}</td>
              <td className="pr-center pr-nowrap">{dateReceived(d)}</td>
            </tr>
          ))}
          {rows.length > 0 && (
            <tr className="pr-items-total">
              <td colSpan={brgyCol ? 5 : 4}>{rows.length.toLocaleString()} {rows.length === 1 ? "beneficiary" : "beneficiaries"}</td>
              <td className="pr-num">{formatItemsTotal(rows)}</td>
              <td colSpan={3} />
            </tr>
          )}
        </tbody>
      </table>
      {rows.length === 0 && untaggedRows.length === 0 && (
        <div className="pr-empty" style={{ marginTop: 12 }}>No beneficiaries match these filters.</div>
      )}
      <ByBarangay filters={filters} items={rows} textOf={(c) => c.barangay} columns={[{ label: "Beneficiaries", value: count, num: true }, { label: "Quantity", value: qtyOf, num: true }]} />
    </div>
  );
}

function DistributionSummary({ distributions, filters }) {
  const rows = filterDistributions(distributions, filters);

  return (
    <div className="pr-section">
      <table className="pr-items-table">
        <thead>
          <tr>
            <th>ID</th>
            <th>Date</th>
            <th>Program</th>
            <th>Barangay</th>
            <th className="pr-num">Beneficiaries</th>
            <th className="pr-num pr-col-pad-left">Quantity</th>
            <th className="pr-col-pad-left">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((d) => (
            <tr key={d.id}>
              <td>{d.id}</td>
              <td>{formatDateNumeric(d.date)}</td>
              <td>{d.program}</td>
              <td>{barangayOf(filters, d.barangay)}</td>
              <td className="pr-num">{d.taggedBeneficiaryCount > 0 ? d.taggedBeneficiaryCount : `${d.beneficiaries} (not tagged)`}</td>
              <td className="pr-num pr-col-pad-left">{formatItemsTotal(d.items)}</td>
              <td className="pr-col-pad-left">{d.status}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && <div className="pr-empty" style={{ marginTop: 12 }}>No matching distributions.</div>}
      <ByBarangay
        filters={filters}
        items={rows}
        textOf={(d) => d.barangay}
        columns={[
          { label: "Distributions", value: count, num: true },
          { label: "Beneficiaries", value: (l) => l.reduce((s, d) => s + (d.taggedBeneficiaryCount > 0 ? d.taggedBeneficiaryCount : d.beneficiaries || 0), 0).toLocaleString(), num: true },
          { label: "Quantity", value: (l) => formatItemsTotal(l.flatMap((d) => d.items)), num: true },
        ]}
      />
    </div>
  );
}

// RSBSA/Name/Commodity/Qty/blank Signature — for farmers to sign as
// physical proof of receipt at the distribution site.
function AttendanceSheet({ claims, filters }) {
  const rows = filterClaims(claims, filters);
  const brgyCol = !oneBarangay(filters);

  return (
    <div className="pr-section">
      <table className="pr-items-table pr-dense-table pr-sign-table">
        <Cols
          portrait={brgyCol ? [4, 17, 22, 11, 15, 9, 22] : [4, 17, 26, 19, 9, 25]}
          landscape={brgyCol ? [4, 13, 24, 11, 15, 8, 25] : [4, 13, 28, 19, 8, 28]}
        />
        <thead>
          <tr>
            <th className="pr-num">No.</th>
            <th>RSBSA No.</th>
            <th>Name of Farmer</th>
            {brgyCol && <th>Barangay</th>}
            <th>Commodity</th>
            <th className="pr-num">Qty</th>
            <th>Signature</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((c, i) => (
            <tr key={c.claimId}>
              <td className="pr-num">{i + 1}</td>
              <td className="pr-nowrap">{c.rsbsaNo}</td>
              <td>{lastFirst(c)}</td>
              {brgyCol && <td>{barangayOf(filters, c.barangay)}</td>}
              <td>{c.commodity}</td>
              <td className="pr-num pr-nowrap">{c.quantity.toLocaleString(undefined, { maximumFractionDigits: 2 })} {c.unit}</td>
              <td>&nbsp;</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && <div className="pr-empty" style={{ marginTop: 12 }}>No tagged beneficiaries match these filters.</div>}
      <ByBarangay filters={filters} items={rows} textOf={(c) => c.barangay} columns={[{ label: "Beneficiaries", value: count, num: true }]} />
    </div>
  );
}

// Only Completed distributions count (items released and signed for).
function LiquidationReport({ commodities, distributions, filters }) {
  const scoped = filterDistributions(distributions, filters).filter(isCompleted);
  // Each commodity's totals, in every unit it was given in ("120 kg · 4 bags").
  const { entries } = computeCommodityStats(commodities, scoped);

  return (
    <div className="pr-section">
      <table className="pr-items-table">
        <thead>
          <tr>
            <th>ID</th>
            <th>Name</th>
            <th>Category</th>
            <th className="pr-num pr-col-pad-left">Total Distributed</th>
          </tr>
        </thead>
        <tbody>
          {commodities.map((c) => (
            <tr key={c.id}>
              <td>{c.id}</td>
              <td>{c.name}</td>
              <td>{c.category}</td>
              <td className="pr-num pr-col-pad-left">{entries.some((t) => t.name === c.name) ? formatItemsTotal(entries.filter((t) => t.name === c.name), { names: "never" }) : formatQuantity(0, c.unit)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <ByBarangay
        filters={filters}
        items={scoped}
        textOf={(d) => d.barangay}
        columns={[{ label: "Completed Distributions", value: count, num: true }, { label: "Total Distributed", value: (l) => formatItemsTotal(l.flatMap((d) => d.items)), num: true }]}
      />
    </div>
  );
}

function AccomplishmentReport({ farmers, distributions, commodities, submissions, requests = [], harvests = [], filters }) {
  // Distribution-activity figures respect the report's date/status/barangay
  // filters (this is the period being reported on); the farmer roster and
  // commodity catalog are current-state counts, not scoped to a period.
  // Only Completed distributions count as accomplished.
  const completed = filterDistributions(distributions, filters).filter(isCompleted);
  const totalQty = formatItemsTotal(completed.flatMap((d) => d.items));
  // The farmers, submissions and requests of the report's barangay.
  farmers = farmers.filter((f) => inReportBarangay(filters, f.barangay, f.barangayId));
  submissions = submissions.filter((s) => inReportBarangay(filters, s.farmer?.barangay, s.farmer?.barangayId));
  requests = requests.filter((r) => inReportBarangay(filters, r.barangay, r.barangayId));
  const active = farmers.filter((f) => f.status === "Active").length;
  // Validation is per proof-of-planting submission, not per farmer.
  const approvedSubmissions = submissions.filter((s) => s.status === "Approved").length;

  return (
    <div className="pr-section">
      <div className="pr-section-label">Accomplishment Summary</div>
      <div className="pr-kv-grid">
        <KV label="Total Registered Farmers" value={farmers.length} />
        <KV label="Active Farmers" value={active} />
        <KV label="Proof of Planting Approved" value={`${approvedSubmissions} of ${submissions.length} submissions`} />
        <KV label="Completed Distribution Activities" value={completed.length} />
        <KV label="Total Quantity Distributed" value={totalQty} />
        <KV label="Commodities Available" value={commodities.filter((c) => !c.deletedAt).length} />
        <KV label="Harvest Reported" value={harvestSummary(filterHarvests(harvests, { ...filters, status: "All Status", commodity: "All Commodities" }))} />
        <KV label="Harvest Approved by the MAO" value={harvestSummary(filterHarvests(harvests, { ...filters, status: "Approved", commodity: "All Commodities" }))} />
      </div>
      <FarmerRequestCounts requests={requests} filters={filters} />
      {allBarangays(filters) && (
        <ByBarangay
          filters={filters}
          items={[...farmers.map((f) => ({ kind: "farmer", b: f.barangay, f })), ...submissions.map((s) => ({ kind: "planting", b: s.farmer?.barangay, s })), ...completed.map((d) => ({ kind: "distribution", b: d.barangay, d })), ...filterHarvests(harvests, { ...filters, status: "All Status", commodity: "All Commodities" }).map((h) => ({ kind: "harvest", b: h.barangay, h }))]}
          textOf={(x) => x.b}
          columns={[
            { label: "Farmers", value: (l) => l.filter((x) => x.kind === "farmer").length.toLocaleString(), num: true },
            { label: "Active", value: (l) => l.filter((x) => x.kind === "farmer" && x.f.status === "Active").length.toLocaleString(), num: true },
            { label: "Planting Approved", value: (l) => `${l.filter((x) => x.kind === "planting" && x.s.status === "Approved").length} of ${l.filter((x) => x.kind === "planting").length}`, num: true },
            { label: "Completed Distributions", value: (l) => l.filter((x) => x.kind === "distribution").length.toLocaleString(), num: true },
            { label: "Harvest Reported (kg)", value: (l) => formatKg(l.filter((x) => x.kind === "harvest").reduce((s, x) => s + (Number(x.h.yieldKg) || 0), 0)), num: true },
          ]}
        />
      )}
    </div>
  );
}

// The day a request was submitted, in Philippine time (YYYY-MM-DD), for the
// report's date range.
const manilaDate = (iso) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });

// Farmer requests submitted in the report's date range, by who filed them
// (the farmer, or the Farmers' Association President for the farmer) and
// status.
const REQUEST_STATUSES = ["Pending", "Approved", "Rejected"];
function FarmerRequestCounts({ requests = [], filters: { dateFrom, dateTo } }) {
  const inRange = requests.filter((r) => (!dateFrom || manilaDate(r.requestDate) >= dateFrom) && (!dateTo || manilaDate(r.requestDate) <= dateTo));
  const rows = [
    { label: "Submitted by the farmer", list: inRange.filter((r) => !r.filedByFa) },
    { label: "Filed by the Farmers' Association President", list: inRange.filter((r) => r.filedByFa) },
  ];
  const count = (list, status) => list.filter((r) => reviewLabel(r) === status).length;
  return (
    <>
      <div className="pr-section-label" style={{ marginTop: 18 }}>Farmer Requests</div>
      <table className="pr-items-table">
        <thead>
          <tr>
            <th>Filed by</th>
            {REQUEST_STATUSES.map((s) => <th key={s} className="pr-num">{s}</th>)}
            <th className="pr-num">Total</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}>
              <td>{r.label}</td>
              {REQUEST_STATUSES.map((s) => <td key={s} className="pr-num">{count(r.list, s)}</td>)}
              <td className="pr-num">{r.list.length}</td>
            </tr>
          ))}
          <tr className="pr-items-total">
            <td>Total</td>
            {REQUEST_STATUSES.map((s) => <td key={s} className="pr-num">{count(inRange, s)}</td>)}
            <td className="pr-num">{inRange.length}</td>
          </tr>
        </tbody>
      </table>
      {rows[1].list.length > 0 && (
        <div className="pr-note" style={{ marginTop: 6, fontSize: "0.72rem" }}>
          Filed by the Farmers&apos; Association President: {[...new Set(rows[1].list.map((r) => r.filedByName))].join(", ")}.
        </div>
      )}
    </>
  );
}

// List of Farmers (farmer masterlist): RSBSA No. first, sorted by last name,
// with a summary at the end (and the farmers of each type). Soft-deleted
// farmers are already excluded by listFarmers(). Filters: barangay, status,
// type of farmer, sex, farmers' association and the date registered.
function ageOn(birthDate, today = new Date()) {
  if (!birthDate) return null;
  const b = new Date(`${birthDate}T00:00:00`);
  let age = today.getFullYear() - b.getFullYear();
  if (today.getMonth() < b.getMonth() || (today.getMonth() === b.getMonth() && today.getDate() < b.getDate())) age--;
  return age;
}
// The middle initial stays on the first name's line (a non-breaking space).
const masterName = (f) => `${f.lastName}, ${f.firstName}${f.middleName ? ` ${f.middleName.trim()[0]}.` : ""}`;

function FarmerList({ farmers, filters }) {
  const { status, farmerType, sex, association, dateFrom, dateTo } = filters;
  const rows = farmers
    .filter((f) => inReportBarangay(filters, f.barangay, f.barangayId))
    .filter((f) => status === "All Status" || f.status === status)
    .filter((f) => farmerType === "All Types" || f.types.some((t) => ciEquals(t.name, farmerType)))
    .filter((f) => sex === "All" || f.sex === sex)
    .filter((f) => association === "All" || (association === "None" ? !f.orgAffiliation : ciEquals(f.orgAffiliation, association)))
    .filter((f) => !dateFrom || (f.dateRegistered ?? "") >= dateFrom)
    .filter((f) => !dateTo || (f.dateRegistered ?? "") <= dateTo)
    .sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName));
  const male = rows.filter((f) => f.sex === "Male").length;
  const active = rows.filter((f) => f.status === "Active").length;
  const area = rows.reduce((sum, f) => sum + (Number(f.farmSize) || 0), 0);
  // Farmers of each type (a farmer with two types counts under both).
  const byType = new Map();
  for (const f of rows) for (const t of f.types) byType.set(t.name, (byType.get(t.name) ?? 0) + 1);
  // Landscape: every column. Portrait: the sitio/purok and barangay share an
  // Address column and Age is left out (the birth date is there), so the
  // columns stay readable without text running past the cell borders.
  const wide = usePrintOrientation() === "landscape";
  const brgyCol = !oneBarangay(filters);
  const address = (f) => [f.sitioPurok, brgyCol ? barangayOf(filters, f.barangay) : null].filter(Boolean).join(", ") || "—";

  return (
    <div className="pr-section">
      <table className="pr-items-table pr-dense-table">
        {wide ? (
          <Cols portrait={[]} landscape={brgyCol ? [12, 12.5, 3.5, 7.5, 4, 8.5, 7, 9, 10, 5.5, 13, 7.5] : [12.5, 14.5, 3.5, 8, 4.5, 9, 8, 11, 6, 15, 8]} />
        ) : (
          <Cols portrait={[16.5, 12.5, 4.5, 9.5, 10.5, 10, 10, 6.5, 11.5, 8.5]} />
        )}
        <thead>
          <tr>
            <th>RSBSA No.</th>
            <th>Name of Farmer</th>
            <th className="pr-center">Sex</th>
            <th className="pr-center">Birth Date</th>
            {wide && <th className="pr-num">Age</th>}
            <th>Contact No.</th>
            {wide ? <th>Sitio/<wbr />Purok</th> : <th>Address</th>}
            {wide && brgyCol && <th>Barangay</th>}
            <th>Type of Farmer</th>
            <th className="pr-num">Farm (ha)</th>
            <th>Association</th>
            <th className="pr-center">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((f) => (
            <tr key={f.id}>
              <td className="pr-nowrap">{f.rsbsaNo}</td>
              <td>{masterName(f)}</td>
              <td className="pr-center">{f.sex === "Male" ? "M" : f.sex === "Female" ? "F" : ""}</td>
              <td className="pr-center pr-nowrap">{formatDateNumeric(f.birthDate)}</td>
              {wide && <td className="pr-num">{ageOn(f.birthDate) ?? "—"}</td>}
              <td className="pr-nowrap">{f.contactNo || "—"}</td>
              {wide ? <td>{f.sitioPurok || "—"}</td> : <td>{address(f)}</td>}
              {wide && brgyCol && <td>{barangayOf(filters, f.barangay)}</td>}
              <td>{f.types.map((t) => t.name).join(", ") || "—"}</td>
              <td className="pr-num">{f.farmSize > 0 ? Number(f.farmSize).toFixed(2) : "—"}</td>
              <td>{f.orgAffiliation || "—"}</td>
              <td className="pr-center">{f.status}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && <div className="pr-empty" style={{ marginTop: 12 }}>No farmers match these filters.</div>}
      <div className="pr-section-label" style={{ marginTop: 18 }}>Summary</div>
      <div className="pr-kv-grid">
        <KV label="Total Farmers" value={rows.length.toLocaleString()} />
        <KV label="Male / Female" value={`${male.toLocaleString()} / ${(rows.length - male).toLocaleString()}`} />
        <KV label="Active / Inactive" value={`${active.toLocaleString()} / ${(rows.length - active).toLocaleString()}`} />
        <KV label="Total Farm Area" value={`${area.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ha`} />
      </div>
      {byType.size > 0 && (
        <>
          <div className="pr-section-label" style={{ marginTop: 18 }}>By Type of Farmer</div>
          <table className="pr-items-table">
            <thead>
              <tr><th>Type of Farmer</th><th className="pr-num">Farmers</th></tr>
            </thead>
            <tbody>
              {[...byType.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name, n]) => (
                <tr key={name}><td>{name}</td><td className="pr-num">{n.toLocaleString()}</td></tr>
              ))}
            </tbody>
          </table>
          <div className="pr-note" style={{ fontSize: "8.5pt", marginTop: 4 }}>A farmer with more than one type is counted under each.</div>
        </>
      )}
      <ByBarangay
        filters={filters}
        items={rows}
        textOf={(f) => f.barangay}
        columns={[
          { label: "Farmers", value: count, num: true },
          { label: "Male / Female", value: (l) => `${l.filter((f) => f.sex === "Male").length} / ${l.filter((f) => f.sex !== "Male").length}`, num: true },
          { label: "Farm Area (ha)", value: (l) => l.reduce((s, f) => s + (Number(f.farmSize) || 0), 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }), num: true },
        ]}
      />
    </div>
  );
}


// Harvest reports in the report's filters: harvest date range, barangay,
// crop (commodity) and status (Pending / Approved / Rejected).
function filterHarvests(harvests, filters) {
  const { commodity, dateFrom, dateTo, status } = filters;
  return harvests
    .filter((h) => inReportBarangay(filters, h.barangay, h.barangayId))
    .filter((h) => commodity === "All Commodities" || ciEquals(h.commodityName, commodity))
    .filter((h) => status === "All Status" || h.status === status)
    .filter((h) => !dateFrom || (h.harvestDate ?? "") >= dateFrom)
    .filter((h) => !dateTo || (h.harvestDate ?? "") <= dateTo);
}

const fmt2 = (n) => (n == null ? "—" : n.toLocaleString(undefined, { maximumFractionDigits: 2 }));

// "12,400 kg from 5 reports (3.5 ha, 3,542.86 kg/ha)"
function harvestSummary(list) {
  const t = harvestTotals(list);
  if (!t.count) return "None";
  return `${formatKg(t.kg)} from ${t.count} ${t.count === 1 ? "report" : "reports"}${t.perHa != null ? ` (${fmt2(t.ha)} ha, ${fmt2(t.perHa)} kg/ha)` : ""}`;
}

// Harvest Report: one row per report (RSBSA No. first), then totals per
// crop. Kilograms only. The date range filters on the harvest date.
function HarvestReport({ harvests, filters }) {
  const rows = filterHarvests(harvests, filters).sort((a, b) => a.rsbsaNo.localeCompare(b.rsbsaNo) || (a.harvestDate ?? "").localeCompare(b.harvestDate ?? ""));
  const all = harvestTotals(rows);
  const byCrop = [...new Set(rows.map((r) => r.crop))].sort().map((crop) => ({ crop, ...harvestTotals(rows.filter((r) => r.crop === crop)) }));
  const brgyCol = !oneBarangay(filters);

  return (
    <div className="pr-section">
      <div className="pr-kv-grid">
        <KV label="Harvest Reports" value={all.count.toLocaleString()} />
        <KV label="Total Harvest" value={formatKg(all.kg)} />
        <KV label="Area Harvested" value={all.ha > 0 ? `${fmt2(all.ha)} ha` : "—"} />
        <KV label="Average Yield" value={all.perHa != null ? `${fmt2(all.perHa)} kg/ha` : "—"} />
      </div>
      <table className="pr-items-table pr-dense-table" style={{ marginTop: 14 }}>
        <Cols
          portrait={brgyCol ? [16.5, 15.5, 11, 14, 6.5, 8.5, 8.5, 10, 9.5] : [16.5, 22, 18.5, 6.5, 8.5, 8.5, 10, 9.5]}
          landscape={brgyCol ? [13, 17, 12, 17, 6.5, 8.5, 8, 9.5, 8.5] : [13, 22, 22, 6.5, 8.5, 8, 10, 10]}
        />
        <thead>
          <tr>
            <th>RSBSA No.</th>
            <th>Farmer</th>
            {brgyCol && <th>Barangay</th>}
            <th>Crop</th>
            <th className="pr-num">Area (ha)</th>
            <th className="pr-num">Harvest (kg)</th>
            <th className="pr-num">kg/ha</th>
            <th className="pr-center">Harvest Date</th>
            <th className="pr-center">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((h) => (
            <tr key={h.id}>
              <td className="pr-nowrap">{h.rsbsaNo}</td>
              <td>{h.farmerName}</td>
              {brgyCol && <td>{barangayOf(filters, h.barangay)}</td>}
              <td>{h.crop}</td>
              <td className="pr-num">{fmt2(h.areaHa)}</td>
              <td className="pr-num pr-nowrap">{fmt2(h.yieldKg)}</td>
              <td className="pr-num pr-nowrap">{fmt2(h.yieldPerHa)}</td>
              <td className="pr-center pr-nowrap">{formatDateNumeric(h.harvestDate)}</td>
              <td className="pr-center">{h.status}</td>
            </tr>
          ))}
          {rows.length > 0 && (
            <tr className="pr-items-total">
              <td colSpan={brgyCol ? 4 : 3}>Total ({rows.length.toLocaleString()} {rows.length === 1 ? "report" : "reports"})</td>
              <td className="pr-num">{fmt2(all.ha)}</td>
              <td className="pr-num">{fmt2(all.kg)}</td>
              <td className="pr-num">{fmt2(all.perHa)}</td>
              <td colSpan={2} />
            </tr>
          )}
        </tbody>
      </table>
      {rows.length === 0 && <div className="pr-empty" style={{ marginTop: 12 }}>No harvest reports match these filters.</div>}

      <ByBarangay
        filters={filters}
        items={rows}
        textOf={(h) => h.barangay}
        columns={[
          { label: "Reports", value: count, num: true },
          { label: "Area (ha)", value: (l) => fmt2(harvestTotals(l).ha), num: true },
          { label: "Harvest (kg)", value: (l) => fmt2(harvestTotals(l).kg), num: true },
        ]}
      />
      {byCrop.length > 1 && (
        <>
          <div className="pr-section-label" style={{ marginTop: 18 }}>By Crop</div>
          <table className="pr-items-table">
            <thead>
              <tr>
                <th>Crop</th>
                <th className="pr-num">Reports</th>
                <th className="pr-num">Area (ha)</th>
                <th className="pr-num">Harvest (kg)</th>
                <th className="pr-num">Average kg/ha</th>
              </tr>
            </thead>
            <tbody>
              {byCrop.map((c) => (
                <tr key={c.crop}>
                  <td>{c.crop}</td>
                  <td className="pr-num">{c.count}</td>
                  <td className="pr-num">{fmt2(c.ha)}</td>
                  <td className="pr-num">{fmt2(c.kg)}</td>
                  <td className="pr-num">{fmt2(c.perHa)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </div>
  );
}
