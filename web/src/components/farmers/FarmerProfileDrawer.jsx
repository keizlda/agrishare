import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { MapPin, X } from "lucide-react";
import Pill from "../ui/Pill.jsx";
import { TypeChips } from "./FarmerTypes.jsx";
import { useEscapeToClose } from "../../hooks/useEscapeToClose.js";
import { getFarmerProfileExtras, setFarmPoint } from "../../lib/api/farmers.js";
import { listFarmerDistributionHistory } from "../../lib/api/distributions.js";
import { listSubmissionsForFarmer } from "../../lib/api/cropValidation.js";
import { inYear, listHarvestReports, totals as harvestTotals } from "../../lib/api/harvest.js";
import { formatKg } from "../../lib/allocation.js";
import { formatItemsTotal } from "../../lib/quantity.js";
import { Link } from "react-router-dom";
import { formatDate } from "../../lib/dates.js";
import { friendlyError } from "../../lib/friendlyError.js";

const DASH = "—";
// The map loads with the profile only when a farm needs it (Leaflet).
const FarmMap = lazy(() => import("./FarmMap.jsx"));
// Harvests are grouped by harvest date (this year), not by season.
const THIS_YEAR = Number(new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" }).slice(0, 4));
const show = (v) => (v === null || v === undefined || v === "" ? DASH : v);

function ageOn(birthDate, today = new Date()) {
  if (!birthDate) return null;
  const b = new Date(`${birthDate}T00:00:00`);
  let age = today.getFullYear() - b.getFullYear();
  if (today.getMonth() < b.getMonth() || (today.getMonth() === b.getMonth() && today.getDate() < b.getDate())) age--;
  return age;
}

// What the farmer received, each commodity in its own unit.
function totalsByUnit(rows) {
  return formatItemsTotal(rows.map((r) => ({ name: r.commodity ?? r.name, quantity: r.quantity, unit: r.unit })), { names: "always" });
}
// Read-only Farmer Profile, opened by clicking a row in the Farmers table
// (editing is in the row's ⋯ menu). Right-side drawer; closes on ✕, Escape,
// or a click on the backdrop. The fields are exactly the Add/Edit Farmer
// form's, in the form's order and with its labels, read from `farmer` — the
// same list row the form is filled from — so the panel mirrors what the
// admin entered.
export default function FarmerProfileDrawer({ farmer, showAccount, canSetLocation = false, onFarmPointSaved, onClose }) {
  const [extras, setExtras] = useState(null);
  const [history, setHistory] = useState(null);
  const [submissions, setSubmissions] = useState(null);
  const [harvests, setHarvests] = useState(null);
  const [harvestError, setHarvestError] = useState("");
  const [error, setError] = useState("");
  const closeRef = useRef(null);

  useEscapeToClose(true, onClose);

  // Focus the drawer on open and hand focus back to whatever opened it.
  useEffect(() => {
    const opener = document.activeElement;
    closeRef.current?.focus();
    return () => opener?.focus?.();
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.all([getFarmerProfileExtras(farmer.id), listFarmerDistributionHistory(farmer.id), listSubmissionsForFarmer(farmer.id)])
      .then(([x, h, subs]) => {
        if (cancelled) return;
        setExtras(x);
        setHistory(h);
        setSubmissions(subs);
      })
      .catch((err) => !cancelled && setError(friendlyError(err, "Couldn't load this farmer's profile. Please try again.")));
    return () => {
      cancelled = true;
    };
  }, [farmer.id]);

  // Harvest History loads on its own, so a problem here doesn't hide the rest.
  useEffect(() => {
    let cancelled = false;
    listHarvestReports({ farmerId: farmer.id })
      .then((rows) => !cancelled && setHarvests(rows))
      .catch((err) => !cancelled && setHarvestError(friendlyError(err, "Couldn't load the harvest history.")));
    return () => {
      cancelled = true;
    };
  }, [farmer.id]);

  const f = farmer;
  const loaded = !!history;
  const fullName = [f.firstName, f.middleName, f.lastName, extras?.extensionName].filter(Boolean).join(" ");
  const initials = `${f.firstName?.[0] ?? ""}${f.lastName?.[0] ?? ""}`.toUpperCase();
  const age = ageOn(f.birthDate);

  return (
    <div className="agri-drawer-backdrop agri-popup-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="agri-drawer agri-popup" role="dialog" aria-modal="true" aria-labelledby="farmer-profile-name">
        <header className="agri-drawer-header">
          <div className="agri-drawer-topline">
            <span className="agri-drawer-eyebrow">Farmer Profile</span>
            <button ref={closeRef} type="button" className="agri-icon-btn" aria-label="Close farmer profile" onClick={onClose}>
              <X size={16} />
            </button>
          </div>
          <div className="agri-profile-head">
            {extras?.avatarUrl ? (
              <img className="agri-profile-avatar" src={extras.avatarUrl} alt="" />
            ) : (
              <div className="agri-profile-avatar" aria-hidden="true">{initials}</div>
            )}
            <div style={{ minWidth: 0 }}>
              <h2 id="farmer-profile-name" className="agri-profile-name">{fullName}</h2>
              <div className="agri-muted agri-profile-rsbsa">RSBSA No. {f.rsbsaNo}</div>
              {/* A farmer's own status is only Active/Inactive; validation
                  belongs to each proof-of-planting submission (below). */}
              <div className="agri-profile-badges">
                <Pill status={f.status} />
              </div>
            </div>
          </div>
        </header>

        <div className="agri-drawer-body">
          {error && <div className="agri-pill red" style={{ display: "block", padding: "8px 12px", marginTop: 16 }}>{error}</div>}

          {/* Add/Edit form: Identification + Address */}
          <ProfileSection title="Personal Information">
            <Info label="First Name" value={f.firstName} />
            <Info label="Middle Name" value={f.middleName} />
            <Info label="Last Name" value={f.lastName} />
            <Info label="Sex" value={f.sex} />
            <Info label="Birth Date" value={f.birthDate ? `${formatDate(f.birthDate)}${age != null ? ` (${age} yrs)` : ""}` : null} />
            <Info label="Contact No." value={f.contactNo} />
            <Info label="Sitio / Purok" value={f.sitioPurok} />
            <Info label="Barangay" value={f.barangay} />
            <Info label="Municipality" value={f.municipality} />
            <Info label="Province" value={f.province} />
          </ProfileSection>

          {/* Add/Edit form: Farm Information */}
          <ProfileSection title="Farm Information">
            <div style={{ gridColumn: "1 / -1" }}>
              <div className="agri-kv-label">Type of Farmer</div>
              <div className="agri-kv-value"><TypeChips types={f.types} empty={DASH} /></div>
            </div>
            {/* An empty Farm Size is saved as 0. With more than one farm: the total. */}
            <Info label={(f.farms?.length ?? 0) > 1 ? `Total Farm Size (${f.farms.length} farms)` : "Farm Size (ha)"} value={f.farmSize ? `${f.farmSize} ha` : null} />
            {(f.farms ?? []).map((farm) => (
              <FarmCard key={farm.id ?? farm.no} farm={farm} canSetLocation={canSetLocation} onSaved={(point) => onFarmPointSaved?.(farm.id, point)} />
            ))}
          </ProfileSection>

          {/* Add/Edit form: Affiliation & Status */}
          <ProfileSection title="Affiliation & Status">
            <Info label="Farmers' Association" value={f.orgAffiliation} />
            <Info label="Status" value={f.status} />
            {(f.createdBy || f.updatedBy) && (
              <Info
                label="Record"
                wide
                value={[f.createdBy && `Added by ${f.createdBy}${f.dateRegistered ? ` on ${formatDate(f.dateRegistered)}` : ""}`, f.updatedBy && `Last edited by ${f.updatedBy}${f.updatedAt ? ` on ${formatDate(f.updatedAt)}` : ""}`].filter(Boolean).join(" · ")}
              />
            )}
          </ProfileSection>

          {showAccount && (
            <ProfileSection title="Mobile Account">
              {!extras ? (
                <div className="agri-muted agri-profile-note">{error ? DASH : "Loading…"}</div>
              ) : extras.hasMobileAccount ? (
                <>
                  <Info label="Login ID" value={f.rsbsaNo.replace(/\D/g, "").slice(-6)} />
                  <Info
                    label="Password"
                    value={
                      extras.usingDefaultPassword == null
                        ? null
                        : extras.usingDefaultPassword
                          ? "Still using the default password"
                          : "Changed by the farmer"
                    }
                  />
                </>
              ) : (
                <div className="agri-muted agri-profile-note">No mobile account linked to this farmer yet.</div>
              )}
            </ProfileSection>
          )}

          <section className="agri-profile-section">
            <div className="agri-detail-section-title">Distribution History</div>
            {!loaded ? (
              <div className="agri-muted agri-profile-note">{error ? DASH : "Loading…"}</div>
            ) : history.length === 0 ? (
              <div className="agri-muted agri-profile-note">Not tagged in any distribution yet.</div>
            ) : (
              <>
                <div className="agri-profile-table-wrap">
                  <table className="agri-table agri-profile-table">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Program</th>
                        <th>Commodity</th>
                        <th className="text-end">Qty received</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {history.map((h) => (
                        <tr key={h.claimId}>
                          <td>{formatDate(h.date)}</td>
                          <td className="agri-profile-wrap">{show(h.program)}</td>
                          <td className="agri-profile-wrap">{show(h.commodity)}</td>
                          <td className="text-end">{h.quantity.toLocaleString()} {h.unit}</td>
                          <td><Pill status={h.status} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="agri-profile-total">
                  Total received: <strong>{totalsByUnit(history)}</strong> across {history.length}{" "}
                  {history.length === 1 ? "distribution" : "distributions"}
                </div>
              </>
            )}
          </section>

          <section className="agri-profile-section">
            <div className="agri-detail-section-title">Proof of Planting Submissions</div>
            {!submissions ? (
              <div className="agri-muted agri-profile-note">{error ? DASH : "Loading…"}</div>
            ) : submissions.length === 0 ? (
              <div className="agri-muted agri-profile-note">No proof of planting submitted yet.</div>
            ) : (
              <div className="agri-profile-table-wrap">
                <table className="agri-table agri-profile-table">
                  <thead>
                    <tr>
                      <th>Date submitted</th>
                      <th>Crop</th>
                      <th>Status</th>
                      <th>Remarks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {submissions.map((s) => (
                      <tr key={s.id}>
                        <td>{formatDate(s.submittedAt)}</td>
                        <td className="agri-profile-wrap">{show(s.crop || f.commodity)}</td>
                        <td><Pill status={s.status} /></td>
                        <td className="agri-profile-wrap">{show(s.remarks)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="agri-profile-section">
            <div className="agri-detail-section-title">Harvest History</div>
            {!harvests ? (
              <div className="agri-muted agri-profile-note">{harvestError || "Loading…"}</div>
            ) : harvests.length === 0 ? (
              <div className="agri-muted agri-profile-note">No harvest reported yet.</div>
            ) : (
              <>
                <div className="agri-profile-table-wrap">
                  <table className="agri-table agri-profile-table">
                    <thead>
                      <tr>
                        <th>Harvest Date</th>
                        <th>Crop</th>
                        <th className="text-end">Area (ha)</th>
                        <th className="text-end">Harvest (kg)</th>
                        <th className="text-end">kg/ha</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {harvests.map((h) => (
                        <tr key={h.id}>
                          <td><Link to={`/validation/harvest/${h.id}?type=harvest&status=all`} onClick={onClose}>{formatDate(h.harvestDate)}</Link></td>
                          <td className="agri-profile-wrap">{show(h.crop)}</td>
                          <td className="text-end">{h.areaHa.toLocaleString(undefined, { maximumFractionDigits: 2 })}</td>
                          <td className="text-end">{h.yieldKg.toLocaleString(undefined, { maximumFractionDigits: 2 })}</td>
                          <td className="text-end">{h.yieldPerHa != null ? h.yieldPerHa.toLocaleString(undefined, { maximumFractionDigits: 2 }) : DASH}</td>
                          <td><Pill status={h.status} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="agri-profile-total">
                  Total harvested: <strong>{formatKg(harvestTotals(harvests).kg)}</strong> across {harvests.length} {harvests.length === 1 ? "report" : "reports"}
                  {inYear(harvests, THIS_YEAR).length > 0 && <> · Harvested in {THIS_YEAR}: <strong>{formatKg(harvestTotals(inYear(harvests, THIS_YEAR)).kg)}</strong></>}
                </div>
              </>
            )}
          </section>
        </div>

      </aside>
    </div>
  );
}

function ProfileSection({ title, children }) {
  return (
    <section className="agri-profile-section">
      <div className="agri-detail-section-title">{title}</div>
      <div className="agri-kv-grid">{children}</div>
    </section>
  );
}

// One farm (Farm 1, Farm 2…): its barangay (highlighted), sitio/purok, size,
// ownership, PCIC, and its lot on a small map with the pin. A pin comes from
// an approved proof of planting; the MAO Admin can move it by clicking the
// map, then Save location. A farm with no pin shows "No location yet".
function FarmCard({ farm, canSetLocation, onSaved }) {
  const hasPoint = farm.latitude != null && farm.longitude != null;
  const point = hasPoint ? { lat: farm.latitude, lng: farm.longitude } : null;
  // Placing a pin: null = not placing; {} = waiting for a click; {lat, lng} = picked.
  const [placing, setPlacing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null); // { tone, text }
  const picked = placing?.lat != null ? placing : null;
  const showMap = hasPoint || placing !== null;

  async function save() {
    setSaving(true);
    setMessage(null);
    try {
      const saved = await setFarmPoint(farm.id, picked.lat, picked.lng);
      onSaved?.(saved);
      setPlacing(null);
      setMessage({ tone: "success", text: "Location saved." });
    } catch (err) {
      setMessage({ tone: "error", text: friendlyError(err, "Couldn't save the location.") });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="agri-farm-card" style={{ gridColumn: "1 / -1" }} role="group" aria-label={`Farm ${farm.no}`}>
      <div className="agri-farm-card-head">
        <strong>Farm {farm.no}</strong>
        <span className="agri-farm-brgy">
          <MapPin size={14} aria-hidden="true" />
          {farm.barangayName ? `Barangay ${farm.barangayName}` : DASH}
        </span>
      </div>
      <div className="agri-kv-grid">
        <Info label="Sitio / Purok" value={farm.location} />
        <Info label="Farm Size (ha)" value={farm.size ? farm.size : null} />
        <Info label="Ownership / Tenurial Status" value={farm.ownershipType} />
        <Info label="PCIC Insured" value={farm.pcicInsured} />
        <Info
          label="GPS Location"
          wide
          value={
            hasPoint ? (
              <>
                {farm.pointSource === "proof_of_planting" ? "From proof of planting" : "Set by the MAO Admin"}
                {farm.pointSetAt ? ` (${formatDate(farm.pointSetAt)})` : ""} ·{" "}
                <a href={`https://www.google.com/maps?q=${farm.latitude},${farm.longitude}`} target="_blank" rel="noreferrer">See on map</a>
              </>
            ) : (
              <>
                No location yet
                <span className="agri-muted" style={{ display: "block", fontSize: "0.78rem" }}>It's added when the farmer's proof of planting is approved.</span>
              </>
            )
          }
        />
      </div>
      {showMap && (
        <Suspense fallback={<div className="agri-farm-map agri-farm-map-loading" aria-hidden="true" />}>
          <FarmMap
            point={point}
            pending={picked}
            center={farm.barangayCenter}
            onPick={canSetLocation && placing !== null ? (lat, lng) => setPlacing({ lat, lng }) : null}
            label={`Map of Farm ${farm.no}`}
          />
        </Suspense>
      )}
      {canSetLocation && hasPoint && (
        <div className="agri-farm-map-actions">
          {placing === null ? (
            <button type="button" className="btn btn-sm btn-outline-secondary d-inline-flex align-items-center gap-1" onClick={() => { setPlacing({}); setMessage(null); }}>
              <MapPin size={14} /> Move pin
            </button>
          ) : (
            <>
              <span className="agri-muted" style={{ fontSize: "0.78rem", flex: 1 }}>
                {picked ? `New location: ${picked.lat.toFixed(6)}, ${picked.lng.toFixed(6)}` : "Click the map where the farm is."}
              </span>
              <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setPlacing(null)} disabled={saving}>Cancel</button>
              <button type="button" className="btn btn-sm btn-agri-primary" onClick={save} disabled={saving || !picked}>{saving ? "Saving…" : "Save location"}</button>
            </>
          )}
        </div>
      )}
      {message && <div className={`agri-list-note ${message.tone === "error" ? "error" : ""}`} role="status" style={{ marginTop: 6 }}>{message.text}</div>}
    </div>
  );
}

function Info({ label, value, wide }) {
  return (
    <div style={wide ? { gridColumn: "1 / -1" } : undefined}>
      <div className="agri-kv-label">{label}</div>
      <div className="agri-kv-value">{show(value)}</div>
    </div>
  );
}
