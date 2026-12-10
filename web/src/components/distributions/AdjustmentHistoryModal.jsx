import { useEffect, useState } from "react";
import { FileText, Image as ImageIcon, X } from "lucide-react";
import { useEscapeToClose } from "../../hooks/useEscapeToClose.js";
import { adjustmentDocumentUrl, listQuantityAdjustments } from "../../lib/api/distributions.js";
import { friendlyError } from "../../lib/friendlyError.js";
import { formatDateTime } from "../../lib/dates.js";
import { formatQuantity } from "../../lib/quantity.js";

// A beneficiary's quantity adjustments in one distribution, newest first:
// old → new quantity, reason, documents, who and when. Adjustments saved
// before documents were required show their reason from the beneficiary row.
export default function AdjustmentHistoryModal({ eventId, beneficiary, canOpenFiles, onClose }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  useEscapeToClose(true, onClose);

  useEffect(() => {
    listQuantityAdjustments(eventId, beneficiary.farmerId)
      .then(setRows)
      .catch((err) => setError(friendlyError(err, "Couldn't load the history.")));
  }, [eventId, beneficiary.farmerId]);

  async function open(path) {
    try {
      window.open(await adjustmentDocumentUrl(path), "_blank", "noopener,noreferrer");
    } catch (err) {
      setError(friendlyError(err, "Couldn't open the document."));
    }
  }

  const unit = beneficiary.unit;
  return (
    <div className="agri-modal-backdrop agri-modal-backdrop-top" onClick={onClose}>
      <div className="agri-card agri-modal" style={{ "--agri-modal-width": "520px" }} role="dialog" aria-label={`Adjustment history of ${beneficiary.firstName} ${beneficiary.lastName}`} onClick={(e) => e.stopPropagation()}>
        <div className="agri-modal-header">
          <div className="agri-modal-title">Adjustment history · {beneficiary.firstName} {beneficiary.lastName}</div>
          <button type="button" className="agri-icon-btn" aria-label="Close" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="agri-modal-body">
          {error && <div className="agri-pill red" role="alert" style={{ display: "block", marginBottom: 12, padding: "8px 12px" }}>{error}</div>}
          {rows === null && !error && <div className="agri-muted">Loading…</div>}
          {rows?.length === 0 && (
            <div className="agri-muted" style={{ fontSize: "0.85rem" }}>
              Adjusted before documents were required{beneficiary.adjustmentReason ? <>. Reason: “{beneficiary.adjustmentReason}”</> : "."}
            </div>
          )}
          <ol className="agri-timeline">
            {(rows ?? []).map((r) => (
              <li key={r.id} className="agri-timeline-step done">
                <span className="agri-timeline-dot" aria-hidden="true" />
                <div className="agri-timeline-title">
                  {r.oldQuantity != null ? formatQuantity(r.oldQuantity, unit) : "—"} → {formatQuantity(r.newQuantity, unit)}
                </div>
                <div className="agri-timeline-meta">by {r.by} · {formatDateTime(r.at)}</div>
                <div className="agri-timeline-remarks">“{r.reason}”</div>
                <ul className="agri-adjust-files" style={{ marginTop: 6 }}>
                  {r.attachments.map((f) => (
                    <li key={f.path}>
                      {f.type === "application/pdf" ? <FileText size={15} /> : <ImageIcon size={15} />}
                      {canOpenFiles ? (
                        <button type="button" className="agri-link-btn agri-adjust-file-name" style={{ textAlign: "left" }} onClick={() => open(f.path)}>{f.name}</button>
                      ) : (
                        <span className="agri-adjust-file-name">{f.name}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </div>
        <div className="agri-modal-footer"><button type="button" className="btn btn-agri-primary w-100" onClick={onClose}>Close</button></div>
      </div>
    </div>
  );
}
