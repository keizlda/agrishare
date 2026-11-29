import { useEffect, useMemo, useState } from "react";
import { MapPinned, X } from "lucide-react";
import { useEscapeToClose } from "../../hooks/useEscapeToClose.js";
import { dismissDuplicateFarm, listPossibleDuplicateFarms } from "../../lib/api/farmers.js";
import { friendlyError } from "../../lib/friendlyError.js";
import { LEVEL_LABEL } from "./LandDuplicatePanel.jsx";

// Farmers → "Possible duplicate farms" (MAO Admin): pairs of Active farmers
// in the same barangay whose land looks the same (High or Medium), highest
// first, with the reasons. "View" opens a farmer's profile; "Not a
// duplicate" (an optional note) removes the pair and logs it. A pair comes
// back only if it later looks even more alike.
export default function DuplicateFarmsModal({ barangayFilter = "all", onClose, onView, onCount }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  const [dismissing, setDismissing] = useState(null); // { row, note }
  const [busy, setBusy] = useState(false);
  useEscapeToClose(true, () => !busy && (dismissing ? setDismissing(null) : onClose()));

  useEffect(() => {
    listPossibleDuplicateFarms()
      .then((r) => {
        setRows(r);
        onCount?.(r.length);
      })
      .catch((err) => setError(friendlyError(err, "Couldn't check for possible duplicate farms. Please try again.")));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => (rows ?? []).filter((r) => barangayFilter === "all" || String(r.barangayId) === String(barangayFilter)), [rows, barangayFilter]);

  async function confirmDismiss() {
    setBusy(true);
    setError("");
    try {
      await dismissDuplicateFarm(dismissing.row.a.id, dismissing.row.b.id, dismissing.note);
      const left = rows.filter((r) => r.key !== dismissing.row.key);
      setRows(left);
      onCount?.(left.length);
      setDismissing(null);
    } catch (err) {
      setError(friendlyError(err, "Couldn't save that. Please try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="agri-modal-backdrop" onClick={() => !busy && onClose()}>
      <div className="agri-card agri-modal agri-modal-full" style={{ "--agri-modal-width": "980px" }} role="dialog" aria-label="Possible duplicate farms" onClick={(e) => e.stopPropagation()}>
        <div className="agri-modal-header">
          <div className="agri-modal-title d-flex align-items-center gap-2"><MapPinned size={18} /> Possible duplicate farms</div>
          <button type="button" className="agri-icon-btn" aria-label="Close" onClick={onClose} disabled={busy}><X size={16} /></button>
        </div>
        <div className="agri-modal-body">
          <div className="agri-muted" style={{ fontSize: "0.8rem", marginBottom: 12 }}>
            Active farmers in the same barangay whose land looks the same: the same purok and address, farm size, farm location, contact number, or farm GPS
            points close together. Check each pair: open the profiles, or mark it &ldquo;Not a duplicate&rdquo;.
          </div>
          {error && <div className="agri-pill red" role="alert" style={{ display: "block", marginBottom: 12, padding: "8px 12px" }}>{error}</div>}
          <div className="agri-table-wrap">
            <table className="agri-table agri-dup-farms">
              <thead>
                <tr><th>Farmers</th><th>Barangay</th><th>Likelihood</th><th>Why</th><th aria-label="Actions" /></tr>
              </thead>
              <tbody>
                {rows === null && !error && <tr><td colSpan={5} className="agri-muted text-center py-4">Checking farms…</td></tr>}
                {rows !== null && shown.length === 0 && (
                  <tr><td colSpan={5} className="agri-muted text-center py-4">No possible duplicate farms{barangayFilter !== "all" ? " in this barangay" : ""}.</td></tr>
                )}
                {shown.map((r) => (
                  <tr key={r.key}>
                    <td>
                      {[r.a, r.b].map((f) => (
                        <div key={f.id} className="agri-dup-farmer">
                          <button type="button" className="btn btn-link p-0 agri-row-title" onClick={() => onView(f.id)}>{f.name}</button>
                          <div className="agri-muted">RSBSA {f.rsbsaNo}</div>
                        </div>
                      ))}
                    </td>
                    <td>{r.barangay || "—"}</td>
                    <td><span className={`agri-pill ${r.level === "high" ? "red" : "orange"}`} title={`Score ${r.score} of 100`}>{LEVEL_LABEL[r.level]}</span><div className="agri-muted" style={{ fontSize: "0.72rem", marginTop: 3 }}>Score {r.score}</div></td>
                    <td className="agri-dup-why">{r.reasons.join(" · ")}</td>
                    <td className="text-end" style={{ whiteSpace: "nowrap" }}>
                      <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setDismissing({ row: r, note: "" })}>Not a duplicate</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {dismissing && (
        <div className="agri-modal-backdrop" style={{ zIndex: 1100 }} onClick={(e) => { e.stopPropagation(); if (!busy) setDismissing(null); }}>
          <div className="agri-card agri-modal" style={{ "--agri-modal-width": "440px" }} role="dialog" aria-label="Not a duplicate" onClick={(e) => e.stopPropagation()}>
            <div className="agri-modal-header"><div className="agri-modal-title">Not a duplicate?</div></div>
            <div className="agri-modal-body">
              <div style={{ marginBottom: 10 }}>{dismissing.row.a.name} and {dismissing.row.b.name} farm different land. The pair leaves the list, and this is kept in the Activity Log.</div>
              <label className="agri-form-label" htmlFor="dup-note">Note (optional)</label>
              <input id="dup-note" className="form-control" maxLength={300} placeholder="e.g. Checked on site: separate parcels" value={dismissing.note} onChange={(e) => setDismissing((d) => ({ ...d, note: e.target.value }))} disabled={busy} />
            </div>
            <div className="agri-modal-footer">
              <button type="button" className="btn btn-outline-secondary" onClick={() => setDismissing(null)} disabled={busy}>Cancel</button>
              <button type="button" className="btn btn-agri-primary" onClick={confirmDismiss} disabled={busy}>{busy ? "Saving…" : "Not a duplicate"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
