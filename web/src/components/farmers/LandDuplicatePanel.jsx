import { forwardRef } from "react";
import { ExternalLink, MapPinned } from "lucide-react";

export const LEVEL_LABEL = { high: "High — likely the same land", medium: "Medium — possible" };

// "Possible duplicate farm" in Add/Edit Farmer: the farmers whose land this
// looks like (with the reasons and a link to each profile). The MAO Admin
// cancels to change the details, or saves anyway (kept in the Activity Log).
const LandDuplicatePanel = forwardRef(function LandDuplicatePanel({ matches, saving, onCancel, onSaveAnyway, farmCount = 1 }, ref) {
  const first = matches[0];
  // With more than one farm: which of the form's farms matched.
  const which = (m) => (farmCount > 1 ? `Farm ${m.farmNo} ` : "this ");
  return (
    <div className="agri-land-dup" role="alert" ref={ref}>
      <div className="agri-land-dup-head">
        <MapPinned size={16} />
        <div>
          <strong>Possible duplicate farm:</strong> {which(first)}looks like the land of {first.name} ({first.reasons.join(", ")}).
        </div>
      </div>
      <ul className="agri-land-dup-list">
        {matches.map((m) => (
          <li key={m.farmerId}>
            <div className="agri-land-dup-who">
              <span className={`agri-pill ${m.level === "high" ? "red" : "orange"}`}>{LEVEL_LABEL[m.level]}</span>
              <strong>{m.name}</strong>
              <span className="agri-muted">RSBSA {m.rsbsaNo}</span>
              {farmCount > 1 && <span className="agri-pill gray">matches Farm {m.farmNo}</span>}
              <a className="agri-land-dup-link" href={`/farmers?farmer=${m.farmerId}`} target="_blank" rel="noreferrer">
                View profile <ExternalLink size={12} />
              </a>
            </div>
            <div className="agri-land-dup-reasons">{m.reasons.join(" · ")}</div>
          </li>
        ))}
      </ul>
      <div className="agri-muted" style={{ fontSize: "0.8rem" }}>Check the details. If this is a different farm, save anyway.</div>
      <div className="agri-land-dup-actions">
        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onCancel} disabled={saving}>Cancel</button>
        <button type="button" className="btn btn-agri-primary btn-sm" onClick={onSaveAnyway} disabled={saving}>{saving ? "Saving…" : "Save anyway"}</button>
      </div>
    </div>
  );
});

export default LandDuplicatePanel;
