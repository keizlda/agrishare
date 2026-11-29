import { forwardRef } from "react";
import { ExternalLink, MapPinned } from "lucide-react";

export const LEVEL_LABEL = { high: "High — likely the same land", medium: "Medium — possible" };
export const MAX_LAND_REASON = 300;

// "Possible duplicate farm" in Add/Edit Farmer: the farmers whose land this
// looks like (with the reasons and a link to each profile). The MAO Admin
// cancels to change the details, or saves anyway with a reason, which is
// kept and logged in the Activity Log.
const LandDuplicatePanel = forwardRef(function LandDuplicatePanel({ matches, reason, onReason, error, saving, onCancel, onSaveAnyway }, ref) {
  const first = matches[0];
  return (
    <div className="agri-land-dup" role="alert" ref={ref}>
      <div className="agri-land-dup-head">
        <MapPinned size={16} />
        <div>
          <strong>Possible duplicate farm:</strong> this looks like the land of {first.name} ({first.reasons.join(", ")}).
        </div>
      </div>
      <ul className="agri-land-dup-list">
        {matches.map((m) => (
          <li key={m.farmerId}>
            <div className="agri-land-dup-who">
              <span className={`agri-pill ${m.level === "high" ? "red" : "orange"}`}>{LEVEL_LABEL[m.level]}</span>
              <strong>{m.name}</strong>
              <span className="agri-muted">RSBSA {m.rsbsaNo}</span>
              <a className="agri-land-dup-link" href={`/farmers?farmer=${m.farmerId}`} target="_blank" rel="noreferrer">
                View profile <ExternalLink size={12} />
              </a>
            </div>
            <div className="agri-land-dup-reasons">{m.reasons.join(" · ")}</div>
          </li>
        ))}
      </ul>
      <label className="agri-form-label" htmlFor="land-dup-reason">
        Reason to save anyway <span style={{ color: "var(--agri-red)" }}>*</span>
      </label>
      <textarea
        id="land-dup-reason"
        className={`form-control${error ? " is-invalid" : ""}`}
        rows={2}
        maxLength={MAX_LAND_REASON}
        placeholder="e.g. Tenant on part of the land, or Family member with a separate parcel"
        value={reason}
        onChange={(e) => onReason(e.target.value)}
        disabled={saving}
      />
      {error && <div className="invalid-feedback d-block">{error}</div>}
      <div className="agri-land-dup-actions">
        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onCancel} disabled={saving}>Cancel</button>
        <button type="button" className="btn btn-agri-primary btn-sm" onClick={onSaveAnyway} disabled={saving}>{saving ? "Saving…" : "Save anyway"}</button>
      </div>
    </div>
  );
});

export default LandDuplicatePanel;
