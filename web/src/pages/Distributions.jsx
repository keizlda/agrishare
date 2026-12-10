import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { CheckCircle2, ChevronDown, Pencil, Plus, Printer, Search, Trash2, Truck, X } from "lucide-react";
import Pill from "../components/ui/Pill.jsx";
import ConfirmDialog from "../components/ui/ConfirmDialog.jsx";
import TableFooter from "../components/ui/TableFooter.jsx";
import EmptyState from "../components/ui/EmptyState.jsx";
import Toast from "../components/ui/Toast.jsx";
import DateInput from "../components/ui/DateInput.jsx";
import FarmerTagInput from "../components/distributions/FarmerTagInput.jsx";
import AdjustQuantityModal from "../components/distributions/AdjustQuantityModal.jsx";
import AdjustmentHistoryModal from "../components/distributions/AdjustmentHistoryModal.jsx";
import CommodityPicker from "../components/commodities/CommodityPicker.jsx";
import { useAuth } from "../context/AuthContext.jsx";
import { useSupabaseList } from "../hooks/useSupabaseList.js";
import { usePagination } from "../hooks/usePagination.js";
import { useFitPageSize } from "../hooks/useFitPageSize.js";
import { useCardLabels } from "../hooks/useCardLabels.js";
import { useEscapeToClose } from "../hooks/useEscapeToClose.js";
import {
  checkDuplicateDistribution,
  createDistribution,
  deleteDistribution,
  listDistributionBeneficiaries,
  listDistributions,
  listFarmersOfType,
  updateDistribution,
  updateDistributionStatus,
} from "../lib/api/distributions.js";
import { listCommodities } from "../lib/api/commodities.js";
import { listEntries } from "../lib/api/lists.js";
import { formatDate, formatDateLong, formatDateNumeric, todayIso } from "../lib/dates.js";
import BarangayFilter from "../components/lists/BarangayFilter.jsx";
import { useBarangays } from "../hooks/useBarangays.js";
import { entryForText, inBarangay } from "../lib/listMatch.js";
import { formatItemsTotal, formatQuantity, isSplitQuantity, isWholeUnit, splitEqually } from "../lib/quantity.js";
import { computeAllocation, formatHectares, formatRate } from "../lib/allocation.js";
import { UnitSelect } from "../components/commodities/CommodityFields.jsx";
import { useUnits } from "../hooks/useUnits.js";
import { friendlyError } from "../lib/friendlyError.js";
import { DISTRIBUTION_STATUSES, completedOn } from "../lib/distributionStatus.js";
import { rowLinkProps } from "../lib/rowLink.js";

// New chips added during this edit split whatever's left after
// already-edited/loaded rows' quantities are subtracted from the total —
// existing saved rows (edited: true) keep their stored qty. The split is in
// whole units for sets, heads, bags… and in hundredths otherwise: everyone
// gets the same share rounded down and the remainder goes one unit (or
// 0.01) at a time to the first farmers, so the shares always add up to
// exactly the total (23 sets for 2 farmers → 12 and 11).
function redistributeQuantities(rows, totalQuantity, unit) {
  const unedited = rows.filter((r) => !r.edited);
  if (unedited.length === 0) return rows;
  const editedCents = rows.filter((r) => r.edited).reduce((sum, r) => sum + Math.round((Number(r.quantity) || 0) * 100), 0);
  const remaining = Math.max(Math.round((Number(totalQuantity) || 0) * 100) - editedCents, 0) / 100;
  const shares = splitEqually(remaining, unedited.length, unit);
  let seen = 0;
  return rows.map((r) => (r.edited ? r : { ...r, quantity: shares[seen++] }));
}

// Two statuses: Ongoing -> Completed (items released and beneficiaries
// signed). A new distribution always starts Ongoing; the MAO Admin marks it
// Completed from the status badge in the details (or in Edit). Completing a
// distribution records every tagged farmer as Acknowledged on that date —
// see lib/distributionStatus.js.
const STATUS_HELP = "Completed once the items are released and beneficiaries have signed. Setting it back to Ongoing clears the completion date.";

const EMPTY_FORM = {
  barangay: "",
  commodityId: "",
  program: "",
  venue: "",
  taggedBeneficiaries: [],
  quantity: "",
  fundingSource: "",
  status: "Ongoing",
};

