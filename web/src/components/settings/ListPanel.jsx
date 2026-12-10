import { useEffect, useMemo, useRef, useState } from "react";
import { Pencil, Plus, Search, Trash2, X } from "lucide-react";
import ConfirmDialog from "../ui/ConfirmDialog.jsx";
import TableFooter from "../ui/TableFooter.jsx";
import Toast from "../ui/Toast.jsx";
import { useEscapeToClose } from "../../hooks/useEscapeToClose.js";
import { useFitPageSize } from "../../hooks/useFitPageSize.js";
import { usePagination } from "../../hooks/usePagination.js";
import { useCardLabels } from "../../hooks/useCardLabels.js";
import { addEntry, deleteListEntry, listEntryUses, renameEntry, setEntryActive, usesText } from "../../lib/api/lists.js";
import { MAX_LIST_NAME, checkName, cleanName } from "../../lib/listMatch.js";
import { friendlyError } from "../../lib/friendlyError.js";

// Settings → one list (Barangays, Sitios / Puroks, Farmers' Associations,
// Types of Farmer): a search, a Barangay filter for the per-barangay lists,
// and a table with one Edit button per row. Name, barangay and examples are
// changed — and an entry nothing uses is deleted — in the Edit window.
// Entries deactivated before (no toggle any more) keep a grey tag and stay
// out of the dropdowns.

const PLACEHOLDERS = {
  sitios: "e.g. Purok 6",
  associations: "e.g. Bulanit Farmers Association",
  farmerTypes: "e.g. Bee farmer",
  barangays: "e.g. Poblacion",
  units: "e.g. bundles",
};

const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });

