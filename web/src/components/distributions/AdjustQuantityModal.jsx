import { useRef, useState } from "react";
import { FileText, Image as ImageIcon, Paperclip, X } from "lucide-react";
import ConfirmDialog from "../ui/ConfirmDialog.jsx";
import { useEscapeToClose } from "../../hooks/useEscapeToClose.js";
import { ADJUSTMENT_MAX_BYTES, isAdjustmentFileType, removeAdjustmentDocument, uploadAdjustmentDocument } from "../../lib/api/distributions.js";
import { friendlyError } from "../../lib/friendlyError.js";
import { formatQuantity, isWholeUnit } from "../../lib/quantity.js";

export const MIN_REASON = 10;
const MAX_REASON = 500;
const sizeLabel = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

// Adjust quantity (MAO Admin): a farmer's quantity can only be changed here —
// the new quantity, a reason (10+ characters) and at least one supporting
// document (photo or PDF, up to 10 MB each). Documents upload as they're
// chosen; Save stays disabled until all three are there. The database
// checks the same on save and keeps the history.
export default function AdjustQuantityModal({ farmerName, unit, currentQuantity, computedQuantity, initial = null, onCancel, onSave }) {
  const [quantity, setQuantity] = useState(initial ? String(initial.quantity) : "");
  const [reason, setReason] = useState(initial?.reason ?? "");
  const [files, setFiles] = useState(initial?.attachments ?? []);
  const [uploading, setUploading] = useState(0);
  const [error, setError] = useState("");
  const [pendingRemove, setPendingRemove] = useState(null);
  const [removing, setRemoving] = useState(false);
  const fileRef = useRef(null);
  useEscapeToClose(!pendingRemove, () => !uploading && onCancel());

  const whole = isWholeUnit(unit);
  const qty = Number(quantity);
  const qtyError =
    quantity === "" ? "" : !(qty > 0) ? "Enter a quantity greater than 0." : whole && !Number.isInteger(qty) ? `Enter a whole number: ${unit} can't be split.` : qty === Number(currentQuantity) ? "That's the current quantity." : "";
  const reasonOk = reason.trim().length >= MIN_REASON;
  const canSave = quantity !== "" && !qtyError && reasonOk && files.length > 0 && !uploading;

  async function addFiles(list) {
    setError("");
    for (const file of list) {
      if (!isAdjustmentFileType(file)) {
        setError(`${file.name}: only photos or PDF files can be attached.`);
        continue;
      }
      if (file.size > ADJUSTMENT_MAX_BYTES) {
        setError(`${file.name} is ${sizeLabel(file.size)}; each document must be 10 MB or smaller.`);
        continue;
      }
      setUploading((n) => n + 1);
      try {
        const doc = await uploadAdjustmentDocument(file);
        setFiles((f) => [...f, doc]);
      } catch (err) {
        setError(friendlyError(err, `${file.name} couldn't be uploaded. Try again.`));
      } finally {
        setUploading((n) => n - 1);
      }
    }
  }

  async function confirmRemove() {
    setRemoving(true);
    try {
      await removeAdjustmentDocument(pendingRemove.path);
      setFiles((f) => f.filter((x) => x.path !== pendingRemove.path));
    } catch (err) {
      setError(friendlyError(err, "Couldn't remove the document."));
    } finally {
      setRemoving(false);
      setPendingRemove(null);
    }
  }

  return (
    <div className="agri-modal-backdrop agri-modal-backdrop-top" onClick={() => !uploading && onCancel()}>
      <div className="agri-card agri-modal" style={{ "--agri-modal-width": "480px" }} role="dialog" aria-label={`Adjust quantity for ${farmerName}`} onClick={(e) => e.stopPropagation()}>
        <div className="agri-modal-header">
          <div className="agri-modal-title">Adjust quantity</div>
          <button type="button" className="agri-icon-btn" aria-label="Close" onClick={onCancel} disabled={!!uploading}><X size={16} /></button>
        </div>
        <div className="agri-modal-body">
          <div style={{ fontWeight: 600, marginBottom: 2 }}>{farmerName}</div>
          <div className="agri-muted" style={{ fontSize: "0.8rem", marginBottom: 14 }}>
            Current: {formatQuantity(currentQuantity, unit)}
            {computedQuantity != null && Number(computedQuantity) !== Number(currentQuantity) ? ` · computed: ${formatQuantity(computedQuantity, unit)}` : ""}
          </div>
          {error && <div className="agri-pill red" role="alert" style={{ display: "block", marginBottom: 12, padding: "8px 12px" }}>{error}</div>}

          <label className="agri-form-label" htmlFor="adjust-qty">New quantity ({unit}) <span style={{ color: "var(--agri-red)" }}>*</span></label>
          <input id="adjust-qty" type="number" min="0" step={whole ? "1" : "0.01"} className={`form-control${qtyError ? " is-invalid" : ""}`} value={quantity} onChange={(e) => setQuantity(e.target.value)} autoFocus />
          {qtyError && <div className="agri-post-field-error">{qtyError}</div>}

          <label className="agri-form-label" htmlFor="adjust-reason" style={{ marginTop: 12 }}>Reason <span style={{ color: "var(--agri-red)" }}>*</span></label>
          <textarea id="adjust-reason" className="form-control" rows={3} maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Farm size verified on site is 0.75 ha, not 1.2 ha" />
          <div className="agri-muted" style={{ fontSize: "0.72rem", marginTop: 3 }}>
            {reasonOk ? `${reason.trim().length}/${MAX_REASON}` : `At least ${MIN_REASON} characters (${reason.trim().length} so far).`}
          </div>

          <div className="agri-form-label" style={{ marginTop: 12 }}>Supporting documents <span style={{ color: "var(--agri-red)" }}>*</span></div>
          <div className="agri-muted" style={{ fontSize: "0.75rem", marginBottom: 6 }}>Photos or PDF files, up to 10 MB each. At least one.</div>
          {files.length > 0 && (
            <ul className="agri-adjust-files">
              {files.map((f) => (
                <li key={f.path}>
                  {f.type === "application/pdf" ? <FileText size={15} /> : <ImageIcon size={15} />}
                  <span className="agri-adjust-file-name">{f.name}</span>
                  <span className="agri-muted">{sizeLabel(f.size)}</span>
                  <button type="button" className="agri-icon-btn" aria-label={`Remove ${f.name}`} title="Remove" onClick={() => setPendingRemove(f)} disabled={!!uploading}>
                    <X size={14} />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <input ref={fileRef} type="file" accept="image/*,application/pdf" multiple hidden onChange={(e) => { addFiles([...e.target.files]); e.target.value = ""; }} />
          <button type="button" className="btn btn-outline-secondary btn-sm d-inline-flex align-items-center gap-2" onClick={() => fileRef.current?.click()} disabled={!!uploading}>
            <Paperclip size={14} /> {uploading ? "Uploading…" : files.length ? "Attach another" : "Attach document"}
          </button>
        </div>
        <div className="agri-modal-footer" style={{ display: "flex", gap: 10 }}>
          <button type="button" className="btn btn-outline-secondary flex-fill" onClick={onCancel} disabled={!!uploading}>Cancel</button>
          <button type="button" className="btn btn-agri-primary flex-fill" disabled={!canSave} onClick={() => onSave({ quantity: qty, reason: reason.trim(), attachments: files })}>
            Save adjustment
          </button>
        </div>
      </div>
      {pendingRemove && (
        <ConfirmDialog
          title={`Delete ${pendingRemove.name}?`}
          message="This can't be undone."
          confirmLabel="Yes, delete"
          busy={removing}
          onConfirm={confirmRemove}
          onCancel={() => !removing && setPendingRemove(null)}
        />
      )}
    </div>
  );
}