export default function Distributions() {
  const { user } = useAuth();
  const isMAO = user?.role !== "FA President";
  const { data: distributions, setData: setDistributions, loading, error: loadError } = useSupabaseList(listDistributions);
  const [commodities, setCommodities] = useState([]);
  // ?status= preselects the status filter (the Dashboard's "ongoing" chip).
  const [searchParams, setSearchParams] = useSearchParams();
  const [statusFilter, setStatusFilter] = useState(() =>
    DISTRIBUTION_STATUSES.includes(searchParams.get("status")) ? searchParams.get("status") : "All",
  );
  const [search, setSearch] = useState("");
  const [barangayFilter, setBarangayFilter] = useState("all");
  const barangays = useBarangays();
  // The open distribution is in the URL (/distributions/:id), so a link or a
  // notification opens it directly and Back closes the drawer.
  const { id: routeId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const selectedId = routeId ? Number(routeId) : null;
  const openDistribution = (id) => navigate(`/distributions/${id}${location.search}`, { state: { fromList: true } });
  const closeDistribution = () => {
    if (location.state?.fromList) navigate(-1);
    else navigate(`/distributions${location.search}`, { replace: true });
  };
  const [modal, setModal] = useState(null); // null | { mode: "add" } | { mode: "edit", distribution }
  const [toast, setToast] = useState(null);
  const [beneficiaryRows, setBeneficiaryRows] = useState([]);
  const [beneficiaryLoading, setBeneficiaryLoading] = useState(false);

  useEffect(() => {
    listCommodities()
      .then((rows) => setCommodities(rows.filter((c) => c.status === "Active")))
      .catch(() => {});
  }, []);


  // ?new=1 (the Dashboard's "Record Distribution") opens the form.
  useEffect(() => {
    if (searchParams.get("new") !== "1") return;
    if (isMAO) setModal({ mode: "add" });
    setSearchParams((p) => {
      p.delete("new");
      return p;
    }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Beneficiaries, kept per distribution (and fetched ahead on hover), so
  // the drawer opens with them ready.
  const beneficiaryCache = useRef(new Map());
  const loadBeneficiaries = useCallback((id) => {
    const cache = beneficiaryCache.current;
    if (!cache.has(id)) cache.set(id, listDistributionBeneficiaries(id).catch((err) => { cache.delete(id); throw err; }));
    return cache.get(id);
  }, []);
  useEffect(() => {
    if (!selectedId) {
      setBeneficiaryRows([]);
      return undefined;
    }
    let cancelled = false;
    setBeneficiaryLoading(true);
    loadBeneficiaries(selectedId)
      .then((rows) => {
        if (!cancelled) setBeneficiaryRows(rows);
      })
      .catch(() => {
        if (!cancelled) setBeneficiaryRows([]);
      })
      .finally(() => {
        if (!cancelled) setBeneficiaryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId, loadBeneficiaries]);

  // Search: program name, commodity, venue, or date (as shown, e.g.
  // "Nov 18, 2026", or "November 18", "11/18/2026", "2026-11-18").
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const text = (d) =>
      [d.program, d.cropType, ...d.items.map((i) => i.name), d.venue, formatDate(d.date), formatDateLong(d.date), formatDateNumeric(d.date), d.date]
        .filter(Boolean).join(" \n").toLowerCase();
    return distributions.filter(
      (d) =>
        (statusFilter === "All" || d.status === statusFilter) &&
        inBarangay(barangays, barangayFilter, d.barangayId, d.barangay) &&
        (!q || text(d).includes(q)),
    );
  }, [distributions, statusFilter, barangayFilter, barangays, search]);

  // Rows per page = however many fit in the full-height table area (min 5).
  const tableRef = useRef(null);
  const pageSize = useFitPageSize(tableRef, { remeasureKey: filtered.length > 0 });
  const { page, setPage, totalPages, pageItems } = usePagination(filtered, pageSize, [search, statusFilter, barangayFilter].join("|"));
  useCardLabels(tableRef);

  const selected = distributions.find((d) => d.id === selectedId) ?? null;

  function handleCreated(newDist) {
    setDistributions((prev) => [newDist, ...prev]);
    setModal(null);
    openDistribution(newDist.id);
    setToast({ tone: "success", message: "Distribution recorded." });
  }

  function handleUpdated(updated) {
    setDistributions((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
    beneficiaryCache.current.delete(updated.id);
    setModal(null);
    setToast({ tone: "success", message: "Distribution updated." });
  }

  function handleDeleted(deletedId) {
    setDistributions((prev) => prev.filter((d) => d.id !== deletedId));
    if (selectedId === deletedId) closeDistribution();
    setToast({ tone: "success", message: "Distribution deleted." });
  }

  return (
    <div className="agri-fill-root">
      <div className="agri-card agri-fill-card" style={{ padding: 16 }}>
          {loadError && (
            <div className="agri-pill red" style={{ display: "block", marginBottom: 14, padding: "8px 12px" }}>
              {loadError}
            </div>
          )}
          <div className="agri-toolbar">
            {isMAO && (
              <button className="btn btn-agri-primary d-flex align-items-center gap-2" onClick={() => setModal({ mode: "add" })}>
                <Plus size={16} /> New Distribution
              </button>
            )}

            <div className="agri-toolbar-search">
              <Search size={15} />
              <input className="form-control" placeholder="Program, commodity, venue, date" title="Search by program, commodity, venue or date" aria-label="Search distributions" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>

            <select className="form-select agri-toolbar-filter" style={{ "--agri-filter-width": "128px" }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter by status">
              <option value="All">All Status</option>
              {DISTRIBUTION_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>

            <BarangayFilter barangays={barangays} value={barangayFilter} onChange={setBarangayFilter} />
          </div>

          <div className="agri-table-wrap" ref={tableRef}>
            <table className="agri-table agri-table-cards">
              <thead>
                <tr><th>Date</th><th>Barangay</th><th>Crop Type</th><th>Program</th><th>Beneficiaries</th><th>Quantity</th><th>Status</th></tr>
              </thead>
              <tbody>
                {pageItems.map((d) => (
                  <tr
                    key={d.id}
                    {...rowLinkProps(() => openDistribution(d.id), { selected: d.id === selectedId })}
                    onMouseEnter={() => loadBeneficiaries(d.id).catch(() => {})}
                  >
                    <td>{formatDate(d.date)}</td>
                    <td>{d.barangay}</td>
                    <td>{d.cropType}</td>
                    <td className="agri-dist-program">
                      {d.program ? <span className="agri-row-title">{d.program}</span> : <span className="agri-muted">—</span>}
                    </td>
                    <td>
                      {d.taggedBeneficiaryCount > 0 ? (
                        `${d.taggedBeneficiaryCount} tagged`
                      ) : (
                        <span className="agri-muted">{d.beneficiaries} farmers (not tagged)</span>
                      )}
                    </td>
                    <td>{formatItemsTotal(d.items)}</td>
                    <td><Pill status={d.status} /></td>
                  </tr>
                ))}
                {loading && (
                  <tr><td colSpan={7} className="agri-muted text-center py-4">Loading distributions…</td></tr>
                )}
              </tbody>
            </table>
            {!loading && filtered.length === 0 && (
              <EmptyState
                icon={Truck}
                title="No distributions found"
                hint={statusFilter !== "All" || barangayFilter !== "all" || search.trim() ? "No distributions match. Try a different search, status or barangay." : "Record a distribution to see it listed here."}
              />
            )}
          </div>


        <TableFooter page={page} pageSize={pageSize} total={filtered.length} totalPages={totalPages} onPageChange={setPage} noun={["distribution", "distributions"]} />
      </div>

      {selected && (
        <DistributionDrawer
          distribution={selected}
          isMAO={isMAO}
          beneficiaries={beneficiaryRows}
          beneficiariesLoading={beneficiaryLoading}
          onClose={closeDistribution}
          onEdit={() => setModal({ mode: "edit", distribution: selected })}
          onStatusSaved={(updated) => {
            setDistributions((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
            setToast({ tone: "success", message: "Distribution marked as completed. The farmers were notified." });
          }}
          onDeleted={handleDeleted}
          onError={(message) => setToast({ tone: "error", message })}
        />
      )}
      {routeId && !selected && !loading && (
        <Toast message="That distribution isn't on the list (it may have been deleted)." tone="error" onDone={closeDistribution} />
      )}

      {modal && (
        <DistributionModal
          mode={modal.mode}
          distribution={modal.distribution}
          commodities={commodities}
          barangays={barangays}
          onCommoditiesChange={setCommodities}
          onClose={() => setModal(null)}
          onSaved={modal.mode === "edit" ? handleUpdated : handleCreated}
        />
      )}

      {toast && <Toast message={toast.message} tone={toast.tone} onDone={() => setToast(null)} />}
    </div>
  );
}

// A distribution's details, opened from the list (like the Farmer Profile
// drawer): the program, date, barangay and status; venue, funding,
// commodity and rate, quantity, beneficiaries; Edit | Delete and Print.
function DistributionDrawer({ distribution: d, isMAO, beneficiaries, beneficiariesLoading, onClose, onEdit, onStatusSaved, onDeleted, onError }) {
  // A beneficiary's quantity adjustment history (its own window; Escape closes it first).
  const [historyFor, setHistoryFor] = useState(null);
  useEscapeToClose(!historyFor, onClose);
  const closeRef = useRef(null);
  useEffect(() => {
    closeRef.current?.focus();
  }, [d.id]);
  const item = d.items[0];
  const rates = [...new Set(beneficiaries.map((b) => b.rate).filter((r) => r > 0))];
  const totalFarm = Math.round(beneficiaries.reduce((a, b) => a + (b.farmSize || 0), 0) * 100) / 100;
  return (
    <div className="agri-drawer-backdrop agri-popup-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="agri-drawer agri-popup agri-dist-drawer" role="dialog" aria-modal="true" aria-labelledby="dist-drawer-title">
        <header className="agri-drawer-header">
          <div className="agri-drawer-topline">
            <span className="agri-drawer-eyebrow">Distribution</span>
            <button ref={closeRef} type="button" className="agri-icon-btn" aria-label="Close distribution details" onClick={onClose}>
              <X size={16} />
            </button>
          </div>
          <div className="agri-dist-drawer-head">
            <div style={{ minWidth: 0 }}>
              <h2 id="dist-drawer-title" className="agri-dist-drawer-title">{d.program || "Distribution"}</h2>
              <div className="agri-muted agri-dist-drawer-meta">{formatDateLong(d.date)} · Barangay {d.barangay || "—"}</div>
              {(d.createdBy || d.updatedBy) && (
                <div className="agri-muted agri-dist-drawer-meta" style={{ fontSize: "0.74rem" }}>
                  {d.createdBy && <>Recorded by {d.createdBy}{d.createdAt ? ` on ${formatDateLong(d.createdAt.slice(0, 10))}` : ""}</>}
                  {d.updatedBy && <>{d.createdBy ? " · " : ""}Last edited by {d.updatedBy}{d.updatedAt ? ` on ${formatDateLong(d.updatedAt.slice(0, 10))}` : ""}</>}
                </div>
              )}
            </div>
            <div className="agri-dist-drawer-status">
              <StatusBadge key={d.id} distribution={d} canChange={isMAO} onSaved={onStatusSaved} onError={onError} />
              {d.status === "Completed" && <div className="agri-muted" style={{ fontSize: "0.72rem", whiteSpace: "nowrap" }}>Completed on {completedOn(d)}</div>}
            </div>
          </div>
        </header>

        <div className="agri-drawer-body">
          <div className="agri-dist-drawer-grid">
            <div><div className="agri-detail-label">Venue</div>{d.venue || "—"}</div>
            <div><div className="agri-detail-label">Funding Source</div>{d.fundingSource || "—"}</div>
            <div>
              <div className="agri-detail-label">Commodity</div>
              {d.items.length ? d.items.map((i) => i.name).join(", ") : "—"}
              {rates.length === 1 && <span className="agri-muted"> · {formatRate(rates[0], d.items?.[0]?.unit)}</span>}
            </div>
            <div>
              <div className="agri-detail-label">{d.allocationKg != null ? "Total Quantity / Allocation" : "Total Quantity"}</div>
              {item ? formatItemsTotal(d.items) : "—"}
              {d.allocationKg != null && <span className="agri-muted"> of {formatQuantity(d.allocationKg, d.items?.[0]?.unit)}</span>}
            </div>
            <div><div className="agri-detail-label">Total Beneficiaries</div>{d.taggedBeneficiaryCount || d.beneficiaries} farmers{totalFarm > 0 ? <span className="agri-muted"> · {totalFarm.toLocaleString()} ha</span> : null}</div>
            {d.remarks && <div className="wide"><div className="agri-detail-label">Remarks</div>{d.remarks}</div>}
          </div>

          <div className="agri-detail-section-title" style={{ marginTop: 18 }}>Beneficiaries</div>
          {beneficiariesLoading && beneficiaries.length === 0 ? (
            <div className="agri-muted" style={{ fontSize: "0.8rem" }}>Loading beneficiaries…</div>
          ) : beneficiaries.length === 0 ? (
            <div className="agri-muted" style={{ fontSize: "0.8rem" }}>No farmers tagged for this distribution yet.</div>
          ) : (
            <div className="agri-dist-beneficiaries">
              <table className="agri-table">
                <thead>
                  <tr><th>Farmer</th><th>RSBSA No.</th><th className="text-end">Farm Size</th><th className="text-end">Rate</th><th className="text-end">Qty</th></tr>
                </thead>
                <tbody>
                  {beneficiaries.map((row) => (
                    <tr key={row.claimId}>
                      <td>
                        {row.firstName} {row.lastName}
                        {row.farmerDeleted && <span className="agri-muted"> (removed)</span>}
                        {row.adjusted && <span className="agri-tag-adjusted">Adjusted</span>}
                        {row.adjusted && (
                          <button type="button" className="agri-link-btn" style={{ marginLeft: 6, fontSize: "0.75rem" }} onClick={() => setHistoryFor(row)}>
                            View history
                          </button>
                        )}
                        {row.adjusted && row.adjustmentReason && <div className="agri-adjusted-note">Reason: {row.adjustmentReason}</div>}
                      </td>
                      <td className="agri-nowrap">{row.rsbsaNo}</td>
                      <td className="text-end">{row.farmSize > 0 ? `${row.farmSize.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ha` : "—"}</td>
                      <td className="text-end">{formatRate(row.rate, row.unit)}</td>
                      <td className="text-end agri-nowrap">{formatQuantity(row.quantity, row.unit)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Edit | Delete side by side, then Print. The Farmers' Association
            President sees only Print. */}
        <footer className="agri-dist-drawer-footer">
          {isMAO && (
            <div className="agri-detail-actions-row">
              <button type="button" className="btn agri-detail-btn agri-detail-btn-edit d-flex align-items-center justify-content-center gap-2" onClick={onEdit}>
                <Pencil size={16} /> Edit
              </button>
              <DeleteDistributionButton distribution={d} onDeleted={onDeleted} onError={onError} />
            </div>
          )}
          <button
            type="button"
            className="btn agri-detail-btn agri-detail-btn-print w-100 d-flex align-items-center justify-content-center gap-2"
            onClick={() => window.open(`/print/distributions/${d.id}`, "_blank", "noopener,noreferrer")}
          >
            <Printer size={16} /> Print Distribution Report
          </button>
        </footer>
      </aside>
      {historyFor && <AdjustmentHistoryModal eventId={d.id} beneficiary={historyFor} canOpenFiles={isMAO} onClose={() => setHistoryFor(null)} />}
    </div>
  );
}

// The status badge in the details. For the MAO Admin an Ongoing badge opens
// a small menu ("Ongoing ▾" → Mark as Completed, after a confirmation); the
// Farmers' Association President sees a plain badge. The database keeps the
// rules (a tagged farmer is required, the completion date is saved, each
// farmer is notified once and recorded as Acknowledged).
function StatusBadge({ distribution, canChange, onSaved, onError }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const btnRef = useRef(null);
  const menuRef = useRef(null);
  const interactive = canChange && distribution.status === "Ongoing";

  useEscapeToClose(open, () => setOpen(false));
  useEffect(() => {
    if (!open) return undefined;
    function onDoc(e) {
      if (menuRef.current?.contains(e.target) || btnRef.current?.contains(e.target)) return;
      setOpen(false);
    }
    function onScroll() {
      setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [open]);

  if (!interactive) return <Pill status={distribution.status} />;

  function toggle() {
    if (open) {
      setOpen(false);
      return;
    }
    const r = btnRef.current.getBoundingClientRect();
    setPos({ top: r.bottom + 4, left: Math.max(8, r.right - 190) });
    setOpen(true);
  }

  function choose() {
    setOpen(false);
    if ((distribution.taggedBeneficiaryCount ?? 0) === 0) {
      onError("Tag at least one beneficiary before marking this distribution as completed.");
      return;
    }
    setConfirming(true);
  }

  async function handleConfirm() {
    setConfirming(false);
    setSaving(true);
    try {
      onSaved(await updateDistributionStatus(distribution.id, "Completed"));
    } catch (err) {
      onError(friendlyError(err, "Couldn't mark this distribution as completed. Please try again."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <button
        type="button"
        ref={btnRef}
        className="agri-pill orange agri-status-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Status: ${distribution.status}. Change status`}
        onClick={toggle}
        disabled={saving}
      >
        {saving ? "Saving…" : distribution.status}
        <ChevronDown size={12} aria-hidden="true" />
      </button>
      {open && pos &&
        createPortal(
          <div ref={menuRef} className="agri-row-menu" role="menu" style={{ top: pos.top, left: pos.left, width: 190 }}>
            <button type="button" role="menuitem" className="agri-row-menu-item" onClick={choose}>
              <CheckCircle2 size={14} /> Mark as Completed
            </button>
          </div>,
          document.body,
        )}
      {confirming && (
        <ConfirmDialog
          title="Mark this distribution as completed?"
          message="Tagged farmers will be recorded as having received their items and will be notified."
          confirmLabel="Mark as Completed"
          danger={false}
          onConfirm={handleConfirm}
          onCancel={() => setConfirming(false)}
        />
      )}
    </>
  );
}

function DeleteDistributionButton({ distribution, onDeleted, onError }) {
  const [pendingDelete, setPendingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function handleConfirm() {
    setPendingDelete(false);
    setDeleting(true);
    try {
      await deleteDistribution(distribution.id);
      onDeleted(distribution.id);
    } catch (err) {
      onError(friendlyError(err, "Failed to delete distribution."));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="btn agri-detail-btn agri-detail-btn-delete d-flex align-items-center justify-content-center gap-2"
        disabled={deleting}
        onClick={() => setPendingDelete(true)}
      >
        <Trash2 size={16} /> {deleting ? "Deleting…" : "Delete"}
      </button>

      {pendingDelete && (
        <ConfirmDialog
          title={`Delete ${distribution.program || "this distribution"}?`}
          message="This can't be undone."
          confirmLabel="Yes, delete"
          onConfirm={handleConfirm}
          onCancel={() => setPendingDelete(false)}
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Allocation by hectare. When the commodity has a kg/ha rate, each tagged
// farmer gets farm size × that rate. The admin may change a quantity: the
// row is then "Adjusted" and needs a short reason (the database checks this
// too); the total is their quantities added up. Without a rate, the old
// equal split is kept. (There's no barangay allocation to type in any more;
// one saved on an older distribution is kept while the total stays within
// it.)
// ---------------------------------------------------------------------------
const round2 =(n) => Math.round((Number(n) || 0) * 100) / 100;
const fullName = (row) => `${row.firstName} ${row.lastName}`.trim();
const farmersWord = (n) => (n === 1 ? "farmer" : "farmers");
const listNames = (names, max = 4) => (names.length > max ? `${names.slice(0, max).join(", ")} and ${names.length - max} more` : names.join(", "));

function farmerRow(farmer, extra = {}) {
  return {
    farmerId: farmer.id ?? farmer.farmerId,
    firstName: farmer.firstName,
    lastName: farmer.lastName,
    rsbsaNo: farmer.rsbsaNo,
    barangay: farmer.barangay,
    sitioPurok: farmer.sitioPurok ?? "",
    farmSize: Number(farmer.farmSize) || 0,
    currentFarmSize: Number(farmer.currentFarmSize ?? farmer.farmSize) || 0,
    avatarUrl: farmer.avatarUrl,
    status: farmer.status ?? "Active",
    farmerDeleted: !!farmer.farmerDeleted,
    // How the row was added: by type of farmer (the type ids, in the order
    // they were clicked) and/or by name. Saved rows have neither.
    viaTypes: [],
    byName: false,
    quantity: 0,
    recompute: false,
    edited: false,
    adjustmentReason: "",
    saved: null,
    overrideReason: "",
    duplicate: null,
    ...extra,
  };
}

// The commodity's per-hectare rate (in its own unit), when quantities are
// computed from farm size.
const rateOf = (commodity) => (commodity && commodity.rate > 0 ? commodity.rate : null);

// How a row's quantity stands. A saved row whose quantity is unchanged keeps
// the farm size and rate it was saved with (a later change to the
// commodity's rate never alters it, unless the admin recomputes); anything
// else uses `rateNow` — the commodity's current rate, or a rate chosen for
// this distribution only.
// "adjusted": a quantity other than the computed one — changed in the Adjust
// quantity window this time (row.adjustment: reason + documents), or saved
// as adjusted before.
// whole: the unit is whole-numbers-only (nearest whole number, at least 1).
function quantityState(row, rateNow, whole = false) {
  const unchanged = !!row.saved && !row.recompute && round2(row.quantity) === row.saved.quantity;
  const rate = unchanged ? row.saved.rate : rateNow;
  const size = unchanged ? row.farmSize : row.currentFarmSize;
  const computed = rate ? computeAllocation(rate, size, whole) : null;
  if (computed === null) {
    if (row.adjustment || (unchanged && row.saved.adjusted)) return { state: "adjusted", computed: null, rate: null, size };
    return { state: unchanged ? "saved" : "manual", computed: null, rate: null, size };
  }
  const qty = round2(row.quantity);
  if (row.adjustment || (unchanged && row.saved.adjusted)) return { state: "adjusted", computed, rate, size };
  if (qty === computed) return { state: "auto", computed, rate, size };
  return { state: unchanged ? "saved" : "adjusted", computed, rate, size };
}

// An adjusted quantity that still needs the Adjust quantity window: changed
// from the computed one, but not with a reason and documents this time (and
// not an adjustment saved before).
const needsAdjustment = (row, state) => state === "adjusted" && !row.adjustment && !(row.saved && !row.recompute && round2(row.quantity) === row.saved.quantity && row.saved.adjusted);

function DistributionModal({ mode, distribution, commodities, barangays = [], onCommoditiesChange, onClose, onSaved }) {
  const editing = mode === "edit";
  const primaryItem = distribution?.items?.[0];

  const [form, setForm] = useState(() =>
    editing
      ? {
          date: distribution.date,
          barangay: distribution.barangay,
          commodityId: primaryItem?.commodityId != null ? String(primaryItem.commodityId) : String(commodities[0]?.id ?? ""),
          // The unit it was given in ("" = the commodity's).
          unitId: primaryItem?.unitId != null ? String(primaryItem.unitId) : "",
          program: distribution.program ?? "",
          venue: distribution.venue,
          taggedBeneficiaries: [],
          quantity: String(primaryItem?.quantity ?? ""),
          fundingSource: distribution.fundingSource ?? "",
          status: distribution.status,
        }
      : { ...EMPTY_FORM, commodityId: String(commodities[0]?.id ?? ""), unitId: "" },
  );
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  const [loadingBeneficiaries, setLoadingBeneficiaries] = useState(editing);
  const [beneficiaryLoadError, setBeneficiaryLoadError] = useState("");
  const savingRef = useRef(false);
  const [pendingFarmer, setPendingFarmer] = useState(null);
  const [overrideReason, setOverrideReason] = useState("");
  // "Tag by type of farmer": the types (Settings → Lists), the chips turned
  // on, the one loading, the last result, and a removal to confirm.
  const [farmerTypes, setFarmerTypes] = useState([]);
  const [typesOn, setTypesOn] = useState([]);
  const [typeLoading, setTypeLoading] = useState(null);
  const typeLoadingRef = useRef(false);
  const [tagNote, setTagNote] = useState(null); // { tone, text }
  const [pendingUntag, setPendingUntag] = useState(null); // { type, shared: [farmerId] }
  // Taking beneficiaries off asks first: { kind: "row", row } or
  // { kind: "type", type, only, shared }.
  const [pendingRemove, setPendingRemove] = useState(null);
  const [showReasonErrors, setShowReasonErrors] = useState(false);
  // The commodity's rate changed since this (Ongoing) distribution was
  // saved: offer to recompute once.
  const [rateNotice, setRateNotice] = useState(null);
  // A rate chosen for this distribution only ("Edit rate" → No); the
  // commodity keeps its own.
  const [rateOverride, setRateOverride] = useState(null);
  // Edit: setting a Completed distribution back to Ongoing asks first.
  const [confirmReopen, setConfirmReopen] = useState(false);
  const duplicateRound = useRef(0);
  const checkedProgram = useRef(form.program.trim());

  useEscapeToClose(true, onClose);

  useEffect(() => {
    listEntries("farmerTypes").then(setFarmerTypes).catch(() => {});
  }, []);

  const commodityOptions = useMemo(() => {
    if (!editing || !primaryItem || commodities.some((c) => String(c.id) === String(primaryItem.commodityId))) return commodities;
    return [...commodities, { id: primaryItem.commodityId, name: primaryItem.name, unit: primaryItem.unit, rate: null }];
  }, [commodities, editing, primaryItem]);
  const findCommodity = (id) => commodityOptions.find((c) => String(c.id) === String(id)) ?? null;
  const commodity = findCommodity(form.commodityId);
  // The unit this distribution is given in: chosen here, else the commodity's.
  // In another unit than the commodity's, the commodity's rate doesn't apply
  // (no conversion): a rate is typed for this distribution, or it's split.
  const [units, addUnit] = useUnits();
  const unitId = form.unitId || (commodity?.unitId != null ? String(commodity.unitId) : primaryItem?.unitId != null ? String(primaryItem.unitId) : "");
  const unit = units.find((u) => String(u.id) === unitId)?.name ?? (form.unitId ? primaryItem?.unit : commodity?.unit) ?? primaryItem?.unit ?? "kg";
  const whole = isWholeUnit(unit);
  const unitDiffers = !!commodity && !!unitId && commodity.unitId != null && unitId !== String(commodity.unitId);
  const commodityRate = rateOverride ?? (unitDiffers ? null : rateOf(commodity));
  const byRate = commodityRate !== null;
  const rows = form.taggedBeneficiaries;
  const states = new Map(rows.map((r) => [r.farmerId, quantityState(r, commodityRate, whole)]));

  // Saved farmers load with their saved quantity, rate and adjustment.
  useEffect(() => {
    if (!editing) return;
    let cancelled = false;
    listDistributionBeneficiaries(distribution.id)
      .then((list) => {
        if (cancelled) return;
        const forItem = primaryItem ? list.filter((r) => r.commodityId == null || String(r.commodityId) === String(primaryItem.commodityId)) : list;
        const loaded = forItem.map((r) =>
          farmerRow(r, {
            quantity: r.quantity,
            edited: true,
            saved: { quantity: round2(r.quantity), rate: r.rate, adjusted: r.adjusted },
            adjustmentReason: r.adjustmentReason ?? "",
            overrideReason: r.overrideReason ?? "",
          }),
        );
        setForm((f) => ({ ...f, taggedBeneficiaries: loaded }));
        // "Rice Seeds – Hybrid's allocation changed from 15 to 18 kg/ha
        // since these quantities were saved. Recompute quantities?"
        if (distribution.status !== "Completed") {
          const c = findCommodity(primaryItem?.commodityId);
          const now = rateOf(c);
          const from = [...new Set(loaded.filter((r) => r.saved.rate && !r.saved.adjusted && r.saved.rate !== now).map((r) => r.saved.rate))];
          if (now && from.length) setRateNotice({ name: c.name, from, to: now });
        }
      })
      .catch((err) => {
        if (!cancelled) setBeneficiaryLoadError(friendlyError(err, "Couldn't load the tagged farmers."));
      })
      .finally(() => {
        if (!cancelled) setLoadingBeneficiaries(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, distribution?.id]);

  function recomputeChangedRates() {
    setForm((f) => ({
      ...f,
      taggedBeneficiaries: f.taggedBeneficiaries.map((r) => {
        if (!commodityRate || !r.saved || r.saved.adjusted || r.saved.rate === commodityRate) return r;
        return { ...r, recompute: true, quantity: computeAllocation(commodityRate, r.currentFarmSize, whole) };
      }),
    }));
    setRateNotice(null);
  }

  function update(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  // A new rate for this distribution (the commodity's, after "Edit rate" →
  // Yes, or one for this distribution only): every row that isn't an
  // adjusted quantity is computed again with it.
  function applyRate(newRate) {
    setRateNotice(null);
    setForm((f) => ({
      ...f,
      taggedBeneficiaries: f.taggedBeneficiaries.map((r) => {
        if (quantityState(r, commodityRate, whole).state === "adjusted") return r;
        const q = computeAllocation(newRate, r.currentFarmSize, whole);
        return q === null ? r : { ...r, recompute: !!r.saved || r.recompute, quantity: q };
      }),
    }));
  }

  // Another unit for this distribution (e.g. Urea in bags instead of kg). The
  // commodity's rate only applies in its own unit: in another one, every
  // farmer's quantity starts over — set a rate in that unit ("Set rate") or
  // enter the Total Quantity to split it equally.
  function changeUnit(id) {
    const next = units.find((u) => String(u.id) === String(id));
    const backToCommodity = commodity && String(commodity.unitId) === String(id);
    const nextRate = backToCommodity ? rateOf(commodity) : null;
    const nextWhole = isWholeUnit(next?.name);
    setRateOverride(null);
    setRateNotice(null);
    setForm((f) => ({
      ...f,
      unitId: backToCommodity ? "" : String(id),
      quantity: nextRate ? f.quantity : "",
      taggedBeneficiaries: f.taggedBeneficiaries.map((r) => ({
        ...r,
        saved: null,
        recompute: true,
        adjustment: undefined,
        adjustmentReason: "",
        quantity: nextRate ? computeAllocation(nextRate, r.currentFarmSize, nextWhole) ?? 0 : 0,
      })),
    }));
    setTagNote({
      tone: "info",
      text: nextRate
        ? `Quantities computed in ${next?.name}.`
        : `Now in ${next?.name ?? "this unit"}: set the rate in ${next?.name ?? "this unit"} per hectare for this distribution (“Set rate”), or enter the Total Quantity to split it equally.`,
    });
  }

  // Commodity picker: a commodity added, edited (rename / rate) or deleted.
  function commodityAdded(c) {
    onCommoditiesChange((prev) => [c, ...prev]);
    changeCommodity(String(c.id), c);
  }
  function commodityUpdated(c) {
    onCommoditiesChange((prev) => prev.map((x) => (x.id === c.id ? c : x)));
    if (String(c.id) === String(form.commodityId)) {
      const next = rateOf(c);
      setRateOverride(null);
      if (next !== null && next !== commodityRate) applyRate(next);
    }
  }
  function commodityDeleted(id) {
    onCommoditiesChange((prev) => prev.filter((x) => x.id !== id));
    if (String(id) === String(form.commodityId) && !(editing && String(primaryItem?.commodityId) === String(id))) {
      setForm((f) => ({ ...f, commodityId: "" }));
      setRateOverride(null);
    }
  }

  const hasUnresolvedDuplicate = rows.some((r) => r.duplicate);
  const distributionYear = () => new Date(form.date || new Date()).getFullYear();

  function checkDuplicates(farmers, { commodityId = form.commodityId, program = form.program.trim(), round = duplicateRound.current } = {}) {
    if (!commodityId || !program || farmers.length === 0) return;
    const year = distributionYear();
    for (const farmer of farmers) {
      const farmerId = farmer.id ?? farmer.farmerId;
      checkDuplicateDistribution({ farmerId, commodityId: Number(commodityId), programName: program, year, excludeEventId: editing ? distribution.id : undefined })
        .then((dup) => {
          if (round !== duplicateRound.current) return;
          setForm((f) => ({ ...f, taggedBeneficiaries: f.taggedBeneficiaries.map((r) => (r.farmerId === farmerId ? { ...r, duplicate: dup } : r)) }));
        })
        .catch(() => {});
    }
  }

  function recheckAllDuplicates(next) {
    duplicateRound.current += 1;
    const round = duplicateRound.current;
    setForm((f) => ({ ...f, taggedBeneficiaries: f.taggedBeneficiaries.map((r) => ({ ...r, duplicate: null })) }));
    checkDuplicates(rows, { ...next, round });
  }

  // New rows: farm size × the commodity's rate, or (no rate) a share of the total.
  function newRowFor(farmer) {
    if (!byRate) return farmerRow(farmer, { duplicate: farmer.duplicate ?? null });
    return farmerRow(farmer, { quantity: computeAllocation(commodityRate, farmer.farmSize, whole) ?? 0, duplicate: farmer.duplicate ?? null });
  }
  function withNewRows(f, farmers) {
    const known = new Set(f.taggedBeneficiaries.map((r) => r.farmerId));
    const next = [...f.taggedBeneficiaries, ...farmers.filter((x) => !known.has(x.id)).map(newRowFor)];
    return { ...f, taggedBeneficiaries: byRate ? next : redistributeQuantities(next, f.quantity, unit) };
  }

  function addFarmerRow(farmer) {
    const already = rows.some((r) => r.farmerId === farmer.id);
    setForm((f) => {
      const next = withNewRows(f, [farmer]);
      return { ...next, taggedBeneficiaries: next.taggedBeneficiaries.map((r) => (r.farmerId === farmer.id ? { ...r, byName: true } : r)) };
    });
    if (!already) checkDuplicates([farmer]);
  }

  function handleAddFarmer(farmer) {
    // A distribution is for one barangay: only its farmers can be tagged.
    const outside = formBarangay && (farmer.barangayId != null ? String(farmer.barangayId) !== String(formBarangay.id) : fromOtherBarangay(farmer));
    if (!formBarangay || outside) {
      setTagNote({
        tone: "error",
        text: formBarangay
          ? `${farmer.firstName} ${farmer.lastName} is from Barangay ${farmer.barangay}. Only Barangay ${formBarangay.name}'s farmers can be tagged in this distribution.`
          : "Choose the barangay first: only its farmers can be tagged.",
      });
      return;
    }
    if (farmer.status !== "Active") {
      setPendingFarmer(farmer);
      return;
    }
    addFarmerRow(farmer);
  }

  function handleRemoveFarmer(farmerId) {
    setForm((f) => {
      const next = f.taggedBeneficiaries.filter((r) => r.farmerId !== farmerId);
      return { ...f, taggedBeneficiaries: byRate ? next : redistributeQuantities(next, f.quantity, unit) };
    });
  }

  // Adjust quantity: the new quantity with its reason and documents (saved
  // with the distribution). Without a rate, the others share what's left.
  const [adjusting, setAdjusting] = useState(null);
  function saveAdjustment(row, { quantity, reason, attachments }) {
    setForm((f) => {
      const next = f.taggedBeneficiaries.map((r) =>
        r.farmerId === row.farmerId ? { ...r, quantity, edited: true, adjustmentReason: reason, adjustment: { reason, attachments } } : r,
      );
      return { ...f, taggedBeneficiaries: byRate ? next : redistributeQuantities(next, f.quantity, unit) };
    });
    setAdjusting(null);
  }

  function updateTotalQuantity(value) {
    setForm((f) => ({ ...f, quantity: value, taggedBeneficiaries: redistributeQuantities(f.taggedBeneficiaries, value, unit) }));
  }

  // A different commodity: every row's quantity is recomputed with that
  // commodity's rate (an adjusted row keeps the admin's quantity and
  // reason). Moving to a commodity without a rate keeps the quantities and
  // makes them the total.
  function changeCommodity(id, nextCommodity = findCommodity(id)) {
    const next = nextCommodity;
    // Another commodity: back to its own unit and rate.
    const nextRate = rateOf(next);
    const nextWhole = isWholeUnit(next?.unit);
    setTagNote(null);
    setRateNotice(null);
    setRateOverride(null);
    setForm((f) => {
      if (nextRate) {
        return {
          ...f,
          commodityId: id,
          unitId: "",
          taggedBeneficiaries: f.taggedBeneficiaries.map((r) => {
            const adjusted = quantityState(r, commodityRate, whole).state === "adjusted";
            return { ...r, saved: null, quantity: adjusted ? r.quantity : computeAllocation(nextRate, r.currentFarmSize, nextWhole) ?? r.quantity };
          }),
        };
      }
      const total = round2(f.taggedBeneficiaries.reduce((sum, r) => sum + (Number(r.quantity) || 0), 0));
      return {
        ...f,
        commodityId: id,
        quantity: f.taggedBeneficiaries.length > 0 ? String(total) : f.quantity,
        taggedBeneficiaries: f.taggedBeneficiaries.map((r) => ({ ...r, saved: null, edited: true })),
      };
    });
    recheckAllDuplicates({ commodityId: id });
  }

  function handleProgramBlur() {
    const program = form.program.trim();
    if (program === checkedProgram.current) return;
    checkedProgram.current = program;
    recheckAllDuplicates({ program });
  }

  const taggedTotal = round2(rows.reduce((sum, r) => sum + (Number(r.quantity) || 0), 0));
  const totalIsSum = byRate && rows.length > 0;

  // The distribution's barangay (a list entry), and tagged farmers who live
  // in another one (allowed, with a warning).
  const formBarangay = entryForText(barangays, form.barangay);
  const fromOtherBarangay = (row) => !!formBarangay && !!row.barangay && !inBarangay(barangays, String(formBarangay.id), null, row.barangay);

  // How many Active farmers of each type the barangay has, shown on the
  // chips (a type with none can't be clicked). null while loading.
  const [typeCounts, setTypeCounts] = useState(null);
  const formBarangayId = formBarangay?.id ?? null;
  useEffect(() => {
    setTypeCounts(null);
    if (!formBarangayId || !farmerTypes.length) return undefined;
    let cancelled = false;
    Promise.all(
      farmerTypes.filter((t) => t.isActive).map((t) =>
        listFarmersOfType({ farmerTypeId: t.id, barangayId: formBarangayId }).then((list) => [t.id, list.length], () => [t.id, null]),
      ),
    ).then((entries) => {
      if (!cancelled) setTypeCounts(new Map(entries));
    });
    return () => {
      cancelled = true;
    };
  }, [formBarangayId, farmerTypes]);
  // The tagged list, scrolled into view after a type adds farmers.
  const taggedRef = useRef(null);

  // "Tag by type of farmer": a chip adds every Active farmer of that type in
  // the distribution's barangay (farm size × rate each), skipping repeat
  // distributions of this commodity under this program this year; clicking
  // it again takes them off (asking first about farmers also added another
  // way). The commodity's own type of farmer is suggested.
  async function toggleType(type) {
    if (typeLoadingRef.current) return;
    const key = type.id;
    if (typesOn.includes(key)) {
      const mine = rows.filter((r) => r.viaTypes.includes(key));
      const shared = mine.filter((r) => r.byName || r.viaTypes.length > 1).map((r) => r.farmerId);
      const only = mine.filter((r) => !r.byName && r.viaTypes.length === 1).map((r) => r.farmerId);
      // Farmers added only by this type come off the list: ask first.
      if (only.length) setPendingRemove({ kind: "type", type, only, shared });
      else finishUntag(type, only, shared);
      return;
    }
    const program = form.program.trim();
    if (!formBarangay) {
      setTagNote({ tone: "error", text: "Choose the barangay first, so only its farmers are tagged." });
      return;
    }
    if (!commodity) {
      setTagNote({ tone: "error", text: "Choose the commodity first." });
      return;
    }
    if (!program) {
      setTagNote({ tone: "error", text: "Enter the program name first, so farmers who already received this commodity under it are skipped." });
      return;
    }
    typeLoadingRef.current = true;
    setTypeLoading(key);
    setTagNote(null);
    try {
      const found = await listFarmersOfType({
        farmerTypeId: key,
        barangayId: formBarangay.id,
        commodityId: commodity.id,
        programName: program,
        year: distributionYear(),
        excludeEventId: editing ? distribution.id : null,
      });
      const tagged = new Set(rows.map((r) => r.farmerId));
      const already = found.filter((f) => tagged.has(f.id));
      const repeats = found.filter((f) => !tagged.has(f.id) && f.duplicate);
      const toAdd = found.filter((f) => !tagged.has(f.id) && !f.duplicate);
      const alreadyIds = new Set(already.map((f) => f.id));
      const addIds = new Set(toAdd.map((f) => f.id));
      setForm((f) => {
        const next = withNewRows(f, toAdd);
        return {
          ...next,
          taggedBeneficiaries: next.taggedBeneficiaries.map((r) => (addIds.has(r.farmerId) || alreadyIds.has(r.farmerId) ? { ...r, viaTypes: [...r.viaTypes.filter((t) => t !== key), key] } : r)),
        };
      });
      // The chip stays on only when it put farmers on the list.
      if (toAdd.length || already.length) setTypesOn((on) => [...on, key]);
      if (toAdd.length) setTimeout(() => taggedRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 150);
      const name = (f) => `${f.firstName} ${f.lastName}`;
      if (found.length === 0) {
        setTagNote({ tone: "info", text: `No Active ${type.name.toLowerCase()}s in Barangay ${formBarangay.name}.` });
      } else {
        const parts = [`Added ${toAdd.length} ${type.name.toLowerCase()}${toAdd.length === 1 ? "" : "s"}.`];
        if (repeats.length) parts.push(`Skipped ${repeats.length} who already received ${commodity.name} under ${program} this year: ${listNames(repeats.map((f) => `${name(f)} (${formatQuantity(f.duplicate.quantity, unit)} on ${formatDate(f.duplicate.date)})`))}.`);
        if (already.length) parts.push(`${already.length} ${already.length === 1 ? "was" : "were"} already tagged.`);
        setTagNote({ tone: repeats.length ? "warn" : "info", text: parts.join(" ") });
      }
    } catch (err) {
      setTagNote({ tone: "error", text: friendlyError(err, "Couldn't load the farmers of this type. Check your connection and try again.") });
    } finally {
      typeLoadingRef.current = false;
      setTypeLoading(null);
    }
  }

  function finishUntag(type, only, shared) {
    untagType(type.id, only, []);
    if (shared.length) setPendingUntag({ type, shared });
    else setTagNote({ tone: "info", text: `Removed ${only.length} ${type.name.toLowerCase()}${only.length === 1 ? "" : "s"}.` });
  }

  // Takes a type's chip off: `remove` farmers come off the list; everyone
  // else just loses that type as a reason they were added.
  function untagType(key, remove, alsoRemove) {
    const gone = new Set([...remove, ...alsoRemove]);
    setTypesOn((on) => on.filter((t) => t !== key));
    setForm((f) => {
      const next = f.taggedBeneficiaries.filter((r) => !gone.has(r.farmerId)).map((r) => (r.viaTypes.includes(key) ? { ...r, viaTypes: r.viaTypes.filter((t) => t !== key) } : r));
      return { ...f, taggedBeneficiaries: byRate ? next : redistributeQuantities(next, f.quantity, unit) };
    });
  }

  // A different barangay: the chips start over (their farmers stay, with a
  // warning when they live elsewhere).
  function changeBarangay(value) {
    update("barangay", value);
    setTypesOn([]);
    setTagNote(null);
  }

  // Rows grouped by how they were added: by type (in the list's order), by
  // name, then the ones saved before.
  const typeName = (id) => farmerTypes.find((t) => t.id === id)?.name ?? "Type of farmer";
  const groups = useMemo(() => {
    const order = new Map(farmerTypes.map((t, i) => [t.id, i]));
    const keyOf = (r) => (r.viaTypes.length ? `t${r.viaTypes[0]}` : r.byName ? "name" : "saved");
    const out = new Map();
    for (const r of rows) {
      const k = keyOf(r);
      if (!out.has(k)) out.set(k, []);
      out.get(k).push(r);
    }
    const rank = (k) => (k.startsWith("t") ? order.get(Number(k.slice(1))) ?? 999 : k === "name" ? 1000 : 1001);
    return [...out.entries()]
      .sort((a, b) => rank(a[0]) - rank(b[0]))
      .map(([k, list]) => ({
        key: k,
        label: k.startsWith("t") ? typeName(Number(k.slice(1))) : k === "name" ? "Added by name" : editing ? "Tagged before" : "Added",
        rows: list,
        // Each farmer is in one group only, so the groups add up to the total.
        total: round2(list.reduce((sum, r) => sum + (Number(r.quantity) || 0), 0)),
      }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, farmerTypes, editing]);

  function validate() {
    if (beneficiaryLoadError) return `${beneficiaryLoadError} Close this form and open it again before saving.`;
    if (!form.commodityId) return "Choose a commodity (or add one with “+ Add new commodity”).";
    if (!form.program.trim()) return "Program name is required.";
    if (!form.venue.trim()) return "Venue is required.";
    if (!form.barangay.trim()) return "Choose the barangay.";
    const outsider = rows.find(fromOtherBarangay);
    if (outsider) return `${fullName(outsider)} is from Barangay ${outsider.barangay}, not ${formBarangay.name}. Remove them: a distribution is only for its barangay's farmers.`;
    if (editing) {
      const today = todayIso();
      const [y, m, d] = today.split("-");
      if (!form.date) return "Enter the distribution date as MM/DD/YYYY.";
      if (form.status === "Completed" && form.date > today) return "A completed distribution can't have a future date.";
      if (form.date > `${Number(y) + 1}-${m}-${d}`) return "Enter a date within the next year.";
    }
    if (hasUnresolvedDuplicate && !overrideReason.trim()) {
      return "One or more tagged farmers already received this commodity under this program this year. Remove them or provide an override reason.";
    }
    if (form.status !== "Ongoing" && rows.length === 0) return `Tag at least one beneficiary before setting the status to ${form.status}.`;
    const total = Number(form.quantity);
    const wholeOnly = `${unit} can't be split`;
    if (rows.length === 0) {
      if (byRate) return "Tag at least one farmer: the total quantity is their quantities added up.";
      if (!(total > 0)) return "Enter a total quantity greater than 0.";
      if (isSplitQuantity(total, unit)) return `Enter a whole number for Total Quantity: ${wholeOnly}.`;
    } else {
      const zero = rows.find((r) => !(Number(r.quantity) > 0));
      if (zero) {
        return byRate && !(states.get(zero.farmerId)?.size > 0)
          ? `${fullName(zero)} has no farm size on record. Use Adjust to give their quantity with a reason and a supporting document, or remove them.`
          : "Each farmer's quantity must be greater than 0.";
      }
      const split = rows.find((r) => isSplitQuantity(r.quantity, unit));
      if (split) return `Enter a whole number for ${fullName(split)}: ${wholeOnly}.`;
      const missing = rows.find((r) => needsAdjustment(r, states.get(r.farmerId)?.state));
      if (missing) return `${fullName(missing)}'s quantity differs from the computed one. Use Adjust to give a reason and a supporting document.`;
      if (!byRate && form.quantity !== "" && total > 0 && Math.abs(taggedTotal - total) > 0.005) {
        return `The farmers' quantities add up to ${formatQuantity(taggedTotal, unit)}, but Total Quantity is ${formatQuantity(total, unit)}. Change them so they match.`;
      }
      if (!totalIsSum && form.quantity !== "" && isSplitQuantity(total, unit)) return `Enter a whole number for Total Quantity: ${wholeOnly}.`;
    }
    return "";
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (savingRef.current) return;
    // Saving before the tagged farmers have loaded (or after they failed to
    // load) would save the distribution with none, removing them.
    if (editing && loadingBeneficiaries) {
      setFormError("Wait for the tagged farmers to load, then save.");
      return;
    }
    if (editing && beneficiaryLoadError) {
      setFormError("The tagged farmers couldn't be loaded, so saving now would remove them. Close this form and open it again.");
      return;
    }
    const problem = validate();
    setFormError(problem);
    setShowReasonErrors(true);
    if (problem) return;
    if (editing && distribution.status === "Completed" && form.status === "Ongoing") {
      setConfirmReopen(true);
      return;
    }
    await doSave();
  }

  async function doSave() {
    setConfirmReopen(false);
    const program = form.program.trim();
    savingRef.current = true;
    setSaving(true);
    try {
      // Rows moved to another commodity are computed again with its rate.
      const commodityChanged = editing && !!primaryItem && String(form.commodityId) !== String(primaryItem.commodityId);
      const taggedBeneficiaries = rows.map((r) => ({
        farmerId: r.farmerId,
        quantity: round2(r.quantity),
        recompute: r.recompute || commodityChanged,
        ...(rateOverride != null ? { rate: rateOverride } : {}),
        overrideReason: r.duplicate ? overrideReason.trim() : r.overrideReason || "",
        adjustmentReason: states.get(r.farmerId)?.state === "adjusted" ? r.adjustmentReason.trim() : "",
        ...(r.adjustment ? { adjustment: r.adjustment } : {}),
      }));
      const quantity = byRate ? taggedTotal : form.quantity;
      // An older distribution's saved barangay allocation stays while the
      // total is within it (the database refuses a total over it).
      const oldAllocation = editing ? distribution.allocationKg : null;
      const allocationKg = oldAllocation != null && Number(quantity) <= oldAllocation + 0.001 ? oldAllocation : null;
      const saved = editing
        ? await updateDistribution(distribution.id, {
            date: form.date,
            program,
            venue: form.venue,
            barangay: form.barangay,
            commodityId: form.commodityId,
            unitId,
            quantity,
            allocationKg,
            itemId: primaryItem?.itemId ?? null,
            fundingSource: form.fundingSource,
            status: form.status !== distribution.status ? form.status : undefined,
            taggedBeneficiaries,
          })
        : await createDistribution({
            program,
            venue: form.venue,
            barangay: form.barangay,
            beneficiaries: String(taggedBeneficiaries.length),
            commodityId: form.commodityId,
            unitId,
            quantity,
            allocationKg,
            fundingSource: form.fundingSource,
            status: "Ongoing",
            taggedBeneficiaries,
          });
      onSaved(saved);
    } catch (err) {
      setFormError(friendlyError(err, "Couldn't save this distribution. Please try again."));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <div className="agri-modal-backdrop" onClick={onClose}>
      <form
        className="agri-card agri-modal agri-modal-full"
        style={{ "--agri-modal-width": "680px" }}
        role="dialog"
        aria-label={editing ? "Edit Distribution" : "New Distribution"}
        onSubmit={handleSubmit}
        noValidate
        onClick={(e) => e.stopPropagation()}
      >
        <div className="agri-modal-header">
          <div className="agri-modal-title">{editing ? "Edit Distribution" : "New Distribution"}</div>
          <button type="button" className="agri-icon-btn" aria-label="Close" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="agri-modal-body">
          {formError && (
            <div className="agri-pill red" role="alert" style={{ display: "block", marginBottom: 14, padding: "8px 12px" }}>{formError}</div>
          )}

          <div className="agri-detail-section-title" style={{ marginTop: 0 }}>Distribution</div>
          <div className="row g-3 mb-3">
            {editing && (
              <div className="col-12 col-sm-6">
                <label className="agri-form-label">Date</label>
                <DateInput required value={form.date} onChange={(v) => update("date", v)} aria-label="Distribution date" />
              </div>
            )}
            <div className="col-12 col-sm-6">
              <label className="agri-form-label" htmlFor="distribution-barangay">Barangay</label>
              {/* From the barangays list; an older name not on it stays until another is chosen. */}
              <select id="distribution-barangay" required className="form-select" value={form.barangay} onChange={(e) => changeBarangay(e.target.value)}>
                <option value="" disabled>Select barangay</option>
                {form.barangay && !barangays.some((b) => b.name === form.barangay) && <option value={form.barangay}>{form.barangay}</option>}
                {barangays.filter((b) => b.isActive || b.name === form.barangay).map((b) => <option key={b.id} value={b.name}>{b.name}</option>)}
              </select>
            </div>
          </div>
          <div className="row g-3 mb-3">
            <div className={editing ? "col-12 col-sm-7" : "col-12"}>
              <label className="agri-form-label" htmlFor="distribution-commodity">Commodity</label>
              <CommodityPicker
                id="distribution-commodity"
                commodities={commodityOptions}
                allCommodities={commodities}
                value={form.commodityId}
                onChange={(id) => changeCommodity(id)}
                rate={commodityRate}
                overridden={rateOverride != null}
                canManage
                disabled={saving}
                onAdded={commodityAdded}
                onUpdated={commodityUpdated}
                onDeleted={commodityDeleted}
                onRateForThis={(r) => {
                  setRateOverride(r);
                  applyRate(r);
                }}
                unit={unit}
                unitDiffers={unitDiffers}
                units={units}
                onUnitAdded={addUnit}
              />
            </div>
            <div className="col-12 col-sm-5">
              <label className="agri-form-label" htmlFor="distribution-unit">Unit</label>
              <UnitSelect id="distribution-unit" units={units} value={unitId} currentName={unit} onChange={changeUnit} onUnitAdded={addUnit} disabled={saving || !commodity || units.length === 0} label="Unit for this distribution" />
              <div className="agri-field-hint">{unitDiffers ? `${commodity.name} is usually in ${commodity.unit}; this distribution is in ${unit}.` : "The commodity's unit; choose another to give it in, e.g. bags instead of kg."}</div>
            </div>
            {editing && (
              <div className="col-12 col-sm-5">
                <label className="agri-form-label" htmlFor="distribution-status">Status</label>
                <select id="distribution-status" className="form-select" value={form.status} onChange={(e) => update("status", e.target.value)}>
                  {DISTRIBUTION_STATUSES.map((s) => <option key={s}>{s}</option>)}
                </select>
                <div className="agri-field-hint">{STATUS_HELP}</div>
              </div>
            )}
          </div>
          <div className="row g-3 mb-3">
            <div className="col-12 col-sm-6">
              <label className="agri-form-label" htmlFor="distribution-program">Program Name <span style={{ color: "var(--agri-red)" }}>*</span></label>
              <input id="distribution-program" required className="form-control" maxLength={120} placeholder="e.g. RCEF Seed Distribution" value={form.program} onChange={(e) => update("program", e.target.value)} onBlur={handleProgramBlur} />
            </div>
            <div className="col-12 col-sm-6">
              <label className="agri-form-label" htmlFor="distribution-venue">Venue <span style={{ color: "var(--agri-red)" }}>*</span></label>
              <input id="distribution-venue" required className="form-control" maxLength={120} value={form.venue} onChange={(e) => update("venue", e.target.value)} placeholder="e.g. Barangay Hall" />
            </div>
          </div>

          <div className="agri-detail-section-title">Quantity</div>
          <div className="row g-3 mb-2">
            <div className="col-12 col-sm-6">
              <label className="agri-form-label" htmlFor="distribution-total">Total Quantity ({unit})</label>
              {byRate ? (
                <>
                  <input id="distribution-total" className="form-control text-end agri-readonly-total" readOnly tabIndex={-1} value={formatQuantity(taggedTotal, unit)} />
                  <div className="agri-field-hint">Filled in automatically: the tagged farmers&apos; quantities added up.</div>
                </>
              ) : (
                <>
                  <input id="distribution-total" required type="number" min="0" step={isWholeUnit(unit) ? "1" : "any"} className="form-control" value={form.quantity} onChange={(e) => updateTotalQuantity(e.target.value)} />
                  <div className="agri-field-hint">
                    {byRate
                      ? "Tag farmers below and each one's quantity is computed from their farm size."
                      : commodity
                        ? `Split equally among the tagged farmers. Set an allocation per hectare (“Set rate” above) to compute it from farm size.`
                        : ""}
                  </div>
                </>
              )}
            </div>
          </div>

          {rateNotice && (
            <div className="agri-warning-box" role="status" style={{ alignItems: "center" }}>
              <div style={{ flex: 1 }}>
                {`${rateNotice.name}'s allocation changed from ${rateNotice.from.map((r) => r.toLocaleString()).join(" / ")} to ${formatRate(rateNotice.to, unit)} since these quantities were saved. Recompute quantities?`}
              </div>
              <button type="button" className="btn btn-sm btn-agri-primary" onClick={recomputeChangedRates}>Recompute</button>
              <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setRateNotice(null)}>Keep current</button>
            </div>
          )}

          <div className="agri-detail-section-title">Beneficiaries <span style={{ color: "var(--agri-red)" }}>*</span></div>
          {loadingBeneficiaries ? (
            <div className="agri-muted" style={{ fontSize: "0.8rem", marginBottom: 10 }}>Loading tagged farmers…</div>
          ) : beneficiaryLoadError ? (
            <div className="agri-pill red" style={{ display: "block", marginBottom: 10, padding: "8px 12px" }}>{beneficiaryLoadError}</div>
          ) : (
            <>
              <div className="agri-tag-step-label">Tag by type of farmer</div>
              <div className="agri-type-tags" role="group" aria-label="Tag by type of farmer">
                {farmerTypes.filter((t) => t.isActive || typesOn.includes(t.id)).map((t) => {
                  const on = typesOn.includes(t.id);
                  const suggested = commodity?.farmerTypeId === t.id;
                  const count = typeCounts?.get(t.id);
                  const none = count === 0 && !on;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      className={`agri-type-tag${on ? " on" : ""}${suggested ? " suggested" : ""}${none ? " none" : ""}`}
                      aria-pressed={on}
                      title={none ? `No Active ${t.name.toLowerCase()}s in Barangay ${formBarangay?.name}` : suggested ? `Suggested: ${commodity.name} is for ${t.name.toLowerCase()}s` : t.examples || undefined}
                      onClick={() => toggleType(t)}
                      disabled={saving || none || (typeLoading !== null && typeLoading !== t.id)}
                    >
                      {typeLoading === t.id && <span className="spinner-border spinner-border-sm" role="status" aria-hidden="true" />}
                      {t.name}
                      {count != null && <span className="agri-type-tag-count">{count}</span>}
                      {suggested && !on && <span className="agri-type-tag-hint">Suggested</span>}
                    </button>
                  );
                })}
              </div>
              <div className="agri-field-hint" style={{ marginTop: -2, marginBottom: 8 }}>
                {formBarangay
                  ? typeCounts
                    ? `The number on each type is its Active farmers in Barangay ${formBarangay.name}. Click a type to add them, each at farm size × the commodity's rate.`
                    : `Counting the farmers of each type in Barangay ${formBarangay.name}…`
                  : "Choose the barangay first: only its farmers are tagged."}
              </div>
              {tagNote && (
                <div className={`agri-tag-note ${tagNote.tone}`} role="status">{tagNote.text}</div>
              )}
              <div className="agri-tag-step-label">Or add by name</div>
              <FarmerTagInput showChips={false} barangayId={formBarangayId} requireBarangay taggedFarmers={rows.map((r) => ({ ...r, duplicateWarning: !!r.duplicate }))} onAddFarmer={handleAddFarmer} onRemoveFarmer={handleRemoveFarmer} disabled={saving} />
            </>
          )}

          {rows.length > 0 && (
            <>
              <div className="agri-beneficiary-table-wrap agri-beneficiary-table-wrap-form" ref={taggedRef}>
                <table className="agri-table">
                  <thead>
                    <tr>
                      <th>Farmer</th>
                      <th className="agri-col-farm text-end">Farm Size</th>
                      <th className="agri-col-farm text-end">Rate</th>
                      <th className="text-end">Qty ({unit})</th>
                      <th aria-label="Remove" />
                    </tr>
                  </thead>
                  {groups.map((g) => (
                  <tbody key={g.key}>
                    <tr className="agri-tag-group-row">
                      <td colSpan={5}>
                        {g.label} <span className="agri-muted">· {g.rows.length} {farmersWord(g.rows.length)} ·</span> {formatQuantity(g.total, unit)}
                      </td>
                    </tr>
                    {g.rows.map((row) => {
                      const { state, computed, rate, size } = states.get(row.farmerId) ?? { state: "manual" };
                      const reasonMissing = showReasonErrors && needsAdjustment(row, state);
                      const alsoVia = [...row.viaTypes.slice(g.key.startsWith("t") ? 1 : 0).map(typeName), ...(row.byName && g.key !== "name" ? ["added by name"] : [])];
                      return (
                        <Fragment key={row.farmerId}>
                          <tr className={state === "adjusted" ? "agri-beneficiary-adjusted" : undefined}>
                            <td>
                              <div className="agri-beneficiary-name">
                                <span style={{ fontWeight: 600 }}>{fullName(row)}</span>
                                {row.farmerDeleted && <span className="agri-muted"> (removed)</span>}
                                <Pill status={row.status} />
                              </div>
                              <div className="agri-beneficiary-meta">
                                RSBSA {row.rsbsaNo}
                                <br />
                                {[row.sitioPurok, row.barangay].filter(Boolean).join(", ")}
                              </div>
                              {fromOtherBarangay(row) && (
                                <span className="agri-enrolled-chip agri-other-barangay" title="Only this barangay's farmers can be tagged">
                                  From Barangay {row.barangay}, not {formBarangay.name}: remove to save
                                </span>
                              )}
                              <div className="agri-beneficiary-meta agri-beneficiary-farm-inline">{formatHectares(size ?? row.currentFarmSize)}{rate ? ` · ${formatRate(rate, unit)}` : ""}</div>
                              {alsoVia.length > 0 && <div className="agri-beneficiary-meta">Also: {alsoVia.join(", ")}</div>}
                              {row.duplicate && (
                                <div className="agri-beneficiary-duplicate-warning">
                                  Already received {formatQuantity(row.duplicate.quantity, unit)} from {row.duplicate.program} on {formatDate(row.duplicate.date)}
                                </div>
                              )}
                            </td>
                            <td className="agri-col-farm text-end">{formatHectares(size ?? row.currentFarmSize)}</td>
                            <td className="agri-col-farm text-end">{rate ? formatRate(rate, unit) : "—"}</td>
                            <td className="agri-beneficiary-qty-cell text-end">
                              {/* Read-only: a different quantity goes through Adjust quantity. */}
                              <span className="agri-beneficiary-qty-value" aria-label={`Quantity for ${fullName(row)} (${unit})`}>{formatQuantity(round2(row.quantity), unit)}</span>
                              {state === "adjusted" && <span className="agri-tag-adjusted">Adjusted</span>}
                              <button type="button" className="btn btn-sm btn-outline-secondary agri-adjust-btn" onClick={() => setAdjusting(row)} disabled={saving} aria-label={`Adjust quantity for ${fullName(row)}`}>
                                Adjust
                              </button>
                              {!rate && state === "saved" && <span className="agri-beneficiary-sub">as saved before</span>}
                            </td>
                            <td className="agri-tag-remove-cell">
                              <button type="button" className="agri-icon-btn agri-type-remove" aria-label={`Remove ${fullName(row)}`} title="Remove" onClick={() => setPendingRemove({ kind: "row", row })} disabled={saving}>
                                <X size={14} />
                              </button>
                            </td>
                          </tr>
                          {state === "adjusted" && (
                            <tr className="agri-beneficiary-reason-row">
                              <td colSpan={5}>
                                {row.adjustment ? (
                                  <span className="agri-adjust-note">
                                    Reason: {row.adjustment.reason} · {row.adjustment.attachments.length} {row.adjustment.attachments.length === 1 ? "document" : "documents"} (saved with the distribution)
                                  </span>
                                ) : needsAdjustment(row, state) ? (
                                  <span className={`agri-adjust-note${reasonMissing ? " text-danger" : ""}`}>
                                    {computed > 0 ? `Differs from the computed ${formatQuantity(computed, unit)}.` : "No farm size on record."} Use Adjust to give a reason and a supporting document.
                                  </span>
                                ) : (
                                  <span className="agri-adjust-note">Reason: {row.adjustmentReason || "—"} (adjusted before)</span>
                                )}
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                  ))}
                </table>
              </div>
              <div className="agri-type-totals" aria-label="Totals">
                {rows.length} {farmersWord(rows.length)} tagged · <strong>Total{commodity?.name ? ` ${commodity.name}` : ""}: {formatQuantity(taggedTotal, unit)}</strong>
                {groups.length > 1 && (
                  <ul className="agri-type-totals-breakdown">
                    {groups.map((g) => (
                      <li key={g.key}>
                        {g.label}: {g.rows.length} {farmersWord(g.rows.length)} · <strong>{formatQuantity(g.total, unit)}</strong>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}

          {hasUnresolvedDuplicate && (
            <div style={{ margin: "10px 0 14px" }}>
              <label className="agri-form-label">Reason for allowing repeat distribution <span style={{ color: "var(--agri-red)" }}>*</span></label>
              <textarea required className="form-control" rows={2} value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} placeholder="Explain why these farmers are being tagged again this year" />
            </div>
          )}

          {adjusting && (
            <AdjustQuantityModal
              farmerName={fullName(adjusting)}
              unit={unit}
              currentQuantity={round2(adjusting.quantity)}
              computedQuantity={states.get(adjusting.farmerId)?.computed ?? null}
              initial={adjusting.adjustment ? { quantity: round2(adjusting.quantity), ...adjusting.adjustment } : null}
              onCancel={() => setAdjusting(null)}
              onSave={(adj) => saveAdjustment(adjusting, adj)}
            />
          )}

          {confirmReopen && (
            <ConfirmDialog
              title="Set this distribution back to Ongoing?"
              message="Use this if it was marked Completed by mistake. The completion date is cleared; farmers who were already notified aren't notified again."
              confirmLabel="Set to Ongoing"
              danger={false}
              onConfirm={doSave}
              onCancel={() => setConfirmReopen(false)}
            />
          )}

          {pendingRemove && (
            <ConfirmDialog
              title={
                pendingRemove.kind === "row"
                  ? `Delete ${fullName(pendingRemove.row)}?`
                  : `Delete ${pendingRemove.only.length} ${pendingRemove.type.name.toLowerCase()}${pendingRemove.only.length === 1 ? "" : "s"}?`
              }
              message={`This can't be undone once the distribution is saved: ${pendingRemove.kind === "row" ? "they come" : pendingRemove.only.length === 1 ? "the farmer added by this type comes" : "the farmers added by this type come"} off the beneficiary list.`}
              confirmLabel="Yes, delete"
              onConfirm={() => {
                const p = pendingRemove;
                setPendingRemove(null);
                if (p.kind === "row") {
                  handleRemoveFarmer(p.row.farmerId);
                  setTagNote({ tone: "info", text: `Removed ${fullName(p.row)}.` });
                } else finishUntag(p.type, p.only, p.shared);
              }}
              onCancel={() => setPendingRemove(null)}
            />
          )}

          {pendingUntag && (
            <ConfirmDialog
              title={`Also remove ${pendingUntag.shared.length} ${farmersWord(pendingUntag.shared.length)}?`}
              message={`${pendingUntag.shared.length === 1 ? "This farmer was" : "These farmers were"} also added another way (by name or another type of farmer): ${listNames(rows.filter((r) => pendingUntag.shared.includes(r.farmerId)).map(fullName))}. Remove them too?`}
              confirmLabel="Remove them too"
              cancelLabel="Keep them"
              onConfirm={() => {
                const { type, shared } = pendingUntag;
                setPendingUntag(null);
                untagType(type.id, shared, []);
                setTagNote({ tone: "info", text: `Removed the ${type.name.toLowerCase()}s.` });
              }}
              onCancel={() => {
                const { type } = pendingUntag;
                setPendingUntag(null);
                setTagNote({ tone: "info", text: `Removed the ${type.name.toLowerCase()}s added only by this type; kept the ones also added another way.` });
              }}
            />
          )}

          {pendingFarmer && (
            <ConfirmDialog
              title={`Add ${pendingFarmer.firstName} ${pendingFarmer.lastName}?`}
              message="This farmer is inactive. Add them to this distribution anyway?"
              confirmLabel="Add anyway"
              onConfirm={() => {
                const farmer = pendingFarmer;
                setPendingFarmer(null);
                addFarmerRow(farmer);
              }}
              onCancel={() => setPendingFarmer(null)}
            />
          )}

          <div className="agri-detail-section-title">Other details</div>
          <label className="agri-form-label" htmlFor="distribution-funding">Funding Source</label>
          <input id="distribution-funding" className="form-control" placeholder="e.g. DA Regional Field Office IX" value={form.fundingSource} onChange={(e) => update("fundingSource", e.target.value)} />
        </div>

        <div className="agri-modal-footer">
          <button type="button" className="btn btn-outline-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="btn btn-agri-primary" disabled={saving || (editing && (loadingBeneficiaries || !!beneficiaryLoadError))}>{saving ? "Saving…" : editing ? "Save Changes" : "Save Distribution"}</button>
        </div>
      </form>
    </div>
  );
}