// readOnly (MAO Staff): the list without Add or Edit — only the Super Admin
// changes the lists.
export default function ListPanel({ panel, entries, barangays, usage, onChanged, readOnly = false }) {
  const { kind, perBarangay } = panel;
  const [search, setSearch] = useState("");
  const [barangayId, setBarangayId] = useState("all");
  const [editing, setEditing] = useState(null); // an entry, or {} to add
  const [toast, setToast] = useState(null);
  const barangayName = (id) => barangays.find((b) => b.id === id)?.name ?? "—";

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = (entries ?? [])
      .filter((e) => !perBarangay || barangayId === "all" || String(e.barangayId) === barangayId)
      .filter((e) => !q || [e.name, e.examples, ...(e.formerNames ?? []), perBarangay ? barangayName(e.barangayId) : ""].some((t) => String(t ?? "").toLowerCase().includes(q)));
    if (kind === "farmerTypes") return list;
    return [...list].sort((a, b) => (perBarangay && barangayId === "all" ? barangayName(a.barangayId).localeCompare(barangayName(b.barangayId)) : 0) || byName(a, b));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, search, barangayId, perBarangay, kind, barangays]);

  const tableRef = useRef(null);
  const pageSize = useFitPageSize(tableRef, { fallback: 15, remeasureKey: filtered.length > 0 });
  const { page, setPage, totalPages, pageItems } = usePagination(filtered, pageSize, `${search}|${barangayId}`);
  useCardLabels(tableRef);
  const cols = perBarangay ? 4 : 3;

  return (
    <section className="agri-card agri-fill-card agri-settings-card" aria-label={panel.title}>
      <div className="agri-settings-head">
        <div style={{ minWidth: 0 }}>
          <h2 className="agri-settings-title">{panel.title}</h2>
          <div className="agri-muted agri-settings-desc">{panel.description}{readOnly ? " Only the Super Admin can change this list." : ""}</div>
        </div>
        {!readOnly && (
          <button type="button" className="btn btn-agri-primary d-flex align-items-center gap-2" onClick={() => setEditing({})} disabled={!entries}>
            <Plus size={16} /> {panel.add}
          </button>
        )}
      </div>

      <div className="agri-toolbar">
        <div className="agri-toolbar-search">
          <Search size={15} />
          <input type="search" className="form-control" placeholder={`Search ${panel.nouns[1]}`} aria-label={`Search ${panel.nouns[1]}`} value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {perBarangay && (
          <select className="form-select agri-toolbar-filter" style={{ "--agri-filter-width": "200px" }} aria-label="Barangay" value={barangayId} onChange={(e) => setBarangayId(e.target.value)}>
            <option value="all">All barangays</option>
            {barangays.map((b) => <option key={b.id} value={String(b.id)}>{b.name}</option>)}
          </select>
        )}
      </div>

      <div className="agri-table-wrap" ref={tableRef}>
        <table className="agri-table agri-table-cards">
          <thead>
            <tr>
              <th>Name</th>
              {perBarangay && <th>Barangay</th>}
              <th className="text-end">{panel.countLabel ?? "Farmers"}</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {!entries && <tr><td colSpan={cols} className="agri-muted text-center py-4">Loading…</td></tr>}
            {entries && filtered.length === 0 && (
              <tr><td colSpan={cols} className="agri-muted text-center py-4">{search || barangayId !== "all" ? `No ${panel.nouns[1]} match.` : `No ${panel.nouns[1]} yet.`}</td></tr>
            )}
            {pageItems.map((entry) => {
              const uses = usage?.[entry.id] ?? 0;
              const sub = kind === "farmerTypes" ? entry.examples : kind === "barangays" && entry.formerNames?.length ? `Formerly ${entry.formerNames.join(", ")}` : kind === "units" ? (entry.wholeNumbers ? "Whole numbers only" : "Decimals allowed") : "";
              return (
                <tr key={entry.id}>
                  <td className="agri-row-title">
                    <span className={entry.isActive ? undefined : "agri-muted"}>{entry.name}</span>
                    {!entry.isActive && <span className="agri-pill gray ms-2" title="Not offered in the dropdowns">Deactivated</span>}
                    {sub && <span className="agri-row-sub">{sub}</span>}
                  </td>
                  {perBarangay && <td><span className="agri-pill green">{barangayName(entry.barangayId)}</span></td>}
                  <td className="text-end">{uses}</td>
                  <td className="text-end">
                    {!readOnly && (
                      <button type="button" className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1" onClick={() => setEditing(entry)} aria-label={`Edit ${entry.name}`}>
                        <Pencil size={14} /> Edit
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <TableFooter page={page} pageSize={pageSize} total={filtered.length} totalPages={totalPages} onPageChange={setPage} noun={panel.nouns} />

      {editing && (
        <EntryWindow
          panel={panel}
          entry={editing.id ? editing : null}
          entries={entries ?? []}
          barangays={barangays}
          initialBarangayId={barangayId === "all" ? "" : barangayId}
          onClose={() => setEditing(null)}
          onDone={(message) => {
            setEditing(null);
            setToast({ tone: "success", message });
            onChanged();
          }}
        />
      )}
      {toast && <Toast message={toast.message} tone={toast.tone} onDone={() => setToast(null)} />}
    </section>
  );
}

// Add (no `entry`) or edit one entry. Delete sits on the left and is turned
// off while anything still uses the entry (the server checks again).
function EntryWindow({ panel, entry, entries, barangays, initialBarangayId, onClose, onDone }) {
  const { kind, perBarangay } = panel;
  const isTypes = kind === "farmerTypes";
  const isUnits = kind === "units";
  const [name, setName] = useState(entry?.name ?? "");
  // Units: whole numbers only (bags, pieces…) or decimals (kg, liters…).
  const [whole, setWhole] = useState(entry?.wholeNumbers ?? false);
  const [examples, setExamples] = useState(entry?.examples ?? "");
  const [barangayId, setBarangayId] = useState(entry ? String(entry.barangayId ?? "") : initialBarangayId);
  const [note, setNote] = useState(null); // { tone, text, similar?, same? }
  const [uses, setUses] = useState(entry ? null : {}); // null while checking
  const [usesError, setUsesError] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  useEscapeToClose(!confirming, () => !busy && onClose());

  useEffect(() => {
    if (!entry) return undefined;
    let cancelled = false;
    listEntryUses(kind, entry.id)
      .then((u) => !cancelled && setUses(u))
      .catch((err) => !cancelled && setUsesError(friendlyError(err, "Couldn't check what uses it.")));
    return () => {
      cancelled = true;
    };
  }, [kind, entry]);

  // Names are compared within the same barangay for the per-barangay lists.
  const siblings = perBarangay ? entries.filter((e) => String(e.barangayId) === String(barangayId)) : entries;
  const inUse = uses ? usesText(uses) : "";
  const title = entry ? `Edit ${panel.noun}` : panel.add;

  async function save(anyway = false) {
    if (perBarangay && !barangayId) {
      setNote({ tone: "error", text: "Choose the barangay." });
      return;
    }
    const cleanExamples = isTypes ? cleanName(examples) : "";
    if (cleanExamples.length > 200) {
      setNote({ tone: "error", text: "Keep the examples to 200 characters or fewer." });
      return;
    }
    if (entry && cleanName(name) === entry.name && (!isTypes || cleanExamples === (entry.examples ?? "")) && (!isUnits || whole === entry.wholeNumbers)) {
      onClose();
      return;
    }
    const check = checkName(siblings, name, { exceptId: entry?.id ?? null, anyway });
    if (check.error) {
      setNote({ tone: "error", text: check.error, same: !entry && check.same && !check.same.isActive ? check.same : null });
      return;
    }
    if (check.similar) {
      setNote({ tone: "warn", text: kind === "associations" ? `A similar association already exists: ${check.similar.name}.` : `Did you mean ${check.similar.name}?`, similar: check.similar });
      return;
    }
    setBusy(true);
    try {
      const extra = isTypes ? { examples: cleanExamples || null } : isUnits ? { whole_numbers: whole } : {};
      if (entry) {
        const saved = await renameEntry(kind, entry.id, check.name, extra);
        onDone(saved.name === entry.name ? `${saved.name} saved.` : `Renamed to ${saved.name}. Farmer records show the new name.`);
      } else {
        if (isTypes) extra.sort_order = Math.max(0, ...entries.map((e) => e.sortOrder ?? 0)) + 1;
        const saved = await addEntry(kind, check.name, perBarangay ? barangayId : null, extra);
        onDone(`${saved.name} added.`);
      }
    } catch (err) {
      setNote({ tone: "error", text: friendlyError(err, entry ? "Couldn't save the changes." : `Couldn't add this ${panel.noun}.`) });
    } finally {
      setBusy(false);
    }
  }

  // The name typed matches an entry deactivated before: offer it again.
  async function bringBack(same) {
    setBusy(true);
    try {
      const saved = await setEntryActive(kind, same.id, true);
      onDone(`${saved.name} is offered again.`);
    } catch (err) {
      setNote({ tone: "error", text: friendlyError(err, "Couldn't bring it back.") });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      await deleteListEntry(kind, entry.id);
      setConfirming(false);
      onDone(`${entry.name} deleted.`);
    } catch (err) {
      setConfirming(false);
      setNote({ tone: "error", text: friendlyError(err, "Couldn't delete it.") });
      // It may be in use now: check again.
      listEntryUses(kind, entry.id).then(setUses).catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="agri-modal-backdrop" onClick={() => !busy && onClose()}>
        <form
          className="agri-card agri-modal"
          style={{ "--agri-modal-width": "480px" }}
          role="dialog"
          aria-label={title}
          onClick={(e) => e.stopPropagation()}
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
          noValidate
        >
          <div className="agri-modal-header">
            <div className="agri-modal-title">{title}</div>
            <button type="button" className="agri-icon-btn" aria-label="Close" onClick={onClose} disabled={busy}><X size={16} /></button>
          </div>
          <div className="agri-modal-body">
            {perBarangay && (
              <div className="mb-3">
                <label className="agri-form-label" htmlFor="entry-barangay">Barangay</label>
                {entry ? (
                  <div className="agri-entry-fixed">{barangays.find((b) => String(b.id) === barangayId)?.name ?? "—"}</div>
                ) : (
                  <select id="entry-barangay" className="form-select" value={barangayId} onChange={(e) => { setBarangayId(e.target.value); setNote(null); }} disabled={busy}>
                    <option value="" disabled>Select barangay</option>
                    {barangays.filter((b) => b.isActive).map((b) => <option key={b.id} value={String(b.id)}>{b.name}</option>)}
                  </select>
                )}
              </div>
            )}
            <div className="mb-3">
              <label className="agri-form-label" htmlFor="entry-name">Name</label>
              <input
                id="entry-name"
                className={`form-control${note?.tone === "error" ? " is-invalid" : ""}`}
                value={name}
                maxLength={MAX_LIST_NAME + 20}
                placeholder={PLACEHOLDERS[kind]}
                onChange={(e) => { setName(e.target.value); setNote(null); }}
                disabled={busy}
                autoFocus
              />
            </div>
            {isTypes && (
              <div className="mb-3">
                <label className="agri-form-label" htmlFor="entry-examples">Examples (optional)</label>
                <input id="entry-examples" className="form-control" value={examples} maxLength={220} placeholder="e.g. palay, irrigated rice" onChange={(e) => { setExamples(e.target.value); setNote(null); }} disabled={busy} />
                <div className="agri-field-hint">Shown in small grey text beside the type in the farmer form.</div>
              </div>
            )}
            {isUnits && (
              <div className="form-check mb-3">
                <input id="entry-whole" type="checkbox" className="form-check-input" checked={whole} onChange={(e) => { setWhole(e.target.checked); setNote(null); }} disabled={busy} />
                <label className="form-check-label" htmlFor="entry-whole">Whole numbers only</label>
                <div className="agri-field-hint">On for bags, pieces, sets, heads, sacks: each farmer gets a whole number.</div>
              </div>
            )}
            {note && (
              <div className={`agri-list-note ${note.tone}`} role="alert">
                {note.text}
                {note.same && <button type="button" className="agri-link-btn" onClick={() => bringBack(note.same)} disabled={busy}>Offer it again</button>}
                {note.similar && <button type="button" className="agri-link-btn" onClick={() => save(true)} disabled={busy}>Save “{cleanName(name)}” anyway</button>}
              </div>
            )}
            {entry && (
              <div className="agri-entry-uses" role="status">
                {usesError ? usesError : uses === null ? "Checking what uses it…" : inUse ? `Used by ${inUse}.` : "Nothing uses it yet."}
                {entry && !entry.isActive && <div>Deactivated: not offered in the dropdowns.</div>}
              </div>
            )}
            {entry && inUse && <div className="agri-entry-blocked">Can&apos;t delete: {inUse} use this. Move them to another entry first.</div>}
          </div>
          <div className="agri-modal-footer">
            {entry && (
              <button
                type="button"
                className="btn btn-outline-danger d-flex align-items-center gap-1 me-auto"
                onClick={() => setConfirming(true)}
                disabled={busy || uses === null || !!inUse || !!usesError}
                aria-label={`Delete ${entry.name}`}
              >
                <Trash2 size={15} /> Delete
              </button>
            )}
            <button type="button" className="btn btn-outline-secondary" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="submit" className="btn btn-agri-primary" disabled={busy}>{busy && !confirming ? "Saving…" : entry ? "Save" : "Add"}</button>
          </div>
        </form>
      </div>
      {confirming && (
        <ConfirmDialog
          title={`Delete ${entry.name}?`}
          message="This can't be undone."
          confirmLabel="Yes, delete"
          busy={busy}
          onConfirm={remove}
          onCancel={() => !busy && setConfirming(false)}
        />
      )}
    </>
  );
}
